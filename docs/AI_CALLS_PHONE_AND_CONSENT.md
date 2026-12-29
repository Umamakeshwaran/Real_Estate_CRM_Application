# AI calls: phone line checklist and consent drafts

Prepared 28 December 2026. **This is not legal advice, and the wording below is a draft. A qualified Indian lawyer must approve it before any real client is called.**

"Checked" means read in TRAI's own regulation. "Reported" means a secondary source, to be confirmed.

## Part 1. Phone line

### What only a licensed operator can provide

| Service | Why Uyron cannot do it alone |
|---|---|
| The line that carries calls to Indian mobiles | Needs a telecom licence |
| The number the client sees | Numbers are allotted through operators |
| DLT registration, consent register and Do Not Disturb check | Run by the operators |
| Recording your declaration that calls are automated | Made to the operator that starts the call |

Everything else stays with Uyron: speech models, conversation, CRM, transcripts and any recordings.

### Which number may we use?

| Call | Number | Certainty |
|---|---|---|
| Sales and requirement calls | **140 series** | Checked. TRAI requires it for promotional calls |
| Confirming a visit the client asked for | **Unclear for real estate** | TRAI's notes describe 1601 as the series for service calls outside banking and government. [One tracker](https://www.sonexlabs.com/blog/number-series-140-1600-1601) reports that real estate has no series assigned yet |

**Plan on one 140 number for every call**, with explicit consent, until an operator tells you otherwise in writing. The CRM currently demands a 1600 or 1601 number for visit confirmations and feedback, so those two call types stay blocked in live mode until this is settled.

### Is DLT registration required for us?

**Yes, plan on it.** Uyron would be a business making automated commercial calls. TRAI's September 2026 regulation (checked) says a business must tell its operator in advance about automated calls and the numbers used, and the operator records this on the DLT platform. An undeclared automated call is treated as spam. Explicit consent must also end up in the consent register.

### Operators to ask

| Option | Reported price | Suits us? |
|---|---|---|
| [Plivo](https://www.plivo.com/sip-trunking/pricing/in/) SIP line | ₹0.38 a minute, ₹200 a month per number | Best to ask first. No large minimum. **Confirm it can give a 140 number** |
| Vobiz | Ask for a quote | Advertises 140-series numbers |
| Exotel | Plan from ₹9,999 for 5 months | The CRM already has Exotel dialling code |
| [Jio SIP](https://wivox.app/blog/sip-trunk-providers-in-india) | ₹499 per channel a month, minimum 30 channels | Too large to start with |
| Tata Tele | ₹250 to ₹850 per channel a month, 20 or more channels | Too large to start with |

DLT fees: one source reports [₹5,900 with GST on Jio](https://www.smscountry.com/blog/jio-dlt-registration-guide/), another ₹5,000 to ₹10,000. Ask whether it is charged once or every year; the sources do not agree.

### Documents to prepare

Give these **directly to the operator**, never through chat or GitHub. Names must match exactly on every document. Lists differ between operators, so confirm yours.

- [ ] Business PAN card
- [ ] GST certificate, or TAN
- [ ] Certificate of incorporation, partnership deed or shop licence
- [ ] Proof of the business address
- [ ] Photo ID of the authorised signatory
- [ ] Letter authorising that person, on letterhead, signed and stamped
- [ ] Description of the calls: purpose, sample script, and expected calls a day
- [ ] The consent form and the opt-out process (part 2 below)
- [ ] RERA registration of each project and of the agent, for your own records

### Questions to send the operator

> 1. We are a real estate business. We want to make automated calls, using an AI voice, to people who gave explicit consent. Do you allow this on your SIP line?
> 2. Can you give us a 140-series number? What does it cost, and how long does approval take?
> 3. Which number series may we use to confirm a site visit the client asked for? Please confirm in writing.
> 4. How do we declare automated calls to you, and will you confirm it in writing?
> 5. How do we register each client's consent, and do you check Do Not Disturb before connecting?
> 6. What are your per-minute rate, billing block, number rent, DLT fee, deposit and minimum commitment?
> 7. Can we connect our own Asterisk server over SIP from a fixed address, encrypted? Can a call be transferred to an agent's mobile, and is that billed as a second call?
> 8. How many calls at once and calls per second do you allow?

## Part 2. Consent drafts

### Consent for AI calls, on your enquiry form

The box must start **unticked**, and must not be required to send the enquiry.

> ☐ I agree that [legal company name] may call me on this number using an automated AI voice about property that matches my enquiry. I can stop these calls at any time by saying "stop" on a call, replying STOP on WhatsApp, or writing to [email].

> ☐ [நிறுவனத்தின் பெயர்] என் விசாரணைக்குப் பொருத்தமான சொத்துகள் பற்றி, தானியங்கி AI குரல் மூலம் இந்த எண்ணில் என்னை அழைக்க நான் சம்மதிக்கிறேன். அழைப்பில் "stop" என்று சொல்லியோ, WhatsApp-ல் STOP என்று அனுப்பியோ, [email]-க்கு எழுதியோ எப்போது வேண்டுமானாலும் இந்த அழைப்புகளை நிறுத்தலாம்.

> ☐ मैं सहमत हूँ कि [कंपनी का नाम] मेरी पूछताछ से जुड़ी प्रॉपर्टी के बारे में इस नंबर पर मुझे स्वचालित AI आवाज़ से कॉल कर सकती है। मैं कॉल पर "stop" कहकर, WhatsApp पर STOP भेजकर, या [email] पर लिखकर इन कॉल को कभी भी बंद करा सकता/सकती हूँ।

### Consent for recording, a separate box

> ☐ I also agree that these calls may be recorded to check quality and keep an accurate record. Recordings are kept for [90] days and then deleted. I can still receive calls if I say no.

> ☐ தரத்தைச் சரிபார்க்கவும் சரியான பதிவை வைத்திருக்கவும் இந்த அழைப்புகள் பதிவு செய்யப்படலாம் என்பதற்கும் சம்மதிக்கிறேன். பதிவுகள் [90] நாட்கள் வைக்கப்பட்டு பின்னர் அழிக்கப்படும். இதற்கு மறுத்தாலும் எனக்கு அழைப்புகள் வரலாம்.

> ☐ मैं इस बात से भी सहमत हूँ कि गुणवत्ता जाँचने और सही रिकॉर्ड रखने के लिए ये कॉल रिकॉर्ड की जा सकती हैं। रिकॉर्डिंग [90] दिन रखकर मिटा दी जाएगी। मना करने पर भी मुझे कॉल आ सकती हैं।

### Short privacy notice, shown beside the boxes

> **What we use:** your name, phone number, property needs, and the written transcript of the call. **Why:** to answer your enquiry and arrange visits. **Who sees it:** our sales team, and the companies that carry our calls and host our records. We do not sell it. **How long:** [12 months] after our last contact. **Your choices:** see, correct or delete your details, withdraw consent, or complain, by writing to [name, email, phone]. If we do not resolve it, you may complain to the Data Protection Board of India.

A **transcript is always saved today**, even with no recording. The notice must therefore mention it.

### What the assistant says

| Moment | English wording | State |
|---|---|---|
| Opening | "I am an automated assistant calling from [company]. You agreed to receive this call. Say 'stop' at any time and we will not call again, or 'agent' to speak to a person. Is this a good time?" | In the CRM, three languages |
| If recording is used | "May I record this call to keep an accurate record? It is fine to say no." Recording starts only after a yes | **Not built.** Recording does not exist yet |
| Opt-out | "Understood. You will not receive any more calls from us. Goodbye." | In the CRM |
| Asks for a person | "A person from our team will call you back shortly." | In the CRM, as an urgent task. Live transfer needs the phone line |
| Cannot understand, three times | "I am having trouble hearing you. A person from our team will call you." | In the voice server |

### Opt-out and handover rules

| Rule | How it works now |
|---|---|
| Stops at once | "Stop" in English, Tamil or Hindi ends the call. Fixed rules decide this, not the AI model |
| Blocks everything queued | All waiting calls to that client are cancelled and consent is withdrawn |
| No asking again for 90 days | Enforced. The client may still opt in on their own |
| Wants a person, is not understood, or the system fails | Urgent call-back task for the sales agent, due in 30 minutes |
| "Don't call me now" | Treated as a full opt-out. This is deliberately cautious |

**Your part:** someone must work those urgent tasks during calling hours.

## Part 3. Questions for your lawyer

1. **Enquiry or explicit consent?** TRAI's text allows contact for 7 days after a written or digital enquiry (checked). May an automated sales call rely on that, or is explicit consent always needed?
2. **Seven-day limit.** Explicit consent for calls about an ongoing transaction lasts 7 days, renewable by the customer (checked). Does it apply to site-visit reminders? The CRM does not enforce it.
3. **"You agreed to receive this call."** The CRM also allows service calls on the basis of an enquiry or a booking. Is this sentence accurate for those, or do we need different wording?
4. **Recording.** Secondary sources say a participant may generally record a call in India without telling the other side. We plan to ask anyway. Is a spoken yes enough, and how should it be proved?
5. **Data protection law.** The DPDP Rules were [notified in November 2025](https://pib.gov.in/PressReleasePage.aspx?PRID=2190655), with most business duties reported to start around 13 May 2027. Does our notice meet them? Must it be offered in other Indian languages? Do we need contracts with Cloudflare and the phone provider?
6. **Storage outside your premises.** Client records sit with Cloudflare. Is that acceptable for you?
7. **Retention.** How long should transcripts, recordings and proof of consent be kept? Proof of consent may need to outlast the rest.
8. **AI disclosure.** Is our opening line sufficient, and is any extra statement needed for a synthetic voice?
9. **RERA.** Does an automated call that mentions a project count as an advertisement, so the RERA number must be spoken?
10. **State rules** for each state you sell in.

## Sources

- TRAI Third Amendment Regulations, 18 September 2026: [regulation](https://www.trai.gov.in/sites/default/files/2026-09/Regulation_18092026.pdf), [press release](https://www.trai.gov.in/sites/default/files/2026-09/PR_No119of2026.pdf)
- [TRAI Fourth Amendment](https://www.trai.gov.in/sites/default/files/2026-11/Regulation_TCCCPR_04112026.pdf), November 2026
- [Exotel on DLT documents](https://developer.exotel.com/docs/sms-support/dlt-registration), [MSG91 on DLT documents](https://msg91.com/help/dlt-registration-in-india/step-by-step-guide-to-implement-dlt-in-sms/required-documents---dlt-registration)
- [Call recording in India](https://exotel.com/glossary/call-recording-compliance-in-india/), a vendor's page
