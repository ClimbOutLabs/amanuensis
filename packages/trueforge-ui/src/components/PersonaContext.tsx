'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type FC, type ReactNode } from 'react';

/** One recorded context-access decision for a persona (CTX-02). */
export type PersonaContextDecisionStatus = 'unconfigured' | 'denied' | 'granted';

/** One source's decision plus the destination fingerprint a grant was confirmed for. */
export type PersonaContextSourceDecision = {
  status: PersonaContextDecisionStatus;
  destination_fingerprint: string | null;
};

/** The two independent context-access decisions every persona carries (CTX-02). */
export type PersonaContextAuthorization = {
  general_memory: PersonaContextSourceDecision;
  learned_profile: PersonaContextSourceDecision;
};

/** What a grant dialog shows: recent actual examples per source, plus the revision a grant write must present. */
export type PersonaDisclosureExamples = {
  general_memory: string[];
  learned_profile: string[];
  own_memories: string[];
  shared_vaults: { namespace: string; examples: string[] }[];
  disclosure_revision: string;
  /**
   * Destination + classification fingerprint of the persona model (or the proposed one).
   * A recorded grant with a different fingerprint is stale and needs fresh confirmation.
   * Absent on hosts that do not carry it yet; null when the model cannot be classified.
   */
  class_fingerprint?: string | null | undefined;
  /** Set when a vault namespace was supplied; binds that exact proposed grant for sharing writes. */
  vault_grant_revision?: string | null | undefined;
};

/** One context-access write: the changed decisions plus the revision the client saw. */
export type UpdatePersonaContextAuthorization = {
  general_memory?: PersonaContextDecisionStatus | undefined;
  learned_profile?: PersonaContextDecisionStatus | undefined;
  confirmed?: boolean | undefined;
  disclosure_revision?: string | undefined;
  expected_authorization_revision: number;
};

/** Identity, role, and model binding for one configured persona. */
export type Persona = {
  id: string;
  display_name: string;
  aliases: string[];
  instructions: string;
  model_name: string;
  /** Email accounts this persona may use, by address; absent means every connected account. */
  mail_accounts?: string[] | undefined;
  /** Calendar accounts this persona may use, by email address; absent means every connected account. */
  calendar_accounts?: string[] | undefined;
  /**
   * Recorded General Memory / Learned Profile decisions. Absent from hosts that do not
   * carry them yet; the settings card then reads both as unconfigured.
   */
  context_authorization?: PersonaContextAuthorization | undefined;
  /** Compare-and-commit revision for context-authorization writes; absent reads as 0. */
  authorization_revision?: number | undefined;
};

export type PersonaDraft = Omit<Persona, 'id'>;

/** How the persona answering a chat was decided; mirrors the server's activation log. */
export type PersonaActivationSource = 'invocation' | 'sticky' | 'explicit' | 'default';

/** The chat's most recent persona decision. `persona_id: null` = the default assistant. */
export type SessionPersona = {
  persona_id: string | null;
  persona_name: string | null;
  model_name: string | null;
  source: PersonaActivationSource;
  turn_id: string | null;
};

export type PersonaApi = {
  listPersonas: () => Promise<Persona[]>;
  createPersona: (draft: PersonaDraft) => Promise<Persona>;
  updatePersona: (
    id: string,
    draft: PersonaDraft,
    options?:
      { confirmContextDisclosure?: boolean | undefined; contextDisclosureRevision?: string | undefined } | undefined,
  ) => Promise<Persona>;
  deletePersona: (id: string) => Promise<void>;
  /**
   * Recent actual examples for grant dialogs, retrieved for local display only.
   * Optional: hosts without the disclosure endpoint leave it out and the settings
   * card says the examples cannot be shown.
   */
  getPersonaDisclosureExamples?: (
    personaId: string,
    vaultNamespace?: string | undefined,
    proposedModelName?: string | undefined,
  ) => Promise<PersonaDisclosureExamples>;
  /** Records one or both context-access decisions (CTX-02). Optional for hosts without the endpoint. */
  updatePersonaContextAuthorization?: (personaId: string, input: UpdatePersonaContextAuthorization) => Promise<Persona>;
  getSessionPersona: (sessionId: string) => Promise<SessionPersona | null>;
  setSessionPersona: (sessionId: string, personaId: string | null) => Promise<SessionPersona | null>;
  listPersonaKnowledge: (personaId: string) => Promise<PersonaKnowledgeDocument[]>;
  createPersonaKnowledge: (personaId: string, input: NewPersonaKnowledgeDocument) => Promise<PersonaKnowledgeDocument>;
  deletePersonaKnowledge: (personaId: string, documentId: string) => Promise<void>;
  getPersonaKnowledgeEmbeddingModel: (personaId: string) => Promise<PersonaKnowledgeEmbeddingModel>;
};

/** Indexing state of one knowledge document; shown verbatim in Settings. */
export type PersonaKnowledgeDocumentStatus = 'pending' | 'parsing' | 'indexing' | 'ready' | 'failed';

/** How a knowledge document entered the library. */
export type PersonaKnowledgeSourceKind = 'upload' | 'url' | 'text';

/** One document in a persona's knowledge library. */
export type PersonaKnowledgeDocument = {
  id: string;
  title: string;
  title_explicit: boolean;
  source_kind: PersonaKnowledgeSourceKind;
  source_label: string;
  source_url: string | null;
  status: PersonaKnowledgeDocumentStatus;
  status_message: string | null;
  chunk_count: number;
  created_at: string;
  updated_at: string;
};

export type NewPersonaKnowledgeUpload = {
  kind: 'upload';
  filename: string;
  content_base64: string;
  title?: string;
};

export type NewPersonaKnowledgeUrl = {
  kind: 'url';
  url: string;
  title?: string;
};

export type NewPersonaKnowledgeText = {
  kind: 'text';
  title: string;
  text: string;
};

export type NewPersonaKnowledgeDocument = NewPersonaKnowledgeUpload | NewPersonaKnowledgeUrl | NewPersonaKnowledgeText;

/** One-time search model state, described in plain English for the UI. */
export type PersonaKnowledgeEmbeddingModel = {
  phase: 'idle' | 'loading' | 'downloading' | 'ready' | 'unavailable';
  message: string;
};

export const EMPTY_PERSONA_DRAFT: PersonaDraft = {
  display_name: '',
  aliases: [],
  instructions: '',
  model_name: '',
};

type PersonaContextValue = {
  personas: Persona[];
  loading: boolean;
  loadError: string | null;
  createPersona: (draft: PersonaDraft) => Promise<Persona>;
  updatePersona: (
    id: string,
    draft: PersonaDraft,
    options?:
      | { confirmContextDisclosure?: boolean | undefined; contextDisclosureRevision?: string | undefined }
      | undefined,
  ) => Promise<Persona>;
  deletePersona: (id: string) => Promise<void>;
  getPersonaDisclosureExamples?: PersonaApi['getPersonaDisclosureExamples'];
  updatePersonaContextAuthorization?: PersonaApi['updatePersonaContextAuthorization'];
  getSessionPersona: (sessionId: string) => Promise<SessionPersona | null>;
  setSessionPersona: (sessionId: string, personaId: string | null) => Promise<SessionPersona | null>;
  listPersonaKnowledge: (personaId: string) => Promise<PersonaKnowledgeDocument[]>;
  createPersonaKnowledge: (personaId: string, input: NewPersonaKnowledgeDocument) => Promise<PersonaKnowledgeDocument>;
  deletePersonaKnowledge: (personaId: string, documentId: string) => Promise<void>;
  getPersonaKnowledgeEmbeddingModel: (personaId: string) => Promise<PersonaKnowledgeEmbeddingModel>;
  reload: () => Promise<void>;
};

const PersonaContext = createContext<PersonaContextValue | null>(null);

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

export const PersonaProvider: FC<{ api: PersonaApi; children: ReactNode }> = ({ api, children }) => {
  const [personas, setPersonas] = useState<Persona[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      setPersonas(await api.listPersonas());
    } catch (error) {
      setLoadError(errorMessage(error, 'Could not load personas.'));
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const createPersona = useCallback(
    async (draft: PersonaDraft) => {
      const created = await api.createPersona(draft);
      await reload();
      return created;
    },
    [api, reload],
  );

  const updatePersona = useCallback(
    async (
      id: string,
      draft: PersonaDraft,
      options?:
        { confirmContextDisclosure?: boolean | undefined; contextDisclosureRevision?: string | undefined } | undefined,
    ) => {
      let updated: Persona;
      try {
        updated =
          options?.confirmContextDisclosure === true
            ? await api.updatePersona(id, draft, options)
            : await api.updatePersona(id, draft);
      } catch (error) {
        // A refusal can mean the recorded state moved under this client
        // (for example a stale disclosure revision). Reload so the next
        // attempt presents the current record instead of repeating it.
        await reload();
        throw error;
      }
      await reload();
      return updated;
    },
    [api, reload],
  );

  const getPersonaDisclosureExamples = api.getPersonaDisclosureExamples;
  const updatePersonaContextAuthorization = useCallback(
    async (personaId: string, input: UpdatePersonaContextAuthorization) => {
      if (api.updatePersonaContextAuthorization === undefined) {
        throw new Error('This server does not support persona context choices.');
      }
      let updated: Persona;
      try {
        updated = await api.updatePersonaContextAuthorization(personaId, input);
      } catch (error) {
        // A conflict means the recorded revision moved: reload so the next
        // save presents the current revision instead of repeating the 409.
        await reload();
        throw error;
      }
      await reload();
      return updated;
    },
    [api, reload],
  );

  const deletePersona = useCallback(
    async (id: string) => {
      await api.deletePersona(id);
      await reload();
    },
    [api, reload],
  );

  const { getSessionPersona, setSessionPersona } = api;

  const listPersonaKnowledge = useCallback((personaId: string) => api.listPersonaKnowledge(personaId), [api]);
  const createPersonaKnowledge = useCallback(
    (personaId: string, input: NewPersonaKnowledgeDocument) => api.createPersonaKnowledge(personaId, input),
    [api],
  );
  const deletePersonaKnowledge = useCallback(
    (personaId: string, documentId: string) => api.deletePersonaKnowledge(personaId, documentId),
    [api],
  );
  const getPersonaKnowledgeEmbeddingModel = useCallback(
    (personaId: string) => api.getPersonaKnowledgeEmbeddingModel(personaId),
    [api],
  );

  const value = useMemo(
    () => ({
      personas,
      loading,
      loadError,
      createPersona,
      updatePersona,
      deletePersona,
      getPersonaDisclosureExamples,
      updatePersonaContextAuthorization,
      getSessionPersona,
      setSessionPersona,
      listPersonaKnowledge,
      createPersonaKnowledge,
      deletePersonaKnowledge,
      getPersonaKnowledgeEmbeddingModel,
      reload,
    }),
    [
      personas,
      loading,
      loadError,
      createPersona,
      updatePersona,
      deletePersona,
      getPersonaDisclosureExamples,
      updatePersonaContextAuthorization,
      getSessionPersona,
      setSessionPersona,
      listPersonaKnowledge,
      createPersonaKnowledge,
      deletePersonaKnowledge,
      getPersonaKnowledgeEmbeddingModel,
      reload,
    ],
  );

  return <PersonaContext.Provider value={value}>{children}</PersonaContext.Provider>;
};

export function useOptionalPersonas(): PersonaContextValue | null {
  return useContext(PersonaContext);
}

export function usePersonas(): PersonaContextValue {
  const context = useOptionalPersonas();
  if (context == null) {
    throw new Error('usePersonas must be used within a PersonaProvider.');
  }
  return context;
}
