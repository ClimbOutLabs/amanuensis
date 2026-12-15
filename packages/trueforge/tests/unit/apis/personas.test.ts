import { OpenAPIHono, z } from '@hono/zod-openapi';
import { AgentSpecSchema, Sessions } from '@truefoundry/trueforge-core/agent-session';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createLogger } from 'winston';
import { createPersonasRouter, createSessionPersonasRouter } from '../../../src/apis/personas';
import { TENANT_ID } from '../../../src/apis/sessions';
import { createAppErrorHandler } from '../../../src/app';
import type { RequestContext } from '../../../src/auth/identity';
import { migrateSqliteToLatest } from '../../../src/db/migrateSqlite';
import {
  destinationClassFingerprint,
  modelDestinationFingerprint,
  ModelPrivacyStore,
} from '../../../src/db/modelPrivacyStore';
import { createSqliteDb } from '../../../src/db/sqlite/client';
import { SqliteModelProviderStore } from '../../../src/db/sqlite/model-provider-store/SqliteModelProviderStore';
import { SqlitePersonaStore } from '../../../src/db/sqlite/persona-store/SqlitePersonaStore';
import { SqlitePersonalizationStore } from '../../../src/db/sqlite/personalization-store/SqlitePersonalizationStore';
import { SqliteSessionStore } from '../../../src/db/sqlite/session-store/SqliteSessionStore';
import { personaKnowledgeLocation } from '../../../src/personaKnowledge/knowledgePaths';

const userA: RequestContext = {
  tenant_id: 'default',
  subject: { id: 'user-a', type: 'user', display_name: 'user-a' },
  roles: [],
  user_credential: null,
};
const userB: RequestContext = {
  tenant_id: 'default',
  subject: { id: 'user-b', type: 'user', display_name: 'user-b' },
  roles: [],
  user_credential: null,
};

const MODEL_FQN = 'scripted/scripted-model';

function jsonInit(method: string, body: unknown): RequestInit {
  return { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
}

function personaBody(overrides: Record<string, unknown> = {}) {
  return {
    persona: {
      display_name: 'Zara',
      aliases: ['Z'],
      instructions: 'Answer plainly.',
      model_name: MODEL_FQN,
      ...overrides,
    },
  };
}

async function setup() {
  const db = createSqliteDb(':memory:');
  await migrateSqliteToLatest(db);
  const modelProviderStore = new SqliteModelProviderStore(db);
  await modelProviderStore.upsertProvider({
    tenant_id: TENANT_ID,
    name: 'scripted',
    manifest: {
      type: 'custom',
      name: 'scripted',
      // A public IP address, not a name: the provider is judged by the address check when a
      // model is resolved, and a fixture name's resolution depends on the machine's DNS.
      base_url: 'https://93.184.216.34/v1',
      auth: { api_key: 'sk-test' },
      models: [
        {
          model_id: 'scripted-model',
          name: 'scripted-model',
          properties: { context_length: 128000, max_output_tokens: 4096 },
        },
      ],
    },
  });
  const modelPrivacyStore = new ModelPrivacyStore(db);
  const personaStore = new SqlitePersonaStore(db);
  const sessionStore = new SqliteSessionStore(db);
  const knowledgeDir = await mkdtemp(path.join(tmpdir(), 'personas-knowledge-'));
  let user = userA;
  // Mounted behind the app's own error handler so a thrown HTTPException is
  // judged as the JSON the API actually returns, not as a bare text body.
  const mount = (router: OpenAPIHono): OpenAPIHono => {
    const app = new OpenAPIHono();
    app.route('/', router);
    app.onError(createAppErrorHandler({ logger: createLogger({ silent: true }) }));
    return app;
  };
  const personas = mount(
    createPersonasRouter({
      personaStore,
      modelPrivacyStore,
      personalizationStore: new SqlitePersonalizationStore(db),
      logger: createLogger({ silent: true }),
      resolveModelProviderStore: () => modelProviderStore,
      resolveRequestContext: () => user,
      knowledgeDir,
      ensureAmanGuide: () => Promise.resolve(true),
    }),
  );
  const sessionPersonas = mount(
    createSessionPersonasRouter({ personaStore, sessionStore, resolveRequestContext: () => user }),
  );

  const createSession = async (sessionId: string) => {
    await new Sessions({ sessionStore }).create({
      tenant_id: TENANT_ID,
      session_id: sessionId,
      created_by_subject: {
        subject_id: userA.subject.id,
        subject_type: 'user',
        subject_display_name: userA.subject.id,
      },
      external_id: null,
      agent: { type: 'inline', spec: AgentSpecSchema.parse({ model: { name: MODEL_FQN } }) },
    });
  };

  return {
    personas,
    sessionPersonas,
    createSession,
    personaStore,
    modelProviderStore,
    modelPrivacyStore,
    knowledgeDir,
    as: (next: RequestContext) => {
      user = next;
    },
  };
}

describe('personas router', () => {
  it('creates, lists, edits, and deletes a persona for its owner only', async () => {
    const { personas, as } = await setup();

    const created = await personas.request('/', jsonInit('POST', personaBody()));
    expect(created.status).toBe(201);
    const { data: persona } = (await created.json()) as { data: { id: string; display_name: string } };
    expect(persona.display_name).toBe('Zara');

    const listed = (await (await personas.request('/')).json()) as { data: unknown[] };
    expect(listed.data).toHaveLength(1);

    as(userB);
    expect(((await (await personas.request('/')).json()) as { data: unknown[] }).data).toHaveLength(0);
    // Another user's id must not be reachable, even with the exact identifier.
    expect((await personas.request(`/${persona.id}`, jsonInit('PUT', personaBody()))).status).toBe(404);

    as(userA);
    const renamed = await personas.request(`/${persona.id}`, jsonInit('PUT', personaBody({ display_name: 'Nova' })));
    expect(renamed.status).toBe(200);
    expect(((await renamed.json()) as { data: { display_name: string } }).data.display_name).toBe('Nova');

    expect((await personas.request(`/${persona.id}`, { method: 'DELETE' })).status).toBe(200);
    expect(((await (await personas.request('/')).json()) as { data: unknown[] }).data).toHaveLength(0);
  });

  it('deletes a knowledge library only for the owner of its persona', async () => {
    const { personas, knowledgeDir, as } = await setup();
    const { data: persona } = z
      .object({ data: z.object({ id: z.string() }) })
      .parse(await (await personas.request('/', jsonInit('POST', personaBody()))).json());
    // Synthetic library files: the database, its SQLite sidecars, and a pending upload blob.
    const { dbPath } = personaKnowledgeLocation({ knowledgeDir, tenantId: TENANT_ID, personaId: persona.id });
    const blobDir = path.join(knowledgeDir, TENANT_ID, `${persona.id}.blobs`);
    const blob = path.join(blobDir, 'doc-1.bin');
    const libraryFiles = [dbPath, `${dbPath}-wal`, `${dbPath}-shm`, blob];
    await mkdir(blobDir, { recursive: true });
    for (const file of libraryFiles) {
      await writeFile(file, 'synthetic library bytes');
    }

    as(userB);
    const denied = await personas.request(`/${persona.id}`, { method: 'DELETE' });
    expect(denied.status).toBe(404);
    expect(libraryFiles.map(file => existsSync(file))).toEqual([true, true, true, true]);

    as(userA);
    expect((await personas.request(`/${persona.id}`, { method: 'DELETE' })).status).toBe(200);
    expect(libraryFiles.map(file => existsSync(file))).toEqual([false, false, false, false]);
    expect(existsSync(blobDir)).toBe(false);
    expect((await personas.request(`/${persona.id}`, { method: 'DELETE' })).status).toBe(404);
  });

  it('refuses a name or alias another persona already answers to', async () => {
    const { personas } = await setup();
    await personas.request('/', jsonInit('POST', personaBody()));

    const sameName = await personas.request('/', jsonInit('POST', personaBody({ display_name: 'zara', aliases: [] })));
    expect(sameName.status).toBe(409);

    const aliasCollidesWithName = await personas.request(
      '/',
      jsonInit('POST', personaBody({ display_name: 'Nova', aliases: ['ZARA'] })),
    );
    expect(aliasCollidesWithName.status).toBe(409);

    const aliasCollidesWithAlias = await personas.request(
      '/',
      jsonInit('POST', personaBody({ display_name: 'Nova', aliases: ['z'] })),
    );
    expect(aliasCollidesWithAlias.status).toBe(409);
    expect(((await aliasCollidesWithAlias.json()) as { error: { message: string } }).error.message).toContain('z');
  });

  it.each([
    { aliases: ['zara'], conflict: 'display name' },
    { aliases: ['Z', ' z '], conflict: 'alias' },
  ])('returns a clear client error for duplicate $conflict names within one persona', async ({ aliases }) => {
    const { personas } = await setup();
    const response = await personas.request('/', jsonInit('POST', personaBody({ aliases })));
    expect(response.status).toBe(400);
    expect(((await response.json()) as { error: { message: string } }).error.message).toContain(
      'after trimming and case-folding',
    );
  });

  it('lets a persona keep its own names while editing something else', async () => {
    const { personas } = await setup();
    const created = await personas.request('/', jsonInit('POST', personaBody()));
    const { data } = (await created.json()) as { data: { id: string } };

    const edited = await personas.request(
      `/${data.id}`,
      jsonInit('PUT', personaBody({ instructions: 'Answer briefly.' })),
    );
    expect(edited.status).toBe(200);
  });

  it('refuses a persona bound to a model that is not configured', async () => {
    const { personas } = await setup();
    const response = await personas.request('/', jsonInit('POST', personaBody({ model_name: 'nowhere/ghost-model' })));
    expect(response.status).toBe(422);
    expect(((await response.json()) as { error: { message: string } }).error.message).toContain('unavailable');
  });

  it('returns 404 for a missing persona before validating its model', async () => {
    const { personas } = await setup();
    const response = await personas.request(
      '/missing-persona',
      jsonInit('PUT', personaBody({ model_name: 'nowhere/ghost-model' })),
    );
    expect(response.status).toBe(404);
    expect(((await response.json()) as { error: { message: string } }).error.message).toContain('Persona not found');
  });

  it('rejects an empty role and an oversized alias list before anything is stored', async () => {
    const { personas } = await setup();
    expect((await personas.request('/', jsonInit('POST', personaBody({ instructions: '   ' })))).status).toBe(400);
    expect(
      (
        await personas.request(
          '/',
          jsonInit('POST', personaBody({ aliases: ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8', 'a9'] })),
        )
      ).status,
    ).toBe(400);
    expect(((await (await personas.request('/')).json()) as { data: unknown[] }).data).toHaveLength(0);
  });

  it('refuses to re-stamp a granted source for a new external recipient without fresh disclosure (F3/V5)', async () => {
    const { personas, personaStore } = await setup();
    const created = await personas.request('/', jsonInit('POST', personaBody()));
    const { data: persona } = z.object({ data: z.object({ id: z.string() }) }).parse(await created.json());
    await personaStore.updatePersonaContextAuthorization({
      tenant_id: TENANT_ID,
      created_by: userA.subject.id,
      updated_by: userA.subject.id,
      id: persona.id,
      authorization: {
        general_memory: { status: 'granted', destination_fingerprint: 'stale-destination' },
        learned_profile: { status: 'denied', destination_fingerprint: null },
      },
      expected_authorization_revision: 0,
    });
    const restamp = await personas.request(
      `/${persona.id}/context-authorization`,
      jsonInit('PATCH', { general_memory: 'granted', expected_authorization_revision: 1 }),
    );
    expect(restamp.status).toBe(422);
    const stored = await personaStore.getPersona({
      tenant_id: TENANT_ID,
      created_by: userA.subject.id,
      id: persona.id,
    });
    expect(stored?.context_authorization.general_memory.destination_fingerprint).toBe('stale-destination');
  });

  it('refuses to grant a source for a model that cannot be classified, instead of stamping null', async () => {
    const { personas, personaStore, modelProviderStore } = await setup();
    const created = await personas.request('/', jsonInit('POST', personaBody()));
    const { data: persona } = z.object({ data: z.object({ id: z.string() }) }).parse(await created.json());
    // The persona's model leaves the catalog, so no destination can be fingerprinted for it.
    await modelProviderStore.upsertProvider({
      tenant_id: TENANT_ID,
      name: 'scripted',
      manifest: {
        type: 'custom',
        name: 'scripted',
        base_url: 'https://93.184.216.34/v1',
        auth: { api_key: 'sk-test' },
        models: [],
      },
    });

    const refused = await personas.request(
      `/${persona.id}/context-authorization`,
      jsonInit('PATCH', {
        general_memory: 'granted',
        learned_profile: 'denied',
        expected_authorization_revision: 0,
      }),
    );
    expect(refused.status).toBe(422);
    const refusal = z
      .object({ error: z.object({ message: z.string(), code: z.string().nullable().optional() }) })
      .parse(await refused.json());
    expect(refusal.error.message).toContain('could not be verified');
    expect(refusal.error.code).toBe('model_unverifiable');
    const stored = await personaStore.getPersona({
      tenant_id: TENANT_ID,
      created_by: userA.subject.id,
      id: persona.id,
    });
    expect(stored?.context_authorization.general_memory).toEqual({
      status: 'unconfigured',
      destination_fingerprint: null,
    });
    expect(stored?.context_authorization.learned_profile).toEqual({
      status: 'unconfigured',
      destination_fingerprint: null,
    });
  });

  it('lets one source be revoked on an unclassifiable model while preserving the other grant', async () => {
    const { personas, personaStore, modelProviderStore } = await setup();
    const created = await personas.request('/', jsonInit('POST', personaBody()));
    const { data: persona } = z.object({ data: z.object({ id: z.string() }) }).parse(await created.json());
    await personaStore.updatePersonaContextAuthorization({
      tenant_id: TENANT_ID,
      created_by: userA.subject.id,
      updated_by: userA.subject.id,
      id: persona.id,
      authorization: {
        general_memory: { status: 'granted', destination_fingerprint: 'fp-gm' },
        learned_profile: { status: 'granted', destination_fingerprint: 'fp-lp' },
      },
      expected_authorization_revision: 0,
    });
    await modelProviderStore.upsertProvider({
      tenant_id: TENANT_ID,
      name: 'scripted',
      manifest: {
        type: 'custom',
        name: 'scripted',
        base_url: 'https://93.184.216.34/v1',
        auth: { api_key: 'sk-test' },
        models: [],
      },
    });

    const revoked = await personas.request(
      `/${persona.id}/context-authorization`,
      jsonInit('PATCH', {
        general_memory: 'denied',
        learned_profile: 'granted',
        expected_authorization_revision: 1,
      }),
    );
    expect(revoked.status).toBe(200);
    const stored = await personaStore.getPersona({
      tenant_id: TENANT_ID,
      created_by: userA.subject.id,
      id: persona.id,
    });
    expect(stored?.context_authorization.general_memory).toEqual({ status: 'denied', destination_fingerprint: null });
    expect(stored?.context_authorization.learned_profile).toEqual({
      status: 'granted',
      destination_fingerprint: 'fp-lp',
    });
  });

  it('refuses a persona update bound to a model that is no longer configured, leaving the row unchanged', async () => {
    const { personas, personaStore, modelProviderStore } = await setup();
    const created = await personas.request('/', jsonInit('POST', personaBody()));
    const { data: persona } = z.object({ data: z.object({ id: z.string() }) }).parse(await created.json());
    await modelProviderStore.upsertProvider({
      tenant_id: TENANT_ID,
      name: 'scripted',
      manifest: {
        type: 'custom',
        name: 'scripted',
        base_url: 'https://93.184.216.34/v1',
        auth: { api_key: 'sk-test' },
        models: [],
      },
    });

    const refused = await personas.request(
      `/${persona.id}`,
      jsonInit('PUT', personaBody({ instructions: 'Answer briefly.' })),
    );
    expect(refused.status).toBe(422);
    const stored = await personaStore.getPersona({
      tenant_id: TENANT_ID,
      created_by: userA.subject.id,
      id: persona.id,
    });
    expect(stored?.instructions).toBe('Answer plainly.');
  });

  it('re-confirms a stale external grant only with a matching disclosure revision', async () => {
    const { personas, personaStore } = await setup();
    const created = await personas.request('/', jsonInit('POST', personaBody()));
    const { data: persona } = z.object({ data: z.object({ id: z.string() }) }).parse(await created.json());
    const destination = modelDestinationFingerprint({
      provider_type: 'custom',
      base_url: 'https://93.184.216.34/v1',
      model_id: 'scripted-model',
    });
    const currentClass = destinationClassFingerprint({
      destination_fingerprint: destination,
      designated_private: false,
    });
    await personaStore.updatePersonaContextAuthorization({
      tenant_id: TENANT_ID,
      created_by: userA.subject.id,
      updated_by: userA.subject.id,
      id: persona.id,
      authorization: {
        general_memory: { status: 'granted', destination_fingerprint: 'stale-destination' },
        learned_profile: { status: 'denied', destination_fingerprint: null },
      },
      expected_authorization_revision: 0,
    });

    const examplesResponse = await personas.request(`/${persona.id}/context-disclosure-examples`);
    expect(examplesResponse.status).toBe(200);
    const examples = z
      .object({ data: z.object({ disclosure_revision: z.string(), class_fingerprint: z.string().nullable() }) })
      .parse(await examplesResponse.json());
    expect(examples.data.class_fingerprint).toBe(currentClass);

    const wrongRevision = await personas.request(
      `/${persona.id}/context-authorization`,
      jsonInit('PATCH', {
        general_memory: 'granted',
        confirmed: true,
        disclosure_revision: 'not-the-reviewed-revision',
        expected_authorization_revision: 1,
      }),
    );
    expect(wrongRevision.status).toBe(409);
    const afterWrong = await personaStore.getPersona({
      tenant_id: TENANT_ID,
      created_by: userA.subject.id,
      id: persona.id,
    });
    expect(afterWrong?.context_authorization.general_memory.destination_fingerprint).toBe('stale-destination');

    const confirmed = await personas.request(
      `/${persona.id}/context-authorization`,
      jsonInit('PATCH', {
        general_memory: 'granted',
        confirmed: true,
        disclosure_revision: examples.data.disclosure_revision,
        expected_authorization_revision: 1,
      }),
    );
    expect(confirmed.status).toBe(200);
    const stored = await personaStore.getPersona({
      tenant_id: TENANT_ID,
      created_by: userA.subject.id,
      id: persona.id,
    });
    expect(stored?.context_authorization.general_memory).toEqual({
      status: 'granted',
      destination_fingerprint: currentClass,
    });
  });

  it('re-confirms a stale sibling in the same confirmed save that first decides the other source', async () => {
    const { personas, personaStore } = await setup();
    const created = await personas.request('/', jsonInit('POST', personaBody()));
    const { data: persona } = z.object({ data: z.object({ id: z.string() }) }).parse(await created.json());
    await personaStore.updatePersonaContextAuthorization({
      tenant_id: TENANT_ID,
      created_by: userA.subject.id,
      updated_by: userA.subject.id,
      id: persona.id,
      authorization: {
        general_memory: { status: 'granted', destination_fingerprint: 'stale-destination' },
        learned_profile: { status: 'unconfigured', destination_fingerprint: null },
      },
      expected_authorization_revision: 0,
    });

    const examplesResponse = await personas.request(`/${persona.id}/context-disclosure-examples`);
    expect(examplesResponse.status).toBe(200);
    const examples = z
      .object({ data: z.object({ disclosure_revision: z.string() }) })
      .parse(await examplesResponse.json());

    const confirmed = await personas.request(
      `/${persona.id}/context-authorization`,
      jsonInit('PATCH', {
        general_memory: 'granted',
        learned_profile: 'denied',
        confirmed: true,
        disclosure_revision: examples.data.disclosure_revision,
        expected_authorization_revision: 1,
      }),
    );
    expect(confirmed.status).toBe(200);
    const stored = await personaStore.getPersona({
      tenant_id: TENANT_ID,
      created_by: userA.subject.id,
      id: persona.id,
    });
    expect(stored?.context_authorization.learned_profile).toEqual({ status: 'denied', destination_fingerprint: null });
    expect(stored?.context_authorization.general_memory.destination_fingerprint).not.toBe('stale-destination');
    expect(stored?.context_authorization.general_memory.destination_fingerprint).not.toBeNull();
  });

  it('restamps a stale grant for a designated-private model on re-save and reports the current fingerprint', async () => {
    const { personas, personaStore, modelPrivacyStore } = await setup();
    const created = await personas.request('/', jsonInit('POST', personaBody()));
    const { data: persona } = z.object({ data: z.object({ id: z.string() }) }).parse(await created.json());
    const destination = modelDestinationFingerprint({
      provider_type: 'custom',
      base_url: 'https://93.184.216.34/v1',
      model_id: 'scripted-model',
    });
    const currentClass = destinationClassFingerprint({
      destination_fingerprint: destination,
      designated_private: true,
    });
    await modelPrivacyStore.setDesignation({
      tenant_id: TENANT_ID,
      provider_name: 'scripted',
      model_id: 'scripted-model',
      destination_fingerprint: destination,
      designated_private: true,
    });
    await personaStore.updatePersonaContextAuthorization({
      tenant_id: TENANT_ID,
      created_by: userA.subject.id,
      updated_by: userA.subject.id,
      id: persona.id,
      authorization: {
        general_memory: { status: 'granted', destination_fingerprint: null },
        learned_profile: { status: 'granted', destination_fingerprint: 'stale-destination' },
      },
      expected_authorization_revision: 0,
    });

    const examples = await personas.request(`/${persona.id}/context-disclosure-examples`);
    expect(examples.status).toBe(200);
    const { data } = z
      .object({ data: z.object({ class_fingerprint: z.string().nullable() }) })
      .parse(await examples.json());
    expect(data.class_fingerprint).toBe(currentClass);

    const restamped = await personas.request(
      `/${persona.id}/context-authorization`,
      jsonInit('PATCH', {
        general_memory: 'granted',
        learned_profile: 'granted',
        expected_authorization_revision: 1,
      }),
    );
    expect(restamped.status).toBe(200);
    const stored = await personaStore.getPersona({
      tenant_id: TENANT_ID,
      created_by: userA.subject.id,
      id: persona.id,
    });
    expect(stored?.context_authorization.general_memory).toEqual({
      status: 'granted',
      destination_fingerprint: currentClass,
    });
    expect(stored?.context_authorization.learned_profile).toEqual({
      status: 'granted',
      destination_fingerprint: currentClass,
    });
  });

  it('moves a persona from a private to an external model only with a matching disclosure revision, restamping grants', async () => {
    const { personas, personaStore, modelPrivacyStore, modelProviderStore } = await setup();
    await modelProviderStore.upsertProvider({
      tenant_id: TENANT_ID,
      name: 'other',
      manifest: {
        type: 'custom',
        name: 'other',
        base_url: 'https://93.184.216.34/v1',
        auth: { api_key: 'sk-test' },
        models: [
          {
            model_id: 'other-model',
            name: 'other-model',
            properties: { context_length: 128000, max_output_tokens: 4096 },
          },
        ],
      },
    });
    const created = await personas.request('/', jsonInit('POST', personaBody()));
    const { data: persona } = z.object({ data: z.object({ id: z.string() }) }).parse(await created.json());
    const privateDestination = modelDestinationFingerprint({
      provider_type: 'custom',
      base_url: 'https://93.184.216.34/v1',
      model_id: 'scripted-model',
    });
    const privateClass = destinationClassFingerprint({
      destination_fingerprint: privateDestination,
      designated_private: true,
    });
    await modelPrivacyStore.setDesignation({
      tenant_id: TENANT_ID,
      provider_name: 'scripted',
      model_id: 'scripted-model',
      destination_fingerprint: privateDestination,
      designated_private: true,
    });
    await personaStore.updatePersonaContextAuthorization({
      tenant_id: TENANT_ID,
      created_by: userA.subject.id,
      updated_by: userA.subject.id,
      id: persona.id,
      authorization: {
        general_memory: { status: 'granted', destination_fingerprint: privateClass },
        learned_profile: { status: 'denied', destination_fingerprint: null },
      },
      expected_authorization_revision: 0,
    });

    const unconfirmed = await personas.request(
      `/${persona.id}`,
      jsonInit('PUT', personaBody({ model_name: 'other/other-model' })),
    );
    expect(unconfirmed.status).toBe(422);

    const examplesResponse = await personas.request(
      `/${persona.id}/context-disclosure-examples?proposed_model_name=${encodeURIComponent('other/other-model')}`,
    );
    expect(examplesResponse.status).toBe(200);
    const examples = z
      .object({ data: z.object({ disclosure_revision: z.string() }) })
      .parse(await examplesResponse.json());

    const wrongRevision = await personas.request(
      `/${persona.id}`,
      jsonInit('PUT', {
        persona: {
          display_name: 'Zara',
          aliases: ['Z'],
          instructions: 'Answer plainly.',
          model_name: 'other/other-model',
        },
        confirm_context_disclosure: true,
        context_disclosure_revision: 'not-the-reviewed-revision',
      }),
    );
    expect(wrongRevision.status).toBe(409);
    const afterWrong = await personaStore.getPersona({
      tenant_id: TENANT_ID,
      created_by: userA.subject.id,
      id: persona.id,
    });
    expect(afterWrong?.model_name).toBe(MODEL_FQN);
    expect(afterWrong?.context_authorization.general_memory.destination_fingerprint).toBe(privateClass);

    const confirmed = await personas.request(
      `/${persona.id}`,
      jsonInit('PUT', {
        persona: {
          display_name: 'Zara',
          aliases: ['Z'],
          instructions: 'Answer plainly.',
          model_name: 'other/other-model',
        },
        confirm_context_disclosure: true,
        context_disclosure_revision: examples.data.disclosure_revision,
      }),
    );
    expect(confirmed.status).toBe(200);
    const externalClass = destinationClassFingerprint({
      destination_fingerprint: modelDestinationFingerprint({
        provider_type: 'custom',
        base_url: 'https://93.184.216.34/v1',
        model_id: 'other-model',
      }),
      designated_private: false,
    });
    const stored = await personaStore.getPersona({
      tenant_id: TENANT_ID,
      created_by: userA.subject.id,
      id: persona.id,
    });
    expect(stored?.model_name).toBe('other/other-model');
    expect(stored?.context_authorization.general_memory).toEqual({
      status: 'granted',
      destination_fingerprint: externalClass,
    });
  });

  it('refuses a new grant with a retryable 503 when classification lookup fails', async () => {
    const { personas, personaStore, modelProviderStore } = await setup();
    const created = await personas.request('/', jsonInit('POST', personaBody()));
    const { data: persona } = z.object({ data: z.object({ id: z.string() }) }).parse(await created.json());
    const original = modelProviderStore.getProvider.bind(modelProviderStore);
    modelProviderStore.getProvider = async () => {
      throw new Error('store unavailable');
    };
    try {
      const refused = await personas.request(
        `/${persona.id}/context-authorization`,
        jsonInit('PATCH', {
          general_memory: 'granted',
          learned_profile: 'denied',
          expected_authorization_revision: 0,
        }),
      );
      expect(refused.status).toBe(503);
      const refusal = z
        .object({ error: z.object({ message: z.string(), code: z.string().nullable().optional() }) })
        .parse(await refused.json());
      expect(refusal.error.code).toBe('model_unverifiable');
      expect(refusal.error.message).toContain('Try again');
    } finally {
      modelProviderStore.getProvider = original;
    }
    const stored = await personaStore.getPersona({
      tenant_id: TENANT_ID,
      created_by: userA.subject.id,
      id: persona.id,
    });
    expect(stored?.context_authorization.general_memory.status).toBe('unconfigured');
  });

  it('keeps context decisions and disclosure examples owner-scoped', async () => {
    const { personas, as } = await setup();
    const created = await personas.request('/', jsonInit('POST', personaBody()));
    const { data: persona } = z.object({ data: z.object({ id: z.string() }) }).parse(await created.json());

    as(userB);
    const patch = await personas.request(
      `/${persona.id}/context-authorization`,
      jsonInit('PATCH', { general_memory: 'granted', expected_authorization_revision: 0 }),
    );
    expect(patch.status).toBe(404);
    const examples = await personas.request(`/${persona.id}/context-disclosure-examples`);
    expect(examples.status).toBe(404);
  });

  it('refuses a disclosure preview for a vault the caller does not own (V1)', async () => {
    const { personas } = await setup();
    const created = await personas.request('/', jsonInit('POST', personaBody()));
    const { data: persona } = z.object({ data: z.object({ id: z.string() }) }).parse(await created.json());
    const foreign = await personas.request(
      `/${persona.id}/context-disclosure-examples?vault_namespace=persona:Stranger`,
    );
    expect(foreign.status).toBe(400);
    const generalMemory = await personas.request(`/${persona.id}/context-disclosure-examples?vault_namespace=default`);
    expect(generalMemory.status).toBe(400);
  });

  it('returns the exact persona text the model would receive', async () => {
    const { personas } = await setup();
    const created = await personas.request('/', jsonInit('POST', personaBody()));
    const { data } = (await created.json()) as { data: { id: string } };

    const context = await personas.request(`/${data.id}/context`);
    expect(context.status).toBe(200);
    const body = (await context.json()) as { data: { injected_context: string; model_name: string } };
    expect(body.data.injected_context).toContain('<persona-name>Zara</persona-name>');
    expect(body.data.model_name).toBe(MODEL_FQN);
  });
});

describe('session persona router', () => {
  it('starts on the default assistant and records an explicit activation', async () => {
    const { personas, sessionPersonas, createSession } = await setup();
    await createSession('s1');
    const { data: persona } = (await (await personas.request('/', jsonInit('POST', personaBody()))).json()) as {
      data: { id: string };
    };

    const initial = await sessionPersonas.request('/s1/persona');
    expect(initial.headers.get('cache-control')).toBe('private, no-store');
    expect(await initial.json()).toEqual({ data: null });

    const activated = await sessionPersonas.request('/s1/persona', jsonInit('PUT', { persona_id: persona.id }));
    expect(activated.status).toBe(200);
    const activation = (await activated.json()) as { data: Record<string, unknown> };
    expect(activation.data).toMatchObject({ persona_name: 'Zara', source: 'explicit', turn_id: null });

    const active = (await (await sessionPersonas.request('/s1/persona')).json()) as {
      data: { persona_id: string };
    };
    expect(active.data.persona_id).toBe(persona.id);
  });

  it('returns to the default assistant without erasing what came before', async () => {
    const { personas, sessionPersonas, createSession } = await setup();
    await createSession('s1');
    const { data: persona } = (await (await personas.request('/', jsonInit('POST', personaBody()))).json()) as {
      data: { id: string };
    };
    await sessionPersonas.request('/s1/persona', jsonInit('PUT', { persona_id: persona.id }));

    const cleared = await sessionPersonas.request('/s1/persona', jsonInit('PUT', { persona_id: null }));
    expect(cleared.status).toBe(200);
    expect((await cleared.json()) as unknown).toMatchObject({
      data: { persona_id: null, persona_name: null, source: 'default' },
    });

    const log = (await (await sessionPersonas.request('/s1/persona-activations')).json()) as {
      data: { source: string }[];
    };
    // Newest first: the return to default, then the activation it undid.
    expect(log.data.map(entry => entry.source)).toEqual(['default', 'explicit']);
  });

  it('keeps one chat’s persona out of another chat', async () => {
    const { personas, sessionPersonas, createSession } = await setup();
    await createSession('s1');
    await createSession('s2');
    const { data: persona } = (await (await personas.request('/', jsonInit('POST', personaBody()))).json()) as {
      data: { id: string };
    };
    await sessionPersonas.request('/s1/persona', jsonInit('PUT', { persona_id: persona.id }));

    expect(await (await sessionPersonas.request('/s2/persona')).json()).toEqual({ data: null });
  });

  it('reports the default assistant once the active persona is deleted', async () => {
    const { personas, sessionPersonas, createSession, personaStore } = await setup();
    await createSession('s1');
    const { data: persona } = (await (await personas.request('/', jsonInit('POST', personaBody()))).json()) as {
      data: { id: string };
    };
    await sessionPersonas.request('/s1/persona', jsonInit('PUT', { persona_id: persona.id }));

    expect((await personas.request(`/${persona.id}`, { method: 'DELETE' })).status).toBe(200);

    // The activation log outlives the persona, so the newest row still names
    // it. What answers the next turn is the default assistant, and this is
    // where the UI reads that from.
    expect(await (await sessionPersonas.request('/s1/persona')).json()).toEqual({ data: null });

    // Resolution is scoped to the owner: another user's persona sharing the id
    // is a different persona and must not bring the indicator back.
    await personaStore.createPersona({
      tenant_id: TENANT_ID,
      created_by: userB.subject.id,
      updated_by: userB.subject.id,
      id: persona.id,
      display_name: 'Zara',
      aliases: [],
      instructions: 'Answer plainly.',
      model_name: MODEL_FQN,
    });
    expect(await (await sessionPersonas.request('/s1/persona')).json()).toEqual({ data: null });

    // Provenance is untouched by the deletion.
    const log = (await (await sessionPersonas.request('/s1/persona-activations')).json()) as {
      data: { persona_id: string | null; persona_name: string | null }[];
    };
    expect(log.data[0]).toMatchObject({ persona_id: persona.id, persona_name: 'Zara' });
  });

  it('refuses a persona that does not exist and a chat the caller does not own', async () => {
    const { sessionPersonas, createSession, as } = await setup();
    await createSession('s1');

    expect((await sessionPersonas.request('/s1/persona', jsonInit('PUT', { persona_id: 'nope' }))).status).toBe(404);
    expect((await sessionPersonas.request('/missing/persona')).status).toBe(404);

    as(userB);
    expect((await sessionPersonas.request('/s1/persona')).status).toBe(403);
    expect((await sessionPersonas.request('/s1/persona', jsonInit('PUT', { persona_id: null }))).status).toBe(403);
    expect((await sessionPersonas.request('/s1/persona-activations')).status).toBe(403);
  });
});
