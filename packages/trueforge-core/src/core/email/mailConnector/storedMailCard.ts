/**
 * What a mail approval card record establishes on its own, read as one coherent contract.
 * Those records hold the held call's tool name and arguments, whether approval was required, the
 * classifier's reason, the card itself with the message it showed, and, on records written since
 * the step stamp existed, the stamp: the step the card presented and whether an approved draft
 * backed it. Some of those records settle the step the card presented; the rest cannot, and
 * dispatch must not guess at them from the draft state as it stands now. A record that is missing
 * a field the step depends on, or whose fields contradict each other, settles nothing: missing or
 * contradictory is unknown, never not applicable and never a default value.
 */
import type { InternalToolCallInfo } from '../../llm/LLMTypes';
import { MAIL_DRAFT_REASON, MAIL_NEW_RECIPIENT_REASON, MAIL_SEND_REASON } from '../../permissions/connectorTrust';
import { isMailSendToolName, MAIL_FORWARD_TOOL_NAME } from './toolContract';

export type StoredMailCardStep = { mail_step: 'keep' | 'send'; mail_draft_backed: boolean } | 'unknown' | undefined;

type CardExpectation = { mail_step: 'keep' | 'send'; backed: 'must_be_false' | 'must_be_true' | 'any' } | 'unknown';

/**
 * The step the card itself presented, derived from the reason and the card alone, plus what those
 * two say about the draft backing. 'unknown' when the reason is missing or is not a mail reason,
 * when the card is missing, or when the card contradicts the reason: a shown action that does not
 * match the step, a draft marker on a send card, or a new recipient list that does not match the
 * new recipient reason. A plain listing card carries no message action, so the reason is what
 * settles those, and only a shown action that is present can contradict it.
 */
function cardExpectation(info: InternalToolCallInfo): CardExpectation {
  const reason = info.tier_reason;
  if (reason !== MAIL_DRAFT_REASON && reason !== MAIL_SEND_REASON && reason !== MAIL_NEW_RECIPIENT_REASON) {
    return 'unknown';
  }
  const card = info.tier3_card;
  if (card === null || card === undefined) {
    return 'unknown';
  }
  const newRecipients = card.mail_new_recipients;
  if (reason === MAIL_NEW_RECIPIENT_REASON) {
    if (!Array.isArray(newRecipients) || newRecipients.length === 0) {
      return 'unknown';
    }
  } else if (Array.isArray(newRecipients) && newRecipients.length > 0) {
    return 'unknown';
  }
  const shownAction = card.email?.action;
  if (reason === MAIL_DRAFT_REASON || (reason === MAIL_NEW_RECIPIENT_REASON && card.mail_draft === true)) {
    // The card showed the message being saved as a draft and nothing sent, whatever the draft
    // state has done since. A card whose shown message says otherwise contradicts its reason.
    if (shownAction !== undefined && shownAction !== 'save') {
      return 'unknown';
    }
    return { mail_step: 'keep', backed: 'must_be_false' };
  }
  if (shownAction !== undefined && shownAction !== 'send') {
    return 'unknown';
  }
  if (card.mail_draft === true) {
    return 'unknown';
  }
  // A forward only reached a send card when a draft the person approved was on file for it, so a
  // forward send card was backed by that draft. A plain send card may be backed or not.
  if (reason === MAIL_SEND_REASON && info.original_tool_name === MAIL_FORWARD_TOOL_NAME) {
    return { mail_step: 'send', backed: 'must_be_true' };
  }
  return { mail_step: 'send', backed: 'any' };
}

/**
 * The step a stored, unstamped mail card presented, read from its own record alone. Undefined when
 * the call is not a mail card this applies to (a stamped card, a draft-tool call the dispatch
 * settles by name, or a call that carries no trace of a card at all). 'unknown' when the record
 * carries card traces but cannot show what was approved: the approval flag is missing on a record
 * that holds a reason, a card or a backing field, the reason is missing or is not a mail reason,
 * the card is missing, the card contradicts the reason, or a backing field is present with no
 * stamp beside it. A plain send card also never recorded whether a draft the person approved
 * backed it, and a backed send and a send of its own are different approvals.
 */
export function storedMailCardStep(info: InternalToolCallInfo): StoredMailCardStep {
  if (!isMailSendToolName(info.original_tool_name)) {
    return undefined;
  }
  if (info.mail_step !== undefined) {
    return undefined;
  }
  if (info.is_approval_required !== true) {
    const hasCardTrace =
      info.tier_reason !== undefined || info.tier3_card !== undefined || info.mail_draft_backed !== undefined;
    return hasCardTrace ? 'unknown' : undefined;
  }
  if (info.mail_draft_backed !== undefined) {
    return 'unknown';
  }
  const expectation = cardExpectation(info);
  if (expectation === 'unknown') {
    return 'unknown';
  }
  if (expectation.mail_step === 'keep') {
    return { mail_step: 'keep', mail_draft_backed: false };
  }
  if (info.original_tool_name === MAIL_FORWARD_TOOL_NAME) {
    return { mail_step: 'send', mail_draft_backed: true };
  }
  return 'unknown';
}

/**
 * The step a stamped mail card presented, validated as one contract: the stamp, the approval flag,
 * the backing field, the reason and the card must all be present and must agree with each other.
 * Undefined when the call is not a stamped mail send card. 'unknown' when any field the step
 * depends on is missing, above all the backing field on a send stamp, or when the stamp
 * contradicts the card it stamps: a step the reason and card do not present, a backing the card
 * cannot have, or a shown action that does not match the stamp.
 */
export function stampedMailCardStep(info: InternalToolCallInfo): StoredMailCardStep {
  if (!isMailSendToolName(info.original_tool_name)) {
    return undefined;
  }
  if (info.mail_step === undefined) {
    return undefined;
  }
  if (info.is_approval_required !== true) {
    return 'unknown';
  }
  if (info.mail_draft_backed === undefined) {
    return 'unknown';
  }
  const expectation = cardExpectation(info);
  if (expectation === 'unknown') {
    return 'unknown';
  }
  if (info.mail_step !== expectation.mail_step) {
    return 'unknown';
  }
  if (expectation.backed === 'must_be_false' && info.mail_draft_backed !== false) {
    return 'unknown';
  }
  if (expectation.backed === 'must_be_true' && info.mail_draft_backed !== true) {
    return 'unknown';
  }
  return { mail_step: info.mail_step, mail_draft_backed: info.mail_draft_backed };
}
