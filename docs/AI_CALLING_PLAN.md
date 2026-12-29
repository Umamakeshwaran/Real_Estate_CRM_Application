# Uyron AI Calling Agent: development plan

Prepared 28 December 2026. Prices and licences were checked that day. Nothing has been bought or rented.

**Where each workstream stands**

| Workstream | State | Blocked by |
|---|---|---|
| 1. Voice models | Test program and recording script ready in [voice-test](../voice-test/README.md). **No model has been measured** | **No recordings supplied yet**, then a rented machine (about ₹4,814) |
| 2. Voice server | **First version works** on this computer, with spoken English and Tamil or typed Hindi: [voice-server](../voice-server/README.md). It books a visit, saves a summary, and updates the lead's status and next follow-up | Real speech needs the rented machine |
| 3. Phone line | [Checklist, operator questions and document list](AI_CALLS_PHONE_AND_CONSENT.md) ready | You contact an operator |
| 4. Consent and legal | [Drafts in three languages and questions for a lawyer](AI_CALLS_PHONE_AND_CONSENT.md) ready | Your lawyer |

**What the recordings must tell us.** These are the difficulties to expect, not results: Tamil-English mixing in one sentence ("60 lakhs budget, Saturday varen"), area names such as Velachery and Kelambakkam, numbers said as words, traffic and television in the background, and the narrow sound of a phone call. IndicConformer does not support English, so mixed sentences are its main question mark. The test program plays each recording both clean and in phone quality and scores them separately.

**Status of the numbers:** *listed* means taken from a price page or another published source. *Estimate* means my own figure, to be replaced by a measurement in the prototype.

## 1. The short answer

Yes, Uyron can own this. The speech, voice, language model, call logic, recordings and data can all run on a machine you control, using open-source parts with licences that allow business use.

**One thing cannot be owned: the phone line.** Calls to Indian mobiles must go through a licensed telecom operator. You rent a line and a number, and the operator carries only the call.

**Recommended approach**

1. Keep the CRM as it is. It already has the call queue, consent checks, opt-outs, scripts in three languages and call summaries.
2. Build a separate **Uyron Voice Server** that does the listening, thinking and speaking.
3. Prove it first with a free phone app on your own Wi-Fi. Your phone rings and the AI speaks, with no telecom contract and no DLT registration.
4. Connect a real phone line only after Tamil quality passes a test you agree to.

**The biggest risk is Tamil speech recognition, not the software.** In [one independent test](https://github.com/zhagaramlabs/oosai), the leading open model got 27.1% of Tamil words wrong (11.1% of characters) on clear recordings. Phone audio is usually harder. The prototype exists to find out whether that is good enough for your calls.

## 2. What I found in your CRM

| Your requirement | Today | Work needed |
|---|---|---|
| Scheduled calls to clients who agreed | **Ready.** Checked when scheduled and again before dialling | None |
| Introduces itself as an AI assistant | **Ready** in English, Hindi and Tamil | Native speaker review |
| Requirements, budget, location, interest | **Ready** in a fixed script | Understand free speech using the language model |
| Information about available properties | **Missing.** The script knows only the project name and appointment | Safe lookup of units, prices and RERA number |
| Schedule site visits | **Built, not deployed.** Reads the day and time back, and books only after a clear yes. If the time is unclear, a person gets a task | Dates such as "5 January" and "next week" still go to a person |
| Transfer to a person | **Partly.** Creates an urgent call-back task | Live transfer on the phone line |
| Summary and CRM update | **Ready** | None |
| Opt-outs | **Ready.** Matched by fixed rules that the model cannot override | None |
| Call date, time, duration | **Ready.** Start and end times are stored | Show the duration |
| Transcript | **Ready.** Every line is stored | Consent wording and a deletion period |
| Recording | **Missing** | Store on the voice server, with consent |
| Do Not Disturb check | **Missing** | Use the operator's DLT check |
| Dialling | Written for Exotel only | Replace with your own voice server |

The connection point already exists: requests to list, `start`, `turn` and `end` a call, protected by a secret, described in [ARCHITECTURE.md](ARCHITECTURE.md).

**Your computer can develop this, not run the finished agent.** Listening, the conversation rules and basic Windows voices work on it. The natural voice model does not fit: it needs about 8 GB of graphics memory and the Quadro M2000M has 4 GB. See [This development machine](#this-development-machine).

## 3. Recommended architecture

```mermaid
flowchart LR
  subgraph CRM[Uyron CRM]
    Queue[Call queue and consent checks]
    Rules[Call rules, property facts, summary]
    DB[(Client records)]
  end
  subgraph Voice[Uyron Voice Server, your machine]
    Dial[Asterisk phone system]
    Loop[Pipecat: turn taking and interruptions]
    STT[Speech to text]
    LLM[Language model]
    TTS[Text to speech]
    Rec[(Recordings, encrypted)]
  end
  Queue -->|due calls, fetched by the voice server| Dial
  Dial <-->|licensed phone line| Client[Client's phone]
  Dial --> Agent[Sales agent, on transfer]
  Dial <--> Loop
  Loop --> STT --> Rules
  Rules <--> LLM
  Rules --> TTS --> Loop
  Rules --> DB
  Dial --> Rec
```

The first version of the voice server has its own small turn-taking loop instead of Pipecat. Whether to move to Pipecat is decided when the phone line is added.

**Three design decisions**

- **The voice server fetches work from the CRM.** The CRM never connects inward, so your office network needs no open door for it.
- **Code decides, the model talks.** Prices, availability, RERA numbers, consent, opt-outs and bookings come from CRM rules. In the same independent test, the language model alone gave wrong or unsafe answers to about 11 of 30 Tamil questions. With rules in code, about 6 were wrong and none unsafe.
- **Recordings stay on the voice server.** The CRM keeps only a link. Your free Cloudflare database holds 1 GB in total.

**One ownership point for you to decide.** Your live CRM runs on Cloudflare, so client records are stored with an outside company. The CRM can also run on your own server with PostgreSQL. I suggest leaving it until the calling agent works, then deciding.

## 4. Technology choices

| Part | Recommended | Licence | Why | Fallback |
|---|---|---|---|---|
| Speech to text | [IndicConformer 600M](https://huggingface.co/ai4bharat/indic-conformer-600m-multilingual) (AI4Bharat) | MIT | Built for 22 Indian languages. [One team](https://zenthos.in/blogs/open-source-speech-to-text-2026) chose it over Whisper for real Hindi phone calls | [Whisper large-v3-turbo](https://huggingface.co/openai/whisper-large-v3-turbo), MIT, for Indian English |
| Text to speech | [Maya 2 Native](https://huggingface.co/maya-research/maya2-native) | Apache 2.0, one part CC-BY-4.0 | Tamil, Hindi and English in one model. Streams audio as it is made | [Indic Parler-TTS](https://huggingface.co/ai4bharat/indic-parler-tts), Apache 2.0 |
| Language model | [Gemma 4 12B](https://huggingface.co/google/gemma-4-12B-it) or [Sarvam 30B](https://huggingface.co/sarvamai/sarvam-30b), decided by test | Apache 2.0 | Gemma fits a cheaper card. Sarvam has natural spoken Tamil in the test above, but needs twice the memory | The CRM's existing fixed script |
| Turn taking | Silero VAD and [Smart Turn](https://huggingface.co/pipecat-ai/smart-turn-v3) | Open source | Detects when the client has finished or interrupts | None needed |
| Live audio handling | [Pipecat](https://github.com/pipecat-ai/pipecat) | BSD-2 | Widely used, with an [Asterisk connection](https://pypi.org/project/pipecat-asterisk/) | [LiveKit SIP](https://github.com/livekit/sip), Apache 2.0 |
| Phone system | Asterisk | GPLv2 | Long established. Handles dialling, transfer and recording | FreeSWITCH |
| Records | Your CRM database | Yours | Already in use | None needed |

**Ruled out**

- **Bodhan AI Indic-Transcribe and Indic-Speak.** These are the newest Indian speech models, but the [licence](https://github.com/Bodhan-AI/bodhan-model-info/blob/main/licenses/indic-open-model-license/v1/Indic_Open_Model_License.md) prohibits powering "robocalls, auto-dialers". Use them only with Bodhan AI's written permission.
- **Cloning a real person's voice** without that person's written consent.

Real phone tests of Maya 2 Native in Tamil are not published. Its published speed figures come from a far larger graphics card than the ones suggested here.

## 5. Phone line and legal requirements in India

**The full plan, with prices, steps and questions for the operator, is in [AI_CALLS_PHONE_AND_CONSENT.md](AI_CALLS_PHONE_AND_CONSENT.md).** Checked 29 December 2026. In short:

| Requirement | Cost, with GST | Notes |
|---|---|---|
| Landline number and line, for staff tests and possibly visit confirmations | About ₹300 to ₹360 a month at low volume | Plivo's listed ₹0.38 a minute and ₹200 a month per number |
| 140-series number for sales calls | About ₹22,800 a month at the one full price published | FreJun and Plivo both require at least 30 lines. Plivo does not publish its price, and asks for an office in Mumbai or Karnataka |
| DLT registration, as the business and as the caller | About ₹11,800, valid 5 years | Plus a ₹50,000 refundable deposit |
| Declare automated calling | Not published | [TRAI's rule](https://www.trai.gov.in/sites/default/files/2026-09/PR_No119of2026.pdf): undeclared automated calls are treated as spam |
| Recorded consent for each client | Free | The CRM stores it |
| Lawyer's review | Ask for a quote | Calling, recording and data protection |

**When the rules started.** Automated-call declaration applies 60 days after official publication of the September 2026 regulation. Secondary reports put that in mid-November 2026. The [November amendment](https://www.trai.gov.in/sites/default/files/2026-11/Regulation_TCCCPR_04112026.pdf) postponed only the extra charge of up to ₹0.05 a minute.

**Visit confirmations.** [TRAI's list of 27 November 2026](https://www.pib.gov.in/PressReleasePage.aspx?PRID=2342597) does not give real estate the 1601 series. Plivo's rules allow an ordinary landline number for service calls by such businesses. Get that in writing. The CRM still insists on 1600 or 1601, so that rule must then change.

**Do not use SIM boxes or ordinary mobile numbers** to avoid these steps.

## 6. Estimated costs

**Assumptions, to be replaced by yours:** 100 calls a day, 26 days a month, 60% answered, 2.5 minutes each. That is 3,900 minutes a month, and usually one call at a time.

### Monthly

| | A. Rent by the hour | B. Own server | C. Rent a larger card |
|---|---|---|---|
| Graphics card | L4, 24 GB | Used RTX 3090, 24 GB | L40S, 48 GB |
| Language model | Gemma 4 12B | Gemma 4 12B | Sarvam 30B |
| Computing | ₹13,530 | About ₹650 electricity (estimate) | ₹28,164 |
| Call charges, at Plivo's listed rate | ₹2,160 | ₹2,160 | ₹2,160 |
| **Monthly total, without 140 lines** | **about ₹15,700** | **about ₹2,800** | **about ₹30,300** |
| **One-time purchase** | None | **₹1.9 to 2.4 lakh** (estimate) | None |

- Rental uses [E2E Networks' listed rates](https://www.e2enetworks.com/pricing), ₹49 and ₹102 an hour, for 9 hours a day, plus 18% GST. Disk storage is extra. Confirm that billing stops when the machine is stopped.
- Leaving the L4 on all day and night would cost about ₹42,200 a month.
- The used RTX 3090 is [reported at ₹1.05 to 1.26 lakh](https://sekin.in/ai/laptops-and-gpus/). The rest of the computer and a power backup are my estimate.
- Call charges allow for billing in 30-second blocks. **The 140 lines needed for sales calls are extra and could cost more than everything else:** FreJun's published terms come to about ₹22,800 a month, calls included. See section 5.
- **Buying pays for itself after roughly 15 to 19 months** compared with option A.

**Recommendation:** rent for the prototype and pilot, then buy once call volume and the choice of language model are settled.

### Prototype

About 40 hours of an L40S: **₹4,814 including GST.** It has enough memory to compare both language models. No phone line cost.

### Development, start to launch

| Item | Cost |
|---|---|
| Software and models | Free. All open source |
| Prototype machine | ₹4,814 |
| Pilot machine, one month of option A | About ₹13,530 plus calls |
| DLT registration | About ₹11,800, plus a ₹50,000 refundable deposit |
| 140-series lines, lawyer, native speaker review | Ask for quotes |
| Building it | My work in this app, under your existing plan. Hiring a voice engineer instead would be a separate cost |

## 7. Minimum hardware

| | Prototype | One or two calls at once | With Sarvam 30B |
|---|---|---|---|
| Graphics memory | 48 GB (rented) | 24 GB NVIDIA | 48 GB NVIDIA |
| Processor | 8 cores | 8 cores | 12 cores |
| Memory | 32 GB | 32 GB | 64 GB |
| Disk | 200 GB SSD | 1 TB SSD, encrypted | 1 TB SSD, encrypted |
| System | Linux | Linux | Linux |
| Internet | Any stable line | Wired, with a backup line | Wired, with a backup line |

How the 24 GB is used: voice about 8 GB (published), language model about 7 GB plus working space (file size), speech recognition about 3 GB (file size). That leaves a few GB spare. The number of calls at once is an estimate that the prototype will measure.

### This development machine

Measured on 29 December 2026: Intel i7-6820HQ (4 cores), 15.8 GB memory, Quadro M2000M 4 GB (driver 538.18), 100 GB free on C: and 124 GB on D:.

| Part | Runs here? | Measured |
|---|---|---|
| Speech recognition | Yes, on the processor | English about 0.7 s a sentence, Tamil about 0.2 s. Uses about 0.9 GB of memory |
| Conversation rules in the CRM | Yes | No model needed |
| Language model | A small one, for one call at a time | Gemma 4 E2B on the processor: first word after 1.1 s, whole reply usually 1.9 s, slowest 3.7 s. A 7B model took 3 to 7 s |
| Natural Tamil and Hindi voices (Maya 2) | No | Needs about 8 GB of graphics memory |
| Basic Windows voices | Yes, English and Tamil | About 0.6 s for a new sentence, then reused |

**Graphics card.** NVIDIA's CUDA route crashed in two separate programs (CTranslate2 and Ollama). The cause is not proven. The old driver is one suspect: release 580 is [the last to support this card](https://nvidia.custhelp.com/app/answers/detail/a_id/5706/). The Vulkan route works in Ollama, but was no faster than the processor for a 7B model. So the voice server stays on the processor. Gemma 4 E2B was also slower on the card (6.4 s) than on the processor (1.7 s).

**Gemma 4 E2B answers**, 12 questions in English and Tamil with a short list of invented facts: it made up nothing on the 6 questions whose answer was missing. On the other 6 it answered one English question in Hindi, muddled price and plot size in one Tamil answer, and gave less of the location than it had. So on the test phone it now only labels the question (0.8 s, 22 of 25 unseen sentences right), as described in the [voice server guide](../voice-server/README.md#questions-from-the-client).

**Calls at once**, with the fixed script and Windows voices, using simulated callers with clean computer voices and no phone line:

| Calls | Usual wait before a reply | Longest wait |
|---|---|---|
| 4 | 1.3 s | 2.0 s |
| 10 | 1.4 s | 2.0 s |
| 16 | 1.5 s | 2.6 s |

Plan for up to 4, which leaves room for the CRM, browsers and slower real speech. With the natural voice the number is zero on this machine.

## 8. Conversation workflow

1. **Before dialling:** the CRM checks consent, opt-out, calling hours and call limits.
2. **Opening:** says it is Uyron's automated assistant, why it is calling, and that pressing 9 or saying "stop" ends all calls. Asks whether this is a good time. If recording is on, says so and asks first.
3. **Questions, one at a time:** property type and area, budget, timeline.
4. **Property answers:** only from units marked available, with the project's RERA number. The price is read from the CRM, never made up.
5. **Next step:** offers a site visit, repeats the day and time back, and books it once the client confirms.
6. **At any moment:**
   - "Stop" ends the call and blocks future calls.
   - "Agent" transfers the call. If nobody answers, a call-back task is created.
   - Two misunderstandings in a row also lead to a person.
7. **After the call:** saves the summary, requirements, interest, lead stage, next follow-up and transcript.

The agent never offers discounts, or promises returns, loan approval or possession dates.

## 9. CRM integration

| After each call | Where it goes |
|---|---|
| Date, time, duration | Call record |
| Summary, transcript | Call record and lead history |
| Requirements, budget, location, interest | Lead |
| Lead status | Lead stage. The agent moves only early stages; people decide the rest |
| Next follow-up, site visit | Follow-ups, assigned to the lead's sales agent |
| Recording | Voice server, linked from the call, deleted after the period you choose |

**Built, not deployed:** a "fetch waiting calls" request (practice calls only), site-visit booking, call-back at the time the client asked for, and an urgent task when the assistant fails or cannot understand.

**Still to build:** fetching real due calls, a safe property lookup, transfer status, recording link with its own consent, call duration on screen, and a pause button for all calls.

## 10. Phases and timeline

The working time is a rough estimate of my own time. The dates depend mostly on the waiting column.

| Phase | Result | My working time | What it waits for |
|---|---|---|---|
| 0. Decisions | Section 12 answered | None | You |
| 1. Listening test | Accuracy and speed of each model in your languages | 1 to 2 hours | 30 to 50 sample recordings, a rented machine |
| 2. Working prototype | **Spoken English version done, Tamil listening connected but not yet measured.** Next: Tamil and Hindi voices, then the AI rings an app on your phone | 1 to 2 hours left | Phase 1 passing |
| 3. CRM features | Property answers, visit booking, transfer, recordings | 2 to 3 hours | Your sales rules |
| 4. Phone line | Calls to your own staff's mobiles. The connection is written and tested with a simulated phone company | About 1 hour | Provider ID check and a landline number, about ₹300 a month. 140 and DLT only before sales calls |
| 5. Pilot | 50 consented clients, every call reviewed | About 1 hour, plus fixes | Lawyer's review. Allow 2 weeks |
| 6. Launch | Daily calling | Under 1 hour | Pilot targets met |

**Send the operator questions early.** The answers are outside our control. Do not pay for 140 lines or DLT until staff calls work.

## 11. Prototype plan

**What you will see:** you schedule a call in a test copy of the CRM. A free softphone app on your mobile rings over Wi-Fi. The agent speaks Tamil, asks about your needs, answers one question about an available unit, books a site visit, and the test lead updates itself.

**It passes only if:**

| Test | Target |
|---|---|
| Budget, area and visit time understood correctly | 9 of 10 calls in each language |
| Pause before the agent replies | Under 1.5 seconds, usually |
| "Stop" and "agent" obeyed | Every time |
| Invented prices or availability | None |
| Naturalness, judged by three Tamil speakers | 4 out of 5 |

**If Tamil fails:** first limit the agent to short, guided answers, which are easier to recognise. Next, train the speech model on your own consented recordings. Launch in English and Hindi first only if both pass.

## 12. What I need from you

**Already have:** CRM source code, architecture, database structure and current hosting.

**Needed to start phase 1**

1. **Budget:** approval for the prototype rental, about ₹4,814, in a cloud account you open.
2. **Voice samples:** 30 to 50 short recordings of people who agreed to help, in Tamil, English and Hindi. Include budgets, area names, dates and mixed Tamil-English. Do not send real client calls without consent.
3. **Languages:** which one matters most, and which Tamil style your clients use.
4. **A Tamil and a Hindi speaker** to review the wording and voice.

**Needed for phase 3**

5. **Property information:** real projects, units, prices and RERA numbers. The CRM holds demo data now.
6. **Sales conversations:** 10 to 20 good examples, common questions, and what the agent must never say.
7. **Follow-up rules:** calling hours, attempts, retry gaps, and who receives transfers and when.
8. **Recording:** whether you want it, and how long to keep it.

**Needed for phases 4 to 6**

9. **Call volume:** calls per day, and the most at one time.
10. **Business documents:** the legal company name, PAN and GST. Give these to the operator directly, not to me.
11. **Telecom provider:** any you already use.
12. **Hosting:** rent, or an office server with someone to look after it.
13. **Lawyer:** who will approve the consent wording and calling rules.

## 13. Deployment and maintenance

| How often | Task |
|---|---|
| Always on | Alerts if the voice server, phone line or CRM link fails. Due calls wait rather than being lost |
| Daily | Check failed calls and transfers nobody answered |
| Weekly | Listen to 10 consented calls. Back up settings and call data, encrypted |
| Monthly | Security updates, then test calls before going back to clients. Review opt-outs and complaints |
| When needed | Test any new model against the same recordings before switching |

Someone must be responsible for the machine. With an office server, a power cut or internet failure stops the calls, though the CRM keeps working.

## 14. Main risks

| Risk | What we do |
|---|---|
| Tamil recognition is not good enough on phone calls | Test before spending on lines or hardware |
| Replies are too slow | Measure in phase 2. Use shorter replies or a faster card |
| The operator refuses a 140 number or automated calling | Ask before buying hardware |
| Spam complaints block your number | Call only consented clients, with low call limits |
| The model says something wrong | Prices and promises come from code, with review during the pilot |
| A licence changes | Keep a copy of each model and its licence as downloaded |
