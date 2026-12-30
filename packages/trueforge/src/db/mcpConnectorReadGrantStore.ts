import type { ConnectorReadGrantStore } from '@truefoundry/trueforge-core/core';

import type { McpConnectorReadGrant } from '../schemas/mcpServer';

export interface GetMcpConnectorReadGrantInput {
  tenant_id: string;
  created_by: string;
  mcp_server_name: string;
}

export interface RevokeServerConnectorReadGrantsInput {
  tenant_id: string;
  mcp_server_name: string;
}

/**
 * Durable connector read grants: one row per user, connector, and covered read tool, all rows of
 * one grant sharing the connector setup binding and the moment the owner gave it. The Sentinel
 * classifier reads them through the core `ConnectorReadGrantStore` half of this contract.
 */
export interface IMcpConnectorReadGrantStore<TTransaction = never> extends ConnectorReadGrantStore {
  /** The user's read grant on one connector, or null when there is none. */
  getConnectorReadGrant(input: GetMcpConnectorReadGrantInput): Promise<McpConnectorReadGrant | null>;
  /** Removes the user's read grant on one connector; a no-op when none exists. */
  revokeConnectorReadGrant(input: GetMcpConnectorReadGrantInput): Promise<void>;
  /** Removes every user's read grants on one connector. */
  revokeServerConnectorReadGrants(
    input: RevokeServerConnectorReadGrantsInput,
    transaction?: TTransaction,
  ): Promise<void>;
}
