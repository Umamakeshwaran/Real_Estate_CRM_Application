# The CRM on Cloudflare

The live address is `CRM_URL` in `.env.cloudflare`. It is not written here because this repository is public.

Everything runs in your own Cloudflare account under one Worker named `manai-crm`. Your computer does not need to be on.

| Part | Where it runs |
|---|---|
| Web pages, fonts, 3D viewer | Workers static assets |
| API, sign-in, business rules | One Durable Object, class `Crm` |
| Records | SQLite inside that Durable Object |
| Photos, tours, models, documents | The same database, in 1 MB pieces |
| Hold expiry and due calls | An alarm, once a minute |

**Why Workers, not Pages:** the CRM is an API as much as a website, and Workers runs both in one project.
**Why not D1:** D1 cannot hold a transaction open while the CRM checks a rule and then writes. Bookings and payments depend on that. The Durable Object uses the same SQLite engine and does support it.
**Why not R2 for files:** R2 has a free allowance but needs a payment method on the account.

## What it costs

Nothing per month while usage stays inside the Workers Free plan. On that plan, passing a limit causes errors until the reset at 00:00 UTC (5:30 am in India), not a bill. Limits are shared by every project in the account.

| Limit (checked 28 December 2026) | Free allowance |
|---|---|
| API requests | 100,000 a day |
| Requests for web pages and assets | Unlimited |
| Database rows read | 5 million a day |
| Database rows written | 100,000 a day |
| Running time | 13,000 GB-s a day, about 28 hours of one object |
| Storage in this database | 1 GB for records and files together |

If you outgrow this, Workers Paid starts at $5 a month plus usage and raises the storage for one database to 10 GB. Nothing here switches it on. If the account is already on Workers Paid, extra usage is billed, so set a spending limit in the dashboard.

**Limits to know about**

- One uploaded file can be at most 20 MB, because it is checked in memory. On your own server the limit is up to 50 MB.
- Files share the 1 GB. Large tours and models will fill it first.
- "24/7" depends on Cloudflare. The free plan has no uptime guarantee.

## AI voice calls

Practice calls on the screen work now, free, in English, Hindi and Tamil. Real phone calls are **off**, and need all of the following. Do not pay for any of it before the speech bridge exists.

| Needed | Why | Cost |
|---|---|---|
| Exotel account | Places the call | From ₹9,999 + 18% GST for 5 months, of which ₹5,000 is call credit |
| Call minutes | Billed to that credit | Exotel does not publish a rate. An older third-party figure is ₹0.80 to ₹1.15 a minute, rounded up to whole minutes |
| 140 or 1600-series number and DLT registration | Required for business calls | Ask Exotel and the operator for a quote |
| Sarvam speech to text | Understands the client | ₹0.49 a minute |
| Sarvam text to speech | Speaks to the client | ₹2 to ₹3 per 1,000 characters, roughly ₹1 to ₹1.50 a minute |
| Voice server | Connects the phone line, speech models and this CRM | [First version](../voice-server/README.md) built, no phone line yet |
| Claude key (optional) | Free conversation instead of the fixed script | Claude Opus 5.6: $4 per million tokens in, $20 out. Roughly ₹3 to ₹4 a minute |

A rough total is ₹2.50 to ₹3.50 for each minute with the fixed script, or ₹6 to ₹7 with Claude, plus the plan and number. The per-minute totals are estimates from list prices, not quotes. Sources: [Exotel](https://exotel.com/pricing/business-phone-system/), [Sarvam](https://www.sarvam.ai/api-pricing), [older Exotel call rates](https://www.cloudtalk.io/blog/exotel-pricing/).

Read [COMPLIANCE.md](COMPLIANCE.md) before switching live calls on.

## First sign-in

1. Open `backups/cloudflare-sign-ins.txt` on the computer that did the deployment. Every account has its own new password. The published demo password does not work on the live CRM.
2. Sign in as the administrator, and save the password in a password manager.
3. Under **Team**, add yourself as an administrator with your own email. Then switch off the demo accounts.
4. Delete the text file.

The live CRM starts with the demo records. To start with no records, follow "Restore" below and load nothing. An empty database has no accounts, so tell your developer first.

## Update the CRM

```powershell
npm run cf:backup
```

```powershell
npm run cf:deploy
```

The second command runs the checks and tests, builds the web app and deploys. It stops if anything fails. Records stay in place.

- **New database change:** add the `.sql` file to `server/migrations`, then add its line at the top of `server/src/worker.ts`. A test fails if you forget. It is applied once, on the first request after the deployment.
- **Try it first:** `npm run cf:dev` runs the CRM on your computer in Cloudflare's runtime, with a separate empty database.
- **New computer:** run `npm install`, then `npx wrangler login`. Copy `.env.cloudflare` across privately; it is not in the repository.

## Undo a bad update

```powershell
npx wrangler rollback
```

This brings back the previous code. It does not change records or undo a database change.

## Back up

```powershell
npm run cf:backup
```

This saves all records and files to `backups/`. The file holds personal data, so keep it encrypted and off shared drives. Run it weekly and before each update; nothing does this for you yet.

## Restore

A backup loads only into an empty database, so a restore never overwrites anything.

1. In `wrangler.jsonc`, change `"DATABASE": "main"` to a new name, for example `"main-2"`.
2. Run `npm run cf:deploy`. The CRM is now empty.
3. Run `npm run cf:load -- backups/<file>.json`. It checks the counts.
4. Sign in and look at recent leads.

The old database is untouched. To go back to it, restore the old name and deploy.

## Secrets

Set a secret with `npx wrangler secret put NAME`. It asks for the value and never shows it again.

| Name | Needed for |
|---|---|
| `MAINTENANCE_KEY` | Backup and restore. Already set; the copy is in `.env.cloudflare`. Anyone with it can read every record |
| `ANTHROPIC_API_KEY` | Claude in AI calls. Usage is paid |
| `EXOTEL_*`, `VOICE_BRIDGE_SECRET`, `PUBLIC_URL` | Live phone calls |
| `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET` | WhatsApp leads |

## When something is wrong

- **Is it up?** Open `/api/health` on the live address. It should show `{"ok":true}`.
- **Errors:** `npx wrangler tail manai-crm`, or Workers & Pages > manai-crm > Logs in the dashboard. Addresses are not logged, because they can contain phone numbers.
- **Errors everywhere, all day:** a free limit may be used up. Check the account's usage in the dashboard. It resets at 5:30 am in India.
- **`MAINTENANCE_KEY` may have leaked:** set a new one with `npx wrangler secret put MAINTENANCE_KEY`, and put the same value in `.env.cloudflare`.

Never delete the `manai-crm` Worker or the `migrations` entry in `wrangler.jsonc`. That deletes the records.
