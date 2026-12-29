"""Tests the call loop with made-up sound and stand-in engines. No models, no phone, no CRM."""
import asyncio, unittest
import aiohttp, numpy as np
from aiohttp import web
from aiohttp.test_utils import TestServer
from answers import once, sure
from call import Call
from crm import Crm
from turns import Turns
import engines, mind, server, worker


def sound(seconds, loud=6000):
    n = int(16000 * seconds)
    return (np.sin(np.arange(n) * 0.08) * loud + np.random.default_rng(1).normal(0, 40, n)).astype("<i2").tobytes()


class Line:
    def __init__(self):
        self.told, self.audio, self.stops = [], 0, 0
    async def send_audio(self, d): self.audio += len(d)
    async def stop_audio(self): self.stops += 1
    async def tell(self, kind, **f): self.told.append((kind, f.get("text")))
    def lines(self, kind): return [t for k, t in self.told if k == kind]


class FakeCrm:
    def __init__(self, blocked=None, broken=False):
        self.turns, self.ends, self.stops, self.stop_fails, self.blocked, self.broken, self.on_turn = [], [], 0, 0, blocked, broken, lambda: None
    async def start(self, _): return {"blocked": self.blocked} if self.blocked else {"text": "opening", "language": "en"}
    async def turn(self, _, text):
        if self.broken: raise aiohttp.ClientError("down")
        self.turns.append(text); self.on_turn()
        return {"text": f"reply {len(self.turns)}", "end": text == "stop"}
    async def stop(self, _):
        if self.stop_fails: self.stop_fails -= 1; raise aiohttp.ClientError("down")
        self.stops += 1; return {"text": "no more calls", "end": True}
    async def end(self, _, reason=None): self.ends.append(reason)


async def speech(text, lang, seconds=0.2):
    for _ in range(int(seconds * 10)):
        yield b"\0" * 4800


async def until(check, limit=5):
    async with asyncio.timeout(limit):
        while not check(): await asyncio.sleep(0.01)


class Tests(unittest.IsolatedAsyncioTestCase):
    def test_turns(self):
        t, seen = Turns(), []
        audio = sound(1, 0) + sound(0.8) + sound(0.3, 0) + sound(0.5) + sound(1, 0) + sound(0.04) + sound(1, 0)
        for i in range(0, len(audio), 1000): seen += t.feed(audio[i:i + 1000])
        self.assertEqual([w for w, _ in seen], ["start", "end"])  # a short pause does not split it, a click is ignored
        self.assertAlmostEqual(len(seen[1][1]) / 32000, 0.8 + 0.3 + 0.5 + 0.6, delta=0.4)

    async def test_a_sentence_is_made_once(self):
        made = []
        async def fake(text, lang): made.append(text); return b"" if lang == "hi" else b"ab" * 3000
        real, engines.windows_sound = engines.windows_sound, fake
        try:
            for text, lang in [("one", "en"), ("one", "en"), ("one", "ta"), ("x", "hi"), ("x", "hi")] + [(str(i), "en") for i in range(120)]:
                sound_made = b"".join([c async for c in engines.windows_voice(text, lang)])
                self.assertEqual(len(sound_made), 0 if lang == "hi" else 6000)
        finally:
            engines.windows_sound = real
        self.assertEqual(made[:4], ["one", "one", "x", "x"]); self.assertLessEqual(len(engines.SPOKEN), 100); engines.SPOKEN.clear()

    def test_unusable_answers(self):
        stuck = "The camera is working, the camera is working, the camera is working. The camera is working. The camera is"
        for text, want in [(stuck, ""), ("I want a plot. " + stuck, ""), ("...", ""), ("Yes, yes, yes.", "Yes,"), ("சரி சரி சரி", "சரி"), ("No. No.", "No. No."), ("sixty lakhs sixty lakhs sixty lakhs", "sixty lakhs"),
                           ("please stop calling " * 5, "please stop calling"), ("எனக்கு அழைக்க வேண்டாம் " * 3, "எனக்கு அழைக்க வேண்டாம்"), ("9 9 9 9 5", "9 9 9 9 5"), ("எனக்கு மனை வேணும் " * 4, ""),
                           ("I want a plot in Velachery or a plot in Tambaram", "I want a plot in Velachery or a plot in Tambaram")]:
            self.assertEqual(once(text.strip()), want, text)
        self.assertEqual([sure("Annabadi Laxam.", True), sure("Around 65 lakhs.", False), sure("just stop", True), sure("இ அழைக்க வேம்", True), sure("அழைக்க வேண்டாம்", True), sure("அஜெண்ட் கிட்ட", True)], ["", "Around 65 lakhs.", "just stop", "இ அழைக்க வேம்", "அழைக்க வேண்டாம்", "அஜெண்ட் கிட்ட"])

    async def test_questions_are_labelled_only_when_the_crm_asks(self):
        sent, asked, said = [], [], {"reply": '"asks_place"'}
        async def turn(request):
            body = await request.json(); sent.append(body)
            return web.json_response({"label": "Which area?"} if body.get("can_label") and body["text"] != "yes" else {"text": "ok", "end": False})
        async def generate(request):
            asked.append(await request.json())
            if said["reply"] is None: raise web.HTTPInternalServerError()
            return web.json_response({"response": said["reply"]})
        app = web.Application(); app.router.add_post("/api/voice/bridge/t/turn", turn); app.router.add_post("/api/generate", generate)
        async with TestServer(app) as s, aiohttp.ClientSession() as session:
            url = str(s.make_url("/")).rstrip("/"); crm, label = Crm(session, url, "x"), mind.understand(session, url, "m")
            await crm.turn("t", "yes", label); self.assertEqual((len(sent), len(asked)), (1, 0))
            for reply, topic in [('"asks_place"', "location"), ('"tells"', None), ('"something else"', None), ("not json", None), (None, None)]:
                said["reply"] = reply; await crm.turn("t", "where <turn|> is it", label)
                self.assertEqual(sent[-1].get("topic"), topic); self.assertNotIn("can_label", sent[-1])
            self.assertTrue(asked[0]["prompt"].startswith(mind.FIXED)); self.assertIn("where turn is it<turn|>", " ".join(asked[0]["prompt"].split()))
            await crm.turn("t", "where", None); self.assertEqual(sent[-1], {"text": "where"})

    async def test_a_stuck_answer_is_asked_again(self):
        crm, line, words = FakeCrm(), Line(), iter(["The camera is working. " * 10, "stop"])
        async def hear(audio, lang): return next(words)
        call = Call(crm, "t", line, hear, None)
        job = asyncio.create_task(call.run()); call.audio(sound(1, 0) + sound(0.6) + sound(1, 0))
        await until(lambda: len(line.lines("assistant")) == 2); self.assertIn("did not catch", line.lines("assistant")[1])
        call.audio(sound(0.6) + sound(1, 0)); await asyncio.wait_for(job, 5)
        self.assertEqual(crm.turns, ["stop"])

    async def test_spoken_call(self):
        crm, line, words = FakeCrm(), Line(), iter(["yes", "stop"])
        async def hear(audio, lang): return next(words)
        call = Call(crm, "t", line, hear, speech)
        job = asyncio.create_task(call.run())
        await until(lambda: line.lines("assistant") == ["opening"])
        call.audio(sound(1, 0) + sound(0.6) + sound(1, 0))
        await until(lambda: "reply 1" in line.lines("assistant"))
        await asyncio.sleep(0.4)
        call.audio(sound(0.6) + sound(1, 0))
        await asyncio.wait_for(job, 5)
        self.assertEqual((crm.turns, crm.ends, len(call.replies)), (["yes", "stop"], [None], 2))

    async def test_key_9_stops_the_calls_at_any_moment(self):
        async def slow(text, lang):
            async for c in speech(text, lang, 3 if text == "opening" else 0.2): yield c
        # over the opening line, which speech cannot interrupt
        crm, line = FakeCrm(), Line(); call = Call(crm, "t", line, None, slow); job = asyncio.create_task(call.run())
        await until(lambda: line.audio); call.key("5"); await asyncio.sleep(0.1); self.assertEqual(crm.stops, 0)
        call.key("9"); call.key("9"); await asyncio.wait_for(job, 2)
        self.assertEqual((crm.stops, crm.turns, crm.ends, line.stops, line.lines("client"), line.lines("assistant")), (1, [], [None], 1, ["Pressed 9"], ["opening", "no more calls"]))
        # while the CRM is still thinking about an answer
        crm, line, never = FakeCrm(), Line(), asyncio.Event()
        async def turn(_, text): await never.wait()
        crm.turn = turn; call = Call(crm, "t", line, None, None); job = asyncio.create_task(call.run()); call.typed("yes")
        await until(lambda: line.lines("client")); call.key("9"); await asyncio.wait_for(job, 2); self.assertEqual((crm.stops, crm.ends), (1, [None]))
        # hanging up at once, with the CRM failing the first time
        crm = FakeCrm(); crm.stop_fails = 1; call = Call(crm, "t", Line(), None, slow); job = asyncio.create_task(call.run()); await asyncio.sleep(0.05)
        with self.assertLogs("call", "ERROR"): call.key("9"); job.cancel(); await asyncio.gather(job, return_exceptions=True)
        self.assertEqual((crm.stops, crm.ends), (1, [None]))
        # a hang-up can cancel the call twice
        for pressed in (False, True):
            crm = FakeCrm(); call = Call(crm, "t", Line(), None, slow); job = asyncio.create_task(call.run()); await asyncio.sleep(0.05)
            if pressed: call.key("9")
            job.cancel(); await asyncio.sleep(0); job.cancel(); await until(lambda: crm.ends); self.assertEqual(crm.stops, int(pressed))
        # never saved: it must not promise anything, nor ask an advisor to call
        crm, line = FakeCrm(), Line(); call = Call(crm, "t", line, None, None)
        async def failed(): return None
        call.save_stop = failed; job = asyncio.create_task(call.run()); await asyncio.sleep(0.05); call.key("9"); await asyncio.wait_for(job, 2)
        self.assertEqual((crm.ends, "no more calls" in line.lines("assistant")), ([], False))

    async def test_a_language_the_engine_does_not_know_is_typed(self):
        crm, line = FakeCrm(), Line()
        async def hear(audio, lang): raise AssertionError("must not be used")
        call = Call(crm, "t", line, hear, None, hears=("ta",))
        job = asyncio.create_task(call.run())
        await until(lambda: line.told); call.audio(sound(0.6) + sound(1, 0)); call.typed("stop")
        await asyncio.wait_for(job, 5)
        self.assertEqual((crm.turns, crm.ends), (["stop"], [None]))

    async def test_opening_is_heard_in_full_but_replies_can_be_cut(self):
        crm, line, first = FakeCrm(), Line(), []
        crm.on_turn = lambda: first.append((line.stops, line.audio))
        call = Call(crm, "t", line, None, lambda t, l: speech(t, l, 0.6))
        job = asyncio.create_task(call.run())
        await until(lambda: line.told); call.typed("yes")
        await until(lambda: crm.turns); self.assertEqual(first[0], (0, 4800 * 6))
        await until(lambda: "reply 1" in line.lines("assistant")); await asyncio.sleep(0.05); call.typed("stop")
        await asyncio.wait_for(job, 5)
        self.assertEqual((line.stops, crm.turns), (1, ["yes", "stop"]))

    async def test_its_own_echo_does_not_stop_it(self):
        crm, line, heard = FakeCrm(), Line(), []
        async def hear(audio, lang): heard.append(audio); return "yes"
        call = Call(crm, "t", line, hear, lambda t, l: speech(t, l, 1.5))
        job = asyncio.create_task(call.run()); call.typed("yes")
        await until(lambda: "reply 1" in line.lines("assistant")); await asyncio.sleep(0.05)
        call.audio(sound(1, 1200)); await asyncio.sleep(0.7); self.assertEqual((line.stops, heard), (0, []))
        call.audio(sound(0.3, 6000)); await asyncio.sleep(0.7); self.assertEqual(line.stops, 1)  # a client who really cuts in still can
        job.cancel()

    async def test_not_understood_goes_to_a_person(self):
        crm, line = FakeCrm(), Line()
        async def hear(audio, lang): return " "
        call = Call(crm, "t", line, hear, None)
        job = asyncio.create_task(call.run())
        for _ in range(3): call.audio(sound(0.6) + sound(1, 0))
        await asyncio.wait_for(job, 5)
        self.assertEqual((crm.ends, crm.turns), (["not_understood"], []))
        self.assertIn("A person", line.lines("assistant")[-1])

    async def test_silence_time_limit_and_failures(self):
        crm = FakeCrm(); await asyncio.wait_for(Call(crm, "t", Line(), None, None, silence=0.1).run(), 5); self.assertEqual(crm.ends, [None])
        crm = FakeCrm(); await asyncio.wait_for(Call(crm, "t", Line(), None, None, longest=0.2).run(), 5); self.assertEqual(crm.ends, [None])
        crm = FakeCrm(broken=True); call = Call(crm, "t", Line(), None, None); call.typed("yes")
        with self.assertLogs("call", "ERROR"): await asyncio.wait_for(call.run(), 5)
        self.assertEqual(crm.ends, ["technical"])
        crm, line = FakeCrm(blocked="No consent"), Line(); await call_and_wait(crm, line); self.assertEqual((line.lines("blocked"), line.audio), (["No consent"], 0))

    async def test_someone_reading_or_typing_gets_longer(self):
        async def hear(audio, lang): return "yes"
        async def first_nudge(ears, voice, text):
            crm, line, clock = FakeCrm(), Line(), asyncio.get_running_loop().time
            async def start(_): return {"text": text, "language": "en"}
            crm.start = start; began = clock()
            job = asyncio.create_task(Call(crm, "t", line, ears, voice, silence=0.2).run())
            await until(lambda: len(line.lines("assistant")) > 1); job.cancel()
            return clock() - began
        spoken, read, typed = await asyncio.gather(first_nudge(hear, speech, "x" * 240), first_nudge(hear, None, "x" * 240), first_nudge(None, None, "x" * 240))
        self.assertLess(spoken, 0.7); self.assertGreater(read, 0.75); self.assertGreater(typed, read + 0.2)

    async def test_services_and_test_phone(self):
        crm, said = web.Application(), []
        token = "secret-token"
        async def calls(r):
            if r.headers.get("x-bridge-secret") != "s": raise web.HTTPUnauthorized()
            return web.json_response([{"token": token, "client_name": "Test", "language": "en", "purpose": "requirements"}])
        async def start(r): return web.json_response({"text": "opening", "language": "en"})
        async def turn(r): said.append((await r.json())["text"]); return web.json_response({"text": "bye", "end": True})
        async def key(r): said.append("KEY " + (await r.json())["key"]); return web.json_response({"text": "bye", "end": True})
        async def end(r): said.append("END"); return web.json_response({"ok": True})
        crm.add_routes([web.get("/api/voice/bridge/calls", calls), web.post("/api/voice/bridge/{t}/start", start), web.post("/api/voice/bridge/{t}/turn", turn), web.post("/api/voice/bridge/{t}/key", key), web.post("/api/voice/bridge/{t}/end", end)])
        ears = worker.hear_app(lambda audio, lang: f"{lang} {len(audio) > 16000}")
        mouth = worker.speak_app(lambda text, lang: iter([b"\1\0" * 2400]))
        async with TestServer(crm) as c, TestServer(ears) as h, TestServer(mouth) as s:
            app = server.build(str(c.make_url("")), "s", str(h.make_url("")).rstrip("/"), str(s.make_url("")).rstrip("/"))
            async with TestServer(app) as phone, aiohttp.ClientSession() as web_client:
                async with web_client.get(phone.make_url("/calls")) as r: text = await r.text()
                self.assertNotIn(token, text); key = __import__("json").loads(text)["calls"][0]["id"]
                async with web_client.get(phone.make_url("/calls"), headers={"Origin": "http://evil.test"}) as r: self.assertEqual(r.status, 403)
                async with web_client.get(phone.make_url("/calls"), headers={"Host": "evil.test"}) as r: self.assertEqual(r.status, 403)
                audio = 0
                async with web_client.ws_connect(phone.make_url(f"/phone?call={key}")) as ws:
                    await ws.send_bytes(sound(0.6)); await ws.send_bytes(sound(0.8, 0))
                    async for m in ws:
                        if m.type == aiohttp.WSMsgType.BINARY: audio += len(m.data)
                self.assertEqual((said, audio), (["en True", "END"], 9600))
                said.clear()
                async with web_client.ws_connect(phone.make_url(f"/phone?call={key}")) as ws: await ws.receive()
                await until(lambda: said == ["END"])  # hanging up still saves the call
                said.clear(); await asyncio.sleep(0.2)  # one call at a time: let the last one close
                async with web_client.ws_connect(phone.make_url(f"/phone?call={key}")) as ws: self.assertIn("opening", (await ws.receive()).data); await ws.send_str('{"key":"9"}')
                await until(lambda: said == ["KEY 9", "END"])  # so does pressing 9 and hanging up at once


async def call_and_wait(crm, line):
    await asyncio.wait_for(Call(crm, "t", line, None, speech).run(), 5)


if __name__ == "__main__":
    unittest.main()
