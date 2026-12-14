import configuration from '../../../src/config';
import { startApprovalTestServer } from '../../fixtures/approvalTestServer';

describe('goals flag at the app', () => {
  const originalGoalsEnabled = configuration.GOALS_ENABLED;

  afterEach(() => {
    configuration.GOALS_ENABLED = originalGoalsEnabled;
  });

  it('does not mount the goals router while GOALS_ENABLED is false at boot', async () => {
    configuration.GOALS_ENABLED = false;
    const server = await startApprovalTestServer({ goals: true });
    try {
      const response = await server.request('/api/v1/goals');
      expect(response.status).toBe(404);
    } finally {
      await server.close();
    }
  });

  it('routes the goals API while GOALS_ENABLED is true at boot', async () => {
    configuration.GOALS_ENABLED = true;
    const server = await startApprovalTestServer({ goals: true });
    try {
      const response = await server.request('/api/v1/goals');
      expect(response.status).toBe(200);
      const body: unknown = await response.json();
      expect(body).toMatchObject({ data: [] });
    } finally {
      await server.close();
    }
  });
});
