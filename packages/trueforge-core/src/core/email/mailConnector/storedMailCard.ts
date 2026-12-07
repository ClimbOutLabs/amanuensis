/**
 * What a mail approval card stored before the step stamp existed still establishes on its own.
 * Those cards hold the held call's tool name and arguments, the classifier's reason, and the card
 * itself with the message it showed. Some of those records settle the step the card presented; the
 * rest cannot, and dispatch must not guess at them from the draft state as it stands now. A record
 * that is missing a field the step needs settles nothing: missing is unknown, never not applicable.
 */
import type { InternalToolCallInfo } from '../../llm/LLMTypes';
import { MAIL_DRAFT_REASON, MAIL_NEW_RECIPIENT_REASON, MAIL_SEND_REASON } from '../../permissions/connectorTrust';
import { isMailSendToolName, MAIL_FORWARD_TOOL_NAME } from './toolContract';

export type StoredMailCardStep = { mail_step: 'keep' | 'send'; mail_draft_backed: boolean } | 'unknown' | undefined;

/**
 * The step a stored, unstamped mail card presented, read from its own record alone. Undefined when
 * the call is not a mail card this applies to (a stamped card, a draft-tool call the dispatch
 * settles by name, or a call that never asked for approval). 'unknown' when the record is an
 * approved, unstamped mail send but cannot show what was approved: its reason is missing or is
 * not a mail reason, or its card is missing. A plain send card also never recorded whether a
 * draft the person approved backed it, and a backed send and a send of its own are different
 * approvals. A card with no shown action settles nothing on its own either way: a plain listing
 * card carries no message action, so the reason is what settles those, and a shown action that
 * contradicts the reason makes the record unknown.
 */
export function storedMailCardStep(info: InternalToolCallInfo): StoredMailCardStep {
  if (!isMailSendToolName(info.original_tool_name) || info.is_approval_required !== true) {
    return undefined;
  }
  if (info.mail_step !== undefined) {
    return undefined;
  }
  const reason = info.tier_reason;
  if (reason !== MAIL_DRAFT_REASON && reason !== MAIL_SEND_REASON && reason !== MAIL_NEW_RECIPIENT_REASON) {
    return 'unknown';
  }
  const card = info.tier3_card;
  if (card === null || card === undefined) {
    return 'unknown';
  }
  const shownAction = card.email?.action;
  if (reason === MAIL_DRAFT_REASON || (reason === MAIL_NEW_RECIPIENT_REASON && card.mail_draft === true)) {
    // The card showed the message being saved as a draft and nothing sent, whatever the draft
    // state has done since. A card whose shown message says otherwise contradicts its reason.
    if (shownAction !== undefined && shownAction !== 'save') {
      return 'unknown';
    }
    return { mail_step: 'keep', mail_draft_backed: false };
  }
  if (shownAction !== undefined && shownAction !== 'send') {
    return 'unknown';
  }
  // A forward only reached a send card when a draft the person approved was on file for it, so a
  // forward send card was backed by that draft. A plain send card holds no such record.
  if (info.original_tool_name === MAIL_FORWARD_TOOL_NAME) {
    return { mail_step: 'send', mail_draft_backed: true };
  }
  return 'unknown';
}
