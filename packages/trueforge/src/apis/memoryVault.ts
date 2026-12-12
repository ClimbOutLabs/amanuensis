/**
 * Memory vault API (mounted at /api/v1/memory/vault).
 *
 * Productizes the markdown memory backend: list, edit, and delete individual
 * memory facts across tenant-scoped vault namespaces, export/import vaults as
 * JSON, and store the per-persona sharing config. The daily logs stay
 * append-only; edits and deletes are recorded as markers, never rewrites.
 */
import { OpenAPIHono, type RouteHandler } from '@hono/zod-openapi';
import { execFileRunner } from '@truefoundry/trueforge-core/core';
import { MAIN_ASSISTANT_SHARING_KEY } from '@truefoundry/trueforge-core/core/memory/vaultSharing';
import type { Context } from 'hono';
import { randomUUID } from 'node:crypto';
import type { Logger } from 'winston';
import type { ResolveRequestContext } from '../auth/identity';
import configuration from '../config';
import type { IGlobalSettingsStore } from '../db/globalSettingsStore';
import type { IModelPrivacyStore } from '../db/modelPrivacyStore';
import type { IModelProviderStore } from '../db/modelProviderStore';
import type { IPersonaStore } from '../db/personaStore';
import {
  deleteMemoryVaultEntryRoute,
  deleteMemoryVaultSummaryStatusRoute,
  deleteShownMemoryRoute,
  exportMemoryVaultRoute,
  getMemoryVaultSharingRoute,
  getMemoryVaultSummaryStatusRoute,
  importMemoryVaultRoute,
  listMemoryVaultEntriesRoute,
  putMemoryVaultSharingRoute,
  updateMemoryVaultEntryRoute,
} from '../routes/memoryVaultRoutes';
import { localDay } from '../runtime/memory/localDay';
import { MarkdownMemoryClient } from '../runtime/memory/markdownMemoryClient';
import {
  classifyEntryKind,
  MEMORY_KIND_METADATA_KEY,
  personaForVaultNamespace,
  readVaultSharing,
  sanitizeNamespace,
  vaultFilesystemNamespace,
  withHiddenContext,
  withoutSourceLines,
  writeVaultSharing,
  type VaultSharing,
} from '../runtime/memory/markdownMemoryFiles';
import type { RetainItem, MemoryVaultEntry as VaultEntry } from '../runtime/memory/memoryClient';
import { IMPORTED_ORIGIN, MEMORY_ORIGIN_METADATA_KEY } from '../runtime/memory/memoryOrigin';
import { createVaultClient } from '../runtime/memory/vaultClient';
import {
  classifyModelFqn,
  trimDisclosureExample,
  vaultGrantDisclosureRevision,
  withDisclosureWriteLock,
} from '../runtime/privacyPolicy';
import { readDefaultChatModel } from '../runtime/tokenFactoryProvider';
import type { MemoryVaultEntry, MemoryVaultSummaryFailureCause } from '../schemas/memoryVault';

export interface MemoryVaultRouterDeps {
  resolveRequestContext: ResolveRequestContext;
  logger: Logger;
  personaStore: IPersonaStore;
  modelPrivacyStore: IModelPrivacyStore;
  resolveModelProviderStore: (c: Context) => IModelProviderStore;
  /** Resolves the caller's default chat model for @assistant grant stamps; absent, those grants stay withheld. */
  globalSettingsStore?: IGlobalSettingsStore | undefined;
}

/** Upper bound for one vault request's storage work. */
const VAULT_TIMEOUT_MS = 10_000;

const MAX_SHARING_PERSONAS = 100;
const MAX_SHARING_NAMESPACES = 100;

/** The wire shape of an entry: the internal id it was filed under stays on the server. */
function wireEntry({ id, text, timestamp, persona }: VaultEntry): MemoryVaultEntry {
  return { id, text, timestamp, persona, memory_kind: classifyEntryKind(text) };
}

/** An exported entry carries its internal id as the closing line, the same shape the daily logs hold. */
function exportedEntry({ id, text, timestamp, persona, context }: VaultEntry): MemoryVaultEntry {
  return { id, text: withHiddenContext({ text, context }), timestamp, persona, memory_kind: classifyEntryKind(text) };
}

/** Wire label for a vault namespace query value: blank reads as the shared vault. */
function vaultNamespaceLabel(namespace: string | undefined): string {
  const wire = (namespace ?? '').trim();
  return wire === '' ? 'default' : wire;
}

/**
 * Validates and normalizes a sharing payload. Returns the error message, or the
 * normalized shares when valid. Keys are persona ids (what the vault UI saves) or
 * persona names; turn-time recall honors both.
 */
function normalizeSharing(shares: Record<string, string[]>): { shares: Record<string, string[]> } | { error: string } {
  const entries = Object.entries(shares);
  if (entries.length > MAX_SHARING_PERSONAS) {
    return { error: `At most ${String(MAX_SHARING_PERSONAS)} personas can share vaults.` };
  }
  const normalized: Record<string, string[]> = {};
  for (const [persona, namespaces] of entries) {
    const name = persona.trim();
    if (name === '' || name.length > 64) {
      return { error: 'Persona ids or names must be 1 to 64 characters.' };
    }
    if (!Array.isArray(namespaces) || namespaces.length > MAX_SHARING_NAMESPACES) {
      return { error: `Persona "${name}" can read at most ${String(MAX_SHARING_NAMESPACES)} namespaces.` };
    }
    const seen = new Set<string>();
    for (const namespace of namespaces) {
      if (typeof namespace !== 'string') {
        return { error: `Persona "${name}" has an invalid namespace.` };
      }
      const trimmed = namespace.trim();
      if (trimmed === '' || trimmed.length > 128) {
        return { error: `Persona "${name}" has a namespace that must be 1 to 128 characters.` };
      }
      seen.add(trimmed);
    }
    normalized[name] = [...seen];
  }
  return { shares: normalized };
}

/** The log's reason code for a failed summary, as one of the few causes the Memories page words; an unknown code has none. */
function summaryFailureCause(reason: string): MemoryVaultSummaryFailureCause | null {
  switch (reason) {
    case 'model_timeout':
      return 'model_too_slow';
    case 'model_failed':
      return 'model_error';
    case 'model_unresolved':
      return 'model_not_found';
    case 'summary_cut_short':
    case 'summary_empty':
    case 'summary_too_long':
    case 'summary_unreadable':
      return 'answer_unusable';
    case 'summary_not_finished':
      return 'interrupted';
    default:
      return null;
  }
}

export function createMemoryVaultRouter(deps: MemoryVaultRouterDeps) {
  const listHandler: RouteHandler<typeof listMemoryVaultEntriesRoute> = async c => {
    const { namespace } = c.req.valid('query');
    const requestContext = deps.resolveRequestContext(c);
    const client = createVaultClient({ logger: deps.logger, tenantId: requestContext.tenant_id });
    const outcome = await client.listEntries({ namespace: namespace ?? '', timeoutMs: VAULT_TIMEOUT_MS });
    if (!outcome.ok) {
      return c.json({ error: { message: outcome.reason } }, 500);
    }
    return c.json({ data: outcome.entries.map(wireEntry) }, 200);
  };

  const updateHandler: RouteHandler<typeof updateMemoryVaultEntryRoute> = async c => {
    const { entry_id: entryId } = c.req.valid('param');
    const body = c.req.valid('json');
    const requestContext = deps.resolveRequestContext(c);
    const client = createVaultClient({ logger: deps.logger, tenantId: requestContext.tenant_id });
    const outcome = await client.updateEntry({ entryId, text: body.text, timeoutMs: VAULT_TIMEOUT_MS });
    if (!outcome.ok) {
      if (outcome.code === 'not_found') {
        return c.json({ error: { message: outcome.reason } }, 404);
      }
      return c.json({ error: { message: outcome.reason } }, 500);
    }
    return c.json({ data: outcome.entry }, 200);
  };

  const deleteHandler: RouteHandler<typeof deleteMemoryVaultEntryRoute> = async c => {
    const { entry_id: entryId } = c.req.valid('param');
    const requestContext = deps.resolveRequestContext(c);
    const client = createVaultClient({ logger: deps.logger, tenantId: requestContext.tenant_id });
    const outcome = await client.deleteEntry({ entryId, timeoutMs: VAULT_TIMEOUT_MS });
    if (!outcome.ok) {
      if (outcome.code === 'not_found') {
        return c.json({ error: { message: outcome.reason } }, 404);
      }
      return c.json({ error: { message: outcome.reason } }, 500);
    }
    return c.json({}, 200);
  };

  const deleteShownHandler: RouteHandler<typeof deleteShownMemoryRoute> = async c => {
    const body = c.req.valid('json');
    const requestContext = deps.resolveRequestContext(c);
    const client = createVaultClient({ logger: deps.logger, tenantId: requestContext.tenant_id });
    const outcome = await client.deleteEntriesShownAs({
      shownText: body.shown_text,
      timeoutMs: VAULT_TIMEOUT_MS,
      pageChange: { runner: execFileRunner, today: localDay({ instant: new Date() }).date, logger: deps.logger },
    });
    if (!outcome.ok) {
      return c.json({ error: { message: outcome.reason } }, 500);
    }
    if (outcome.deleted === 0) {
      return c.json(
        {
          error: {
            message:
              'Aman could not find one memory with exactly these words, so nothing was deleted. Open Settings, then Memory, and delete it there.',
          },
        },
        404,
      );
    }
    return c.json({ data: { deleted: outcome.deleted } }, 200);
  };

  const exportHandler: RouteHandler<typeof exportMemoryVaultRoute> = async c => {
    const { namespace } = c.req.valid('query');
    const requestContext = deps.resolveRequestContext(c);
    const client = createVaultClient({ logger: deps.logger, tenantId: requestContext.tenant_id });
    const outcome = await client.listEntries({ namespace: namespace ?? '', timeoutMs: VAULT_TIMEOUT_MS });
    if (!outcome.ok) {
      return c.json({ error: { message: outcome.reason } }, 500);
    }
    return c.json(
      {
        data: {
          namespace: vaultNamespaceLabel(namespace),
          exported_at: new Date().toISOString(),
          entries: outcome.entries.map(exportedEntry),
        },
      },
      200,
    );
  };

  const importHandler: RouteHandler<typeof importMemoryVaultRoute> = async c => {
    const body = c.req.valid('json');
    const requestContext = deps.resolveRequestContext(c);
    const tenantNamespace = sanitizeNamespace(requestContext.tenant_id);
    const filesystemNamespace = vaultFilesystemNamespace(tenantNamespace, body.namespace);
    // Bound to the target vault namespace so the import lands in its daily logs.
    const importClient = new MarkdownMemoryClient({
      baseDir: configuration.MEMORY_MARKDOWN_DIR,
      namespace: filesystemNamespace,
    });
    const now = new Date().toISOString();
    const items = body.entries.map((entry): RetainItem => {
      let timestamp = now;
      if (entry.timestamp !== undefined) {
        const parsed = new Date(entry.timestamp);
        if (!Number.isNaN(parsed.getTime())) {
          timestamp = parsed.toISOString();
        }
      }
      // An imported note is never taken as the person's own words, whatever the file says about itself.
      // Kind survives the round trip when the export carries it; unproven text fails closed to raw (OD-5).
      const kind =
        entry.memory_kind === 'raw' || entry.memory_kind === 'summary'
          ? entry.memory_kind
          : classifyEntryKind(entry.text) === 'summary'
            ? 'summary'
            : 'raw';
      return {
        content: withoutSourceLines(entry.text),
        timestamp,
        document_id: randomUUID(),
        metadata: { [MEMORY_ORIGIN_METADATA_KEY]: IMPORTED_ORIGIN, [MEMORY_KIND_METADATA_KEY]: kind },
      };
    });
    const outcome = await importClient.retain({
      items,
      operationId: randomUUID(),
      timeoutMs: VAULT_TIMEOUT_MS,
    });
    if (!outcome.ok) {
      return c.json({ error: { message: outcome.reason ?? 'The vault import failed.' } }, 500);
    }
    return c.json({ data: { namespace: vaultNamespaceLabel(body.namespace), imported: items.length } }, 201);
  };

  const getSharingHandler: RouteHandler<typeof getMemoryVaultSharingRoute> = async c => {
    const requestContext = deps.resolveRequestContext(c);
    const sharing = await readVaultSharing({
      baseDir: configuration.MEMORY_MARKDOWN_DIR,
      tenantNamespace: sanitizeNamespace(requestContext.tenant_id),
    });
    return c.json(
      {
        data: {
          shares: sharing.shares,
          revision: sharing.revision ?? 0,
          grant_fingerprints: sharing.grant_fingerprints ?? {},
        },
      },
      200,
    );
  };

  const putSharingHandler: RouteHandler<typeof putMemoryVaultSharingRoute> = async c => {
    const body = c.req.valid('json');
    const requestContext = deps.resolveRequestContext(c);
    const normalized = normalizeSharing(body.shares);
    if ('error' in normalized) {
      return c.json({ error: { message: normalized.error } }, 400);
    }
    const tenantNamespace = sanitizeNamespace(requestContext.tenant_id);
    return await withDisclosureWriteLock(async () => {
      const current = await readVaultSharing({ baseDir: configuration.MEMORY_MARKDOWN_DIR, tenantNamespace });
      if (body.expected_revision !== (current.revision ?? 0)) {
        return c.json(
          {
            error: {
              message:
                'These sharing settings changed since they were shown. Refresh the sharing settings, review the choices again, then save.',
              type: 'conflict',
            },
          },
          409,
        );
      }
      const personas = await deps.personaStore.listPersonas({
        tenant_id: requestContext.tenant_id,
        created_by: requestContext.subject.id,
      });
      const byKey = new Map<string, (typeof personas)[number]>();
      for (const persona of personas) {
        byKey.set(persona.id, persona);
        byKey.set(persona.display_name, persona);
      }
      const ownPersonaNames = new Set(personas.map(persona => persona.display_name));
      // Same-owner rule (DEC-25): a caller may grant only namespaces they own — their own
      // personas' vaults and topic collections. General Memory (`default`) is never a
      // sharing target; it is reachable only through the persona's CTX decision.
      const namespaceOwnedByCaller = (namespace: string): boolean => {
        if (namespace === '' || namespace === 'default') {
          return false;
        }
        const ownerName = personaForVaultNamespace(namespace);
        return ownerName === null || ownPersonaNames.has(ownerName);
      };
      const modelProviderStore = deps.resolveModelProviderStore(c);
      const canonicalShares: Record<string, string[]> = {};
      const preservedHistorical: Record<string, string[]> = {};
      for (const [key, namespaces] of Object.entries(normalized.shares)) {
        if (key === MAIN_ASSISTANT_SHARING_KEY) {
          const foreign = namespaces.find(namespace => !namespaceOwnedByCaller(namespace));
          if (foreign !== undefined) {
            return c.json(
              {
                error: {
                  message: `The main assistant cannot be granted "${foreign}" here. Share only your own personas' notes or topics, then save again.`,
                },
              },
              400,
            );
          }
          canonicalShares[key] = namespaces;
          continue;
        }
        const persona = byKey.get(key);
        if (persona === undefined) {
          // Unknown to the caller: preserve an unchanged historical entry verbatim (it
          // stays inactive at recall), but never let this caller change it.
          const currentEntry = current.shares[key] ?? [];
          const unchanged =
            currentEntry.length === namespaces.length &&
            namespaces.every(namespace => currentEntry.includes(namespace));
          if (!unchanged) {
            return c.json(
              {
                error: {
                  message: `Sharing for "${key}" cannot be changed here. Only your own personas can be changed here. Open sharing settings for your own personas, then save again.`,
                },
              },
              400,
            );
          }
          preservedHistorical[key] = namespaces;
          continue;
        }
        const foreign = namespaces.find(namespace => !namespaceOwnedByCaller(namespace));
        if (foreign !== undefined) {
          return c.json(
            {
              error: {
                message: `Sharing "${foreign}" is not yours to share. Share only your own personas' notes or topics, then save again.`,
              },
            },
            400,
          );
        }
        canonicalShares[persona.id] = [...new Set([...(canonicalShares[persona.id] ?? []), ...namespaces])];
      }
      const currentNamespacesFor = (canonicalKey: string, persona: (typeof personas)[number] | undefined): string[] => {
        if (canonicalKey === MAIN_ASSISTANT_SHARING_KEY) {
          return current.shares[MAIN_ASSISTANT_SHARING_KEY] ?? [];
        }
        if (persona === undefined) {
          return [];
        }
        return [...new Set([...(current.shares[persona.id] ?? []), ...(current.shares[persona.display_name] ?? [])])];
      };
      const added: {
        key: string;
        namespace: string;
        personaId: string;
        personaName: string;
        classFingerprint: string | null;
        external: boolean;
      }[] = [];
      for (const [key, namespaces] of Object.entries(canonicalShares)) {
        const persona = key === MAIN_ASSISTANT_SHARING_KEY ? undefined : byKey.get(key);
        const currentNamespaces = currentNamespacesFor(key, persona);
        for (const namespace of namespaces) {
          if (currentNamespaces.includes(namespace)) {
            continue;
          }
          const fqn =
            persona !== undefined
              ? persona.model_name
              : deps.globalSettingsStore === undefined
                ? undefined
                : await readDefaultChatModel({ globalSettingsStore: deps.globalSettingsStore, logger: deps.logger });
          const classified =
            fqn === undefined
              ? undefined
              : await classifyModelFqn({
                  tenant_id: requestContext.tenant_id,
                  fqn,
                  modelProviderStore,
                  modelPrivacyStore: deps.modelPrivacyStore,
                });
          added.push({
            key,
            namespace,
            personaId: persona?.id ?? MAIN_ASSISTANT_SHARING_KEY,
            personaName: persona?.display_name ?? 'Main assistant',
            classFingerprint: classified?.class_fingerprint ?? null,
            external: classified?.classification !== 'private',
          });
        }
      }
      if (added.some(entry => entry.external)) {
        const client = createVaultClient({ logger: deps.logger, tenantId: requestContext.tenant_id });
        const withExamples = await Promise.all(
          added.map(async entry => {
            const outcome = await client.listEntries({ namespace: entry.namespace, timeoutMs: VAULT_TIMEOUT_MS });
            return {
              persona_id: entry.personaId,
              namespace: entry.namespace,
              class_fingerprint: entry.classFingerprint,
              examples: outcome.ok ? outcome.entries.slice(0, 3).map(item => trimDisclosureExample(item.text)) : [],
            };
          }),
        );
        if (body.confirmed !== true || body.disclosure_revision !== vaultGrantDisclosureRevision(withExamples)) {
          const names = [...new Set(added.filter(entry => entry.external).map(entry => entry.personaName))];
          return c.json(
            {
              error: {
                message: `New sharing for ${names.join(', ')} first needs the disclosure review. Open the sharing settings, review the examples, confirm, then save again.`,
                type: 'conflict',
              },
            },
            409,
          );
        }
      }
      // Stamps are re-keyed to the canonical (persona id / @assistant) identity, migrating
      // legacy name-keyed stamps; preserved historical entries keep their stamps verbatim.
      const stamps: Record<string, Record<string, string>> = {};
      for (const persona of personas) {
        const migrated = {
          ...(current.grant_fingerprints?.[persona.display_name] ?? {}),
          ...(current.grant_fingerprints?.[persona.id] ?? {}),
        };
        if (Object.keys(migrated).length > 0) {
          stamps[persona.id] = migrated;
        }
      }
      if (current.grant_fingerprints?.[MAIN_ASSISTANT_SHARING_KEY] !== undefined) {
        stamps[MAIN_ASSISTANT_SHARING_KEY] = { ...current.grant_fingerprints[MAIN_ASSISTANT_SHARING_KEY] };
      }
      for (const [key, stampsForKey] of Object.entries(current.grant_fingerprints ?? {})) {
        if (!(key in stamps) && key in preservedHistorical) {
          stamps[key] = { ...stampsForKey };
        }
      }
      for (const entry of added) {
        stamps[entry.key] = {
          ...(stamps[entry.key] ?? {}),
          [entry.namespace]: entry.classFingerprint ?? '',
        };
      }
      const submittedShares: Record<string, string[]> = { ...preservedHistorical, ...canonicalShares };
      const cleanedStamps: Record<string, Record<string, string>> = {};
      for (const [key, stampsForKey] of Object.entries(stamps)) {
        const kept = submittedShares[key] ?? [];
        const keptStamps = Object.fromEntries(
          Object.entries(stampsForKey).filter(([namespace]) => kept.includes(namespace)),
        );
        if (Object.keys(keptStamps).length > 0) {
          cleanedStamps[key] = keptStamps;
        }
      }
      const sharing: VaultSharing = {
        version: 2,
        revision: (current.revision ?? 0) + 1,
        shares: submittedShares,
        grant_fingerprints: cleanedStamps,
      };
      await writeVaultSharing({
        baseDir: configuration.MEMORY_MARKDOWN_DIR,
        tenantNamespace,
        sharing,
      });
      return c.json(
        { data: { shares: sharing.shares, revision: sharing.revision, grant_fingerprints: cleanedStamps } },
        200,
      );
    });
  };

  const summaryStatusHandler: RouteHandler<typeof getMemoryVaultSummaryStatusRoute> = async c => {
    const { namespace } = c.req.valid('query');
    const requestContext = deps.resolveRequestContext(c);
    const client = createVaultClient({ logger: deps.logger, tenantId: requestContext.tenant_id });
    const mark = await client.summaryPending({ namespace: namespace ?? '' });
    const parsedAt = mark === undefined ? Number.NaN : Date.parse(mark.failed_at);
    return c.json(
      {
        data: {
          summary_pending: mark !== undefined,
          failed_at: Number.isNaN(parsedAt) ? null : new Date(parsedAt).toISOString(),
          cause: mark === undefined ? null : summaryFailureCause(mark.reason),
          session_id: mark?.session_id ?? null,
        },
      },
      200,
    );
  };

  const dismissSummaryStatusHandler: RouteHandler<typeof deleteMemoryVaultSummaryStatusRoute> = async c => {
    const { namespace } = c.req.valid('query');
    const requestContext = deps.resolveRequestContext(c);
    const client = createVaultClient({ logger: deps.logger, tenantId: requestContext.tenant_id });
    await client.dismissSummaryPending({ namespace: namespace ?? '' });
    return c.json({}, 200);
  };

  const router = new OpenAPIHono();
  // Static paths first: `/{entry_id}` would also match `/export`, `/import`, `/sharing`.
  router.openapi(listMemoryVaultEntriesRoute, listHandler);
  router.openapi(exportMemoryVaultRoute, exportHandler);
  router.openapi(importMemoryVaultRoute, importHandler);
  router.openapi(getMemoryVaultSharingRoute, getSharingHandler);
  router.openapi(putMemoryVaultSharingRoute, putSharingHandler);
  router.openapi(getMemoryVaultSummaryStatusRoute, summaryStatusHandler);
  router.openapi(deleteMemoryVaultSummaryStatusRoute, dismissSummaryStatusHandler);
  router.openapi(deleteShownMemoryRoute, deleteShownHandler);
  router.openapi(updateMemoryVaultEntryRoute, updateHandler);
  router.openapi(deleteMemoryVaultEntryRoute, deleteHandler);
  return router;
}
