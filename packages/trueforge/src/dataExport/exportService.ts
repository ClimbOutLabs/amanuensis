/**
 * Streams one user's data export archive: one JSON file per section (chats
 * spread over numbered `sessions/` files), the memory tree as Markdown, and
 * uploaded files only when requested. Never
 * exported: model provider keys, OAuth tokens, registered OAuth
 * clients, approval tokens, always-allow grants, skills and registered
 * repositories, sandbox state, schedule run history, and anything another
 * user owns. A model provider's setup (its type, address and models) does
 * travel, so an import can put it back and ask only for the key. The owner's
 * own permission history (audit rows) and each chat's persona choices travel.
 *
 * Every JSON value (except identity fields) and every memory file passes both
 * secret layers before it is written; uploaded files ship byte-exact.
 * Sections are produced item by item, so peak memory is bounded by the
 * largest single item, not by the size of the instance.
 */
import { existsSync } from 'node:fs';
import { lstat, readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import type { Writable } from 'node:stream';

import type {
  ISessionStore,
  PersistedTurnEvent,
  SessionRecord,
  TokenPagination,
  TurnRecord,
  TurnSnapshot,
} from '@truefoundry/trueforge-core/agent-session';

import { MAIN_ASSISTANT_SHARING_KEY } from '@truefoundry/trueforge-core/core/memory/vaultSharing';
import { errorCode } from '../cli/errorCode';
import type { AgentRecord } from '../db/agentStore';
import type { IDeliveryStore } from '../db/deliveryStore';
import type { IGlobalSettingsStore } from '../db/globalSettingsStore';
import type { IMcpServerStore } from '../db/mcpServerStore';
import type { IModelPrivacyStore } from '../db/modelPrivacyStore';
import type { IModelProviderStore } from '../db/modelProviderStore';
import type { IPersonalizationStore } from '../db/personalizationStore';
import type { IPersonaStore } from '../db/personaStore';
import type { IReachSettingsStore } from '../db/reachSettingsStore';
import type { IScheduleStore } from '../db/scheduleStore';
import type { ISentinelAuditStore } from '../db/sentinelAuditStore';
import type { ISentinelSettingsStore } from '../db/sentinelSettingsStore';
import type { SessionCustom, TurnCustom } from '../db/sessionCustom';
import type { ISpaceStore } from '../db/spaceStore';
import type { ITextContactStore } from '../db/textContactStore';
import type { ITurnArtifactStore, TurnArtifactRecord } from '../db/turnArtifactStore';
import { personaKnowledgeLocation } from '../personaKnowledge/knowledgePaths';
import { openPersonaKnowledgeRepository } from '../personaKnowledge/sqliteKnowledgeRepository';
import type { Persona } from '../personas/persona';
import { CONNECTION_OFFER_DECLINED_SETTING_KEYS } from '../runtime/connectionOfferRegistry';
import { GIT_COMMIT_IDENTITY_SETTING_KEY } from '../runtime/gitCommitIdentitySettings';
import { HANDLED_NOTES_FILE } from '../runtime/memory/handledNotes';
import {
  CURATED_MEMORY_FILE,
  DAILY_LOG_FILE_PATTERN,
  REVIEWED_FROM_YOU_FILE,
  VAULT_SHARING_FILE,
  VAULT_TOMBSTONES_FILE,
  personaForVaultFilesystemNamespace,
  sanitizeNamespace,
  vaultWriteNamespace,
} from '../runtime/memory/markdownMemoryFiles';
import { listPageFiles, pageFolder, parsePageFilePath } from '../runtime/memory/memoryPages';
import { MEMORY_HELPER_MODEL_SETTING_KEY } from '../runtime/memoryHelperModelSettings';
import { MEMORY_HELPER_WAIT_SETTING_KEY } from '../runtime/memoryHelperWaitSettings';
import { MEMORY_NIGHTLY_HOUR_SETTING_KEY, MEMORY_NIGHTLY_SETTING_KEY } from '../runtime/memoryNightlySettings';
import { MEMORY_PAGE_SORTING_SETTING_KEY } from '../runtime/memoryPageSortingSettings';
import { MEMORY_RECALL_ENABLED_SETTING_KEY } from '../runtime/memoryRecallSettings';
import { MEMORY_SCREEN_ENABLED_SETTING_KEY } from '../runtime/memoryScreenSettings';
import { MEMORY_SUMMARIZE_SETTING_KEY } from '../runtime/memorySummarizeSettings';
import { DEFAULT_CHAT_MODEL_SETTING_KEY } from '../runtime/tokenFactoryProvider';
import { TOOL_OUTPUT_SCREEN_ENABLED_SETTING_KEY } from '../runtime/toolOutputScreenSettings';
import { sessionToCommonChat } from './chatMapping';
import type { CommonChat } from './commonChatFormat';
import { exportableModelProvider } from './modelProviders';
import { createExportScrubber, type ExportScrubber } from './secretScrub';
import { exportableEvents, exportedThreads, sessionPartName, withoutDeploymentBoundFields } from './sessionRecords';
import { ZipEntrySizeCapExceededError, ZipStreamWriter } from './zipStreamWriter';

export const EXPORT_FORMAT = 'aman-export';
/**
 * 2: chats moved from one sessions.json to numbered sessions/ files of chat and turn records.
 * 3: every memory note closes with a line that says where it came from, and memory vaults carry their
 *    `people/` and `matters/` pages.
 */
export const EXPORT_SCHEMA_VERSION = 3;

const PAGE_LIMIT = 200;

/** A sessions/ file is closed once the next record would take it past this size; import parses one file at a time. */
const SESSION_PART_TARGET_BYTES = 64 * 1024 * 1024;

/** Persona choices read per chat; a chat records one per turn at most. */
const PERSONA_ACTIVATION_LIMIT = 100_000;

/** Instance-wide, non-secret toggles. Anything not listed here never leaves in settings.json. */
export const EXPORTED_GLOBAL_SETTING_KEYS = [
  DEFAULT_CHAT_MODEL_SETTING_KEY,
  ...CONNECTION_OFFER_DECLINED_SETTING_KEYS,
  GIT_COMMIT_IDENTITY_SETTING_KEY,
  MEMORY_RECALL_ENABLED_SETTING_KEY,
  MEMORY_HELPER_MODEL_SETTING_KEY,
  MEMORY_HELPER_WAIT_SETTING_KEY,
  MEMORY_NIGHTLY_HOUR_SETTING_KEY,
  MEMORY_NIGHTLY_SETTING_KEY,
  MEMORY_PAGE_SORTING_SETTING_KEY,
  MEMORY_SCREEN_ENABLED_SETTING_KEY,
  MEMORY_SUMMARIZE_SETTING_KEY,
  TOOL_OUTPUT_SCREEN_ENABLED_SETTING_KEY,
] as const;

export interface ExportSubject {
  tenantId: string;
  subjectId: string;
  includeUploads: boolean;
  /**
   * Memory vaults and settings that belong to the whole instance (the shared and topic vaults,
   * the global toggles) rather than to one user. Set for administrators and for an instance
   * without sign-in; off, only the user's own persona vaults and settings are exported.
   */
  includeInstanceData: boolean;
}

export interface DataExportDeps<TTransaction> {
  sessionStore: ISessionStore<SessionCustom, TurnCustom>;
  personaStore: IPersonaStore<TTransaction>;
  personalizationStore: IPersonalizationStore<TTransaction>;
  spaceStore: ISpaceStore<TTransaction>;
  scheduleStore: IScheduleStore<TTransaction>;
  globalSettingsStore: IGlobalSettingsStore<TTransaction>;
  sentinelSettingsStore: ISentinelSettingsStore<TTransaction>;
  auditStore: Pick<ISentinelAuditStore, 'listOwned'>;
  deliveryStore: Pick<IDeliveryStore, 'listForExport'>;
  reachSettingsStore: Pick<IReachSettingsStore, 'get'>;
  textContactStore: Pick<ITextContactStore, 'get' | 'listWords'>;
  turnArtifactStore: ITurnArtifactStore<TTransaction>;
  mcpServerStore: IMcpServerStore<TTransaction>;
  /** Only the setups are read; a provider's key never leaves (see modelProviders.ts). */
  modelProviderStore: Pick<IModelProviderStore<TTransaction>, 'listProviders'>;
  /** Designations travel with the setups (destination fingerprints only); absent, none are written. */
  modelPrivacyStore?: Pick<IModelPrivacyStore, 'listDesignations'> | undefined;
  /** The agents the user may manage; the entry point resolves them because access rules differ per deployment. */
  listAgents: () => Promise<readonly AgentRecord[]>;
  /** Root dir of the Markdown memory files. */
  memoryMarkdownDir: string;
  /** Root dir of the per-persona knowledge SQLite files. */
  personaKnowledgeDir: string;
}

export interface DataExportRequest {
  subject: ExportSubject;
  /** Exact secret values to remove (see `normalizeSecrets`). */
  secrets: readonly string[];
  exportedAt: Date;
  appVersion: string;
  maxBytes: number;
  /** Largest single file; defaults to the limit import reads with. */
  maxEntryBytes?: number;
}

export interface DataExportResult {
  bytesWritten: number;
  entries: number;
  redactions: number;
  /** Persona memory left out because another person's persona shares its name, and so its memory. */
  personaVaultsLeftOut: number;
}

interface MemoryReport {
  backend: string;
  status: 'included' | 'skipped';
  /** Vault count that went into the archive. */
  vaults: number;
  /** Instance-wide vaults were left out because the caller is not an administrator. */
  shared_vaults_included: boolean;
  persona_vaults_left_out: number;
  note?: string;
}

interface ExportContext<TTransaction> {
  deps: DataExportDeps<TTransaction>;
  zip: ZipStreamWriter;
  scrub: ExportScrubber;
  request: DataExportRequest;
  /** Top-level JSON sections written so far, in order. */
  sections: string[];
}

async function* paged<T>(
  fetchPage: (pageToken: string | undefined) => Promise<{ data: T[]; pagination: TokenPagination }>,
): AsyncGenerator<T> {
  let pageToken: string | undefined;
  for (;;) {
    const page = await fetchPage(pageToken);
    yield* page.data;
    if (page.pagination.next_page_token === undefined) {
      return;
    }
    pageToken = page.pagination.next_page_token;
  }
}

/** Normalizes a store record to plain JSON (Dates become ISO strings) before scrubbing. */
function toPlainJson(value: unknown): unknown {
  const plain: unknown = JSON.parse(JSON.stringify(value));
  return plain;
}

async function writeJsonArrayEntry<TTransaction>(
  context: ExportContext<TTransaction>,
  name: string,
  items: Iterable<unknown> | AsyncIterable<unknown>,
): Promise<void> {
  context.sections.push(name);
  await context.zip.addEntry(name, async sink => {
    await sink.writeText('[\n');
    let first = true;
    for await (const item of items) {
      const json = JSON.stringify(context.scrub.json(toPlainJson(item)));
      await sink.writeText(first ? json : `,\n${json}`);
      first = false;
    }
    await sink.writeText(first ? ']' : '\n]');
  });
}

async function writeJsonEntry<TTransaction>(
  context: ExportContext<TTransaction>,
  name: string,
  value: unknown,
): Promise<void> {
  context.sections.push(name);
  await context.zip.addTextEntry(name, JSON.stringify(context.scrub.json(toPlainJson(value)), null, 2));
}

/** Full turn records, oldest first, read one at a time. */
async function* turnsOf<TTransaction>(
  deps: DataExportDeps<TTransaction>,
  sessionId: string,
): AsyncGenerator<TurnRecord<TurnCustom>> {
  const summaries = paged(pageToken =>
    deps.sessionStore.listTurns({ session_id: sessionId, limit: PAGE_LIMIT, page_token: pageToken }),
  );
  for await (const summary of summaries) {
    const full = await deps.sessionStore.getTurn({ session_id: sessionId, turn_id: summary.turn_id });
    if (full !== undefined) {
      yield full;
    }
  }
}

async function listAllTurns<TTransaction>(
  deps: DataExportDeps<TTransaction>,
  sessionId: string,
): Promise<TurnRecord<TurnCustom>[]> {
  const turns: TurnRecord<TurnCustom>[] = [];
  for await (const turn of turnsOf(deps, sessionId)) {
    turns.push(turn);
  }
  return turns;
}

/** One record of a sessions/ file, and what to call it if it alone is too large. */
interface SessionPartRecord {
  subject: string;
  record: unknown;
}

/**
 * Writes the records into numbered sessions/ files, starting a new file before one would pass
 * the target size. A record that alone is over the per-file limit fails the export before
 * anything import would refuse is written. At least one file is written, so an export without
 * chats still has its sessions section.
 */
async function writeSessionParts<TTransaction>(
  context: ExportContext<TTransaction>,
  records: AsyncIterable<SessionPartRecord>,
): Promise<void> {
  const { zip } = context;
  const targetBytes = Math.min(SESSION_PART_TARGET_BYTES, zip.maxEntryBytes);
  // Two brackets and two newlines around the records.
  const frameBytes = 4;
  let part: string[] = [];
  let partBytes = frameBytes;
  let index = 0;
  const flush = async (): Promise<void> => {
    index += 1;
    const name = sessionPartName(index);
    context.sections.push(name);
    await zip.addTextEntry(name, part.length === 0 ? '[]' : `[\n${part.join(',\n')}\n]`);
    part = [];
    partBytes = frameBytes;
  };
  for await (const { subject, record } of records) {
    const json = JSON.stringify(context.scrub.json(withoutDeploymentBoundFields(toPlainJson(record))));
    // The record plus the comma and newline that separate it from the next.
    const bytes = Buffer.byteLength(json) + 2;
    if (frameBytes + bytes > zip.maxEntryBytes) {
      throw new ZipEntrySizeCapExceededError({ subject, bytes, capBytes: zip.maxEntryBytes });
    }
    if (part.length > 0 && partBytes + bytes > targetBytes) {
      await flush();
    }
    part.push(json);
    partBytes += bytes;
  }
  if (part.length > 0 || index === 0) {
    await flush();
  }
}

export async function runDataExport<TTransaction>(
  deps: DataExportDeps<TTransaction>,
  request: DataExportRequest,
  out: Writable,
): Promise<DataExportResult> {
  const { subject } = request;
  const { tenantId, subjectId } = subject;
  const zip = new ZipStreamWriter(out, { maxBytes: request.maxBytes, maxEntryBytes: request.maxEntryBytes });
  const scrub = createExportScrubber(request.secrets);
  const context: ExportContext<TTransaction> = { deps, zip, scrub, request, sections: [] };
  // Only what this user created: no agent-bound sessions or schedules of other users.
  const ownScope = { created_by_subject_id: subjectId, agent_ids: [] };

  const folders = await deps.sessionStore.listSessionFolders({ tenant_id: tenantId, created_by: subjectId });
  const folderNameById = new Map(folders.map(folder => [folder.folder_id, folder.name]));
  const personas = await deps.personaStore.listPersonas({ tenant_id: tenantId, created_by: subjectId });

  function sessionStream(): AsyncGenerator<SessionRecord<SessionCustom>> {
    return paged(pageToken =>
      deps.sessionStore.listSessions({
        tenant_id: tenantId,
        limit: PAGE_LIMIT,
        page_token: pageToken,
        order: 'asc',
        start_timestamp: undefined,
        end_timestamp: undefined,
        agent_id: undefined,
        created_by_or_agent_ids: ownScope,
        metadata: undefined,
        source_type: undefined,
        source_id: undefined,
        folder_id: undefined,
        no_folder: false,
        include_private: false,
      }),
    );
  }

  // chats.json: the common chat format.
  async function* chats(): AsyncGenerator<CommonChat> {
    for await (const session of sessionStream()) {
      const turns = await listAllTurns(deps, session.session_id);
      yield sessionToCommonChat({
        session,
        turns,
        folderName: session.folder_id === null ? undefined : folderNameById.get(session.folder_id),
      });
    }
  }
  await writeJsonArrayEntry(context, 'chats.json', chats());

  // Uploaded bytes go first so the artifact index can record the name each file was stored under.
  const uploadEntries = subject.includeUploads
    ? await writeUploadedFiles(context, sessionStream())
    : new Map<string, string>();

  // sessions/: full fidelity. A chat record (the session and its persona choices) is followed by
  // one record per turn with its snapshot, events and artifact index.
  async function* sessionRecords(): AsyncIterable<SessionPartRecord> {
    for await (const session of sessionStream()) {
      // Newest first in the store; the archive keeps them oldest first so a replay lands in order.
      const personaActivations = (
        await deps.personaStore.listSessionPersonaActivations({
          tenant_id: tenantId,
          session_id: session.session_id,
          limit: PERSONA_ACTIVATION_LIMIT,
        })
      ).reverse();
      yield {
        subject: `The record of chat ${session.session_id}`,
        record: { kind: 'session', session, persona_activations: personaActivations },
      };
      let previous: TurnSnapshot | undefined;
      for await (const turn of turnsOf(deps, session.session_id)) {
        const events = paged(pageToken =>
          deps.sessionStore.listTurnEvents({
            session_id: session.session_id,
            turn_id: turn.turn_id,
            limit: PAGE_LIMIT,
            page_token: pageToken,
            order: 'asc',
          }),
        );
        const eventList: PersistedTurnEvent[] = [];
        for await (const event of events) {
          eventList.push(event);
        }
        const artifacts = await deps.turnArtifactStore.listArtifacts({
          tenant_id: tenantId,
          session_id: session.session_id,
          turn_id: turn.turn_id,
        });
        // Artifact rows are write-once, so their last change is their creation.
        const artifactRows = artifacts.map(artifact => {
          const archiveEntry = uploadEntries.get(artifactKey(artifact));
          return {
            ...artifact,
            updated_at: artifact.created_at,
            ...(archiveEntry === undefined ? {} : { archive_entry: archiveEntry }),
          };
        });
        const { snapshot, ...turnFields } = turn;
        yield {
          subject: `One turn of chat ${session.session_id}`,
          record: {
            kind: 'turn',
            turn: { ...turnFields, snapshot: { threads: exportedThreads({ snapshot, previous }) } },
            events: exportableEvents(eventList),
            artifacts: artifactRows,
          },
        };
        previous = snapshot;
      }
    }
  }
  await writeSessionParts(context, sessionRecords());

  await writeJsonArrayEntry(context, 'folders.json', folders);

  // personas.json: personas with their knowledge documents and chunk text.
  function* personaEntries(): Iterable<unknown> {
    for (const persona of personas) {
      yield { persona, knowledge: readPersonaKnowledge(deps, tenantId, persona) };
    }
  }
  await writeJsonArrayEntry(context, 'personas.json', personaEntries());

  const profile = await deps.personalizationStore.getProfile({ tenant_id: tenantId, created_by: subjectId });
  await writeJsonEntry(context, 'personalization.json', profile ?? null);

  // space_folders.json: shaped like folders.json so one import schema reads both.
  const { folders: spaceFolders, assignments: spaceFolderAssignments } = await deps.spaceStore.readSpaceFolderSnapshot({
    tenant_id: tenantId,
    created_by: subjectId,
  });
  await writeJsonArrayEntry(
    context,
    'space_folders.json',
    spaceFolders.map(({ id, ...folder }) => ({ ...folder, folder_id: id })),
  );
  const spaceFolderBySpaceId = new Map(
    spaceFolderAssignments.map(assignment => [assignment.space_id, assignment.folder_id]),
  );

  // spaces.json: each space with every revision and the folder it sits in.
  async function* spaceEntries(): AsyncIterable<unknown> {
    let offset = 0;
    for (;;) {
      const page = await deps.spaceStore.listSpaces({
        tenant_id: tenantId,
        created_by: subjectId,
        status: undefined,
        limit: PAGE_LIMIT,
        offset,
      });
      for (const space of page) {
        const revisions: unknown[] = [];
        for (let revision = 1; revision <= space.revision; revision += 1) {
          const record = await deps.spaceStore.getSpaceRevision({
            tenant_id: tenantId,
            created_by: subjectId,
            space_id: space.id,
            revision,
          });
          if (record !== undefined) {
            revisions.push(record);
          }
        }
        yield { space, revisions, folder_id: spaceFolderBySpaceId.get(space.id) ?? null };
      }
      if (page.length < PAGE_LIMIT) {
        return;
      }
      offset += page.length;
    }
  }
  await writeJsonArrayEntry(context, 'spaces.json', spaceEntries());

  // agents.json: full definitions, so imported schedules point at the real agents.
  await writeJsonArrayEntry(context, 'agents.json', await deps.listAgents());

  // schedules.json: the user's own definitions only, never run history.
  const schedules = paged(pageToken =>
    deps.scheduleStore.listSchedules({
      tenant_id: tenantId,
      limit: PAGE_LIMIT,
      page_token: pageToken,
      agent_names: undefined,
      created_by_or_agent_ids: ownScope,
    }),
  );
  await writeJsonArrayEntry(context, 'schedules.json', schedules);

  // connectors.json: connector entries with no credentials. A dcr auth block holds no secret, so its marker stays
  // and the imported connector asks for sign-in; header and client-id blocks are removed whole.
  async function* connectorEntries(): AsyncIterable<unknown> {
    const servers = await deps.mcpServerStore.listServers({ tenant_id: tenantId, names: undefined });
    for (const server of servers) {
      const manifest = { ...server.manifest };
      if (manifest.auth?.type === 'dcr') {
        manifest.auth = { type: 'dcr' };
      } else {
        delete manifest.auth;
      }
      yield {
        id: server.id,
        name: server.name,
        first_party: server.first_party,
        created_at: server.created_at,
        updated_at: server.updated_at,
        manifest: { ...manifest, url: scrub.url(manifest.url) },
      };
    }
  }
  await writeJsonArrayEntry(context, 'connectors.json', connectorEntries());

  // model_providers.json: each provider's setup (type, address, models), never its key.
  async function* providerEntries(): AsyncIterable<unknown> {
    const providers = await deps.modelProviderStore.listProviders({ tenant_id: tenantId });
    const designations =
      deps.modelPrivacyStore === undefined
        ? []
        : (await deps.modelPrivacyStore.listDesignations({ tenant_id: tenantId })).filter(
            row => row.designated_private,
          );
    for (const provider of providers) {
      const entry = exportableModelProvider(provider, scrub);
      if (entry !== null) {
        const own = designations
          .filter(row => row.provider_name === provider.name)
          .map(row => ({ model_id: row.model_id, destination_fingerprint: row.destination_fingerprint }));
        yield own.length === 0 ? entry : { ...entry, privacy_designations: own };
      }
    }
  }
  await writeJsonArrayEntry(context, 'model_providers.json', providerEntries());

  // settings.json: the caller's own permission settings, plus instance toggles for administrators.
  const permissionSettings = await deps.sentinelSettingsStore.get({ tenant_id: tenantId, created_by: subjectId });
  const instanceSettings: { key: string; value: string }[] = [];
  if (subject.includeInstanceData) {
    for (const key of EXPORTED_GLOBAL_SETTING_KEYS) {
      const record = await deps.globalSettingsStore.getSetting({ key });
      if (record !== undefined) {
        instanceSettings.push({ key, value: record.value });
      }
    }
  }
  await writeJsonEntry(context, 'settings.json', {
    permission_settings: permissionSettings,
    instance: instanceSettings,
  });

  // audit.json: this user's permission history, oldest first.
  async function* auditEntries(): AsyncIterable<unknown> {
    for (let offset = 0; ; offset += PAGE_LIMIT) {
      const page = await deps.auditStore.listOwned({
        tenant_id: tenantId,
        created_by: subjectId,
        limit: PAGE_LIMIT,
        offset,
      });
      yield* page;
      if (page.length < PAGE_LIMIT) {
        return;
      }
    }
  }
  await writeJsonArrayEntry(context, 'audit.json', auditEntries());

  // deliveries.json: this user's feed. Push devices belong to a device and are never exported.
  await writeJsonArrayEntry(
    context,
    'deliveries.json',
    await deps.deliveryStore.listForExport({ tenant_id: tenantId, created_by: subjectId }),
  );

  // reach.json: this person's Reach me settings, as a list of none or one. Channel switches travel as saved and are
  // switched off again on import, so a new computer never texts or calls until its owner turns that on.
  const reachSettings = await deps.reachSettingsStore.get({ tenant_id: tenantId, created_by: subjectId });
  await writeJsonArrayEntry(context, 'reach.json', reachSettings === undefined ? [] : [reachSettings]);

  // texts.json: the person's number, Private or Full, and the words they let Aman text, as a list of none or one.
  // Whether the number was confirmed and any pending code stay behind: an import brings the number in unconfirmed,
  // to be confirmed again by text.
  const textOwner = { tenant_id: tenantId, created_by: subjectId };
  const textContact = await deps.textContactStore.get(textOwner);
  await writeJsonArrayEntry(
    context,
    'texts.json',
    textContact === undefined
      ? []
      : [{ phone: textContact.phone, mode: textContact.mode, words: await deps.textContactStore.listWords(textOwner) }],
  );

  // A persona vault is keyed by the persona's name, so another person's persona with the same name writes into it too.
  const othersPersonaNames = await personaNamesOfOthers(deps, { tenantId, subjectId });
  const vaultPersonas = personas.filter(persona => !othersPersonaNames.has(persona.display_name));
  const memory = await writeMemoryEntries(context, {
    personas: vaultPersonas,
    leftOut: personas.length - vaultPersonas.length,
  });

  // Last, so the redaction count covers every section.
  const manifest = {
    format: EXPORT_FORMAT,
    schema_version: EXPORT_SCHEMA_VERSION,
    exported_at: request.exportedAt.toISOString(),
    app_version: request.appVersion,
    tenant_id: tenantId,
    include_uploads: subject.includeUploads,
    sections: context.sections,
    redactions: scrub.redactionCount(),
    memory,
  };
  await zip.addTextEntry('manifest.json', JSON.stringify(scrub.json(manifest), null, 2));

  await zip.finish();
  return {
    bytesWritten: zip.bytesWritten,
    entries: zip.entryCount,
    redactions: scrub.redactionCount(),
    personaVaultsLeftOut: memory.persona_vaults_left_out,
  };
}

function readPersonaKnowledge<TTransaction>(
  deps: DataExportDeps<TTransaction>,
  tenantId: string,
  persona: Persona,
): { documents: unknown[] } {
  const location = personaKnowledgeLocation({
    knowledgeDir: deps.personaKnowledgeDir,
    tenantId,
    personaId: persona.id,
  });
  if (!existsSync(location.dbPath)) {
    return { documents: [] };
  }
  const repository = openPersonaKnowledgeRepository({ dbPath: location.dbPath });
  try {
    const documents = repository.listDocuments().map(document => ({
      ...document,
      chunks: repository
        .listDocumentChunks({ documentId: document.id })
        .map(chunk => ({ chunk_index: chunk.chunkIndex, text: chunk.text })),
    }));
    return { documents };
  } finally {
    repository.close();
  }
}

/** One artifact in one turn; the store keys artifacts the same way. */
function artifactKey(artifact: Pick<TurnArtifactRecord, 'session_id' | 'turn_id' | 'path'>): string {
  return JSON.stringify([artifact.session_id, artifact.turn_id, artifact.path]);
}

/** Requested archive name of an uploaded file; the writer may still change it, so the stored name is what gets recorded. */
function uploadEntryName(artifact: Pick<TurnArtifactRecord, 'session_id' | 'turn_id' | 'path'>): string {
  return `files/${artifact.session_id}/${artifact.turn_id}/${artifact.path}`;
}

/**
 * Writes every stored upload byte-exact (they are the owner's own files) and returns the archive
 * name of each, keyed by artifact. Skipped artifacts have an index row but no bytes.
 */
async function writeUploadedFiles<TTransaction>(
  context: ExportContext<TTransaction>,
  sessions: AsyncIterable<SessionRecord<SessionCustom>>,
): Promise<Map<string, string>> {
  const { deps, zip, request } = context;
  const tenantId = request.subject.tenantId;
  const stored = new Map<string, string>();
  for await (const session of sessions) {
    const turns = paged(pageToken =>
      deps.sessionStore.listTurns({ session_id: session.session_id, limit: PAGE_LIMIT, page_token: pageToken }),
    );
    for await (const turn of turns) {
      const artifacts = await deps.turnArtifactStore.listArtifacts({
        tenant_id: tenantId,
        session_id: session.session_id,
        turn_id: turn.turn_id,
      });
      for (const artifact of artifacts) {
        if (artifact.digest === null) {
          continue;
        }
        const blob = await deps.turnArtifactStore.getBlob({ tenant_id: tenantId, digest: artifact.digest });
        if (blob !== undefined) {
          stored.set(artifactKey(artifact), await zip.addBufferedEntry(uploadEntryName(artifact), blob));
        }
      }
    }
  }
  return stored;
}

const MARKDOWN_MEMORY_FILES = [
  CURATED_MEMORY_FILE,
  VAULT_TOMBSTONES_FILE,
  REVIEWED_FROM_YOU_FILE,
  HANDLED_NOTES_FILE,
  VAULT_SHARING_FILE,
] as const;

/** Persona names held by everyone else who has chats on this instance. */
async function personaNamesOfOthers<TTransaction>(
  deps: DataExportDeps<TTransaction>,
  { tenantId, subjectId }: { tenantId: string; subjectId: string },
): Promise<Set<string>> {
  const others = new Set<string>();
  const sessions = paged(pageToken =>
    deps.sessionStore.listSessions({
      tenant_id: tenantId,
      limit: PAGE_LIMIT,
      page_token: pageToken,
      order: 'asc',
      start_timestamp: undefined,
      end_timestamp: undefined,
      agent_id: undefined,
      created_by_or_agent_ids: undefined,
      metadata: undefined,
      source_type: undefined,
      source_id: undefined,
      folder_id: undefined,
      no_folder: false,
      include_private: false,
    }),
  );
  for await (const session of sessions) {
    if (session.created_by_subject.subject_id !== subjectId) {
      others.add(session.created_by_subject.subject_id);
    }
  }
  const names = new Set<string>();
  for (const other of others) {
    for (const persona of await deps.personaStore.listPersonas({ tenant_id: tenantId, created_by: other })) {
      names.add(persona.display_name);
    }
  }
  return names;
}

async function writeMemoryEntries<TTransaction>(
  context: ExportContext<TTransaction>,
  { personas, leftOut }: { personas: readonly Persona[]; leftOut: number },
): Promise<MemoryReport> {
  const sharedIncluded = context.request.subject.includeInstanceData;
  const leftOutNote =
    leftOut === 0
      ? {}
      : {
          note: `Memory of ${String(leftOut)} persona(s) was left out: another person here has a persona with the same name, so that memory is shared and cannot be split.`,
        };
  const vaults = await writeMarkdownMemoryFiles(context, { markdownDir: context.deps.memoryMarkdownDir, personas });
  return {
    backend: 'markdown',
    status: 'included',
    vaults,
    shared_vaults_included: sharedIncluded,
    persona_vaults_left_out: leftOut,
    ...leftOutNote,
  };
}

/**
 * Vault directories this user may take from the Markdown backend: their own persona vaults,
 * and, for instance data, the shared vault and the topic vaults (`<tenant>__<topic>`). Other
 * users' persona vaults are never listed. Topic vaults are found by prefix, the same scope the
 * vault API gives a tenant, so a tenant id that itself contains `__` would share that prefix.
 */
function markdownVaultDirs({
  tenantId,
  personas,
  includeInstanceData,
  dirNames,
}: {
  tenantId: string;
  personas: readonly Persona[];
  includeInstanceData: boolean;
  dirNames: readonly string[];
}): string[] {
  const shared = sanitizeNamespace(tenantId);
  const own = new Set(
    personas.map(persona =>
      sanitizeNamespace(
        vaultWriteNamespace({
          tenantNamespace: tenantId,
          scope: { personaName: persona.display_name, personaId: persona.id },
        }),
      ),
    ),
  );
  const wanted = dirNames.filter(name => {
    if (own.has(name)) {
      return true;
    }
    if (!includeInstanceData) {
      return false;
    }
    return (
      name === shared || (name.startsWith(`${shared}__`) && personaForVaultFilesystemNamespace(shared, name) === null)
    );
  });
  return wanted.sort();
}

/** Regular file text, or undefined when there is no such file. Links are never followed. */
async function regularFileText(filePath: string): Promise<string | undefined> {
  try {
    const info = await lstat(filePath);
    return info.isFile() ? await readFile(filePath, 'utf8') : undefined;
  } catch (error) {
    if (errorCode(error) === 'ENOENT') {
      return undefined;
    }
    throw error;
  }
}

/**
 * The vault's hand-written pages, every `.md` file directly in `people/` and `matters/` under its own
 * name (a file Aman cannot read by name still travels, so a move loses nothing), as regular files only.
 * A page folder that is a link is skipped, so nothing outside the vault is read. `.memory-state/`
 * (cache and lock) and `.memory-history/` (page history) stay behind.
 */
async function writeMarkdownPages<TTransaction>(
  context: ExportContext<TTransaction>,
  { dirName, dirPath }: { dirName: string; dirPath: string },
): Promise<void> {
  const realFolders = new Map<string, boolean>();
  for (const { kind, stem } of await listPageFiles(dirPath)) {
    const folder = pageFolder(kind);
    // A name that cannot travel (control characters, a hidden file) is left in place.
    if (parsePageFilePath(`${folder}/${stem}.md`) === undefined) {
      continue;
    }
    let isReal = realFolders.get(folder);
    if (isReal === undefined) {
      isReal = (await lstat(path.join(dirPath, folder))).isDirectory();
      realFolders.set(folder, isReal);
    }
    const text = isReal ? await regularFileText(path.join(dirPath, folder, `${stem}.md`)) : undefined;
    if (text !== undefined) {
      await context.zip.addTextEntry(`memory/${dirName}/${folder}/${stem}.md`, context.scrub.text(text));
    }
  }
}

/**
 * The caller's own sharing grants, for the archive. The sharing file is tenant-wide, so
 * grants naming other people's personas stay behind; a namespace the caller was granted
 * still travels, keyed by the caller's own persona record.
 */
function sharingConfigForExport(text: string, personas: readonly Persona[]): string | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return undefined;
  }
  const shares: unknown = Reflect.get(parsed, 'shares');
  if (typeof shares !== 'object' || shares === null) {
    return undefined;
  }
  // The reserved main-assistant record travels with an authorized complete export
  // (V9): restore re-establishes it only against the receiving default model.
  const ownKeys = new Set([
    ...personas.flatMap(persona => [persona.id, persona.display_name]),
    MAIN_ASSISTANT_SHARING_KEY,
  ]);
  const keptShares: Record<string, string[]> = {};
  for (const key of Reflect.ownKeys(shares)) {
    const value: unknown = Reflect.get(shares, key);
    if (
      typeof key === 'string' &&
      ownKeys.has(key) &&
      Array.isArray(value) &&
      value.every(item => typeof item === 'string')
    ) {
      keptShares[key] = value;
    }
  }
  if (Object.keys(keptShares).length === 0) {
    return undefined;
  }
  const rawStamps: unknown = Reflect.get(parsed, 'grant_fingerprints');
  const stamps: Record<string, Record<string, string>> = {};
  if (typeof rawStamps === 'object' && rawStamps !== null) {
    for (const key of Reflect.ownKeys(rawStamps)) {
      const value: unknown = Reflect.get(rawStamps, key);
      if (typeof key !== 'string' || !(key in keptShares) || typeof value !== 'object' || value === null) {
        continue;
      }
      const inner: Record<string, string> = {};
      for (const namespace of Reflect.ownKeys(value)) {
        const fingerprint: unknown = Reflect.get(value, namespace);
        if (typeof namespace === 'string' && typeof fingerprint === 'string') {
          inner[namespace] = fingerprint;
        }
      }
      stamps[key] = inner;
    }
  }
  const revision: unknown = Reflect.get(parsed, 'revision');
  return JSON.stringify({
    version: 2,
    revision: typeof revision === 'number' ? revision : 0,
    shares: keptShares,
    grant_fingerprints: stamps,
  });
}

/** Verbatim Markdown-backend files: MEMORY.md, daily logs, tombstones, reviewed notes, pages, and the caller's sharing grants. Derived caches stay behind. */
async function writeMarkdownMemoryFiles<TTransaction>(
  context: ExportContext<TTransaction>,
  input: { markdownDir: string; personas: readonly Persona[] },
): Promise<number> {
  if (!existsSync(input.markdownDir)) {
    return 0;
  }
  const { subject } = context.request;
  const dirNames = markdownVaultDirs({
    tenantId: subject.tenantId,
    personas: input.personas,
    includeInstanceData: subject.includeInstanceData,
    dirNames: (await readdir(input.markdownDir, { withFileTypes: true }))
      .filter(entry => entry.isDirectory())
      .map(entry => entry.name),
  });
  for (const dirName of dirNames) {
    const dirPath = path.join(input.markdownDir, dirName);
    for (const fileName of MARKDOWN_MEMORY_FILES) {
      const text = await regularFileText(path.join(dirPath, fileName));
      if (text !== undefined) {
        const exportedText = fileName === VAULT_SHARING_FILE ? sharingConfigForExport(text, input.personas) : text;
        if (exportedText !== undefined) {
          await context.zip.addTextEntry(`memory/${dirName}/${fileName}`, context.scrub.text(exportedText));
        }
      }
    }
    await writeMarkdownPages(context, { dirName, dirPath });
    const dailyDir = path.join(dirPath, 'memory');
    if (!existsSync(dailyDir)) {
      continue;
    }
    const dailyFiles = (await readdir(dailyDir, { withFileTypes: true }))
      .filter(entry => entry.isFile() && DAILY_LOG_FILE_PATTERN.test(entry.name))
      .map(entry => entry.name)
      .sort();
    for (const fileName of dailyFiles) {
      const text = await regularFileText(path.join(dailyDir, fileName));
      if (text !== undefined) {
        await context.zip.addTextEntry(`memory/${dirName}/memory/${fileName}`, context.scrub.text(text));
      }
    }
  }
  return dirNames.length;
}
