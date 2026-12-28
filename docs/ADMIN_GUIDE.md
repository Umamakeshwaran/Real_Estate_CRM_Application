# Administrator guide

## First set-up

1. **Settings, Company:** name and tagline.
2. **Settings, Branches**, then **Team:** add your branches, then your people. Give each person a role, branch and the languages they speak; new leads go to an agent who speaks the client's language and has the fewest open leads.
3. **Settings, Client stages:** rename, reorder or add. A stage holding leads cannot be retired until they are moved.
4. **Settings, Bookings:** how many hours a hold lasts. Expired holds release the unit by themselves, unless a payment has been recorded.
5. **Projects:** load them as described below.

## Regular work

| Task | Where |
|---|---|
| A person leaves | Team, turn the account off, then reassign their leads from each lead |
| Forgotten password | Team, open the person, New password. They are signed out everywhere |
| Check who changed something | Settings, Audit log |
| Client asks to stop calls | Lead, Opt out. Pending AI calls are cancelled |
| Client asks to be erased | Lead, Erase personal details. Cannot be undone. Refused while a booking is live |
| Correct a wrong price | Project, choose the unit, Edit price or block. Booked units are locked |
| Cancel a booking | Booking, Cancel. The refund is recorded, not paid |

## Loading a project and its approved layout

There is no form for this yet, so it is done with PowerShell. Positions are in **metres**: `x` runs west to east with 0 in the middle of the site, `z` runs north to south, and both point to the centre of the plot. `w` is the east-west width, `d` the north-south depth.

Prepare `units.csv`:

```csv
code,area_sqft,rate_per_sqft,facing,x,z,w,d
A-01,1200,3200,East,4.6,6.1,9.1,12.2
```

Sign in and create the project. The password is asked for and not stored:

```powershell
$api = 'https://crm.yourcompany.in/api'
$head = @{ 'x-requested-with' = 'manai' }
$who = Get-Credential
$login = @{ email = $who.UserName; password = $who.GetNetworkCredential().Password } | ConvertTo-Json
Invoke-RestMethod "$api/auth/login" -Method Post -Headers $head -ContentType 'application/json' -Body $login -SessionVariable crm

$project = @{
  branch_id = 1; name = 'Your Project'; kind = 'plots'
  address = 'Street'; locality = 'Area'; city = 'Chennai'; state = 'Tamil Nadu'; pincode = '600045'
  rera_status = 'applied'; local_unit = 'cent'
  layout = @{ roads = @(@{ x = 0; z = 16.8; w = 60; d = 9.1 }); parks = @() }
} | ConvertTo-Json -Depth 6
$p = Invoke-RestMethod "$api/projects" -Method Post -Headers $head -ContentType 'application/json' -Body $project -WebSession $crm
```

Then load the units:

```powershell
$units = @(Import-Csv units.csv | ForEach-Object {
  @{ code = $_.code; area_sqft = [double]$_.area_sqft; rate_per_sqft = [double]$_.rate_per_sqft; facing = $_.facing
     geom = @{ x = [double]$_.x; z = [double]$_.z; w = [double]$_.w; d = [double]$_.d } }
})
$body = @{ units = $units } | ConvertTo-Json -Depth 5
Invoke-RestMethod "$api/projects/$($p.id)/units" -Method Post -Headers $head -ContentType 'application/json' -Body $body -WebSession $crm
```

- `kind` is `plots`, `apartments`, `villas` or `commercial`. For buildings, add `floor` as a whole number to each unit and `floor_height` in metres to `layout`.
- Loading the same unit number again updates it. Units with a booking are left alone.
- Up to 3,000 units per request.
- Booking stays closed until the RERA number and validity date are entered with Edit project.

Check every plot number, area and position against the approved drawing before showing it to a client.

## Connecting your website or ads

In Settings, Lead sources, create a key. It is shown once. Send leads **from your web server**, never from the page itself, because anyone could read the key there:

```http
POST /api/intake/lead
x-intake-key: <the key>
Content-Type: application/json

{
  "name": "Priya",
  "phone": "98400 12345",
  "language": "ta",
  "project_id": 1,
  "budget_max": 6000000,
  "campaign": "Diwali",
  "ai_call_consent": true,
  "form_url": "https://yourcompany.in/enquiry"
}
```

Only `name` and `phone` are required. Send `ai_call_consent: true` only if the person ticked a box that names automated calls. The answer has a `lead_id`; `duplicate: true` means the enquiry joined an existing lead. The limit is 60 requests a minute.

**WhatsApp:** in Meta's developer settings, point the webhook to `/api/intake/whatsapp`, set `WHATSAPP_VERIFY_TOKEN` and `WHATSAPP_APP_SECRET` on the server, and subscribe to messages. New messages become leads, and STOP opts the person out. The CRM does not send replies yet.

## AI calls

1. Record consent on the lead, with how it was given. The call form shows each check and why a call is refused.
2. In practice mode, open the call and type the client's side. The summary, interest and next step are saved on the lead.
3. When a client asks for a person, a follow-up appears for the agent.
4. To go live, complete Settings, Calling compliance. Live mode stays locked until the declaration, DLT entity ID, at least one permitted number and the server settings are in place. It also needs the speech bridge described in [Architecture](ARCHITECTURE.md#ai-voice-workflow).

To stop all live calls, switch Settings, Calling compliance back to practice.
