import type { SessionHandle, TurnHandle, TurnInputItem } from '@truefoundry/trueforge-core/agent-session';
import { HTTPException } from 'hono/http-exception';
import type { Logger } from 'winston';

import type { ISessionStore } from '@truefoundry/trueforge-core/agent-session/store/ISessionStore';
import type { IModelPrivacyStore } from '../db/modelPrivacyStore';
import type { IModelProviderStore } from '../db/modelProviderStore';
import type { IPersonaStore } from '../db/personaStore';
import type { SessionCustom, TurnCustom } from '../db/sessionCustom';
import { createKnowledgeRelevanceJudge } from '../personaKnowledge/knowledgeRelevanceJudge';
import type { PersonaKnowledgeHit } from '../personaKnowledge/knowledgeRetrieval';
import { extractKnowledgeQuery, resolvePersonaKnowledgeBlock } from '../personaKnowledge/knowledgeTurnContext';
import {
  createInternalSourceState,
  PERSONA_LIBRARY_NEAR_MISS_MARKER,
  type InternalSourceState,
} from './internalSourceGuard';
import type { TurnModelUsage } from './modelUsage';
import { bindConversationPrivacyIfPrivate, classifyModelFqn, personaContextConfigured } from './privacyPolicy';
import type { TokenFactoryBudget } from './tokenFactoryBudget';

/** Internal-source facts for one turn, resolved before the turn exists. */
export interface TurnInternalSources {
  /**
   * Shared by the knowledge lookup (recorded here), the memory capability
   * (records what recall injected), and the turn's web_search policy.
   */
  internalSourceState: InternalSourceState;
  /**
   * Retrieved passages for the active persona, or the near-miss host fact when
   * the library was consulted and the relevance judge kept nothing.
   */
  personaKnowledgeBlock: string | undefined;
  /** The hits behind the block, for attribution enforcement on the final message. */
  personaKnowledgeHits: readonly PersonaKnowledgeHit[] | undefined;
  /** Carried on the turn record so a later approval resubmission can re-arm the library rule. */
  libraryNearMiss: true | null;
}

/**
 * Newest-first input snapshots walking back past resubmission turns (which
 * carry no user message), plus whether the immediate previous turn recorded a
 * library near-miss. The walk ends at the first user-authored question, the
 * root, or a missing turn; a visited set guards against a corrupt cycle.
 */
async function collectLibraryFallbackContext(input: {
  session: SessionHandle<SessionCustom, TurnCustom>;
  previousTurnId: string | null | undefined;
  previousTurn: TurnHandle<TurnCustom> | undefined;
}): Promise<{ historyInputs: TurnInputItem[][]; previousTurnNearMiss: boolean }> {
  const historyInputs: TurnInputItem[][] = [];
  let previousTurnNearMiss = false;
  const seen = new Set<string>();
  let turnId = input.previousTurnId ?? null;
  let turn = input.previousTurn;
  for (;;) {
    if (turn === undefined) {
      if (turnId === null || seen.has(turnId)) {
        break;
      }
      seen.add(turnId);
      turn = await input.session.getTurn(turnId).catch(() => undefined);
      if (turn === undefined) {
        break;
      }
    }
    if (historyInputs.length === 0) {
      previousTurnNearMiss = turn.custom?.library_near_miss === true;
    }
    historyInputs.push(turn.input);
    if (extractKnowledgeQuery(turn.input) !== undefined) {
      break;
    }
    turnId = turn.previous_turn_id;
    turn = undefined;
  }
  return { historyInputs, previousTurnNearMiss };
}

/**
 * One read per turn of the active persona's knowledge library, judged by the
 * persona's own model. Never throws: an unavailable library degrades to no
 * block rather than failing the turn.
 */
export async function resolveTurnInternalSources(input: {
  session: SessionHandle<SessionCustom, TurnCustom>;
  previousTurnId: string | null | undefined;
  /** Already-loaded previous turn, when the caller has one. */
  previousTurn?: TurnHandle<TurnCustom> | undefined;
  persona: { id: string; modelName: string } | undefined;
  turnInput: TurnInputItem[] | undefined;
  knowledgeDir: string;
  modelDir: string;
  modelProviderStore: IModelProviderStore;
  tokenFactoryBudget: TokenFactoryBudget;
  modelUsage: TurnModelUsage;
  logger: Logger;
  /**
   * Privacy gate inputs (CTX-03, OD-3). Production turn paths always pass
   * these; when a persona is active and they are absent, the gate fails
   * closed before the knowledge judge can transmit anything.
   */
  privacy?:
    | {
        personaStore: Pick<IPersonaStore, 'getPersona'>;
        sessionStore: ISessionStore<SessionCustom, TurnCustom>;
        modelPrivacyStore: IModelPrivacyStore;
      }
    | undefined;
  /** Main-assistant foreground model FQN for prep-time binding when no persona is active. */
  mainModelName?: string | undefined;
}): Promise<TurnInternalSources> {
  const internalSourceState = createInternalSourceState();
  if (input.persona === undefined) {
    if (input.privacy !== undefined && input.mainModelName !== undefined) {
      await bindConversationPrivacyIfPrivate({
        tenant_id: input.session.tenant_id,
        session_id: input.session.session_id,
        fqn: input.mainModelName,
        sessionStore: input.privacy.sessionStore,
        modelProviderStore: input.modelProviderStore,
        modelPrivacyStore: input.privacy.modelPrivacyStore,
      });
    }
    return {
      internalSourceState,
      personaKnowledgeBlock: undefined,
      personaKnowledgeHits: undefined,
      libraryNearMiss: null,
    };
  }
  // Privacy gate + binding (CTX-03, OD-3, DR-01): bind sticky privacy at the
  // resolution trigger even if the gate then refuses, refuse before the judge
  // when an already-private chat's persona model is no longer private, and
  // fail before any context is transmitted while either decision is
  // unconfigured. This runs before the relevance judge on every surface.
  {
    const tenantId = input.session.tenant_id;
    const classified =
      input.privacy === undefined
        ? undefined
        : await classifyModelFqn({
            tenant_id: tenantId,
            fqn: input.persona.modelName,
            modelProviderStore: input.modelProviderStore,
            modelPrivacyStore: input.privacy.modelPrivacyStore,
          });
    let isPrivate = input.session.record.privacy_established;
    if (input.privacy !== undefined && classified?.classification === 'private' && !isPrivate) {
      await input.privacy.sessionStore.establishSessionPrivacy({
        tenant_id: tenantId,
        session_id: input.session.session_id,
      });
      isPrivate = true;
    }
    if (isPrivate && classified !== undefined && classified.classification !== 'private') {
      throw new HTTPException(422, {
        message:
          'This chat is private, so it needs a model you marked private. Choose a private model for this persona, or start a new chat for an external model.',
      });
    }
    const personaRecord =
      input.privacy === undefined
        ? undefined
        : await input.privacy.personaStore.getPersona({
            tenant_id: tenantId,
            created_by: input.session.record.created_by_subject.subject_id,
            id: input.persona.id,
          });
    if (input.privacy !== undefined && (personaRecord === undefined || !personaContextConfigured(personaRecord))) {
      throw new HTTPException(422, {
        message:
          'This persona needs its context choices first. Open persona settings, review the context access card, and choose Allow or Deny for General Memory and the Learned Profile. Then try again.',
      });
    }
    if (input.privacy === undefined) {
      throw new HTTPException(422, {
        message:
          'This persona needs its context choices first. Open persona settings, review the context access card, and choose Allow or Deny for General Memory and the Learned Profile. Then try again.',
      });
    }
  }
  // History only matters for a resubmission, which carries no question of its own.
  const libraryFallback =
    extractKnowledgeQuery(input.turnInput) === undefined
      ? await collectLibraryFallbackContext({
          session: input.session,
          previousTurnId: input.previousTurnId,
          previousTurn: input.previousTurn,
        })
      : { historyInputs: [], previousTurnNearMiss: false };
  const tenantId = input.session.tenant_id;
  const knowledge = await resolvePersonaKnowledgeBlock({
    personaId: input.persona.id,
    tenantId,
    turnInput: input.turnInput,
    historyInputs: libraryFallback.historyInputs,
    previousTurnNearMiss: libraryFallback.previousTurnNearMiss,
    knowledgeDir: input.knowledgeDir,
    modelDir: input.modelDir,
    logger: input.logger,
    judge: createKnowledgeRelevanceJudge({
      tenantId,
      modelName: input.persona.modelName,
      modelProviderStore: input.modelProviderStore,
      tokenFactoryBudget: input.tokenFactoryBudget,
      modelUsage: input.modelUsage,
      logger: input.logger,
    }),
    sourceState: internalSourceState,
  });
  const nearMiss = internalSourceState.libraryConsulted && !internalSourceState.libraryAnswered;
  return {
    internalSourceState,
    // A near-miss names that host fact so the turn answers from the library or
    // reports its absence instead of web-divining one.
    personaKnowledgeBlock: knowledge?.block ?? (nearMiss ? PERSONA_LIBRARY_NEAR_MISS_MARKER : undefined),
    personaKnowledgeHits: knowledge?.hits,
    libraryNearMiss: nearMiss ? true : null,
  };
}
