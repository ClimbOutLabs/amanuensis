'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';

import { Button } from '@/atoms/primitives/Button.js';
import { CatalogLogo } from '@/atoms/primitives/CatalogLogo.js';
import { CenteredModal } from '@/atoms/primitives/CenteredModal.js';
import SearchInput from '@/atoms/primitives/SearchInput.js';
import ConfigureModelProviderForm, {
  type ModelProviderKeyDraft,
} from '@/containers/SettingsBuilder/ConfigureModelProviderForm.js';
import CustomModelProviderForm, {
  type CustomProviderDraft,
} from '@/containers/SettingsBuilder/CustomModelProviderForm.js';
import { useToasterOptional } from '@/containers/ToasterContainer.js';
import { Icon } from '@/icons/Icon.js';
import {
  isEnvManagedProvider,
  modelProviderCheckOf,
  privacySafeguardOf,
  type UiModelPrivacyDesignation,
  type UiModelPrivacyUpdate,
  type UiPrivacySafeguard,
  type UiStreamTimeout,
} from '@/plugins/trueforge-agent-server-adapter/catalogs/modelProviderCatalog.js';
import { useCatalogServer } from '@/server/ServerContext.js';
import type { ModelEntry, ModelProviderBase, ModelProviderCatalogEntry } from '@/server/types.js';
import { getErrorMessage } from '@/utils/getErrorMessage.js';
import { TokenFactoryUsagePanel } from './TokenFactoryUsagePanel.js';

function catalogBaseUrl(provider: ModelProviderCatalogEntry): string {
  if ('baseUrl' in provider && typeof provider.baseUrl === 'string') {
    return provider.baseUrl;
  }
  return '';
}

/** The port type is owned outside this package; the privacy calls are detected by shape. */
function parseDesignation(value: unknown): UiModelPrivacyDesignation {
  if (typeof value !== 'object' || value === null) {
    throw new Error('The server returned an unexpected privacy response.');
  }
  const record: Record<string, unknown> = { ...value };
  if (
    typeof record.providerName !== 'string' ||
    typeof record.modelId !== 'string' ||
    typeof record.privacyDesignatedPrivate !== 'boolean' ||
    typeof record.destinationFingerprint !== 'string'
  ) {
    throw new Error('The server returned an unexpected privacy response.');
  }
  return {
    providerName: record.providerName,
    modelId: record.modelId,
    privacyDesignatedPrivate: record.privacyDesignatedPrivate,
    destinationFingerprint: record.destinationFingerprint,
  };
}

function modelPrivacyUpdaterOf(
  catalog: object,
): ((req: UiModelPrivacyUpdate) => Promise<UiModelPrivacyDesignation>) | undefined {
  if (!('updateModelPrivacy' in catalog)) {
    return undefined;
  }
  const candidate: unknown = Reflect.get(catalog, 'updateModelPrivacy');
  if (typeof candidate !== 'function') {
    return undefined;
  }
  return async req => parseDesignation(await Reflect.apply(candidate, catalog, [req]));
}

function deleteWithConfirmationOf(
  catalog: object,
): ((req: { id: string; safeguardRevision: string }) => Promise<void>) | undefined {
  if (!('deleteModelProviderWithConfirmation' in catalog)) {
    return undefined;
  }
  const candidate: unknown = Reflect.get(catalog, 'deleteModelProviderWithConfirmation');
  if (typeof candidate !== 'function') {
    return undefined;
  }
  return async req => {
    await Reflect.apply(candidate, catalog, [req]);
  };
}

/** True when a configured-model row carries the designation flag (hosts that list it). */
function modelIsDesignatedPrivate(model: object): boolean {
  return 'privacyDesignatedPrivate' in model && model.privacyDesignatedPrivate === true;
}

/** One persona's access in the safeguard dialog, in plain words. */
function safeguardAccessLines(persona: UiPrivacySafeguard['affectedPersonas'][number]): string[] {
  const access = (status: string, source: string): string =>
    status === 'granted'
      ? `can use ${source}`
      : status === 'denied'
        ? `cannot use ${source}`
        : `has not decided on ${source}`;
  return [
    access(persona.generalMemory, 'General Memory'),
    access(persona.learnedProfile, 'the Learned Profile'),
    ...(persona.sharedVaults.length > 0 ? [`can read shared notes from ${persona.sharedVaults.join(', ')}`] : []),
  ];
}

const ModelSettings = () => {
  const { modelCatalog } = useCatalogServer();
  const toaster = useToasterOptional();

  const [query, setQuery] = useState('');
  const [configured, setConfigured] = useState<ModelProviderBase[]>([]);
  const [catalog, setCatalog] = useState<ModelProviderCatalogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [editingProviderId, setEditingProviderId] = useState<string | null>(null);
  const [editingCatalogType, setEditingCatalogType] = useState<string | null>(null);
  const [keyError, setKeyError] = useState<string | null>(null);
  const [customProviderOpen, setCustomProviderOpen] = useState(false);
  const [customProviderToEdit, setCustomProviderToEdit] = useState<ModelProviderBase | null>(null);
  // A provider must keep at least one model, so removing the last one means removing the
  // provider. That is a bigger step than a single trash click, so it goes through a dialog.
  const [lastModelPendingDelete, setLastModelPendingDelete] = useState<{
    provider: ModelProviderBase;
    model: ModelEntry;
  } | null>(null);
  // PRIV-04: a change that would reclassify a model personas rely on waits here for confirmation.
  const [safeguardOpen, setSafeguardOpen] = useState<{
    safeguard: UiPrivacySafeguard;
    title: string;
    confirmLabel: string;
    retry: () => Promise<void>;
  } | null>(null);

  const updateModelPrivacy = modelPrivacyUpdaterOf(modelCatalog);

  const modelProviderIconMap = useMemo(() => {
    return (catalog ?? []).reduce(
      (acc, entry) => {
        acc[entry.name] = entry.logo ?? '';
        return acc;
      },
      {} as Record<string, string>,
    );
  }, [catalog]);

  const normalizedQuery = query.trim().toLowerCase();

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [listed, available] = await Promise.all([
        modelCatalog.listModelProviders(),
        modelCatalog.getModelProviderCatalog(),
      ]);
      setConfigured(listed);
      setCatalog(available);
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to load model providers'));
    } finally {
      setLoading(false);
    }
  }, [modelCatalog]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const configuredTypes = useMemo(() => new Set(configured.map(provider => provider.type)), [configured]);

  const matchingConfigured = useMemo(
    () =>
      configured.filter(
        provider =>
          provider.name?.toLowerCase().includes(normalizedQuery) ||
          provider.models.some(
            model =>
              model.name.toLowerCase().includes(normalizedQuery) || model.id.toLowerCase().includes(normalizedQuery),
          ),
      ),
    [configured, normalizedQuery],
  );

  const matchingAvailable = useMemo(
    () =>
      catalog.filter(
        provider =>
          provider.type !== 'custom' &&
          !configuredTypes.has(provider.type) &&
          (provider.name.toLowerCase().includes(normalizedQuery) ||
            provider.models.some(
              model =>
                model.name.toLowerCase().includes(normalizedQuery) || model.id.toLowerCase().includes(normalizedQuery),
            )),
      ),
    [catalog, configuredTypes, normalizedQuery],
  );

  const supportedReasoningEfforts = useMemo(() => {
    return catalog.find(provider => provider.type === 'custom')?.supportedReasoningEfforts;
  }, [catalog]);

  const catalogModelsByType = useMemo(() => {
    const map = new Map<string, ModelEntry[]>();
    for (const entry of catalog) {
      map.set(entry.type, entry.models);
    }
    return map;
  }, [catalog]);

  const closeKeyEditor = () => {
    setEditingProviderId(null);
    setEditingCatalogType(null);
    setKeyError(null);
  };

  const runMutation = async (fn: () => Promise<void>, onError?: (error: unknown) => void) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await refresh();
      closeKeyEditor();
    } catch (err) {
      if (onError) {
        onError(err);
      } else if (toaster == null) {
        setError(getErrorMessage(err, 'Request failed'));
      } else {
        toaster.showError(err);
      }
      throw err;
    } finally {
      setBusy(false);
    }
  };

  // The key/endpoint modal owns the draft and awaits these handlers: on failure runMutation
  // re-throws so the modal stays open and shows `keyError`; on success it closes the editor.
  const handleCreateFromCatalog = async (entry: ModelProviderCatalogEntry, draft: ModelProviderKeyDraft) => {
    setKeyError(null);
    await runMutation(
      async () => {
        await modelCatalog.createModelProvider({
          type: entry.type,
          name: entry.name,
          ...(draft.baseUrl ? { baseUrl: draft.baseUrl } : {}),
          apiKey: draft.apiKey,
          models: entry.models,
        });
      },
      err => setKeyError(getErrorMessage(err, 'Request failed')),
    );
  };

  const handleReplaceKey = async (
    provider: ModelProviderBase,
    draft: ModelProviderKeyDraft,
    confirmation?: { safeguardRevision: string },
  ) => {
    setKeyError(null);
    const req = {
      id: provider.id,
      type: provider.type,
      name: provider.name,
      ...(draft.baseUrl ? { baseUrl: draft.baseUrl } : {}),
      // Empty key means "keep the existing one" for hosts that support it.
      apiKey: draft.apiKey,
      models: provider.models,
    };
    try {
      await runMutation(
        async () => {
          const widened =
            confirmation === undefined
              ? req
              : { ...req, confirmDesignationLoss: true, safeguardRevision: confirmation.safeguardRevision };
          await modelCatalog.updateModelProvider(widened);
        },
        err => {
          if (privacySafeguardOf(err) === undefined) {
            setKeyError(getErrorMessage(err, 'Request failed'));
          }
        },
      );
    } catch (err) {
      const safeguard = privacySafeguardOf(err);
      if (safeguard !== undefined && confirmation === undefined) {
        setSafeguardOpen({
          safeguard,
          title: 'This save changes a private model',
          confirmLabel: 'Save anyway',
          retry: () => handleReplaceKey(provider, draft, { safeguardRevision: safeguard.revision }),
        });
        return;
      }
      throw err;
    }
    toaster?.showSuccess({ title: `${provider.name} updated` });
  };

  const handleRemoveProvider = (provider: ModelProviderBase) => {
    const deleteModelProvider = modelCatalog.deleteModelProvider;
    if (!deleteModelProvider) return;

    void runMutation(
      async () => {
        await deleteModelProvider({ id: provider.id });
      },
      err => {
        if (privacySafeguardOf(err) === undefined) {
          setError(getErrorMessage(err, 'Request failed'));
        }
      },
    ).catch((err: unknown) => {
      const safeguard = privacySafeguardOf(err);
      const deleteWithConfirmation = deleteWithConfirmationOf(modelCatalog);
      if (safeguard !== undefined && deleteWithConfirmation !== undefined) {
        setSafeguardOpen({
          safeguard,
          title: `Remove ${provider.name}?`,
          confirmLabel: 'Remove provider anyway',
          retry: async () => {
            setBusy(true);
            try {
              await deleteWithConfirmation({ id: provider.id, safeguardRevision: safeguard.revision });
              await refresh();
            } finally {
              setBusy(false);
            }
          },
        });
      }
    });
  };

  const handleUpdateModels = (provider: ModelProviderBase, models: ModelEntry[]) => {
    void runMutation(async () => {
      // apiKey required on update; empty means "keep existing" for hosts that support it.
      await modelCatalog.updateModelProvider({
        id: provider.id,
        type: provider.type,
        name: provider.name,
        ...(provider.baseUrl ? { baseUrl: provider.baseUrl } : {}),
        apiKey: '',
        models,
      });
    }).catch(() => {});
  };

  const handleAddCustomProvider = async (draft: CustomProviderDraft) => {
    setFormError(null);
    await runMutation(
      async () => {
        await modelCatalog.createModelProvider({
          type: 'custom',
          name: draft.name,
          baseUrl: draft.baseUrl,
          apiKey: draft.apiKey,
          models: draft.models,
          ...(draft.streamTimeout === undefined ? {} : { streamTimeout: draft.streamTimeout }),
        });
      },
      err => setFormError(getErrorMessage(err, 'Request failed')),
    );
    setTimeout(() => {
      toaster?.showSuccess({ title: `${draft.name} added` });
    }, 0);
  };

  const handlePrivacyToggle = async (provider: ModelProviderBase, model: ModelEntry, designatedPrivate: boolean) => {
    const update = modelPrivacyUpdaterOf(modelCatalog);
    if (update === undefined) return;
    const base: UiModelPrivacyUpdate = { providerName: provider.id, modelId: model.id, designatedPrivate };
    setBusy(true);
    setError(null);
    try {
      await update(base);
      await refresh();
    } catch (err) {
      const safeguard = privacySafeguardOf(err);
      if (safeguard !== undefined) {
        setSafeguardOpen({
          safeguard,
          title: `Stop marking ${model.name} private?`,
          confirmLabel: 'Stop marking it private',
          retry: async () => {
            setBusy(true);
            try {
              await update({ ...base, confirmed: true, safeguardRevision: safeguard.revision });
              await refresh();
            } finally {
              setBusy(false);
            }
          },
        });
      } else {
        setError(getErrorMessage(err, 'Request failed'));
      }
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateCustomProvider = async (
    draft: CustomProviderDraft,
    confirmation?: { safeguardRevision: string },
  ) => {
    if (!customProviderToEdit) return;

    const provider = customProviderToEdit;
    setFormError(null);
    const req = {
      id: provider.id,
      type: provider.type,
      name: provider.name,
      baseUrl: draft.baseUrl,
      apiKey: draft.apiKey,
      models: draft.models,
      ...(draft.streamTimeout === undefined ? {} : { streamTimeout: draft.streamTimeout }),
    };
    try {
      await runMutation(
        async () => {
          const widened =
            confirmation === undefined
              ? req
              : { ...req, confirmDesignationLoss: true, safeguardRevision: confirmation.safeguardRevision };
          await modelCatalog.updateModelProvider(widened);
        },
        err => {
          if (privacySafeguardOf(err) === undefined) {
            setFormError(getErrorMessage(err, 'Request failed'));
          }
        },
      );
    } catch (err) {
      const safeguard = privacySafeguardOf(err);
      if (safeguard !== undefined && confirmation === undefined) {
        setSafeguardOpen({
          safeguard,
          title: 'This save changes a private model',
          confirmLabel: 'Save anyway',
          retry: () => handleUpdateCustomProvider(draft, { safeguardRevision: safeguard.revision }),
        });
        return;
      }
      throw err;
    }
    setTimeout(() => {
      toaster?.showSuccess({
        title: 'Model provider updated',
        description: `${provider.name} was updated successfully.`,
      });
    }, 0);
  };

  const customProviderInitialValues = customProviderToEdit
    ? {
        name: customProviderToEdit.name,
        baseUrl: customProviderToEdit.baseUrl ?? '',
        models: customProviderToEdit.models,
        // Not yet on the port's provider type — see UiStreamTimeout in modelProviderCatalog.ts.
        streamTimeout: (customProviderToEdit as ModelProviderBase & { streamTimeout?: UiStreamTimeout }).streamTimeout,
      }
    : undefined;

  // The key/endpoint editor is a single centered modal driven by which entry is being edited.
  const editingProvider =
    editingProviderId != null ? (configured.find(item => item.id === editingProviderId) ?? null) : null;
  const editingCatalogEntry =
    editingCatalogType != null ? (catalog.find(item => item.type === editingCatalogType) ?? null) : null;
  const keyModalOpen = editingProvider != null || editingCatalogEntry != null;

  return (
    <>
      <h3 className="text-xl font-semibold tracking-tight text-text-primary">Models</h3>
      <p className="mt-1 text-sm text-text-secondary">
        Connect providers and choose which models are available. Assign models to roles under Roles and Personas.
      </p>

      <TokenFactoryUsagePanel providerConfigured={configuredTypes.has('tokenfactory')} />

      {error ? (
        <p className="mt-3 rounded-md border border-failure-bg/30 bg-failure-bg/10 px-3 py-2 text-sm text-failure-bg">
          {error}
        </p>
      ) : null}

      <div className="mt-4 flex-1 overflow-y-hidden">
        <div className="flex h-full flex-col gap-3">
          <div className="flex gap-2">
            <div className="flex-1">
              <SearchInput query={query} setQuery={setQuery} placeholder="Search providers and models" />
            </div>
            <Button.Secondary
              type="button"
              onClick={() => {
                setFormError(null);
                setCustomProviderToEdit(null);
                setCustomProviderOpen(true);
              }}
            >
              <Icon name="plus" size="1rem" className="mr-1" />
              Add custom provider
            </Button.Secondary>
          </div>

          <div className="flex flex-1 flex-col gap-2 overflow-y-auto">
            {loading ? <p className="py-8 text-center text-sm text-text-secondary">Loading…</p> : null}

            {!loading && matchingConfigured.length > 0 ? (
              <section aria-labelledby="configured-providers-heading">
                <div
                  id="configured-providers-heading"
                  className="mb-2 text-[0.8125rem] font-semibold uppercase text-text-secondary"
                >
                  Configured
                </div>

                <div className="overflow-hidden rounded-xl border border-border bg-card-bg">
                  {matchingConfigured.map(provider => {
                    const catalogModels = catalogModelsByType.get(provider.type) ?? [];
                    const configuredIds = new Set(provider.models.map(model => model.id));
                    // The server rewrites an environment-managed provider on every start, so edits would not stick.
                    const envManaged = isEnvManagedProvider(provider);
                    // The outcome of the connection check run when this provider was last saved, when one ran.
                    const lastCheck = modelProviderCheckOf(provider);
                    const availableModels = envManaged
                      ? []
                      : catalogModels.filter(model => !configuredIds.has(model.id));
                    const logoSrc = modelProviderIconMap[provider.name];

                    return (
                      <article key={provider.id} className="border-b border-border p-3 last:border-b-0">
                        <header className="flex flex-col gap-3 sm:flex-row sm:items-center">
                          <div className="flex min-w-0 flex-1 items-center gap-3">
                            <div
                              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-secondary-bg text-text-primary"
                              aria-hidden
                            >
                              {logoSrc ? (
                                <CatalogLogo src={logoSrc} alt={provider.name} className="size-4.5" />
                              ) : (
                                <Icon name="cpu" className="size-4.5" />
                              )}
                            </div>
                            <h5 className="truncate text-base font-medium text-text-primary">{provider.name}</h5>
                          </div>

                          <div className="flex flex-wrap items-center gap-2.5 sm:justify-end">
                            <span className="flex items-center gap-1.5 rounded-full border border-border bg-secondary-bg/40 px-2 py-0.5 text-xs font-medium text-success-bg">
                              <span className="h-1.5 w-1.5 rounded-full bg-success-bg"></span>
                              Connected
                            </span>
                            {envManaged ? (
                              <span className="rounded-full border border-border bg-secondary-bg/40 px-2 py-0.5 text-xs font-medium text-text-secondary">
                                Managed by server environment
                              </span>
                            ) : (
                              <Button.Secondary
                                size="small"
                                className="text-[0.8125rem]"
                                type="button"
                                aria-label={`Edit ${provider.name}`}
                                title={`Edit ${provider.name}`}
                                disabled={busy}
                                onClick={() => {
                                  if (provider.type === 'custom') {
                                    closeKeyEditor();
                                    setFormError(null);
                                    setCustomProviderToEdit(provider);
                                    setCustomProviderOpen(true);
                                  } else {
                                    setKeyError(null);
                                    setEditingCatalogType(null);
                                    setEditingProviderId(provider.id);
                                  }
                                }}
                              >
                                <Icon name="pencil" className="size-3.5" />
                                Edit
                              </Button.Secondary>
                            )}
                            {modelCatalog.deleteModelProvider && !envManaged ? (
                              <Button.Secondary
                                size="small"
                                className="transition-colors hover:bg-failure-bg/10 hover:text-failure-bg"
                                type="button"
                                disabled={busy}
                                onClick={() => {
                                  handleRemoveProvider(provider);
                                }}
                              >
                                Remove
                              </Button.Secondary>
                            ) : null}
                          </div>
                        </header>

                        {lastCheck ? (
                          <p
                            className={`mt-2 text-sm ${lastCheck.kind === 'answered' ? 'text-text-secondary' : 'text-failure-bg'}`}
                          >
                            Last check: {lastCheck.message}
                          </p>
                        ) : null}

                        <div className="mt-3 overflow-hidden rounded-lg border border-border bg-secondary-bg/30">
                          {provider.models.map(model => (
                            <div
                              key={model.id}
                              className="flex min-h-10 items-center gap-3 border-b border-border px-3 py-2 text-sm text-text-primary last:border-b-0"
                            >
                              <span className="min-w-0 flex-1 truncate">{model.name}</span>
                              {updateModelPrivacy === undefined ? null : (
                                <label className="flex shrink-0 cursor-pointer items-center gap-1.5 text-xs text-text-secondary">
                                  <input
                                    type="checkbox"
                                    aria-label={`Mark ${model.name} private`}
                                    className="size-4 cursor-pointer accent-primary-button-bg"
                                    checked={modelIsDesignatedPrivate(model)}
                                    disabled={busy}
                                    onChange={event => {
                                      void handlePrivacyToggle(provider, model, event.target.checked);
                                    }}
                                  />
                                  Private
                                </label>
                              )}
                              {envManaged ? null : (
                                <button
                                  type="button"
                                  aria-label={`Remove ${model.name}`}
                                  disabled={busy}
                                  className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-text-secondary hover:bg-ghost-button-hover hover:text-ghost-button-text focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-focus-ring disabled:opacity-50"
                                  onClick={() => {
                                    if (provider.models.length === 1) {
                                      setLastModelPendingDelete({ provider, model });
                                      return;
                                    }
                                    handleUpdateModels(
                                      provider,
                                      provider.models.filter(item => item.id !== model.id),
                                    );
                                  }}
                                >
                                  <Icon name="trash" className="size-3.5" />
                                </button>
                              )}
                            </div>
                          ))}

                          {availableModels.length > 0 ? (
                            <section>
                              <div className="border-b border-border bg-secondary-bg/40 px-3 py-2 text-xs font-semibold uppercase tracking-wide text-text-secondary">
                                Available to add · {availableModels.length}
                              </div>
                              {availableModels.map(model => (
                                <div
                                  key={model.id}
                                  className="flex min-h-12 items-center gap-3 border-b border-border px-3 py-2 text-sm text-text-primary last:border-b-0"
                                >
                                  <span className="min-w-0 flex-1 truncate">{model.name}</span>
                                  <Button.Secondary
                                    size="small"
                                    type="button"
                                    disabled={busy}
                                    onClick={() => {
                                      handleUpdateModels(provider, [...provider.models, model]);
                                    }}
                                  >
                                    Add
                                  </Button.Secondary>
                                </div>
                              ))}
                            </section>
                          ) : null}
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            ) : null}

            {!loading && matchingAvailable.length > 0 ? (
              <section aria-labelledby="available-providers-heading" className="mt-2">
                <div
                  id="available-providers-heading"
                  className="mb-2 text-[0.8125rem] font-semibold uppercase text-text-secondary"
                >
                  Available
                </div>

                <div className="overflow-hidden rounded-xl border border-border bg-card-bg">
                  {matchingAvailable.map(provider => {
                    const logoSrc = modelProviderIconMap[provider.name];
                    return (
                      <article key={provider.type} className="border-b border-border p-3 last:border-b-0">
                        <header className="flex flex-col gap-3 sm:flex-row sm:items-center">
                          <div className="flex min-w-0 flex-1 items-center gap-3">
                            <span
                              className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-border bg-secondary-bg text-text-primary"
                              aria-hidden
                            >
                              {logoSrc ? (
                                <CatalogLogo src={logoSrc} alt={provider.name} className="size-4.5" />
                              ) : (
                                <Icon name="cpu" className="size-4.5" />
                              )}
                            </span>
                            <div className="min-w-0">
                              <h5 className="truncate text-base font-medium text-text-primary">{provider.name}</h5>
                              <p className="truncate text-sm text-text-secondary">
                                {provider.models.map(model => model.name).join(' · ')}
                              </p>
                            </div>
                          </div>
                          <Button.Secondary
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              setKeyError(null);
                              setEditingProviderId(null);
                              setEditingCatalogType(provider.type);
                            }}
                          >
                            <Icon name="wrench" className="size-4" />
                            Configure
                          </Button.Secondary>
                        </header>
                      </article>
                    );
                  })}
                </div>
              </section>
            ) : null}

            {!loading && matchingConfigured.length === 0 && matchingAvailable.length === 0 ? (
              <div className="flex flex-1 items-center justify-center rounded-xl border border-dashed border-border p-8 text-center text-sm text-text-secondary">
                {normalizedQuery ? `No providers match “${query.trim()}”.` : 'No model providers yet.'}
              </div>
            ) : null}
          </div>

          <ConfigureModelProviderForm
            open={keyModalOpen}
            onOpenChange={open => {
              if (!open) closeKeyEditor();
            }}
            onSave={draft => {
              if (editingProvider) return handleReplaceKey(editingProvider, draft);
              if (editingCatalogEntry) return handleCreateFromCatalog(editingCatalogEntry, draft);
            }}
            title={editingProvider ? 'Edit provider' : 'Add provider'}
            initialBaseUrl={
              editingProvider
                ? (editingProvider.baseUrl ?? '')
                : editingCatalogEntry
                  ? catalogBaseUrl(editingCatalogEntry)
                  : ''
            }
            requireApiKey={editingProvider == null}
            submitLabel={editingProvider ? 'Save' : 'Create'}
            busy={busy}
            error={keyError}
          />

          <CustomModelProviderForm
            key={customProviderToEdit?.id ?? 'add-custom-provider'}
            open={customProviderOpen}
            onOpenChange={open => {
              setCustomProviderOpen(open);
              if (!open) {
                setFormError(null);
                setCustomProviderToEdit(null);
              }
            }}
            isEditMode={customProviderToEdit !== null}
            initialValues={customProviderInitialValues}
            onSubmit={customProviderToEdit ? handleUpdateCustomProvider : handleAddCustomProvider}
            reasoningEffortOptions={supportedReasoningEfforts}
            busy={busy}
            error={formError}
          />

          <CenteredModal
            open={lastModelPendingDelete !== null}
            onOpenChange={open => {
              if (!open) setLastModelPendingDelete(null);
            }}
            title={`Remove ${lastModelPendingDelete?.model.name ?? 'model'}?`}
            contentSized
            className="md:max-w-md"
          >
            <div className="px-5 py-5">
              <p className="text-sm text-text-secondary">
                {modelCatalog.deleteModelProvider
                  ? `This is ${lastModelPendingDelete?.provider.name ?? 'this provider'}'s only model. Removing it removes the provider too.`
                  : `This is ${lastModelPendingDelete?.provider.name ?? 'this provider'}'s only model. Add another model first, or remove the provider.`}
              </p>
            </div>
            <footer className="flex justify-end gap-2 border-t border-border px-5 py-4">
              <Button variant="ghost" type="button" onClick={() => setLastModelPendingDelete(null)} disabled={busy}>
                Cancel
              </Button>
              {modelCatalog.deleteModelProvider ? (
                <Button
                  variant="destructive"
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    const pending = lastModelPendingDelete;
                    setLastModelPendingDelete(null);
                    if (pending) handleRemoveProvider(pending.provider);
                  }}
                >
                  Remove provider
                </Button>
              ) : null}
            </footer>
          </CenteredModal>

          <CenteredModal
            open={safeguardOpen !== null}
            onOpenChange={open => {
              if (!open) setSafeguardOpen(null);
            }}
            title={safeguardOpen?.title ?? ''}
            contentSized
            className="md:max-w-md"
          >
            <div className="px-5 py-5">
              <p className="text-sm text-text-secondary">{safeguardOpen?.safeguard.message ?? ''}</p>
              <p className="mt-2 text-sm text-text-secondary">
                These personas use this model as private. After this change, their private chats pause until a private
                model is picked for them.
              </p>
              {safeguardOpen === null
                ? null
                : safeguardOpen.safeguard.affectedPersonas.map(persona => (
                    <div key={persona.personaId} className="mt-4">
                      <h4 className="text-sm font-medium text-text-primary">{persona.displayName}</h4>
                      <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-text-secondary">
                        {safeguardAccessLines(persona).map(line => (
                          <li key={line}>{line}</li>
                        ))}
                      </ul>
                    </div>
                  ))}
              <p className="mt-4 text-sm text-text-secondary">Cancelling writes nothing.</p>
            </div>
            <footer className="flex justify-end gap-2 border-t border-border px-5 py-4">
              <Button variant="ghost" type="button" onClick={() => setSafeguardOpen(null)} disabled={busy}>
                Cancel
              </Button>
              <Button
                variant="destructive"
                type="button"
                disabled={busy}
                onClick={() => {
                  const pending = safeguardOpen;
                  setSafeguardOpen(null);
                  if (pending) {
                    void pending.retry().catch((err: unknown) => setError(getErrorMessage(err, 'Request failed')));
                  }
                }}
              >
                {safeguardOpen?.confirmLabel ?? 'Confirm'}
              </Button>
            </footer>
          </CenteredModal>
        </div>
      </div>
    </>
  );
};

export default ModelSettings;
