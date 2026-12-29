# Compliance

Research notes as of December 2026, not legal advice. **Have a telecom and RERA lawyer confirm this page before you turn on live calls or take bookings.**

## Calling

Main source: TRAI's Telecom Commercial Communications Customer Preference (Third Amendment) Regulations, dated 18 September 2026 ([press release](https://www.trai.gov.in/sites/default/files/2026-09/PR_No119of2026.pdf), [regulation](https://www.trai.gov.in/sites/default/files/2026-09/Regulation_18092026.pdf)). I read the first 14 of its 59 pages. Most of it takes effect 30 days after gazette publication, the automated-call rule after 60 days and the annexure after 90 days. I did not confirm the gazette date, so treat it as in force.

| Rule | In the CRM | Your part |
|---|---|---|
| Automated and artificial-voice calls must be declared to your operator, with the numbers used | Live calls refused until this is ticked and the DLT entity ID is saved | Make the declaration |
| An enquiry supports contact for 7 days, and must be written or digital | Enquiry consent expires after 7 days | Keep the enquiry form or message |
| Consent must be verifiable and on the operators' digital platform | Live promotional calls need a DLT reference on the consent. Evidence, time and notice version are stored | Register consents |
| Promotional calls use 140 numbers; service calls use 1600/1601 | Number is checked against the purpose of the call | Obtain the numbers. **Real estate is not on TRAI's 1601 list** (27 November 2026). Plivo allows ordinary landline numbers for service calls instead, which the CRM still refuses. See the phone line plan |
| Explicit consent for transactional calls lasts 7 days and is renewable | **Not enforced.** Explicit consent has no automatic expiry here | Ask counsel how this applies to visit confirmations |
| Real estate is a Do Not Disturb category | **DND register is not checked by the CRM** | Use your operator's DLT scrubbing |
| After an opt-out, consent may not be requested for 90 days | Enforced. The client can still opt in on their own | None |

The 90-day rule comes from the February 2025 amendment ([regulation](https://trai.gov.in/sites/default/files/2025-02/Regulation_12022025.pdf)), which I know from secondary reports, as I do the reported penalties of ₹2, 5 and 10 lakh.

**Calling hours.** The CRM never calls outside 9:00 to 21:00 IST and defaults to 10:00 to 19:00. The outer limit comes from an [Exotel FAQ](https://developer.exotel.com/docs/faqs/calling-hours), not from TRAI's text.

The two TRAI pages on sender advice and consent management returned no readable text, so nothing here relies on them.

**Phone checklist, consent drafts in three languages and questions for your lawyer:** [AI_CALLS_PHONE_AND_CONSENT.md](AI_CALLS_PHONE_AND_CONSENT.md).

**Unticked box to put on your enquiry form** (have counsel approve it):

> I agree to receive automated AI voice calls from [company] about my property enquiry on this number. I can stop them at any time by saying "stop" on a call or replying STOP on WhatsApp.

## RERA

| Rule | In the CRM |
|---|---|
| s.3: projects need registration before they are advertised or sold, with size exceptions that vary by state | No holds or bookings on an unregistered or expired project. Exempt projects need a written reason |
| s.9: agents need registration | Agent RERA number stored, not enforced |
| s.11(2): advertisements carry the RERA number and website | Shown on the project screen. Your own advertisements are not checked |
| s.13: no more than 10% before a registered agreement for sale | Payment refused with the amount still allowed |
| s.4(2)(l)(D): 70% of receipts in a separate account | **Not covered.** Belongs in your accounts |

Sources: [the Act](https://www.up-rera.in/pdf/reraact.pdf), [s.11](https://indiankanoon.org/doc/85425648/), [Haryana RERA's copy](https://haryanarera.gov.in/admincontrol/acts). State rules differ, so confirm each state you sell in.

## Personal data

The Digital Personal Data Protection Rules were notified in November 2025. Most duties on businesses apply from about May 2027 ([PIB](https://pib.gov.in/PressReleasePage.aspx?PRID=2190655)).

- An administrator can erase a client's personal details. This is refused while a booking is live, and booking and payment records stay.
- Erasure does not reach backups, server logs, or data already sent to Exotel, Meta or Anthropic. Plan for those separately.
- You still need a privacy notice, a retention period, a grievance contact, a breach plan, and contracts with each provider.

## Tax reminders

- **TDS:** the buyer deducts 1% when the consideration or stamp value is ₹50 lakh or more, now under s.393(1) of the Income-tax Act, 2025, using Form 141 ([Income Tax Department](https://www.incometaxindia.gov.in/w/tds-purchase-of-immovable-property), [Taxmann](https://www.taxmann.com/post/blog/tds-on-purchase-of-property-form-141)). The CRM shows a reminder based on price. It does not know the stamp value.
- **GST:** commonly 1% for affordable and 5% for other homes under construction, and none after the completion certificate ([Razorpay, secondary](https://razorpay.com/learn/gst-on-flat-purchase/)). The rate is set per project. The demo rates are examples; confirm with your accountant.
- **Cash:** not offered as a payment mode.
