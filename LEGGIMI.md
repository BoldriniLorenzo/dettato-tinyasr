# Dettato, prova di TinyASR

Web app per provare [TinyASR](https://github.com/dkaraush/tinyasr) dal telefono: parli in italiano e il testo compare mentre parli. Tutto gira nel browser. Dopo il primo download (35 MB) funziona senza rete, modello compreso.

La cartella `dettato/` è già pronta da pubblicare: niente build, niente dipendenze.

## Provarla sul computer

```bash
cd dettato
python3 -m http.server 8080
```

Apri <http://localhost:8080>.

## Provarla sul telefono

I browser concedono microfono e uso offline solo su **https** (o su `localhost`). Un indirizzo come `http://192.168.1.20:8080` non basta, e l'app te lo dice.

**GitHub Pages**

```bash
cd dettato
git init -b main && git add . && git commit -m "Dettato"
git remote add origin git@github.com:UTENTE/dettato.git
git push -u origin main
```

Poi, nel repository: Settings, Pages, "Deploy from a branch", `main`, `/ (root)`. L'indirizzo sarà `https://UTENTE.github.io/dettato/`. Con un account gratuito il repository deve essere pubblico. Usa git dal terminale: dal sito di GitHub non si caricano file oltre 25 MB.

**Android collegato via USB**, senza pubblicare nulla: con il server locale acceso, `adb reverse tcp:8080 tcp:8080` e apri `http://localhost:8080` sul telefono.

**iPhone**: aggiungi l'app alla schermata Home *prima* di scaricare il modello, e scaricalo da lì. Safari e le app installate hanno memorie separate, e Safari può cancellare i dati dei siti che non usi per 7 giorni.

## Verificare che sia davvero offline

1. Tocca "Scarica il modello" e aspetta la scritta "Pronto, anche senza rete". Compare solo dopo aver controllato che l'app sia nella cache e il modello in IndexedDB.
2. Attiva la modalità aereo e chiudi l'app.
3. Riaprila e tocca Start.

"Info" mostra versione del motore, spazio usato, carico del processore e ritardo dell'ultima prova.

## Com'è fatta

| File | Compito |
| --- | --- |
| `js/app.js` | Interfaccia e stati: scarica, Start, Stop, Reset, Copia |
| `js/engine.worker.js` | TinyASR in un worker: carica il modello, riconosce, passa alla modalità leggera |
| `js/download.js` | Scarica, riprende se la rete cade, decomprime, controlla lo SHA-256 |
| `js/store.js` | Modello in IndexedDB (40 MB) |
| `js/mic.js`, `js/mic.worklet.js` | Microfono e ricampionamento a 16 kHz |
| `js/pen.js` | Il tratto a corsivo che segue il volume |
| `sw.js` | Service worker: l'app e il WebAssembly nella cache |
| `engine/`, `models/` | File originali di TinyASR, non modificati |

Scelte che conviene conoscere:

- **Un solo thread.** La versione multi-thread di TinyASR richiede intestazioni COOP/COEP particolari, e gli autori stessi avvertono che mescolare core grandi e piccoli può rallentare.
- **Modalità leggera automatica.** Se il telefono resta indietro di oltre 6 secondi, l'app passa a scrivere una frase alla volta: circa un quinto del lavoro, stesso modello. Al riavvio riprova la diretta.
- **Senza la cartella `models/`** l'app scarica gli stessi file dal repository ufficiale. Utile se il tuo hosting ha un limite sui file (Cloudflare Pages: 25 MB).

## Cosa è stato provato

| Prova | Risultato |
| --- | --- |
| Chromium, server spento e browser riaperto, tre voci umane italiane | testo esatto |
| WebKitGTK (stesso motore di Safari) con microfono di sistema, server spento | testo esatto |
| 58 s di voce sintetica continua, offline | 8% di parole diverse, paragrafi automatici |
| Motore rallentato 4 volte, poi 7 volte | testo completo; a 7 volte scatta la modalità leggera |
| Download interrotto, file falso, microfono negato, muto o tolto dal sistema | gestiti, con messaggio |

Su un core Xeon a 2,3 GHz la diretta impegna circa il 40% del core in Chromium e l'80% in WebKit, che non ha le istruzioni Relaxed SIMD.

**Non è stata provata su telefoni fisici**: le prime cose da guardare lì sono carico e ritardo in "Info".

## Limiti

- Serve iOS 16.4 o successivo, oppure Chrome, Edge o Firefox aggiornati.
- A schermo spento o con l'app in secondo piano il telefono può fermare il microfono. L'app tiene acceso lo schermo mentre registra e, se viene interrotta, salva il testo già scritto.
- L'audio non viene salvato: resta solo il testo, sul telefono, finché non tocchi Reset.

## Se la modifichi

Cambia `VERSION` in `sw.js` a ogni modifica, altrimenti i telefoni continuano a usare la copia in cache.

## Licenze

TinyASR e i suoi modelli: Apache 2.0. Silero VAD: MIT. Caratteri: SIL OFL 1.1. Dettagli in `dettato/licenze/`.
