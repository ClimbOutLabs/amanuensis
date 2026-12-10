/**
 * The caller's connector read grant, which the Harness adds on top of the runtime's connector
 * port so Settings can give, show, and revoke it.
 *
 * The server owns the wire shape (`McpConnectorReadGrantSchema` in the Harness's
 * `schemas/mcpServer.ts`); this module is its single owner on the client. It collapses into the
 * generated SDK once that carries `/mcp-servers/{name}/read-grant`.
 */
import { z } from 'zod';

const ReadGrantResponseSchema = z.object({
  data: z.object({ tool_names: z.array(z.string()), created_at: z.string().nullable() }),
});

/** One connector read grant as Settings reads it; an empty tool list means there is no grant. */
export interface ConnectorReadGrant {
  /** Names of the read tools the grant covers, as the connector named them when it was given. */
  tool_names: string[];
  /** When the caller gave the grant, as an ISO 8601 UTC instant, or null when there is none. */
  created_at: string | null;
}

export interface ConnectorReadGrants {
  /** The caller's read grant on this connector. */
  getConnectorReadGrant(req: { id: string }): Promise<ConnectorReadGrant>;
  /** Gives the grant for the read tools the connector has now, and returns it as recorded. */
  grantConnectorReads(req: { id: string }): Promise<ConnectorReadGrant>;
  /** Revokes the grant, so its reads ask again. */
  revokeConnectorReadGrant(req: { id: string }): Promise<void>;
}

/**
 * Whether a catalog carries the read grant calls. Another host's catalog may not, so the
 * connector page reads for them and hides the read grant controls when they are absent.
 */
export function hasConnectorReadGrantAccess(catalog: object): catalog is ConnectorReadGrants {
  return (
    typeof Reflect.get(catalog, 'getConnectorReadGrant') === 'function' &&
    typeof Reflect.get(catalog, 'grantConnectorReads') === 'function' &&
    typeof Reflect.get(catalog, 'revokeConnectorReadGrant') === 'function'
  );
}

/**
 * Validates one read grant body at the boundary.
 * @throws {Error} when the body does not match the contract
 */
export function parseConnectorReadGrant(body: unknown): ConnectorReadGrant {
  const parsed = ReadGrantResponseSchema.safeParse(body);
  if (!parsed.success) {
    throw new Error('Read grant returned an unreadable response');
  }
  return parsed.data.data;
}
