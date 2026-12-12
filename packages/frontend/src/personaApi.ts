import type {
  NewPersonaKnowledgeDocument,
  Persona,
  PersonaApi,
  PersonaContextAuthorization,
  PersonaContextDecisionStatus,
  PersonaContextSourceDecision,
  PersonaDisclosureExamples,
  PersonaDraft,
  PersonaKnowledgeDocument,
  PersonaKnowledgeEmbeddingModel,
  SessionPersona,
  UpdatePersonaContextAuthorization,
} from '@truefoundry/trueforge-ui';

const PERSONAS_URL = '/api/v1/personas';

interface PersonaResponse {
  data: unknown;
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(item => typeof item === 'string');
}

function parsePersona(data: unknown): Persona {
  if (typeof data !== 'object' || data === null) {
    throw new Error('The persona response was invalid.');
  }
  const persona: Record<string, unknown> = { ...data };
  if (
    typeof persona.id !== 'string' ||
    typeof persona.display_name !== 'string' ||
    typeof persona.instructions !== 'string' ||
    typeof persona.model_name !== 'string' ||
    !isStringArray(persona.aliases)
  ) {
    throw new Error('The persona response was invalid.');
  }
  return {
    id: persona.id,
    display_name: persona.display_name,
    aliases: persona.aliases,
    instructions: persona.instructions,
    model_name: persona.model_name,
    ...(isStringArray(persona.mail_accounts) ? { mail_accounts: persona.mail_accounts } : {}),
    ...(isStringArray(persona.calendar_accounts) ? { calendar_accounts: persona.calendar_accounts } : {}),
    context_authorization: parseContextAuthorization(persona.context_authorization),
    authorization_revision: typeof persona.authorization_revision === 'number' ? persona.authorization_revision : 0,
  };
}

function isDecisionStatus(value: unknown): value is PersonaContextDecisionStatus {
  return value === 'unconfigured' || value === 'denied' || value === 'granted';
}

function parseSourceDecision(data: unknown): PersonaContextSourceDecision {
  if (typeof data !== 'object' || data === null) {
    return { status: 'unconfigured', destination_fingerprint: null };
  }
  const decision: Record<string, unknown> = { ...data };
  return {
    status: isDecisionStatus(decision.status) ? decision.status : 'unconfigured',
    destination_fingerprint:
      typeof decision.destination_fingerprint === 'string' ? decision.destination_fingerprint : null,
  };
}

/** A response without the decision record (an older server) reads as both sources unconfigured. */
function parseContextAuthorization(data: unknown): PersonaContextAuthorization {
  if (typeof data !== 'object' || data === null) {
    return {
      general_memory: { status: 'unconfigured', destination_fingerprint: null },
      learned_profile: { status: 'unconfigured', destination_fingerprint: null },
    };
  }
  const authorization: Record<string, unknown> = { ...data };
  return {
    general_memory: parseSourceDecision(authorization.general_memory),
    learned_profile: parseSourceDecision(authorization.learned_profile),
  };
}

function parseDisclosureExamples(data: unknown): PersonaDisclosureExamples {
  if (typeof data !== 'object' || data === null) {
    throw new Error('The disclosure examples response was invalid.');
  }
  const examples: Record<string, unknown> = { ...data };
  if (
    !isStringArray(examples.general_memory) ||
    !isStringArray(examples.learned_profile) ||
    !isStringArray(examples.own_memories) ||
    !Array.isArray(examples.shared_vaults) ||
    typeof examples.disclosure_revision !== 'string'
  ) {
    throw new Error('The disclosure examples response was invalid.');
  }
  const sharedVaults = examples.shared_vaults.flatMap((entry: unknown) => {
    if (typeof entry !== 'object' || entry === null) {
      return [];
    }
    const vault: Record<string, unknown> = { ...entry };
    return typeof vault.namespace === 'string' && isStringArray(vault.examples)
      ? [{ namespace: vault.namespace, examples: vault.examples }]
      : [];
  });
  return {
    general_memory: examples.general_memory,
    learned_profile: examples.learned_profile,
    own_memories: examples.own_memories,
    shared_vaults: sharedVaults,
    disclosure_revision: examples.disclosure_revision,
    ...(typeof examples.class_fingerprint === 'string' || examples.class_fingerprint === null
      ? { class_fingerprint: examples.class_fingerprint }
      : {}),
    vault_grant_revision:
      typeof examples.vault_grant_revision === 'string' || examples.vault_grant_revision === null
        ? examples.vault_grant_revision
        : undefined,
  };
}

function parseSessionPersona(data: unknown): SessionPersona | null {
  if (data === null) {
    return null;
  }
  if (typeof data !== 'object') {
    throw new Error('The session persona response was invalid.');
  }
  const activation: Record<string, unknown> = { ...data };
  const { persona_id: personaId, persona_name: name, model_name: model, source, turn_id: turnId } = activation;
  if (
    (personaId !== null && typeof personaId !== 'string') ||
    (name !== null && typeof name !== 'string') ||
    (model !== null && typeof model !== 'string') ||
    (turnId !== null && typeof turnId !== 'string') ||
    (source !== 'invocation' && source !== 'sticky' && source !== 'explicit' && source !== 'default')
  ) {
    throw new Error('The session persona response was invalid.');
  }
  return { persona_id: personaId, persona_name: name, model_name: model, source, turn_id: turnId };
}

function parseKnowledgeDocument(data: unknown): PersonaKnowledgeDocument {
  if (typeof data !== 'object' || data === null) {
    throw new Error('The knowledge response was invalid.');
  }
  const document: Record<string, unknown> = { ...data };
  if (
    typeof document.id !== 'string' ||
    typeof document.title !== 'string' ||
    typeof document.title_explicit !== 'boolean' ||
    (document.source_kind !== 'upload' && document.source_kind !== 'url' && document.source_kind !== 'text') ||
    typeof document.source_label !== 'string' ||
    (document.source_url !== null && typeof document.source_url !== 'string') ||
    (document.status !== 'pending' &&
      document.status !== 'parsing' &&
      document.status !== 'indexing' &&
      document.status !== 'ready' &&
      document.status !== 'failed') ||
    (document.status_message !== null && typeof document.status_message !== 'string') ||
    typeof document.chunk_count !== 'number' ||
    typeof document.created_at !== 'string' ||
    typeof document.updated_at !== 'string'
  ) {
    throw new Error('The knowledge response was invalid.');
  }
  return {
    id: document.id,
    title: document.title,
    title_explicit: document.title_explicit,
    source_kind: document.source_kind,
    source_label: document.source_label,
    source_url: document.source_url,
    status: document.status,
    status_message: document.status_message,
    chunk_count: document.chunk_count,
    created_at: document.created_at,
    updated_at: document.updated_at,
  };
}

function parseEmbeddingModel(data: unknown): PersonaKnowledgeEmbeddingModel {
  if (typeof data !== 'object' || data === null) {
    throw new Error('The knowledge response was invalid.');
  }
  const model: Record<string, unknown> = { ...data };
  if (
    (model.phase !== 'idle' &&
      model.phase !== 'loading' &&
      model.phase !== 'downloading' &&
      model.phase !== 'ready' &&
      model.phase !== 'unavailable') ||
    typeof model.message !== 'string'
  ) {
    throw new Error('The knowledge response was invalid.');
  }
  return { phase: model.phase, message: model.message };
}

async function readError(response: Response): Promise<Error> {
  const body: unknown = await response.json().catch(() => null);
  const errorObject = typeof body === 'object' && body !== null ? Reflect.get(body, 'error') : undefined;
  const nested = typeof errorObject === 'object' && errorObject !== null ? errorObject : undefined;
  const messageValue = nested !== undefined ? Reflect.get(nested, 'message') : undefined;
  const codeValue = nested !== undefined ? Reflect.get(nested, 'code') : undefined;
  const topMessage = typeof body === 'object' && body !== null ? Reflect.get(body, 'message') : undefined;
  const error = new Error(
    typeof messageValue === 'string'
      ? messageValue
      : typeof topMessage === 'string'
        ? topMessage
        : `Request failed (${String(response.status)}).`,
  );
  if (typeof codeValue === 'string') {
    Reflect.set(error, 'code', codeValue);
  }
  return error;
}

async function readData(response: Response): Promise<unknown> {
  if (!response.ok) {
    throw await readError(response);
  }
  const body = (await response.json()) as PersonaResponse;
  return body.data;
}

function jsonInit(method: string, body: unknown): RequestInit {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

export function createPersonaApi(fetcher: typeof fetch): PersonaApi {
  const sessionPersonaUrl = (sessionId: string) => `/api/v1/sessions/${encodeURIComponent(sessionId)}/persona`;

  return {
    async listPersonas() {
      const data = await readData(await fetcher(PERSONAS_URL));
      if (!Array.isArray(data)) {
        throw new Error('The persona response was invalid.');
      }
      return data.map(parsePersona);
    },
    async createPersona(draft: PersonaDraft) {
      return parsePersona(await readData(await fetcher(PERSONAS_URL, jsonInit('POST', { persona: draft }))));
    },
    async updatePersona(
      id: string,
      draft: PersonaDraft,
      options?: { confirmContextDisclosure?: boolean | undefined; contextDisclosureRevision?: string | undefined },
    ) {
      const url = `${PERSONAS_URL}/${encodeURIComponent(id)}`;
      const body: Record<string, unknown> = { persona: draft };
      if (options?.confirmContextDisclosure === true) {
        body.confirm_context_disclosure = true;
      }
      if (options?.contextDisclosureRevision !== undefined) {
        body.context_disclosure_revision = options.contextDisclosureRevision;
      }
      return parsePersona(await readData(await fetcher(url, jsonInit('PUT', body))));
    },
    async getPersonaDisclosureExamples(personaId: string, vaultNamespace?: string, proposedModelName?: string) {
      const params = new URLSearchParams();
      if (vaultNamespace !== undefined) {
        params.set('vault_namespace', vaultNamespace);
      }
      if (proposedModelName !== undefined) {
        params.set('proposed_model_name', proposedModelName);
      }
      const queryString = params.toString();
      const query = queryString === '' ? '' : `?${queryString}`;
      const url = `${PERSONAS_URL}/${encodeURIComponent(personaId)}/context-disclosure-examples${query}`;
      return parseDisclosureExamples(await readData(await fetcher(url)));
    },
    async updatePersonaContextAuthorization(personaId: string, input: UpdatePersonaContextAuthorization) {
      const url = `${PERSONAS_URL}/${encodeURIComponent(personaId)}/context-authorization`;
      const body: Record<string, unknown> = {
        expected_authorization_revision: input.expected_authorization_revision,
      };
      if (input.general_memory !== undefined) {
        body.general_memory = input.general_memory;
      }
      if (input.learned_profile !== undefined) {
        body.learned_profile = input.learned_profile;
      }
      if (input.confirmed !== undefined) {
        body.confirmed = input.confirmed;
      }
      if (input.disclosure_revision !== undefined) {
        body.disclosure_revision = input.disclosure_revision;
      }
      return parsePersona(await readData(await fetcher(url, jsonInit('PATCH', body))));
    },
    async deletePersona(id: string) {
      const response = await fetcher(`${PERSONAS_URL}/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (!response.ok) {
        throw await readError(response);
      }
    },
    async getSessionPersona(sessionId: string) {
      return parseSessionPersona(await readData(await fetcher(sessionPersonaUrl(sessionId), { cache: 'no-store' })));
    },
    async setSessionPersona(sessionId: string, personaId: string | null) {
      const response = await fetcher(sessionPersonaUrl(sessionId), jsonInit('PUT', { persona_id: personaId }));
      return parseSessionPersona(await readData(response));
    },
    async listPersonaKnowledge(personaId: string) {
      const data = await readData(await fetcher(`${PERSONAS_URL}/${encodeURIComponent(personaId)}/knowledge`));
      if (!Array.isArray(data)) {
        throw new Error('The knowledge response was invalid.');
      }
      return data.map(parseKnowledgeDocument);
    },
    async createPersonaKnowledge(personaId: string, input: NewPersonaKnowledgeDocument) {
      const url = `${PERSONAS_URL}/${encodeURIComponent(personaId)}/knowledge`;
      return parseKnowledgeDocument(await readData(await fetcher(url, jsonInit('POST', input))));
    },
    async deletePersonaKnowledge(personaId: string, documentId: string) {
      const url = `${PERSONAS_URL}/${encodeURIComponent(personaId)}/knowledge/${encodeURIComponent(documentId)}`;
      const response = await fetcher(url, { method: 'DELETE' });
      if (!response.ok) {
        throw await readError(response);
      }
    },
    async getPersonaKnowledgeEmbeddingModel(personaId: string) {
      const url = `${PERSONAS_URL}/${encodeURIComponent(personaId)}/knowledge/embedding-model`;
      return parseEmbeddingModel(await readData(await fetcher(url)));
    },
  };
}
