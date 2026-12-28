# Product: modules, screens and design

## Modules

| Module | What it does today | Not included yet |
|---|---|---|
| Dashboard | Total leads, active clients, enquiries, site visits, bookings, sales, pending follow-ups, live 3D site, pipeline, next tasks | Custom widgets |
| Leads | Manual entry, website and ad intake by key, WhatsApp webhook, phone-number matching, automatic assignment by branch, language and workload | Ready-made connectors for Meta, Google, 99acres, MagicBricks, Housing |
| Clients | Contact details, language, budget, location, requirements, full history, consent and opt-out, erasure | Client portal |
| Projects | Plots, apartments, villas, commercial; phases, prices, availability, photos, 360° images, 3D models, brochures, RERA and layout approval | Forms for creating a project (API only, see the admin guide) |
| Pipeline | Board with drag and drop or a menu; stages can be renamed, reordered, added and retired | Separate pipelines per project |
| Follow-ups | Calls, reminders, meetings, site visits, client confirmation, outcomes, overdue list | Calendar sync, push notifications |
| Team | Branches, roles, languages, RERA agent number, activity | Targets, commission |
| Bookings | Timed holds, payments with reference numbers, 10% advance limit, agreement, registration, documents, cancellation and refund record | Payment gateway, receipts, demand letters, Tally export |
| Reports | Bookings by month and project, conversion, agent performance, lead sources, CSV export | Scheduled email reports |
| AI calls | Consent check, scheduling, on-screen practice calls, summary, interest, next step, handover, opt-out | Real phone audio (see [Architecture](ARCHITECTURE.md#ai-voice-workflow)) |
| Settings | Company, stages, hold time, calling rules, lead source keys, audit trail | Per-role custom permissions |

### Roles

| | Agent | Manager | Administrator |
|---|---|---|---|
| Leads and clients | Own | Branch | All |
| Hold a unit, record a payment | Own leads | Branch | All |
| Agreement, registration, cancelling a booking | No | Branch | All |
| Reassign leads, edit projects, export | No | Branch | All |
| Team, settings, erasing personal details, audit | View team | View team | Yes |

Agents do not see the Team screen; managers can view it.

### Pipeline stages

New Lead → Contacted → Interested → Follow-Up Scheduled → Site Visit → Negotiation → Booking → Closed, plus Not Interested, No Response and On Hold. Names and order are free to change. Each stage also has a *kind* (open, booking, won, lost, paused), which is what the reports and booking rules rely on.

## Screens and navigation

```mermaid
flowchart LR
  Login --> Dashboard
  Dashboard --> Leads --> Lead[Lead detail]
  Dashboard --> Pipeline --> Lead
  Dashboard --> Clients --> Lead
  Dashboard --> Projects --> Project[Project: 3D, plan, list]
  Dashboard --> FollowUps[Follow-ups] --> Lead
  Project -->|hold a unit| Booking[Booking detail]
  Lead -->|choose a unit| Project
  Lead -->|schedule| Calls[AI calls] --> Call[Call screen]
  Dashboard --> Bookings --> Booking
  Dashboard --> Reports
  Dashboard --> Team
  Dashboard --> Settings
```

On a computer the menu is on the left. On a phone, Dashboard, Leads, Projects and Follow-ups sit along the bottom and the rest are under More.

## Design

- **Colour:** peacock blue with rani pink for the main action, after Kanchipuram silk. The toothed edge beside the menu is the *korvai* temple border.
- **Type:** Anek, an Indian family drawn for Latin, Tamil and Devanagari together, so mixed-language screens stay even.
- **Status:** available, reserved and sold are shown by shape and label as well as colour, so they work for colour-blind users and in print.
- **Local formats:** ₹ with lakh and crore, sq ft with cents, grounds, square yards, guntha or acres per project, six-digit PIN codes, +91 numbers.
- **Languages:** menus, headings and statuses are in English, Tamil and Hindi. Form labels and messages are still in English, and the translations need checking by a native speaker.
- **Motion:** plots rise in sequence when a site opens, and the camera moves to the chosen plot. The code turns this off when the device asks for reduced motion.
