"""One conversation: greet, listen, ask the CRM what to say, speak, repeat. It knows nothing about phones or models."""
import asyncio, logging, time
from answers import once
from turns import Turns

log = logging.getLogger("call")
SPEAK_RATE = 24000
AHEAD = 0.25          # seconds of speech sent early, so playback never runs dry
BARGE = 0.5           # the client must talk this long before the assistant stops
SILENCE = 8.0         # seconds of silence before asking again
LONGEST = 300.0       # seconds
SORRY = {
    "again": {"en": "Sorry, I did not catch that. Could you say it again?", "hi": "माफ़ कीजिए, मैं समझ नहीं पाई। क्या आप फिर से बोलेंगे?", "ta": "மன்னிக்கவும், சரியாகக் கேட்கவில்லை. மறுபடியும் சொல்ல முடியுமா?"},
    "there": {"en": "Hello, are you still there?", "hi": "हैलो, क्या आप लाइन पर हैं?", "ta": "ஹலோ, லைனில் இருக்கிறீர்களா?"},
    "person": {"en": "I am sorry, I am having trouble hearing you. A person from our team will call you. Goodbye.", "hi": "माफ़ कीजिए, आपकी आवाज़ साफ़ नहीं आ रही। हमारी टीम से कोई आपको कॉल करेगा। नमस्ते।", "ta": "மன்னிக்கவும், உங்கள் குரல் தெளிவாகக் கேட்கவில்லை. எங்கள் குழுவிலிருந்து ஒருவர் உங்களை அழைப்பார். வணக்கம்."},
    "bye": {"en": "I will let you go now. Goodbye.", "hi": "ठीक है, मैं अब कॉल रखती हूँ। नमस्ते।", "ta": "சரி, இப்போது அழைப்பை முடிக்கிறேன். வணக்கம்."},
}


class Call:
    """`line` carries the call: send_audio(bytes), stop_audio() and tell(kind, **facts)."""

    def __init__(self, crm, token, line, ears, voice, silence=SILENCE, longest=LONGEST, hears=None, label=None):
        self.crm, self.token, self.line, self.ears, self.voice = crm, token, line, ears, voice
        self.silence, self.longest, self.lang = silence, longest, "en"
        self.label = label  # sorts questions from answers, or None
        self.hears = hears  # the languages the speech engine knows, or None for all
        self.turns, self.heard = Turns(), asyncio.Queue()
        self.talking_since, self.can_interrupt, self.replies = None, False, []
        self.unguard = None
        self.to_read = 0  # letters shown on the test phone without being spoken

    # ---------- what the line gives us ----------
    def audio(self, data):
        if not self.ears:
            return
        for what, said in self.turns.feed(data):
            if what == "start":
                self.talking_since = time.monotonic()
            else:
                self.talking_since = None
                self.heard.put_nowait((said, time.monotonic()))

    def typed(self, text):
        if text.strip():
            self.heard.put_nowait((text.strip(), time.monotonic()))

    # ---------- the conversation ----------
    async def run(self):
        reason = None
        try:
            first = await self.crm.start(self.token)
            if first.get("blocked"):
                await self.line.tell("blocked", text=first["blocked"])
                return
            self.lang = first["language"]
            if self.hears is not None and self.lang not in self.hears:
                self.ears = None  # this client is typed, not heard
            async with asyncio.timeout(self.longest):
                # The opening line says this is an automated call and how to stop it, so it is always heard in full.
                await self.say(first["text"], interruptible=False)
                reason = await self.talk()
        except TimeoutError:
            log.info("call reached the longest allowed time")
            await self.last_words("bye")
        except Exception:
            log.exception("call failed")
            reason = "technical"
            await self.last_words("person")
        finally:
            # Runs on a hang-up too. The CRM ignores it when the call has already ended.
            await asyncio.shield(self.finish(reason))

    async def talk(self):
        missed = quiet = 0
        while True:
            ready = time.monotonic()
            try:
                said, ended = await self.next_words()
                ended = max(ended, ready)  # words said over the opening line wait for it to finish
            except TimeoutError:
                quiet += 1
                if quiet > 2:
                    await self.say(self.sorry("bye"))
                    return None
                await self.say(self.sorry("there"))
                continue
            text = said if isinstance(said, str) else once((await self.ears(said, self.lang)).strip())
            if not text:
                missed += 1
                if missed > 2:
                    await self.say(self.sorry("person"), interruptible=False)
                    return "not_understood"
                await self.say(self.sorry("again"))
                continue
            missed = quiet = 0
            await self.line.tell("client", text=text)
            answer = await (self.crm.turn(self.token, text, self.label) if self.label else self.crm.turn(self.token, text))
            await self.say(answer["text"], interruptible=not answer["end"], since=ended)
            if answer["end"]:
                return None

    async def next_words(self):
        """Waits for the client. Someone in the middle of a sentence is never timed out."""
        # Someone reading the assistant's words, or typing the answer, needs longer than someone on a phone.
        deadline = time.monotonic() + self.silence * ((1 if self.ears else 3) + self.to_read / 80)
        while True:
            try:
                return await asyncio.wait_for(self.heard.get(), 0.1)
            except TimeoutError:
                if self.talking_since is None and self.heard.empty() and time.monotonic() > deadline:
                    raise

    async def say(self, text, interruptible=True, since=None):
        await self.line.tell("assistant", text=text)
        self.to_read = len(text)
        if not self.voice:
            return
        begun, sent, stream = None, 0, self.voice(text, self.lang)
        if self.unguard:
            self.unguard.cancel()
        self.turns.guard = True
        try:
            async for chunk in stream:
                if begun is None:
                    begun, self.to_read = time.monotonic(), 0
                    if since:
                        self.replies.append(begun - since)
                        await self.line.tell("delay", ms=round((begun - since) * 1000))
                await self.line.send_audio(chunk)
                sent += len(chunk) / 2 / SPEAK_RATE
                if await self.wait_until(begun + sent - AHEAD, interruptible):
                    self.turns.guard = False
                    return
            if begun is not None:
                await self.wait_until(begun + sent, interruptible)
        finally:
            await stream.aclose()
            # The last of its voice reaches the microphone a little after it was sent.
            self.unguard = asyncio.get_running_loop().call_later(0.4, setattr, self.turns, "guard", False)

    async def wait_until(self, when, interruptible):
        """True if the client cut in."""
        while True:
            if interruptible and (not self.heard.empty() or self.talking_since and time.monotonic() - self.talking_since > BARGE):
                await self.line.stop_audio()
                return True
            left = when - time.monotonic()
            if left <= 0:
                return False
            await asyncio.sleep(min(left, 0.05))

    def sorry(self, which):
        return SORRY[which].get(self.lang, SORRY[which]["en"])

    async def last_words(self, which):
        try:
            async with asyncio.timeout(15):
                await self.say(self.sorry(which), interruptible=False)
        except Exception:
            log.warning("could not say goodbye")

    async def finish(self, reason):
        for wait in (0, 1, 3):
            await asyncio.sleep(wait)
            try:
                await self.crm.end(self.token, reason)
                break
            except Exception as e:
                log.error("could not save the end of the call: %s", type(e).__name__)
        try:
            await self.line.tell("ended")
        except Exception:
            pass  # the client has already hung up
