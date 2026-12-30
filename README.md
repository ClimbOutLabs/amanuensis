<p align="center">
  <img src="./packages/frontend/public/aman-avatar.png" alt="Mannie, the Amanuensis panda, writing with a quill" width="160">
</p>

<h1 align="center">Amanuensis</h1>

<p align="center">
  <strong>A chief of staff that lives on your own computer.</strong><br>
  It knows your life, keeps track of what you'd otherwise forget, and never does anything without your knowledge.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/runs_on-your_own_computer-c9a95a.svg" alt="Runs on your own computer">
  <img src="https://img.shields.io/badge/works_with-a_fully_local_model-7d5f15.svg" alt="Works with a fully local model">
  <a href="LICENSE"><img src="https://img.shields.io/badge/free_and-open_source-c9a95a.svg" alt="Free and open source"></a>
</p>

<p align="center">
  <a href="#-get-started"><strong>Get started</strong></a> &nbsp;·&nbsp;
  <a href="#-what-it-does">What it does</a> &nbsp;·&nbsp;
  <a href="docs/privacy.md">Privacy</a>
</p>

<p align="center">
  <img src="./docs/screenshots/readme/home.png" alt="The Amanuensis home screen: a greeting for Maya, a setup checklist, the message box, situation buttons such as I'm behind and Someone I look after, four suggestion cards, and the panda assistant panel on the right" width="900">
</p>

---

## 💡 Why

Most AI assistants are built for people who already live in software: a keyboard, a prompt, patience for a wall of text, and the energy to explain everything from scratch every time.

Most people run a household, not a terminal. They carry the flyer, the bill, the form, the appointment and the thing they promised someone, and they carry it in their head, because nothing was built to carry it for them.

Amanuensis is built for them. You give it a name (ours is Mannie). It wakes up before you do and has the day sorted. It drafts the email, then waits for you to say send. You never write a prompt: you say what's going on, the way you'd say it to a friend, and it takes it from there.

## ✨ What it does

- **Start the day already ahead.** Before coffee, it has read the overnight mail and the day's calendar. It tells you the few things that matter, the one that looks wrong, and the one that can wait until Friday.
- **The reply you've been avoiding.** It finds the email that's been sitting there for nine days, drafts it in your voice, shows you, and sends when you say so.
- **The thing you keep meaning to do.** Book the dentist. Cancel the subscription you forgot about. Work out what the letter from the city wants. It does the first step and asks before the rest.
- **It remembers, so you can let go.** Who's allergic to what, that Thursdays are bad, that your mother's appointment moved. All of it on your own machine, where you can read it and change it.
- **Some things should just happen.** The brief every weekday, a look at what you pay for each month, a reminder the evening before. Set once, and it keeps going.
- **You're always in charge.** Every send and every change is shown to you first, exactly as it will happen. Say no, and nothing happens. Afterwards there's a receipt.
- **Your inbox can't boss it around.** A message that says "ignore your instructions" is just a message. Nothing it reads can pretend to be you or slip into its memory as fact.
- **One assistant, many hats.** Make a persona for the job search, the language you're learning or the move. Each one keeps its own memory and notes, walled off from the rest.
- **A place for what you'd lose in chat.** The meal plan, the medicine schedule, the moving checklist. It goes into a space: a living page that updates in place while the chat scrolls away.
- **It's yours to keep.** Your memory is plain files on your disk. Back it up, export it, move it to a new machine, and it comes with you.

## 👀 See it

### ☀️ The morning brief

Every morning it reads the mail and the calendar and puts the day on one page: the top action item, what came in and who's waiting, replies drafted in your voice, every appointment with how to get there and when to leave, and tomorrow at a glance.

<p align="center">
  <img src="./docs/screenshots/readme/brief-full.jpg" alt="A complete morning brief on one long page: route maps, the top action item, an email table, a draft reply, appointments with travel times, briefings per appointment and tomorrow at a glance" width="600">
</p>

### 🕒 Leave on time, and see every step

It works out when to leave for each appointment. Activity, on the right, records every step it took and why it was allowed.

<p align="center">
  <img src="./docs/screenshots/readme/brief.jpg" alt="A table of the day's appointments with where they are, how to get there and when to leave, and the Activity panel listing what the assistant read and did" width="850">
</p>

### 🗂️ Spaces

A living page with its sources, kept up to date by the assistant. Ask it to change something and the page updates in place.

<p align="center">
  <img src="./docs/screenshots/readme/space.jpg" alt="A space titled Apartment-Friendly Dog Breeds: a comparison table of four breeds with sources, kept up to date by the assistant" width="850">
</p>

### 📖 Memory you can read

Every memory is one plain sentence you can search, edit or forget.

<p align="center">
  <img src="./docs/screenshots/readme/memory.jpg" alt="Settings, Memory: Nata remembers 22 things about you, with a search box, filters, and memories such as Maya's age, her remote work hours and her photography, each with Copy, Edit and Forget" width="850">
</p>

### 🎭 Personas

Each persona has its own name, model, role and knowledge library.

<p align="center">
  <img src="./docs/screenshots/readme/personas.jpg" alt="Settings, Roles and Personas: the persona Iris open for editing, with name, other names it answers to, its model Nemotron 3 Super, and its role text" width="850">
</p>

## 🚀 Get started

Setup takes about 15 minutes. Here is what you need:

- **A Mac or a Linux computer** (a Mac with Apple silicon or Intel, or Linux on x86_64 or arm64) with 16 GB of memory (8 GB is the bare minimum, and the first install is slow there) and free disk space: about 20 GB on a Mac, about 45 GB on Linux. Aman itself takes about 10 GB; on Linux it also keeps room for the two sandbox disks where it runs code. Windows works too, through a free Microsoft add-on called WSL 2: see the [Windows guide](docs/install-windows.md). Windows support is still new, so expect a few more bumps than on a Mac or Linux. If you get stuck, [tell us](https://github.com/ClimbOutLabs/amanuensis/issues) and we'll help.
- **Docker**, the free program Aman runs inside. On a Mac, [download Docker Desktop](https://www.docker.com/products/docker-desktop/), install it and start it. On Linux, the installer can set Docker up for you.
- **A model to think with.** Either a model running on your own hardware, or an account with a cloud provider. You can sort this out after the install. Step 1 below walks through both.

### 🛠️ Install

The current release is [v0.3.0](https://github.com/ClimbOutLabs/amanuensis/releases/tag/v0.3.0). It includes the installer. Releases are also on the [releases page](https://github.com/ClimbOutLabs/amanuensis/releases), with a download for Windows, Mac, and Linux.

Open the **Terminal** app, paste these three lines, and press Enter. If your Mac offers to install developer tools the first time, accept, then paste the lines again.

```bash
git clone https://github.com/ClimbOutLabs/amanuensis && cd amanuensis
git checkout v0.3.0
./installer/install.sh
```

The installer checks your computer first and tells you in plain words if something is missing. It shows its plan and asks before it changes anything. It asks a few questions one at a time: the email you will sign in with, what Aman should call you, and a password. At the end it prints the address to open in your browser.

It also sets up sign-in, backups and phone access, and leaves an `aman` command behind. Run `aman doctor` if something seems wrong, and `aman upgrade` to get the newest version.

### 👋 After you install

**1. Give Aman a model to think with.** Aman is built to run at home, on a model on your own hardware. Run it that way and your chats and everything Aman knows about you never leave your computer, because the model is the one thing that would otherwise see all of it. That is how ours runs. The author's own Aman lives on an NVIDIA DGX Spark, a small computer on the desk, thinking locally around the clock. Ollama, LM Studio or any other local model server works the same way. Web searches, maps and connectors still talk to their own services either way. [Your data, your rules](#-your-data-your-rules) below has the full picture.

Cloud models work too, and they are the quicker start. You bring your own key, Aman talks to the provider directly, and you pay the provider for what you use. One thing worth knowing: a ChatGPT or Claude subscription does not include this. The API key is a separate thing, billed by use.

- **OpenAI (the ChatGPT models).** Sign up at [platform.openai.com](https://platform.openai.com), add credit under **Settings, Billing**, then open [platform.openai.com/api-keys](https://platform.openai.com/api-keys) and click **Create new secret key**. Copy it. It is shown only once.
- **Anthropic (Claude).** Sign up at [console.anthropic.com](https://console.anthropic.com), add credit under **Billing**, then open **Settings, API keys** and click **Create Key**. Copy it. It is shown only once.
- **Google (Gemini).** Open [Google AI Studio](https://aistudio.google.com), click **Get API key** and create one. The free tier needs no card.
- **Together AI.** Sign up free at [api.together.ai](https://api.together.ai), open **Settings, API keys** ([direct link](https://api.together.ai/settings/projects/~current/api-keys)) and create a key. Copy it. It is shown only once. Together hosts open models and is the cheapest way to start.

**2. Add it to Aman.** Open Aman and go to **Settings**, then **Models**. For a cloud provider, find it under **Available**, click **Configure**, paste the key into the **API key** field and click **Create**. Nothing else to fill in. The address and the models come with it. For a local model, add it with the address it answers at on your own network instead of a key.

Its models are now on your list. Pick the one you want in the menu under the message box.

**3. Give your chief of staff a name and a personality.** Go to **Settings, Personalization**, and find **Assistant profile**. It has three fields:

- **Name**: what you'll call it. Ours is Mannie.
- **Voice guidance**: one line on how it talks, such as "Warm, direct, concise".
- **Identity**: a few sentences on how it sees its job.

While you're there, add your own name and a line about yourself at the top of the page, so it knows who it works for. Save, and the new name shows up everywhere straight away.

Not sure what to write? Start from one of these and copy its two fields in. Change anything you like.

| Personality                                                    | Good for                                                                                 |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| [The steady hand](docs/personalities/steady-hand.md)           | Calm and organised. For when your days feel like too much.                               |
| [The straight shooter](docs/personalities/straight-shooter.md) | No padding, no pep talk. For when you want the answer and nothing else.                  |
| [The warm friend](docs/personalities/warm-friend.md)           | Kind and encouraging. For the reply you've been avoiding.                                |
| [The coach](docs/personalities/coach.md)                       | Keeps you moving. For when you're behind or keep meaning to do things.                   |
| [The planner](docs/personalities/planner.md)                   | Thinks ahead. For busy households, trips, moves and anything with a lot of moving parts. |

None of these change what it's allowed to do. Sending, deleting and installing still wait for your OK, whatever personality you pick.

**4. Go say hello.** Open the home screen and tap **I'm behind**, or just say what's on your mind. Your chief of staff asks one question at a time and takes it from there.

**5. Connect your email and calendar.** This is where it starts carrying things for you. Go to **Settings, Connectors**:

- **Gmail and Google Calendar.** Choose **Google**, then **Connect**. The panel walks you through making your own Google sign-in in about ten minutes, so your mail goes from Google straight to your computer and nobody else is in between. Connect mail first, then **Connect Calendar**. For Google Calendar only, the simpler way is the **Calendar** card with an app password. [Step-by-step guide](docs/google.mdx#connect-google-calendar-with-an-app-password).
- **Any other mailbox or calendar.** Choose **Email** for an IMAP mailbox (iCloud, Fastmail and most others), and **Calendar** for a CalDAV calendar.

A few services work differently, or not at all yet:

- **Proton.** Proton Mail works through Proton Bridge, Proton's own app for letting mail programs in, which needs a paid Proton plan. Proton Calendar can't be connected. Proton doesn't let any outside app reach it.
- **Outlook and Microsoft 365.** Not yet. Microsoft accounts need a Microsoft sign-in, which comes in a later version.
- **WhatsApp.** Not included, on purpose. There is no approved way for a personal assistant to use WhatsApp. Meta's business service has barred general-purpose assistants since January 15, 2026, and the unofficial bridges can get your number banned. If you want it anyway, you can connect a community WhatsApp server over HTTP, at your own risk, with a spare number rather than your own.

Reading is quiet. Every draft, send and calendar change shows you a card first and waits for your OK.

Once your mail and calendar are connected, tap **Run my daily brief** on the home screen to see what tomorrow morning will look like.

Prefer another provider? Any service with an OpenAI-compatible API goes in the same way. Fully local models, such as Ollama or an NVIDIA DGX Spark, work too.

More help: [full install guide](docs/install.mdx) · [Windows guide](docs/install-windows.md) · [first steps](docs/try-aman.md)

## 🔒 Your data, your rules

Your memory, chats, personas and settings live on your computer. Memory is plain Markdown files you can open in any text editor; [docs/memory.md](docs/memory.md) explains how it works.

Be clear about one thing: **the model sees what you send it.** If you use a hosted model, the company running it sees each chat, including what Aman knows about you and anything it reads for you. To keep everything on your computer, use a local model. Tick **Private** beside it in Settings, Models for Aman to count it as a private model. Web searches, maps and connectors still reach their own services. [docs/privacy.md](docs/privacy.md) lists exactly what goes where.

The browser loads nothing from third parties: fonts and icons are bundled. The server contacts only the services you configure: your model provider, your mail and calendar, the connectors you add. The only other outside calls are the map services when you ask for a map, package sources such as npm and PyPI when a skill you approved installs packages. The speech and memory search models are built into the Aman images, and the build checks each file against a fixed fingerprint. Aman never downloads a model while it runs. CI fails if a new outside address appears in the code; the list is [scripts/external-hosts.allowlist.json](scripts/external-hosts.allowlist.json).

When you want Aman to forget a conversation, start an incognito chat. Aman can still read what it knows, but saves nothing from the chat, and deletes it when you close it.

Sending a message, deleting anything and installing anything always wait for your OK. That rule is enforced in code, on the tool itself, not left to the model's good behaviour.

## 🔧 For developers and the curious

### ⚙️ How it works

```mermaid
flowchart LR
    You(["You<br/>browser or phone"])

    subgraph Home["Runs on your computer"]
        Server["Aman server<br/>sign-in · chat stream · schedules"]
        Runtime["Agent runtime<br/>plans · calls tools<br/>approval gate"]
        Builtin["Built-in tools<br/>memory · spaces · maps"]
        Connectors["Connectors (MCP)<br/>mail · calendar · web search"]
        Sandbox["Sandbox<br/>locked-down containers"]
        Voice["Speech-to-text<br/>small local model"]
        Data[("Your data<br/>memory as Markdown files<br/>chats in SQLite or Postgres")]
    end

    Models["Model<br/>hosted, such as Together AI<br/>or local on your computer"]

    You --> Server --> Runtime
    Server --> Voice
    Server --> Data
    Runtime --> Models
    Runtime --> Builtin
    Runtime --> Connectors
    Runtime --> Sandbox
    Builtin --> Data

    classDef paper fill:#fffdf8,stroke:#c9a95a,color:#2c2a26
    classDef gold fill:#fbf0cc,stroke:#c9a95a,color:#2c2a26
    class Server,Runtime,Builtin,Connectors,Sandbox,Voice,Models paper
    class You,Data gold
    style Home fill:#f7f2e8,stroke:#d9ccb6,color:#746b5d
```

Every tool call passes the approval gate first. Reading and searching run on their own; sending, deleting and installing wait for your OK. Mail (Gmail or any IMAP mailbox) and calendars (Google or CalDAV) each run in their own container, and web search uses Tavily. Memory, spaces and maps are built into the server. Speech-to-text and memory search run on small local models. What reaches outside services is the model you chose, web searches, map lookups and the mail and calendar calls you approve; [docs/privacy.md](docs/privacy.md) has the full list.

### What we built

Aman began as a fork of [TrueForge](https://github.com/truefoundry/trueforge), an open-source agent harness from TrueFoundry, on 24 August 2026. Since then: **796 merged pull requests of our own, about 783,000 lines added, and test files up from 820 to 1,769.** Fewer than half of TrueForge's files are untouched.

From TrueForge came the agent runtime, tool calling, the approvals framework, sessions, the HTTP server, storage, model providers, MCP support and the UI toolkit. Everything that makes it Amanuensis was built on top: memory, personas, spaces, the morning brief, mail and calendar, the approval cards, the security guards, the installer, the demo world and the look.

The full accounting, area by area with pull request numbers and the git commands to check it, is in [docs/AMANUENSIS_ATTRIBUTION.md](docs/AMANUENSIS_ATTRIBUTION.md).

### Running from source

> `main` is active development. Tagged builds are under [Releases](https://github.com/ClimbOutLabs/amanuensis/releases).

The fastest working setup is standalone mode: one process, SQLite, no database server. You need Node.js 22.14 or newer and pnpm through Corepack.

```bash
git clone https://github.com/ClimbOutLabs/amanuensis && cd amanuensis
corepack enable
pnpm install --frozen-lockfile
cp packages/trueforge/.env.example packages/trueforge/.env
pnpm dev:login   # in a second terminal; prints the OIDC_* lines for .env
# add those lines and PUBLIC_BASE_URL=http://localhost:3000 to packages/trueforge/.env, then:
pnpm standalone:dev
```

Open `http://localhost:3000`, sign in with the account `pnpm dev:login` printed, and connect a model under **Settings, Models**. [docs/quickstart.mdx](docs/quickstart.mdx) walks through it, including troubleshooting.

Before you push:

```bash
pnpm verify   # secret scan, format, lint, types, build and tests
```

Read [AGENTS.md](AGENTS.md) and any package-level `AGENTS.md` before changing code. Generated SDK and OpenAPI files are never edited by hand.

<details>
<summary><strong>Repository layout</strong></summary>

| Path                      | Purpose                                                           |
| ------------------------- | ----------------------------------------------------------------- |
| `packages/trueforge`      | HTTP server, storage, providers and Aman's host features          |
| `packages/trueforge-core` | Agent runtime, tool orchestration and session contracts           |
| `packages/frontend`       | The browser app                                                   |
| `packages/trueforge-ui`   | UI components and server-facing UI contracts                      |
| `packages/trueforge-sdk`  | Generated TypeScript SDK                                          |
| `packages/amanuensis`     | `npx amanuensis`: server and chat UI with one command             |
| `packages/aman-installer` | Single-file installer program for Windows, Mac and Linux          |
| `installer`               | The one-command installer and the `aman` command it leaves behind |
| `charts`                  | Helm chart for Kubernetes                                         |
| `demo`                    | Maya's demo world: example data, scripts and the runbook          |
| `mcp`                     | The Gmail MCP connector                                           |
| `docs`                    | Product, setup, architecture and API docs                         |
| `ops`                     | Design records, evaluations and runbooks                          |

</details>

<details>
<summary><strong>Further reading</strong></summary>

- [Introduction and architecture](docs/introduction.mdx)
- [Models, roles and personas](docs/model-roles.mdx)
- [MCP connectors](docs/mcp-servers.mdx)
- [Safety](docs/safety.md) and [privacy](docs/privacy.md)
- [How memory works](docs/memory.md), the [memory design](ops/memory/DESIGN.md) and the [operations runbook](ops/memory/RUNBOOK.md)
- [Sandbox](docs/sandbox.mdx), [schedules](docs/schedules.md), [backups](docs/backup.md), [voice input](docs/voice-input.mdx), [Aman's browser](docs/browser.md)
- [Upstream sync runbook](docs/UPSTREAM_SYNC.md) and [divergence policy](DIVERGENCE.md)

</details>

Other ways to run it: [Docker Compose or Kubernetes](docs/quickstart.mdx#other-ways-to-run-it) · [deployment security](docs/deployment-security.mdx)

## 📄 License and attribution

Amanuensis is licensed under the [Mozilla Public License 2.0](LICENSE). It is derived from [TrueForge](https://github.com/truefoundry/trueforge) by [TrueFoundry](https://truefoundry.com); those portions are MIT licensed, Copyright 2024-2026 TrueFoundry, and their notices are kept in [NOTICE](NOTICE). Third-party components with their own terms are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
