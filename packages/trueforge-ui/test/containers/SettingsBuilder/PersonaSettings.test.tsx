// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { DraftCatalogProvider } from '@/atoms/draft/DraftCatalogProvider.js';
import { PersonaProvider, type Persona, type PersonaApi } from '@/components/PersonaContext.js';
import PersonaSettings from '@/containers/SettingsBuilder/PersonaSettings.js';
import { ServerProvider } from '@/server/ServerContext.js';
import type { ModelSelection } from '@/server/types.js';
import { personaKnowledgeApiStubs } from '../../personaApiStubs.js';
import { createMockAgentUIServer } from '../../server/mockServer.js';

const models: ModelSelection[] = [
  { id: 'gpt-4.1', name: 'openai/gpt-4.1', provider: { name: 'OpenAI' }, properties: {} },
  { id: 'haiku', name: 'anthropic/haiku', provider: { name: 'Anthropic' }, properties: {} },
];

const ZARA: Persona = {
  id: 'p-zara',
  display_name: 'Zara',
  aliases: ['Z'],
  instructions: 'Answer as a careful archivist.',
  model_name: 'anthropic/haiku',
};

async function unavailable(): Promise<never> {
  throw new Error('Unexpected persona API call');
}

function renderSettings(
  api: Partial<PersonaApi> & Pick<PersonaApi, 'listPersonas'>,
  getModels: () => Promise<ModelSelection[]> = async () => models,
) {
  const full: PersonaApi = {
    ...personaKnowledgeApiStubs,
    createPersona: unavailable,
    updatePersona: unavailable,
    deletePersona: unavailable,
    getSessionPersona: async () => null,
    setSessionPersona: async () => null,
    ...api,
  };
  return render(
    <ServerProvider server={createMockAgentUIServer({ getModels })}>
      <DraftCatalogProvider>
        <PersonaProvider api={full}>
          <PersonaSettings />
        </PersonaProvider>
      </DraftCatalogProvider>
    </ServerProvider>,
  );
}

describe('PersonaSettings', () => {
  it('shows a persona with its aliases and its assigned model, not hidden in prompt text', async () => {
    renderSettings({ listPersonas: async () => [ZARA] });

    expect(await screen.findByRole('heading', { name: 'Zara' })).toBeInTheDocument();
    expect(screen.getByText(/Also: Z/)).toBeInTheDocument();
    expect(screen.getAllByText(/haiku/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/is an external model. It is not marked private/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Not decided yet/)).toBeInTheDocument();
  });

  it('creates a persona from the typed name, aliases, role, and model', async () => {
    const createPersona = vi.fn(async () => ZARA);
    renderSettings({ listPersonas: async () => [], createPersona });

    fireEvent.click(await screen.findByRole('button', { name: /Add persona/ }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Zara' } });
    fireEvent.change(screen.getByLabelText('Also answers to'), { target: { value: ' Z , Zara Quinn ' } });
    fireEvent.change(screen.getByLabelText('Role'), { target: { value: 'Answer as a careful archivist.' } });
    fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'anthropic/haiku' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create persona' }));

    await waitFor(() => {
      expect(createPersona).toHaveBeenCalledWith({
        display_name: 'Zara',
        aliases: ['Z', 'Zara Quinn'],
        instructions: 'Answer as a careful archivist.',
        model_name: 'anthropic/haiku',
      });
    });
  });

  it('selects the first model when the catalog loads after opening the add form', async () => {
    let resolveModels!: (value: ModelSelection[]) => void;
    const modelsReady = new Promise<ModelSelection[]>(resolve => {
      resolveModels = resolve;
    });
    const createPersona = vi.fn(async () => ZARA);
    renderSettings({ listPersonas: async () => [], createPersona }, () => modelsReady);

    fireEvent.click(await screen.findByRole('button', { name: /Add persona/ }));
    expect(screen.getByLabelText('Model')).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Create persona' })).toBeDisabled();

    resolveModels(models);
    await waitFor(() => expect(screen.getByLabelText('Model')).toHaveValue('openai/gpt-4.1'));
    expect(screen.getByRole('button', { name: 'Create persona' })).toBeEnabled();

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Zara' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create persona' }));
    await waitFor(() => {
      expect(createPersona).toHaveBeenCalledWith({
        display_name: 'Zara',
        aliases: [],
        instructions: '',
        model_name: 'openai/gpt-4.1',
      });
    });
  });

  it('surfaces a rejected alias collision instead of silently keeping the old value', async () => {
    const createPersona = vi.fn(async () => {
      throw new Error('Persona name or alias already in use: z');
    });
    renderSettings({ listPersonas: async () => [ZARA], createPersona });

    fireEvent.click(await screen.findByRole('button', { name: /Add persona/ }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Nova' } });
    fireEvent.change(screen.getByLabelText('Also answers to'), { target: { value: 'Z' } });
    fireEvent.change(screen.getByLabelText('Role'), { target: { value: 'Answer briefly.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create persona' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('already in use: z');
    // The form stays open with what was typed, so the collision can be corrected.
    expect(screen.getByLabelText('Name')).toHaveValue('Nova');
  });

  it('edits a persona in place and can delete it', async () => {
    const updatePersona = vi.fn(async () => ZARA);
    const deletePersona = vi.fn(async () => undefined);
    renderSettings({ listPersonas: async () => [ZARA], updatePersona, deletePersona });

    fireEvent.click(await screen.findByRole('button', { name: 'Edit Zara' }));
    fireEvent.change(screen.getByLabelText('Role'), { target: { value: 'Answer briefly.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save persona' }));

    await waitFor(() => {
      expect(updatePersona).toHaveBeenCalledWith('p-zara', {
        display_name: 'Zara',
        aliases: ['Z'],
        instructions: 'Answer briefly.',
        model_name: 'anthropic/haiku',
      });
    });

    fireEvent.click(screen.getByRole('button', { name: 'Delete Zara' }));
    await waitFor(() => {
      expect(deletePersona).toHaveBeenCalledWith('p-zara');
    });
  });

  it('marks a persona whose model has left the catalog as unavailable', async () => {
    renderSettings({ listPersonas: async () => [{ ...ZARA, model_name: 'mystery/gone-model' }] });

    expect(await screen.findByText(/not in the current model catalog/i)).toBeInTheDocument();
  });

  it('records two denials when the context card is approved with both boxes off, writing no confirmation', async () => {
    const updatePersonaContextAuthorization = vi.fn(async () => ZARA);
    renderSettings({ listPersonas: async () => [ZARA], updatePersonaContextAuthorization });

    fireEvent.click(await screen.findByRole('button', { name: 'Save choices' }));

    await waitFor(() => {
      expect(updatePersonaContextAuthorization).toHaveBeenCalledWith('p-zara', {
        general_memory: 'denied',
        learned_profile: 'denied',
        expected_authorization_revision: 0,
      });
    });
  });

  it('shows actual examples and binds the disclosure revision before granting to an external model', async () => {
    const updatePersonaContextAuthorization = vi.fn(async () => ZARA);
    const getPersonaDisclosureExamples = vi.fn(async () => ({
      general_memory: ['Shared note: the blue folder'],
      learned_profile: ['Prefers morning meetings'],
      own_memories: [],
      shared_vaults: [],
      disclosure_revision: 'rev-1',
    }));
    renderSettings({
      listPersonas: async () => [ZARA],
      updatePersonaContextAuthorization,
      getPersonaDisclosureExamples,
    });

    fireEvent.click(await screen.findByRole('checkbox', { name: /Let Zara read General Memory/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Save choices' }));

    expect(await screen.findByText('Shared note: the blue folder')).toBeInTheDocument();
    expect(screen.getAllByText(/not the full list/).length).toBeGreaterThan(0);
    expect(updatePersonaContextAuthorization).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Allow and save' }));

    await waitFor(() => {
      expect(updatePersonaContextAuthorization).toHaveBeenCalledWith('p-zara', {
        general_memory: 'granted',
        learned_profile: 'denied',
        confirmed: true,
        disclosure_revision: 'rev-1',
        expected_authorization_revision: 0,
      });
    });
  });

  it('writes nothing when the disclosure dialog is cancelled', async () => {
    const updatePersonaContextAuthorization = vi.fn(async () => ZARA);
    const getPersonaDisclosureExamples = vi.fn(async () => ({
      general_memory: ['Shared note: the blue folder'],
      learned_profile: [],
      own_memories: [],
      shared_vaults: [],
      disclosure_revision: 'rev-1',
    }));
    renderSettings({
      listPersonas: async () => [ZARA],
      updatePersonaContextAuthorization,
      getPersonaDisclosureExamples,
    });

    fireEvent.click(await screen.findByRole('checkbox', { name: /Let Zara use the Learned Profile/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Save choices' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));

    expect(updatePersonaContextAuthorization).not.toHaveBeenCalled();
  });

  it('grants to a designated-private model without the disclosure dialog', async () => {
    const updatePersonaContextAuthorization = vi.fn(async () => ZARA);
    const getPersonaDisclosureExamples = vi.fn(async () => ({
      general_memory: ['Shared note: the blue folder'],
      learned_profile: [],
      own_memories: [],
      shared_vaults: [],
      disclosure_revision: 'rev-1',
    }));
    const privateModels = models.map(model => ({ ...model, privacyDesignatedPrivate: true }));
    renderSettings(
      { listPersonas: async () => [ZARA], updatePersonaContextAuthorization, getPersonaDisclosureExamples },
      async () => privateModels,
    );

    fireEvent.click(await screen.findByRole('checkbox', { name: /Let Zara read General Memory/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Save choices' }));

    await waitFor(() => {
      expect(updatePersonaContextAuthorization).toHaveBeenCalledWith('p-zara', {
        general_memory: 'granted',
        learned_profile: 'denied',
        expected_authorization_revision: 0,
      });
    });
    expect(getPersonaDisclosureExamples).not.toHaveBeenCalled();
  });

  it('lets a stale grant be re-confirmed from the card without toggling a choice off and on', async () => {
    const updatePersonaContextAuthorization = vi.fn(async () => ZARA);
    const getPersonaDisclosureExamples = vi.fn(async () => ({
      general_memory: ['Shared note: the blue folder'],
      learned_profile: ['Prefers morning meetings'],
      own_memories: [],
      shared_vaults: [],
      disclosure_revision: 'rev-2',
      class_fingerprint: 'current-fp',
    }));
    const staleZara: Persona = {
      ...ZARA,
      authorization_revision: 1,
      context_authorization: {
        general_memory: { status: 'granted', destination_fingerprint: 'old-fp' },
        learned_profile: { status: 'granted', destination_fingerprint: null },
      },
    };
    renderSettings({
      listPersonas: async () => [staleZara],
      updatePersonaContextAuthorization,
      getPersonaDisclosureExamples,
    });

    expect(await screen.findByText(/changed since you allowed this/)).toBeInTheDocument();
    const save = screen.getByRole('button', { name: 'Save choices' });
    expect(save).toBeEnabled();
    fireEvent.click(save);

    expect(await screen.findByText('Shared note: the blue folder')).toBeInTheDocument();
    expect(screen.getByText('Prefers morning meetings')).toBeInTheDocument();
    expect(updatePersonaContextAuthorization).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Allow and save' }));

    await waitFor(() => {
      expect(updatePersonaContextAuthorization).toHaveBeenCalledWith('p-zara', {
        general_memory: 'granted',
        learned_profile: 'granted',
        confirmed: true,
        disclosure_revision: 'rev-2',
        expected_authorization_revision: 1,
      });
    });
  });

  it('keeps save available for a recorded grant when the fingerprint lookup fails', async () => {
    const updatePersonaContextAuthorization = vi.fn(async () => ZARA);
    const getPersonaDisclosureExamples = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({
        general_memory: ['Shared note: the blue folder'],
        learned_profile: [],
        own_memories: [],
        shared_vaults: [],
        disclosure_revision: 'rev-3',
        class_fingerprint: 'current-fp',
      });
    const grantedZara: Persona = {
      ...ZARA,
      authorization_revision: 1,
      context_authorization: {
        general_memory: { status: 'granted', destination_fingerprint: 'old-fp' },
        learned_profile: { status: 'denied', destination_fingerprint: null },
      },
    };
    renderSettings({
      listPersonas: async () => [grantedZara],
      updatePersonaContextAuthorization,
      getPersonaDisclosureExamples,
    });

    const save = await screen.findByRole('button', { name: 'Save choices' });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);

    expect(await screen.findByText('Shared note: the blue folder')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Allow and save' }));

    await waitFor(() => {
      expect(updatePersonaContextAuthorization).toHaveBeenCalledWith('p-zara', {
        general_memory: 'granted',
        confirmed: true,
        disclosure_revision: 'rev-3',
        expected_authorization_revision: 1,
      });
    });
  });

  it('guides to model selection and still allows revoking one source when the model cannot be verified', async () => {
    const updatePersonaContextAuthorization = vi.fn(async () => ZARA);
    const getPersonaDisclosureExamples = vi.fn(async () => ({
      general_memory: [],
      learned_profile: [],
      own_memories: [],
      shared_vaults: [],
      disclosure_revision: 'rev-null',
      class_fingerprint: null,
    }));
    const nullStampedZara: Persona = {
      ...ZARA,
      authorization_revision: 2,
      context_authorization: {
        general_memory: { status: 'granted', destination_fingerprint: null },
        learned_profile: { status: 'granted', destination_fingerprint: null },
      },
    };
    renderSettings({
      listPersonas: async () => [nullStampedZara],
      updatePersonaContextAuthorization,
      getPersonaDisclosureExamples,
    });

    expect(await screen.findByText(/could not be verified. Choose the model again/)).toBeInTheDocument();
    expect(screen.queryByText(/changed since you allowed this/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save choices' })).toBeDisabled();

    fireEvent.click(screen.getByRole('checkbox', { name: /Let Zara use the Learned Profile/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Save choices' }));

    await waitFor(() => {
      expect(updatePersonaContextAuthorization).toHaveBeenCalledWith('p-zara', {
        learned_profile: 'denied',
        expected_authorization_revision: 2,
      });
    });
  });

  it('does not call a grant stale when an older server sends no fingerprint field', async () => {
    const updatePersonaContextAuthorization = vi.fn(async () => ZARA);
    const getPersonaDisclosureExamples = vi.fn(async () => ({
      general_memory: [],
      learned_profile: [],
      own_memories: [],
      shared_vaults: [],
      disclosure_revision: 'rev-legacy',
    }));
    const grantedZara: Persona = {
      ...ZARA,
      authorization_revision: 1,
      context_authorization: {
        general_memory: { status: 'granted', destination_fingerprint: 'some-fp' },
        learned_profile: { status: 'denied', destination_fingerprint: null },
      },
    };
    renderSettings({
      listPersonas: async () => [grantedZara],
      updatePersonaContextAuthorization,
      getPersonaDisclosureExamples,
    });

    await screen.findByRole('heading', { name: 'Zara' });
    await waitFor(() => expect(getPersonaDisclosureExamples).toHaveBeenCalled());
    expect(screen.queryByText(/changed since you allowed this/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save choices' })).toBeEnabled();
  });

  it('opens the disclosure dialog when the server refuses a save the catalog flag allowed', async () => {
    const updatePersonaContextAuthorization = vi
      .fn()
      .mockRejectedValueOnce(
        new Error(
          'Before you allow an external model to use this context, review the examples on the context access card, then save again. Next step: open persona settings and approve the card.',
        ),
      )
      .mockResolvedValue(ZARA);
    const getPersonaDisclosureExamples = vi.fn(async () => ({
      general_memory: ['Shared note: the blue folder'],
      learned_profile: [],
      own_memories: [],
      shared_vaults: [],
      disclosure_revision: 'rev-4',
      class_fingerprint: 'current-fp',
    }));
    const privateModels = models.map(model => ({ ...model, privacyDesignatedPrivate: true }));
    renderSettings(
      { listPersonas: async () => [ZARA], updatePersonaContextAuthorization, getPersonaDisclosureExamples },
      async () => privateModels,
    );

    fireEvent.click(await screen.findByRole('checkbox', { name: /Let Zara read General Memory/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Save choices' }));

    expect(await screen.findByText('Shared note: the blue folder')).toBeInTheDocument();
    // The server classified the model external even though the catalog flag
    // said private, so the dialog must not claim the model is private.
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/is an external model. It is not marked private/)).toBeInTheDocument();
    expect(within(dialog).queryByText(/is marked private by you/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Allow and save' }));

    await waitFor(() => {
      expect(updatePersonaContextAuthorization).toHaveBeenLastCalledWith('p-zara', {
        general_memory: 'granted',
        learned_profile: 'denied',
        confirmed: true,
        disclosure_revision: 'rev-4',
        expected_authorization_revision: 0,
      });
    });
  });

  it('revokes one stale source without a disclosure dialog for the other', async () => {
    const updatePersonaContextAuthorization = vi.fn(async () => ZARA);
    const getPersonaDisclosureExamples = vi.fn(async () => ({
      general_memory: ['Shared note: the blue folder'],
      learned_profile: ['Prefers morning meetings'],
      own_memories: [],
      shared_vaults: [],
      disclosure_revision: 'rev-5',
      class_fingerprint: 'current-fp',
    }));
    const staleZara: Persona = {
      ...ZARA,
      authorization_revision: 1,
      context_authorization: {
        general_memory: { status: 'granted', destination_fingerprint: 'old-fp' },
        learned_profile: { status: 'granted', destination_fingerprint: 'old-fp' },
      },
    };
    renderSettings({
      listPersonas: async () => [staleZara],
      updatePersonaContextAuthorization,
      getPersonaDisclosureExamples,
    });

    expect(await screen.findByText(/changed since you allowed this/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: /Let Zara read General Memory/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Save choices' }));

    await waitFor(() => {
      expect(updatePersonaContextAuthorization).toHaveBeenCalledWith('p-zara', {
        general_memory: 'denied',
        expected_authorization_revision: 1,
      });
    });
    expect(screen.queryByText('Prefers morning meetings')).not.toBeInTheDocument();
  });

  it('re-confirms a stale grant in the same save that first decides the other source', async () => {
    const updatePersonaContextAuthorization = vi.fn(async () => ZARA);
    const getPersonaDisclosureExamples = vi.fn(async () => ({
      general_memory: ['Shared note: the blue folder'],
      learned_profile: [],
      own_memories: [],
      shared_vaults: [],
      disclosure_revision: 'rev-6',
      class_fingerprint: 'current-fp',
    }));
    const mixedZara: Persona = {
      ...ZARA,
      authorization_revision: 1,
      context_authorization: {
        general_memory: { status: 'granted', destination_fingerprint: 'old-fp' },
        learned_profile: { status: 'unconfigured', destination_fingerprint: null },
      },
    };
    renderSettings({
      listPersonas: async () => [mixedZara],
      updatePersonaContextAuthorization,
      getPersonaDisclosureExamples,
    });

    expect(await screen.findByText(/changed since you allowed this/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save choices' }));

    expect(await screen.findByText('Shared note: the blue folder')).toBeInTheDocument();
    expect(updatePersonaContextAuthorization).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Allow and save' }));

    await waitFor(() => {
      expect(updatePersonaContextAuthorization).toHaveBeenCalledWith('p-zara', {
        general_memory: 'granted',
        learned_profile: 'denied',
        confirmed: true,
        disclosure_revision: 'rev-6',
        expected_authorization_revision: 1,
      });
    });
  });

  it('shows model guidance instead of a dialog when the save fetch finds the model unverifiable', async () => {
    const updatePersonaContextAuthorization = vi.fn(async () => ZARA);
    const getPersonaDisclosureExamples = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({
        general_memory: ['Shared note: the blue folder'],
        learned_profile: [],
        own_memories: [],
        shared_vaults: [],
        disclosure_revision: 'rev-7',
        class_fingerprint: null,
      });
    const grantedZara: Persona = {
      ...ZARA,
      authorization_revision: 1,
      context_authorization: {
        general_memory: { status: 'granted', destination_fingerprint: 'old-fp' },
        learned_profile: { status: 'denied', destination_fingerprint: null },
      },
    };
    renderSettings({
      listPersonas: async () => [grantedZara],
      updatePersonaContextAuthorization,
      getPersonaDisclosureExamples,
    });

    fireEvent.click(await screen.findByRole('button', { name: 'Save choices' }));

    expect((await screen.findAllByText(/could not be verified. Choose the model again/)).length).toBeGreaterThan(0);
    expect(screen.queryByText('Shared note: the blue folder')).not.toBeInTheDocument();
    expect(updatePersonaContextAuthorization).not.toHaveBeenCalled();
  });

  it('closes the disclosure dialog on a stale-revision conflict so the reason is visible', async () => {
    const updatePersonaContextAuthorization = vi.fn(async () => {
      throw new Error(
        'The examples or settings changed since they were shown. Review the context access card again, then save.',
      );
    });
    const getPersonaDisclosureExamples = vi.fn(async () => ({
      general_memory: ['Shared note: the blue folder'],
      learned_profile: [],
      own_memories: [],
      shared_vaults: [],
      disclosure_revision: 'rev-8',
      class_fingerprint: 'current-fp',
    }));
    const staleZara: Persona = {
      ...ZARA,
      authorization_revision: 1,
      context_authorization: {
        general_memory: { status: 'granted', destination_fingerprint: 'old-fp' },
        learned_profile: { status: 'denied', destination_fingerprint: null },
      },
    };
    renderSettings({
      listPersonas: async () => [staleZara],
      updatePersonaContextAuthorization,
      getPersonaDisclosureExamples,
    });

    fireEvent.click(await screen.findByRole('button', { name: 'Save choices' }));
    expect(await screen.findByText('Shared note: the blue folder')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Allow and save' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('changed since they were shown');
    await waitFor(() => {
      expect(screen.queryByText('Shared note: the blue folder')).not.toBeInTheDocument();
    });
  });

  it('skips the dialog when the save fetch finds the recorded stamp already current', async () => {
    const updatePersonaContextAuthorization = vi.fn(async () => ZARA);
    const getPersonaDisclosureExamples = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({
        general_memory: ['Shared note: the blue folder'],
        learned_profile: [],
        own_memories: [],
        shared_vaults: [],
        disclosure_revision: 'rev-9',
        class_fingerprint: 'same-fp',
      });
    const freshZara: Persona = {
      ...ZARA,
      authorization_revision: 1,
      context_authorization: {
        general_memory: { status: 'granted', destination_fingerprint: 'same-fp' },
        learned_profile: { status: 'denied', destination_fingerprint: null },
      },
    };
    renderSettings({
      listPersonas: async () => [freshZara],
      updatePersonaContextAuthorization,
      getPersonaDisclosureExamples,
    });

    fireEvent.click(await screen.findByRole('button', { name: 'Save choices' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Save choices' })).toBeDisabled();
    });
    expect(screen.queryByText('Shared note: the blue folder')).not.toBeInTheDocument();
    expect(updatePersonaContextAuthorization).not.toHaveBeenCalled();
  });

  it('opens the disclosure dialog when the refusal carries the stable code without the usual prose', async () => {
    const codedError = new Error('External disclosure required.');
    Reflect.set(codedError, 'code', 'disclosure_required');
    const updatePersonaContextAuthorization = vi.fn().mockRejectedValueOnce(codedError).mockResolvedValue(ZARA);
    const getPersonaDisclosureExamples = vi.fn(async () => ({
      general_memory: ['Shared note: the blue folder'],
      learned_profile: [],
      own_memories: [],
      shared_vaults: [],
      disclosure_revision: 'rev-code',
      class_fingerprint: 'current-fp',
    }));
    const privateModels = models.map(model => ({ ...model, privacyDesignatedPrivate: true }));
    renderSettings(
      { listPersonas: async () => [ZARA], updatePersonaContextAuthorization, getPersonaDisclosureExamples },
      async () => privateModels,
    );

    fireEvent.click(await screen.findByRole('checkbox', { name: /Let Zara read General Memory/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Save choices' }));

    expect(await screen.findByText('Shared note: the blue folder')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Allow and save' }));
    await waitFor(() => {
      expect(updatePersonaContextAuthorization).toHaveBeenLastCalledWith('p-zara', {
        general_memory: 'granted',
        learned_profile: 'denied',
        confirmed: true,
        disclosure_revision: 'rev-code',
        expected_authorization_revision: 0,
      });
    });
  });

  it('opens the move dialog when the server requires disclosure the catalog flag did not predict', async () => {
    const updatePersona = vi
      .fn()
      .mockRejectedValueOnce(
        new Error(
          'This persona is moving from a private model to an external one. Review the examples on the context access card first, then save again to confirm. Next step: open persona settings and confirm the change.',
        ),
      )
      .mockResolvedValue(ZARA);
    const getPersonaDisclosureExamples = vi.fn(async () => ({
      general_memory: [],
      learned_profile: [],
      own_memories: ['Own note: keep it short'],
      shared_vaults: [],
      disclosure_revision: 'rev-put',
      class_fingerprint: 'external-fp',
    }));
    const zaraOnGpt: Persona = { ...ZARA, model_name: 'openai/gpt-4.1' };
    renderSettings(
      { listPersonas: async () => [zaraOnGpt], updatePersona, getPersonaDisclosureExamples },
      async () => models,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Edit Zara' }));
    fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'anthropic/haiku' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save persona' }));

    expect(await screen.findByText('Own note: keep it short')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Move to the external model' }));

    await waitFor(() => {
      expect(updatePersona).toHaveBeenLastCalledWith(
        'p-zara',
        expect.objectContaining({ model_name: 'anthropic/haiku' }),
        { confirmContextDisclosure: true, contextDisclosureRevision: 'rev-put' },
      );
    });
  });

  it('closes the move dialog on a stale-revision refusal', async () => {
    const updatePersona = vi.fn(async () => {
      throw new Error(
        'The examples or settings changed since they were shown. Review the disclosure examples again, then save.',
      );
    });
    const getPersonaDisclosureExamples = vi.fn(async () => ({
      general_memory: [],
      learned_profile: [],
      own_memories: ['Own note: keep it short'],
      shared_vaults: [],
      disclosure_revision: 'rev-put-2',
      class_fingerprint: 'external-fp',
    }));
    const zaraOnGpt: Persona = { ...ZARA, model_name: 'openai/gpt-4.1' };
    const catalogWithPrivateGpt = models.map(model =>
      model.name === 'openai/gpt-4.1' ? { ...model, privacyDesignatedPrivate: true } : model,
    );
    renderSettings(
      { listPersonas: async () => [zaraOnGpt], updatePersona, getPersonaDisclosureExamples },
      async () => catalogWithPrivateGpt,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Edit Zara' }));
    fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'anthropic/haiku' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save persona' }));

    expect(await screen.findByText('Own note: keep it short')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Move to the external model' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('changed since they were shown');
    await waitFor(() => {
      expect(screen.queryByText('Own note: keep it short')).not.toBeInTheDocument();
    });
  });

  it('refetches the fingerprint on window refocus so an external destination change is detected', async () => {
    const examplesFor = (fingerprint: string) =>
      Promise.resolve({
        general_memory: [],
        learned_profile: [],
        own_memories: [],
        shared_vaults: [],
        disclosure_revision: 'rev-focus',
        class_fingerprint: fingerprint,
      });
    let currentFingerprint = 'fp-a';
    const getPersonaDisclosureExamples = vi.fn(() => examplesFor(currentFingerprint));
    const grantedZara: Persona = {
      ...ZARA,
      authorization_revision: 1,
      context_authorization: {
        general_memory: { status: 'granted', destination_fingerprint: 'fp-a' },
        learned_profile: { status: 'denied', destination_fingerprint: null },
      },
    };
    renderSettings({
      listPersonas: async () => [grantedZara],
      updatePersonaContextAuthorization: vi.fn(async () => ZARA),
      getPersonaDisclosureExamples,
    });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Save choices' })).toBeDisabled();
    });
    const callsBeforeFocus = getPersonaDisclosureExamples.mock.calls.length;
    currentFingerprint = 'fp-b';
    fireEvent(window, new window.Event('focus'));

    await waitFor(() => {
      expect(getPersonaDisclosureExamples.mock.calls.length).toBeGreaterThan(callsBeforeFocus);
    });
    expect(await screen.findByText(/changed since you allowed this/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save choices' })).toBeEnabled();
  });
});
