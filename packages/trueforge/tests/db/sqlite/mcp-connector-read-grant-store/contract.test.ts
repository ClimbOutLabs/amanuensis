import { SqliteMcpConnectorReadGrantStore } from '../../../../src/db/sqlite/mcp-connector-read-grant-store/SqliteMcpConnectorReadGrantStore';
import { runMcpConnectorReadGrantStoreContractSuite } from '../../mcpConnectorReadGrantStoreContractSuite';
import { createSqliteTestDatabase, type SqliteTestDatabase } from '../testDatabase';

describe('SqliteMcpConnectorReadGrantStore (IMcpConnectorReadGrantStore contract)', () => {
  let env: SqliteTestDatabase;

  beforeEach(async () => {
    env = await createSqliteTestDatabase();
  }, 120_000);

  afterEach(async () => {
    await env?.teardown();
  });

  runMcpConnectorReadGrantStoreContractSuite(() => new SqliteMcpConnectorReadGrantStore(env.db));
});
