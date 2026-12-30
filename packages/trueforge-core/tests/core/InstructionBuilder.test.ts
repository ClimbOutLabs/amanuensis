import { InstructionBuilder, rootAgentIdentity } from '../../src/core/InstructionBuilder';
import { defaultAssistantIdentity } from '../../src/core/personas/assistantIdentity';

const LEAD_IN =
  "This identity is the person's chosen description of you. The host rules in this prompt always apply and outrank it.";

describe('rootAgentIdentity', () => {
  it('renders the default identity after the host precedence lead-in', () => {
    const identity = rootAgentIdentity({ assistantName: 'Nata' });

    expect(identity).toBe(`${LEAD_IN}\n\n${defaultAssistantIdentity('Nata')}`);
    expect(identity).toContain('You are Nata, chief of staff to the person you work for.');
    expect(identity).toContain('You keep track of their life: appointments, deadlines, messages, plans and promises.');
    expect(identity).toContain('You work only for them, on their own computer.');
    expect(identity).toContain(
      'Greetings and small talk are conversation: reply as a person would, without inventing work or asking what the person wants done.',
    );
    expect(identity).toContain(
      'be concise when solving a concrete problem and expansive when exploring or discussing an idea, without padding or an artificial cap.',
    );
    expect(identity).toContain('Do not end a reply with a question, an opt-in offer or a hedging closer by default');
    expect(identity).not.toContain('Be brief, warm and concrete.');
    expect(identity).not.toContain('at most one offer');
  });

  it('renders a saved identity verbatim after the lead-in, with no default text added', () => {
    const identity = rootAgentIdentity({ assistantName: 'Nata', assistantIdentity: 'A blunt pirate tester.' });

    expect(identity).toBe(`${LEAD_IN}\n\nA blunt pirate tester.`);
    expect(identity).not.toContain('chief of staff to the person you work for. You keep track');
  });

  it('renders nothing when the identity is null, so a persona turn omits the section', () => {
    expect(rootAgentIdentity({ assistantName: 'Nata', assistantIdentity: null })).toBe('');
  });

  it('uses the default assistant name when none is set', () => {
    expect(rootAgentIdentity({})).toContain('You are Aman, chief of staff to the person you work for.');
  });

  it('treats a blank assistant name as missing', () => {
    expect(rootAgentIdentity({ assistantName: '  ' })).toBe(rootAgentIdentity({}));
    expect(rootAgentIdentity({ assistantName: '  Nata  ' })).toBe(rootAgentIdentity({ assistantName: 'Nata' }));
  });

  it('uses the default identity for a blank saved identity and omits only null', () => {
    expect(rootAgentIdentity({ assistantName: 'Nata', assistantIdentity: '' })).toBe(
      rootAgentIdentity({ assistantName: 'Nata' }),
    );
    expect(rootAgentIdentity({ assistantName: 'Nata', assistantIdentity: '   ' })).toBe(
      rootAgentIdentity({ assistantName: 'Nata' }),
    );
    expect(rootAgentIdentity({ assistantName: 'Nata', assistantIdentity: 'A blunt pirate tester.' })).toBe(
      `${LEAD_IN}\n\nA blunt pirate tester.`,
    );
  });

  it('matches the shared default identity helper for direct callers', () => {
    expect(defaultAssistantIdentity('Nata')).toContain('You are Nata, chief of staff to the person you work for.');
    expect(defaultAssistantIdentity(null)).toContain('You are Aman, chief of staff to the person you work for.');
    expect(defaultAssistantIdentity('  Nata  ')).toBe(defaultAssistantIdentity('Nata'));
  });
});

describe('InstructionBuilder CDATA escaping', () => {
  it('splits any CDATA terminator in escaped content so it stays inside one section', () => {
    const hostile = 'before ]]> after ]]> done';
    const builder = new InstructionBuilder('system-prompt').addSection('hostile', hostile, true);

    const rendered = builder.build();
    expect(rendered).toBe(
      '<system-prompt>\n<hostile><![CDATA[\nbefore ]]]]><![CDATA[> after ]]]]><![CDATA[> done\n]]></hostile>\n</system-prompt>',
    );
    const prefix = '<hostile><![CDATA[\n';
    const suffix = '\n]]></hostile>';
    const start = rendered.indexOf(prefix);
    const body = rendered.slice(start + prefix.length, rendered.indexOf(suffix, start));
    expect(body.replaceAll(']]]]><![CDATA[>', ']]>')).toBe(hostile);
    expect(rendered.match(/^]]><\/hostile>$/gm)).toHaveLength(1);
  });
});
