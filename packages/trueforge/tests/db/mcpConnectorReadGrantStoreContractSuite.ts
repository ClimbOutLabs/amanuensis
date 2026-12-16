/**
 * Backend-agnostic behavioural contract for IMcpConnectorReadGrantStore.
 * Runs under jest against a fresh store per test (see backend test files).
 */
import type { IMcpConnectorReadGrantStore } from '../../src/db/mcpConnectorReadGrantStore';

const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

const record = {
  tenant_id: 'tenant-a',
  created_by: 'user-a',
  mcp_server_name: 'plaid',
  connector_binding: 'setup-of-plaid',
  tool_names: ['get_transactions', 'list_accounts'],
};

const identity = {
  tenant_id: record.tenant_id,
  created_by: record.created_by,
  mcp_server_name: record.mcp_server_name,
};

const key = { ...identity, tool_name: 'get_transactions', connector_binding: record.connector_binding };

export function runMcpConnectorReadGrantStoreContractSuite(getStore: () => IMcpConnectorReadGrantStore): void {
  it('reports no grant until one is recorded', async () => {
    const store = getStore();
    expect(await store.hasConnectorReadGrant(key)).toBe(false);
    expect(await store.getConnectorReadGrant(identity)).toBeNull();

    await store.recordConnectorReadGrant(record);

    expect(await store.hasConnectorReadGrant(key)).toBe(true);
    const grant = await store.getConnectorReadGrant(identity);
    expect(grant?.tool_names).toEqual(['get_transactions', 'list_accounts']);
    expect(grant?.created_at).toMatch(ISO_UTC);
  });

  it('covers exactly the recorded tools, and recording the same grant twice keeps one grant', async () => {
    const store = getStore();
    await store.recordConnectorReadGrant(record);
    await store.recordConnectorReadGrant(record);

    expect(await store.hasConnectorReadGrant({ ...key, tool_name: 'list_accounts' })).toBe(true);
    expect(await store.hasConnectorReadGrant({ ...key, tool_name: 'get_investments' })).toBe(false);
    expect((await store.getConnectorReadGrant(identity))?.tool_names).toEqual(['get_transactions', 'list_accounts']);
  });

  it('recording again replaces the tool set and the setup binding whole', async () => {
    const store = getStore();
    await store.recordConnectorReadGrant(record);
    await store.recordConnectorReadGrant({
      ...record,
      connector_binding: 'setup-of-elsewhere',
      tool_names: ['list_accounts'],
    });

    expect(await store.hasConnectorReadGrant(key)).toBe(false);
    expect(await store.hasConnectorReadGrant({ ...key, connector_binding: 'setup-of-elsewhere' })).toBe(false);
    expect(
      await store.hasConnectorReadGrant({
        ...key,
        tool_name: 'list_accounts',
        connector_binding: 'setup-of-elsewhere',
      }),
    ).toBe(true);
    expect((await store.getConnectorReadGrant(identity))?.tool_names).toEqual(['list_accounts']);
  });

  it('never lets a grant cross connectors, users, or tenants', async () => {
    const store = getStore();
    await store.recordConnectorReadGrant(record);

    expect(await store.hasConnectorReadGrant({ ...key, mcp_server_name: 'tracker' })).toBe(false);
    expect(await store.hasConnectorReadGrant({ ...key, created_by: 'user-b' })).toBe(false);
    expect(await store.hasConnectorReadGrant({ ...key, tenant_id: 'tenant-b' })).toBe(false);
    expect(await store.getConnectorReadGrant({ ...identity, created_by: 'user-b' })).toBeNull();
  });

  it('matches a grant only for the connector setup it was recorded for', async () => {
    const store = getStore();
    await store.recordConnectorReadGrant(record);

    expect(await store.hasConnectorReadGrant({ ...key, connector_binding: 'setup-of-elsewhere' })).toBe(false);
    expect(await store.hasConnectorReadGrant({ ...key, connector_binding: null })).toBe(false);
    expect(await store.hasConnectorReadGrant(key)).toBe(true);
  });

  it('keeps a grant for a source with no setup binding apart from a bound one', async () => {
    const store = getStore();
    await store.recordConnectorReadGrant({ ...record, connector_binding: null });

    expect(await store.hasConnectorReadGrant({ ...key, connector_binding: null })).toBe(true);
    expect(await store.hasConnectorReadGrant(key)).toBe(false);
  });

  it("revoking one user's grant leaves another user's grant on the same connector in place", async () => {
    const store = getStore();
    await store.recordConnectorReadGrant(record);
    await store.recordConnectorReadGrant({ ...record, created_by: 'user-b' });

    await store.revokeConnectorReadGrant(identity);

    expect(await store.hasConnectorReadGrant(key)).toBe(false);
    expect(await store.getConnectorReadGrant(identity)).toBeNull();
    expect(await store.hasConnectorReadGrant({ ...key, created_by: 'user-b' })).toBe(true);
    await expect(store.revokeConnectorReadGrant(identity)).resolves.toBeUndefined();
  });

  it('revoking the grants of a connector removes them for every user and only for that connector', async () => {
    const store = getStore();
    await store.recordConnectorReadGrant(record);
    await store.recordConnectorReadGrant({ ...record, created_by: 'user-b' });
    await store.recordConnectorReadGrant({ ...record, mcp_server_name: 'tracker' });

    await store.revokeServerConnectorReadGrants({
      tenant_id: record.tenant_id,
      mcp_server_name: record.mcp_server_name,
    });

    expect(await store.hasConnectorReadGrant(key)).toBe(false);
    expect(await store.hasConnectorReadGrant({ ...key, created_by: 'user-b' })).toBe(false);
    expect(await store.hasConnectorReadGrant({ ...key, mcp_server_name: 'tracker' })).toBe(true);
  });
}
