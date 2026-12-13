import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPersonaApi } from '../src/personaApi';

const persona = {
  id: 'p-zara',
  display_name: 'Zara',
  aliases: ['Z'],
  instructions: 'Answer as a careful archivist.',
  model_name: 'anthropic/haiku',
  context_authorization: {
    general_memory: { status: 'granted', destination_fingerprint: 'fp-general' },
    learned_profile: { status: 'denied', destination_fingerprint: null },
  },
  authorization_revision: 3,
};

const draft = {
  display_name: persona.display_name,
  aliases: persona.aliases,
  instructions: persona.instructions,
  model_name: persona.model_name,
};

function recordingApi() {
  const requests: Request[] = [];
  const api = createPersonaApi(async (input, init) => {
    const request = new Request(new URL(String(input), 'http://localhost'), init);
    requests.push(request);
    const path = new URL(request.url).pathname;
    if (request.method === 'GET' && path === '/api/v1/personas') {
      return Response.json({ data: [persona] });
    }
    if (path.endsWith('/persona')) {
      return Response.json({
        data: {
          id: 'a-1',
          session_id: 'sess-1',
          turn_id: null,
          persona_id: persona.id,
          persona_name: persona.display_name,
          model_name: persona.model_name,
          source: 'explicit',
          created_at: '2026-08-27T00:00:00.000Z',
        },
      });
    }
    if (request.method === 'DELETE') {
      return Response.json({});
    }
    return Response.json({ data: persona });
  });
  return { api, requests };
}

test('persona API speaks the server’s snake_case wire shape on every route', async () => {
  const { api, requests } = recordingApi();

  assert.deepEqual(await api.listPersonas(), [persona]);
  assert.deepEqual(await api.createPersona(draft), persona);
  assert.deepEqual(await api.updatePersona(persona.id, draft), persona);
  await api.deletePersona(persona.id);
  await api.getSessionPersona('sess-1');
  await api.setSessionPersona('sess-1', persona.id);

  assert.deepEqual(
    requests.map(request => [request.method, new URL(request.url).pathname]),
    [
      ['GET', '/api/v1/personas'],
      ['POST', '/api/v1/personas'],
      ['PUT', '/api/v1/personas/p-zara'],
      ['DELETE', '/api/v1/personas/p-zara'],
      ['GET', '/api/v1/sessions/sess-1/persona'],
      ['PUT', '/api/v1/sessions/sess-1/persona'],
    ],
  );

  const [, create, , , , setActive] = requests;
  assert.ok(create && setActive);
  assert.deepEqual(await create.json(), { persona: draft });
  assert.deepEqual(await setActive.json(), { persona_id: persona.id });

  const sessionPersonaGet = requests[4];
  assert.ok(sessionPersonaGet);
  assert.equal(sessionPersonaGet.cache, 'no-store');
});

test('persona API sends null to return the chat to the default assistant', async () => {
  const bodies: unknown[] = [];
  const api = createPersonaApi(async (_input, init) => {
    bodies.push(JSON.parse(String(init?.body)));
    return Response.json({
      data: {
        id: 'a-2',
        session_id: 'sess-1',
        turn_id: null,
        persona_id: null,
        persona_name: null,
        model_name: null,
        source: 'default',
        created_at: '2026-08-27T00:00:00.000Z',
      },
    });
  });

  const cleared = await api.setSessionPersona('sess-1', null);

  assert.deepEqual(bodies, [{ persona_id: null }]);
  assert.deepEqual(cleared, {
    persona_id: null,
    persona_name: null,
    model_name: null,
    source: 'default',
    turn_id: null,
  });
});

test('persona API reads a chat that never left the default assistant as null', async () => {
  const api = createPersonaApi(async () => Response.json({ data: null }));
  assert.equal(await api.getSessionPersona('sess-1'), null);
});

test('persona API rejects a malformed persona rather than handing it to the UI', async () => {
  const api = createPersonaApi(async () => Response.json({ data: [{ ...persona, aliases: 'Z' }] }));
  await assert.rejects(api.listPersonas(), /persona response was invalid/i);
});

test('persona API surfaces the server’s conflict message for a duplicate alias', async () => {
  const api = createPersonaApi(async () =>
    Response.json({ error: { message: 'Persona name or alias already in use: z' } }, { status: 409 }),
  );

  await assert.rejects(api.createPersona(draft), /already in use: z/);
});

const knowledgeDocument = {
  id: 'doc-1',
  title: 'Exit story',
  title_explicit: true,
  source_kind: 'text',
  source_label: 'Pasted text',
  source_url: null,
  status: 'ready',
  status_message: null,
  chunk_count: 7,
  created_at: '2026-09-22T10:00:00.000Z',
  updated_at: '2026-09-22T10:01:00.000Z',
};

test('persona API parses the knowledge library wire shape', async () => {
  const api = createPersonaApi(async () => Response.json({ data: [knowledgeDocument] }));
  assert.deepEqual(await api.listPersonaKnowledge('p-zara'), [knowledgeDocument]);
});

test('persona API rejects a knowledge document missing its required fields', async () => {
  const malformed: Record<string, unknown> = { ...knowledgeDocument, title_explicit: 'yes' };
  const api = createPersonaApi(async () => Response.json({ data: [malformed] }));
  await assert.rejects(api.listPersonaKnowledge('p-zara'), /knowledge response was invalid/i);
});

test('persona API posts new knowledge in snake_case and parses the result', async () => {
  const bodies: unknown[] = [];
  const api = createPersonaApi(async (_input, init) => {
    bodies.push(JSON.parse(String(init?.body)));
    return Response.json({ data: knowledgeDocument });
  });

  const created = await api.createPersonaKnowledge('p-zara', {
    kind: 'text',
    title: 'Exit story',
    text: 'The solo project sold for twenty million dollars.',
  });

  assert.deepEqual(bodies, [
    { kind: 'text', title: 'Exit story', text: 'The solo project sold for twenty million dollars.' },
  ]);
  assert.deepEqual(created, knowledgeDocument);
});

test('persona API sends context decisions and reads disclosure examples in snake_case', async () => {
  const requests: Request[] = [];
  const api = createPersonaApi(async (input, init) => {
    const request = new Request(new URL(String(input), 'http://localhost'), init);
    requests.push(request);
    const path = new URL(request.url).pathname;
    if (request.method === 'GET' && path.endsWith('/context-disclosure-examples')) {
      return Response.json({
        data: {
          general_memory: ['Shared note'],
          learned_profile: [],
          own_memories: ['Own note'],
          shared_vaults: [{ namespace: 'persona:June', examples: ['June note'] }],
          disclosure_revision: 'rev-ctx',
          vault_grant_revision: 'rev-vault',
        },
      });
    }
    return Response.json({ data: persona });
  });

  const getExamples = api.getPersonaDisclosureExamples;
  assert.ok(getExamples !== undefined);
  const examples = await getExamples('p-zara', 'persona:June');
  assert.deepEqual(examples, {
    general_memory: ['Shared note'],
    learned_profile: [],
    own_memories: ['Own note'],
    shared_vaults: [{ namespace: 'persona:June', examples: ['June note'] }],
    disclosure_revision: 'rev-ctx',
    vault_grant_revision: 'rev-vault',
  });
  const examplesRequest = requests[0];
  assert.ok(examplesRequest !== undefined);
  const examplesUrl = new URL(examplesRequest.url);
  assert.equal(examplesUrl.pathname, '/api/v1/personas/p-zara/context-disclosure-examples');
  assert.equal(examplesUrl.searchParams.get('vault_namespace'), 'persona:June');

  const updateAuth = api.updatePersonaContextAuthorization;
  assert.ok(updateAuth !== undefined);
  const updated = await updateAuth('p-zara', {
    general_memory: 'granted',
    confirmed: true,
    disclosure_revision: 'rev-ctx',
    expected_authorization_revision: 3,
  });
  assert.deepEqual(updated, persona);
  const patchRequest = requests[1];
  assert.ok(patchRequest !== undefined);
  assert.equal(patchRequest.method, 'PATCH');
  assert.deepEqual(await patchRequest.json(), {
    expected_authorization_revision: 3,
    general_memory: 'granted',
    confirmed: true,
    disclosure_revision: 'rev-ctx',
  });

  await api.updatePersona('p-zara', draft, { confirmContextDisclosure: true });
  const putRequest = requests[2];
  assert.ok(putRequest !== undefined);
  assert.deepEqual(await putRequest.json(), { persona: draft, confirm_context_disclosure: true });
});

test('persona API reads the disclosure class fingerprint when the server sends it', async () => {
  const fingerprints: Array<string | null | undefined> = ['current-fp', null, undefined];
  let calls = 0;
  const api = createPersonaApi(async () => {
    const classFingerprint = fingerprints[calls];
    calls += 1;
    return Response.json({
      data: {
        general_memory: [],
        learned_profile: [],
        own_memories: [],
        shared_vaults: [],
        disclosure_revision: 'rev-ctx',
        ...(classFingerprint === undefined ? {} : { class_fingerprint: classFingerprint }),
        vault_grant_revision: null,
      },
    });
  });

  const getExamples = api.getPersonaDisclosureExamples;
  assert.ok(getExamples !== undefined);
  assert.equal((await getExamples('p-zara')).class_fingerprint, 'current-fp');
  assert.equal((await getExamples('p-zara')).class_fingerprint, null);
  const absent = await getExamples('p-zara');
  assert.equal(absent.class_fingerprint, undefined);
  assert.equal('class_fingerprint' in absent, false);
});

test('persona API preserves the stable error code on refusals', async () => {
  const api = createPersonaApi(async () =>
    Response.json(
      { error: { message: 'External disclosure required.', code: 'disclosure_required' } },
      { status: 422 },
    ),
  );
  const updateAuth = api.updatePersonaContextAuthorization;
  assert.ok(updateAuth !== undefined);
  await assert.rejects(updateAuth('p-zara', { expected_authorization_revision: 0 }), (error: unknown) => {
    assert.equal(Reflect.get(error, 'code'), 'disclosure_required');
    return true;
  });
});

test('persona API parses the search-model state for the knowledge library', async () => {
  const api = createPersonaApi(async () =>
    Response.json({
      data: { phase: 'downloading', message: 'Downloading the search model (about 120 MB, one time only).' },
    }),
  );
  assert.deepEqual(await api.getPersonaKnowledgeEmbeddingModel('p-zara'), {
    phase: 'downloading',
    message: 'Downloading the search model (about 120 MB, one time only).',
  });
});
