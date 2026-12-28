# Deployment

You need one Linux server (2 CPUs and 4 GB is a reasonable start), PostgreSQL 15 or newer, Node.js 22 or newer, a domain with HTTPS, and an Indian region if you want data kept in India.

> This has been tested with the embedded database, not yet with a separate PostgreSQL server. Run the checks at the end on a staging copy first.

## Install

```sh
git clone <your repository> manai && cd manai
npm ci
npm run build
cp .env.example .env
```

Set these in `.env`, readable only by the service user:

| Setting | Value |
|---|---|
| `NODE_ENV` | `production` |
| `DATABASE_URL` | `postgres://user:password@host:5432/manai`. Required in production |
| `PUBLIC_URL` | `https://crm.yourcompany.in` |
| `STORAGE_DIR` | A backed-up folder outside the code, such as `/var/lib/manai` |
| `HOST` | `127.0.0.1` behind a proxy on the same server |
| `TRUST_PROXY` | `true` only behind your own proxy |
| `DEMO_PASSWORD` | Leave empty. **Never run the seed in production** |
| `ANTHROPIC_API_KEY`, `EXOTEL_*`, `VOICE_BRIDGE_SECRET`, `WHATSAPP_*` | Only for the features you use |

Create the first administrator. The database tables are created at the same time:

```sh
ADMIN_EMAIL=you@yourcompany.in ADMIN_NAME="Your Name" ADMIN_PASSWORD='a long password' npm run create-admin -w server
```

Clear that line from your shell history. Running it again resets that person's password.

## Keep it running

`/etc/systemd/system/manai.service`:

```ini
[Unit]
After=network-online.target

[Service]
User=manai
WorkingDirectory=/opt/manai
ExecStart=/usr/bin/npm start
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```

Caddy gives you HTTPS automatically:

```
crm.yourcompany.in {
  reverse_proxy 127.0.0.1:4000
}
```

Run **one** copy of the server. The call scheduler and the sign-in limit live inside it, so two copies need a shared job lock and shared limits first.

## Backups and updates

- Back up the database with `pg_dump` and the storage folder daily, encrypted, to another location. Practise a restore every quarter.
- To update: back up, `git pull`, `npm ci`, `npm run build`, restart. Database changes run at start-up and have no automatic undo, so going back means restoring the backup.
- Follow the [runbook](RUNBOOK.md) for daily checks and incidents.
- Watch `https://crm.yourcompany.in/api/health`, disk space and failed calls.

## Before going live

1. `npm test` and `npm run typecheck` pass on the server's Node version.
2. Sign in as an administrator, a manager and an agent. Check that each sees only their own data.
3. Hold a unit, record a payment, upload a document and cancel. Then restore a backup and find the same records.
4. Open a project on a mid-range Android phone on mobile data.
5. Leave AI calls in practice mode until [Compliance](COMPLIANCE.md) is signed off and the speech bridge is tested.
