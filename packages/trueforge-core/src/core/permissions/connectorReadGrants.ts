import type { ToolGrantKey } from './toolGrants';

/**
 * The owner's standing permission for a connector's read tools, given in Settings for the
 * connector as a whole. It exists for reads that reach outside this machine: an "Always allow"
 * grant minted on a card can never cover those, because a card grant is argument-blind and an
 * open-world read can carry data out in its arguments. This grant is the owner's own recorded
 * answer to that, made where the connector is set up, for the read tools the connector has at
 * that moment. The server persists it; core only asks whether it covers one call.
 */

/** What recording a connector read grant stores: the connector's setup binding and its read tools then. */
export interface ConnectorReadGrantRecord {
  tenant_id: string;
  created_by: string;
  mcp_server_name: string;
  /** The connector setup the grant was given for (see `ToolGrantKey`); a different setup never matches. */
  connector_binding: string | null;
  /** Bare names of the tools that declared themselves read-only when the owner gave the grant. */
  tool_names: readonly string[];
}

export interface ConnectorReadGrantStore {
  /** True when the owner's grant covers this call's tool on this connector, under its recorded setup. */
  hasConnectorReadGrant(key: ToolGrantKey): Promise<boolean>;
  /** Records the grant, replacing any earlier one for that user and connector. Idempotent. */
  recordConnectorReadGrant(record: ConnectorReadGrantRecord): Promise<void>;
}

/** Reason code for a call a connector read grant admitted without a card; always audited. */
export const CONNECTOR_READ_GRANT_REASON = 'mcp_connector_read_grant';

function grantId(input: { tenant_id: string; created_by: string; mcp_server_name: string }): string {
  return JSON.stringify([input.tenant_id, input.created_by, input.mcp_server_name]);
}

/** Process-local grants for tests and hosts without durable storage. */
export class InMemoryConnectorReadGrantStore implements ConnectorReadGrantStore {
  private readonly grants = new Map<string, { connector_binding: string | null; tool_names: ReadonlySet<string> }>();

  hasConnectorReadGrant(key: ToolGrantKey): Promise<boolean> {
    const grant = this.grants.get(grantId(key));
    if (grant === undefined) {
      return Promise.resolve(false);
    }
    return Promise.resolve(grant.connector_binding === key.connector_binding && grant.tool_names.has(key.tool_name));
  }

  recordConnectorReadGrant(record: ConnectorReadGrantRecord): Promise<void> {
    this.grants.set(grantId(record), {
      connector_binding: record.connector_binding,
      tool_names: new Set(record.tool_names),
    });
    return Promise.resolve();
  }
}
