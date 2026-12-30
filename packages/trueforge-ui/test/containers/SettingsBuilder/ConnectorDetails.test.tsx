// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

import ConnectorDetails from '@/containers/SettingsBuilder/ConnectorDetails.js';
import type { ConnectorReadGrants } from '@/server/connectorReadGrant.js';
import type { ConnectorToolGrants } from '@/server/connectorToolGrants.js';
import type { SearchProviderFields } from '@/server/searchProviderTypes.js';
import { ServerProvider } from '@/server/ServerContext.js';
import type { ConnectorBase, ToolBase } from '@/server/types.js';
import { createMockAgentUIServer, createMockCatalog } from '../../server/mockServer.js';

const oauthMock = vi.hoisted(() => ({
  handleAuthorize: vi.fn(),
  isOAuthLoading: false,
}));

vi.mock('@/hooks/useMcpAuth.js', () => ({
  useMCPAuth: () => oauthMock,
}));

const connector: ConnectorBase = {
  id: 'conn-1',
  name: 'Linear',
  description: 'Issue tracker',
  url: 'https://mcp.linear.app/mcp',
  authenticated: true,
  requiresAuth: false,
  auth: { type: 'dcr' },
};

function wrapperFor(tools: ToolBase[]) {
  const server = createMockAgentUIServer({
    catalog: createMockCatalog({
      connectorCatalog: {
        getConnectorCatalog: async () => [],
        listConnectors: async () => [],
        getConnector: async () => connector,
        getToolsByConnectorId: async () => tools,
        createConnector: async () => connector,
        updateConnector: async () => connector,
        authenticateConnector: async () => ({ authorization_endpoint: '' }),
        disconnectConnector: async () => connector,
      },
    }),
  });

  return ({ children }: { children: ReactNode }) => <ServerProvider server={server}>{children}</ServerProvider>;
}

describe('ConnectorDetails tool descriptions', () => {
  it('clamps long tool descriptions to one line and expands on Read more', async () => {
    const onEdit = vi.fn();
    const longDescription =
      'First line of the tool description that should wrap. Second line continues with more detail. Third line must stay hidden until the reader expands the description fully.';

    // jsdom does not layout text overflow; stub horizontal overflow detection.
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(400);
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(200);

    const Wrapper = wrapperFor([{ id: 'tool-1', name: 'create_issue', description: longDescription }]);

    render(
      <Wrapper>
        <ConnectorDetails
          connector={connector}
          onBack={() => {}}
          onConnectorRefreshed={() => {}}
          onEdit={onEdit}
          onDisconnect={() => {}}
        />
      </Wrapper>,
    );

    await waitFor(() => {
      expect(screen.getByText('create_issue')).toBeInTheDocument();
    });

    const description = screen.getByText(longDescription);
    expect(description).toHaveClass('whitespace-nowrap');

    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(onEdit).toHaveBeenCalledOnce();

    const readMore = await screen.findByRole('button', { name: 'Read more' });
    expect(readMore).toHaveAttribute('aria-expanded', 'false');
    expect(readMore).toHaveClass('absolute', 'right-0');
    expect(readMore).toHaveTextContent('…Read more');

    fireEvent.click(readMore);

    expect(screen.getByRole('button', { name: 'Show less' })).toHaveAttribute('aria-expanded', 'true');
    expect(description).not.toHaveClass('whitespace-nowrap');
    expect(screen.queryByRole('button', { name: 'Read more' })).not.toBeInTheDocument();
  });

  it('hides Read more when the description fits in one line', async () => {
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(120);
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(200);

    const Wrapper = wrapperFor([{ id: 'tool-2', name: 'list_issues', description: 'Short description' }]);

    render(
      <Wrapper>
        <ConnectorDetails
          connector={connector}
          onBack={() => {}}
          onConnectorRefreshed={() => {}}
          onEdit={() => {}}
          onDisconnect={() => {}}
        />
      </Wrapper>,
    );

    await waitFor(() => {
      expect(screen.getByText('list_issues')).toBeInTheDocument();
    });

    expect(screen.queryByRole('button', { name: 'Read more' })).not.toBeInTheDocument();
  });
});

describe('ConnectorDetails OAuth connection', () => {
  const unauthenticatedConnector: ConnectorBase = {
    ...connector,
    authenticated: false,
    requiresAuth: true,
  };

  it('shows Connect only for an unauthenticated DCR connector', () => {
    const Wrapper = wrapperFor([]);
    const headerConnector: ConnectorBase = {
      ...unauthenticatedConnector,
      auth: { type: 'header', headerName: 'Authorization' },
    };

    const { rerender } = render(
      <Wrapper>
        <ConnectorDetails
          connector={unauthenticatedConnector}
          onBack={() => {}}
          onConnectorRefreshed={() => {}}
          onEdit={() => {}}
          onDisconnect={() => {}}
        />
      </Wrapper>,
    );

    expect(screen.getByRole('button', { name: 'Connect' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Disconnect' })).not.toBeInTheDocument();

    rerender(
      <Wrapper>
        <ConnectorDetails
          connector={headerConnector}
          onBack={() => {}}
          onConnectorRefreshed={() => {}}
          onEdit={() => {}}
          onDisconnect={() => {}}
        />
      </Wrapper>,
    );

    expect(screen.queryByRole('button', { name: 'Connect' })).not.toBeInTheDocument();
  });

  it('does not refresh connector details or tools when OAuth is unsuccessful', async () => {
    const getConnector = vi.fn(async () => unauthenticatedConnector);
    const getToolsByConnectorId = vi.fn(async () => []);
    oauthMock.handleAuthorize.mockImplementation(async (_id: string, callback: (isSuccess: boolean) => void) => {
      callback(false);
    });
    const server = createMockAgentUIServer({
      catalog: createMockCatalog({
        connectorCatalog: {
          getConnectorCatalog: async () => [],
          listConnectors: async () => [],
          getConnector,
          getToolsByConnectorId,
          createConnector: async () => unauthenticatedConnector,
          updateConnector: async () => unauthenticatedConnector,
          authenticateConnector: async () => ({ authorization_endpoint: '' }),
          disconnectConnector: async () => unauthenticatedConnector,
        },
      }),
    });

    render(
      <ServerProvider server={server}>
        <ConnectorDetails
          connector={unauthenticatedConnector}
          onBack={() => {}}
          onConnectorRefreshed={() => {}}
          onEdit={() => {}}
          onDisconnect={() => {}}
        />
      </ServerProvider>,
    );

    await waitFor(() => {
      expect(getToolsByConnectorId).toHaveBeenCalledTimes(1);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));

    await waitFor(() => {
      expect(oauthMock.handleAuthorize).toHaveBeenCalledWith(unauthenticatedConnector.id, expect.any(Function));
    });
    expect(getConnector).not.toHaveBeenCalled();
    expect(getToolsByConnectorId).toHaveBeenCalledTimes(1);
  });

  it('refreshes the connector and its tools after successful OAuth', async () => {
    const refreshedConnector: ConnectorBase = {
      ...unauthenticatedConnector,
      authenticated: true,
      requiresAuth: false,
    };
    const initialTools: ToolBase[] = [
      { id: 'tool-before-auth', name: 'before_auth', description: 'Available before auth' },
    ];
    const refreshedTools: ToolBase[] = [
      { id: 'tool-after-auth', name: 'after_auth', description: 'Available after auth' },
    ];
    const getConnector = vi.fn(async () => refreshedConnector);
    const getToolsByConnectorId = vi.fn().mockResolvedValueOnce(initialTools).mockResolvedValueOnce(refreshedTools);
    oauthMock.handleAuthorize.mockImplementation(async (_id: string, callback: (isSuccess: boolean) => void) => {
      callback(true);
    });
    const server = createMockAgentUIServer({
      catalog: createMockCatalog({
        connectorCatalog: {
          getConnectorCatalog: async () => [],
          listConnectors: async () => [],
          getConnector,
          getToolsByConnectorId,
          createConnector: async () => unauthenticatedConnector,
          updateConnector: async () => unauthenticatedConnector,
          authenticateConnector: async () => ({ authorization_endpoint: '' }),
          disconnectConnector: async () => unauthenticatedConnector,
        },
      }),
    });

    function StatefulDetails() {
      const [currentConnector, setCurrentConnector] = useState(unauthenticatedConnector);
      return (
        <ConnectorDetails
          connector={currentConnector}
          onBack={() => {}}
          onConnectorRefreshed={setCurrentConnector}
          onEdit={() => {}}
          onDisconnect={() => {}}
        />
      );
    }

    render(
      <ServerProvider server={server}>
        <StatefulDetails />
      </ServerProvider>,
    );

    expect(await screen.findByText('before_auth')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));

    await waitFor(() => {
      expect(screen.getByText('Connected')).toBeInTheDocument();
      expect(screen.getByText('after_auth')).toBeInTheDocument();
    });
    expect(getConnector).toHaveBeenCalledWith({ id: unauthenticatedConnector.id });
    expect(getToolsByConnectorId).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('button', { name: 'Connect' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Disconnect' })).toBeInTheDocument();
  });
});

describe('ConnectorDetails always-allowed tools', () => {
  function renderWithGrants(grants: Partial<ConnectorToolGrants>) {
    const server = createMockAgentUIServer({
      catalog: createMockCatalog({
        connectorCatalog: {
          getConnectorCatalog: async () => [],
          listConnectors: async () => [],
          getConnector: async () => connector,
          getToolsByConnectorId: async () => [{ id: 'tool-1', name: 'list_issues', description: 'Lists issues' }],
          createConnector: async () => connector,
          updateConnector: async () => connector,
          authenticateConnector: async () => ({ authorization_endpoint: '' }),
          disconnectConnector: async () => connector,
          ...grants,
        },
      }),
    });
    return render(
      <ServerProvider server={server}>
        <ConnectorDetails
          connector={connector}
          onBack={() => {}}
          onConnectorRefreshed={() => {}}
          onEdit={() => {}}
          onDisconnect={() => {}}
        />
      </ServerProvider>,
    );
  }

  it('lists the always-allowed tools and revokes one', async () => {
    const listToolGrants = vi.fn(async () => ['list_issues', 'get_issue']);
    const revokeToolGrant = vi.fn(async () => {});
    renderWithGrants({ listToolGrants, revokeToolGrant });

    const revoke = await screen.findByRole('button', { name: 'Stop always allowing list_issues' });
    expect(screen.getByRole('heading', { name: /Always allowed/ })).toBeInTheDocument();
    expect(listToolGrants).toHaveBeenCalledWith({ id: connector.id });

    fireEvent.click(revoke);

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Stop always allowing list_issues' })).not.toBeInTheDocument();
    });
    expect(revokeToolGrant).toHaveBeenCalledWith({ id: connector.id, toolName: 'list_issues' });
    expect(screen.getByRole('button', { name: 'Stop always allowing get_issue' })).toBeInTheDocument();
  });

  it('keeps the grant and shows why when revoking fails', async () => {
    renderWithGrants({
      listToolGrants: async () => ['list_issues'],
      revokeToolGrant: async () => {
        throw new Error('MCP server not found: Linear');
      },
    });

    fireEvent.click(await screen.findByRole('button', { name: 'Stop always allowing list_issues' }));

    expect(await screen.findByText('MCP server not found: Linear')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Stop always allowing list_issues' })).toBeInTheDocument();
  });

  it('shows no grant section when the catalog cannot report grants or none exist', async () => {
    const { unmount } = renderWithGrants({});
    expect(await screen.findByText('list_issues')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /Always allowed/ })).not.toBeInTheDocument();
    unmount();

    renderWithGrants({ listToolGrants: async () => [], revokeToolGrant: async () => {} });
    expect(await screen.findByText('list_issues')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /Always allowed/ })).not.toBeInTheDocument();
  });
});

describe('ConnectorDetails connector read grant', () => {
  function renderWithReadGrant(readGrant: Partial<ConnectorReadGrants>) {
    const server = createMockAgentUIServer({
      catalog: createMockCatalog({
        connectorCatalog: {
          getConnectorCatalog: async () => [],
          listConnectors: async () => [],
          getConnector: async () => connector,
          getToolsByConnectorId: async () => [{ id: 'tool-1', name: 'list_issues', description: 'Lists issues' }],
          createConnector: async () => connector,
          updateConnector: async () => connector,
          authenticateConnector: async () => ({ authorization_endpoint: '' }),
          disconnectConnector: async () => connector,
          ...readGrant,
        },
      }),
    });
    return render(
      <ServerProvider server={server}>
        <ConnectorDetails
          connector={connector}
          onBack={() => {}}
          onConnectorRefreshed={() => {}}
          onEdit={() => {}}
          onDisconnect={() => {}}
        />
      </ServerProvider>,
    );
  }

  it('offers the grant when none exists, and shows the covered tools once given', async () => {
    const getConnectorReadGrant = vi.fn(async () => ({ tool_names: [], created_at: null }));
    const grantConnectorReads = vi.fn(async () => ({
      tool_names: ['list_issues', 'get_issue'],
      created_at: '2026-12-02T10:00:00.000Z',
    }));
    const revokeConnectorReadGrant = vi.fn(async () => {});
    renderWithReadGrant({ getConnectorReadGrant, grantConnectorReads, revokeConnectorReadGrant });

    const allow = await screen.findByRole('button', { name: 'Allow reads without asking' });
    expect(getConnectorReadGrant).toHaveBeenCalledWith({ id: connector.id });

    fireEvent.click(allow);

    expect(await screen.findByRole('button', { name: 'Stop allowing reads' })).toBeInTheDocument();
    expect(grantConnectorReads).toHaveBeenCalledWith({ id: connector.id });
    expect(screen.getByText('get_issue')).toBeInTheDocument();
  });

  it('shows an existing grant and revokes it', async () => {
    const getConnectorReadGrant = vi.fn(async () => ({
      tool_names: ['list_issues'],
      created_at: '2026-12-02T10:00:00.000Z',
    }));
    const grantConnectorReads = vi.fn(async () => ({ tool_names: [], created_at: null }));
    const revokeConnectorReadGrant = vi.fn(async () => {});
    renderWithReadGrant({ getConnectorReadGrant, grantConnectorReads, revokeConnectorReadGrant });

    fireEvent.click(await screen.findByRole('button', { name: 'Stop allowing reads' }));

    expect(await screen.findByRole('button', { name: 'Allow reads without asking' })).toBeInTheDocument();
    expect(revokeConnectorReadGrant).toHaveBeenCalledWith({ id: connector.id });
  });

  it('keeps the grant and shows why when revoking fails', async () => {
    renderWithReadGrant({
      getConnectorReadGrant: async () => ({
        tool_names: ['list_issues'],
        created_at: '2026-12-02T10:00:00.000Z',
      }),
      grantConnectorReads: async () => ({ tool_names: [], created_at: null }),
      revokeConnectorReadGrant: async () => {
        throw new Error('MCP server not found: Linear');
      },
    });

    fireEvent.click(await screen.findByRole('button', { name: 'Stop allowing reads' }));

    expect(await screen.findByText('MCP server not found: Linear')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Stop allowing reads' })).toBeInTheDocument();
  });

  it('shows no read grant section when the catalog cannot carry it', async () => {
    renderWithReadGrant({});
    expect(await screen.findByText('list_issues')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /Reads without asking/ })).not.toBeInTheDocument();
  });
});

describe('ConnectorDetails web search provider switch', () => {
  function renderDetails({
    held,
    updateConnector,
    onConnectorRefreshed = () => {},
  }: {
    held: boolean;
    updateConnector: (request: object) => Promise<ConnectorBase>;
    onConnectorRefreshed?: (connector: ConnectorBase) => void;
  }) {
    const server = createMockAgentUIServer({
      catalog: createMockCatalog({
        connectorCatalog: {
          getConnectorCatalog: async () => [],
          listConnectors: async () => [],
          getConnector: async () => connector,
          getToolsByConnectorId: async () => [],
          createConnector: async () => connector,
          updateConnector,
          authenticateConnector: async () => ({ authorization_endpoint: '' }),
          disconnectConnector: async () => connector,
        },
      }),
    });
    const shown: ConnectorBase & SearchProviderFields = held ? { ...connector, searchProvider: true } : connector;
    return render(
      <ServerProvider server={server}>
        <ConnectorDetails
          connector={shown}
          onBack={() => {}}
          onConnectorRefreshed={onConnectorRefreshed}
          onEdit={() => {}}
          onDisconnect={() => {}}
        />
      </ServerProvider>,
    );
  }

  it('turns the role on through a full update that keeps the rest of the manifest', async () => {
    const updated: ConnectorBase & SearchProviderFields = { ...connector, searchProvider: true };
    const updateConnector = vi.fn(async () => updated);
    const onConnectorRefreshed = vi.fn();
    renderDetails({ held: false, updateConnector, onConnectorRefreshed });

    const toggle = await screen.findByRole('switch', { name: 'Use Linear as the web search provider' });
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);

    await waitFor(() => {
      expect(updateConnector).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'conn-1', url: connector.url, searchProvider: true }),
      );
    });
    await waitFor(() => {
      expect(onConnectorRefreshed).toHaveBeenCalledWith(updated);
    });
  });

  it('turns the role off from the holder', async () => {
    const updateConnector = vi.fn(async () => connector);
    renderDetails({ held: true, updateConnector });

    const toggle = await screen.findByRole('switch', { name: 'Use Linear as the web search provider' });
    expect(toggle).toBeChecked();
    fireEvent.click(toggle);

    await waitFor(() => {
      expect(updateConnector).toHaveBeenCalledWith(expect.objectContaining({ searchProvider: false }));
    });
  });

  it('shows the server’s reason when another connector already holds the role', async () => {
    const updateConnector = vi.fn(async () => {
      throw new Error('search provider already set on exa; disable it first');
    });
    renderDetails({ held: false, updateConnector });

    fireEvent.click(await screen.findByRole('switch', { name: 'Use Linear as the web search provider' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('search provider already set on exa; disable it first');
  });
});
