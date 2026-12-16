import type { CallToolResponse } from '@truefoundry/trueforge-core/core';
import { isCallToolResponseResult } from '@truefoundry/trueforge-core/core/mcp/IMCPServer';
import { NOOP_AGENT_TRACING } from '@truefoundry/trueforge-core/core/tracing/NoopAgentTracing';
import winston from 'winston';
import configuration from '../../../../src/config';
import { GoalToolSet } from '../../../../src/runtime/goals/goalCapability';
import { createGoalService } from '../../../../src/runtime/goals/goalService';
import {
  AGENT_ID,
  FIXED_NOW,
  FakeAgentStore,
  FakeSkillStore,
  TENANT_ID,
  fundraiserDraft,
  ownerActor,
} from './fundraiserFixture';
import { InMemoryGoalStore } from './inMemoryGoalStore';

function toolText(response: CallToolResponse): string {
  if (!isCallToolResponseResult(response)) {
    throw new Error('The tool did not answer with a result.');
  }
  const texts = response.result.content.flatMap(part => (part.type === 'text' ? [part.text] : []));
  return texts.join('\n');
}

function setup() {
  const store = new InMemoryGoalStore(() => FIXED_NOW);
  const agents = new FakeAgentStore();
  const skills = new FakeSkillStore();
  const options: ConstructorParameters<typeof GoalToolSet>[0] = {
    store,
    agentStore: agents,
    skillStore: skills,
    spaceStore: { getSpace: () => Promise.resolve(undefined) },
    tenant_id: TENANT_ID,
    owner: { subject_id: 'owner-1', subject_type: 'user', subject_display_name: 'Owner' },
    persona_id: null,
    resolve_chat_agent_id: () => Promise.resolve(AGENT_ID),
    logger: winston.createLogger({ silent: true }),
    session_id: 'chat-1',
    tracing: NOOP_AGENT_TRACING,
  };
  return { store, agents, skills, options, tools: new GoalToolSet(options) };
}

describe('goal tools', () => {
  const originalGoalsEnabled = configuration.GOALS_ENABLED;

  beforeEach(() => {
    configuration.GOALS_ENABLED = true;
  });

  afterEach(() => {
    configuration.GOALS_ENABLED = originalGoalsEnabled;
  });

  it('refuses create_goal with an error and no store write while GOALS_ENABLED is off', async () => {
    configuration.GOALS_ENABLED = false;
    const { store, tools } = setup();
    const draftInput = fundraiserDraft();

    const refused = toolText(
      await tools.callTool({
        name: 'create_goal',
        arguments: {
          title: draftInput.title,
          outcome: draftInput.outcome,
          agent_name: 'fundraiser-helper',
        },
      }),
    );

    expect(refused).toContain('Goals are turned off on this server');
    expect([...store.goals.values()]).toHaveLength(0);
  });

  it('refuses request_goal_check with an error and no new cycle while GOALS_ENABLED is off', async () => {
    const { store, agents, skills, tools } = setup();
    const service = createGoalService({ store, agentStore: agents, skillStore: skills, now: () => FIXED_NOW });
    const draft = await service.createDraft(ownerActor(), fundraiserDraft());

    configuration.GOALS_ENABLED = false;
    const refused = toolText(
      await tools.callTool({ name: 'request_goal_check', arguments: { goal: draft.goal.goal_id } }),
    );

    expect(refused).toContain('Goals are turned off on this server');
    expect([...store.cycles.values()]).toHaveLength(0);
  });

  it('makes a draft from a conversation and leaves activation to the owner', async () => {
    const { store, tools } = setup();
    const draftInput = fundraiserDraft();
    const created = toolText(
      await tools.callTool({
        name: 'create_goal',
        arguments: {
          title: draftInput.title,
          outcome: draftInput.outcome,
          success_criteria: draftInput.success_criteria,
          target_at: draftInput.target_at,
          timezone: draftInput.timezone,
          agent_name: 'fundraiser-helper',
          selected_sources: draftInput.selected_sources,
          steps: draftInput.steps.map(step => ({
            description: step.description,
            acceptance_criteria: step.acceptance_criteria,
            ...(step.depends_on_indexes === undefined ? {} : { depends_on_indexes: step.depends_on_indexes }),
            ...(step.source_refs === undefined ? {} : { source_refs: step.source_refs }),
          })),
        },
      }),
    );
    expect(created).toContain('draft');
    const goals = [...store.goals.values()];
    expect(goals).toHaveLength(1);
    expect(goals[0]?.lifecycle).toBe('draft');

    const listed = toolText(await tools.callTool({ name: 'list_goals', arguments: {} }));
    expect(listed).toContain('Community fundraiser');

    const fetched = toolText(await tools.callTool({ name: 'get_goal', arguments: { goal: 'Community fundraiser' } }));
    expect(fetched).toContain('Confirm the venue');
  });

  it('runs a check from chat once the goal is active, and refuses while it is a draft', async () => {
    const { store, agents, skills, tools } = setup();
    const service = createGoalService({ store, agentStore: agents, skillStore: skills, now: () => FIXED_NOW });
    const actor = ownerActor();
    const draft = await service.createDraft(actor, fundraiserDraft());

    const refused = toolText(
      await tools.callTool({ name: 'request_goal_check', arguments: { goal: draft.goal.goal_id } }),
    );
    expect(refused).toContain('Activate it before asking for a check');

    const preview = await service.previewActivation(actor, draft.goal.goal_id);
    await service.activate(actor, draft.goal.goal_id, {
      expected_revision: preview.goal.revision,
      setup_digest: preview.setup.digest,
    });

    // The chat check reads the goal's space sources through the space store. The
    // fixture spaces are absent here, so the check could read nothing at all:
    // it finishes as failed with the reason, rather than claiming nothing
    // changed when it never looked.
    const checked: unknown = JSON.parse(
      toolText(await tools.callTool({ name: 'request_goal_check', arguments: { goal: draft.goal.goal_id } })),
    );
    expect(checked).toMatchObject({ outcome: 'failed', unread_sources: ['Venue letter', 'Catering quote'] });
    const cycles = [...store.cycles.values()];
    expect(cycles).toHaveLength(1);
    expect(cycles[0]?.outcome).toBe('failed');
  });
});
