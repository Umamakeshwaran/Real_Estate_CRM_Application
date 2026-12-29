"""Decides when the client starts and stops talking. Audio is 16 kHz, 16-bit, one channel."""
import collections
import numpy as np

RATE = 16000
FRAME_MS = 20
FRAME = RATE * FRAME_MS // 1000 * 2  # bytes


class Turns:
    """Compares loudness with the background. Good enough for a quiet room; noisy calls will need a trained detector."""

    def __init__(self, start_ms=100, stop_ms=600, keep_ms=300, longest_ms=15000, floor=60.0):
        self.start, self.stop, self.longest = start_ms // FRAME_MS, stop_ms // FRAME_MS, longest_ms // FRAME_MS
        self.before = collections.deque(maxlen=keep_ms // FRAME_MS + self.start)
        self.noise, self.rest, self.said = floor, b"", None
        self.loud = self.quiet = 0
        self.guard = False  # True while the assistant speaks: its own voice can come back through the microphone

    def feed(self, audio):
        """Yields ("start", None) when the client begins and ("end", audio) when they finish."""
        data = self.rest + audio
        cut = len(data) - len(data) % FRAME
        self.rest = data[cut:]
        for i in range(0, cut, FRAME):
            frame = data[i:i + FRAME]
            level = float(np.sqrt(np.mean(np.frombuffer(frame, "<i2").astype(np.float32) ** 2)))
            voiced = level > (max(1500.0, self.noise * 3) if self.guard else max(250.0, self.noise * 3))
            if self.said is None:
                # Follow the background down quickly and up slowly, so speech does not raise it.
                self.noise += (level - self.noise) * (0.2 if level < self.noise else 0.02 if not voiced else 0.002)
                self.before.append(frame)
                self.loud = self.loud + 1 if voiced else 0
                if self.loud >= self.start:
                    self.said, self.quiet = list(self.before), 0
                    self.before.clear()
                    yield "start", None
            else:
                self.said.append(frame)
                self.quiet = 0 if voiced else self.quiet + 1
                if self.quiet >= self.stop or len(self.said) >= self.longest:
                    said, self.said, self.loud = b"".join(self.said), None, 0
                    yield "end", said
