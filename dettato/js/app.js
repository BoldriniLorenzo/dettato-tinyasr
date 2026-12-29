// Interfaccia: un solo pulsante principale (scarica, Start, Stop), Reset, Copia e il testo.
import { STORED_BYTES } from "./config.js";
import { openMic } from "./mic.js";
import { createPen } from "./pen.js";

const $ = (id) => document.getElementById(id);
const app = document.querySelector(".app");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const mb = (n) => (n / 1e6).toLocaleString("it-IT", { maximumFractionDigits: 0 });
const number = (n, digits = 1) => n.toLocaleString("it-IT", { maximumFractionDigits: digits });
const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const iosBrowser = navigator.standalone === false; // Safari su iPhone e iPad, app non installata

const RATE = 16000;
const TAIL_MS = 300; // dopo Stop si ascolta ancora un attimo: spesso si tocca sull'ultima sillaba

const ERRORS = {
  offline: "Sei senza rete. Per il primo download serve internet, poi non più.",
  network: "Download interrotto. Controlla la connessione e riprova.",
  corrupt: "Il file scaricato non è quello originale di TinyASR. Riprova.",
  unsupported: "Questo browser è troppo vecchio per TinyASR. Serve iOS 16.4, oppure Chrome o Firefox aggiornati.",
  engine: "TinyASR non riesce a partire. Riprova.",
  crash: "TinyASR si è fermato. Lo riavvio, il testo resta qui.",
};
const MIC_ERRORS = {
  NotAllowedError: "Microfono bloccato. Consentilo nelle impostazioni del sito e tocca Start.",
  NotFoundError: "Non trovo un microfono su questo dispositivo.",
  OverconstrainedError: "Non trovo un microfono su questo dispositivo.",
  NotReadableError: "Il microfono è occupato da un'altra app. Chiudila e riprova.",
  NotStartedError: "Il telefono non ha avviato l'audio. Tocca di nuovo Start.",
  InsecureContextError: "Il browser concede il microfono solo alle pagine https. Apri l'app da un indirizzo https.",
};

// ---- stato e pulsante principale ----
let state = "boot";
const LABELS = {
  boot: "Un momento", insecure: "Serve https", "need-model": "", downloading: "", loading: "Preparo il modello",
  ready: "Start", opening: "Apro il microfono", recording: "Stop", finishing: "Completo il testo", failed: "Riprova",
};
function setState(next, label = LABELS[next]) {
  state = app.dataset.state = next;
  $("main-label").textContent = label;
  $("main").disabled = !["need-model", "ready", "recording", "failed"].includes(next);
  if (!["downloading", "loading"].includes(next)) setFill(0);
  text.el.classList.toggle("live", next === "recording");
  refresh();
}
function setFill(ratio) { document.querySelector(".fill").style.transform = `scaleX(${ratio})`; }
function setStatus(message) { if ($("status").textContent !== message) $("status").textContent = message; }

function refresh() {
  const some = text.plain() !== "", busy = ["opening", "recording", "finishing"].includes(state);
  $("copy").disabled = !some;
  $("reset").disabled = !some && !busy;
  $("hint-model").hidden = some || !["need-model", "downloading"].includes(state);
  $("hint-ready").hidden = some || state !== "ready";
  $("hint-insecure").hidden = state !== "insecure";
}

let toastTimer = 0;
function toast(message, { action, run, ms = 3500 } = {}) {
  clearTimeout(toastTimer);
  $("toast-text").textContent = message;
  $("toast-action").textContent = action || "";
  $("toast-action").hidden = !action;
  $("toast-action").onclick = () => { $("toast").hidden = true; run?.(); };
  $("toast").hidden = false;
  if (ms) toastTimer = setTimeout(() => { $("toast").hidden = true; }, ms);
}

// ---- testo ----
// Ogni registrazione è un paragrafo: parole definitive (penna) seguite da quelle provvisorie (matita).
const SAVED = "dettato.testo";
const text = {
  el: $("text"), parts: [], p: null, pencil: null, follow: true,

  plain() { return this.parts.map((t) => (t.ink + (t.ink && t.pencil && !t.ink.endsWith("\n") ? " " : "") + t.pencil).trim()).filter(Boolean).join("\n\n"); },

  open() {
    this.parts.push({ ink: "", pencil: "" });
    this.p = document.createElement("p");
    this.pencil = document.createElement("span");
    this.pencil.className = "pencil";
    this.pencil.setAttribute("aria-hidden", "true"); // chi usa un lettore di schermo sente solo il testo definitivo
    this.p.append(this.pencil);
    this.el.append(this.p);
  },
  update({ commits, replace, partial }) {
    const t = this.parts.at(-1);
    if (replace !== null) {
      for (const s of [...this.p.children]) if (s !== this.pencil) s.remove();
      t.ink = "";
      this.write(replace, false);
    }
    for (const c of commits) this.write(c, true);
    if (partial !== null) {
      t.pencil = partial;
      this.pencil.textContent = (t.ink && partial && !t.ink.endsWith("\n") ? " " : "") + partial;
    }
    this.scroll();
  },
  write(piece, fresh) {
    const t = this.parts.at(-1), lead = t.ink && !t.ink.endsWith("\n") ? " " : "";
    const s = document.createElement("span");
    s.textContent = lead + piece;
    if (fresh) s.className = "dry";
    this.pencil.before(s);
    t.ink += lead + piece;
  },
  close() {
    if (!this.p) return;
    this.pencil.remove();
    this.parts.at(-1).pencil = "";
    if (!this.parts.at(-1).ink) { this.parts.pop(); this.p.remove(); }
    this.p = this.pencil = null;
    this.save();
  },
  set(inks) {
    this.el.textContent = "";
    this.parts = []; this.p = this.pencil = null;
    for (const ink of inks) { this.open(); this.write(ink, false); this.pencil.remove(); }
    this.p = this.pencil = null;
    this.save();
    this.scroll(true);
  },
  save() {
    try {
      const inks = this.parts.map((t) => t.ink).filter(Boolean);
      inks.length ? localStorage.setItem(SAVED, JSON.stringify(inks)) : localStorage.removeItem(SAVED);
    } catch { /* memoria non disponibile: il testo resta solo a schermo */ }
  },
  restore() {
    try { const inks = JSON.parse(localStorage.getItem(SAVED) || "[]"); if (inks.length) this.set(inks); } catch { /* niente da riprendere */ }
  },
  scroll(force) { if (force || this.follow) $("sheet").scrollTop = $("sheet").scrollHeight; },
};
$("sheet").addEventListener("scroll", () => {
  const s = $("sheet");
  text.follow = s.scrollTop + s.clientHeight >= s.scrollHeight - 48;
}, { passive: true });

// ---- motore ----
let worker, model = null, downloaded = false;
let phrases = false; // telefono lento: il motore scrive una frase alla volta
function bootEngine() {
  worker?.terminate();
  phrases = false;
  worker = new Worker(new URL("./engine.worker.js", import.meta.url), { type: "module" });
  worker.onmessage = ({ data }) => onEngine[data.type]?.(data);
  worker.onerror = (e) => { e.preventDefault?.(); onEngine.error({ code: "engine", detail: e.message || "worker" }); };
  worker.postMessage({ type: "boot" });
}
const onEngine = {
  "need-model"({ bytes }) {
    setState("need-model", `Scarica il modello, ${mb(bytes)} MB`);
    setStatus("Trascrizione in italiano, sul telefono");
  },
  progress({ done, total }) {
    downloaded = true;
    $("main-label").textContent = `Scarico, ${mb(done)} di ${mb(total)} MB`;
    setFill(done / total);
  },
  loading() { setState("loading"); setStatus("Preparo il modello"); },
  async ready(m) {
    const firstTime = state === "loading" && downloaded;
    model = m;
    downloaded = false;
    keepAwake(false);
    setState("ready");
    if (firstTime && installPrompt) toast("Modello salvato sul telefono", { action: "Installa l'app", ms: 12000, run: install });
    await showOffline();
  },
  slow() { phrases = true; },
  text(m) {
    if (m.id !== take?.id) return;
    take.done = m.done;
    text.update(m);
    if (m.commits.length) text.save();
    refresh();
  },
  done(m) {
    if (m.id !== take?.id) return;
    lastRun = { phrases, seconds: m.samples / RATE, load: m.busyMs / 1000 / (m.samples / RATE || 1), lag: take.maxLag / RATE };
    const heard = text.parts.at(-1)?.ink;
    finishTake();
    if (!heard) toast("Non ho riconosciuto parole. Avvicina il telefono e riprova.");
  },
  forgotten() { model = null; bootEngine(); toast("Modello eliminato"); },
  error({ code, detail }) {
    console.error(code, detail);
    if (take) { take.mic?.close(); finishTake(); }
    keepAwake(false);
    toast(ERRORS[code] || ERRORS.engine, { ms: 8000 });
    if (code === "crash") return bootEngine();
    setState("failed");
    setStatus("Qualcosa non ha funzionato");
  },
};

// "Anche senza rete" si dichiara solo dopo averlo controllato: pagina nella cache e modello nel database.
async function checkOffline() {
  let shell = false;
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    shell = !!reg?.active && !!(await caches.match(new URL("./index.html", document.baseURI)));
  } catch { /* cache non disponibile */ }
  return { shell, model: !!model?.stored };
}
async function showOffline() {
  const { shell, model: stored } = await checkOffline();
  if (state !== "ready") return;
  setStatus(shell && stored ? "Pronto, anche senza rete" : stored ? "Pronto" : "Pronto, ma il modello non è stato salvato");
}

// ---- registrazione ----
let take = null, lastRun = null, takes = 0;
const pen = createPen($("pen"));

async function record() {
  const t = take = { id: ++takes, sent: 0, done: 0, maxLag: 0, mic: null, clock: 0, silent: 0, checked: false };
  $("toast").hidden = true;
  setState("opening");
  try {
    t.mic = await listen(t, true);
  } catch (err) {
    if (take !== t) return;
    take = null;
    setState("ready");
    showOffline();
    toast(MIC_ERRORS[err.name] || `Il microfono non si apre (${err.name}).`, { ms: 8000 });
    return;
  }
  if (take !== t) return t.mic.close(); // Reset toccato mentre il microfono si apriva
  worker.postMessage({ type: "start", id: t.id });
  text.open();
  text.follow = true;
  setState("recording");
  setStatus("Ti ascolto");
  text.scroll(true);
  pen.start();
  keepAwake(true);
  t.clock = setInterval(() => tick(t), 250);
  tick(t);
}

async function listen(t, raw) {
  const mic = await openMic({
    raw,
    onPcm: (pcm) => { if (t.mic === mic) hear(t, pcm); },
    onLost: () => { if (t.mic === mic) interrupted(t); },
  });
  return mic;
}

function hear(t, pcm) {
  if (take !== t || !["recording", "finishing"].includes(state)) return;
  pen.push(pcm);
  if (!t.checked) watchSilence(t, pcm);
  t.sent += pcm.length;
  worker.postMessage({ type: "audio", id: t.id, pcm }, [pcm.buffer]);
}

// Certi telefoni danno solo zeri se si chiede l'audio grezzo (lo gestisce anche la demo ufficiale).
// Una stanza silenziosa non è mai zero esatto: sotto -80 dB per 2 secondi il microfono è morto e se ne
// apre un secondo, con i filtri del browser. Il primo resta aperto finché l'altro non è pronto: se nel
// frattempo arriva voce si tiene il primo, così non si perde nemmeno una parola.
async function watchSilence(t, pcm) {
  if (pcm.some((v) => Math.abs(v) > 1e-4)) { t.checked = true; return; }
  t.silent += pcm.length;
  if (t.silent >= 2 * RATE && !t.second) {
    t.second = true;
    const mic = await listen(t, false).catch(() => null);
    if (!mic) return;
    if (take !== t || state !== "recording" || t.checked) return mic.close();
    const first = t.mic;
    t.mic = mic; t.silent = 0;
    first.close();
  } else if (t.second && t.silent >= 4 * RATE) {
    t.checked = true;
    toast("Dal microfono non arriva audio. Controlla che non sia disattivato.", { ms: 8000 });
  }
}

function tick(t) {
  const s = Math.floor(t.sent / RATE), lag = t.sent - t.done;
  $("time").textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  if (state !== "recording") return;
  t.maxLag = Math.max(t.maxLag, lag);
  t.late = lag > (t.late ? 1 : 3) * RATE; // due soglie, così l'avviso non lampeggia
  setStatus(phrases ? "Ti ascolto, scrivo una frase alla volta" : t.late ? "Ti ascolto, il testo arriva con un po' di ritardo" : "Ti ascolto");
}

async function stop(tail = TAIL_MS) {
  const t = take;
  if (!t || state !== "recording") return;
  setState("finishing");
  setStatus("Completo il testo");
  pen.stop();
  await wait(tail);
  await t.mic.close();
  if (take === t) worker.postMessage({ type: "stop", id: t.id });
}

function interrupted(t) {
  if (take !== t || state !== "recording") return;
  stop(0);
  toast("Il telefono ha interrotto la registrazione. Il testo fin qui è salvo.", { ms: 8000 });
}

function finishTake() {
  clearInterval(take?.clock);
  take = null;
  pen.stop();
  keepAwake(false);
  text.close();
  setState("ready");
  showOffline();
}

// ---- pulsanti ----
$("main").onclick = () => {
  if (state === "recording") return stop();
  if (state === "ready") return record();
  if (state === "failed") { setState("boot"); return bootEngine(); }
  if (state === "need-model") {
    navigator.storage?.persist?.().catch(() => {}); // chiede al browser di non cancellare il modello
    keepAwake(true);
    setState("downloading", "Mi collego");
    setStatus("Tieni aperta questa pagina");
    worker.postMessage({ type: "download" });
  }
};

$("reset").onclick = () => {
  const before = text.parts.map((t) => t.ink).filter(Boolean);
  if (take) {
    const t = take;
    worker.postMessage({ type: "abort" });
    t.mic?.close();
    finishTake();
  }
  text.set([]);
  refresh();
  if (before.length) toast("Testo cancellato", { action: "Annulla", ms: 6000, run: () => { if (!take && !text.plain()) { text.set(before); refresh(); } } });
};

$("copy").onclick = async () => {
  const value = text.plain();
  try {
    await navigator.clipboard.writeText(value);
  } catch {
    const area = document.createElement("textarea");
    area.value = value; area.readOnly = true;
    area.style.cssText = "position:fixed;top:0;opacity:0";
    document.body.append(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    if (!ok) return toast("Copia non riuscita. Tieni premuto sul testo per selezionarlo.");
  }
  toast("Testo copiato");
};

// ---- dettagli ----
let installPrompt = null;
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installPrompt = e; });
addEventListener("appinstalled", () => { installPrompt = null; });

$("info-open").onclick = async () => {
  const off = await checkOffline();
  const kept = await navigator.storage?.persisted?.().catch(() => false);
  const facts = [
    ["Motore", model ? `TinyASR ${model.version}, WebAssembly ${model.build}` : "TinyASR, non ancora caricato"],
    ["Modello", model ? `en-es-it-pt in italiano, pronto in ${number(model.loadMs / 1000)} s` : "Da scaricare"],
    ["Spazio usato", off.model ? `${mb(STORED_BYTES)} MB in IndexedDB` : "Nessuno"],
    ["Senza rete", off.shell && off.model ? "Funziona, app e modello sono salvati" : off.shell ? "Manca il modello" : "Non ancora, l'app non è nella cache"],
    ["Protezione", kept ? "Il browser non cancella i dati da solo" : "Il browser può liberare spazio, installa l'app per evitarlo"],
    ...(lastRun ? [["Ultima prova", `${number(lastRun.seconds, 0)} s di audio, ${number(lastRun.load * 100, 0)}% di un core, ritardo massimo ${number(lastRun.lag)} s${lastRun.phrases ? ", una frase alla volta perché il telefono non teneva la diretta" : ""}`]] : []),
  ];
  $("facts").replaceChildren(...facts.map(([k, v]) => {
    const row = document.createElement("div"), dt = document.createElement("dt"), dd = document.createElement("dd");
    dt.textContent = k; dd.textContent = v;
    row.append(dt, dd);
    return row;
  }));
  $("install").hidden = !installPrompt;
  $("install-ios").hidden = !iosBrowser;
  $("forget").hidden = !off.model || !!take;
  $("forget").textContent = "Elimina il modello";
  delete $("forget").dataset.sure;
  $("info").showModal();
};
$("info-close").onclick = () => $("info").close();
$("info").onclick = (e) => { if (e.target === $("info")) $("info").close(); };
function install() { installPrompt?.prompt(); installPrompt = null; }
$("install").onclick = () => { $("info").close(); install(); };
$("forget").onclick = () => {
  if (!$("forget").dataset.sure) { // un solo tocco per sbaglio toglierebbe l'uso senza rete
    $("forget").dataset.sure = "1";
    $("forget").textContent = navigator.onLine ? "Tocca ancora: andrà riscaricato" : "Sei senza rete: non potrai riscaricarlo ora";
    return;
  }
  $("info").close();
  setState("boot");
  worker.postMessage({ type: "forget" });
};

// ---- schermo acceso mentre si scarica o si registra ----
let wantAwake = false, lock = null;
async function keepAwake(on) {
  wantAwake = on;
  if (!on) { lock?.release().catch(() => {}); lock = null; return; }
  try { lock = await navigator.wakeLock?.request("screen"); if (!wantAwake) keepAwake(false); } catch { /* non supportato o batteria scarica */ }
}
document.addEventListener("visibilitychange", async () => {
  if (document.visibilityState !== "visible") return;
  if (wantAwake) keepAwake(true);
  const t = take;
  if (t?.mic && state === "recording" && !t.mic.running()) {
    await Promise.race([t.mic.resume().catch(() => {}), wait(800)]);
    if (take === t && !t.mic.running()) interrupted(t);
  }
});

// ---- service worker ----
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("./sw.js").then((reg) => {
    const offer = (sw) => toast("C'è una versione nuova", { action: "Aggiorna", ms: 0, run: () => sw.postMessage("activate") });
    if (reg.waiting && navigator.serviceWorker.controller) offer(reg.waiting);
    reg.addEventListener("updatefound", () => {
      const sw = reg.installing, first = !navigator.serviceWorker.controller;
      sw?.addEventListener("statechange", () => {
        if (sw.state === "installed" && !first) offer(sw);
        if (sw.state === "activated") showOffline();
      });
    });
  }).catch((err) => console.warn("Service worker:", err));
  let had = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener("controllerchange", () => { if (had) location.reload(); had = true; });
}

$("hint-ios").hidden = !iosBrowser || standalone;
text.restore();
if (isSecureContext) { refresh(); bootEngine(); } else { setState("insecure"); setStatus("Indirizzo non sicuro"); }
