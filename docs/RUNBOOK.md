# Runbook

> This runbook covers the CRM on your own server with PostgreSQL. For the CRM on Cloudflare, use [CLOUDFLARE.md](CLOUDFLARE.md) to start, back up, restore and update.

How to keep the CRM running and what to do when something breaks. For first-time set-up see [Deployment](DEPLOYMENT.md); for tasks inside the app see the [administrator guide](ADMIN_GUIDE.md).

Commands assume the set-up in the deployment guide: a Linux server, code in `/opt/manai`, uploads in `/var/lib/manai`, a service called `manai`. In the examples, `$DATABASE_URL` is the value from `.env`; load it into your shell with:

```sh
export DATABASE_URL="$(sudo grep '^DATABASE_URL=' /opt/manai/.env | cut -d= -f2-)"
```

> **Not yet proven on a real server.** The SQL here was run against the CRM's own database structure. The Linux service, backup and restore commands were not. Rehearse them on a staging copy and correct this page before you rely on it.

## Contacts: fill this in

| Role | Name | Phone |
|---|---|---|
| CRM owner, decides on downtime | | |
| Technical contact | | |
| Backup technical contact | | |
| Hosting provider support | | |
| Exotel, Meta and Anthropic account owners | | |
| Data protection and legal contact | | |

## At a glance

| Item | Value |
|---|---|
| Health check | `GET /api/health` returns `{"ok":true}` when the server **and** database work |
| Port | 4000, behind the HTTPS proxy |
| Data to protect | PostgreSQL, the storage folder, `.env` |
| Copies to run | One only |
| Background job | Every 30 seconds: releases expired holds, starts due calls, clears old sign-ins |
| Sign-in lasts | 12 hours |

### How urgent is it?

| Level | Examples | Act |
|---|---|---|
| 1 | CRM down, data lost, personal data exposed, clients called after opting out | Immediately; tell the owner |
| 2 | Cannot book or record payments, new leads not arriving, calls failing | Same working day |
| 3 | One user's problem, slow page, wording | Plan it |

The levels are a suggestion. Agree response times with your team.

## Start, stop, check

```sh
sudo systemctl start manai
sudo systemctl stop manai
sudo systemctl restart manai
systemctl status manai
curl -fsS http://127.0.0.1:4000/api/health
journalctl -u manai --since "1 hour ago"
```

Restarting does not sign people out. A practice call that is open can be carried on afterwards.

On a developer's computer, run `npm run dev` and stop it with Ctrl+C.

## Routine checks

**Every day**
- The health check answers. An outside monitor every minute is better than a person.
- Last night's backup exists and is not unusually small.
- AI calls screen: look for Failed or Blocked calls.
- A new website lead arrived, if you expect them daily.

**Every week**
- Disk space: `df -h /var/lib/manai`
- Errors: `journalctl -u manai --since "7 days ago" | grep '"level":50'`
- Run the [data checks](#data-checks).
- Settings, Audit log: look for changes nobody recognises.

**Every month**
- Apply operating system, PostgreSQL and Node.js security updates.
- Run `npm audit` on a staging copy.
- Team: switch off people who have left.
- Look at spending on Exotel, Anthropic and hosting.

**Every quarter**
- Restore a backup to a test server and open it.
- Renew expiring consent, RERA and DLT records. The CRM closes booking when a project's RERA date passes.

## Data checks

Run with `psql "$DATABASE_URL"`. The first three should return no rows.

Units marked reserved with no live booking:

```sql
SELECT u.id, p.name AS project, u.code FROM units u JOIN projects p ON p.id = u.project_id
WHERE u.status = 'reserved' AND NOT EXISTS (
  SELECT 1 FROM bookings b WHERE b.unit_id = u.id AND b.status IN ('hold','booked','agreement','registered'));
```

Holds that expired over 5 minutes ago and were not released. This means the background job has stopped, so restart the service:

```sql
SELECT id, unit_id, hold_expires_at FROM bookings
WHERE status = 'hold' AND hold_expires_at < now() - interval '5 minutes'
  AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.booking_id = bookings.id);
```

Live calls that never finished:

```sql
SELECT id, lead_id, status, scheduled_at FROM voice_calls
WHERE mode = 'live' AND status IN ('dialling','in_progress') AND scheduled_at < now() - interval '30 minutes';
```

Which database updates have been applied:

```sql
SELECT name, applied_at FROM schema_migrations ORDER BY name;
```

## Backup

Nightly, as a user who can read both places:

```sh
set -e
umask 077
day=$(date +%F)
pg_dump --format=custom --file="/var/backups/manai/db-$day.dump" "$DATABASE_URL"
tar -czf "/var/backups/manai/files-$day.tar.gz" -C /var/lib/manai .
```

Then copy both files, encrypted, to a different provider or location. Keep `.env` in a password manager, not beside the backups. These files hold client data, so set a deletion schedule.

With nightly backups you can lose up to a day of work. If that is too much, ask your host for point-in-time recovery.

**On a developer's computer**, stop the app and copy the `data` and `storage` folders together.

## Restore

Restore into a **new** database, so the damaged one stays available.

```sh
sudo systemctl stop manai
createdb manai_restored
pg_restore --no-owner --exit-on-error --dbname=manai_restored /var/backups/manai/db-YYYY-MM-DD.dump
sudo mv /var/lib/manai /var/lib/manai-before-restore
sudo mkdir /var/lib/manai
sudo tar -xzf /var/backups/manai/files-YYYY-MM-DD.tar.gz -C /var/lib/manai
sudo chown -R manai: /var/lib/manai
```

1. Point `DATABASE_URL` in `.env` at `manai_restored`, checking that the CRM's database user owns or can write to its tables.
2. **Before starting, stop calls going out again.** An old backup can bring back calls, consent and opt-outs from before the restore:

   ```sql
   UPDATE settings SET value = jsonb_set(value, '{mode}', '"simulated"') WHERE key = 'calling';
   ```

3. Start the service, check health and sign in.
4. Re-enter payments, bookings, **opt-outs and erasures** made since the backup. Only then turn live calls back on.
5. Delete the old database and folder once the owner agrees.

## Release and roll back

1. Try the release on staging: `npm ci`, `npm test`, `npm run typecheck`, `npm run build`.
2. Tell users, then take a backup.
3. Note the current version, then update:

   ```sh
   cd /opt/manai
   git rev-parse HEAD
   git pull --ff-only
   npm ci
   npm run build
   sudo systemctl restart manai
   curl -fsS http://127.0.0.1:4000/api/health
   ```

4. Sign in, open a project in 3D, open a lead, open a booking.

**To go back:** `git switch --detach <the version you noted>`, then `npm ci`, `npm run build` and restart. If the release added a file in `server/migrations`, the old version may not work with the new database, so restore the backup as well.

## Incidents

### The CRM does not open

1. `curl -i http://127.0.0.1:4000/api/health` on the server.
2. Use the answer:

| Result | Likely cause | Do |
|---|---|---|
| `{"ok":true}` | Proxy, DNS or certificate | Check the proxy service and domain |
| Status 500 | Database | Check PostgreSQL is running and its disk is not full |
| Connection refused | Server not running | `systemctl status manai`, then the log |

| Message in the log | Meaning |
|---|---|
| `DATABASE_URL is required in production` | `.env` is missing or unreadable |
| `EADDRINUSE` | Another copy already uses port 4000 |
| `ECONNREFUSED` | PostgreSQL cannot be reached |
| `password authentication failed` | Wrong database password in `DATABASE_URL` |

### People cannot sign in

- **One person:** Team, open them. Check they can sign in, then set a new password.
- **"Too many" or status 429:** the limit is 10 tries in 5 minutes per network address. Wait 5 minutes. If a whole office is blocked behind the proxy, check that `TRUST_PROXY=true`.
- **Everyone returns to the sign-in page:** production needs HTTPS. Check the certificate.
- **No administrator can sign in:** on the server, run `create-admin` from the [deployment guide](DEPLOYMENT.md#install). It resets that email's password **and makes it an administrator**, so use only an administrator's email.

### Leads are not arriving

| Reply to the sender | Meaning |
|---|---|
| 401 on `/api/intake/lead` | Wrong key. Make a new key in Settings, Lead sources; the old one stops working |
| 400 | The reply says which field is wrong |
| 429 | More than 60 requests a minute |
| 200 with `duplicate: true` | Working. It joined an existing lead |
| 401 on `/api/intake/whatsapp` | `WHATSAPP_APP_SECRET` does not match Meta |
| 403 on `/api/intake/whatsapp` | `WHATSAPP_VERIFY_TOKEN` does not match Meta |

Ask the sender for missed leads and add them by hand, noting when each person really enquired.

### AI calls go wrong

**To stop all new live calls now:** Settings, Calling compliance, choose practice mode. Calls already connected continue, so end those in Exotel.

| Seen | Do |
|---|---|
| Blocked | Open the call and read the reason. Do not work around it |
| Failed, "did not accept the call" | Check Exotel's status, balance and keys. Schedule the call again after fixing |
| Replies are basic or in English | Claude is not answering. Check the log, key and credit. Scripted replies take over by themselves |
| Stuck in dialling or in progress | Confirm in Exotel that the call has ended, then run the query below |

```sql
UPDATE voice_calls SET status = 'failed', ended_at = now(), block_reason = 'Closed by support after the call was lost'
WHERE id = 0 AND mode = 'live' AND status IN ('dialling','in_progress');
```

Replace `0` with the call number. Then read the conversation on the call's page: if the client asked for no more calls, record the opt-out on the lead yourself.

### Someone was called after opting out

This is level 1.

1. Switch to practice mode.
2. Keep the evidence: the client's consents, the call record, Exotel's record and the audit log. Do not edit or erase them.
3. Record the opt-out if it is missing.
4. Tell the legal contact, who decides on the reply to the client and operator.
5. Find the cause and test the fix before turning live calls back on.

### A unit shows the wrong status

Bookings control reserved and sold, so correct the booking first: open it and cancel or complete it. Only if the first data check lists the unit, meaning no live booking exists:

```sql
UPDATE units SET status = 'available' WHERE id = 0 AND status = 'reserved' AND NOT EXISTS (
  SELECT 1 FROM bookings b WHERE b.unit_id = units.id AND b.status IN ('hold','booked','agreement','registered'));
```

Replace `0` with the unit number from the check.

A hold with a payment never expires by itself. Finish or cancel it from the booking.

### The disk is full

1. `df -h`, then `sudo du -xh --max-depth=2 /var | sort -h | tail -20`
2. Remove old backups **only after** confirming a copy exists elsewhere, and trim logs with `sudo journalctl --vacuum-time=14d`.
3. Never delete files from the storage folder by hand. Client documents live there under random names.

### An account or key may be stolen

| What | Do |
|---|---|
| A user's password or phone | Team, set a new password. This signs them out everywhere. Or switch the account off |
| Several accounts | Sign everyone out with the query below, then reset passwords |
| A lead source key | Settings, Lead sources, new key |
| Exotel, Claude, WhatsApp, bridge or database secret | Replace it at the provider, update `.env`, restart |

```sql
DELETE FROM sessions;
```

Then read the audit log. It covers changes to users, settings, projects, units, bookings and opt-outs. It does **not** record who viewed or exported data, so keep the proxy's logs too.

### Personal data may have leaked

1. Contain it: reset access, or stop the service if data is still leaving.
2. Preserve logs and a copy of the database before cleaning up.
3. Write down what, whose, when and how it was found.
4. Call the legal contact straight away. Reporting duties and deadlines are theirs to confirm; do not wait until the investigation is finished.

## After a level 1 or 2 incident

Record it within two working days:

```text
Date and duration:
What users saw:
Cause:
How it was found:
What fixed it:
Data lost or people affected:
What we will change, who, by when:
```

## Rules

- Back up before running any `UPDATE` or `DELETE`. Run it inside `BEGIN;`, check the number of rows, then `COMMIT;` or `ROLLBACK;`.
- Never run `npm run seed` on a real server.
- Never send passwords or keys by chat or email.
- Do not run two copies of the server.
