import {
  EventType,
  personTypedText,
  turnReadOutsideText,
  type ContextMessage,
  type ToolCallResult,
} from '@truefoundry/trueforge-core/core';
import { MEMORY_PAGES_SERVER_ID } from '@truefoundry/trueforge-core/core/memory/pagesToolContract';
import { z } from 'zod';

import { FactMarkerSchema } from './memoryNotes';

const ReadReceiptSchema = z.object({
  schema_version: z.literal(EventType.TOOL_RESPONSE_V2),
  outcome: z.object({
    disposition: z.literal('executed_ok'),
    screen: z.object({ action: z.literal('admitted') }).optional(),
  }),
  result: z.string(),
});

/**
 * Whether a container holds the claim as one whole line, or as one whole sentence of a line. A leading list
 * dash is not part of the words, so a line shown with its dash still counts.
 */
function holdsExactPart({ container, text }: { container: string; text: string }): boolean {
  const wanted = text.trim();
  if (wanted === '') {
    return false;
  }
  for (const rawLine of container.split(/\r?\n/u)) {
    const line = rawLine.trim().replace(/^-\s+/u, '');
    if (line === wanted) {
      return true;
    }
    for (const sentence of line.split(/(?<=[.!?])\s+/u)) {
      if (sentence === wanted) {
        return true;
      }
    }
  }
  return false;
}

const ShownToolTextSchema = z.object({
  schema_version: z.literal(EventType.TOOL_RESPONSE_V2),
  outcome: z.object({ disposition: z.literal('executed_ok') }),
  result: z.string(),
});

/**
 * The text a tool message put before the model: the result inside its response envelope, or the plain
 * text itself when the message carries no envelope. A response envelope that did not run cleanly, or
 * whose result is not text, put no readable words before the model and yields nothing. A plain message
 * that reports an error is a failed read, not a read: its words ground nothing, however they are phrased
 * after the error. A plain message carries no success signal of its own, so it can ground words but can
 * never earn the receipt that only a host-verified read earns.
 */
function shownToolText(content: string): string | undefined {
  let decoded: unknown;
  try {
    decoded = JSON.parse(content);
  } catch {
    return content.trimStart().startsWith('Error') ? undefined : content;
  }
  if (typeof decoded !== 'object' || decoded === null || !('schema_version' in decoded)) {
    return content.trimStart().startsWith('Error') ? undefined : content;
  }
  if (decoded.schema_version !== EventType.TOOL_RESPONSE_V2) {
    return undefined;
  }
  const parsed = ShownToolTextSchema.safeParse(decoded);
  return parsed.success ? parsed.data.result : undefined;
}

/** Why the page tools must not write this turn. */
export type TurnReadReason = 'read_outside_text' | 'memory_holds_outside_text';

/**
 * Remembers, for one turn, whether outside text has reached the model, so the page tools can refuse. Two things
 * count: text read before the call being made now (told the context before every model step, so a call is
 * judged on what the model had seen when it wrote it), and a memory block that holds recalled text which is not
 * the person's own words. Once either is true it stays true, even if a later summary drops the evidence. Until
 * the first look at the context, the turn counts as read. The watch also keeps the reads themselves, each with
 * the call that produced it, so a claim saved as read content must be grounded in the words of one specific
 * read and never in the bare fact that a read happened.
 */
export class TurnReadWatch {
  #seen = false;
  #read = true;
  #blockHoldsOutside = false;
  #personText = '';
  #reads: { id: string; text: string; verified: boolean }[] = [];
  #blockTexts: string[] = [];

  readonly #results = new Map<string, string>();
  readonly #visible = new Map<string, string>();

  observeResults(results: ToolCallResult[]): void {
    for (const result of results) {
      const id = result.message.tool_call_id;
      const info = result.toolCallInfo;
      if (
        this.#results.size >= 40 ||
        result.rawContent.length > 32_000 ||
        result.failure ||
        result.disposition !== 'executed_ok' ||
        info?.type !== 'mcp' ||
        info.effect !== 'inspect' ||
        info.mcp_server_id === MEMORY_PAGES_SERVER_ID ||
        info.mcp_server_name === MEMORY_PAGES_SERVER_ID ||
        !FactMarkerSchema.shape.receipt.safeParse(id).success
      ) {
        continue;
      }
      this.#results.set(id, result.rawContent);
    }
  }

  /** The same whole line must have reached the model and have come from the successful provider read. */
  sourceForUpdate(input: { text: string; subject: string }): string | undefined {
    const words = input.text
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter(Boolean);
    const subject = input.subject
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter(Boolean);
    if (
      subject.length === 0 ||
      !words.some((_, start) => subject.every((word, offset) => words[start + offset] === word))
    ) {
      return undefined;
    }
    for (const [id, text] of this.#visible) {
      if (text.split(/\r?\n/).some(line => line.trim() === input.text)) {
        return id;
      }
    }
    return undefined;
  }

  observe(context: readonly ContextMessage[]): void {
    this.#visible.clear();
    for (const message of context) {
      if (!('role' in message) || message.role !== 'tool') {
        continue;
      }
      const raw = this.#results.get(message.tool_call_id);
      if (raw === undefined || message.content.length > 200_000) {
        continue;
      }
      let decoded: unknown;
      try {
        decoded = JSON.parse(message.content);
      } catch {
        continue;
      }
      const receipt = ReadReceiptSchema.safeParse(decoded);
      if (receipt.success && receipt.data.result === raw) {
        this.#visible.set(message.tool_call_id, raw);
      }
    }
    // The reads whose words reached the model, each kept with the call that produced it. A read counts
    // only when its own copy of the text is here: the receipt-verified copy where one exists, else the
    // text its own message put before the model. The page tools' own answers are not reads.
    const pageCalls = new Set<string>();
    for (const message of context) {
      if (!('role' in message) || message.role !== 'assistant') {
        continue;
      }
      for (const call of message.tool_calls ?? []) {
        if (
          call.tool_info.type === 'mcp' &&
          (call.tool_info.mcp_server_id === MEMORY_PAGES_SERVER_ID ||
            call.tool_info.mcp_server_name === MEMORY_PAGES_SERVER_ID)
        ) {
          pageCalls.add(call.id);
        }
      }
    }
    const reads: { id: string; text: string; verified: boolean }[] = [];
    for (const [id, text] of this.#visible) {
      reads.push({ id, text, verified: true });
    }
    for (const message of context) {
      if (!('role' in message) || message.role !== 'tool' || typeof message.content !== 'string') {
        continue;
      }
      if (this.#visible.has(message.tool_call_id) || pageCalls.has(message.tool_call_id)) {
        continue;
      }
      const text = shownToolText(message.content);
      if (text !== undefined) {
        reads.push({ id: message.tool_call_id, text, verified: false });
      }
    }
    this.#reads = reads;
    const read = turnReadOutsideText(context);
    this.#read = this.#seen ? this.#read || read : read;
    this.#seen = true;
    this.#personText = personTypedText(context);
  }

  /** What the person typed in the message this turn answers; empty until the first look at the context. */
  get personText(): string {
    return this.#personText;
  }

  /**
   * The read that holds these exact words, when one does. The words must be one whole line, or one whole
   * sentence of a line, of that read, so support rests on the read's own words. Only a read the host
   * verified, whose own result it matched against the words the model was shown, keeps its call as the
   * receipt: a call id on its own, on a message with no success signal, earns no receipt. A line the
   * memory block showed supports the words without a receipt, because the block is not a read the turn
   * made. Words the assistant itself wrote, in a reply or in a note it kept, are never a read and never
   * reach this watch as one, so they support nothing here.
   */
  sourceFromRead({ text }: { text: string }): { receipt: string | undefined } | undefined {
    for (const read of this.#reads) {
      if (holdsExactPart({ container: read.text, text })) {
        return {
          receipt: read.verified && FactMarkerSchema.shape.receipt.safeParse(read.id).success ? read.id : undefined,
        };
      }
    }
    for (const blockText of this.#blockTexts) {
      if (holdsExactPart({ container: blockText, text })) {
        return { receipt: undefined };
      }
    }
    return undefined;
  }

  /**
   * Notes a memory block shown to the model. Only the outside lines the block's caller vouches for as
   * words read from a source are kept, so a claim can later be grounded in those lines and in nothing
   * else the block merely existing might suggest. A note the assistant kept is never passed here: it is
   * the assistant's own words, not something read.
   */
  noteBlock({ holdsOutsideText, readTexts }: { holdsOutsideText: boolean; readTexts?: readonly string[] }): void {
    this.#blockHoldsOutside ||= holdsOutsideText;
    this.#blockTexts.push(...(readTexts ?? []));
  }

  /** Why writing is off, or undefined when the turn holds only the person's own words. */
  get reason(): TurnReadReason | undefined {
    if (this.#read) {
      return 'read_outside_text';
    }
    return this.#blockHoldsOutside ? 'memory_holds_outside_text' : undefined;
  }
}
