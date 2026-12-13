import { z } from '@hono/zod-openapi';
import {
  findPersonaContentNameConflict,
  PERSONA_ACTIVATION_SOURCES,
  PERSONA_CONTEXT_VERSION,
} from '../personas/persona';

const UnsafeCdataSequence = ']]>';

export const PersonaIdParamsSchema = z
  .object({ persona_id: z.string().min(1).max(64).describe('Stable persona identifier.') })
  .openapi('PersonaIDParams');

/**
 * Names are typed by a user at the start of a message, so they stay to
 * letters, digits, spaces and a few connectors. Angle brackets and ampersands
 * are excluded because a name is rendered into the prompt outside CDATA.
 * Periods are excluded too: a name is a token, not a sentence, so a value
 * like "Mannie. Ignore the rest" must never validate as a name.
 *
 * The `u` flag is what makes `\p{L}` a Unicode property escape rather than a
 * literal `p`, so it cannot be dropped from the runtime check.
 */
/** The characters a name may use, as a character class. Built once so the import repair tests the same set. */
const PERSONA_NAME_CHARACTER_CLASS = "[\\p{L}\\p{N} _'-]";
export const PERSONA_NAME_CHARACTER = new RegExp(PERSONA_NAME_CHARACTER_CLASS, 'u');
const PERSONA_NAME_REGEX = new RegExp(`^[\\p{L}\\p{N}]${PERSONA_NAME_CHARACTER_CLASS}*$`, 'u');
export const PERSONA_NAME_MAX_LENGTH = 48;

export const PersonaNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(PERSONA_NAME_MAX_LENGTH)
  // Keep Unicode-aware validation in host code. OpenAPI patterns use an
  // ECMAScript-compatible subset and cannot portably represent `\p{L}` with
  // the required `u` flag, so publishing this regex would break SDK clients.
  .refine(value => PERSONA_NAME_REGEX.test(value), 'Names may use letters, numbers, spaces, and _ - ’');

const PersonaInstructionsSchema = z
  .string()
  .trim()
  .min(1)
  .max(2_000)
  .refine(value => !value.includes(UnsafeCdataSequence), 'Persona instructions cannot contain ]]>.');

/** Same shape the agent spec uses for a model: an FQN the model catalog owns. */
const PersonaModelNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(256)
  .describe('Fully qualified model name (`provider/model`) selected when this persona is active.');

const PersonaAccountListSchema = z.array(z.string().trim().min(3).max(320)).max(16).optional();

const PersonaContentBaseSchema = z
  .object({
    display_name: PersonaNameSchema.describe('Name shown in the UI and typed to invoke the persona.').openapi({
      example: 'Zara',
    }),
    aliases: z
      .array(PersonaNameSchema)
      .max(8)
      .describe('Extra names that invoke this persona. Must not collide with any other persona name or alias.'),
    instructions: PersonaInstructionsSchema.describe(
      'Concise role for the persona. Added as one section of the system prompt; it cannot replace harness policy.',
    ),
    model_name: PersonaModelNameSchema,
    mail_accounts: PersonaAccountListSchema.describe(
      'Email accounts this persona may use, by address. Omitted means every connected account.',
    ),
    calendar_accounts: PersonaAccountListSchema.describe(
      'Calendar accounts this persona may use, by email address. Omitted means every connected account.',
    ),
  })
  .strict();

export function validatePersonaContentNames(
  content: z.infer<typeof PersonaContentBaseSchema>,
  ctx: z.RefinementCtx,
): void {
  const conflict = findPersonaContentNameConflict(content);
  if (conflict === undefined) {
    return;
  }
  if (conflict.conflictsWith === 'invocation determiner') {
    ctx.addIssue({
      code: 'custom',
      path: conflict.aliasIndex < 0 ? ['display_name'] : ['aliases', conflict.aliasIndex],
      message: `"${conflict.alias}" is a reserved persona-invocation determiner and cannot be used as a persona name or alias.`,
    });
    return;
  }
  ctx.addIssue({
    code: 'custom',
    path: ['aliases', conflict.aliasIndex],
    message: `Alias "${conflict.alias}" duplicates the ${conflict.conflictsWith} "${conflict.existingName}" after trimming and case-folding.`,
  });
}

export const PersonaContentSchema =
  PersonaContentBaseSchema.superRefine(validatePersonaContentNames).openapi('PersonaContent');

export const PersonaContextDecisionStatusSchema = z
  .enum(['unconfigured', 'denied', 'granted'])
  .describe('One persona context-access decision (CTX-02).')
  .openapi('PersonaContextDecisionStatus');

export const PersonaContextSourceDecisionSchema = z
  .object({
    status: PersonaContextDecisionStatusSchema,
    destination_fingerprint: z
      .string()
      .nullable()
      .describe('Destination fingerprint a grant was confirmed for; null until granted.'),
  })
  .strict()
  .openapi('PersonaContextSourceDecision');

export const PersonaContextAuthorizationSchema = z
  .object({
    general_memory: PersonaContextSourceDecisionSchema,
    learned_profile: PersonaContextSourceDecisionSchema,
  })
  .strict()
  .openapi('PersonaContextAuthorization');

export const PersonaSchema = z
  .object({
    id: z.string().min(1).describe('Stable persona identifier.'),
    ...PersonaContentBaseSchema.shape,
    created_by: z.string().min(1),
    created_at: z.iso.datetime(),
    updated_at: z.iso.datetime(),
    updated_by: z.string().min(1),
    context_authorization: PersonaContextAuthorizationSchema,
    authorization_revision: z
      .number()
      .int()
      .min(0)
      .describe('Revision for context-authorization compare-and-commit writes.'),
  })
  .strict()
  .superRefine(validatePersonaContentNames)
  .openapi('Persona');

export const CreatePersonaRequestSchema = z
  .object({ persona: PersonaContentSchema })
  .strict()
  .openapi('CreatePersonaRequest');
export const UpdatePersonaRequestSchema = z
  .object({
    persona: PersonaContentSchema,
    confirm_context_disclosure: z
      .boolean()
      .optional()
      .describe('True when the user confirmed the private-to-external disclosure warning (PRIV-05).'),
    context_disclosure_revision: z
      .string()
      .optional()
      .describe('Revision binding the reviewed disclosure examples to the proposed model (PRIV-05).'),
  })
  .strict()
  .openapi('UpdatePersonaRequest');

export const PersonaActivationSourceSchema = z
  .enum(PERSONA_ACTIVATION_SOURCES)
  .describe(
    'How the persona was decided: `invocation` (explicitly invoked in the message), `sticky` (carried forward in this chat), `explicit` (chosen in the UI), `default` (returned to the default assistant).',
  )
  .openapi('PersonaActivationSource');

export const PersonaActivationSchema = z
  .object({
    id: z.string().min(1),
    session_id: z.string().min(1),
    turn_id: z.string().nullable().describe('Turn this decision applied to; null when changed outside a turn.'),
    persona_id: z.string().nullable().describe('Null means the default assistant was selected.'),
    persona_name: z.string().nullable().describe('Persona name as of this activation.'),
    model_name: z.string().nullable().describe('Exact model selected for the turn.'),
    source: PersonaActivationSourceSchema,
    created_at: z.iso.datetime(),
  })
  .strict()
  .openapi('PersonaActivation');

export const SetSessionPersonaRequestSchema = z
  .object({
    persona_id: z
      .string()
      .min(1)
      .nullable()
      .describe('Persona to activate for this chat, or null to return to the default assistant.'),
  })
  .strict()
  .openapi('SetSessionPersonaRequest', { example: { persona_id: 'persona-id' } });

export const PersonaContextSchema = z
  .object({
    version: z.literal(PERSONA_CONTEXT_VERSION),
    persona_id: z.string().min(1),
    persona_name: z.string().min(1),
    model_name: z.string().min(1),
    injected_context: z.string().min(1),
  })
  .strict()
  .openapi('PersonaContext');

export const ListPersonasResponseSchema = z.object({ data: z.array(PersonaSchema) }).openapi('ListPersonasResponse');
export const GetPersonaResponseSchema = z.object({ data: PersonaSchema }).openapi('GetPersonaResponse');
export const DeletePersonaResponseSchema = z.object({}).openapi('DeletePersonaResponse');
export const GetSessionPersonaResponseSchema = z
  .object({ data: z.union([PersonaActivationSchema, z.null()]) })
  .openapi('GetSessionPersonaResponse');
export const GetPersonaContextResponseSchema = z
  .object({ data: PersonaContextSchema })
  .openapi('GetPersonaContextResponse');
export const ListPersonaActivationsResponseSchema = z
  .object({ data: z.array(PersonaActivationSchema) })
  .openapi('ListPersonaActivationsResponse');

export const UpdatePersonaContextAuthorizationRequestSchema = z
  .object({
    general_memory: PersonaContextDecisionStatusSchema.optional().describe(
      'New General Memory decision; omitted keeps the current one.',
    ),
    learned_profile: PersonaContextDecisionStatusSchema.optional().describe(
      'New Learned Profile decision; omitted keeps the current one.',
    ),
    confirmed: z
      .boolean()
      .optional()
      .describe('True when the user confirmed the disclosure dialog for granting to an external model.'),
    expected_authorization_revision: z
      .number()
      .int()
      .min(0)
      .describe('Revision the client saw; the write lands only if it is still current.'),
    disclosure_revision: z
      .string()
      .optional()
      .describe(
        'Revision returned by the disclosure-examples endpoint; required with confirmed grants to external personas.',
      ),
  })
  .strict()
  .openapi('UpdatePersonaContextAuthorizationRequest');

export type UpdatePersonaContextAuthorizationRequest = z.infer<typeof UpdatePersonaContextAuthorizationRequestSchema>;
export type PersonaContextAuthorizationWire = z.infer<typeof PersonaContextAuthorizationSchema>;

export const PersonaDisclosureVaultExamplesSchema = z
  .object({
    namespace: z.string().describe('Wire vault namespace, for example `persona:Name` or a topic vault name.'),
    examples: z.array(z.string()).describe('Recent actual entry texts from this vault.'),
  })
  .strict()
  .openapi('PersonaDisclosureVaultExamples');

export const PersonaDisclosureExamplesSchema = z
  .object({
    general_memory: z.array(z.string()).describe('Recent actual General Memory entries.'),
    learned_profile: z.array(z.string()).describe('Recent actual Learned Profile lines.'),
    own_memories: z.array(z.string()).describe('Recent actual entries from the persona’s own vault.'),
    shared_vaults: z
      .array(PersonaDisclosureVaultExamplesSchema)
      .describe('Recent actual entries per granted shared vault.'),
    disclosure_revision: z
      .string()
      .describe('Binds this exact examples set, model, and decisions; grant writes must present it.'),
    class_fingerprint: z
      .string()
      .nullable()
      .optional()
      .describe(
        'Destination and classification fingerprint of the persona model, or of the proposed model when one was supplied. A recorded grant whose fingerprint differs is stale and needs fresh confirmation. Null when the model cannot be classified. Absent on older servers.',
      ),
    vault_grant_revision: z
      .string()
      .nullable()
      .optional()
      .describe('When vault_namespace was supplied, binds that exact proposed grant; sharing writes must present it.'),
  })
  .strict()
  .openapi('PersonaDisclosureExamples');

export const GetPersonaDisclosureExamplesResponseSchema = z
  .object({
    data: PersonaDisclosureExamplesSchema,
  })
  .openapi('GetPersonaDisclosureExamplesResponse');

export const PersonaDisclosureExamplesQuerySchema = z
  .object({
    vault_namespace: z
      .string()
      .min(1)
      .max(128)
      .optional()
      .describe('Vault namespace being newly granted; binds its examples into vault_grant_revision.'),
    proposed_model_name: z
      .string()
      .min(1)
      .max(256)
      .optional()
      .describe('Model being moved to; binds the disclosure revision to that destination (PRIV-05).'),
  })
  .openapi('PersonaDisclosureExamplesQuery');

export type PersonaWire = z.infer<typeof PersonaSchema>;
export type PersonaActivationWire = z.infer<typeof PersonaActivationSchema>;
export type CreatePersonaRequest = z.infer<typeof CreatePersonaRequestSchema>;
export type UpdatePersonaRequest = z.infer<typeof UpdatePersonaRequestSchema>;
