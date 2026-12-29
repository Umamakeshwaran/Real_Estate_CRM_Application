# Uyron RealtyFlow

A real estate CRM for Indian developers and brokers: leads, clients, projects, bookings, a 3D site map, and AI voice follow-up with consent checks. Change the name shown in the CRM under Settings.

## Run it on your computer

Needs Node.js 22 or newer. No database install is required: development uses an embedded Postgres in `./data`.

```sh
npm install
cp .env.example .env
npm run seed
npm run dev
```

Open http://localhost:5173. The seed creates fictional clients and projects. Sign in with one of these emails and the `DEMO_PASSWORD` value from `.env`:

| Email | Role |
|---|---|
| `admin@demo.manai.test` | Administrator, sees everything |
| `chennai.manager@demo.manai.test` | Branch manager |
| `divya@demo.manai.test` | Sales agent, sees only their own leads |

To start again with fresh demo data, stop the app, delete `data` and `storage`, and run `npm run seed`.

| Command | What it does |
|---|---|
| `npm test` | Business rules and API tests on an in-memory database |
| `npm run typecheck` | Type checks for the server and the web app |
| `npm run build` then `npm start` | Builds the web app and serves everything from port 4000 |

## Documents

| Document | Contents |
|---|---|
| [Product](docs/PRODUCT.md) | Modules, screens, navigation, design |
| [Architecture](docs/ARCHITECTURE.md) | System, database, AI voice workflow, 3D plan |
| [Compliance](docs/COMPLIANCE.md) | Indian calling, RERA, privacy and tax rules, with sources |
| [AI calling plan](docs/AI_CALLING_PLAN.md) | Uyron's own voice agent: design, costs, phases |
| [AI calls: phone and consent](docs/AI_CALLS_PHONE_AND_CONSENT.md) | Operator checklist, consent drafts, questions for a lawyer |
| [Voice server](voice-server/README.md) | The voice agent itself, with a free demo |
| [Roadmap](docs/ROADMAP.md) | What is left, effort, expertise, **what we need from you** |
| [Cloudflare](docs/CLOUDFLARE.md) | The live CRM: costs, updates, backups, restore |
| [Deployment](docs/DEPLOYMENT.md) | Running on your own server with PostgreSQL instead |
| [Runbook](docs/RUNBOOK.md) | Start, stop, daily checks, backups, incidents |
| [Administrator guide](docs/ADMIN_GUIDE.md) | Day-to-day administration, loading layouts, connecting lead sources |
