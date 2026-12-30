import type { ConnectorReadGrantRecord, ToolGrantKey } from '@truefoundry/trueforge-core/core';
import type { Kysely, Transaction } from 'kysely';

import type { McpConnectorReadGrant } from '../../../schemas/mcpServer';
import type {
  GetMcpConnectorReadGrantInput,
  IMcpConnectorReadGrantStore,
  RevokeServerConnectorReadGrantsInput,
} from '../../mcpConnectorReadGrantStore';
import { nowIso } from '../sqlExpressions';
import type { Database } from '../types';

export class SqliteMcpConnectorReadGrantStore implements IMcpConnectorReadGrantStore<Transaction<Database>> {
  readonly #db: Kysely<Database>;

  constructor(db: Kysely<Database>) {
    this.#db = db;
  }

  async hasConnectorReadGrant(key: ToolGrantKey): Promise<boolean> {
    const row = await this.#db
      .selectFrom('mcp_connector_read_grant')
      .select(['tool_name', 'connector_binding'])
      .where('tenant_id', '=', key.tenant_id)
      .where('created_by', '=', key.created_by)
      .where('mcp_server_name', '=', key.mcp_server_name)
      .where('tool_name', '=', key.tool_name)
      .executeTakeFirst();
    // The binding is compared here, not in SQL, so a null binding matches only a null one. A missing row reads as
    // undefined, which matches no binding.
    return row?.connector_binding === key.connector_binding;
  }

  async recordConnectorReadGrant(record: ConnectorReadGrantRecord): Promise<void> {
    // Recording replaces the earlier grant whole: the covered tools are the connector's read tools
    // as they stand at this moment, under the setup binding of this moment.
    const created_at = nowIso();
    await this.#db.transaction().execute(async trx => {
      await trx
        .deleteFrom('mcp_connector_read_grant')
        .where('tenant_id', '=', record.tenant_id)
        .where('created_by', '=', record.created_by)
        .where('mcp_server_name', '=', record.mcp_server_name)
        .execute();
      if (record.tool_names.length > 0) {
        await trx
          .insertInto('mcp_connector_read_grant')
          .values(
            record.tool_names.map(tool_name => ({
              tenant_id: record.tenant_id,
              created_by: record.created_by,
              mcp_server_name: record.mcp_server_name,
              tool_name,
              connector_binding: record.connector_binding,
              created_at,
            })),
          )
          .execute();
      }
    });
  }

  async getConnectorReadGrant(input: GetMcpConnectorReadGrantInput): Promise<McpConnectorReadGrant | null> {
    const rows = await this.#db
      .selectFrom('mcp_connector_read_grant')
      .select(['tool_name', 'created_at'])
      .where('tenant_id', '=', input.tenant_id)
      .where('created_by', '=', input.created_by)
      .where('mcp_server_name', '=', input.mcp_server_name)
      .orderBy('tool_name', 'asc')
      .execute();
    const first = rows[0];
    if (first === undefined) {
      return null;
    }
    return { tool_names: rows.map(row => row.tool_name), created_at: first.created_at };
  }

  async revokeConnectorReadGrant(input: GetMcpConnectorReadGrantInput): Promise<void> {
    await this.#db
      .deleteFrom('mcp_connector_read_grant')
      .where('tenant_id', '=', input.tenant_id)
      .where('created_by', '=', input.created_by)
      .where('mcp_server_name', '=', input.mcp_server_name)
      .execute();
  }

  async revokeServerConnectorReadGrants(
    input: RevokeServerConnectorReadGrantsInput,
    transaction?: Transaction<Database>,
  ): Promise<void> {
    await (transaction ?? this.#db)
      .deleteFrom('mcp_connector_read_grant')
      .where('tenant_id', '=', input.tenant_id)
      .where('mcp_server_name', '=', input.mcp_server_name)
      .execute();
  }
}
