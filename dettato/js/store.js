// Il modello in IndexedDB. La chiave di ogni file è il suo SHA-256: se un giorno cambia il
// modello cambiano le chiavi, e i file vecchi si riconoscono e si eliminano.
const DB = "dettato", STORE = "modello";

function open() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

async function run(mode, action) {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      // "strict": la promessa si risolve solo quando i dati sono davvero sul disco
      const t = db.transaction(STORE, mode, { durability: "strict" });
      const r = action(t.objectStore(STORE));
      t.oncomplete = () => resolve(r?.result);
      t.onerror = t.onabort = () => reject(t.error || r?.error);
    });
  } finally {
    db.close();
  }
}

export const read = (sha256) => run("readonly", (s) => s.get(sha256));
export const write = (sha256, buffer) => run("readwrite", (s) => s.put(buffer, sha256));
export const clear = () => run("readwrite", (s) => s.clear());

// Solo le chiavi, senza leggere i 40 MB: basta per sapere che cosa manca.
export async function missing(files) {
  const have = new Set(await run("readonly", (s) => s.getAllKeys()));
  return files.filter((f) => !have.has(f.sha256));
}

export async function prune(files) {
  const keep = new Set(files.map((f) => f.sha256));
  const have = await run("readonly", (s) => s.getAllKeys());
  for (const k of have) if (!keep.has(k)) await run("readwrite", (s) => s.delete(k));
}
