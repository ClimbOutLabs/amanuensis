/**
 * Builds a structured XML system prompt as a tree of named sections.
 *
 * Each node is an XML section (e.g. `<sandbox>`) that can contain
 * plain text and/or nested sections. Children are always rendered
 * in insertion order.
 *
 * @example
 * // Creating nested and sibling sections:
 *
 * const root = InstructionBuilder.createSystemPrompt(rootAgentIdentity({ assistantName: 'Nata' }));
 *
 * // Add a leaf section (tag + text, no further nesting)
 * root.addSection('rules', 'Follow these rules...');
 *
 * // Add raw text without a wrapping tag
 * root.addContent('Some standalone text');
 *
 * // Begin a section you want to nest into — returns the child builder
 * const capabilities = root.beginSection('capabilities');
 * capabilities.addSection('tool-a', 'Tool A instructions');
 * capabilities.addSection('tool-b', 'Tool B instructions');
 *
 * // Nest deeper — beginSection on a child
 * const sandbox = capabilities.beginSection('sandbox');
 * sandbox.addContent('Sandbox overview');
 * sandbox.addSection('skill', 'Skill details');
 *
 * // Back to root level — just use the root reference again
 * root.addSection('user-instructions', userInput, true); // escapeContent = true
 *
 * console.log(root.build());
 *
 * // Output:
 * // <system-prompt>
 * //   <agent-identity>...</agent-identity>
 * //   <rules>Follow these rules...</rules>
 * //   Some standalone text
 * //   <capabilities>
 * //     <tool-a>Tool A instructions</tool-a>
 * //     <tool-b>Tool B instructions</tool-b>
 * //     <sandbox>
 * //       Sandbox overview
 * //       <skill>Skill details</skill>
 * //     </sandbox>
 * //   </capabilities>
 * //   <user-instructions><![CDATA[...]]></user-instructions>
 * // </system-prompt>
 */

import { defaultAssistantIdentity } from './personas/assistantIdentity';

/** Names for a root identity. Missing, null or blank values use the fallbacks on `rootAgentIdentity`. */
export interface RootAgentNames {
  assistantName?: string | null | undefined;
  /**
   * The effective assistant identity text from Personalization. `undefined` or a blank string
   * uses the default identity for direct callers, `null` omits the root identity section (a
   * persona turn), and a non-blank string renders verbatim after the host precedence lead-in.
   */
  assistantIdentity?: string | null | undefined;
  /**
   * The name the person asked to be called by, such as a preferred name. Sent in the per-reply
   * block, never in the static identity, so the static prefix does not change between people.
   */
  personName?: string | null | undefined;
}

const IDENTITY_PRECEDENCE_LEAD_IN =
  "This identity is the person's chosen description of you. The host rules in this prompt always apply and outrank it.";

/**
 * The static identity of the root assistant: the host precedence lead-in followed by the effective
 * identity text. It names only the assistant: the person's name goes in the per-reply block, so this
 * text is identical for every person and never changes between replies.
 */
export function rootAgentIdentity({ assistantName, assistantIdentity }: RootAgentNames): string {
  if (assistantIdentity === null) {
    return '';
  }
  const effective =
    assistantIdentity === undefined || assistantIdentity.trim() === ''
      ? defaultAssistantIdentity(assistantName)
      : assistantIdentity;
  return `${IDENTITY_PRECEDENCE_LEAD_IN}\n\n${effective}`;
}

export class InstructionBuilder {
  /** The XML tag name for this section node. */
  private currentTag: string;
  private escapeContent: boolean;
  private children: (string | InstructionBuilder)[] = [];

  constructor(currentTag: string, escapeContent = false) {
    this.currentTag = currentTag;
    this.escapeContent = escapeContent;
  }

  /** Creates the root `<system-prompt>` node with the given identity in `<agent-identity>`. */
  static createSystemPrompt(identity: string, options?: { escapeIdentity?: boolean | undefined }): InstructionBuilder {
    const builder = new InstructionBuilder('system-prompt');
    builder.addSection('agent-identity', identity, options?.escapeIdentity ?? false);
    return builder;
  }

  /** Adds raw text (no wrapping tag) to this section. Empty strings are ignored. */
  addContent(content: string): this {
    const trimmed = content.trim();
    if (trimmed) {
      this.children.push(trimmed);
    }
    return this;
  }

  /**
   * Adds a leaf section: `<tag>content</tag>`. Empty content is ignored.
   * Set escapeContent = true to wrap content in CDATA (for arbitrary/untrusted text).
   */
  addSection(tag: string, content: string, escapeContent = false): this {
    const trimmed = content.trim();
    if (!trimmed) {
      return this;
    }
    const child = new InstructionBuilder(tag, escapeContent);
    child.children.push(trimmed);
    this.children.push(child);
    return this;
  }

  /** Creates a nested section and returns it so you can add children to it. */
  beginSection(tag: string): InstructionBuilder {
    const child = new InstructionBuilder(tag);
    this.children.push(child);
    return child;
  }

  /** Recursively renders the tree into an XML string. Empty sections are skipped. */
  build(): string {
    const inner: string[] = [];
    for (const child of this.children) {
      if (typeof child === 'string') {
        inner.push(child);
      } else {
        const output = child.build();
        if (output) {
          inner.push(output);
        }
      }
    }

    if (inner.length === 0) {
      return '';
    }

    const body = inner.join('\n\n');
    if (this.escapeContent) {
      // Split any CDATA terminator so untrusted text cannot close the section, even if a
      // direct caller bypasses the schema that rejects `]]>`.
      const cdata = body.replaceAll(']]>', ']]]]><![CDATA[>');
      return `<${this.currentTag}><![CDATA[\n${cdata}\n]]></${this.currentTag}>`;
    }
    return `<${this.currentTag}>\n${body}\n</${this.currentTag}>`;
  }
}
