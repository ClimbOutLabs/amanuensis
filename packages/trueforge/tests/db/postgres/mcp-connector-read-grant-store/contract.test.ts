import { sql } from 'kysely';

import { PostgresMcpConnectorReadGrantStore } from '../../../../src/db/postgres/mcp-connector-read-grant-store/PostgresMcpConnectorReadGrantStore';
import { runMcpConnectorReadGrantStoreContractSuite } from '../../mcpConnectorReadGrantStoreContractSuite';
import { createPostgresTestDatabase, type PostgresTestDatabase } from '../testDatabase';

const describePg = process.env['PG_STORE_TESTS_ENABLED'] === '1' ? describe : describe.skip;

describePg('PostgresMcpConnectorReadGrantStore (IMcpConnectorReadGrantStore contract)', () => {
  let env: PostgresTestDatabase | undefined;

  beforeAll(async () => {
    env = await createPostgresTestDatabase();
    if (env === undefined) {
      throw new Error('Postgres test environment unavailable despite globalSetup probe');
    }
  }, 120_000);

  afterAll(async () => {
    await env?.teardown();
  });

  beforeEach(async () => {
    if (env !== undefined) {
      await sql`TRUNCATE TABLE mcp_connector_read_grant`.execute(env.db);
    }
  });

  runMcpConnectorReadGrantStoreContractSuite(() => {
    if (env === undefined) {
      throw new Error('Postgres test environment not initialized');
    }
    return new PostgresMcpConnectorReadGrantStore(env.db);
  });
});
