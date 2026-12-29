// La voce scritta come un esercizio di corsivo: un anello ogni quarto di secondo circa,
// alto quanto il volume. Con il silenzio la penna traccia una riga dritta.
const LOOP_MS = 250;    // durata di un anello
const PITCH = 14;       // distanza fra due anelli (px)
const SAMPLE_MS = 40;   // un livello per ogni blocco del microfono
const TURN = Math.PI * 2;

export function createPen(canvas) {
  const g = canvas.getContext("2d");
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  let levels = [], smooth = 0, started = 0, drawn = 0, frame = 0, w = 0, h = 0;

  const fit = () => {
    const r = canvas.getBoundingClientRect(), dpr = Math.min(3, devicePixelRatio || 1);
    w = r.width; h = r.height;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  new ResizeObserver(fit).observe(canvas);

  const levelAt = (ms) => {
    const i = levels.length - 1 - ms / SAMPLE_MS;
    if (i <= 0) return i <= -1 || !levels.length ? 0 : levels[0];
    const a = Math.floor(i), b = Math.min(levels.length - 1, a + 1);
    return levels[a] + (levels[b] - levels[a]) * (i - a);
  };

  function draw(now) {
    frame = requestAnimationFrame(draw);
    if (!w || now - drawn < 30) return; // 30 fotogrammi al secondo bastano e la batteria ringrazia
    drawn = now;
    g.clearRect(0, 0, w, h);
    const phase = still.matches ? TURN : ((now - started) / LOOP_MS) * TURN;
    const loops = Math.min(still.matches ? Infinity : phase / TURN, w / PITCH + 1);
    const base = h * 0.72, tall = h * 0.56;
    g.beginPath();
    for (let a = loops * TURN; a >= 0; a -= TURN / 18) {
      const p = phase - a;
      const v = still.matches ? smooth : levelAt((a / TURN) * LOOP_MS);
      const rise = 1.5 + v * tall;
      const up = (rise * (1 - Math.cos(p))) / 2;
      const x = w - 8 - (a / TURN) * PITCH + Math.min(PITCH * 0.58, rise * 0.4) * Math.sin(p) + up * 0.28;
      a === loops * TURN ? g.moveTo(x, base - up) : g.lineTo(x, base - up);
    }
    g.lineWidth = 2.5; g.lineJoin = g.lineCap = "round";
    g.strokeStyle = getComputedStyle(canvas).color;
    g.stroke();
  }

  return {
    start() { levels = []; smooth = 0; started = performance.now(); cancelAnimationFrame(frame); fit(); frame = requestAnimationFrame(draw); },
    stop() { cancelAnimationFrame(frame); },
    push(pcm) {
      let sum = 0;
      for (const v of pcm) sum += v * v;
      const db = 10 * Math.log10(sum / pcm.length + 1e-10);
      const v = Math.min(1, Math.max(0, (db + 52) / 36));
      smooth = v > smooth ? smooth + (v - smooth) * 0.7 : smooth + (v - smooth) * 0.25;
      levels.push(smooth);
      if (levels.length > 600) levels.splice(0, 200);
    },
  };
}
