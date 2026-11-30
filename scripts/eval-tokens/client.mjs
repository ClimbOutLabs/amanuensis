import { URL } from 'node:url';

// Calls the chat API the web UI uses: create a session, create a turn, read a turn.
// The bearer token is sent only as a request header and never leaves this module.

export class InstanceHttpError extends Error {
  /**
   * @param {string} message
   * @param {{ status: number, cause?: unknown }} options
   */
  constructor(message, { status, cause }) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = 'InstanceHttpError';
    this.status = status;
  }
}

export class InstanceUnreachableError extends Error {
  constructor(origin, { cause }) {
    super(`Could not reach ${origin}. Check that the instance is running and that --instance is correct.`, { cause });
    this.name = 'InstanceUnreachableError';
  }
}

const MAX_EVENT_PAGES = 50;

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readErrorMessage(body, status) {
  if (isRecord(body) && isRecord(body.error) && typeof body.error.message === 'string') {
    return body.error.message.slice(0, 300);
  }
  return `The instance answered with HTTP ${String(status)}.`;
}

function readSessionId(body) {
  if (isRecord(body) && isRecord(body.data) && typeof body.data.id === 'string') {
    return body.data.id;
  }
  throw new Error('The instance did not return a session id. Is --instance a TrueForge server?');
}

function readTurn(body) {
  if (
    isRecord(body) &&
    isRecord(body.data) &&
    typeof body.data.id === 'string' &&
    isRecord(body.data.state) &&
    typeof body.data.state.status === 'string'
  ) {
    return body.data;
  }
  throw new Error('The instance did not return a turn. Is --instance a TrueForge server?');
}

/**
 * @param {{ baseUrl: string, token: string | undefined, fetchImpl?: typeof fetch }} options
 */
export function createInstanceClient({ baseUrl, token, fetchImpl = fetch }) {
  const origin = new URL(baseUrl).origin;
  const root = baseUrl.replace(/\/+$/, '');

  async function request(method, path, body) {
    const headers = { Accept: 'application/json' };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    if (token !== undefined && token !== '') {
      headers.Authorization = `Bearer ${token}`;
    }
    let response;
    try {
      response = await fetchImpl(`${root}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (error) {
      throw new InstanceUnreachableError(origin, { cause: error });
    }
    const text = await response.text();
    let json;
    try {
      json = text === '' ? undefined : JSON.parse(text);
    } catch (error) {
      throw new InstanceHttpError(`The instance sent a reply that is not JSON (HTTP ${String(response.status)}).`, {
        status: response.status,
        cause: error,
      });
    }
    if (!response.ok) {
      throw new InstanceHttpError(readErrorMessage(json, response.status), { status: response.status });
    }
    return json;
  }

  return {
    origin,
    /** Reads `/healthz`, which says whether the instance runs in eval mode. */
    async getHealth() {
      return await request('GET', '/healthz');
    },
    /**
     * Sets the skills a chat may use, as the app does after a skill is added or removed in that chat. The chat's
     * setup is replaced, so it is built the same way as when the chat was made, with the sandbox on.
     * @param {{ sessionId: string, model: string, temperature: number, skills: string[] }} options
     */
    async setSessionSkills({ sessionId, model, temperature, skills }) {
      await request('PATCH', `/api/v1/sessions/${encodeURIComponent(sessionId)}`, {
        agent: {
          spec: {
            model: { name: model, params: { temperature } },
            config: { sandbox: { enabled: true } },
            skills: skills.map(name => ({ name })),
          },
        },
      });
    },
    /** What the server can do, such as whether its sandbox is ready. */
    async getCapabilities() {
      const body = await request('GET', '/api/v1/capabilities');
      return isRecord(body) && isRecord(body.data) ? body.data : body;
    },
    /**
     * An incognito chat is neither remembered nor shown remembered facts, which keeps a judge's chats out of memory.
     * A chat with the sandbox on can run skills and commands, as the app's chats do when the server has one.
     * @param {{ model: string, temperature: number, incognito?: boolean, sandbox?: boolean }} options
     * @returns {Promise<string>} session id
     */
    async createSession({ model, temperature, incognito = false, sandbox = false }) {
      const body = await request('POST', '/api/v1/sessions', {
        agent: {
          spec: {
            model: { name: model, params: { temperature } },
            ...(sandbox ? { config: { sandbox: { enabled: true } } } : {}),
          },
        },
        ...(incognito ? { is_incognito: true } : {}),
      });
      return readSessionId(body);
    },
    /** @returns {Promise<{ name: string, model_id: string, provider: { name: string } }[]>} */
    async listModels() {
      const body = await request('GET', '/api/v1/models');
      if (!isRecord(body) || !Array.isArray(body.data)) {
        throw new Error('The instance did not return its models. Is --instance a TrueForge server?');
      }
      return body.data;
    },
    /** Provider names with their type, such as `tokenfactory`. Keys are never returned by the server. */
    async listModelProviders() {
      const body = await request('GET', '/api/v1/settings/model-providers');
      if (!isRecord(body) || !Array.isArray(body.data)) {
        throw new Error('The instance did not return its model providers. Is --instance a TrueForge server?');
      }
      return body.data.map(provider => ({ name: provider?.name, type: provider?.manifest?.type }));
    },
    /** Today's Token Factory use per model, priced by the server. */
    async getTokenFactoryUsage() {
      const body = await request('GET', '/api/v1/settings/token-factory-usage');
      if (!isRecord(body) || !isRecord(body.data) || !Array.isArray(body.data.models)) {
        throw new Error('The instance did not return its Token Factory use. Is --instance a TrueForge server?');
      }
      return body.data;
    },
    /**
     * @param {{ namespace?: string }} [options] a persona's vault is `persona:<name>`; left out, the shared memory
     * @returns {Promise<{ id: string, text: string }[]>}
     */
    async listMemoryEntries({ namespace } = {}) {
      const query = namespace === undefined ? '' : `?namespace=${encodeURIComponent(namespace)}`;
      const body = await request('GET', `/api/v1/memory/vault${query}`);
      if (!isRecord(body) || !Array.isArray(body.data)) {
        throw new Error('The instance did not return its memory. Is the memory turned on in the eval instance?');
      }
      return body.data;
    },
    /**
     * @param {{ text: string, timestamp: string }[]} entries
     * @param {{ namespace?: string }} [options] left out, the shared memory
     */
    async importMemories(entries, { namespace } = {}) {
      await request('POST', '/api/v1/memory/vault/import', {
        entries,
        ...(namespace === undefined ? {} : { namespace }),
      });
    },
    /** @param {string} id */
    async deleteMemoryEntry(id) {
      await request('DELETE', `/api/v1/memory/vault/${encodeURIComponent(id)}`);
    },
    /** @returns {Promise<{ id: string, name: string, manifest: Record<string, unknown> }[]>} the person's schedules */
    async listSchedules() {
      const body = await request('GET', '/api/v1/schedules?limit=25');
      if (!isRecord(body) || !Array.isArray(body.data)) {
        throw new Error('The instance did not return its schedules. Is --instance a TrueForge server?');
      }
      return body.data;
    },
    /**
     * Starts one run of a schedule now, as the Schedules page does.
     * @param {string} scheduleId
     * @returns {Promise<{ id: string }>}
     */
    async runScheduleNow(scheduleId) {
      const body = await request('POST', '/api/v1/schedules/runs', { schedule_id: scheduleId });
      if (!isRecord(body) || !isRecord(body.data) || typeof body.data.id !== 'string') {
        throw new Error('The instance did not start the schedule run. Is --instance a TrueForge server?');
      }
      return body.data;
    },
    /**
     * @param {{ display_name: string, instructions: string, model_name: string }} persona
     * @returns {Promise<{ id: string, display_name: string }>}
     */
    async createPersona(persona) {
      const body = await request('POST', '/api/v1/personas', { persona: { ...persona, aliases: [] } });
      if (!isRecord(body) || !isRecord(body.data) || typeof body.data.id !== 'string') {
        throw new Error('The instance did not return the new persona. Is --instance a TrueForge server?');
      }
      return body.data;
    },
    /** @param {string} personaId */
    async deletePersona(personaId) {
      await request('DELETE', `/api/v1/personas/${encodeURIComponent(personaId)}`);
    },
    /** Makes a persona answer in a chat, the way picking it from the chat's menu does. */
    async setSessionPersona({ sessionId, personaId }) {
      await request('PUT', `/api/v1/sessions/${encodeURIComponent(sessionId)}/persona`, { persona_id: personaId });
    },
    /** @returns {Promise<Record<string, unknown> | null>} the Personalization page, or null when it was never filled */
    async getProfile() {
      const body = await request('GET', '/api/v1/personalization/profile');
      return isRecord(body) && isRecord(body.data) ? body.data : null;
    },
    /** @param {Record<string, unknown>} profile the whole page, since saving replaces it */
    async putProfile(profile) {
      await request('PUT', '/api/v1/personalization/profile', { profile });
    },
    async deleteProfile() {
      await request('DELETE', '/api/v1/personalization/profile');
    },
    /** @returns {Promise<{ name: string, manifest: unknown }[]>} the skills added in Settings */
    async listSkills() {
      const body = await request('GET', '/api/v1/settings/skills');
      if (!isRecord(body) || !Array.isArray(body.data)) {
        throw new Error('The instance did not return its skills. Is --instance a TrueForge server?');
      }
      return body.data;
    },
    /** @returns {Promise<{ declared_hosts: string[], allowed_hosts: string[] }>} the websites a skill names and may reach */
    async getSkillNetworkApproval(name) {
      const body = await request('GET', `/api/v1/settings/skills/${encodeURIComponent(name)}/network-approval`);
      if (!isRecord(body) || !isRecord(body.data)) {
        throw new Error("The instance did not return the skill's websites. Is --instance a TrueForge server?");
      }
      return body.data;
    },
    /** @param {string} name */
    async deleteSkill(name) {
      await request('DELETE', `/api/v1/settings/skills/${encodeURIComponent(name)}`);
    },
    /** @param {string} scheduleId */
    async deleteSchedule(scheduleId) {
      await request('DELETE', `/api/v1/schedules/${encodeURIComponent(scheduleId)}`);
    },
    /** @returns {Promise<{ id: string, name: string }[]>} the saved agents, including the ones schedules run as */
    async listAgents() {
      const body = await request('GET', '/api/v1/agents?limit=100');
      if (!isRecord(body) || !Array.isArray(body.data)) {
        throw new Error('The instance did not return its agents. Is --instance a TrueForge server?');
      }
      return body.data;
    },
    /** @param {string} agentId */
    async deleteAgent(agentId) {
      await request('DELETE', `/api/v1/agents/${encodeURIComponent(agentId)}`);
    },
    /** @returns {Promise<{ id: string, title: string, source: unknown }[]>} the newest chats */
    async listRecentSessions() {
      const body = await request('GET', '/api/v1/sessions?limit=25');
      if (!isRecord(body) || !Array.isArray(body.data)) {
        throw new Error('The instance did not return its chats. Is --instance a TrueForge server?');
      }
      return body.data;
    },
    /** @returns {Promise<{ id: string, state: Record<string, unknown> }[]>} a chat's turns */
    async listTurns(sessionId) {
      const body = await request('GET', `/api/v1/sessions/${encodeURIComponent(sessionId)}/turns`);
      if (!isRecord(body) || !Array.isArray(body.data)) {
        throw new Error('The instance did not return the chat turns. Is --instance a TrueForge server?');
      }
      return body.data;
    },
    /**
     * Starts a turn without streaming. Poll `getTurn` until the state leaves `running`.
     * @param {string} sessionId
     * @param {{ input: unknown[], previous_turn_id: string, client_timezone?: string }} options
     */
    async createTurn(sessionId, { input, previous_turn_id, client_timezone }) {
      const body = await request('POST', `/api/v1/sessions/${encodeURIComponent(sessionId)}/turns`, {
        input,
        previous_turn_id,
        stream: false,
        ...(client_timezone === undefined ? {} : { client_timezone }),
      });
      return readTurn(body);
    },
    async getTurn(sessionId, turnId) {
      const body = await request(
        'GET',
        `/api/v1/sessions/${encodeURIComponent(sessionId)}/turns/${encodeURIComponent(turnId)}`,
      );
      return readTurn(body);
    },
    /** @returns {Promise<{ aggregate_revision: number }>} */
    async listSpaces() {
      const body = await request('GET', '/api/v1/spaces');
      if (!isRecord(body) || !isRecord(body.data) || typeof body.data.aggregate_revision !== 'number') {
        throw new Error('The instance did not return its spaces. Is --instance a TrueForge server?');
      }
      return body.data;
    },
    /** Every stored event of a chat, newest first, as `{ turn_id, event }` items. */
    async listSessionEvents(sessionId) {
      const items = [];
      let pageToken;
      for (let page = 0; page < MAX_EVENT_PAGES; page += 1) {
        const query = pageToken === undefined ? '' : `?page_token=${encodeURIComponent(pageToken)}`;
        const body = await request('GET', `/api/v1/sessions/${encodeURIComponent(sessionId)}/events${query}`);
        if (!isRecord(body) || !Array.isArray(body.data)) {
          throw new Error('The instance did not return the chat events. Is --instance a TrueForge server?');
        }
        items.push(...body.data);
        pageToken = isRecord(body.pagination) ? body.pagination.next_page_token : undefined;
        if (typeof pageToken !== 'string') {
          return items;
        }
      }
      throw new Error('The chat has more events than the eval can read. Run a shorter prompt.');
    },
    async listReminders() {
      const body = await request('GET', '/api/v1/user/reminders');
      if (!isRecord(body) || !Array.isArray(body.data)) {
        throw new Error('The instance did not return its reminders.');
      }
      return body.data;
    },
    async createGoalDraft({ title, outcome }) {
      const body = await request('POST', '/api/v1/goals', { title, outcome });
      const goal = body?.data?.goal;
      if (goal?.lifecycle !== 'draft' || goal.title !== title || goal.outcome !== outcome) {
        throw new Error('The instance did not store the requested goal draft.');
      }
      return goal;
    },
    /** Every space, read page by page. The aggregate revision guards each continuation page. */
    async listAllSpaces() {
      const spaces = [];
      let offset = 0;
      let guard;
      for (;;) {
        const query = offset === 0 ? '' : `?offset=${String(offset)}&expected_aggregate_revision=${String(guard)}`;
        const body = await request('GET', `/api/v1/spaces${query}`);
        if (!isRecord(body) || !isRecord(body.data) || !Array.isArray(body.data.spaces)) {
          throw new Error('The instance did not return its spaces. Is --instance a TrueForge server?');
        }
        guard = body.data.aggregate_revision;
        spaces.push(...body.data.spaces);
        const next = isRecord(body.pagination) ? body.pagination.next_offset : null;
        if (typeof next !== 'number') {
          return spaces;
        }
        offset = next;
      }
    },
    /**
     * Reads one space, or one older revision of it. A revision past the kept history answers 404.
     * @param {{ id: string, revision?: number }} options
     */
    async getSpace({ id, revision }) {
      const query = revision === undefined ? '' : `?revision=${encodeURIComponent(String(revision))}`;
      const body = await request('GET', `/api/v1/spaces/${encodeURIComponent(id)}${query}`);
      if (!isRecord(body) || !isRecord(body.data) || typeof body.data.body !== 'string') {
        throw new Error('The instance did not return the space. Is --instance a TrueForge server?');
      }
      return body.data;
    },
    /**
     * @param {{ space: Record<string, string>, expected_aggregate_revision: number }} options
     * @returns {Promise<{ space: { id: string, revision: number } }>}
     */
    async createSpace({ space, expected_aggregate_revision }) {
      const body = await request('POST', '/api/v1/spaces', { space, expected_aggregate_revision });
      if (!isRecord(body) || !isRecord(body.data) || !isRecord(body.data.space)) {
        throw new Error('The instance did not return the new space. Is --instance a TrueForge server?');
      }
      return body.data;
    },
    /** @param {{ id: string, expected_revision: number }} options */
    async deleteSpace({ id, expected_revision }) {
      await request(
        'DELETE',
        `/api/v1/spaces/${encodeURIComponent(id)}?expected_revision=${encodeURIComponent(String(expected_revision))}`,
      );
    },
  };
}
