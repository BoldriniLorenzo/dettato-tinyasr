// Scarica un file .gz del modello, lo decomprime al volo e ne verifica lo SHA-256.
// Sul telefono la rete cade spesso: se il server accetta Range si riprende da dove si era.
const RETRIES = 5;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class ModelError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

async function* network(url, file) {
  let got = 0, expected = file.gz, packed = true;
  for (let failures = 0; ;) {
    let status = 0;
    try {
      const r = await fetch(url, { cache: "no-store", headers: got ? { Range: `bytes=${got}-` } : {} });
      status = r.status;
      if (!r.ok || !r.body) throw new ModelError("network", `${url}: HTTP ${status}`);
      if (got && status !== 206) throw new ModelError("network", "il server non riprende i download interrotti");
      const reader = r.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!got) {
          // Alcuni server decomprimono da soli i .gz (Content-Encoding): si vede dai primi due byte.
          packed = value[0] === 0x1f && value[1] === 0x8b;
          expected = packed ? file.gz : file.size;
        }
        got += value.length;
        failures = 0;
        yield { bytes: value, packed, ratio: Math.min(1, got / expected) };
      }
      if (got >= expected) return;
      if (!packed) throw new ModelError("corrupt", `${file.name}: risposta inattesa dal server`); // per esempio una pagina di errore
      throw new TypeError("connessione interrotta");
    } catch (err) {
      if (err instanceof ModelError) throw err;
      if (self.navigator.onLine === false) {
        if (!got) throw new ModelError("offline", "nessuna connessione");
        // a metà strada (galleria, ascensore) si aspetta che la rete torni
        await Promise.race([new Promise((r) => self.addEventListener("online", r, { once: true })), sleep(60000)]);
      }
      if (!packed || ++failures >= RETRIES) throw new ModelError("network", String(err?.message || err));
      await sleep(700 * failures);
    }
  }
}

async function fetchFrom(url, file, onRatio) {
  const out = new Uint8Array(file.size);
  let length = 0;
  const keep = (chunk) => {
    if (length + chunk.length > out.length) throw new ModelError("corrupt", `${file.name}: più lungo del previsto`);
    out.set(chunk, length);
    length += chunk.length;
  };

  let writer = null, unpacking = null;
  try {
    for await (const { bytes, packed, ratio } of network(url, file)) {
      if (!packed) keep(bytes);
      else {
        if (!writer) {
          const gunzip = new DecompressionStream("gzip");
          writer = gunzip.writable.getWriter();
          unpacking = (async () => {
            const reader = gunzip.readable.getReader();
            for (;;) {
              const { done, value } = await reader.read();
              if (done) return;
              keep(value);
            }
          })();
          unpacking.catch(() => {}); // l'errore arriva comunque dalla await qui sotto
        }
        await writer.write(bytes);
      }
      onRatio(ratio);
    }
    if (writer) { await writer.close(); await unpacking; }
  } catch (err) {
    writer?.abort().catch(() => {});
    throw err instanceof ModelError ? err : new ModelError("corrupt", `${file.name}: ${err?.message || err}`);
  }

  if (length !== file.size) throw new ModelError("corrupt", `${file.name}: ${length} byte invece di ${file.size}`);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", out));
  const hex = Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
  if (hex !== file.sha256) throw new ModelError("corrupt", `${file.name}: impronta SHA-256 diversa`);
  return out.buffer;
}

export async function download(file, sources, onRatio) {
  let last;
  for (const base of sources) {
    try {
      return await fetchFrom(`${base}${file.name}.gz`, file, onRatio);
    } catch (err) {
      last = err;
      onRatio(0);
      if (self.navigator.onLine === false) throw new ModelError("offline", "nessuna connessione");
    }
  }
  throw last;
}
