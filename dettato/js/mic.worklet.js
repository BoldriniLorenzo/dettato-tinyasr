// Dal ritmo del microfono (di solito 48 kHz) ai 16 kHz mono che il modello si aspetta.
// Sinc finestrata: taglia tutto ciò che a 16 kHz diventerebbe disturbo udibile.
const OUT_RATE = 16000;
const BLOCK = 640;      // 40 ms, il passo del motore
const LOBES = 14;       // qualità del filtro
const PHASES = 64;      // precisione della tabella

class MicProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / OUT_RATE;
    const cut = Math.min(1, 1 / this.ratio) * 0.92;
    this.half = Math.ceil(LOBES / cut);
    this.kernel = new Float32Array(this.half * PHASES + 2);
    for (let i = 0; i < this.half * PHASES; i++) {
      const d = i / PHASES, a = Math.PI * cut * d;
      const hann = 0.5 + 0.5 * Math.cos((Math.PI * d) / this.half);
      this.kernel[i] = (a === 0 ? 1 : Math.sin(a) / a) * hann * cut;
    }
    this.input = new Float32Array(this.half * 2 + 8192);
    this.filled = this.half;  // silenzio prima del primo campione
    this.at = this.half;      // posizione del prossimo campione in uscita
    this.block = new Float32Array(BLOCK);
    this.used = 0;
    this.port.onmessage = () => { this.send(); this.port.postMessage("flushed"); };
  }

  send() {
    if (!this.used) return;
    const pcm = this.block.slice(0, this.used);
    this.used = 0;
    this.port.postMessage(pcm, [pcm.buffer]);
  }

  put(v) {
    this.block[this.used++] = v;
    if (this.used === BLOCK) this.send();
  }

  process([input]) {
    const x = input[0];
    if (!x) return true;
    if (this.ratio === 1) { for (const v of x) this.put(v); return true; }

    if (this.filled + x.length > this.input.length) {
      const old = Math.floor(this.at) - this.half;
      this.input.copyWithin(0, old, this.filled);
      this.filled -= old;
      this.at -= old;
    }
    this.input.set(x, this.filled);
    this.filled += x.length;

    while (this.at + this.half < this.filled) {
      let sum = 0;
      const from = Math.ceil(this.at - this.half), to = Math.floor(this.at + this.half);
      for (let k = from; k <= to; k++) {
        const d = Math.abs(k - this.at) * PHASES, i = d | 0, f = d - i;
        sum += this.input[k] * (this.kernel[i] + (this.kernel[i + 1] - this.kernel[i]) * f);
      }
      this.put(sum);
      this.at += this.ratio;
    }
    return true;
  }
}

registerProcessor("mic", MicProcessor);
