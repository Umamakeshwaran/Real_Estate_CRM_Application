# Architecture

## System

```mermaid
flowchart TB
  subgraph Browser
    Web[React web app\n3D with three.js]
  end
  subgraph Server[Node.js server, Fastify]
    API[API and permissions]
    Rules[Consent, RERA and booking rules]
    Jobs[Every 30 seconds:\nexpire holds, start due calls]
  end
  DB[(PostgreSQL)]
  Files[(Uploaded files)]
  Site[Website, ads, call centre] -->|key| API
  WA[WhatsApp Cloud API] -->|signed webhook| API
  Web --> API
  API --> Rules --> DB
  Jobs --> DB
  API --> Files
  API -->|optional| Claude[Claude API]
  Jobs -->|live mode only| Exotel
  Exotel <--> Bridge[Speech bridge\nnot built yet]
  Bridge -->|text turns| API
```

| Part | Choice | Why |
|---|---|---|
| Web | React, Vite, TanStack Query, three.js | 3D code loads only when a site is opened |
| Server | Fastify, TypeScript, zod | One process, every input checked |
| Database | PostgreSQL (embedded in development) | Transactions stop double booking |
| Conversation | Claude, with a scripted fallback in English, Hindi and Tamil | Calls keep working if the AI service is unavailable |
| Telephony | Exotel | Indian numbers and call flows |

**Security.** Passwords are hashed with scrypt. Sessions are random tokens in HTTP-only cookies and only their hash is stored. State-changing requests need a custom header. Sign-in is limited to 10 tries in 5 minutes. Uploads are identified by their bytes. Every query is limited to what the role may see. Changes to bookings, settings, users and units go to an audit log.

**Extending it.** Branches, projects, agents, stages and lead sources are data, not code. New interface languages go in the text table in `web/src/lib.ts`; new call languages need Claude and a voice.

## Database

21 tables, defined in [001_init.sql](../server/migrations/001_init.sql). Add later changes as `002_….sql`; they run in order at start-up.

```mermaid
erDiagram
  branches ||--o{ users : employs
  branches ||--o{ projects : runs
  projects ||--o{ project_phases : has
  projects ||--o{ units : contains
  projects ||--o{ media : shows
  clients ||--o{ consents : gives
  clients ||--o{ leads : makes
  users ||--o{ leads : handles
  leads ||--o{ activities : records
  leads ||--o{ followups : plans
  leads ||--o{ voice_calls : receives
  voice_calls ||--o{ voice_turns : contains
  leads ||--o{ bookings : becomes
  units ||--o{ bookings : reserved_by
  bookings ||--o{ payments : receives
  bookings ||--o{ documents : holds
```

Also: `sessions`, `settings`, `stages`, `lead_sources`, `audit_log`.

- One person is one client, matched by phone number. Each project enquiry is a lead.
- A unique index allows only one live booking per unit, even if two agents press the button together.
- A payment reference can be used once per booking and payment mode.
- A unit's reserved or sold status is changed only by bookings.

## AI voice workflow

```mermaid
flowchart TD
  A[Agent picks purpose, language, time] --> B{Checks: opt-out, consent,\nhours, attempts}
  B -->|fail| X[Refused, with the reason shown]
  B -->|pass| C[Scheduled]
  C --> D{Checked again\njust before the call}
  D -->|fail| Y[Blocked and logged]
  D -->|pass, practice mode| E[Call on screen]
  D -->|pass, live mode| F[Exotel dials]
  E --> G[Says it is an AI, asks if it is a good time]
  F --> G
  G --> H[Requirements, visit confirmation or feedback]
  H --> I{Every reply}
  I -->|stop calling me| J[Opt-out saved, call ends]
  I -->|wants a person| K[Follow-up task for the agent]
  I -->|continues| H
  H --> L[Summary, interest, budget and next step saved on the lead]
```

- **Common opt-out and human-request phrases are matched by code first**, in all nine languages, so the model cannot overrule them. Claude can also flag wording the list does not have. People phrase things in many ways, so a native speaker should extend the list before live calls.
- Practice mode is the default. It runs the whole conversation on screen as text, without a phone call.
- Without `ANTHROPIC_API_KEY` a scripted assistant handles English, Hindi and Tamil. Telugu, Kannada, Malayalam, Marathi, Bengali and Gujarati need Claude, and their opening and opt-out lines are still in English. Write those with a native speaker before using them live.
- With a key, call text is sent to Anthropic. The default model, Claude Opus 5.6, requires 30-day data retention. If a request is declined for safety, the API may answer with another Claude model. Set `ANTHROPIC_MODEL` to choose a different model.

### What is missing for real phone calls

A **speech bridge**: a small service that receives audio from Exotel, turns speech into text, asks the CRM what to say, and speaks the answer. Sarvam publishes a [guide for Exotel with Pipecat](https://docs.sarvam.ai/api/integration/build-voice-agent-with-exotel). The CRM side is ready. `token` is the value Exotel passes on as `CustomField`; each request needs the header `x-bridge-secret`:

| Request | Body | Purpose |
|---|---|---|
| `POST /api/voice/bridge/:token/start` | none | Opening line and language |
| `POST /api/voice/bridge/:token/turn` | `{ "text": "what the client said" }` | Next line |
| `POST /api/voice/bridge/:token/end` | none | Saves the summary |

The bridge should add interruption handling, a target of roughly one second per reply, and a transfer to a person where the plan allows it. The CRM does not record audio.

## 3D visualisation plan

| Stage | State |
|---|---|
| Interactive plots, flats, villas and shops with numbers, colours, status shapes and selection | Done |
| Stand on a plot, look out from a floor, hide upper floors | Done |
| Flat plan and list for older phones and screen readers | Done |
| 360° images and GLB models | Viewer done, with generated samples. Needs your files |
| Approved layouts as real shapes | Rectangles now, with optional rotation. Irregular plots need polygon support |
| CAD import (DWG/DXF) | Planned. Until then the layout is converted to a spreadsheet |
| Real terrain, satellite map, nearby places | Planned. Needs a map provider account |
| Sites above about 1,000 units | Needs instanced drawing. Today each unit is drawn separately |

**Asset guidelines.** 360° images: equirectangular, 2:1, 4096 × 2048, JPG or WebP, up to 40 MB. Models: GLB, in metres, about 100,000 triangles or fewer, textures up to 2048 px, up to 50 MB; 10 MB or less loads much faster on mobile data. Photos: JPG, PNG or WebP, up to 15 MB.

## On Cloudflare

The same code runs on Cloudflare with a different shell around it. `server/src/worker.ts` puts the whole API in one Durable Object, which also holds the database, the uploaded files and a one-minute scheduler. The web app is served as static files.

The routes keep their PostgreSQL SQL. `server/src/sqlite.ts` translates the subset this project uses to SQLite and refuses anything it does not know. The API tests run on both databases, so a query that works on only one fails the tests.
