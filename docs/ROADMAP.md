# Roadmap, effort and what we need from you

## What we need from you

The first group blocks real use.

**Needed first**
1. **Company:** legal name, brand name, logo, branch addresses, GSTIN, RERA agent numbers.
2. **Projects:** name, address, survey numbers, RERA certificate, DTCP/CMDA/BBMP or other approval, phases and possession dates.
3. **Approved layouts:** DWG or DXF, or the approved PDF, with plot numbers, dimensions, roads and open spaces.
4. **Price list:** unit number, area, rate, extra charges for corner, facing or floor, GST and other charges.
5. **Business rules:**
   - How long is a hold, and who can extend it?
   - Who can approve a discount, and up to how much?
   - What are the payment stages?
   - What is refunded on cancellation?
   - How are leads shared between agents?
6. **People:** names, work emails, roles, branches, languages.
7. **Existing data:** customers, leads and bookings in Excel, with proof of consent where you have it.

**Needed for AI calls**
1. Exotel account, a 140 number, a 1600/1601 number and your DLT entity ID.
2. Your automated-calling declaration to the operator.
3. Approved scripts and frequent questions, with answers, in each language.
4. A native speaker for each language to check wording.
5. Anthropic API and speech provider accounts. Enter the keys on the server yourself; do not send them by chat or email.
6. A lawyer's review of [Compliance](COMPLIANCE.md).

**Needed for the full experience**
1. Photos, drone shots, 360° images and GLB models (sizes in [Architecture](ARCHITECTURE.md#3d-visualisation-plan)).
2. WhatsApp Business account, website access, ad and property portal accounts.
3. Domain, hosting choice and backup location.
4. Sample receipt, allotment letter, agreement and demand letter.

## Roadmap and effort

These are rough estimates in person-weeks of a skilled team member's time, based on the scope below and not on your actual files. Expect them to change by about 50% either way once the files arrive. Approvals from operators, WhatsApp and lawyers add waiting time.

| Phase | Work | Effort |
|---|---|---|
| Done | The modules, 3D site, practice calls, tests and documents in this repository | Built |
| 1. Pilot | Load one real project, project forms, brand, hosting, data import, staff training | 4 to 6 |
| 2. Lead channels | WhatsApp two-way chat, Meta and Google lead forms, property portals, notifications | 5 to 8 |
| 3. Live AI calls | Speech bridge, transfer to a person, voice testing by language, monitoring, controlled trial | 8 to 12 |
| 4. Money and documents | Payment schedule, receipts, demand letters, gateway, e-sign, Tally export, commission | 8 to 12 |
| 5. Richer 3D | CAD import, irregular plots, maps, large sites, real models and tours | 6 to 10, plus artwork |
| 6. Scale | Full translation, client portal, mobile app features, custom permissions, load and security testing | 8 to 12 |

Total remaining: about 39 to 60 person-weeks. With three or four people working in parallel, that is roughly four to six months. Phase 1 alone is enough to start using the CRM with your team.

Running costs to quote for: hosting and backups, Exotel numbers and minutes, speech minutes, Claude usage, WhatsApp conversations, maps.

## Expertise

| Role | Needed for | When |
|---|---|---|
| Real estate product lead | Your sales process, priorities, sign-off | Throughout, part time |
| UI/UX and brand designer | Final brand, usability tests with agents | Phase 1, then part time |
| Full-stack developer (TypeScript, React, Node) | All phases | Full time |
| Database and cloud engineer | Hosting, backups, imports, security | Phases 1 and 6 |
| Voice AI engineer | Speech bridge, delay, Indian-language quality | Phase 3 |
| 3D artist and three.js developer | Models, tours, CAD conversion | Phase 5 |
| Maps specialist | Survey data, satellite maps | Phase 5, short |
| Tester | Phones, languages, booking rules | Each release |
| Telecom, RERA and privacy lawyer; accountant | Compliance review, agreements, GST and TDS | Before live calls and bookings |
