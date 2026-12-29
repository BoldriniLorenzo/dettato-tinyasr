// Apre il microfono e consegna blocchi di 40 ms a 16 kHz.
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export async function openMic({ raw = true, onPcm, onLost }) {
  if (!navigator.mediaDevices?.getUserMedia) throw new DOMException("Serve HTTPS", "InsecureContextError");
  // raw: niente filtri del browser. Il modello è stato addestrato su audio non elaborato.
  const audio = raw ? { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false } : true;
  const stream = await navigator.mediaDevices.getUserMedia({ audio });
  const track = stream.getAudioTracks()[0];
  let ctx = null, closed = false;

  const close = async () => {
    if (closed) return;
    closed = true;
    if (ctx?.state === "running") {
      // Gli ultimi campioni ancora nel worklet, senza restare appesi se il sistema lo ha già fermato.
      const flushed = new Promise((r) => { node.port.addEventListener("message", (e) => e.data === "flushed" && r()); });
      node.port.postMessage("flush");
      await Promise.race([flushed, wait(200)]);
    }
    track.stop();
    ctx?.close().catch(() => {});
  };

  let node;
  try {
    // Alla frequenza del dispositivo: chiedere 16 kHz qui, su certi telefoni, restituisce silenzio.
    ctx = new AudioContext();
    await ctx.audioWorklet.addModule(new URL("./mic.worklet.js", import.meta.url));
    if (ctx.state !== "running") await Promise.race([ctx.resume(), wait(4000)]);
    if (ctx.state !== "running") throw new DOMException("L'audio non parte", "NotStartedError"); // altrimenti si aspetterebbe per sempre
    node = new AudioWorkletNode(ctx, "mic", { channelCount: 1, channelCountMode: "explicit" });
    node.port.addEventListener("message", (e) => { if (e.data instanceof Float32Array) onPcm(e.data); });
    node.port.start();
    ctx.createMediaStreamSource(stream).connect(node);
    node.connect(ctx.destination); // il worklet non scrive nulla in uscita: resta muto, ma viene eseguito ovunque
  } catch (err) {
    closed = true;
    track.stop();
    ctx?.close().catch(() => {});
    throw err;
  }

  const lost = () => { if (!closed) onLost(); };
  track.addEventListener("ended", lost);
  ctx.addEventListener("statechange", () => { if (ctx.state === "interrupted") lost(); }); // iOS: telefonata, Siri

  return { close, label: track.label, running: () => ctx.state === "running", resume: () => ctx.resume() };
}
