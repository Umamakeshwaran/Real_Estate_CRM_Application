"""Asks a small language model on this machine what kind of words the client said. It picks one label and never writes what the client hears."""
import json, logging, os, re
import aiohttp

log = logging.getLogger("mind")
# What the model may write, and what the CRM calls it. "asks_" keeps "a plot in Guindy" apart from "where is the plot".
LABELS = {"tells": "answer", "asks_place": "location", "asks_cost": "price", "asks_area": "size", "asks_left": "availability", "asks_rera": "rera", "asks_other": "other_question", "noise": "unrelated", "no_calls": "stop"}
RULES = """Sort what a client says on a property phone call. Speech errors are common. Write one label.
tells = the client gives information or a reply: what they want, a place name, money, a day, yes, no, unsure, later
asks_place = question: where is it, address, map
asks_cost = question: price or rate
asks_area = question: how big
asks_left = question: any still unsold
asks_rera = question: RERA
asks_other = question or request about anything else: loan, discount, handover date, facilities, who is calling
noise = not about property or this call: television, talk with other people
no_calls = the client wants these phone calls to stop"""
SHOW = [("Which area?", "a small flat near Guindy", "tells"), ("Which area?", "கிண்டி பக்கத்துல வீடு வேணும்", "tells"), ("Your budget?", "அது எந்த இடத்துல இருக்கு", "asks_place"),
        ("Your budget?", "I am still thinking", "tells"), ("Your budget?", "first tell me the rate", "asks_cost"), ("Would you like to visit?", "தண்ணி வசதி எப்படி", "asks_other"),
        ("Would you like to visit?", "I will come with my wife", "tells"), ("Which area?", "switch off the fan please", "noise"), ("Your budget?", "can you reduce it a little", "asks_other"), ("Would you like to visit?", "the match starts at seven", "noise"), ("Your budget?", "why do you people keep phoning me, enough", "no_calls"), ("Which area?", "இனி போன் வரக்கூடாது", "no_calls")]


TURN = "<|turn>{}\n{}<turn|>\n"  # how Gemma 4 marks who is speaking
FIXED = TURN.format("system", RULES) + "".join(TURN.format("user", f"Asked: {q}\nClient: {c}") + TURN.format("model", json.dumps(a)) for q, c, a in SHOW) + "<|turn>user\nAsked:"


def understand(session, url, model):
    async def ask(text, length, seconds):
        # num_gpu 0: on the development machine the processor is faster than the old graphics card.
        body = {"model": model, "raw": True, "prompt": FIXED + text, "stream": False, "keep_alive": "15m", "format": {"type": "string", "enum": list(LABELS)},
                "options": {"temperature": 0, "num_ctx": 1024, "num_predict": length, "num_gpu": int(os.environ.get("MIND_GPU", 0))}}
        async with session.post(f"{url}/api/generate", json=body, timeout=aiohttp.ClientTimeout(total=seconds)) as r:
            r.raise_for_status()
            return (await r.json())["response"]

    async def ready():
        """Loads the model and reads the fixed part once. Ollama then goes back to this point, so a sentence takes 0.8 seconds instead of 3."""
        try:
            await ask("", 1, 90)
        except (aiohttp.ClientError, TimeoutError, KeyError) as e:
            log.warning("the language model did not load: %s", type(e).__name__)

    async def label(asked, said):
        """What the CRM calls the label, or None if the model is slow or away. The call then goes on with the CRM's own rules."""
        words = " ".join(re.sub(r"[<>|]", " ", said).split())[:300]
        try:
            return LABELS.get(json.loads(await ask(f" {asked}\nClient: {words}<turn|>\n<|turn>model\n", 20, float(os.environ.get("MIND_SECONDS", 3)))))
        except (aiohttp.ClientError, TimeoutError, ValueError, KeyError, TypeError) as e:
            log.warning("no label: %s", type(e).__name__)
            return None
    label.ready = ready
    return label
