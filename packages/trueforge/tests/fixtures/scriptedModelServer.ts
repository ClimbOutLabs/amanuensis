/**
 * OpenAI-compatible chat-completions endpoint that answers from the prompt instead
 * of a model, so the approval tests exercise the real server path (VercelAILLM →
 * HTTP → tool call → approval gate) with a deterministic tool-calling "model".
 *
 * Contract: a user message containing `run:<tool>` produces a tool call against
 * the advertised tool whose name is `<tool>`; once its scripted sequence
 * is complete, the turn is closed with plain text. `run:call_tool` reaches a
 * deferred connector's tool: it targets `inert` unless the same message adds
 * `server:<name>`. A `text:<value>` in the same message sets the `text` argument of
 * a tool that takes one (default `inert`). The model never loads anything first: a tool the
 * request does not send is never called, so a test that needs it fails.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { FIND_PLACES_QUERY, GARDEN_URL, HARBOUR_ADDRESS, HARBOUR_URL, scriptedPlaces } from './groundedFinderFixtures';
import { INERT_MAILBOX, INERT_MAILBOX_TOOLS } from './inertMcpServer';

export const RUN_DIRECTIVE_PREFIX = 'run:';
export const SERVER_DIRECTIVE_PREFIX = 'server:';
export const TEXT_DIRECTIVE_PREFIX = 'text:';
const DEFAULT_TEXT_ARGUMENT = 'inert';
const DEFAULT_CALL_TOOL_SERVER = 'inert';
export const FINAL_TEXT = 'inert connector work is finished.';
/** What `run:create_persona` asks to add, so a test can check the card and the saved persona against it. */
export const SCRIPTED_PERSONA = {
  name: 'Travel planner',
  description: 'Plans trips and keeps the bookings in one place.',
  instructions: 'Help plan trips. Keep answers short and list what is booked and what is not.',
};
/** What `run:install_skill` asks to add: one of the starter skills, so nothing is looked up outside. */
export const SCRIPTED_SKILL = {
  name: 'algorithmic-art',
  url: 'https://github.com/anthropics/skills',
  path: 'skills/algorithmic-art',
};
/** What `run:create_schedule` asks to add. */
export const SCRIPTED_SCHEDULE = {
  name: 'friday-review',
  task: 'Tell me what I finished this week and what is still open.',
  repeat: 'weekly',
  days: ['friday'],
  time: '16:00',
  time_zone: 'Europe/London',
  connectors: [],
  skills: [],
};
/** What `run:draft_email` asks to save, so a test can check the card and the saved draft against it. */
export const SCRIPTED_DRAFT = {
  to: ['rui.costa@example.com'],
  subject: 'Lunch on Friday',
  body: 'Hi Rui, are you free for lunch on Friday at one?',
};
/** What `run:create_event` asks to add: half an hour, a week from now, so the event is never in the past. */
const EVENT_DAY = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
export const SCRIPTED_EVENT = {
  title: 'Dentist check-up',
  start: `${EVENT_DAY}T10:00`,
  end: `${EVENT_DAY}T10:30`,
  time_zone: 'Europe/Lisbon',
  location: '12 Mill Lane, Kelvinton',
};
/** Answers with the text of the last tool result instead of FINAL_TEXT, so a test can read what the tool returned. */
export const QUOTE_TOOL_RESULT_DIRECTIVE = 'quote_tool_result';
export const VERIFY_THEN_COMMIT_DIRECTIVE = 'verify_then_commit';
export const COMMIT_ONLY_DIRECTIVE = 'commit_only';
/** Calls the write tool, then `web_search` for `WEB_SEARCH_QUERY`, then answers. */
export const WRITE_THEN_SEARCH_DIRECTIVE = 'write_then_search';
export const WEB_SEARCH_QUERY = 'Lantern Row bakery';
/** Searches with Tavily, reads two result pages, then pins the places it found, then answers. */
export const FIND_PLACES_DIRECTIVE = 'find_places';
/**
 * Lists the inbox, then runs one web search for the text after `search:` (to the end of the line),
 * then maps the address the inbox names, then answers. Built for scheduled runs, which have no one to ask.
 */
export const BRIEF_DIRECTIVE = 'brief';
export const SEARCH_DIRECTIVE_PREFIX = 'search:';
/** Calls the unannotated connector tool three times in one model message, then answers. */
export const THREE_AT_ONCE_DIRECTIVE = 'three_at_once';
export const THREE_AT_ONCE_TEXTS = ['first', 'second', 'third'] as const;
/**
 * Searches the web for `WEB_SEARCH_QUERY`; once the search has answered, the model accepts the next
 * request, sends only an empty role heartbeat, and then never says anything.
 */
export const STALL_AFTER_TOOL_DIRECTIVE = 'stall_after_tool';
/** Searches the web like `STALL_AFTER_TOOL_DIRECTIVE`, then starts its answer and goes silent mid-sentence. */
export const STALL_MID_ANSWER_DIRECTIVE = 'stall_mid_answer';
export const STALLED_ANSWER_START = 'Here is what I found so far';
/** Starts the answer with `STALLED_ANSWER_START` right away, with no tool first, then never says more. */
export const STALL_AT_ONCE_DIRECTIVE = 'stall_at_once';
/**
 * Calls the write tool; once it has answered (a denial counts), the model thinks out loud a little at a
 * time and never finishes, the shape of a self-hosted model that thinks for minutes per step.
 */
export const THINK_AFTER_WRITE_DIRECTIVE = 'think_after_write';
const THINKING_CHUNK_INTERVAL_MS = 50;
/**
 * A question carrying this marker makes the knowledge relevance judge keep no
 * passage, so a library lookup for it is a near-miss.
 */
export const JUDGE_REJECT_MARKER = 'judge_reject';
const RELEVANCE_JUDGE_TAG = '<knowledge-relevance-judge';
/** The host's request to name a new chat after its first reply. */
const CHAT_TITLE_TAG = '<chat-title';

export interface ScriptedModelServer {
  /** Value for a `custom` model provider `base_url`. */
  baseUrl: string;
  /** Chat-completion requests served so far, oldest first. */
  requests: () => readonly ChatCompletionRequest[];
  /**
   * Sets what the model does next without the person's message saying it, so a test can tell the model's
   * words from the person's. `reply` is the next plain answer; `toolArguments` are the next tool call's arguments.
   * Each is used once.
   */
  next: (step: { reply?: string; toolArguments?: unknown }) => void;
  /**
   * Sets how the model answers the host's own requests, the ones that offer no tools, such as sorting a note
   * onto a memory page. The answer is used every time until it is cleared with `undefined`.
   */
  answerHostRequests: (answer: ((messages: readonly ChatMessage[]) => string | undefined) | undefined) => void;
  /** Thinking streams still open: a cancelled turn must hang up every one of them. */
  openThinkingStreams: () => number;
  close: () => Promise<void>;
}

export interface ChatMessage {
  role: string;
  content?: unknown;
}

export interface AdvertisedTool {
  /** `strict` and `parameters` are kept as sent, so a test can check what each tool promised the provider. */
  function?: { name?: unknown; strict?: unknown; parameters?: unknown };
}

export interface ChatCompletionRequest {
  /** Model id the caller asked for — the only proof of which model actually ran. */
  model: string;
  messages: ChatMessage[];
  tools: AdvertisedTool[];
  stream: boolean;
  /** Provider-specific control proving bounded host calls do not emit reasoning. */
  chatTemplateKwargs: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function toChatMessages(value: unknown): ChatMessage[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const messages: ChatMessage[] = [];
  for (const entry of value) {
    if (isRecord(entry) && typeof entry['role'] === 'string') {
      messages.push({ role: entry['role'], content: entry['content'] });
    }
  }
  return messages;
}

export function toAdvertisedTools(value: unknown): AdvertisedTool[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const tools: AdvertisedTool[] = [];
  for (const entry of value) {
    if (isRecord(entry) && isRecord(entry['function'])) {
      const { name, strict, parameters } = entry['function'];
      tools.push({ function: { name, strict, parameters } });
    }
  }
  return tools;
}

function messageText(content: unknown): string {
  if (typeof content === 'string') {
    return content;
  }
  if (!Array.isArray(content)) {
    return '';
  }
  const parts: string[] = [];
  for (const part of content) {
    if (isRecord(part) && typeof part['text'] === 'string') {
      parts.push(part['text']);
    }
  }
  return parts.join(' ');
}

/** A text part that is one whole host-written block, such as `<aman-memory>…</aman-memory>`. */
const HOST_BLOCK = /^\s*<([a-z][a-z-]*)>[\s\S]*<\/\1>\s*$/;

/**
 * What the person wrote in a user message. The host puts per-reply context (the reply block,
 * recalled memory) into the same message as labelled blocks; like a real model, the script
 * reads directives only from the person's own words, never from recalled chat titles.
 */
export function personText(content: unknown): string {
  const parts = typeof content === 'string' ? [content] : Array.isArray(content) ? content : [];
  const own: string[] = [];
  for (const part of parts) {
    const text = typeof part === 'string' ? part : isRecord(part) ? part['text'] : undefined;
    if (typeof text === 'string' && !HOST_BLOCK.test(text)) {
      own.push(text);
    }
  }
  return own.join(' ');
}

/**
 * The answer to the host's request to name a new chat, or undefined for any other request. Like a
 * model naming a chat by its subject, it answers with the person's first message, so a chat keeps
 * the name its script gave it; the directives quoted inside that message are never acted on.
 */
function chatTitleAnswer(messages: ChatMessage[]): string | undefined {
  if (!messages.some(message => message.role === 'system' && messageText(message.content).includes(CHAT_TITLE_TAG))) {
    return undefined;
  }
  for (const message of messages) {
    if (message.role !== 'user') {
      continue;
    }
    try {
      const payload: unknown = JSON.parse(messageText(message.content));
      if (isRecord(payload) && typeof payload['first_message'] === 'string') {
        return payload['first_message'];
      }
    } catch {
      // Not the title payload; the next user message may be.
    }
  }
  return undefined;
}

/**
 * The advertised name for a directive, matched exactly: a directive names one tool, never a
 * longer name that merely contains it, so `search_memory` cannot resolve to the built-in
 * `search_memory_notes` and skip the connector tool (and its approval) it was meant to call.
 */
function resolveToolName({ directive, tools }: { directive: string; tools: AdvertisedTool[] }): string | undefined {
  for (const tool of tools) {
    const name = tool.function?.name;
    if (typeof name === 'string' && name === directive) {
      return name;
    }
  }
  return undefined;
}

/** The text of the last tool result in the conversation, if a tool has answered. */
function lastToolResultText(messages: ChatMessage[]): string | undefined {
  const results = messages.filter(message => message.role === 'tool');
  const last = results[results.length - 1];
  return last === undefined ? undefined : messageText(last.content);
}

/** The `run:<tool>` directive still awaiting a tool result, or undefined when none is open. */
function pendingDirective(messages: ChatMessage[]): string | undefined {
  let directive: string | undefined;
  for (const message of messages) {
    if (message.role === 'tool') {
      directive = undefined;
      continue;
    }
    if (message.role !== 'user') {
      continue;
    }
    const text = personText(message.content);
    const match = new RegExp(`${RUN_DIRECTIVE_PREFIX}([A-Za-z0-9_-]+)`).exec(text);
    directive = match?.[1];
  }
  return directive;
}

export function readRequestBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('error', error => {
      reject(new Error('scripted model fixture could not read the request body', { cause: error }));
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      try {
        resolve(raw.length === 0 ? {} : JSON.parse(raw));
      } catch (error) {
        reject(new Error('scripted model fixture received a non-JSON body', { cause: error }));
      }
    });
  });
}

/**
 * Every scripted tool call has always taken a single `text` field — until `ask_memory`,
 * whose real (and fixture) input schema is `question`/`limit` instead. Naming the
 * argument by substring keeps every other directive (including `search_memory`, which
 * still takes `text`) on its existing hardcoded call.
 *
 * `call_tool` is the one TF-managed exception: it is the deferred-tool-loading escape
 * hatch (`DeferredTool`, `packages/trueforge-core/src/core/runtime/DeferredTool.ts`) a
 * turn always advertises, and `run:call_tool` drives it against `ask_memory` on the
 * `inert` connector — the only way to reach a non-preloaded server's tool without
 * simulating the full list_tools/get_tool_info discovery round trip.
 */
function argumentsJsonForTool({
  name,
  callToolServer,
  text,
}: {
  name: string;
  callToolServer: string;
  text: string;
}): string {
  if (name === 'call_tool') {
    return JSON.stringify({ mcp_server: callToolServer, tool_name: 'ask_memory', input: { question: 'inert' } });
  }
  if (name === 'usage_summary') {
    return '{}';
  }
  // Home Assistant's Assist tools name their target, never a free text field: the `text:`
  // directive carries the entity id (it has a dot) or the entity's plain name instead.
  if (name.includes('GetLiveContext')) {
    return '{}';
  }
  if (name.includes('Hass')) {
    return text.includes('.') ? JSON.stringify({ entity_id: text }) : JSON.stringify({ name: text });
  }
  if (name.endsWith('create_persona')) {
    return JSON.stringify(SCRIPTED_PERSONA);
  }
  if (name.endsWith('install_skill')) {
    return JSON.stringify({ url: SCRIPTED_SKILL.url, path: SCRIPTED_SKILL.path });
  }
  if (name.endsWith('create_schedule')) {
    return JSON.stringify(SCRIPTED_SCHEDULE);
  }
  if (name.endsWith('draft_email')) {
    return JSON.stringify(SCRIPTED_DRAFT);
  }
  if (name.endsWith('create_event')) {
    return JSON.stringify(SCRIPTED_EVENT);
  }
  if (name.includes('ask_memory')) {
    return '{"question":"inert"}';
  }
  return INERT_MAILBOX_TOOLS.some(tool => name.endsWith(tool))
    ? JSON.stringify({ text, mailbox: INERT_MAILBOX })
    : JSON.stringify({ text });
}

/** The `text:<value>` of the latest user message that names one, else the default. */
function textArgument(messages: ChatMessage[]): string {
  let text = DEFAULT_TEXT_ARGUMENT;
  for (const message of messages) {
    if (message.role === 'user') {
      text =
        new RegExp(`${TEXT_DIRECTIVE_PREFIX}(\\S+)`).exec(personText(message.content))?.[1] ?? DEFAULT_TEXT_ARGUMENT;
    }
  }
  return text;
}

/** The connector the latest `run:` directive's `call_tool` targets: its `server:<name>`, else `inert`. */
function callToolServer(messages: ChatMessage[]): string {
  let server = DEFAULT_CALL_TOOL_SERVER;
  for (const message of messages) {
    if (message.role !== 'user') {
      continue;
    }
    const text = personText(message.content);
    if (new RegExp(`${RUN_DIRECTIVE_PREFIX}[A-Za-z0-9_-]+`).test(text)) {
      server = new RegExp(`${SERVER_DIRECTIVE_PREFIX}([A-Za-z0-9_-]+)`).exec(text)?.[1] ?? DEFAULT_CALL_TOOL_SERVER;
    }
  }
  return server;
}

/** The text after the latest `search:` directive, up to the end of its line; empty when none is given. */
function searchDirectiveText(messages: ChatMessage[]): string {
  let text = '';
  for (const message of messages) {
    if (message.role === 'user') {
      text = new RegExp(`${SEARCH_DIRECTIVE_PREFIX}([^\\n]+)`).exec(personText(message.content))?.[1]?.trim() ?? '';
    }
  }
  return text;
}

function briefSteps(messages: ChatMessage[]): { match: string; argumentsJson: string }[] {
  return [
    { match: 'list_inbox_threads', argumentsJson: JSON.stringify({ query: 'in:inbox' }) },
    { match: 'tavily_search', argumentsJson: JSON.stringify({ query: searchDirectiveText(messages) }) },
    { match: 'render_map', argumentsJson: JSON.stringify({ place_name: HARBOUR_ADDRESS }) },
  ];
}

function sandboxArgumentsJson(purpose: 'verify' | 'commit'): string {
  return JSON.stringify({
    intent: purpose === 'verify' ? 'Verify the repository before committing' : 'Commit the verified repository state',
    purpose,
    command: purpose === 'verify' ? 'pnpm verify' : 'git commit -m "verified change"',
    cwd: '/repo',
  });
}

function directiveProgress(messages: ChatMessage[]): { directive: string | undefined; toolResults: number } {
  let directive: string | undefined;
  let toolResults = 0;
  for (const message of messages) {
    if (message.role === 'user') {
      const match = new RegExp(`${RUN_DIRECTIVE_PREFIX}([A-Za-z0-9_-]+)`).exec(personText(message.content));
      if (match?.[1] !== undefined) {
        directive = match[1];
        toolResults = 0;
      }
      continue;
    }
    if (directive !== undefined && message.role === 'tool') {
      toolResults += 1;
    }
  }
  return { directive, toolResults };
}

const USAGE = { prompt_tokens: 12, completion_tokens: 4, total_tokens: 16 };

function chunkEnvelope(choice: Record<string, unknown>, usage?: typeof USAGE): Record<string, unknown> {
  return {
    id: 'scripted-completion',
    object: 'chat.completion.chunk',
    created: 0,
    model: 'scripted-model',
    choices: [choice],
    ...(usage ? { usage } : {}),
  };
}

export interface ScriptedToolCall {
  name: string;
  callId: string;
  argumentsJson: string;
}

export function toolCallChunks(toolCalls: ScriptedToolCall[]): Record<string, unknown>[] {
  return [
    chunkEnvelope({ index: 0, delta: { role: 'assistant', content: '' }, finish_reason: null }),
    chunkEnvelope({
      index: 0,
      delta: {
        tool_calls: toolCalls.map(({ name, callId, argumentsJson }, index) => ({
          index,
          id: callId,
          type: 'function',
          function: { name, arguments: argumentsJson },
        })),
      },
      finish_reason: null,
    }),
    chunkEnvelope({ index: 0, delta: {}, finish_reason: 'tool_calls' }, USAGE),
  ];
}

export function textChunks(text: string): Record<string, unknown>[] {
  return [
    chunkEnvelope({ index: 0, delta: { role: 'assistant', content: text }, finish_reason: null }),
    chunkEnvelope({ index: 0, delta: {}, finish_reason: 'stop' }, USAGE),
  ];
}

export function completionBody({ text, toolCalls }: { text: string | null; toolCalls: ScriptedToolCall[] }) {
  return {
    id: 'scripted-completion',
    object: 'chat.completion',
    created: 0,
    model: 'scripted-model',
    choices: [
      {
        index: 0,
        message: {
          role: 'assistant',
          content: text,
          ...(toolCalls.length > 0
            ? {
                tool_calls: toolCalls.map(call => ({
                  id: call.callId,
                  type: 'function',
                  function: { name: call.name, arguments: call.argumentsJson },
                })),
              }
            : {}),
        },
        finish_reason: toolCalls.length > 0 ? 'tool_calls' : 'stop',
      },
    ],
    usage: USAGE,
  };
}

/**
 * Waits for the detached chat-title call a chat's first turn leaves behind. It lands in the request
 * log whenever it happens to arrive, so a test that counts requests waits for it first. The call is
 * matched by the first message it was asked to title.
 */
export async function waitForChatTitleCall({
  model,
  fromIndex,
  firstMessage,
}: {
  model: ScriptedModelServer;
  fromIndex: number;
  firstMessage: string;
}): Promise<void> {
  const deadline = Date.now() + 20_000;
  for (;;) {
    const landed = model
      .requests()
      .slice(fromIndex)
      .some(request => chatTitleAnswer(request.messages)?.includes(firstMessage) === true);
    if (landed) {
      return;
    }
    if (Date.now() > deadline) {
      throw new Error('The chat title call never reached the scripted model. Check that the first turn finished.');
    }
    await new Promise(resolve => setTimeout(resolve, 25));
  }
}

export async function startScriptedModelServer(): Promise<ScriptedModelServer> {
  const requests: ChatCompletionRequest[] = [];
  // Stalled streams stay open until the caller hangs up or the fixture closes.
  const stalled = new Set<ServerResponse>();
  const thinking = new Set<ServerResponse>();
  let callCounter = 0;
  let nextReply: string | undefined;
  let hostAnswer: ((messages: readonly ChatMessage[]) => string | undefined) | undefined;
  let nextToolArgumentsJson: string | undefined;

  async function dispatch(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!req.url?.endsWith('/chat/completions')) {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: `scripted model fixture has no route for ${req.url ?? ''}` } }));
      return;
    }

    const body = await readRequestBody(req);
    const parsed: ChatCompletionRequest = {
      model: isRecord(body) && typeof body['model'] === 'string' ? body['model'] : '',
      messages: isRecord(body) ? toChatMessages(body['messages']) : [],
      tools: isRecord(body) ? toAdvertisedTools(body['tools']) : [],
      stream: isRecord(body) && body['stream'] === true,
      chatTemplateKwargs: isRecord(body) ? body['chat_template_kwargs'] : undefined,
    };
    requests.push(parsed);

    const title = chatTitleAnswer(parsed.messages);
    if (title !== undefined) {
      if (!parsed.stream) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(completionBody({ text: title, toolCalls: [] })));
        return;
      }
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
      });
      for (const chunk of textChunks(title)) {
        res.write(`data: ${JSON.stringify(chunk)}\n\n`);
      }
      res.write('data: [DONE]\n\n');
      res.end();
      return;
    }

    const progress = directiveProgress(parsed.messages);
    const pending = pendingDirective(parsed.messages);
    let requestedTool: { match: string; argumentsJson: string } | undefined;
    if (progress.directive === VERIFY_THEN_COMMIT_DIRECTIVE && progress.toolResults < 2) {
      const purpose = progress.toolResults === 0 ? 'verify' : 'commit';
      requestedTool = { match: 'exec', argumentsJson: sandboxArgumentsJson(purpose) };
    } else if (progress.directive === COMMIT_ONLY_DIRECTIVE && progress.toolResults === 0) {
      requestedTool = { match: 'exec', argumentsJson: sandboxArgumentsJson('commit') };
    } else if (progress.directive === WRITE_THEN_SEARCH_DIRECTIVE && progress.toolResults < 2) {
      requestedTool =
        progress.toolResults === 0
          ? { match: 'inert_write', argumentsJson: JSON.stringify({ text: 'inert', mailbox: INERT_MAILBOX }) }
          : { match: 'web_search', argumentsJson: JSON.stringify({ query: WEB_SEARCH_QUERY }) };
    } else if (progress.directive === FIND_PLACES_DIRECTIVE && progress.toolResults < 3) {
      const steps = [
        { match: 'tavily_search', argumentsJson: JSON.stringify({ query: FIND_PLACES_QUERY }) },
        { match: 'tavily_extract', argumentsJson: JSON.stringify({ urls: [HARBOUR_URL, GARDEN_URL] }) },
        { match: 'render_places', argumentsJson: JSON.stringify({ places: scriptedPlaces }) },
      ];
      requestedTool = steps[progress.toolResults];
    } else if (
      (progress.directive === STALL_AFTER_TOOL_DIRECTIVE || progress.directive === STALL_MID_ANSWER_DIRECTIVE) &&
      progress.toolResults === 0
    ) {
      requestedTool = { match: 'tavily_search', argumentsJson: JSON.stringify({ query: WEB_SEARCH_QUERY }) };
    } else if (progress.directive === THINK_AFTER_WRITE_DIRECTIVE && progress.toolResults === 0) {
      requestedTool = {
        match: 'inert_write',
        argumentsJson: JSON.stringify({ text: 'inert', mailbox: INERT_MAILBOX }),
      };
    } else if (progress.directive === BRIEF_DIRECTIVE) {
      requestedTool = briefSteps(parsed.messages)[progress.toolResults];
    } else if (pending !== undefined) {
      requestedTool = { match: pending, argumentsJson: '' };
    }
    const toolName =
      requestedTool === undefined
        ? undefined
        : resolveToolName({ directive: requestedTool.match, tools: parsed.tools });
    const toolCalls: ScriptedToolCall[] = [];
    const threeAtOnceName =
      progress.directive === THREE_AT_ONCE_DIRECTIVE && progress.toolResults === 0
        ? resolveToolName({ directive: 'inert_unannotated', tools: parsed.tools })
        : undefined;
    if (threeAtOnceName !== undefined) {
      for (const text of THREE_AT_ONCE_TEXTS) {
        callCounter += 1;
        toolCalls.push({
          name: threeAtOnceName,
          callId: `call_${String(callCounter)}`,
          argumentsJson: JSON.stringify({ text, mailbox: INERT_MAILBOX }),
        });
      }
    } else if (toolName !== undefined) {
      callCounter += 1;
      const scriptedArgumentsJson =
        requestedTool?.argumentsJson === '' || requestedTool?.argumentsJson === undefined
          ? argumentsJsonForTool({
              name: toolName,
              callToolServer: callToolServer(parsed.messages),
              text: textArgument(parsed.messages),
            })
          : requestedTool.argumentsJson;
      toolCalls.push({
        name: toolName,
        callId: `call_${String(callCounter)}`,
        argumentsJson: nextToolArgumentsJson ?? scriptedArgumentsJson,
      });
      nextToolArgumentsJson = undefined;
    }

    const rejectingJudge =
      parsed.messages.some(message => messageText(message.content).includes(RELEVANCE_JUDGE_TAG)) &&
      parsed.messages.some(message => messageText(message.content).includes(JUDGE_REJECT_MARKER));
    const quoteToolResult = parsed.messages.some(message =>
      personText(message.content).includes(QUOTE_TOOL_RESULT_DIRECTIVE),
    );
    const isChatAnswer = toolCalls.length === 0 && parsed.tools.length > 0 && !rejectingJudge;
    const replyText = rejectingJudge
      ? '{"helpful":[]}'
      : ((quoteToolResult ? lastToolResultText(parsed.messages) : undefined) ??
        (isChatAnswer ? nextReply : undefined) ??
        (parsed.tools.length === 0 ? hostAnswer?.(parsed.messages) : undefined) ??
        FINAL_TEXT);
    if (isChatAnswer) {
      nextReply = undefined;
    }

    if (!parsed.stream) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(completionBody({ text: toolCalls.length > 0 ? null : replyText, toolCalls })));
      return;
    }

    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
    });
    const stalls =
      progress.directive === STALL_AFTER_TOOL_DIRECTIVE || progress.directive === STALL_MID_ANSWER_DIRECTIVE;
    const stallsAtOnce = progress.directive === STALL_AT_ONCE_DIRECTIVE;
    if (toolCalls.length === 0 && ((stalls && progress.toolResults > 0) || stallsAtOnce)) {
      const opening =
        progress.directive === STALL_AFTER_TOOL_DIRECTIVE
          ? chunkEnvelope({ index: 0, delta: { role: 'assistant', content: '' }, finish_reason: null })
          : chunkEnvelope({
              index: 0,
              delta: { role: 'assistant', content: STALLED_ANSWER_START },
              finish_reason: null,
            });
      res.write(`data: ${JSON.stringify(opening)}\n\n`);
      stalled.add(res);
      res.on('close', () => stalled.delete(res));
      return;
    }
    if (toolCalls.length === 0 && progress.directive === THINK_AFTER_WRITE_DIRECTIVE && progress.toolResults > 0) {
      thinking.add(res);
      const timer = setInterval(() => {
        const chunk = chunkEnvelope({
          index: 0,
          delta: { role: 'assistant', reasoning_content: 'Still weighing it. ' },
          finish_reason: null,
        });
        res.write(`data: ${JSON.stringify(chunk)}\n\n`);
      }, THINKING_CHUNK_INTERVAL_MS);
      res.on('close', () => {
        clearInterval(timer);
        thinking.delete(res);
      });
      return;
    }
    const chunks = toolCalls.length > 0 ? toolCallChunks(toolCalls) : textChunks(replyText);
    for (const chunk of chunks) {
      res.write(`data: ${JSON.stringify(chunk)}\n\n`);
    }
    res.write('data: [DONE]\n\n');
    res.end();
  }

  const httpServer: Server = createServer((req, res) => {
    void dispatch(req, res).catch((error: unknown) => {
      if (!res.headersSent) {
        res.writeHead(500, { 'content-type': 'application/json' });
      }
      res.end(
        JSON.stringify({
          error: { message: error instanceof Error ? error.message : 'scripted model fixture failed' },
        }),
      );
    });
  });

  await new Promise<void>(resolve => {
    httpServer.listen(0, '127.0.0.1', resolve);
  });
  const address = httpServer.address();
  if (address === null || typeof address === 'string') {
    throw new Error('scripted model fixture did not bind a TCP port');
  }

  return {
    baseUrl: `http://127.0.0.1:${String(address.port)}/v1`,
    requests: () => requests,
    answerHostRequests: answer => {
      hostAnswer = answer;
    },
    next: step => {
      nextReply = step.reply ?? nextReply;
      nextToolArgumentsJson =
        step.toolArguments === undefined ? nextToolArgumentsJson : JSON.stringify(step.toolArguments);
    },
    openThinkingStreams: () => thinking.size,
    close: () =>
      new Promise<void>((resolve, reject) => {
        for (const res of [...stalled, ...thinking]) {
          res.destroy();
        }
        httpServer.closeAllConnections();
        httpServer.close(error => {
          if (error) {
            reject(new Error('scripted model fixture failed to close', { cause: error }));
            return;
          }
          resolve();
        });
      }),
  };
}
