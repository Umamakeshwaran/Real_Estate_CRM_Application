// Sends the microphone as 16 kHz, 16-bit sound, 40 ms at a time.
registerProcessor('mic', class extends AudioWorkletProcessor {
  constructor() { super(); this.out = new Int16Array(640); this.n = 0; }
  process([input]) {
    for (const v of input[0] ?? []) {
      this.out[this.n++] = Math.max(-1, Math.min(1, v)) * 32767;
      if (this.n === this.out.length) { this.port.postMessage(this.out.slice().buffer); this.n = 0; }
    }
    return true;
  }
});
