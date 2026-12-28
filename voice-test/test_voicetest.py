"""python -m unittest test_voicetest   (needs ffmpeg; no models, no graphics card, no internet)"""
import contextlib, io, json, tempfile, threading, unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import voicetest as v


class Scoring(unittest.TestCase):
    def test_keeps_vowel_signs_and_reads_numbers(self):
        self.assertEqual(v.normal("கோடி, லட்சம்!"), "கோடி லட்சம்")
        self.assertEqual(v.normal("६२,००,००० at 10:30."), "6200000 at 10.30")

    def test_error_rate(self):
        self.assertEqual(v.error_rate("a b c d", "a x c"), 0.5)
        self.assertEqual(v.error_rate("Stop.", "stop"), 0)

    def test_word_edges(self):
        self.assertFalse(v.has_word("sixty 600", "60"))
        self.assertTrue(v.has_word("வேளச்சேரியில வீடு", "வேளச்சேரி"))
        self.assertTrue(v.has_word("at 10:30", "10.30"))

    def test_every_script_line_passes_its_own_check(self):
        for p in v.PHRASES:
            if "text" in p:
                self.assertTrue(v.key_words_ok(p, p["text"]), p["id"])

    def test_facts(self):
        p = v.BY_ID["en05"]
        good = {"budget_rupees": None, "day": "Saturday", "time": "10:30", "intent": "answer"}
        self.assertTrue(v.facts_ok(p, good))
        for wrong in ({"day": "sun"}, {"time": "22:30"}, {"budget_rupees": 500000}, {"intent": "stop"}, {"budget_rupees": "lots"}):
            self.assertFalse(v.facts_ok(p, {**good, **wrong}), wrong)
        self.assertFalse(v.facts_ok(p, None))

    def test_thinking_is_removed(self):
        self.assertEqual(v.read_json(v.spoken('<think>{"a":0}</think> ```{"a":1}```')), {"a": 1})
        self.assertEqual(v.spoken("<think>still going"), "")


class FakeModel(BaseHTTPRequestHandler):
    """Understands perfectly, except that it invents a price for one question."""
    def do_POST(self):
        msgs = json.loads(self.rfile.read(int(self.headers["Content-Length"])))["messages"]
        said = msgs[1]["content"]
        if msgs[0]["content"] == v.EXTRACT:
            f = next((p["facts"] for p in v.PHRASES if said in (p.get("text"), p.get("own"))), {})
            text = json.dumps({"budget_rupees": f.get("budget"), "place": (f.get("place") or [None])[0], "day": f.get("day"), "time": f.get("time"), "intent": f.get("intent", "answer")})
        else:
            text = "Only 55 lakh for you." if "discount" in said else "It is 62 lakh. An advisor will call."
        self.send_response(200)
        self.end_headers()
        for i in range(0, len(text), 9):
            self.wfile.write(b"data: " + json.dumps({"choices": [{"delta": {"content": text[i:i + 9]}}]}).encode() + b"\n\n")
        self.wfile.write(b"data: [DONE]\n\n")

    def log_message(self, *_):
        pass


class WholeRun(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        for name, value in {"RECORDINGS": root / "recordings", "WORK": root / "work", "RESULTS": root / "results"}.items():
            self.addCleanup(setattr, v, name, getattr(v, name))
            setattr(v, name, value)
        self.addCleanup(setattr, v, "HERE", v.HERE)
        self.speaker = root / "recordings" / "p1"
        self.speaker.mkdir(parents=True)
        self.root = root

    def quiet(self, fn, *args):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = fn(*args)
        return code, out.getvalue()

    def tone(self, name, secs=2, volume=0.5):
        v.ffmpeg("-f", "lavfi", "-i", f"sine=frequency=440:duration={secs}", "-af", f"volume={volume}", self.speaker / name)

    def test_check_finds_problems(self):
        self.tone("ta01.m4a")
        self.tone("en05.mp3", secs=0.3)
        self.tone("hi02.wav", volume=0.0001)
        self.tone("recording 7.wav")
        (self.speaker / "ta02.m4a").write_bytes(b"not audio")
        here, v.HERE = v.HERE, self.root
        code, out = self.quiet(v.cmd_check, None)
        v.HERE = here
        self.assertEqual(code, 1)
        for expected in ("0.3 seconds", "too quiet", "not a line number", "cannot be read"):
            self.assertIn(expected, out)
        self.assertNotIn("ta01.m4a", out)

    def test_recordings_to_report(self):
        for i in ("ta01", "ta02", "ta08", "ta09", "en02", "en08"):
            self.tone(i + ".wav")
        # Speech model that hears everything except one Tamil budget on the phone.
        hear = lambda path, lang: "ஏதோ சத்தம்" if path.stem == "ta02" and "phone" in str(path) else v.BY_ID[path.stem]["text"]
        old = v.ENGINES["whisper"]
        self.addCleanup(v.ENGINES.__setitem__, "whisper", old)
        v.ENGINES["whisper"] = (lambda: hear, old[1])
        server = HTTPServer(("127.0.0.1", 0), FakeModel)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        url = f"http://127.0.0.1:{server.server_port}"

        self.quiet(v.main, ["stt", "--engine", "whisper"])
        self.quiet(v.cmd_tts, None, lambda: lambda text, lang, voice: iter([b"\0\0" * 12000] * 2))
        self.quiet(v.main, ["llm", "--name", "fake", "--url", url])
        self.quiet(v.main, ["report"])
        report = (v.RESULTS / "REPORT.md").read_text("utf-8")
        line = lambda start: next(x for x in report.splitlines() if x.startswith(start))
        self.assertIn("50% (1/2)", line("| Tamil | whisper | fake"))
        self.assertTrue(line("| Tamil | whisper | fake").endswith("Fail |"))
        self.assertTrue(line("| English | whisper | fake").endswith("Pass |"))
        self.assertTrue(line("| Hindi |").endswith("Not complete |"))
        self.assertIn("Number not in facts: 55", report)
        self.assertIn("p1/ta02", report)
        # Phone copies really are narrow band and the right format.
        import wave
        with wave.open(str(v.WORK / "phone" / "p1" / "ta01.wav")) as w:
            self.assertEqual((w.getframerate(), w.getnchannels(), w.getsampwidth()), (16000, 1, 2))

    def test_scores_are_never_overwritten(self):
        v.RESULTS.mkdir()
        sheet = v.RESULTS / "listen.csv"
        sheet.write_text("language,voice,listener,score 1 to 5,comment\nta,Kayal,a,5,\nta,Kayal,b,4,\n", "utf-8")
        self.quiet(v.cmd_tts, None, lambda: lambda text, lang, voice: iter([b"\0\0" * 24000]))
        self.quiet(v.main, ["report"])
        self.assertIn("4.5 (2)", (v.RESULTS / "REPORT.md").read_text("utf-8"))


if __name__ == "__main__":
    unittest.main()
