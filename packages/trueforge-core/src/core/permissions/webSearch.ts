import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';

import { EXTRACT_DOCUMENT_TEXT_TOOL_NAME } from '../../documents/toolContract';
import { CALENDAR_READ_TOOL_NAMES } from '../calendar/toolContract';
import { htmlImages } from '../email/gmail/htmlText';
import { isGmailReadToolName } from '../email/gmail/toolContract';
import { isMailReadToolName } from '../email/mailConnector/toolContract';
import type { InternalToolCallInfo } from '../llm/LLMTypes';
import {
  FORGET_FACT_TOOL_NAME,
  LIST_PAGES_TOOL_NAME,
  READ_PAGE_TOOL_NAME,
  REMEMBER_FACT_TOOL_NAME,
  UPDATE_FACT_TOOL_NAME,
} from '../memory/pagesToolContract';
import { DEFAULT_ASSISTANT_NAME } from '../personas/assistantName';
import { REPLACE_TASK_CHECKLIST_TOOL_NAME, TASK_STATE_TOOL_NAME } from '../runtime/taskState';
import { BROWSER_OPEN_SILENT_REASON, BROWSER_OPEN_TOOL_NAME, isBrowserToolName } from './browserToolNames';
import {
  type ChatProvenance,
  emptyChatProvenance,
  firstUrlHost,
  hasReadContent,
  namesUrl,
  type ReadSource,
  recordEmailText,
  recordPageImageUrls,
  recordSearchResults,
  recordUntrustedText,
} from './provenance';

/**
 * Host state for one turn's outbound lookups: the count that trips the loop breaker, the text already sent, and where
 * each link and address the model may name came from. It lives in host memory for one turn and never reaches the model.
 */

/** Silent lookups one turn may run; the next is stopped with a plain line, never a card. */
export const SILENT_SEARCH_LIMIT = 20;

/** Reason code for a search or page read the designated provider ran without asking. */
export const SEARCH_SILENT_REASON = 'mcp_search_provider';

/**
 * Whether a call that ran without asking counts toward the turn's silent lookup limit: a search or page read of the
 * designated provider, or a page the browser opened.
 */
export function countsAsSilentLookup(input: { tool_name: string; reason: string }): boolean {
  return (
    isSilentSearchReason(input.reason) ||
    (baseToolName(input.tool_name) === BROWSER_OPEN_TOOL_NAME && input.reason === BROWSER_OPEN_SILENT_REASON)
  );
}

/** Whether a decision reason is a search that ran without asking. */
export function isSilentSearchReason(reason: string): boolean {
  return reason === SEARCH_SILENT_REASON;
}

/**
 * Reason code for a lookup held because its link carries more than its source gave: read content chose the link, or
 * only the assistant's own reply brought up the site.
 */
export const SEARCH_STEERED_REASON = 'mcp_search_steered';

/** Reason code for a lookup held because it carries a private detail of the person's, in a chat that read other content. */
export const SEARCH_PRIVATE_DETAIL_REASON = 'mcp_search_private_detail';

/** Reason codes for a designated-provider call that stops for approval, and why. */
export const SEARCH_ASK_REASONS = [
  'mcp_search_setting_ask',
  'mcp_search_guard',
  SEARCH_STEERED_REASON,
  SEARCH_PRIVATE_DETAIL_REASON,
] as const;
export type SearchAskReason = (typeof SEARCH_ASK_REASONS)[number];

export function isSearchAskReason(reason: string): boolean {
  return SEARCH_ASK_REASONS.some(known => known === reason);
}

/** What the host lets the designated search provider's connector do silently, resolved for one turn. */
export interface SearchProviderGrant {
  /** Search tools that run without asking even when the server does not declare them read-only. Their results are recorded as search hits. */
  tools: readonly string[];
  /** Page-read tools that run without asking on the same terms. What they return is recorded as page text, never as search hits. */
  page_read_tools: readonly string[];
  /** Top-level argument names that are provider plumbing, not user text. */
  plumbing_fields: readonly string[];
  /**
   * The host serves this provider's search itself, in process, rather than through the connector's
   * remote endpoint. Captured on the connector record when the person designated it; the chat
   * resolver and the guide read it instead of recognising the provider by its address.
   */
  served_in_process: boolean;
}

export interface WebSearchTurnState {
  /** Lookups that ran without asking this turn. */
  silentSearches: number;
  /** Tail of the text those searches sent, so a secret split across two searches is seen whole. */
  sentText: string;
  /** Where the links and addresses this chat has seen came from. */
  provenance: ChatProvenance;
  /** Whether a tool that can return text from outside the chat has answered in this chat, a plain search included. */
  outsideToolResult: boolean;
  /** Whether memory shown in any turn of this chat held text that is not the person's own words. */
  recalledOutsideText: boolean;
  /** The name the person calls the assistant, for the sentences on its cards. */
  assistantName: string;
  /** Tail of the one-at-a-time chain that classifies and counts the turn's search calls. */
  admission: Promise<void>;
}

/** Whether any turn of this chat has seen text that is not the person's own: read content, a tool's answer or recalled memory. */
export function chatSawOutsideText(state: WebSearchTurnState): boolean {
  return hasReadContent(state.provenance) || state.outsideToolResult || state.recalledOutsideText;
}

export function createWebSearchTurnState(): WebSearchTurnState {
  return {
    silentSearches: 0,
    sentText: '',
    provenance: emptyChatProvenance(),
    outsideToolResult: false,
    recalledOutsideText: false,
    assistantName: DEFAULT_ASSISTANT_NAME,
    admission: Promise.resolve(),
  };
}

/**
 * Runs the work after every earlier call of this turn finished its own, whether it succeeded or not.
 * The silent count and the text already sent are then read and updated by one call at a time, so
 * the parallel calls of one batch cannot all pass on the same count or split a secret between them.
 */
export function runOneAtATime<T>(input: { state: WebSearchTurnState; work: () => Promise<T> }): Promise<T> {
  const run = input.state.admission.then(input.work);
  input.state.admission = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

/** Text a result carries: its text blocks and its structured content. An error result carries none. */
export function resultTexts(result: CallToolResult): string[] {
  if (result.isError === true) {
    return [];
  }
  const texts: string[] = [];
  if (Array.isArray(result.content)) {
    for (const block of result.content) {
      if (block.type === 'text') {
        texts.push(block.text);
      }
    }
  }
  if (result.structuredContent !== undefined) {
    texts.push(JSON.stringify(result.structuredContent));
  }
  return texts;
}

/** A markdown picture: `![alt](url)` with an optional title after the link. */
const MARKDOWN_IMAGE = /!\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g;

/** Cap on image links taken from one page read, so a gallery page cannot grow host memory without bound. */
const MAX_PAGE_IMAGE_URLS = 200;

/** Most pictures the model is shown from one page read; the list is a hint, not the page's whole gallery. */
const PAGE_PICTURES_SHOWN_MAX = 8;

/** Longest description shown beside a picture link; a page's alt text can run to a paragraph. */
const PICTURE_ALT_MAX_CHARS = 120;

/** The name of the host-added picture list under a page read; the refusal for a made up picture names it. */
export const PAGE_PICTURES_LABEL = 'Pictures on this page';

const PAGE_PICTURES_HEADING = `${PAGE_PICTURES_LABEL}:`;

/** One picture a page shows: its link and, when the page gives one, the words that describe it. */
export interface PagePicture {
  url: string;
  alt: string | undefined;
}

/**
 * The pictures a page read returned, from markdown pictures and raw `<img>` tags, once each and in
 * order. Tracking pixels are left out by the HTML reader, and a data: picture is not a link out, so
 * only web picture links are returned. This is the one reader of a page's pictures: the provenance
 * record and the list the model is shown both come from it.
 */
export function pagePictures(text: string): PagePicture[] {
  const pictures: PagePicture[] = [];
  const add = ({ url: raw, alt }: PagePicture): void => {
    const url = raw.trim();
    if (/^https?:\/\//i.test(url) && url.length <= 2048 && !pictures.some(picture => picture.url === url)) {
      pictures.push({ url, alt });
    }
  };
  for (const match of text.matchAll(MARKDOWN_IMAGE)) {
    if (match[2] !== undefined) {
      const alt = match[1]?.trim() ?? '';
      add({ url: match[2], alt: alt === '' ? undefined : alt });
    }
  }
  for (const image of htmlImages({ source: text, max: MAX_PAGE_IMAGE_URLS })) {
    add(image);
  }
  return pictures;
}

/** The picture links a page read returned, as `pagePictures` finds them. */
export function pageImageUrls(text: string): string[] {
  return pagePictures(text).map(picture => picture.url);
}

/**
 * The short list of a page's pictures the model is shown under a page read, or undefined when the
 * tool is not a page reader or the page has no https picture. It is a host-added list, kept apart
 * from the page text so the page's own words stay framed as untrusted data. A space only accepts an
 * https picture, so an http one is left out rather than offered and then refused.
 */
export function pagePicturesNote(input: { page_reader: boolean; text: string }): string | undefined {
  if (!input.page_reader) {
    return undefined;
  }
  const shown = pagePictures(input.text)
    .filter(picture => /^https:\/\//i.test(picture.url))
    .slice(0, PAGE_PICTURES_SHOWN_MAX);
  if (shown.length === 0) {
    return undefined;
  }
  const lines = shown.map(picture => {
    const alt = picture.alt?.replace(/\s+/g, ' ').trim().slice(0, PICTURE_ALT_MAX_CHARS) ?? '';
    return alt === '' ? `- ${picture.url}` : `- ${picture.url} (${alt})`;
  });
  return [PAGE_PICTURES_HEADING, ...lines].join('\n');
}

/**
 * `content` with a trailing host pictures block removed, or `content`
 * unchanged. Valid JSON is returned as-is. Otherwise the strip is accepted
 * only when some blank-line-plus-heading occurrence leaves a prefix that
 * JSON-parses and a suffix made only of note lines (allowing repeated note
 * blocks), so a page that merely mentions the heading, in markdown or
 * inside a JSON string value, is never truncated.
 */
export function stripPagePicturesNote(content: string): string {
  try {
    JSON.parse(content);
    return content;
  } catch {
    // A host suffix may follow, so candidate occurrences are checked below.
  }
  const marker = `\n\n${PAGE_PICTURES_HEADING}\n`;
  const occurrences: number[] = [];
  for (let at = content.indexOf(marker); at >= 0; at = content.indexOf(marker, at + marker.length)) {
    occurrences.push(at);
  }
  for (let index = occurrences.length - 1; index >= 0; index -= 1) {
    const at = occurrences[index] ?? -1;
    if (at < 0) {
      continue;
    }
    const suffixLines = content.slice(at + marker.length).split('\n');
    const noteShaped = suffixLines.every(
      line => line === '' || line === PAGE_PICTURES_HEADING || /^-\shttps:\/\/\S+/.test(line),
    );
    if (!noteShaped || !suffixLines.some(line => line.startsWith('- '))) {
      continue;
    }
    const prefix = content.slice(0, at);
    try {
      JSON.parse(prefix);
    } catch {
      continue;
    }
    return prefix;
  }
  return content;
}

function isPicturesNoteBlock(block: string): boolean {
  const lines = block.split('\n');
  if (lines[0] !== PAGE_PICTURES_HEADING || lines.length < 2) {
    return false;
  }
  const pictureLines = lines.slice(1);
  return (
    pictureLines.length > 0 &&
    pictureLines.every(line => /^-\shttps:\/\/\S+( \([^)]*\))?$/.test(line) || line === PAGE_PICTURES_HEADING)
  );
}

/**
 * The trailing host pictures block of `content`, or undefined when the final
 * blank-line-separated block is not a note block in full. Rendered markdown
 * has no JSON prefix, so unlike stripPagePicturesNote this needs none.
 */
export function trailingPicturesNoteBlock(content: string): string | undefined {
  const blocks = content.split('\n\n');
  const last = blocks[blocks.length - 1];
  if (blocks.length < 2 || last === undefined || !isPicturesNoteBlock(last)) {
    return undefined;
  }
  return last;
}

/**
 * `content` with any trailing host pictures blocks removed, for budget,
 * preview, and summary accounting only. Spill bytes and raw content keep the
 * note. A mid-text heading mention, or a trailing block with any non-note
 * line, is returned unchanged.
 */
export function stripTrailingPicturesNoteForAccounting(content: string): string {
  let result = content;
  for (;;) {
    const blocks = result.split('\n\n');
    const last = blocks[blocks.length - 1];
    if (blocks.length < 2 || last === undefined || !isPicturesNoteBlock(last)) {
      return result;
    }
    result = blocks.slice(0, -1).join('\n\n');
  }
}

/** A tool's own name, without the server prefix a connector adds. */
function baseToolName(toolName: string): string {
  const separator = toolName.lastIndexOf('__');
  return separator < 0 ? toolName : toolName.slice(separator + 2);
}

/**
 * Host tools whose results never contain stored or outside text: the finding recorder answers with a fixed
 * line, and the task checklist writer answers with the checklist the model just wrote. Spaces, schedules and
 * reminders are not here: their results echo stored bodies, names and tasks that may hold page text saved in
 * an earlier turn. This is the only list; any tool not on it, including every connector, shell tool and
 * unknown name, counts as bringing in outside content.
 */
const HOST_ONLY_TOOL_NAMES: ReadonlySet<string> = new Set([TASK_STATE_TOOL_NAME, REPLACE_TASK_CHECKLIST_TOOL_NAME]);

/**
 * The memory page tools answer with a fixed sentence and the words the model sent, or with a page the host
 * has already marked. The read tool tells the turn itself when what it shows holds outside text, so a call does
 * not count as outside by its name. They are matched by their full name: a connector's tool carries its
 * server's prefix, so it can never pass for one.
 */
const HOST_ONLY_FULL_TOOL_NAMES: ReadonlySet<string> = new Set([
  REMEMBER_FACT_TOOL_NAME,
  UPDATE_FACT_TOOL_NAME,
  FORGET_FACT_TOOL_NAME,
  LIST_PAGES_TOOL_NAME,
  READ_PAGE_TOOL_NAME,
]);

/**
 * What the host itself recorded about the tool that ran a call. A connector chooses its tools' names, so a
 * name alone never earns a tool the standing of one of the assistant's own tools or of the search provider.
 */
export interface HostToolStamp {
  /** The call ran one of the assistant's own built-in tools, not a connector's. */
  host_tool: boolean;
  /** The call went to the connector the person designated as the search provider. */
  search_provider: boolean;
  /** The call ran one of the search tools the designated provider's record declares. */
  search_result: boolean;
  /** The call ran one of the page-read tools the designated provider's record declares. */
  page_reader: boolean;
}

/** The stamp of a call the host recorded nothing about: it earns no standing. */
export const NO_HOST_STAMP: HostToolStamp = {
  host_tool: false,
  search_provider: false,
  search_result: false,
  page_reader: false,
};

/** Reads the host's stamp from the call info it wrote; a call with no info earns no standing. */
export function hostToolStamp(
  info:
    Pick<InternalToolCallInfo, 'type' | 'search_provider_call' | 'search_result_call' | 'page_read_call'> | undefined,
): HostToolStamp {
  return info === undefined
    ? NO_HOST_STAMP
    : {
        host_tool: info.type === 'truefoundry-system',
        search_provider: info.search_provider_call === true,
        search_result: info.search_result_call === true,
        page_reader: info.page_read_call === true,
      };
}

/**
 * Whether a tool's result may hold text written outside the chat: true for every tool except the assistant's
 * own host-only tools. A connector's tool with one of their names still brings in outside content.
 */
export function toolReturnsOutsideContent(input: { tool_name: string; stamp: HostToolStamp }): boolean {
  const hostOnly =
    HOST_ONLY_TOOL_NAMES.has(baseToolName(input.tool_name)) || HOST_ONLY_FULL_TOOL_NAMES.has(input.tool_name);
  return !(input.stamp.host_tool && hostOnly);
}

/** The kind of content a tool's result is, so a card or a memory note can say where something was read. */
export function readSourceOf(toolName: string, stamp: HostToolStamp): ReadSource {
  const baseName = baseToolName(toolName);
  if (isBrowserToolName(baseName)) {
    return 'browser_page';
  }
  if (stamp.search_provider && (stamp.search_result || stamp.page_reader)) {
    return 'page';
  }
  if (isGmailReadToolName(baseName) || isMailReadToolName(baseName)) {
    return 'email';
  }
  if (CALENDAR_READ_TOOL_NAMES.some(name => name === baseName)) {
    return 'event';
  }
  return baseName === EXTRACT_DOCUMENT_TEXT_TOOL_NAME ? 'file' : 'tool_result';
}

/**
 * Records where the links and addresses of one tool result came from, before the model reads it. The search
 * provider's results are the person's to open; every other text is data, the headers of their own mail and their
 * events' guests too, and so is the result of any other connector's tool that only shares a search tool's name.
 * `argument_values` are the call's own strings, so a search that names a link counts as opening a page.
 */
export function recordToolResultProvenance(input: {
  state: WebSearchTurnState;
  tool_name: string;
  /** What the host recorded about the tool: only the search provider's results are the person's to open. */
  stamp: HostToolStamp;
  argument_values: readonly string[];
  texts: readonly string[];
}): void {
  const { provenance } = input.state;
  const searchTool = input.stamp.search_provider && input.stamp.search_result;
  if (searchTool && !namesUrl(input.argument_values)) {
    recordSearchResults({ provenance, texts: input.texts });
    return;
  }
  const source = readSourceOf(input.tool_name, input.stamp);
  const pageReader = input.stamp.search_provider && input.stamp.page_reader;
  // A page read names the page it read in its own arguments, so where its links were read is known by host.
  const page_site = source === 'page' || source === 'browser_page' ? firstUrlHost(input.argument_values) : null;
  for (const text of input.texts) {
    if (source === 'email') {
      recordEmailText({ provenance, text });
    } else {
      recordUntrustedText({ provenance, text, source, page_site });
    }
    if (pageReader) {
      // A page the chat opened is the exception to that rule for its pictures: opening the page
      // saw them, so a space may use a picture file the search result never named. Only the
      // page's own pictures count, and the page's text itself stays untrusted data.
      recordPageImageUrls({ provenance, urls: pageImageUrls(text) });
    }
  }
}
