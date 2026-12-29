// Il motore, fuori dal thread dell'interfaccia: modello da IndexedDB, TinyASR in WebAssembly,
// una sessione di riconoscimento per ogni registrazione. L'API usata è include/tinyasr.h.
//
// Due modi di riconoscere, con lo stesso modello:
//   live     testo parola per parola mentre si parla (tinyasr_session_*)
//   phrases  una frase alla volta (tinyasr_file_*), circa un quinto del lavoro: ci si passa da soli
//            se il telefono non tiene il passo
import { MODEL_FILES, SOURCES, LANG } from "./config.js";
import * as store from "./store.js";
import { download, ModelError } from "./download.js";

const BEAM = 0;     // ampiezza predefinita della libreria (4), usata a fine frase
const LOW_CPU = 1;  // a metà frase ricalcola meno spesso: circa un quarto di CPU in meno
const STEP = 8;     // blocchi da 40 ms per turno: fra un turno e l'altro può arrivare un Reset
const BLOCK_S = 0.04;
const TOO_SLOW = 6; // secondi di arretrato oltre i quali si passa a "phrases"

let x = null;       // esportazioni del modulo WebAssembly
let build = "";
let models = 0;
let session = 0, sessionId = 0, mode = null, slowPhone = false;
let queue = [], ending = false, pumping = false;
let stats = null;

const post = (type, data = {}) => self.postMessage({ type, ...data });

// ---- memoria del modulo ----
const heap = () => new Uint8Array(x.memory.buffer);

function cString(p) {
  if (!p) return "";
  const m = heap();
  let end = p;
  while (m[end]) end++;
  return new TextDecoder().decode(m.subarray(p, end));
}
function withBytes(bytes, use) {
  const p = x.tinyasr_alloc(bytes.length);
  heap().set(bytes, p);
  try { return use(p, bytes.length); } finally { x.tinyasr_dealloc(p, bytes.length); }
}
// Chiama una funzione della libreria che, se fallisce, restituisce 0 e scrive il motivo.
function check(call) {
  const N = 512, err = x.tinyasr_alloc(N);
  heap()[err] = 0;
  try {
    const result = call(err, N);
    if (!result) throw new ModelError("engine", cString(err) || "TinyASR non ha risposto");
    return result;
  } finally {
    x.tinyasr_dealloc(err, N);
  }
}

// ---- caricamento ----
async function instantiate() {
  // Prima la versione Relaxed SIMD (più veloce, stessi risultati), poi quella SIMD normale.
  for (const name of ["tinyasr-relaxed", "tinyasr"]) {
    const r = await fetch(new URL(`../engine/${name}.wasm`, import.meta.url));
    if (!r.ok) throw new ModelError("network", `${name}.wasm: HTTP ${r.status}`);
    const bytes = await r.arrayBuffer();
    if (!WebAssembly.validate(bytes)) continue;
    const now = () => performance.now() / 1000;
    x = (await WebAssembly.instantiate(bytes, { env: { now } })).instance.exports;
    build = name === "tinyasr" ? "SIMD" : "Relaxed SIMD";
    return;
  }
  throw new ModelError("unsupported", "WebAssembly SIMD non disponibile");
}

function loadModels([asr, vad, para]) {
  const u8 = (b) => new Uint8Array(b);
  const m = check((err, n) =>
    withBytes(u8(asr), (a, an) => withBytes(u8(vad), (v, vn) => x.tinyasr_load(a, an, v, vn, err, n))));
  check((err, n) => withBytes(u8(para), (p, pn) => x.tinyasr_set_para(m, p, pn, err, n)));
  models = m;
}

async function boot() {
  const absent = await store.missing(MODEL_FILES);
  if (absent.length) {
    post("need-model", { bytes: absent.reduce((n, f) => n + f.gz, 0) });
    return;
  }
  await start(await Promise.all(MODEL_FILES.map((f) => store.read(f.sha256))), true);
}

async function start(buffers, stored) {
  post("loading");
  const t = performance.now();
  if (!x) await instantiate();
  try {
    loadModels(buffers);
  } catch (err) {
    await store.clear().catch(() => {}); // dati rovinati: meglio riscaricarli che restare bloccati
    throw err;
  }
  post("ready", { stored, build, version: x.tinyasr_version(), loadMs: performance.now() - t });
}

async function fetchModel() {
  const absent = new Set(await store.missing(MODEL_FILES).catch(() => MODEL_FILES));
  const total = [...absent].reduce((n, f) => n + f.gz, 0);
  let before = 0, shown = -1, stored = true;
  const buffers = [];
  for (const f of MODEL_FILES) {
    if (!absent.has(f)) { buffers.push(await store.read(f.sha256)); continue; }
    const buffer = await download(f, SOURCES, (ratio) => {
      const done = before + ratio * f.gz, step = Math.floor((done / total) * 200);
      if (step !== shown) { shown = step; post("progress", { done, total }); }
    });
    before += f.gz;
    try {
      await store.write(f.sha256, buffer);
    } catch (err) {
      stored = false; // spazio finito o navigazione privata: si può provare lo stesso, ma non offline
      console.warn("IndexedDB:", err);
    }
    buffers.push(buffer);
  }
  if (stored) {
    await store.prune(MODEL_FILES);
    stored = (await store.missing(MODEL_FILES)).length === 0; // riletto dal database, non presunto
  }
  await start(buffers, stored);
}

// ---- riconoscimento ----
// Parole con i loro segni -> testo. Le interruzioni di paragrafo arrivano come parole "\n" e "\n\n".
function toText(words) {
  let s = "";
  for (const w of words) {
    if (/^\n+$/.test(w.text)) s += w.text;
    else s += (s && !w.join && !s.endsWith("\n") ? " " : "") + w.text;
  }
  return s;
}

function summarize(json) {
  const out = { commits: [], replace: null, partial: null };
  for (const e of JSON.parse(json)) {
    if (e.type === "commit") { if (e.words.length) out.commits.push(toText(e.words)); out.partial = ""; }
    else if (e.type === "replace") { out.replace = toText(e.words); out.commits = []; out.partial = ""; }
    else if (e.type === "partial") out.partial = toText([...e.open, ...e.tail]);
  }
  return out;
}

const open = (create) => check((err, n) => withBytes(new TextEncoder().encode(LANG + "\0"), (lang) => create(lang, err, n)));

const live = {
  open: () => open((lang, err, n) => x.tinyasr_session_new(models, lang, x.tinyasr_clock(), BEAM, LOW_CPU, err, n)),
  push: (p, n) => summarize(cString(x.tinyasr_session_push(session, p, n))),
  finish: () => summarize(cString(x.tinyasr_session_finish(session))),
  free: () => x.tinyasr_session_free(session),
};
const phrases = {
  open() {
    x.tinyasr_set_para(models, 0, 0, 0, 0); // per dividere in paragrafi aspetterebbe quattro frasi: qui conta la prontezza
    return open((lang, err, n) => x.tinyasr_file_new(models, lang, BEAM, err, n));
  },
  push(p, n) { x.tinyasr_file_push(session, p, n); return this.ready(); },
  finish() { x.tinyasr_file_finish(session); return this.ready(); },
  ready() {
    const out = { commits: [], replace: null, partial: "" };
    for (let p; (p = x.tinyasr_file_next(session));) {
      const words = JSON.parse(cString(p));
      if (words.length) out.commits.push(toText(words));
    }
    return out;
  },
  free: () => x.tinyasr_file_free(session),
};

function drop() {
  if (session) mode.free();
  session = 0; queue = []; ending = false;
}

function begin(id) {
  drop();
  mode = slowPhone ? phrases : live;
  session = mode.open();
  sessionId = id;
  stats = { samples: 0, busyMs: 0 };
}

// Il cambio avviene a frase appena chiusa, così la giunzione cade in una pausa. Se la pausa non arriva
// si cambia comunque al doppio del ritardo.
function lighten(text) {
  const behind = queue.length * BLOCK_S;
  if (mode !== live || behind < TOO_SLOW) return text;
  const pause = text.commits.length > 0 && !text.partial;
  if (!pause && behind < 2 * TOO_SLOW) return text;
  const rest = live.finish();
  live.free();
  mode = phrases; slowPhone = true;
  session = mode.open();
  post("slow", { id: sessionId });
  return rest.replace !== null ? rest : { commits: [...text.commits, ...rest.commits], replace: text.replace, partial: "" };
}

const turn = new MessageChannel();
let wake = null;
turn.port1.onmessage = () => wake?.();
const nextTurn = () => new Promise((r) => { wake = r; turn.port2.postMessage(0); });

async function pump() {
  if (pumping) return;
  pumping = true;
  try {
    while (session && (queue.length || ending)) {
      const id = sessionId, t = performance.now();
      let text, last = false;
      if (queue.length) {
        const parts = queue.splice(0, STEP), n = parts.reduce((s, p) => s + p.length, 0);
        const p = x.tinyasr_alloc(n * 4), pcm = new Float32Array(x.memory.buffer, p, n);
        let o = 0;
        for (const part of parts) { pcm.set(part, o); o += part.length; }
        text = mode.push(p, n);
        x.tinyasr_dealloc(p, n * 4);
        stats.samples += n;
        text = lighten(text);
      } else {
        text = mode.finish();
        last = true;
      }
      stats.busyMs += performance.now() - t;
      post("text", { id, ...text, done: stats.samples });
      if (last) { drop(); post("done", { id, ...stats }); break; }
      await nextTurn();
    }
  } finally {
    pumping = false;
  }
}

function fail(err) {
  console.error(err);
  // Un errore interno del modulo WebAssembly lo lascia inutilizzabile: la pagina riavvia il worker.
  const code = err instanceof WebAssembly.RuntimeError ? "crash" : err?.code && typeof err.code === "string" ? err.code : "engine";
  post("error", { code, detail: String(err?.message || err) });
}

const actions = {
  boot,
  download: fetchModel,
  start: (m) => begin(m.id),
  audio: (m) => { if (session && m.id === sessionId && !ending) { queue.push(m.pcm); return pump(); } },
  stop: (m) => { if (session && m.id === sessionId) { ending = true; return pump(); } },
  abort: drop,
  async forget() { drop(); await store.clear(); post("forgotten"); },
};

self.onmessage = async ({ data }) => {
  try { await actions[data.type]?.(data); } catch (err) { fail(err); }
};
