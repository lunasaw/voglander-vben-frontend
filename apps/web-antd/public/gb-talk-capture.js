/* Browser-side PCM downsampler. The output remains silent; no local monitoring. */
class TalkCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.reset();
    this.active = false;
    this.port.onmessage = ({ data }) => {
      this.active = data === true;
      this.reset();
    };
  }

  reset() {
    this.phase = 0;
    this.weighted = 0;
    this.weight = 0;
    this.frame = new DataView(new ArrayBuffer(1600));
    this.samples = 0;
  }

  process(inputs) {
    const channel = inputs[0]?.[0];
    if (!this.active || !channel) return true;
    const ratio = sampleRate / 8000;
    for (const sample of channel) {
      // Box-filter each output interval, with fractional boundaries at e.g. 44.1 kHz.
      const part = Math.min(1, ratio - this.phase);
      this.phase += part;
      this.weighted += sample * part;
      this.weight += part;
      if (this.phase + 1e-7 >= ratio) {
        const scaled = Math.max(-1, Math.min(1, this.weighted / this.weight));
        this.frame.setInt16(this.samples++ * 2, Math.round(scaled * (scaled < 0 ? 32768 : 32767)), true);
        this.phase = this.weight = Math.max(0, 1 - part);
        this.weighted = sample * this.weight;
        if (this.samples === 800) {
          const buffer = this.frame.buffer;
          this.port.postMessage(buffer, [buffer]);
          this.frame = new DataView(new ArrayBuffer(1600));
          this.samples = 0;
        }
      }
    }
    return true;
  }
}

registerProcessor('gb-talk-capture', TalkCapture);
