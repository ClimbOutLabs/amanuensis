import {
  CreatedBySubjectSchema,
  SessionMetadataSchema,
  SessionSourceSchema,
  type AgentSpec,
  type CreatedBySubject,
  type SessionMetadata,
  type SessionMetrics,
  type SessionSource,
} from '@truefoundry/trueforge-core/agent-session';
import type { SessionRecord } from '@truefoundry/trueforge-core/agent-session/models/SessionRecord';
import {
  emptyTaskChecklist,
  parseStoredTaskChecklist,
  type TaskChecklist,
} from '@truefoundry/trueforge-core/agent-session/schemas/taskChecklist';
import type {
  ChatBySandboxId,
  CreateSessionInput,
  DeleteSessionInput,
  EstablishSessionPrivacyInput,
  ExpiredPrivateSession,
  FindChatsBySandboxIdsInput,
  GetOwnedIdsInput,
  GetSessionByExternalIdInput,
  GetSessionInput,
  ListExpiredPrivateSessionsInput,
  ListSessionsInput,
  MergeSessionMetadataInput,
  ReplaceSessionTitleIfCurrentInput,
  SetPrivateExpiryInput,
  StampImportedSessionInput,
  UpdateSessionInput,
} from '@truefoundry/trueforge-core/agent-session/store/ISessionStore';
import { assertPrivateExpiryMatches } from '@truefoundry/trueforge-core/agent-session/store/privateSession';
import {
  decodeSessionListPageToken,
  paginateSessionListRows,
} from '@truefoundry/trueforge-core/agent-session/store/SessionListPageToken';
import {
  SessionAlreadyExistsError,
  SessionExternalIdConflictError,
  SessionNotFoundError,
  SessionStoreInvariantError,
  TurnNotFoundError,
} from '@truefoundry/trueforge-core/agent-session/store/SessionStoreErrors';
import { sql, type Kysely } from 'kysely';
import { sessionAgentFromColumns, sessionAgentToColumns } from '../../../sessionAgentColumns';
import { isUniqueViolation } from '../../client';
import { jsonbBind, jsonText, nowIso, whereCreatedByOrAgentIds } from '../../sqlExpressions';
import type { Database } from '../../types';

type SessionCustom = Record<string, never>;
type ProtoSessionRecord = SessionRecord<SessionCustom>;

function isEmptyCustomRecord(value: Record<string, unknown>): value is SessionCustom {
  return Object.keys(value).length === 0;
}

function parseSessionCustom(value: Record<string, unknown> | null): SessionCustom | null {
  if (value === null) {
    return null;
  }
  if (!isEmptyCustomRecord(value)) {
    throw new SessionStoreInvariantError('non-empty session custom is not supported');
  }
  return value;
}

function parseSessionMetadata(value: unknown): SessionMetadata {
  return SessionMetadataSchema.parse(value);
}

function mapRowToSessionRecord(row: {
  tenant_id: string;
  session_id: string;
  created_by_subject: CreatedBySubject;
  source: SessionSource | null;
  agent_id: string | null;
  agent_name: string | null;
  agent_spec: AgentSpec | null;
  title: string | null;
  folder_id: string | null;
  repository_id: string | null;
  workspace_cwd: string | null;
  last_turn_id: string | null;
  approval_grants: string[];
  approval_refusals: string[];
  task_checklist: TaskChecklist | null;
  external_id: string | null;
  is_incognito: number;
  private_expires_at: string | null;
  privacy_established: number;
  custom: Record<string, unknown> | null;
  metadata: SessionMetadata;
  metrics: SessionMetrics;
  created_at: string;
  updated_at: string;
  last_activity_timestamp_ms: number;
}): ProtoSessionRecord {
  return {
    tenant_id: row.tenant_id,
    session_id: row.session_id,
    created_by_subject: CreatedBySubjectSchema.parse(row.created_by_subject),
    source: SessionSourceSchema.nullable().parse(row.source),
    agent: sessionAgentFromColumns({
      session_id: row.session_id,
      agent_id: row.agent_id,
      agent_name: row.agent_name,
      agent_spec: row.agent_spec,
    }),
    title: row.title,
    folder_id: row.folder_id,
    repository_id: row.repository_id,
    workspace_cwd: row.workspace_cwd,
    last_turn_id: row.last_turn_id,
    approval_grants: row.approval_grants,
    approval_refusals: row.approval_refusals,
    task_checklist: parseStoredTaskChecklist(row.task_checklist),
    external_id: row.external_id,
    is_incognito: row.is_incognito === 1,
    private_expires_at: row.private_expires_at === null ? null : new Date(row.private_expires_at),
    privacy_established: row.privacy_established === 1,
    custom: parseSessionCustom(row.custom),
    metadata: parseSessionMetadata(row.metadata),
    metrics: row.metrics,
    created_at: new Date(row.created_at),
    updated_at: new Date(row.updated_at),
    last_activity_timestamp_ms: row.last_activity_timestamp_ms,
  };
}

function sessionSelectColumns() {
  return [
    'tenant_id' as const,
    'session_id' as const,
    jsonText<CreatedBySubject>(sql.ref('created_by_subject')).as('created_by_subject'),
    jsonText<SessionSource | null>(sql.ref('source')).as('source'),
    'agent_id' as const,
    'agent_name' as const,
    jsonText<AgentSpec | null>(sql.ref('agent_spec')).as('agent_spec'),
    'title' as const,
    'folder_id' as const,
    'repository_id' as const,
    'workspace_cwd' as const,
    'last_turn_id' as const,
    jsonText<string[]>(sql.ref('approval_grants')).as('approval_grants'),
    jsonText<string[]>(sql.ref('approval_refusals')).as('approval_refusals'),
    jsonText<TaskChecklist | null>(sql.ref('task_checklist')).as('task_checklist'),
    'external_id' as const,
    'is_incognito' as const,
    'private_expires_at' as const,
    'privacy_established' as const,
    jsonText<Record<string, unknown> | null>(sql.ref('custom')).as('custom'),
    jsonText<SessionMetadata>(sql.ref('metadata')).as('metadata'),
    jsonText<SessionMetrics>(sql.ref('metrics')).as('metrics'),
    'created_at' as const,
    'updated_at' as const,
    'last_activity_timestamp_ms' as const,
  ];
}

export async function createSession(db: Kysely<Database>, input: CreateSessionInput<SessionCustom>): Promise<void> {
  assertPrivateExpiryMatches(input);
  const columns = sessionAgentToColumns(input.agent);
  const now = nowIso();

  try {
    await db
      .insertInto('session')
      .values({
        tenant_id: input.tenant_id,
        session_id: input.session_id,
        created_by_subject: jsonbBind(input.created_by_subject),
        source: input.source !== null ? jsonbBind(input.source) : null,
        agent_id: columns.agent_id,
        agent_name: columns.agent_name,
        agent_spec: columns.agent_spec !== null ? jsonbBind(columns.agent_spec) : null,
        title: null,
        folder_id: null,
        approval_grants: jsonbBind([]),
        approval_refusals: jsonbBind([]),
        task_checklist: jsonbBind(emptyTaskChecklist()),
        custom: input.custom !== null ? jsonbBind(input.custom) : null,
        metadata: jsonbBind(input.metadata),
        external_id: input.external_id,
        is_incognito: input.is_incognito ? 1 : 0,
        private_expires_at: input.private_expires_at === null ? null : input.private_expires_at.toISOString(),
        privacy_established: input.privacy_established ? 1 : 0,
        metrics: jsonbBind({
          total_duration_ms: 0,
          total_turns: 0,
        }),
        created_at: now,
        updated_at: now,
        last_activity_timestamp_ms: Date.now(),
      })
      .execute();
  } catch (error) {
    if (isUniqueViolation(error)) {
      // Which index fired is resolved by lookup, not by parsing the driver
      // message: SQLite describes a partial unique index by column list or by
      // index name depending on version. The failed INSERT already rolled back,
      // so a hit here is the pre-existing row that owns this external id.
      if (input.external_id !== null) {
        const owner = await getSessionByExternalId(db, {
          tenant_id: input.tenant_id,
          external_id: input.external_id,
        });
        if (owner !== undefined) {
          throw new SessionExternalIdConflictError(input.external_id, { cause: error });
        }
      }
      throw new SessionAlreadyExistsError(input.session_id, { cause: error });
    }
    throw error;
  }
}

export async function stampImportedSession(db: Kysely<Database>, input: StampImportedSessionInput): Promise<void> {
  await db.transaction().execute(async trx => {
    const updated = await trx
      .updateTable('session')
      .set({
        created_at: input.created_at.toISOString(),
        updated_at: input.updated_at.toISOString(),
        last_activity_timestamp_ms: input.last_activity_timestamp_ms,
        metrics: jsonbBind(input.metrics),
      })
      .where('tenant_id', '=', input.tenant_id)
      .where('session_id', '=', input.session_id)
      .returning('session_id')
      .executeTakeFirst();
    if (updated === undefined) {
      throw new SessionNotFoundError(input.session_id);
    }
    for (const turn of input.turns) {
      const stamped = await trx
        .updateTable('turn')
        .set({ created_at: turn.created_at.toISOString(), updated_at: turn.updated_at.toISOString() })
        .where('session_id', '=', input.session_id)
        .where('turn_id', '=', turn.turn_id)
        .returning('turn_id')
        .executeTakeFirst();
      if (stamped === undefined) {
        throw new TurnNotFoundError(turn.turn_id);
      }
    }
  });
}

export async function deleteSession(db: Kysely<Database>, input: DeleteSessionInput): Promise<void> {
  await db
    .deleteFrom('session')
    .where('tenant_id', '=', input.tenant_id)
    .where('session_id', '=', input.session_id)
    .execute();
}

export async function establishSessionPrivacy(
  db: Kysely<Database>,
  input: EstablishSessionPrivacyInput,
): Promise<ProtoSessionRecord> {
  await db
    .updateTable('session')
    .set({ privacy_established: 1 })
    .where('tenant_id', '=', input.tenant_id)
    .where('session_id', '=', input.session_id)
    .execute();
  const record = await getSession(db, input);
  if (record === undefined) {
    throw new SessionNotFoundError(input.session_id);
  }
  return record;
}

export async function setPrivateExpiry(db: Kysely<Database>, input: SetPrivateExpiryInput): Promise<void> {
  const updated = await db
    .updateTable('session')
    .set({ private_expires_at: input.private_expires_at.toISOString() })
    .where('tenant_id', '=', input.tenant_id)
    .where('session_id', '=', input.session_id)
    .where('is_incognito', '=', 1)
    .executeTakeFirst();
  if (Number(updated.numUpdatedRows) > 0) {
    return;
  }
  const existing = await db
    .selectFrom('session')
    .select('session_id')
    .where('tenant_id', '=', input.tenant_id)
    .where('session_id', '=', input.session_id)
    .executeTakeFirst();
  if (existing === undefined) {
    throw new SessionNotFoundError(input.session_id);
  }
  throw new SessionStoreInvariantError(`Session ${input.session_id} is not private; it has no deletion time`);
}

export async function listExpiredPrivateSessions(
  db: Kysely<Database>,
  input: ListExpiredPrivateSessionsInput,
): Promise<ExpiredPrivateSession[]> {
  return await db
    .selectFrom('session')
    .select(['tenant_id', 'session_id'])
    .where('is_incognito', '=', 1)
    .where('private_expires_at', '<=', input.now.toISOString())
    .orderBy('private_expires_at', 'asc')
    .orderBy('session_id', 'asc')
    .limit(input.limit)
    .execute();
}

export async function getSession(
  db: Kysely<Database>,
  input: GetSessionInput,
): Promise<ProtoSessionRecord | undefined> {
  const row = await db
    .selectFrom('session')
    .select(sessionSelectColumns)
    .where('tenant_id', '=', input.tenant_id)
    .where('session_id', '=', input.session_id)
    .executeTakeFirst();

  if (row === undefined) {
    return undefined;
  }

  return mapRowToSessionRecord(row);
}

export async function findChatsBySandboxIds(
  db: Kysely<Database>,
  input: FindChatsBySandboxIdsInput,
): Promise<readonly ChatBySandboxId[]> {
  if (input.sandbox_ids.length === 0) {
    return [];
  }
  const sandboxId = sql<string>`json_extract(turn.checkpoint, '$.sandbox_info.sandbox_id')`;
  const rows = await db
    .selectFrom('session')
    .innerJoin('turn', join =>
      join.onRef('turn.session_id', '=', 'session.session_id').onRef('turn.turn_id', '=', 'session.last_turn_id'),
    )
    .select([
      'session.session_id as session_id',
      'session.title as title',
      sql<string>`json_extract(session.created_by_subject, '$.subject_id')`.as('created_by_subject_id'),
      'session.is_incognito as is_incognito',
      sandboxId.as('sandbox_id'),
    ])
    .where('session.tenant_id', '=', input.tenant_id)
    .where(sandboxId, 'in', [...input.sandbox_ids])
    .execute();
  return rows.map(({ is_incognito, ...row }) => ({ ...row, is_private: is_incognito === 1 }));
}

export async function getOwnedIds(db: Kysely<Database>, input: GetOwnedIdsInput): Promise<readonly string[]> {
  if (input.ids.length === 0) {
    return [];
  }
  const rows = await db
    .selectFrom('session')
    .select('session_id')
    .where('tenant_id', '=', input.tenant_id)
    .where('session_id', 'in', [...input.ids])
    .where(sql`json_extract(created_by_subject, '$.subject_id')`, '=', input.subject_id)
    .execute();
  return rows.map(row => row.session_id);
}

export async function getSessionByExternalId(
  db: Kysely<Database>,
  input: GetSessionByExternalIdInput,
): Promise<ProtoSessionRecord | undefined> {
  const row = await db
    .selectFrom('session')
    .select(sessionSelectColumns)
    .where('tenant_id', '=', input.tenant_id)
    .where('external_id', '=', input.external_id)
    .executeTakeFirst();

  if (row === undefined) {
    return undefined;
  }

  return mapRowToSessionRecord(row);
}

export async function updateSession(db: Kysely<Database>, input: UpdateSessionInput<SessionCustom>): Promise<void> {
  const agent = input.agent;
  const title = input.title;
  const metadata = input.metadata;

  if (agent !== undefined) {
    const existing = await getSession(db, { tenant_id: input.tenant_id, session_id: input.session_id });
    if (existing === undefined) {
      throw new SessionNotFoundError(input.session_id);
    }
    if (existing.agent.type === 'reference') {
      throw new SessionStoreInvariantError(`Session ${input.session_id} is named; agent cannot be updated`);
    }
  }

  let qb = db
    .updateTable('session')
    .set({
      updated_at: nowIso(),
      last_activity_timestamp_ms: Date.now(),
    })
    .where('tenant_id', '=', input.tenant_id)
    .where('session_id', '=', input.session_id);

  if (agent !== undefined) {
    qb = qb.set({ agent_spec: jsonbBind(agent.spec) });
  }
  if (title !== undefined) {
    qb = qb.set({ title });
  }
  if (metadata !== undefined) {
    qb = qb.set({ metadata: jsonbBind(metadata) });
  }

  const result = await qb.executeTakeFirst();

  const numUpdatedRows = Number(result.numUpdatedRows);
  if (numUpdatedRows === 0) {
    throw new SessionNotFoundError(input.session_id);
  }
}

export async function mergeSessionMetadata(db: Kysely<Database>, input: MergeSessionMetadataInput): Promise<void> {
  const result = await db
    .updateTable('session')
    .set({
      updated_at: nowIso(),
      last_activity_timestamp_ms: Date.now(),
      metadata: sql<string>`jsonb_patch(metadata, ${jsonbBind({ [input.key]: input.value })})`,
    })
    .where('tenant_id', '=', input.tenant_id)
    .where('session_id', '=', input.session_id)
    .executeTakeFirst();

  const numUpdatedRows = Number(result.numUpdatedRows);
  if (numUpdatedRows === 0) {
    throw new SessionNotFoundError(input.session_id);
  }
}

export async function replaceSessionTitleIfCurrent(
  db: Kysely<Database>,
  input: ReplaceSessionTitleIfCurrentInput,
): Promise<boolean> {
  const result = await db
    .updateTable('session')
    .set({
      title: input.title,
      updated_at: nowIso(),
    })
    .where('tenant_id', '=', input.tenant_id)
    .where('session_id', '=', input.session_id)
    .where('title', '=', input.current_title)
    .executeTakeFirst();
  return Number(result.numUpdatedRows) > 0;
}

export async function listSessions(
  db: Kysely<Database>,
  input: ListSessionsInput,
): Promise<{
  data: ProtoSessionRecord[];
  pagination: { next_page_token?: string | undefined; previous_page_token?: string | undefined };
}> {
  const limit = input.limit;
  const order = input.order ?? 'desc';
  const cursor = decodeSessionListPageToken(input.page_token);

  let query = db.selectFrom('session').select(sessionSelectColumns).where('tenant_id', '=', input.tenant_id);

  if (!input.include_private) {
    query = query.where('is_incognito', '=', 0);
  }
  if (input.agent_id !== undefined) {
    query = query.where('agent_id', '=', input.agent_id);
  }
  if (input.folder_id !== undefined) {
    query = query.where('folder_id', '=', input.folder_id);
  }
  if (input.no_folder) {
    query = query.where('folder_id', 'is', null);
  }
  query = whereCreatedByOrAgentIds(query, input.created_by_or_agent_ids);
  if (input.metadata !== undefined) {
    if (Object.keys(input.metadata).length === 0) {
      query = query.where(sql<boolean>`NOT EXISTS (SELECT 1 FROM json_each(metadata))`);
    } else {
      for (const [key, value] of Object.entries(input.metadata)) {
        // Match metadata keys exactly; some key names are parsed as JSON paths.
        query = query.where(
          sql<boolean>`EXISTS (SELECT 1 FROM json_each(metadata) WHERE key = ${key} AND atom = ${value})`,
        );
      }
    }
  }
  if (input.source_type !== undefined) {
    query = query.where(sql`json_extract(source, '$.type')`, '=', input.source_type);
  }
  if (input.source_id !== undefined) {
    query = query.where(sql`json_extract(source, '$.id')`, '=', input.source_id);
  }
  if (input.start_timestamp !== undefined) {
    query = query.where('created_at', '>=', input.start_timestamp.toISOString());
  }
  if (input.end_timestamp !== undefined) {
    query = query.where('created_at', '<=', input.end_timestamp.toISOString());
  }

  if (cursor) {
    const cursorUpdatedAt = cursor.updated_at;
    const sessionId = cursor.session_id;
    if (order === 'asc') {
      query = query.where(eb =>
        eb.or([
          eb('updated_at', '>', cursorUpdatedAt),
          eb.and([eb('updated_at', '=', cursorUpdatedAt), eb('session_id', '>', sessionId)]),
        ]),
      );
    } else {
      query = query.where(eb =>
        eb.or([
          eb('updated_at', '<', cursorUpdatedAt),
          eb.and([eb('updated_at', '=', cursorUpdatedAt), eb('session_id', '<', sessionId)]),
        ]),
      );
    }
  }

  if (order === 'asc') {
    query = query.orderBy('updated_at', 'asc').orderBy('session_id', 'asc');
  } else {
    query = query.orderBy('updated_at', 'desc').orderBy('session_id', 'desc');
  }

  const rows = await query.limit(limit + 1).execute();
  // SQLite stores updated_at as ISO text already — use it directly for the keyset cursor.
  const { data: pageRows, pagination } = paginateSessionListRows(rows, limit, row => row.updated_at);

  return { data: pageRows.map(mapRowToSessionRecord), pagination };
}
