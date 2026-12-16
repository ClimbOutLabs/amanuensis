import type { ContextMessage } from '../../core/runtime/AgentThread.types';
import { EventType, type PersistedTurnEvent } from '../schemas/events';
import { SessionStoreInvariantError } from './SessionStoreErrors';

function isFinalAnswerEvent(event: PersistedTurnEvent, threadId: string): boolean {
  return (
    event.type === EventType.MODEL_MESSAGE &&
    event.thread_id === threadId &&
    (event.tool_calls === undefined || event.tool_calls.length === 0)
  );
}

/**
 * The final answer for `threadId` among `events`, or undefined when the batch
 * carries none. A model message with no tool calls is the answer a turn
 * commits to; a model message carrying tool calls is an intermediate step.
 * Shared by every store backend and by the turn worker's routing, so all of
 * them agree on what counts as a final.
 */
export function findFinalAnswerEvent(
  events: readonly PersistedTurnEvent[],
  threadId: string,
): PersistedTurnEvent | undefined {
  return events.find(event => isFinalAnswerEvent(event, threadId));
}

/**
 * The one final answer a commitThreadAnswer batch carries for the thread.
 * A commit accepts exactly one answer, so a batch carrying none, or more
 * than one, is an invariant violation and the store writes nothing for it.
 * Selecting the first final and writing the whole batch would persist every
 * final in it. Shared by every store backend so the rule cannot drift.
 */
export function requireSingleFinalAnswerEvent(
  events: readonly PersistedTurnEvent[],
  keys: { turn_id: string; thread_id: string },
): PersistedTurnEvent {
  const finals = events.filter(event => isFinalAnswerEvent(event, keys.thread_id));
  const [first, second] = finals;
  if (first === undefined) {
    throw new SessionStoreInvariantError(
      `commitThreadAnswer for turn ${keys.turn_id} carries no final answer for thread ${keys.thread_id}`,
    );
  }
  if (second !== undefined) {
    throw new SessionStoreInvariantError(
      `commitThreadAnswer for turn ${keys.turn_id} carries more than one final answer for thread ${keys.thread_id}`,
    );
  }
  return first;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return isRecord(value) ? value : undefined;
}

/**
 * The comparable form of an answer's content. The answer event is built from
 * the stored assistant message, and building it drops empty or missing
 * content, so those forms all compare as no content.
 */
function answerContentKey(carrier: unknown): string {
  const record = asRecord(carrier);
  if (record === undefined) {
    return canonicalJson(null);
  }
  const content: unknown = record['content'];
  if (content === undefined || content === null || content === '') {
    return canonicalJson(null);
  }
  return canonicalJson(content);
}

/** Machine citation markers the model echoes next to claims drawn from an injected passage. */
const CITATION_MARKER_PATTERN = /⟦src:\d+⟧/g;

/**
 * One answer text in its canonical durable form: citation markers removed,
 * and the whitespace their removal leaves at a line end trimmed. Markers are
 * host bookkeeping, never answer prose, so this is the form of the answer
 * the durable context is expected to hold when the host sanitizes assistant
 * text on its way in.
 */
function durableAnswerText(text: string): string {
  return text
    .replace(CITATION_MARKER_PATTERN, '')
    .split('\n')
    .map(line => line.trimEnd())
    .join('\n')
    .trimEnd();
}

/** An answer's content reduced to its canonical durable form; non-text parts pass through. */
function durableAnswerContent(content: unknown): unknown {
  if (typeof content === 'string') {
    return durableAnswerText(content);
  }
  if (Array.isArray(content)) {
    return content.map((part: unknown) => {
      const record = asRecord(part);
      const text: unknown = record?.['text'];
      if (record?.['type'] !== 'text' || typeof text !== 'string') {
        return part;
      }
      return { ...record, text: durableAnswerText(text) };
    });
  }
  return content;
}

/** The comparable form of an answer's canonical durable form. */
function durableAnswerContentKey(carrier: unknown): string {
  const record = asRecord(carrier);
  if (record === undefined) {
    return canonicalJson(null);
  }
  const content = durableAnswerContent(record['content']);
  if (content === undefined || content === null || content === '') {
    return canonicalJson(null);
  }
  return canonicalJson(content);
}

/**
 * The stored context a commit carries must agree with its accepted answer.
 * The context may carry at most one assistant answer message, and when it
 * carries one, that message must be the answer in the events: same content,
 * and no tool calls, because a message carrying tool calls is an
 * intermediate step, not a final answer.
 *
 * The one exception is the host's own sanitization of the answer on its way
 * into the durable context. A stored message agrees with the answer when it
 * is the answer itself, the answer's canonical durable form (citation
 * markers removed, line ends trimmed), or the durable form the caller
 * declares in `durable_answer_content` when its sanitizer produced a form
 * beyond the canonical one. A stored message matching none of those forms
 * means the stored history would tell a different story than the accepted
 * answer, so the commit is an invariant violation and the store writes
 * nothing for it.
 * Other messages in the context, such as tool results, are not answers and
 * are stored as they are. A context carrying no assistant message at all
 * stores no answer, so there is nothing for the event to disagree with.
 * Shared by every store backend so the rule cannot drift.
 */
export function requireContextAgreesWithFinalAnswer(
  context: readonly ContextMessage[],
  answer: PersistedTurnEvent,
  keys: { turn_id: string; thread_id: string; durable_answer_content: unknown },
): void {
  const storedAnswers = context.flatMap(message => {
    const record = asRecord(message);
    return record?.['role'] === 'assistant' ? [record] : [];
  });
  const [storedAnswer, extraAnswer] = storedAnswers;
  if (extraAnswer !== undefined) {
    throw new SessionStoreInvariantError(
      `commitThreadAnswer for turn ${keys.turn_id} carries more than one assistant answer in its stored context for thread ${keys.thread_id}`,
    );
  }
  if (storedAnswer === undefined) {
    return;
  }
  const toolCalls: unknown = storedAnswer['tool_calls'];
  const storedKey = answerContentKey(storedAnswer);
  const agrees =
    storedKey === answerContentKey(answer) ||
    storedKey === durableAnswerContentKey(answer) ||
    (keys.durable_answer_content !== null &&
      keys.durable_answer_content !== undefined &&
      storedKey === answerContentKey({ content: keys.durable_answer_content }));
  if ((Array.isArray(toolCalls) && toolCalls.length > 0) || !agrees) {
    throw new SessionStoreInvariantError(
      `commitThreadAnswer for turn ${keys.turn_id} carries a stored context answer that does not match its final answer for thread ${keys.thread_id}`,
    );
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sortForCanonicalJson(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(item => (item === undefined ? null : sortForCanonicalJson(item)));
  }
  if (isRecord(value)) {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      const field = value[key];
      if (field !== undefined) {
        sorted[key] = sortForCanonicalJson(field);
      }
    }
    return sorted;
  }
  return value;
}

/**
 * Canonical JSON encoding of a value: object keys sorted at every depth, with
 * JSON semantics for undefined (object fields drop out, array entries become
 * null). Two encodings of the same value produce the same string.
 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortForCanonicalJson(value));
}

/** True when two persisted events carry the same content, key order aside. */
export function turnEventsEqual(a: PersistedTurnEvent, b: PersistedTurnEvent): boolean {
  return canonicalJson(a) === canonicalJson(b);
}
