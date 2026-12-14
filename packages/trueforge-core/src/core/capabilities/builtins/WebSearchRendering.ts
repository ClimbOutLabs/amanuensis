import type { InternalToolCallInfo } from '../../llm/LLMTypes';
import type { ToolCallResult } from '../../mcp/executeToolCalls';
import { searchResultUrls } from '../../permissions/provenance';
import { pagePicturesNote } from '../../permissions/webSearch';
import { TAVILY_EXTRACT_TOOL_NAME } from '../../search/TavilyClient';
import type { AgentCapability } from '../AgentCapability';
import type { ToolResponseProcessor, ToolResponseProcessorResult } from '../ToolResponseProcessor';

/**
 * Observed failure mode: a `web_search` tool result too large for the model
 * gets replaced with file-dump guidance, and the model spends many steps
 * reading the dumped JSON in chunks to find URLs it could have read directly.
 * Rendering the small, useful part of a search result up front — title, URL,
 * a short excerpt — keeps the common case a single call and answer, and
 * keeps the rendered text well under the size that would trigger that path.
 *
 * Search and fetch tools are frequently reached through the host's `call_tool`
 * dispatcher rather than called directly, so the dispatcher's own function
 * name (`call_tool`) is never a usable signal. The host always resolves the
 * underlying tool identity onto `toolCallInfo.original_tool_name` (see
 * DeferredTool.toolCallInfo), for both direct and dispatched calls, so that —
 * not the function name a particular provider happened to invoke — is what
 * this processor matches on.
 */
export const WEB_SEARCH_RENDER_MAX_RESULTS = 5;
const WEB_SEARCH_EXCERPTS_PER_RESULT = 1;
const WEB_SEARCH_EXCERPT_MAX_CHARS = 200;
/** Most pictures shown under one search result, so the model can use them as a space's pictures. */
const WEB_SEARCH_PICTURES_PER_RESULT = 4;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A tool is treated as a search tool when it is named exactly `web_search`. */
function isSearchToolName(name: string): boolean {
  return name.toLowerCase() === 'web_search';
}

/** A tool is treated as a fetch tool when it is named exactly `web_fetch`. */
function isFetchToolName(name: string): boolean {
  return name.toLowerCase() === 'web_fetch';
}

/** A tool is treated as an extract tool when it is named exactly `tavily_extract`. */
function isExtractToolName(name: string): boolean {
  return name.toLowerCase() === TAVILY_EXTRACT_TOOL_NAME;
}

/**
 * The underlying MCP tool name for a result, resolved through the `call_tool`
 * dispatcher when the model reached it that way. Only `toolCallInfo` (host-
 * enriched per-call metadata, set for every dispatch path) carries this;
 * `result.info.originalToolName` is the name of whatever function the model
 * actually invoked, which is `call_tool` itself when dispatched.
 */
function underlyingToolName(toolCallInfo: InternalToolCallInfo | undefined): string | undefined {
  return toolCallInfo?.type === 'mcp' ? toolCallInfo.original_tool_name : undefined;
}

function stringField(item: Record<string, unknown>, key: string): string | undefined {
  const value = item[key];
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

function truncateAtWordBoundary(text: string, maxChars: number): string {
  if (text.length <= maxChars) {
    return text;
  }
  const slice = text.slice(0, maxChars);
  const lastSpace = slice.lastIndexOf(' ');
  const boundary = lastSpace > maxChars * 0.6 ? lastSpace : maxChars;
  return `${slice.slice(0, boundary).trimEnd()}…`;
}

/**
 * Excerpt strings for one result item from a tool.response.v2 envelope.
 * Prefers `excerpts` (an array of strings), and falls back to `content`
 * (a single string, used by the web_fetch tool).
 */
function collectExcerpts(item: Record<string, unknown>): string[] {
  const excerpts = item['excerpts'];
  if (Array.isArray(excerpts)) {
    const strings = excerpts.filter((e): e is string => typeof e === 'string' && e.trim().length > 0);
    if (strings.length > 0) {
      return strings.map(e => e.trim());
    }
  }
  // Fallback to content field (used by web_fetch tool)
  const content = stringField(item, 'content');
  return content === undefined ? [] : [content];
}

interface RenderableResult {
  title: string;
  url: string;
  excerpts: string[];
  /** The https pictures the result lists under its picture fields; the same ones provenance counts as seen. */
  pictures: string[];
}

interface UnwrappedResults {
  results: unknown[];
  warnings: unknown;
}

/**
 * Extract results and warnings from a `tool.response.v2` dispatcher
 * envelope (`{schema_version, outcome, result: {results, warnings}}`)
 * that MCP tools wrap every response in.
 */
function unwrapResults(parsed: unknown): UnwrappedResults | undefined {
  if (!isRecord(parsed)) {
    return undefined;
  }
  const envelopeResult = parsed['result'];
  if (isRecord(envelopeResult) && Array.isArray(envelopeResult['results'])) {
    return { results: envelopeResult['results'], warnings: envelopeResult['warnings'] };
  }
  return undefined;
}

function parseResultItems(results: unknown[]): RenderableResult[] {
  const items: RenderableResult[] = [];
  for (const raw of results) {
    if (!isRecord(raw)) {
      continue;
    }
    const url = stringField(raw, 'url');
    if (url === undefined) {
      continue;
    }
    items.push({
      title: stringField(raw, 'title') ?? url,
      url,
      excerpts: collectExcerpts(raw),
      pictures: searchResultUrls(raw).pictures,
    });
  }
  return items;
}

function formatWarnings(warnings: unknown): string | undefined {
  if (warnings === null || warnings === undefined) {
    return undefined;
  }
  if (Array.isArray(warnings)) {
    const strings = warnings.filter((w): w is string => typeof w === 'string' && w.trim().length > 0);
    return strings.length > 0 ? `Warnings: ${strings.join('; ')}` : undefined;
  }
  if (typeof warnings === 'string' && warnings.trim().length > 0) {
    return `Warnings: ${warnings.trim()}`;
  }
  return undefined;
}

/**
 * Render a search-tool JSON payload into compact markdown, or `undefined`
 * when `content` is not JSON, is not shaped like a search result (no
 * `results` array at the top level or under a `tool.response.v2` envelope's
 * `result`), or is a search tool with no usable entries — in every such case
 * the caller leaves the original content untouched.
 */
export function renderWebSearchResultsMarkdown(content: string): string | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return undefined;
  }
  const unwrapped = unwrapResults(parsed);
  if (unwrapped === undefined) {
    return undefined;
  }

  const items = parseResultItems(unwrapped.results);
  if (items.length === 0) {
    return undefined;
  }

  const shown = items.slice(0, WEB_SEARCH_RENDER_MAX_RESULTS);
  const entries = shown.map((item, index) => {
    const lines = [`${String(index + 1)}. ${item.title}`, `   ${item.url}`];
    for (const excerpt of item.excerpts.slice(0, WEB_SEARCH_EXCERPTS_PER_RESULT)) {
      lines.push(`   ${truncateAtWordBoundary(excerpt, WEB_SEARCH_EXCERPT_MAX_CHARS)}`);
    }
    if (item.pictures.length > 0) {
      lines.push(`   Pictures: ${item.pictures.slice(0, WEB_SEARCH_PICTURES_PER_RESULT).join(' ')}`);
    }
    return lines.join('\n');
  });

  let rendered = entries.join('\n\n');
  if (items.length > WEB_SEARCH_RENDER_MAX_RESULTS) {
    rendered += `\n\n${String(items.length)} results, showing ${String(WEB_SEARCH_RENDER_MAX_RESULTS)}`;
  }
  const warningsLine = formatWarnings(unwrapped.warnings);
  if (warningsLine !== undefined) {
    rendered += `\n\n${warningsLine}`;
  }
  return rendered;
}

/**
 * Render a fetch-tool JSON payload into compact markdown, or `undefined`
 * under the same conditions as `renderWebSearchResultsMarkdown`. Each result
 * gets a larger per-item budget than a search excerpt, since fetch is asked
 * for a specific page rather than a set of candidates.
 *
 * Unlike search results, fetch results are not truncated here; if the content
 * exceeds the model's token budget, LargeToolResponseProcessor will handle it
 * by storing the full response and providing paging guidance. This preserves
 * the full fetched content for the model to access through the sandbox pager.
 */
export function renderWebFetchResultMarkdown(content: string): string | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return undefined;
  }
  const unwrapped = unwrapResults(parsed);
  if (unwrapped === undefined) {
    return undefined;
  }

  const items = parseResultItems(unwrapped.results);
  if (items.length === 0) {
    return undefined;
  }

  const entries = items.map(item => {
    const body = item.excerpts.join('\n\n');
    const lines = [item.title, item.url];
    if (body.length > 0) {
      lines.push(body);
    }
    return lines.join('\n');
  });

  const warningsLine = formatWarnings(unwrapped.warnings);
  return warningsLine === undefined ? entries.join('\n\n') : `${entries.join('\n\n')}\n\n${warningsLine}`;
}

/** One not-fetched line per failed page, so a failure is never dropped silently. */
function formatNotFetchedLines(failures: unknown): string[] {
  if (!Array.isArray(failures)) {
    return [];
  }
  const lines: string[] = [];
  for (const failure of failures) {
    if (!isRecord(failure)) {
      continue;
    }
    const url = stringField(failure, 'url');
    if (url === undefined) {
      continue;
    }
    const error = stringField(failure, 'error');
    lines.push(error === undefined ? `Not fetched: ${url}` : `Not fetched: ${url} (${error})`);
  }
  return lines;
}

/** The page body an extract item carries: `text`, `raw_content`, `content`, or joined excerpts. */
function extractItemBody(item: Record<string, unknown>): string | undefined {
  const direct = stringField(item, 'text') ?? stringField(item, 'raw_content') ?? stringField(item, 'content');
  if (direct !== undefined) {
    return direct;
  }
  const excerpts = collectExcerpts(item);
  return excerpts.length > 0 ? excerpts.join('\n\n') : undefined;
}

/**
 * The record holding an extract payload's pages or results: the payload
 * itself, or the `result` of a `tool.response.v2` dispatcher envelope.
 */
function extractPayloadRoot(parsed: unknown): Record<string, unknown> | undefined {
  if (!isRecord(parsed)) {
    return undefined;
  }
  if (Array.isArray(parsed['pages']) || Array.isArray(parsed['results'])) {
    return parsed;
  }
  const envelopeResult = parsed['result'];
  if (
    isRecord(envelopeResult) &&
    (Array.isArray(envelopeResult['pages']) || Array.isArray(envelopeResult['results']))
  ) {
    return envelopeResult;
  }
  return undefined;
}

/**
 * Render a Tavily extract JSON payload into markdown, or `undefined` when
 * `content` is not JSON or carries no pages to render. Two shapes are
 * accepted: the in-process top-level `pages` array (items carry `text`) and
 * the connector `results` array (items carry `raw_content`), each possibly
 * wrapped in a `tool.response.v2` envelope. The payload notice, when
 * present, is the first rendered line, so the first character is never a
 * brace supplied by page content. Like the fetch renderer, this does not
 * truncate: the budgets own size downstream.
 */
export function renderTavilyExtractResultMarkdown(content: string): string | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return undefined;
  }
  const root = extractPayloadRoot(parsed);
  if (root === undefined) {
    return undefined;
  }

  const notice = stringField(root, 'notice') ?? (isRecord(parsed) ? stringField(parsed, 'notice') : undefined);
  const rawPages = Array.isArray(root['pages']) ? root['pages'] : root['results'];
  const entries: string[] = [];
  if (Array.isArray(rawPages)) {
    for (const page of rawPages) {
      if (!isRecord(page)) {
        continue;
      }
      const url = stringField(page, 'url');
      if (url === undefined) {
        continue;
      }
      const title = stringField(page, 'title') ?? url;
      // With no notice owning the first line, a title starting with a brace
      // or bracket would make the whole render look like JSON downstream;
      // the URL goes first instead.
      const lines = notice === undefined && entries.length === 0 && /^[{[]/.test(title) ? [url, title] : [title, url];
      const fetchedAt = stringField(page, 'fetched_at');
      if (fetchedAt !== undefined) {
        lines.push(`Fetched at: ${fetchedAt}`);
      }
      const body = extractItemBody(page);
      if (body !== undefined) {
        lines.push(body);
      }
      entries.push(lines.join('\n'));
    }
  }

  const failureLines = [
    ...formatNotFetchedLines(root['not_fetched']),
    ...formatNotFetchedLines(root['failed_results']),
  ];
  if (root !== parsed && isRecord(parsed)) {
    failureLines.push(
      ...formatNotFetchedLines(parsed['not_fetched']),
      ...formatNotFetchedLines(parsed['failed_results']),
    );
  }
  if (entries.length === 0 && failureLines.length === 0) {
    return undefined;
  }

  const sections: string[] = [];
  if (notice !== undefined) {
    sections.push(notice);
  }
  sections.push(...entries);
  if (failureLines.length > 0) {
    sections.push(failureLines.join('\n'));
  }
  const warningsLine = formatWarnings(root['warnings']);
  if (warningsLine !== undefined) {
    sections.push(warningsLine);
  }
  return sections.join('\n\n');
}

export class WebSearchRenderingProcessor implements ToolResponseProcessor {
  // The AgentThreadExecutionContext parameter is part of the ToolResponseProcessor
  // contract but this processor is text-only and needs none of it.
  process(results: ToolCallResult[]): Promise<ToolResponseProcessorResult> {
    for (const result of results) {
      if (result.failure) {
        continue;
      }
      const toolName = underlyingToolName(result.toolCallInfo);
      if (toolName === undefined) {
        continue;
      }
      const rendered = isSearchToolName(toolName)
        ? renderWebSearchResultsMarkdown(result.message.content)
        : isFetchToolName(toolName)
          ? renderWebFetchResultMarkdown(result.message.content)
          : isExtractToolName(toolName)
            ? renderTavilyExtractResultMarkdown(result.message.content)
            : undefined;
      // The picture list is read from the provider's own text, the same text provenance recorded, and
      // follows the page text as a host-added section so the page's words keep their untrusted framing.
      const pictures = pagePicturesNote({
        page_reader: result.toolCallInfo?.page_read_call === true,
        text: result.rawContent,
      });
      if (rendered === undefined && pictures === undefined) {
        continue;
      }
      // Hard guard: never append host text after raw JSON. An unrendered
      // JSON-shaped payload keeps its content untouched and omits the note,
      // so no downstream parser is defeated by a host suffix.
      if (rendered === undefined && /^\s*[[{]/.test(result.message.content)) {
        continue;
      }
      const shown = rendered ?? result.message.content;
      result.message.content = pictures === undefined ? shown : `${shown}\n\n${pictures}`;
      result.isStructuredContent = false;
      // The model-facing text is now a host rendering of the raw JSON, not the raw
      // provider output itself; rawContent (unchanged) still carries that for the UI.
      result.outputTransform = 'replaced';
    }
    return Promise.resolve({});
  }
}

export function webSearchRendering(): AgentCapability {
  return {
    toolResponseProcessors: [new WebSearchRenderingProcessor()],
  };
}
