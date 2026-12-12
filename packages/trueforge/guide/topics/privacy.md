---
id: privacy
title: Your privacy
covers:
---

Aman runs on your own computer, so your things stay with you. Only a few things leave your computer, and only when Aman needs them to help you.

## What stays on your computer

- Your chats, personas, agents and settings. They are kept in a database file on your computer.
- Your memory. It's a set of plain text files on your computer.
- Voice input and voice mode. Your speech turns into text on your computer.
- Memory search. Aman finds related memories on your computer.
- Backups. Aman writes them to a folder on your computer.

Voice mode ends by itself after 2 minutes of quiet, so the microphone isn't left on.

The speech and memory search models ship inside Aman. Nothing is downloaded while Aman runs.

## What leaves your computer

Some things go out, and only when needed:

- To your model: Each chat goes to the model you chose, with what Aman knows about you and anything it read for you. A local model keeps all of this on your computer.
- To the web search service: The search words, and the pages Aman opens from the results.
- To Twilio and the phone company, only if you set up texts or calls: Your phone number, each text, and the sound of each call. The voice and the transcript of a call are made on your computer.
- To the map service: The places and routes Aman looks up. With the **Maps** switch off, only after you approve the card.
- To the model a new chat starts on, when Aman notices something new for you, such as a calendar clash: a short description of that one thing, so the model can suggest how loudly to tell you. Nothing is sent when nothing is new. See [Reach me](reach-me.md).
- To your browser's push service, only for devices where you turned notices on: an item number and a short title such as "Reminder", never the text.
- To Google or your mail provider: What a connected email or calendar action sends, after you approve the card.

!!! tip "Keep your chats on your computer"

    Use a model that runs on your computer. Then your chats never leave it. A local model counts as private in Aman only when you tick **Private** beside it in Settings, Models. Web searches, maps and connectors still reach their own services.

## Models you mark private

You can mark a model private in **Settings**, **Models**. Tick **Private** beside the model.

Marking a model private is your word that its answers stay private. Aman does not check this for you. A local address on its own does not mark a model private. Every model starts out not marked private.

If you change where a marked model sends your chats, Aman stops treating it as private. Mark it private again under **Models** to turn the marking back on.

A chat with a marked private model stays private. Aman will not switch that chat to a model that is not marked private. To use another model, start a new chat.

## What a persona can read

Each persona has two choices. **General Memory** is your shared notes with Aman. The **Learned Profile** is what Aman has learned about you.

A persona cannot answer until you save a choice for both. Saving with both boxes off records "no" for both. That is a valid choice.

If the persona's model is not marked private, Aman shows you recent examples first. It asks you to confirm. The examples are shown only on that screen. Allowing a source covers what is there now and anything added later.

You can turn a source off at any time. Turning it off needs no confirmation. It stops future use at once. It cannot take back what was already shared.

## Searching past chats

Only a marked private model can search your past chats for you. A model that is not marked private cannot. This is true even for its own earlier chats.

Your own search in the chat list is unchanged.

## Chat without leaving a trace

An incognito chat is a chat Aman forgets when you close it. [Incognito chat](incognito.md) explains how to start one and what Aman keeps on purpose.

## Good to know

- You decide what goes out. Aman shows a card before it sends anything for you. See [Approval cards](approvals.md).
- Offline mode stops Aman's tools from reaching the internet. See [Permissions and offline mode](permissions.md).
- [Privacy in detail](../../../../docs/privacy.md) lists every service Aman talks to, and exactly what each one sees.

## Related

- [Incognito chat](incognito.md)
- [Approval cards](approvals.md)
- [Privacy in detail](../../../../docs/privacy.md)
