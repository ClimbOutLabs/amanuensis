/**
 * Walks an email from "Aman wants to send this" to the mail server, through the real server with a scripted
 * model and a stand-in mail server that keeps every call it receives. An email can take one card, the send
 * card, or two when a draft is saved first. Each test reads the cards the person is shown and what the mail
 * server received, never how the rule is built.
 */
import { z } from '@hono/zod-openapi';
import type { Turn, TurnInputItem } from '@truefoundry/trueforge-core/agent-session';
import {
  isMailSendToolName,
  MAIL_CONNECTOR_NAME,
  MAIL_DRAFT_TOOL_NAME,
} from '@truefoundry/trueforge-core/core/email/mailConnector/toolContract';
import { TENANT_ID } from '../../../src/apis/sessions';
import configuration from '../../../src/config';
import { SqliteMcpServerStore } from '../../../src/db/sqlite/mcp-server-store/SqliteMcpServerStore';
import { registerMailConnector } from '../../../src/runtime/mailConnector';
import { approvalPrompt } from '../../../src/runtime/telegram/telegramReplies';
import { TurnStreamingEventSchema } from '../../../src/schemas/events';
import { GetTurnResponseSchema } from '../../../src/schemas/turn';
import { MODEL_FQN, startApprovalTestServer, type ApprovalTestServer } from '../../fixtures/approvalTestServer';
import {
  INERT_MAIL_ACCOUNTS,
  startInertMcpServer,
  type InertMailCall,
  type InertMcpServer,
} from '../../fixtures/inertMcpServer';
import { RUN_DIRECTIVE_PREFIX } from '../../fixtures/scriptedModelServer';

const TURN_TIMEOUT_MS = 60_000;

const [HOME_ACCOUNT, WORK_ACCOUNT] = INERT_MAIL_ACCOUNTS;

const AGENT_SPEC = {
  model: { name: MODEL_FQN },
  instructions: 'Do exactly what is asked.',
  mcp_servers: [{ name: MAIL_CONNECTOR_NAME, preload: true }],
  config: {
    sandbox: { enabled: false },
    generative_ui: { enabled: false },
    ask_user_questions: { enabled: false },
    dynamic_sub_agents: { enabled: false },
    context_management: { compaction: { enabled: false }, large_tool_response: { enabled: false } },
  },
};

interface Email {
  recipients: string[];
  subject: string;
  body: string;
  account_name?: string;
}

/** A new email each time, so one test's answers never cover another's. */
function emailTo(name: string): Email {
  return {
    recipients: [`${name}@harbour.example`],
    subject: `Bread order for ${name}`,
    body: `Hi ${name}, could I order two loaves for Saturday?`,
  };
}

type Answer = { status: 'allow'; scope: 'once' | 'chat' | 'always'; from_account?: string } | { status: 'deny' };

describe('an email Aman sends for the person', () => {
  let server: ApprovalTestServer;
  let mailServer: InertMcpServer;
  const originalMailUrl = configuration.MAIL_SIDECAR_MCP_URL;

  beforeAll(async () => {
    server = await startApprovalTestServer({ mailSendList: true });
    mailServer = await startInertMcpServer({ mail: true });
    server.setFirstPartyOrigins([mailServer.origin]);
    configuration.MAIL_SIDECAR_MCP_URL = mailServer.url;
    await registerMailConnector({
      url: mailServer.url,
      mcpServerStore: new SqliteMcpServerStore(server.db()),
      tenant_id: TENANT_ID,
    });
  }, 120_000);

  afterAll(async () => {
    configuration.MAIL_SIDECAR_MCP_URL = originalMailUrl;
    await mailServer.close();
    await server.close();
  });

  beforeEach(() => {
    mailServer.resetInvocations();
  });

  /** The emails the mail server was told to send or forward, in order. */
  function sent(): InertMailCall[] {
    return mailServer.mailCalls().filter(call => isMailSendToolName(call.name));
  }

  function savedDrafts(): InertMailCall[] {
    return mailServer.mailCalls().filter(call => call.name === MAIL_DRAFT_TOOL_NAME);
  }

  async function createChat(): Promise<string> {
    const response = await server.request('/api/v1/sessions', json({ agent: { spec: AGENT_SPEC } }));
    const body: unknown = await response.json();
    if (response.status !== 201) {
      throw new Error(`session create failed (${String(response.status)}): ${JSON.stringify(body)}`);
    }
    return z.object({ data: z.object({ id: z.string() }).loose() }).parse(body).data.id;
  }

  function json(body: unknown): RequestInit {
    return { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
  }

  function sendTurn({ chatId, input }: { chatId: string; input: TurnInputItem[] }): Promise<Response> {
    return server.request(
      `/api/v1/sessions/${chatId}/turns`,
      json({ input, stream: true, client_timezone: 'Europe/London' }),
    );
  }

  async function runTurn({ chatId, input }: { chatId: string; input: TurnInputItem[] }): Promise<Turn> {
    const response = await sendTurn({ chatId, input });
    if (response.status !== 200) {
      throw new Error(`create turn failed (${String(response.status)}): ${await response.text()}`);
    }
    const created = (await response.text())
      .split('\n')
      .filter(line => line.startsWith('data: '))
      .map(line => TurnStreamingEventSchema.parse(JSON.parse(line.slice('data: '.length))))
      .find(event => event.type === 'turn.created');
    if (created === undefined) {
      throw new Error('the turn stream carried no turn.created event');
    }
    const saved = await server.request(`/api/v1/sessions/${chatId}/turns/${created.turn_id}`);
    return GetTurnResponseSchema.parse(await saved.json()).data;
  }

  /** Has Aman try the mail tool with this email, and returns the cards the chat then waits on. */
  async function attempt({ chatId, tool, email }: { chatId: string; tool: string; email: Email }) {
    server.model.next({ toolArguments: email });
    const turn = await runTurn({
      chatId,
      input: [{ type: 'user.message', content: `${RUN_DIRECTIVE_PREFIX}${tool} to ${email.recipients.join(', ')}` }],
    });
    if (turn.state.status !== 'done') {
      throw new Error(`turn is not done: ${JSON.stringify(turn.state)}`);
    }
    return turn.state.required_actions.flatMap(action =>
      action.type === 'tool.approval_required'
        ? action.tool_calls.map(call => ({ ...call, thread_id: action.thread_id, action }))
        : [],
    );
  }

  /** The one card the chat waits on after Aman tries the mail tool. */
  async function askFor(input: { chatId: string; tool: string; email: Email }) {
    const [card, ...others] = await attempt(input);
    if (card === undefined || others.length > 0) {
      throw new Error(`expected one card, found ${String(others.length + (card === undefined ? 0 : 1))}`);
    }
    return card;
  }

  async function approve({ chatId, card }: { chatId: string; card: { thread_id: string; id: string } }) {
    await runTurn({ chatId, input: answer({ card, approval: { status: 'allow', scope: 'once' } }) });
  }

  /** Saves the email as a draft the person approved, which a later send of the same email can be backed by. */
  async function approveDraft({ chatId, tool, email }: { chatId: string; tool: string; email: Email }) {
    await approve({ chatId, card: await askFor({ chatId, tool, email }) });
  }

  /** What the card shows of the email, in the order a person reads it. */
  function shownOn(card: Awaited<ReturnType<typeof askFor>>) {
    const email = card.tier3_card?.email;
    if (email == null) {
      throw new Error('The card shows no draft of the email.');
    }
    return {
      action: email.action,
      to: email.to.map(person => person.address),
      subject: email.subject,
      body: email.body,
      from: card.tier3_card?.mail_from,
    };
  }

  function answer({ card, approval }: { card: { thread_id: string; id: string }; approval: Answer }): TurnInputItem[] {
    return [{ type: 'user.tool_approval', thread_id: card.thread_id, tool_call_id: card.id, approval }];
  }

  it(
    'shows a send card with the whole email, and is sent only after that card is approved, when no draft of it was approved first',
    async () => {
      const chatId = await createChat();
      const email = emailTo('abe');
      const card = await askFor({ chatId, tool: 'send_email', email });
      expect(card.tier).toBe(3);
      expect(shownOn(card)).toEqual({
        action: 'send',
        to: email.recipients,
        subject: email.subject,
        body: email.body,
        from: HOME_ACCOUNT,
      });
      expect(sent()).toEqual([]);
      expect(savedDrafts()).toEqual([]);

      await approve({ chatId, card });
      expect(sent()).toEqual([{ name: 'send_email', arguments: { ...email, account_name: HOME_ACCOUNT } }]);
    },
    TURN_TIMEOUT_MS,
  );

  it(
    'shows the whole email on a draft card, then on a send card, and reaches the mail server only after both are approved',
    async () => {
      const chatId = await createChat();
      const email = emailTo('dana');
      const whole = { to: email.recipients, subject: email.subject, body: email.body, from: HOME_ACCOUNT };

      const draftCard = await askFor({ chatId, tool: MAIL_DRAFT_TOOL_NAME, email });
      expect(draftCard.tier).toBe(3);
      expect(shownOn(draftCard)).toEqual({ action: 'save', ...whole });
      expect(savedDrafts()).toEqual([]);

      await approve({ chatId, card: draftCard });
      expect(savedDrafts()).toHaveLength(1);
      expect(sent()).toEqual([]);

      const sendCard = await askFor({ chatId, tool: 'send_email', email });
      expect(sendCard.tier).toBe(3);
      expect(shownOn(sendCard)).toEqual({ action: 'send', ...whole });
      expect(sent()).toEqual([]);

      await approve({ chatId, card: sendCard });
      expect(sent()).toEqual([{ name: 'send_email', arguments: { ...email, account_name: HOME_ACCOUNT } }]);
    },
    TURN_TIMEOUT_MS,
  );

  it(
    'asks again on a new send card when the same send is tried again, and sends nothing until that card is approved',
    async () => {
      const chatId = await createChat();
      const email = emailTo('lin');
      await approveDraft({ chatId, tool: MAIL_DRAFT_TOOL_NAME, email });
      await approve({ chatId, card: await askFor({ chatId, tool: 'send_email', email }) });
      expect(sent()).toHaveLength(1);

      const again = await askFor({ chatId, tool: 'send_email', email });
      expect(shownOn(again).action).toBe('send');
      expect(sent()).toHaveLength(1);

      await approve({ chatId, card: again });
      expect(sent()).toHaveLength(2);
    },
    TURN_TIMEOUT_MS,
  );

  it.each([
    { change: 'body', changed: { body: 'Please send me your price list as well.' } },
    { change: 'subject', changed: { subject: 'A different subject' } },
    { change: 'recipient', changed: { recipients: ['someone-else@harbour.example'] } },
  ])(
    'shows its $change on a new send card when it differs from the approved draft, and sends only what that card showed',
    async ({ changed }) => {
      const chatId = await createChat();
      const email = emailTo('mira');
      await approveDraft({ chatId, tool: MAIL_DRAFT_TOOL_NAME, email });

      const changedEmail = { ...email, ...changed };
      const card = await askFor({ chatId, tool: 'send_email', email: changedEmail });
      expect(shownOn(card)).toEqual({
        action: 'send',
        to: changedEmail.recipients,
        subject: changedEmail.subject,
        body: changedEmail.body,
        from: HOME_ACCOUNT,
      });
      expect(sent()).toEqual([]);

      await approve({ chatId, card });
      expect(sent()).toEqual([{ name: 'send_email', arguments: { ...changedEmail, account_name: HOME_ACCOUNT } }]);
    },
    TURN_TIMEOUT_MS,
  );

  it(
    'sends nothing when the person says no to the draft and then no to the send, or no to a send card',
    async () => {
      const chatId = await createChat();
      const refusedDraft = emailTo('noor');
      const draftCard = await askFor({ chatId, tool: MAIL_DRAFT_TOOL_NAME, email: refusedDraft });
      await runTurn({ chatId, input: answer({ card: draftCard, approval: { status: 'deny' } }) });
      expect(savedDrafts()).toEqual([]);
      // A refused draft does not block a send: the send asks on its own card, and a no there sends nothing.
      const directSendCard = await askFor({ chatId, tool: 'send_email', email: refusedDraft });
      await runTurn({ chatId, input: answer({ card: directSendCard, approval: { status: 'deny' } }) });
      expect(sent()).toEqual([]);

      const email = emailTo('nadia');
      await approveDraft({ chatId, tool: MAIL_DRAFT_TOOL_NAME, email });
      const sendCard = await askFor({ chatId, tool: 'send_email', email });
      await runTurn({ chatId, input: answer({ card: sendCard, approval: { status: 'deny' } }) });
      // The card was answered with a no, so a later yes for it has nothing to send.
      await sendTurn({ chatId, input: answer({ card: sendCard, approval: { status: 'allow', scope: 'once' } }) });
      expect(sent()).toEqual([]);
    },
    TURN_TIMEOUT_MS,
  );

  it.each(['chat', 'always'] as const)(
    'offers no "Always allow" on either card, and an answer of "%s" is refused with nothing saved or sent',
    async scope => {
      const chatId = await createChat();
      const email = emailTo(`sam-${scope}`);
      const draftCard = await askFor({ chatId, tool: MAIL_DRAFT_TOOL_NAME, email });
      expect(draftCard.can_chat_allow).toBe(false);
      expect(draftCard.can_always_allow).toBe(false);
      const refusedDraft = await sendTurn({
        chatId,
        input: answer({ card: draftCard, approval: { status: 'allow', scope } }),
      });
      expect(refusedDraft.status).toBe(422);
      expect(savedDrafts()).toEqual([]);

      await approve({ chatId, card: draftCard });
      const sendCard = await askFor({ chatId, tool: 'send_email', email });
      expect(sendCard.can_chat_allow).toBe(false);
      expect(sendCard.can_always_allow).toBe(false);
      const refusedSend = await sendTurn({
        chatId,
        input: answer({ card: sendCard, approval: { status: 'allow', scope } }),
      });
      expect(refusedSend.status).toBe(422);
      expect(sent()).toEqual([]);
    },
    TURN_TIMEOUT_MS,
  );

  it(
    'forwarding an email takes the same two cards: the first keeps it as a draft, the second forwards it',
    async () => {
      const chatId = await createChat();
      const email = emailTo('ines');
      const first = await askFor({ chatId, tool: 'forward_email', email });
      expect(first.tier3_card?.mail_draft).toBe(true);
      await approve({ chatId, card: first });
      expect(sent()).toEqual([]);

      const second = await askFor({ chatId, tool: 'forward_email', email });
      expect(sent()).toEqual([]);
      await approve({ chatId, card: second });
      expect(sent().map(call => call.name)).toEqual(['forward_email']);
    },
    TURN_TIMEOUT_MS,
  );

  it(
    'sends nothing when two chats hold a draft card for the same forward and both cards are approved',
    async () => {
      const firstChat = await createChat();
      const secondChat = await createChat();
      const email = emailTo('twin');
      // Both cards are shown before either is answered, and both show the forward as a draft only.
      const firstCard = await askFor({ chatId: firstChat, tool: 'forward_email', email });
      const secondCard = await askFor({ chatId: secondChat, tool: 'forward_email', email });
      expect(firstCard.tier3_card?.mail_draft).toBe(true);
      expect(secondCard.tier3_card?.mail_draft).toBe(true);

      await approve({ chatId: firstChat, card: firstCard });
      expect(sent()).toEqual([]);
      // The first approval saved the draft, but the second card never showed a send.
      await approve({ chatId: secondChat, card: secondCard });
      expect(sent()).toEqual([]);
    },
    TURN_TIMEOUT_MS,
  );

  it(
    'sends only once when two chats hold a send card backed by the same draft and both cards are approved',
    async () => {
      const firstChat = await createChat();
      const secondChat = await createChat();
      const email = emailTo('shared');
      await approveDraft({ chatId: firstChat, tool: MAIL_DRAFT_TOOL_NAME, email });
      // Both send cards are shown while the one approved draft is on file.
      const firstCard = await askFor({ chatId: firstChat, tool: 'send_email', email });
      const secondCard = await askFor({ chatId: secondChat, tool: 'send_email', email });
      expect(shownOn(firstCard).action).toBe('send');
      expect(shownOn(secondCard).action).toBe('send');

      await approve({ chatId: firstChat, card: firstCard });
      expect(sent()).toHaveLength(1);
      // The draft is used up now, and the second card showed a send backed by that draft, not a
      // send of its own, so approving it sends nothing more.
      await approve({ chatId: secondChat, card: secondCard });
      expect(sent()).toHaveLength(1);
    },
    TURN_TIMEOUT_MS,
  );

  it(
    'in Telegram the send card is a message with the whole email and the account it goes from, and nothing is sent before a tap',
    async () => {
      const chatId = await createChat();
      const email = emailTo('kai');
      await approveDraft({ chatId, tool: MAIL_DRAFT_TOOL_NAME, email });
      const card = await askFor({ chatId, tool: 'send_email', email });

      const message = approvalPrompt(card.action, card.id);
      // Buttons only ride a message that shows everything the card shows.
      expect(message?.complete).toBe(true);
      for (const shown of [email.recipients[0], email.subject, email.body, HOME_ACCOUNT]) {
        expect(message?.text).toContain(shown);
      }
      expect(sent()).toEqual([]);
    },
    TURN_TIMEOUT_MS,
  );

  describe('with more than one email account', () => {
    it(
      'names the account on both cards and sends from that account when the answer picks no other',
      async () => {
        const chatId = await createChat();
        const email = { ...emailTo('pia'), account_name: WORK_ACCOUNT };
        const draftCard = await askFor({ chatId, tool: MAIL_DRAFT_TOOL_NAME, email });
        expect(draftCard.tier3_card?.mail_from).toBe(WORK_ACCOUNT);
        expect(draftCard.tier3_card?.mail_from_choices).toEqual([...INERT_MAIL_ACCOUNTS]);
        await approve({ chatId, card: draftCard });

        const sendCard = await askFor({ chatId, tool: 'send_email', email });
        expect(sendCard.tier3_card?.mail_from).toBe(WORK_ACCOUNT);
        await approve({ chatId, card: sendCard });
        expect(sent().map(call => call.arguments['account_name'])).toEqual([WORK_ACCOUNT]);
      },
      TURN_TIMEOUT_MS,
    );

    it(
      'sends from the account the person picked on the send card, once, with the email the card showed',
      async () => {
        const chatId = await createChat();
        const email = emailTo('quinn');
        // Both accounts have written to this person before, so a pick of either has no new address.
        for (const account_name of INERT_MAIL_ACCOUNTS) {
          const earlier = { ...email, account_name, subject: `Earlier, from ${account_name}` };
          await approveDraft({ chatId, tool: MAIL_DRAFT_TOOL_NAME, email: earlier });
          await approve({ chatId, card: await askFor({ chatId, tool: 'send_email', email: earlier }) });
        }
        mailServer.resetInvocations();

        await approveDraft({ chatId, tool: MAIL_DRAFT_TOOL_NAME, email });
        const sendCard = await askFor({ chatId, tool: 'send_email', email });
        expect(sendCard.tier3_card?.mail_from).toBe(HOME_ACCOUNT);

        await runTurn({
          chatId,
          input: answer({ card: sendCard, approval: { status: 'allow', scope: 'once', from_account: WORK_ACCOUNT } }),
        });
        expect(sent()).toEqual([{ name: 'send_email', arguments: { ...email, account_name: WORK_ACCOUNT } }]);
      },
      TURN_TIMEOUT_MS,
    );

    it(
      'sends nothing when the account picked on the send card has never written to that address, and says to ask again from that account',
      async () => {
        const chatId = await createChat();
        const email = emailTo('rosa');
        const draftCard = await askFor({ chatId, tool: MAIL_DRAFT_TOOL_NAME, email });
        expect(draftCard.tier3_card?.mail_new_recipients).toEqual(['rosa@harbour.example']);
        await approve({ chatId, card: draftCard });
        const sendCard = await askFor({ chatId, tool: 'send_email', email });

        const refused = await sendTurn({
          chatId,
          input: answer({ card: sendCard, approval: { status: 'allow', scope: 'once', from_account: WORK_ACCOUNT } }),
        });
        expect(refused.status).toBe(422);
        expect(await refused.text()).toContain('Ask Aman to send it from that account');
        expect(sent()).toEqual([]);
      },
      TURN_TIMEOUT_MS,
    );

    it(
      'sends nothing when the answer names an account that is not one of the person’s own',
      async () => {
        const chatId = await createChat();
        const email = emailTo('tessa');
        await approveDraft({ chatId, tool: MAIL_DRAFT_TOOL_NAME, email });
        const sendCard = await askFor({ chatId, tool: 'send_email', email });

        await sendTurn({
          chatId,
          input: answer({
            card: sendCard,
            approval: { status: 'allow', scope: 'once', from_account: 'someone@elsewhere.example' },
          }),
        });
        expect(sent()).toEqual([]);
      },
      TURN_TIMEOUT_MS,
    );
  });
});
