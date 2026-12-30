'use client';

import {
  HOME_ASSISTANT_SERVER_NAME,
  homeAssistantGrantLabel,
} from '@truefoundry/trueforge-core/core/homeassistant/toolContract';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { cn } from '../../atoms/lib/cn.js';
import { Button } from '../../atoms/primitives/Button.js';
import { Switch } from '../../atoms/primitives/Switch.js';
import { useMCPAuth } from '../../hooks/useMcpAuth.js';
import { Icon } from '../../icons/Icon.js';
import { hasConnectorReadGrantAccess, type ConnectorReadGrant } from '../../server/connectorReadGrant.js';
import { hasConnectorToolGrants } from '../../server/connectorToolGrants.js';
import { isSearchProvider } from '../../server/searchProviderTypes.js';
import { useCatalogServer } from '../../server/ServerContext.js';
import type { ConnectorBase, ToolBase } from '../../server/types.js';
import { getErrorMessage } from '../../utils/getErrorMessage.js';
import { AUTH_TYPE_LABELS } from './authTypeLabels.js';
import { searchProviderUpdateRequest } from './searchProvider.js';

type ConnectorDetailsProps = {
  connector: ConnectorBase;
  onBack: () => void;
  onConnectorRefreshed: (connector: ConnectorBase) => void;
  onEdit: () => void;
  onDisconnect: () => void;
  busy?: boolean;
};

/** One-line clamp with animated expand; toggle only when content actually overflows. */
function ExpandableDescription({ text }: { text: string }) {
  const contentRef = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [canExpand, setCanExpand] = useState(false);
  const [maxHeight, setMaxHeight] = useState(16);

  useLayoutEffect(() => {
    setExpanded(false);
    setMaxHeight(16);
  }, [text]);

  useLayoutEffect(() => {
    const el = contentRef.current;
    if (!el) return;

    if (!expanded) {
      setMaxHeight(16);
      setCanExpand(el.scrollWidth > el.clientWidth + 1);
      return;
    }

    // Keep collapsed height for one frame (wrap enabled), then grow so max-height can transition.
    setMaxHeight(16);
    const frame = requestAnimationFrame(() => {
      setMaxHeight(el.scrollHeight);
    });
    return () => cancelAnimationFrame(frame);
  }, [text, expanded]);

  if (!text) return null;

  return (
    <div className="relative min-w-0">
      <p
        ref={contentRef}
        style={{ maxHeight }}
        className={cn(
          'mt-0.5 overflow-hidden font-mono text-xs leading-4 text-text-secondary transition-[max-height] duration-300 ease-in-out',
          !expanded && 'whitespace-nowrap',
          !expanded && canExpand && 'pr-[5.75rem]',
        )}
      >
        {text}
        {expanded && canExpand ? (
          <>
            {' '}
            <button
              type="button"
              className="cursor-pointer font-mono text-xs font-medium text-text-primary/80 hover:text-text-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-focus-ring"
              aria-expanded
              onClick={() => setExpanded(false)}
            >
              Show less
            </button>
          </>
        ) : null}
      </p>
      {!expanded && canExpand ? (
        <button
          type="button"
          className="absolute top-0.5 right-0 cursor-pointer bg-card-bg pl-1.5 font-mono text-xs font-medium leading-4 text-text-primary/80 hover:text-text-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-focus-ring"
          aria-expanded={false}
          onClick={() => setExpanded(true)}
        >
          <span aria-hidden className="text-text-secondary">
            …
          </span>
          <span className="ml-1">Read more</span>
        </button>
      ) : null}
    </div>
  );
}

const ConnectorDetails = ({
  connector,
  onBack,
  onConnectorRefreshed,
  onEdit,
  onDisconnect,
  busy = false,
}: ConnectorDetailsProps) => {
  const { connectorCatalog } = useCatalogServer();
  const { handleAuthorize, isOAuthLoading } = useMCPAuth();
  const [tools, setTools] = useState<ToolBase[]>([]);
  const [toolsLoading, setToolsLoading] = useState(true);
  const [toolsError, setToolsError] = useState<string | null>(null);
  const [refreshingAfterAuth, setRefreshingAfterAuth] = useState(false);
  const [grantedTools, setGrantedTools] = useState<string[]>([]);
  const [grantsError, setGrantsError] = useState<string | null>(null);
  const [revokingTool, setRevokingTool] = useState<string | null>(null);
  const [readGrant, setReadGrant] = useState<ConnectorReadGrant | null>(null);
  const [readGrantError, setReadGrantError] = useState<string | null>(null);
  const [readGrantBusy, setReadGrantBusy] = useState(false);
  const [searchProviderBusy, setSearchProviderBusy] = useState(false);
  const [searchProviderError, setSearchProviderError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setTools([]);
    setToolsError(null);
    setToolsLoading(true);

    void connectorCatalog
      .getToolsByConnectorId({ id: connector.id })
      .then(result => {
        if (!cancelled) setTools(result);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setToolsError(getErrorMessage(err, 'Failed to load connector tools'));
        }
      })
      .finally(() => {
        if (!cancelled) setToolsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [connector.authenticated, connector.id, connectorCatalog]);

  useEffect(() => {
    setGrantedTools([]);
    setGrantsError(null);
    if (!hasConnectorToolGrants(connectorCatalog)) return;
    let cancelled = false;

    void connectorCatalog
      .listToolGrants({ id: connector.id })
      .then(names => {
        if (!cancelled) setGrantedTools(names);
      })
      .catch((err: unknown) => {
        if (!cancelled) setGrantsError(getErrorMessage(err, 'Failed to load always-allowed tools'));
      });

    return () => {
      cancelled = true;
    };
  }, [connector.id, connectorCatalog]);

  useEffect(() => {
    setReadGrant(null);
    setReadGrantError(null);
    if (!hasConnectorReadGrantAccess(connectorCatalog)) return;
    let cancelled = false;

    void connectorCatalog
      .getConnectorReadGrant({ id: connector.id })
      .then(grant => {
        if (!cancelled) setReadGrant(grant);
      })
      .catch((err: unknown) => {
        if (!cancelled) setReadGrantError(getErrorMessage(err, 'Failed to load the read grant'));
      });

    return () => {
      cancelled = true;
    };
  }, [connector.id, connectorCatalog]);

  const grantReads = async () => {
    if (!hasConnectorReadGrantAccess(connectorCatalog)) return;
    setReadGrantBusy(true);
    setReadGrantError(null);
    try {
      setReadGrant(await connectorCatalog.grantConnectorReads({ id: connector.id }));
    } catch (err: unknown) {
      setReadGrantError(getErrorMessage(err, 'Failed to allow reads without asking'));
    } finally {
      setReadGrantBusy(false);
    }
  };

  const revokeReadGrant = async () => {
    if (!hasConnectorReadGrantAccess(connectorCatalog)) return;
    setReadGrantBusy(true);
    setReadGrantError(null);
    try {
      await connectorCatalog.revokeConnectorReadGrant({ id: connector.id });
      setReadGrant({ tool_names: [], created_at: null });
    } catch (err: unknown) {
      setReadGrantError(getErrorMessage(err, 'Failed to revoke the read grant'));
    } finally {
      setReadGrantBusy(false);
    }
  };

  const revokeToolGrant = async (toolName: string) => {
    if (!hasConnectorToolGrants(connectorCatalog)) return;
    setRevokingTool(toolName);
    setGrantsError(null);
    try {
      await connectorCatalog.revokeToolGrant({ id: connector.id, toolName });
      setGrantedTools(current => current.filter(name => name !== toolName));
    } catch (err: unknown) {
      setGrantsError(getErrorMessage(err, 'Failed to revoke the always-allowed tool'));
    } finally {
      setRevokingTool(null);
    }
  };

  const setSearchProvider = async (next: boolean) => {
    setSearchProviderBusy(true);
    setSearchProviderError(null);
    try {
      onConnectorRefreshed(await connectorCatalog.updateConnector(searchProviderUpdateRequest(connector, next)));
    } catch (err: unknown) {
      setSearchProviderError(getErrorMessage(err, 'Failed to change the web search provider'));
    } finally {
      setSearchProviderBusy(false);
    }
  };

  const refreshAfterAuthentication = async () => {
    setRefreshingAfterAuth(true);
    setToolsError(null);

    try {
      const refreshedConnector = await connectorCatalog.getConnector({ id: connector.id });
      onConnectorRefreshed(refreshedConnector);
    } catch (err: unknown) {
      setToolsError(getErrorMessage(err, 'Failed to refresh connector details'));
    } finally {
      setRefreshingAfterAuth(false);
    }
  };

  const connecting = isOAuthLoading || refreshingAfterAuth;

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <button
        type="button"
        onClick={onBack}
        className="mb-3 inline-flex w-fit items-center gap-1 rounded-md py-1 pr-2 text-sm text-text-secondary hover:text-text-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-focus-ring"
      >
        <Icon name="chevron-left" className="size-3.5" />
        Connectors
      </button>

      <div className="flex flex-1 flex-col overflow-y-auto pb-1">
        <header className="flex items-start gap-3">
          <span
            className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-secondary-bg"
            aria-hidden
          >
            <Icon name="mcp-server" className="size-5 text-text-primary" />
          </span>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h4 className="text-lg font-semibold text-text-primary">{connector.name}</h4>
              <span className="inline-flex items-center rounded-full border border-border bg-secondary-bg/40 px-2 py-0.5 text-xs font-medium text-text-secondary">
                {AUTH_TYPE_LABELS[connector.auth.type] ?? AUTH_TYPE_LABELS.none}
              </span>
              <span
                className={cn(
                  'flex items-center gap-1.5 rounded-full border border-border bg-secondary-bg/40 px-2 py-0.5 text-xs font-medium',
                  connector.authenticated ? 'text-success-bg' : 'text-text-primary',
                )}
              >
                <span
                  className={cn(
                    'h-1.5 w-1.5 rounded-full',
                    connector.authenticated ? 'bg-success-bg' : 'bg-primary-button-bg',
                  )}
                ></span>
                {connector.authenticated ? 'Connected' : 'Not authenticated'}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
              <span className="text-text-secondary">{connector.description}</span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button.Secondary size="small" type="button" disabled={busy} onClick={onEdit}>
              <Icon name="pencil" className="size-3" />
              Edit
            </Button.Secondary>
            {connector.auth.type === 'dcr' && !connector.authenticated ? (
              <Button.Secondary
                size="small"
                type="button"
                disabled={busy || connecting}
                onClick={() => {
                  void handleAuthorize(connector.id, isSuccess => {
                    if (isSuccess) void refreshAfterAuthentication();
                  });
                }}
              >
                {connecting ? 'Connecting…' : 'Connect'}
              </Button.Secondary>
            ) : connector.auth.type === 'dcr' && !connector.requiresAuth ? (
              <Button.Secondary size="small" type="button" disabled={busy} onClick={onDisconnect}>
                Disconnect
              </Button.Secondary>
            ) : null}
          </div>
        </header>

        <section className="mt-6" aria-labelledby="connector-search-heading">
          <div className="flex items-start justify-between gap-4 rounded-xl border border-border bg-card-bg p-3">
            <div>
              <h5 id="connector-search-heading" className="text-[0.8125rem] font-semibold text-text-primary">
                Web search provider
              </h5>
              <p className="mt-0.5 text-xs text-text-secondary">
                Use this connector for web searches. They run without asking, and show what was searched in the chat,
                unless a safety check holds one back. Only one connector can be the search provider.
              </p>
              {searchProviderError ? (
                <p className="mt-2 text-xs text-failure-bg" role="alert">
                  {searchProviderError}
                </p>
              ) : null}
            </div>
            <Switch
              size="md"
              checked={isSearchProvider(connector)}
              disabled={busy || searchProviderBusy}
              onCheckedChange={next => {
                void setSearchProvider(next);
              }}
              aria-label={`Use ${connector.name} as the web search provider`}
            />
          </div>
        </section>

        {grantedTools.length > 0 ? (
          <section className="mt-6" aria-labelledby="connector-grants-heading">
            <h5 id="connector-grants-heading" className="text-[0.8125rem] font-semibold text-text-primary">
              Always allowed <span className="font-normal text-text-secondary">· {grantedTools.length}</span>
            </h5>
            <p className="mb-2 text-xs text-text-secondary">
              These tools run without asking. Risky calls can still ask first.
            </p>
            <ul className="overflow-hidden rounded-xl border border-border bg-card-bg">
              {grantedTools.map(toolName => {
                // A Home Assistant grant is stored under its scope key; show what it covers.
                const label =
                  connector.name === HOME_ASSISTANT_SERVER_NAME
                    ? (homeAssistantGrantLabel(toolName) ?? toolName)
                    : toolName;
                return (
                  <li
                    key={toolName}
                    className="flex min-h-12 items-center gap-3 border-b border-border px-3 py-2 last:border-b-0"
                  >
                    <span className="min-w-0 flex-1 truncate text-sm font-medium text-text-primary">{label}</span>
                    <Button.Secondary
                      size="small"
                      type="button"
                      disabled={busy || revokingTool !== null}
                      aria-label={`Stop always allowing ${label}`}
                      onClick={() => {
                        void revokeToolGrant(toolName);
                      }}
                    >
                      {revokingTool === toolName ? 'Revoking…' : 'Revoke'}
                    </Button.Secondary>
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}
        {grantsError ? (
          <p className="mt-3 rounded-md border border-failure-bg/30 bg-failure-bg/10 px-3 py-2 text-sm text-failure-bg">
            {grantsError}
          </p>
        ) : null}

        {readGrant !== null ? (
          <section className="mt-6" aria-labelledby="connector-read-grant-heading">
            <h5 id="connector-read-grant-heading" className="text-[0.8125rem] font-semibold text-text-primary">
              Reads without asking{' '}
              {readGrant.tool_names.length > 0 ? (
                <span className="font-normal text-text-secondary">· {readGrant.tool_names.length}</span>
              ) : null}
            </h5>
            {readGrant.tool_names.length > 0 ? (
              <>
                <p className="mb-2 text-xs text-text-secondary">
                  These tools only read, so they run without asking. Anything that changes or sends still asks. A new
                  tool, or one that stops only reading, asks again.
                  {readGrant.created_at !== null
                    ? ` Allowed since ${new Date(readGrant.created_at).toLocaleDateString()}.`
                    : ''}
                </p>
                <ul className="overflow-hidden rounded-xl border border-border bg-card-bg">
                  {readGrant.tool_names.map(toolName => (
                    <li
                      key={toolName}
                      className="flex min-h-12 items-center gap-3 border-b border-border px-3 py-2 last:border-b-0"
                    >
                      <span className="min-w-0 flex-1 truncate text-sm font-medium text-text-primary">{toolName}</span>
                    </li>
                  ))}
                </ul>
                <div className="mt-2">
                  <Button.Secondary
                    size="small"
                    type="button"
                    disabled={busy || readGrantBusy}
                    onClick={() => {
                      void revokeReadGrant();
                    }}
                  >
                    {readGrantBusy ? 'Working…' : 'Stop allowing reads'}
                  </Button.Secondary>
                </div>
              </>
            ) : (
              <>
                <p className="mb-2 text-xs text-text-secondary">
                  Tools on this connector that only read can run without asking, including ones that look things up
                  outside this computer. The allowance covers the read tools this connector has now.
                </p>
                <Button.Secondary
                  size="small"
                  type="button"
                  disabled={busy || readGrantBusy}
                  onClick={() => {
                    void grantReads();
                  }}
                >
                  {readGrantBusy ? 'Working…' : 'Allow reads without asking'}
                </Button.Secondary>
              </>
            )}
          </section>
        ) : null}
        {readGrantError ? (
          <p className="mt-3 rounded-md border border-failure-bg/30 bg-failure-bg/10 px-3 py-2 text-sm text-failure-bg">
            {readGrantError}
          </p>
        ) : null}

        <section className="mt-6" aria-labelledby="connector-tools-heading">
          {toolsLoading ? (
            <div className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-text-secondary">
              Loading tools…
            </div>
          ) : toolsError ? (
            <div className="rounded-xl border border-failure-bg/30 bg-failure-bg/10 p-6 text-center text-sm text-failure-bg">
              {toolsError}
              {connector.auth.type === 'dcr' && !connector.authenticated && (
                <div className="font-bold mt-1">Connect to see this connector&apos;s tools.</div>
              )}
            </div>
          ) : tools.length > 0 ? (
            <>
              <h5 id="connector-tools-heading" className="mb-2 text-[0.8125rem] font-semibold text-text-primary">
                Tools <span className="font-normal text-text-secondary">· {tools.length}</span>
              </h5>
              <div className="overflow-hidden rounded-xl border border-border bg-card-bg">
                {tools.map(tool => (
                  <article
                    key={tool.id}
                    className="flex min-h-12 items-start gap-3 border-b border-border px-3 py-2 last:border-b-0"
                  >
                    <div className="min-w-0 flex-1">
                      <h6 className="text-sm font-medium text-text-primary">{tool.name}</h6>
                      <ExpandableDescription text={tool.description} />
                    </div>
                  </article>
                ))}
              </div>
            </>
          ) : (
            <div className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-text-secondary">
              No tools reported for this connector.
            </div>
          )}
        </section>
      </div>
    </div>
  );
};

export default ConnectorDetails;
