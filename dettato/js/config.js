// Cosa serve a TinyASR per l'italiano. Dimensioni e SHA-256 sono quelli dei file originali
// del repository dkaraush/tinyasr, al commit indicato qui sotto.
export const COMMIT = "c2e03f26442ab2e4b9e14c3919a85eede2f86d84";
export const LANG = "it";

export const MODEL_FILES = [
  { // riconoscitore int4: inglese, spagnolo, italiano, portoghese
    name: "en-es-it-pt.tzf", gz: 32201841, size: 36923569,
    sha256: "93d31b5893148bc52012611ad0075fd84d1b51eee5b32bac8fca39fa1c8afdf3",
  },
  { // Silero VAD: distingue la voce dal silenzio
    name: "silero_vad.onnx", gz: 1936861, size: 2204103,
    sha256: "f6f4407b41e05e277e7f5cfd9b9ae957b1dfe763c6076a934734c0b448e09b31",
  },
  { // tinypar: divide in paragrafi i testi lunghi
    name: "tinypar.tpar", gz: 714848, size: 809036,
    sha256: "0a1d94dd4580a67ba3a38946ff66681e2640bf02e411604410a12b6103896ac9",
  },
];

// Prima la cartella models/ accanto all'app; se manca, il repository ufficiale.
// Lo SHA-256 viene controllato comunque, quindi la provenienza non cambia il risultato.
export const SOURCES = [
  new URL("../models/", import.meta.url).href,
  `https://raw.githubusercontent.com/dkaraush/tinyasr/${COMMIT}/models/`,
];

export const DOWNLOAD_BYTES = MODEL_FILES.reduce((n, f) => n + f.gz, 0);
export const STORED_BYTES = MODEL_FILES.reduce((n, f) => n + f.size, 0);
