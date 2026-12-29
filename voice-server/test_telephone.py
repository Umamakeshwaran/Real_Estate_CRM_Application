"""Tests the phone line against a stand-in phone company on this computer. Nothing here can reach the real one."""
import asyncio, base64, datetime, json, re, socket, unittest
import aiohttp, numpy as np
from aiohttp import web
from aiohttp.test_utils import TestServer
from multidict import MultiDict
import server, telephone, worker
from telephone import FROM_MULAW, Rate, Telephone, settings, signature, to_mulaw

GOOD = {"PLIVO_AUTH_ID": "MATEST", "PLIVO_AUTH_TOKEN": "made-up", "PLIVO_NUMBER": "+91 1000-000009", "STAFF_NUMBERS": "Asha +911000000001, Ravi +91 10000 00002", "PHONE_PUBLIC_URL": "https://phone.example.com/"}


def tone(hz, seconds, rate, loud=6000):
    return np.sin(np.arange(int(rate * seconds)) * 2 * np.pi * hz / rate) * loud


def strength(sound, hz, rate):
    n = np.arange(len(sound))
    return 2 * abs(np.mean(sound * np.exp(-2j * np.pi * hz * n / rate)))


class Company:
    """Acts like Plivo: places the call, asks for the answer page, opens the audio stream."""

    def __init__(self, token="made-up"):
        self.token, self.placed, self.cancelled, self.heard, self.cleared, self.does, self.status, self.jobs, self.closed = token, [], [], [], 0, None, 201, [], asyncio.Event()
        self.app = web.Application()
        self.app.add_routes([web.post("/v1/Account/{a}/Call/", self.call), web.delete("/v1/Account/{a}/Request/{r}/", self.cancel)])

    async def call(self, request):
        assert request.headers["Authorization"] == "Basic " + base64.b64encode(b"MATEST:made-up").decode()
        self.placed.append(await request.json())
        if self.status == 201 and self.does:
            self.jobs.append(asyncio.create_task(self.does(self.placed[-1])))
        return web.json_response({"message": "call fired", "request_uuid": "req-1"}, status=self.status)

    async def cancel(self, request):
        self.cancelled.append(request.match_info["r"])
        return web.Response(status=204)

    async def post(self, url, token=None, **form):
        head = {"X-Plivo-Signature-V3": "other," + signature(token or self.token, url, "n1", MultiDict(form)), "X-Plivo-Signature-V3-Nonce": "n1"}
        async with aiohttp.ClientSession() as s, s.post(url, data=form, headers=head) as r:
            return r.status, await r.text()

    def stream(self, session, url, token=None):
        return session.ws_connect(url, headers={"X-Plivo-Signature-V3": signature(token or self.token, url, "n2"), "X-Plivo-Signature-V3-Nonce": "n2"})

    async def answered(self, placed, says):
        """`says(send_sound, press)` runs once the assistant has begun to speak."""
        _, xml = await self.post(placed["answer_url"], CallUUID="c", To=placed["to"], CallStatus="in-progress")
        url = re.search(r">(ws://[^<]+)</Stream>", xml)[1]
        async with aiohttp.ClientSession() as s, self.stream(s, url) as ws:
            await ws.send_json({"event": "start", "start": {"streamId": "s1", "mediaFormat": {"encoding": "audio/x-mulaw", "sampleRate": 8000}}})

            async def sound(pcm):
                data = to_mulaw(pcm)
                for i in range(0, len(data), 160):
                    await ws.send_json({"event": "media", "media": {"track": "inbound", "payload": base64.b64encode(data[i:i + 160]).decode()}})

            async def press(digit):
                await ws.send_json({"event": "dtmf", "dtmf": {"track": "inbound", "digit": digit}})
            job = None
            async for m in ws:
                e = json.loads(m.data)
                if e["event"] == "playAudio":
                    self.heard.append(base64.b64decode(e["media"]["payload"]))
                    job = job or asyncio.create_task(says(sound, press, ws))
                elif e["event"] == "clearAudio":
                    self.cleared += 1
                elif e["event"] == "checkpoint":
                    await ws.send_json({"event": "playedStream", "name": e["name"]})
            await asyncio.gather(job)
        await self.post(placed["hangup_url"], CallStatus="completed")
        self.closed.set()


class Sound(unittest.TestCase):
    def test_mulaw(self):
        every = np.arange(256, dtype=np.uint8)
        self.assertEqual(sum(a != b for a, b in zip(to_mulaw(FROM_MULAW[every]), every.tobytes())), 1)  # only "minus zero" becomes zero
        self.assertEqual((FROM_MULAW[0], FROM_MULAW[128], FROM_MULAW[255], to_mulaw(np.array([0, 40000, -40000]))), (-32124, 32124, 0, b"\xff\x80\x00"))
        x = np.linspace(-30000, 30000, 5001)
        self.assertLess(np.max(np.abs(FROM_MULAW[np.frombuffer(to_mulaw(x), np.uint8)] - x) / (np.abs(x) + 200)), 0.04)

    def test_rates_in_pieces(self):
        for rate, make, out in [(24000, lambda: Rate(24000, down=3), 8000), (8000, lambda: Rate(16000, up=2), 16000)]:
            whole, r, x = make().feed(tone(1000, 1, rate)), make(), tone(1000, 1, rate)
            cuts = [0, 1, 2, 7, 160, 161, 1003, 5000, len(x)]
            parts = np.concatenate([r.feed(x[a:b]) for a, b in zip(cuts, cuts[1:])])
            self.assertEqual(len(parts), out); np.testing.assert_allclose(parts, whole)
            self.assertAlmostEqual(strength(parts[200:-200], 1000, out), 6000, delta=60)
        self.assertLess(strength(Rate(24000, down=3).feed(tone(6000, 1, 24000))[200:], 2000, 8000), 30)  # high sound must not fold back into speech


class Settings(unittest.TestCase):
    def test_settings(self):
        self.assertIsNone(settings({})); s = settings(GOOD)
        self.assertEqual((s["staff"], s["public"], s["port"]), ((("Asha", "+911000000001"), ("Ravi", "+911000000002")), "https://phone.example.com", 8110))
        for change in [{"PLIVO_AUTH_TOKEN": ""}, {"STAFF_NUMBERS": "+911000000001"}, {"STAFF_NUMBERS": "Asha 1000000001"}, {"STAFF_NUMBERS": "Asha +14155550100"}, {"STAFF_NUMBERS": " , "},
                       {"STAFF_NUMBERS": ",".join(f"P +9110000000{i:02}" for i in range(11))}, {"STAFF_NUMBERS": "Asha +911000000001<+911000000002"}, {"PLIVO_NUMBER": "+14155550100"}, {"PHONE_PUBLIC_URL": "http://a.example"}, {"PHONE_PUBLIC_URL": "https://a.example/x"}]:
            with self.assertRaises(ValueError) as e: settings(GOOD | change)
            self.assertNotRegex(str(e.exception), "made-up|1000000|4155")

    def test_signature_matches_plivos_own_code(self):
        # Both values were made with validate_v3_signature's code in plivo-python.
        self.assertEqual(signature("made-up", "https://a.example/plivo/answer/1", "n", MultiDict(To="+911000000001", CallStatus="busy", Empty="")), "6UA0hOshlU/nljYXZobkt30zCfEOCd0DofSaeZC/RB0=")
        self.assertEqual(signature("made-up", "wss://a.example/plivo/stream/1", "n"), "uRALbQifhgVy4GsxwwzC4RCIQfLDFjWba/W1RiUc9Zg=")


class Calls(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.crm, self.did, self.language, self.words = web.Application(), [], "en", "yes"
        async def calls(_): return web.json_response([{"token": "tok", "client_name": "Demo", "language": self.language, "purpose": "requirements"}])
        async def start(_): self.did.append("start"); return web.json_response({"text": "opening", "language": "en"})
        async def turn(r): self.did.append((await r.json())["text"]); return web.json_response({"text": "bye", "end": True})
        async def key(_): self.did.append("KEY"); return web.json_response({"text": "stopped", "end": True})
        async def end(_): self.did.append("END"); return web.json_response({"ok": True})
        self.crm.add_routes([web.get("/api/voice/bridge/calls", calls)] + [web.post("/api/voice/bridge/tok/" + n, f) for n, f in [("start", start), ("turn", turn), ("key", key), ("end", end)]])
        self.sounds = []
        def hear(audio, lang): self.sounds.append(audio); return self.words
        speaks = lambda text, lang: iter([tone(1000, 0.1, 24000).astype("<i2").tobytes()] * (30 if text == "opening" and self.long else 3))
        self.long, self.company, self.servers = False, Company(), []
        urls = [str((await self.serve(a)).make_url("")).rstrip("/") for a in (self.crm, worker.hear_app(hear), worker.speak_app(speaks), self.company.app)]
        with socket.socket() as s: s.bind(("127.0.0.1", 0)); port = s.getsockname()[1]
        config = settings(GOOD) | {"public": f"http://127.0.0.1:{port}", "port": port}
        real = Telephone.closed
        self.closed = None
        Telephone.closed = lambda _: self.closed
        self.addCleanup(setattr, Telephone, "closed", real)
        self.page = await self.serve(server.build(urls[0], "s", urls[1], urls[2], ("en", "ta"), 1, "", "", config, urls[3]))
        self.web = aiohttp.ClientSession(); self.outside = config["public"]

    async def serve(self, app):
        s = TestServer(app); await s.start_server(); self.servers.append(s); return s

    async def asyncTearDown(self):
        await self.web.close()
        for s in reversed(self.servers): await s.close()
        for j in self.company.jobs: j.cancel()

    async def get(self, path):
        async with self.web.get(self.page.make_url(path)) as r: return await r.json()

    async def ring(self, staff=0, **more):
        call = (await self.get("/calls"))["calls"][0]["id"]
        async with self.web.post(self.page.make_url("/ring"), json={"call": call, "staff": staff} | more) as r: return r.status, await r.json()

    async def over(self):
        async with asyncio.timeout(8):
            while (now := await self.get("/ring"))["state"] != "ended": await asyncio.sleep(0.02)
        return now

    async def test_a_spoken_call(self):
        async def says(sound, press, ws):
            await asyncio.sleep(0.5)
            await sound(np.concatenate([np.zeros(4000), tone(440, 0.6, 8000), np.zeros(8000)]))
        self.company.does = lambda placed: self.company.answered(placed, says)
        status, _ = await self.ring(1); self.assertEqual(status, 200)
        now = await self.over(); await asyncio.wait_for(self.company.closed.wait(), 5)
        placed = self.company.placed[0]
        self.assertEqual((placed["to"], placed["from"], len(self.company.placed)), ("+911000000002", "+911000000009", 1))
        self.assertEqual((self.did, [m["text"] for m in now["said"]], now["why"]), (["start", "yes", "END"], ["opening", "yes", "bye"], "The call ended."))
        self.assertAlmostEqual(strength(np.frombuffer(self.sounds[0], "<i2")[8000:12000], 440, 16000), 6000, delta=700)  # the client's voice arrives whole and at the right speed
        played = FROM_MULAW[np.frombuffer(b"".join(self.company.heard), np.uint8)]
        self.assertEqual(len(played), 4800); self.assertAlmostEqual(strength(played[200:2000], 1000, 8000), 6000, delta=200)

    async def test_key_9_on_the_phone(self):
        self.long = True
        async def says(sound, press, ws): await press("5"); await press("9")
        self.company.does = lambda placed: self.company.answered(placed, says)
        await self.ring(); now = await self.over()
        self.assertEqual((self.did, self.company.cleared, now["said"][-1]["text"]), (["start", "KEY", "END"], 1, "stopped"))

    async def test_nine_then_hanging_up_at_once_is_saved(self):
        self.long = True
        async def says(sound, press, ws): await press("9"); await ws.close()
        self.company.does = lambda placed: self.company.answered(placed, says)
        await self.ring(); await self.over()
        async with asyncio.timeout(5):
            while self.did != ["start", "KEY", "END"]: await asyncio.sleep(0.02)

    async def test_not_connected(self):
        for status, why in [("busy", "busy"), ("no-answer", "Nobody"), ("failed", "could not connect"), ("odd<b>", "before it was connected")]:
            async def does(placed): await asyncio.sleep(0.05); await self.company.post(placed["hangup_url"], CallStatus=status)
            self.company.does = does
            self.assertEqual((await self.ring())[1]["state"], "ringing"); self.assertIn(why, (await self.over())["why"])
            await asyncio.sleep(0.05)
        self.assertEqual(self.did, [])  # the practice call is still waiting and can be tried again
        self.company.status = 400
        with self.assertLogs("telephone", "ERROR"): self.assertIn("code 400", (await self.ring())[1]["why"])

    async def test_only_staff_and_only_one_at_a_time(self):
        for staff in (2, -1, True, "0", "+911111111111", None): self.assertEqual((await self.ring(staff))[0], 409)
        self.assertEqual((await self.ring(0, call="nope"))[0], 409); self.language = "hi"; self.assertEqual((await self.ring())[0], 409); self.language = "en"
        self.closed = "closed"; self.assertEqual((await self.ring())[1], {"error": "closed"}); self.closed = None
        self.assertEqual(self.company.placed, [])
        self.assertEqual((await self.ring(0, to="+911111111111"))[0], 200); self.assertEqual(self.company.placed[0]["to"], "+911000000001")
        self.assertIn("in progress", (await self.ring())[1]["error"]); text = json.dumps(await self.get("/calls")); self.assertNotIn("10000", text); self.assertIn('"ends": "01"', text)
        async with self.web.post(self.page.make_url("/ring/stop")) as r: self.assertIn("You cancelled", (await r.json())["why"])
        self.assertEqual(self.company.cancelled, ["req-1"])
        late = await self.company.post(self.company.placed[0]["answer_url"]); self.assertEqual(late[0], 200); self.assertNotIn("Stream", late[1])
        async with self.web.post(self.page.make_url("/ring"), json={}, headers={"Origin": "http://evil.test"}) as r: self.assertEqual(r.status, 403)

    async def test_strangers_are_refused(self):
        await self.ring(); placed = self.company.placed[0]
        with self.assertLogs("telephone", "ERROR"):
            self.assertEqual((await self.company.post(placed["answer_url"], "wrong"))[0], 403)
            self.assertEqual((await self.company.post(placed["hangup_url"], "wrong", CallStatus="busy"))[0], 403)
            async with self.web.post(placed["answer_url"]) as r: self.assertEqual(r.status, 403)
            with self.assertRaises(aiohttp.WSServerHandshakeError):
                await self.company.stream(self.web, placed["answer_url"].replace("http", "ws").replace("answer", "stream"), "wrong")
        self.assertEqual((await self.company.post(self.outside + "/plivo/answer/abc"))[0], 403)
        for path in ("/", "/calls", "/phone", "/ring"):  # the test phone cannot be reached from outside
            async with self.web.get(self.outside + path) as r: self.assertEqual(r.status, 404)
        self.assertEqual((await self.get("/ring"))["state"], "ringing")

    async def test_no_report_and_bad_sound(self):
        config = settings(GOOD); api = str(self.servers[3].make_url("")).rstrip("/")
        t = Telephone(self.web, config, None, api, patience=0.2); r = await t.dial(0, "tok"); await asyncio.wait_for(t.wait(r), 3)
        self.assertEqual((r.why, self.company.cancelled), ("No answer was reported.", ["req-1"]))
        await self.ring(); placed = self.company.placed[-1]; url = placed["answer_url"].replace("http", "ws").replace("answer", "stream")
        with self.assertLogs("telephone", "ERROR"):
            async with self.company.stream(self.web, url) as ws:
                await ws.send_json({"event": "start", "start": {"streamId": "s", "mediaFormat": {"encoding": "audio/x-l16", "sampleRate": 8000}}}); await ws.receive()
        self.assertIn("no sound", (await self.over())["why"])
        with self.assertRaises(aiohttp.WSServerHandshakeError): await self.company.stream(self.web, url)  # an address works once


class Hours(unittest.TestCase):
    def test_hours(self):
        for hour, open_ in [(8, False), (9, True), (20, True), (21, False)]:
            t = Telephone(None, settings(GOOD), None, now=lambda: datetime.datetime(2026, 12, 29, hour, 59, tzinfo=telephone.INDIA)); self.assertEqual(t.closed() is None, open_)


class Off(unittest.IsolatedAsyncioTestCase):
    async def test_off_without_settings(self):
        async with TestServer(server.build("http://127.0.0.1:9", "s")) as s, aiohttp.ClientSession() as c, c.post(s.make_url("/ring"), json={"call": "x", "staff": 0}) as r:
            self.assertEqual((r.status, (await r.json())["error"]), (409, "The phone line is not set up."))


if __name__ == "__main__":
    unittest.main()
