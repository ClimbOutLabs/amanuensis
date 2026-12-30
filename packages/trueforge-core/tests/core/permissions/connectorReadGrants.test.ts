import { InMemoryConnectorReadGrantStore } from '../../../src/core/permissions/connectorReadGrants';

const record = {
  tenant_id: 't1',
  created_by: 'u1',
  mcp_server_name: 'plaid',
  connector_binding: 'setup-a',
  tool_names: ['get_transactions', 'list_accounts'],
};

const key = {
  tenant_id: 't1',
  created_by: 'u1',
  mcp_server_name: 'plaid',
  tool_name: 'get_transactions',
  connector_binding: 'setup-a',
};

describe('InMemoryConnectorReadGrantStore', () => {
  test('reports no grant until one is recorded, then covers exactly the recorded tools', async () => {
    const store = new InMemoryConnectorReadGrantStore();
    expect(await store.hasConnectorReadGrant(key)).toBe(false);

    await store.recordConnectorReadGrant(record);

    expect(await store.hasConnectorReadGrant(key)).toBe(true);
    expect(await store.hasConnectorReadGrant({ ...key, tool_name: 'list_accounts' })).toBe(true);
    expect(await store.hasConnectorReadGrant({ ...key, tool_name: 'get_investments' })).toBe(false);
  });

  test('never lets a grant cross connectors, users, tenants, or setups', async () => {
    const store = new InMemoryConnectorReadGrantStore();
    await store.recordConnectorReadGrant(record);

    expect(await store.hasConnectorReadGrant({ ...key, mcp_server_name: 'tracker' })).toBe(false);
    expect(await store.hasConnectorReadGrant({ ...key, created_by: 'u2' })).toBe(false);
    expect(await store.hasConnectorReadGrant({ ...key, tenant_id: 't2' })).toBe(false);
    expect(await store.hasConnectorReadGrant({ ...key, connector_binding: 'setup-b' })).toBe(false);
    expect(await store.hasConnectorReadGrant({ ...key, connector_binding: null })).toBe(false);
  });

  test('recording again replaces the tool set and the setup binding', async () => {
    const store = new InMemoryConnectorReadGrantStore();
    await store.recordConnectorReadGrant(record);
    await store.recordConnectorReadGrant({ ...record, connector_binding: 'setup-b', tool_names: ['list_accounts'] });

    expect(await store.hasConnectorReadGrant(key)).toBe(false);
    expect(await store.hasConnectorReadGrant({ ...key, connector_binding: 'setup-b' })).toBe(false);
    expect(
      await store.hasConnectorReadGrant({ ...key, tool_name: 'list_accounts', connector_binding: 'setup-b' }),
    ).toBe(true);
  });

  test('a grant recorded with no setup binding matches only an unbound call', async () => {
    const store = new InMemoryConnectorReadGrantStore();
    await store.recordConnectorReadGrant({ ...record, connector_binding: null });

    expect(await store.hasConnectorReadGrant({ ...key, connector_binding: null })).toBe(true);
    expect(await store.hasConnectorReadGrant(key)).toBe(false);
  });
});
