"""Rings a staff member's real phone and connects it to a practice call. Off unless every setting below is there.

  PLIVO_AUTH_ID, PLIVO_AUTH_TOKEN   the account at the phone company
  PLIVO_NUMBER                      the number that calls, for example +91XXXXXXXXXX
  STAFF_NUMBERS                     the only numbers it can ring: "Asha +91XXXXXXXXXX, Ravi +91XXXXXXXXXX"
  PHONE_PUBLIC_URL                  the https address where the phone company reaches PHONE_PORT, and nothing else
  PHONE_PORT                        default 8110

It never receives a client's number: the CRM does not send one, and only the list above can be dialled.
"""
import asyncio, base64, datetime, hashlib, hmac, json, logging, re, secrets, time
import aiohttp
import numpy as np
from aiohttp import web

log = logging.getLogger("telephone")
NAMES = ("PLIVO_AUTH_ID", "PLIVO_AUTH_TOKEN", "PLIVO_NUMBER", "STAFF_NUMBERS", "PHONE_PUBLIC_URL")
MOST_STAFF = 10
HOURS = (9, 21)       # the legal calling hours, India time
RING = 30             # seconds
INDIA = datetime.timezone(datetime.timedelta(hours=5, minutes=30))
ENDED = {"busy": "The line was busy.", "no-answer": "Nobody answered.", "timeout": "Nobody answered.", "rejected": "The call was declined.",
         "cancel": "The call was cancelled.", "canceled": "The call was cancelled.", "failed": "The phone company could not connect the call."}


# ---------- sound: phones use 8 kHz mu-law, the engines hear 16 kHz and speak 24 kHz ----------
def _table():
    x = ~np.arange(256, dtype=np.uint8)
    size = (((x & 15).astype(int) << 3) + 132 << ((x & 112) >> 4).astype(int)) - 132
    return np.where(x & 128, -size, size).astype(np.float32)


FROM_MULAW = _table()


def to_mulaw(sound):
    x = np.clip(np.rint(sound), -32635, 32635).astype(int)
    size = np.abs(x) + 132
    power = np.floor(np.log2(size)).astype(int) - 7
    return (~(np.where(x < 0, 128, 0) | power << 4 | size >> power + 3 & 15) & 255).astype(np.uint8).tobytes()


class Rate:
    """Changes the sample rate piece by piece, keeping only what a phone carries (below about 3.6 kHz)."""

    def __init__(self, high, up=1, down=1, size=95):
        n = np.arange(size) - size // 2
        taps = np.sinc(2 * 3600 / high * n) * np.hamming(size)
        self.taps, self.up, self.down, self.skip = taps / taps.sum() * up, up, down, 0
        self.tail = np.zeros(size - 1)

    def feed(self, sound):
        if not len(sound):
            return np.zeros(0)
        wide = np.zeros(len(sound) * self.up)
        wide[::self.up] = sound
        joined = np.concatenate([self.tail, wide])
        self.tail = joined[len(joined) - len(self.tail):]
        out = np.convolve(joined, self.taps, "valid")
        picked = out[self.skip::self.down]
        self.skip = (self.skip - len(out)) % self.down
        return picked


# ---------- settings ----------
def number(text):
    text = re.sub(r"[\s-]", "", text)
    return text if re.fullmatch(r"\+91[1-9]\d{9}", text) else None


def settings(env):
    """None when nothing is set. Stops with a clear message when only part of it is, and never repeats a number or a secret."""
    if not any(env.get(n) for n in NAMES):
        return None
    if missing := [n for n in NAMES if not env.get(n)]:
        raise ValueError(f"The phone line still needs: {', '.join(missing)}")
    staff = []
    for i, entry in enumerate(filter(None, map(str.strip, env["STAFF_NUMBERS"].split(","))), 1):
        name, plus, rest = entry.partition("+")
        if not (name.strip() and plus and number(plus + rest)):
            raise ValueError(f"STAFF_NUMBERS, entry {i}: write a name, then +91 and ten digits")
        staff.append((name.strip()[:40], number(plus + rest)))
    if not 0 < len(staff) <= MOST_STAFF:
        raise ValueError(f"STAFF_NUMBERS holds 1 to {MOST_STAFF} people")
    if not number(env["PLIVO_NUMBER"]):
        raise ValueError("PLIVO_NUMBER must be +91 and ten digits")
    url = env["PHONE_PUBLIC_URL"].rstrip("/")
    if not re.fullmatch(r"https://[A-Za-z0-9.-]+(:\d+)?", url):
        raise ValueError("PHONE_PUBLIC_URL must start with https:// and have nothing after the name")
    return {"account": env["PLIVO_AUTH_ID"], "token": env["PLIVO_AUTH_TOKEN"], "caller": number(env["PLIVO_NUMBER"]), "staff": tuple(staff), "public": url, "port": int(env.get("PHONE_PORT") or 8110)}


def signature(token, url, nonce, form=None):
    """Plivo's V3 signature. Our addresses never carry a query, which keeps this short."""
    pairs = "".join(f"{k}{v}" for k in sorted(set(form)) for v in sorted(form.getall(k))) if form else ""
    return base64.b64encode(hmac.new(token.encode(), f"{url}{'?' + pairs if form else ''}.{nonce}".encode(), hashlib.sha256).digest()).decode()


# ---------- the line ----------
class Line:
    """The phone company's audio stream, with the same three actions as the test phone."""

    def __init__(self, ws, stream, ring):
        self.ws, self.stream, self.ring = ws, stream, ring
        self.hears, self.speaks, self.played = Rate(16000, up=2), Rate(24000, down=3), asyncio.Event()

    async def send(self, event, **more):
        await self.ws.send_str(json.dumps({"event": event, **more}))

    async def send_audio(self, data):
        payload = base64.b64encode(to_mulaw(self.speaks.feed(np.frombuffer(data, "<i2")))).decode()
        if payload:
            await self.send("playAudio", media={"contentType": "audio/x-mulaw", "sampleRate": 8000, "payload": payload})

    async def stop_audio(self):
        await self.send("clearAudio", streamId=self.stream)

    async def tell(self, kind, **facts):
        if kind in ("assistant", "client", "blocked"):
            self.ring.said.append({"type": kind, "text": facts["text"]})
        elif kind == "ended" and not self.ws.closed:
            # The last words may still be on their way to the phone, so wait until they have been played.
            await self.send("checkpoint", streamId=self.stream, name="end")
            try:
                await asyncio.wait_for(self.played.wait(), 3)
            except TimeoutError:
                pass

    def heard(self, payload):
        sound = self.hears.feed(FROM_MULAW[np.frombuffer(base64.b64decode(payload), np.uint8)])
        return np.clip(np.rint(sound), -32768, 32767).astype("<i2").tobytes()


class Ring:
    def __init__(self, call, name):
        self.id, self.call, self.name = secrets.token_hex(24), call, name  # the id is in the addresses only the phone company gets
        self.state, self.why, self.said, self.request, self.ws, self.over = "ringing", "", [], None, None, asyncio.Event()

    def end(self, why):
        if self.state != "ended":
            self.state, self.why = "ended", why
            self.over.set()

    def shown(self):
        return {"state": self.state, "why": self.why, "said": self.said, "name": self.name}


class Telephone:
    def __init__(self, session, config, connect, api="https://api.plivo.com", now=lambda: datetime.datetime.now(INDIA), patience=RING + 30):
        """`connect(line, ring)` makes the conversation for an answered phone."""
        self.session, self.config, self.connect, self.now, self.patience = session, config, connect, now, patience
        self.api, self.auth = f"{api}/v1/Account/{config['account']}", {"Authorization": "Basic " + base64.b64encode(f"{config['account']}:{config['token']}".encode()).decode()}
        self.ring = None

    def staff(self):
        """For the test page: names and the last two digits, never the whole number."""
        return [{"id": i, "name": name, "ends": phone[-2:]} for i, (name, phone) in enumerate(self.config["staff"])]

    def closed(self):
        return None if HOURS[0] <= self.now().hour < HOURS[1] else f"Phones can ring from {HOURS[0]} am to {HOURS[1] - 12} pm, India time."

    async def dial(self, who, call):
        """The only place a phone is rung. `who` is a place in the staff list, so there is no way to pass a number in."""
        if type(who) is not int or not 0 <= who < len(self.config["staff"]):
            raise ValueError("Choose someone from the staff list.")
        if self.closed():
            raise ValueError(self.closed())
        name, phone = self.config["staff"][who]
        ring = self.ring = Ring(call, name)
        try:
            async with self.session.post(f"{self.api}/Call/", headers=self.auth, allow_redirects=False, timeout=aiohttp.ClientTimeout(total=15), json={
                    "from": self.config["caller"], "to": phone, "ring_timeout": RING, "time_limit": 420,
                    "answer_url": self.address("answer", ring), "answer_method": "POST", "hangup_url": self.address("hangup", ring), "hangup_method": "POST"}) as r:
                if r.status not in (200, 201, 202):
                    log.error("the phone company refused the call: %s", r.status)
                    ring.end(f"The phone company refused the call (code {r.status}). Check the account and the calling number.")
                else:
                    ring.request = (await r.json()).get("request_uuid")
        except (aiohttp.ClientError, TimeoutError, ValueError) as e:
            # It may still ring. The address stays valid only while this ring is open, so an answer would just be hung up.
            log.error("could not reach the phone company: %s", type(e).__name__)
            ring.end("The phone company did not reply. The phone may still ring once.")
        return ring

    async def wait(self, ring):
        """Returns when this ring is over, also if the phone company never reports back."""
        end = time.monotonic() + self.patience
        while ring.state == "ringing" and time.monotonic() < end:
            try:
                await asyncio.wait_for(ring.over.wait(), 0.5)
            except TimeoutError:
                pass
        if ring.state == "ringing":
            ring.end("No answer was reported.")
            await self.cancel(ring)
        await ring.over.wait()

    async def cancel(self, ring):
        if ring.request and re.fullmatch(r"[A-Za-z0-9-]+", ring.request):
            try:
                async with self.session.delete(f"{self.api}/Request/{ring.request}/", headers=self.auth, timeout=aiohttp.ClientTimeout(total=10)) as r:
                    return r.status < 300
            except (aiohttp.ClientError, TimeoutError) as e:
                log.error("could not cancel the ringing phone: %s", type(e).__name__)
        return False

    async def stop(self):
        """Hang up from the test page."""
        ring = self.ring
        if not ring or ring.state == "ended":
            return
        if ring.state == "talking":
            await (ring.ws.close() if ring.ws else asyncio.sleep(0))
        else:
            ring.end("You cancelled the call." if await self.cancel(ring) else "Cancelled here. The phone may ring a little longer.")

    # ---------- what the phone company may ask for ----------
    def address(self, what, ring, scheme=""):
        base = self.config["public"]
        return f"{'ws' + base[4:] if scheme else base}/plivo/{what}/{ring.id}"

    def trusted(self, request, what, form=None):
        """The ring this belongs to, if the phone company really signed it."""
        ring, h = self.ring, request.headers
        given, nonce = h.get("X-Plivo-Signature-V3", ""), h.get("X-Plivo-Signature-V3-Nonce", "")
        if not ring or not nonce or not hmac.compare_digest(request.match_info["id"].encode(), ring.id.encode()):
            raise web.HTTPForbidden()
        right = signature(self.config["token"], self.address(what, ring, "ws" if what == "stream" else ""), nonce, form)
        if not any([hmac.compare_digest(g.strip().encode(), right.encode()) for g in given.split(",")]):
            log.error("a request without the phone company's signature was refused")
            raise web.HTTPForbidden()
        return ring

    async def answer(self, request):
        ring = self.trusted(request, "answer", await request.post())
        # Asked again after a lost reply, it gets the same answer. After the call it gets a hang-up.
        stream = "" if ring.state != "ringing" else f'<Stream bidirectional="true" keepCallAlive="true" streamTimeout="400" contentType="audio/x-mulaw;rate=8000">{self.address("stream", ring, "ws")}</Stream>'
        return web.Response(text=f'<?xml version="1.0" encoding="UTF-8"?><Response>{stream}<Hangup/></Response>', content_type="text/xml")

    async def hangup(self, request):
        form = await request.post()
        ring = self.trusted(request, "hangup", form)
        if ring.state == "ringing":
            ring.end(ENDED.get(str(form.get("CallStatus", "")).lower(), "The call ended before it was connected."))
        elif ring.ws:
            await ring.ws.close()
        return web.Response(text="OK")

    async def stream(self, request):
        ring = self.trusted(request, "stream")
        if ring.state != "ringing":
            raise web.HTTPConflict()
        ws, call, job = web.WebSocketResponse(max_msg_size=64_000, heartbeat=20), None, None
        ring.state = "talking"
        try:
            await ws.prepare(request)
            ring.ws = ws
            async for m in ws:
                if m.type != aiohttp.WSMsgType.TEXT:
                    continue
                e = json.loads(m.data)
                kind = e.get("event")
                if kind == "start" and not job:
                    line = Line(ws, e["start"]["streamId"], ring)
                    if (made := e["start"].get("mediaFormat", {})).get("encoding") != "audio/x-mulaw" or int(made.get("sampleRate", 0)) != 8000:
                        raise ValueError("unexpected sound format")
                    call = self.connect(line, ring)
                    job = asyncio.create_task(self.talk(call, ws))
                elif not call:
                    continue
                elif kind == "media" and e["media"].get("track", "inbound") == "inbound":
                    call.audio(line.heard(e["media"]["payload"]))
                elif kind == "dtmf":
                    call.key(e["dtmf"]["digit"])
                elif kind == "playedStream" and e.get("name") == "end":
                    line.played.set()
        except (ValueError, KeyError, TypeError, AttributeError) as e:
            log.error("the phone company sent something unexpected: %s", type(e).__name__)
        finally:
            if job:
                line.played.set()
                job.cancel()  # the phone was hung up. Does nothing if the call finished by itself
                await asyncio.gather(job, return_exceptions=True)
            ring.end("The call ended." if job else "The phone was answered but no sound arrived.")
            await ws.close()
        return ws

    async def talk(self, call, ws):
        await call.run()
        await ws.close()

    def app(self):
        """Everything that may be reached from outside. The test phone is not part of it."""
        app = web.Application(client_max_size=64_000)
        app.add_routes([web.post("/plivo/answer/{id}", self.answer), web.post("/plivo/hangup/{id}", self.hangup), web.get("/plivo/stream/{id}", self.stream)])
        return app
