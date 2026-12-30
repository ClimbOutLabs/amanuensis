import type { PromptReport } from '@truefoundry/trueforge-core/core';
import {
  measurePersonalInstance,
  PERSONAL_INSTANCE_NAMES,
  PROMPT_REPORT_TURN_NAMES,
  type PersonalInstanceName,
} from '../../../../src/runtime/promptReport/personalInstance';

type Baseline = { total: number; rows: Record<string, number> };

/**
 * Measured 2026-12-29 from scratch for the assistant-prompt-layers change. Rows this PR changed:
 * no-task-no-tools is removed; operating-rules and conversation-tool-policy are added;
 * agent-identity now carries the host precedence lead-in plus the default (or saved) identity; and
 * the enclosing agent-capabilities row reflects those children. Tool rows and current-date were
 * also refreshed because the October baseline was stale, not because this PR changed them. Every
 * built-in tool is sent from the first call and bundle guidance is read on demand. The same on
 * every turn, since nothing the message says changes the request; the memory provider's tools are
 * not captured yet, so they are not counted. The 5% headroom was not widened.
 */
const BASELINE: Record<PersonalInstanceName, Baseline> = {
  personal: {
    total: 10420,
    rows: {
      'agent-identity': 273,
      'model-identity': 79,
      'agent-capabilities': 1180,
      'agent-capabilities/internal-messages': 59,
      'agent-capabilities/untrusted-tool-output': 104,
      'agent-capabilities/ability-boundaries': 137,
      'agent-capabilities/operating-rules': 202,
      'agent-capabilities/conversation-tool-policy': 214,
      'agent-capabilities/check-before-asking': 69,
      'agent-capabilities/plain-speech': 114,
      'agent-capabilities/tool-bundles': 176,
      'agent-capabilities/active-speaker-context': 91,
      'current-date': 49,
      ask_user_question: 261,
      load_bundle: 100,
      get_current_datetime: 104,
      create_document_report: 301,
      extract_document_text: 307,
      summarize_net_worth: 445,
      render_map: 223,
      render_places: 393,
      render_route: 294,
      get_openui_instructions: 101,
      apply_patch: 294,
      exec: 577,
      read_tool_result: 216,
      replace_text: 359,
      run_code: 521,
      write_file: 302,
      cancel_reminder: 87,
      create_schedule: 331,
      delete_schedule: 91,
      list_reminders: 56,
      list_schedules: 75,
      pause_schedule: 97,
      resume_schedule: 99,
      set_reminder: 291,
      create_space: 379,
      edit_space: 816,
      get_space: 165,
      list_blocks: 287,
      list_spaces: 129,
      move_space: 161,
      revert_space: 184,
      create_sub_agent: 269,
      usage_summary: 289,
      tavily_extract: 80,
      tavily_search: 155,
    },
  },

  'personal-with-google': {
    total: 11558,
    rows: {
      'agent-identity': 273,
      'model-identity': 79,
      'agent-capabilities': 1180,
      'agent-capabilities/internal-messages': 59,
      'agent-capabilities/untrusted-tool-output': 104,
      'agent-capabilities/ability-boundaries': 137,
      'agent-capabilities/operating-rules': 202,
      'agent-capabilities/conversation-tool-policy': 214,
      'agent-capabilities/check-before-asking': 69,
      'agent-capabilities/plain-speech': 114,
      'agent-capabilities/tool-bundles': 176,
      'agent-capabilities/active-speaker-context': 91,
      'current-date': 49,
      ask_user_question: 261,
      load_bundle: 100,
      get_current_datetime: 104,
      create_document_report: 301,
      extract_document_text: 307,
      summarize_net_worth: 445,
      get_draft: 75,
      get_thread: 116,
      list_drafts: 90,
      list_inbox_threads: 138,
      read_email: 81,
      get_event: 88,
      list_events: 438,
      google_setup_status: 112,
      render_map: 223,
      render_places: 393,
      render_route: 294,
      get_openui_instructions: 101,
      apply_patch: 294,
      exec: 577,
      read_tool_result: 216,
      replace_text: 359,
      run_code: 521,
      write_file: 302,
      cancel_reminder: 87,
      create_schedule: 331,
      delete_schedule: 91,
      list_reminders: 56,
      list_schedules: 75,
      pause_schedule: 97,
      resume_schedule: 99,
      set_reminder: 291,
      create_space: 379,
      edit_space: 816,
      get_space: 165,
      list_blocks: 287,
      list_spaces: 129,
      move_space: 161,
      revert_space: 184,
      create_sub_agent: 269,
      usage_summary: 289,
      tavily_extract: 80,
      tavily_search: 155,
    },
  },

  /**
   * Measured 2026-11-12: the personal setup before email is connected, so the offer to connect it
   * (its instruction and its two tools) is sent. Its own case, so growth in the offer text is caught.
   */
  'personal-with-connection-offer': {
    total: 11004,
    rows: {
      'agent-identity': 273,
      'model-identity': 79,
      'agent-capabilities': 1524,
      'agent-capabilities/internal-messages': 59,
      'agent-capabilities/untrusted-tool-output': 104,
      'agent-capabilities/ability-boundaries': 137,
      'agent-capabilities/operating-rules': 202,
      'agent-capabilities/conversation-tool-policy': 214,
      'agent-capabilities/check-before-asking': 69,
      'agent-capabilities/plain-speech': 114,
      'agent-capabilities/tool-bundles': 176,
      'agent-capabilities/active-speaker-context': 91,
      'current-date': 49,
      ask_user_question: 261,
      load_bundle: 100,
      connection_offer_status: 120,
      record_connection_offer_decline: 120,
      get_current_datetime: 104,
      create_document_report: 301,
      extract_document_text: 307,
      summarize_net_worth: 445,
      render_map: 223,
      render_places: 393,
      render_route: 294,
      get_openui_instructions: 101,
      apply_patch: 294,
      exec: 577,
      read_tool_result: 216,
      replace_text: 359,
      run_code: 521,
      write_file: 302,
      cancel_reminder: 87,
      create_schedule: 331,
      delete_schedule: 91,
      list_reminders: 56,
      list_schedules: 75,
      pause_schedule: 97,
      resume_schedule: 99,
      set_reminder: 291,
      create_space: 379,
      edit_space: 816,
      get_space: 165,
      list_blocks: 287,
      list_spaces: 129,
      move_space: 161,
      revert_space: 184,
      create_sub_agent: 269,
      usage_summary: 289,
      tavily_extract: 80,
      tavily_search: 155,
    },
  },

  'personal-no-sandbox': {
    total: 7167,
    rows: {
      'agent-identity': 273,
      'model-identity': 79,
      'agent-capabilities': 1249,
      'agent-capabilities/internal-messages': 59,
      'agent-capabilities/untrusted-tool-output': 104,
      'agent-capabilities/ability-boundaries': 137,
      'agent-capabilities/operating-rules': 202,
      'agent-capabilities/conversation-tool-policy': 214,
      'agent-capabilities/check-before-asking': 69,
      'agent-capabilities/plain-speech': 114,
      'agent-capabilities/sandbox-off': 101,
      'agent-capabilities/tool-bundles': 143,
      'agent-capabilities/active-speaker-context': 91,
      'current-date': 49,
      ask_user_question: 261,
      load_bundle: 100,
      get_current_datetime: 104,
      render_map: 223,
      render_places: 393,
      render_route: 294,
      get_openui_instructions: 101,
      cancel_reminder: 87,
      create_schedule: 331,
      delete_schedule: 91,
      list_reminders: 56,
      list_schedules: 75,
      pause_schedule: 97,
      resume_schedule: 99,
      set_reminder: 291,
      create_space: 379,
      edit_space: 816,
      get_space: 165,
      list_blocks: 287,
      list_spaces: 129,
      move_space: 161,
      revert_space: 184,
      create_sub_agent: 269,
      usage_summary: 289,
      tavily_extract: 80,
      tavily_search: 155,
    },
  },

  'personal-no-server-sandbox': {
    total: 7215,
    rows: {
      'agent-identity': 273,
      'model-identity': 79,
      'agent-capabilities': 1297,
      'agent-capabilities/internal-messages': 59,
      'agent-capabilities/untrusted-tool-output': 104,
      'agent-capabilities/ability-boundaries': 137,
      'agent-capabilities/operating-rules': 202,
      'agent-capabilities/conversation-tool-policy': 214,
      'agent-capabilities/check-before-asking': 69,
      'agent-capabilities/plain-speech': 114,
      'agent-capabilities/no-sandbox': 149,
      'agent-capabilities/tool-bundles': 143,
      'agent-capabilities/active-speaker-context': 91,
      'current-date': 49,
      ask_user_question: 261,
      load_bundle: 100,
      get_current_datetime: 104,
      render_map: 223,
      render_places: 393,
      render_route: 294,
      get_openui_instructions: 101,
      cancel_reminder: 87,
      create_schedule: 331,
      delete_schedule: 91,
      list_reminders: 56,
      list_schedules: 75,
      pause_schedule: 97,
      resume_schedule: 99,
      set_reminder: 291,
      create_space: 379,
      edit_space: 816,
      get_space: 165,
      list_blocks: 287,
      list_spaces: 129,
      move_space: 161,
      revert_space: 184,
      create_sub_agent: 269,
      usage_summary: 289,
      tavily_extract: 80,
      tavily_search: 155,
    },
  },
};
/** Most tokens the bundle index section may take in any setup. */
const BUNDLE_INDEX_BUDGET = 300;

/** Fail when a setup grows past the baseline by more than this share. */
const HEADROOM = 0.05;

const CASES = PERSONAL_INSTANCE_NAMES.flatMap(name => PROMPT_REPORT_TURN_NAMES.map(turn => ({ name, turn })));

function rowsOf(report: PromptReport): Record<string, number> {
  return Object.fromEntries([...report.sections, ...report.tools].map(row => [row.name, row.tokens]));
}

/** Names of rows that are new or larger than in the baseline, with the change in tokens. */
function growth(baseline: Baseline, report: PromptReport): string[] {
  const before = baseline.rows;
  return Object.entries(rowsOf(report))
    .filter(([row, tokens]) => tokens > (before[row] ?? 0))
    .map(([row, tokens]) => `${row} (${before[row] === undefined ? 'new' : `+${tokens - before[row]}`})`);
}

describe('personal instance prompt budget', () => {
  it.each(CASES)('keeps $name on a $turn turn within the budget', async ({ name, turn }) => {
    const report = await measurePersonalInstance({ name, turn });
    const baseline = BASELINE[name];
    const budget = Math.ceil(baseline.total * (1 + HEADROOM));
    if (report.totalTokens > budget) {
      const changed = growth(baseline, report).join(', ') || 'none found; a row was removed or the total changed';
      throw new Error(
        `The ${name} setup now sends ${report.totalTokens} tokens on a ${turn} turn, over its budget of ${budget} ` +
          `(baseline ${baseline.total} plus 5%). Rows that grew: ${changed}. ` +
          'Next: shorten the instruction text or tool description that grew, or move guidance into its bundle. ' +
          'If the growth is intended, update BASELINE in this file in the same change and say why in the pull request.',
      );
    }
    expect(report.totalTokens).toBeLessThanOrEqual(budget);
  });

  it.each(PERSONAL_INSTANCE_NAMES)('sends %s the same prompt and tools on every turn', async name => {
    const reports = await Promise.all(PROMPT_REPORT_TURN_NAMES.map(turn => measurePersonalInstance({ name, turn })));
    const shapes = reports.map(report => JSON.stringify(rowsOf(report)));
    expect(new Set(shapes).size).toBe(1);
  });

  it.each(PERSONAL_INSTANCE_NAMES)('keeps the bundle index of %s within its budget', async name => {
    const report = await measurePersonalInstance({ name, turn: 'core-only' });
    const index = report.sections.find(row => row.name === 'agent-capabilities/tool-bundles');
    expect(index?.tokens).toBeGreaterThan(0);
    expect(index?.tokens).toBeLessThanOrEqual(BUNDLE_INDEX_BUDGET);
  });
});

/** Each sandbox-backed section and the tools it describes; with the sandbox off, neither may be sent. */
const SANDBOX_SECTIONS: Record<string, string[]> = {
  'agent-capabilities/sandbox': ['exec', 'run_code', 'apply_patch', 'replace_text', 'write_file'],
  'agent-capabilities/sandbox/repository-work': ['exec', 'apply_patch', 'replace_text', 'write_file'],
  'agent-capabilities/sandbox/sandbox-schema-infer': ['exec'],
  'agent-capabilities/sandbox/sandbox-file-uploads': ['exec'],
  'agent-capabilities/documents': ['create_document_report', 'extract_document_text', 'summarize_net_worth'],
};

describe('system prompt sections follow the tools a chat has', () => {
  it('sends the connection offer only in the setup where nothing is connected yet', async () => {
    const offer = await measurePersonalInstance({ name: 'personal-with-connection-offer', turn: 'core-only' });
    const personal = await measurePersonalInstance({ name: 'personal', turn: 'core-only' });
    const offerTools = ['connection_offer_status', 'record_connection_offer_decline'];
    expect(offer.tools.map(row => row.name)).toEqual(expect.arrayContaining(offerTools));
    expect(personal.tools.some(row => offerTools.includes(row.name))).toBe(false);
  });

  it.each(PERSONAL_INSTANCE_NAMES)('sends %s no email-password row when no Email connector is set up', async name => {
    const report = await measurePersonalInstance({ name, turn: 'core-only' });
    expect(report.sections.map(row => row.name)).not.toContain('agent-capabilities/email-passwords');
  });

  it.each(PERSONAL_INSTANCE_NAMES)(
    'sends %s no calendar-password row when no Calendar connector is set up',
    async name => {
      const report = await measurePersonalInstance({ name, turn: 'core-only' });
      expect(report.sections.map(row => row.name)).not.toContain('agent-capabilities/calendar-passwords');
    },
  );

  it('sends the sandbox-off line, and no sandbox tools, when the sandbox is off for the chat', async () => {
    const on = await measurePersonalInstance({ name: 'personal', turn: 'core-only' });
    const off = await measurePersonalInstance({ name: 'personal-no-sandbox', turn: 'core-only' });
    const onSections = new Set(on.sections.map(row => row.name));
    const offSections = new Set(off.sections.map(row => row.name));
    const offTools = new Set(off.tools.map(row => row.name));

    expect(offSections.has('agent-capabilities/sandbox-off')).toBe(true);
    expect(offSections.has('agent-capabilities/no-sandbox')).toBe(false);
    expect(onSections.has('agent-capabilities/sandbox-off')).toBe(false);
    for (const [section, tools] of Object.entries(SANDBOX_SECTIONS)) {
      expect(offSections.has(section)).toBe(false);
      expect(tools.some(tool => offTools.has(tool))).toBe(false);
    }
  });

  it('sends the no-sandbox line, and no sandbox tools, when the server has no sandbox', async () => {
    const report = await measurePersonalInstance({ name: 'personal-no-server-sandbox', turn: 'core-only' });
    const sections = new Set(report.sections.map(row => row.name));
    const tools = new Set(report.tools.map(row => row.name));

    expect(sections.has('agent-capabilities/no-sandbox')).toBe(true);
    expect(sections.has('agent-capabilities/sandbox-off')).toBe(false);
    for (const [section, sectionTools] of Object.entries(SANDBOX_SECTIONS)) {
      expect(sections.has(section)).toBe(false);
      expect(sectionTools.some(tool => tools.has(tool))).toBe(false);
    }
  });
});
