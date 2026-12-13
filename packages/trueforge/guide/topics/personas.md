---
id: personas
title: Personas
covers: settings:model-roles, route:persona, route:personaKnowledge
---

A persona is a helper with its own name, role and model that can answer in any chat. For example, a travel persona named Zara can plan your trips, while Aman handles everything else.

How to get there: Click **More** in the left bar, then **Settings**, then **Roles and Personas**.

!!! note "Persona or agent?"

    A persona talks with you in your chats, the way Aman does. An [agent](agents.md) is a saved setup for a job, such as a weekly report, that you try on its own or run on a schedule. If you want someone to chat with, make a persona.

## Make a persona

=== "Computer"

    ![The Personas tab, with three personas and the Add persona button](../../../../docs/screenshots/app/personas-list-desktop.png)

=== "Phone"

    ![The Personas tab, with three personas and the Add persona button](../../../../docs/screenshots/app/personas-list-phone.png)

1. Click the **Personas** tab.
2. Click **Add persona**.
3. In **Name**, type the name you will call it by, such as Zara.
4. In **Also answers to**, type any other names for it, with commas between them, such as "Z, Zara Quinn". You can skip this.
5. In **Model**, pick the model the persona should use.
6. In **Role**, describe how it should answer, such as "You are a travel planner. Suggest two options and say what each costs."
7. Click **Create persona**.

Each name must be different from every other persona's names.

## Talk to a persona

- By name: start your message with the name, such as "Zara, plan a long weekend in Porto". Zara answers the rest of that chat, with the same history.
- From the menu: click the button beside the message box that shows who is answering. Its tip says **Choose a persona**. Under **Who answers this chat**, click a persona.

The button only shows once you have made at least one persona.

To go back to the main assistant, click the button and choose the first name in the list. Or say so in the chat, using the assistant's name, such as "Can I talk to Mannie again?"

!!! tip

    Just mentioning a name doesn't switch personas. "I was reading about Zara yesterday" keeps the same speaker.

## Choose what a persona can read

1. Find the persona's row. In the card that says what the persona can read, tick **General Memory** if Zara may use your shared notes with Aman.
2. Tick **Learned Profile** if Zara may use what Aman has learned about you.
3. Click **Save choices**.

Until you save a choice for both, the persona cannot answer. If you leave the card without saving, nothing is recorded.

If the persona's model is not marked private, Aman shows recent examples first and asks you to confirm. The examples are shown only on that screen. Allowing a source covers what is there now and anything added later. Click **Cancel** and nothing is saved.

Saving with both boxes off records "no" for both. The persona can then answer, without either source.

To stop a source, untick it and click **Save choices**. No confirmation is asked. It stops future use at once. It cannot take back what was already shared.

If the persona's model destination or private marking changed after you allowed a source, the card says so and one save re-confirms the choice for the current model. If the model cannot be verified, saving a new grant is refused until you choose a model again. Turning a source off still works in that state.

You can make the same two choices on the **Memory** page, under **Sharing**. Both places edit the same record.

## Give a persona its own documents

Each persona can have a private library of documents, links and notes. Only that persona searches them.

1. Click **Knowledge** on the persona's row.
2. Pick **File**, **Link** or **Text**.
3. Choose the file, paste the link, or paste the text with a title.
4. Click **Add to library**.

Aman reads new documents in the background. You can keep chatting while it does.

## Change or remove a persona

- Click **Edit** on its row, change what you need, then click **Save persona**.
- Click **Delete** on its row to remove it. It is removed at once, without asking first. Its memories are kept, and past chats still show who answered.

## Choose which model does each job

The top of this page also sets which model answers you and which does background work, such as summarizing long chats. See [A model for each job](../../../../docs/model-roles.mdx).

## Good to know

- A persona changes who answers, not what Aman may do. Tools, approvals and safety rules stay the same.
- Each persona keeps its own memories. On the **Memory** page you can choose which personas can read each other's notes. See [Memory](memory.md).
- If you move a persona from a marked private model to a model that is not marked private, Aman shows its notes and asks you to confirm first. Cancelling keeps the persona where it was.
- If a persona's model is removed, the persona stays. Its row says the model is missing, so you can pick another one.

## Related

- [Agents](agents.md)
- [Personalization](personalization.md)
- [A model for each job](../../../../docs/model-roles.mdx)
