/**
 * Élisée local — micro (détection de parole Silero, dans le navigateur) et haut-parleur (file de phrases).
 */

function chargerScript(src: string) {
  return new Promise<void>((ok, ko) => {
    if (document.querySelector(`script[data-elisee="${src}"]`)) return ok();
    const s = document.createElement("script");
    s.src = src;
    s.async = false;
    s.dataset.elisee = src;
    s.onload = () => ok();
    s.onerror = () => ko(new Error(`Impossible de charger ${src}`));
    document.head.appendChild(s);
  });
}

export interface OptionsMicro {
  onDebutParole: () => void;
  onFinParole: (audio: Float32Array) => void;
}

let fluxMicro: MediaStream | null = null;

async function obtenirFlux(): Promise<MediaStream> {
  const pistes = fluxMicro?.getAudioTracks() ?? [];
  if (fluxMicro && pistes.length && pistes.every((p) => p.readyState === "live")) {
    pistes.forEach((p) => (p.enabled = true));
    return fluxMicro;
  }
  fluxMicro = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });
  return fluxMicro;
}

/** Le flux micro déjà ouvert (partagé avec le barge-in automatique, sans nouveau getUserMedia). */
export function fluxMicroActif(): MediaStream | null {
  return fluxMicro;
}

async function mettreEnSourdine(flux: MediaStream) {
  flux.getAudioTracks().forEach((p) => (p.enabled = false));
}

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => {
    fluxMicro?.getTracks().forEach((p) => p.stop());
    fluxMicro = null;
  });
}

export async function demarrerMicro(o: OptionsMicro): Promise<{ pause: () => Promise<void>; reprendre: () => Promise<void>; detruire: () => Promise<void>; regler: (exigeant: boolean) => void }> {
  await chargerScript("/vad/ort.wasm.min.js");
  await chargerScript("/vad/bundle.min.js");
  const vad = (window as any).vad;
  if (!vad?.MicVAD) throw new Error("Détecteur de parole introuvable (public/vad).");

  const reglageNormal = { positiveSpeechThreshold: 0.5, negativeSpeechThreshold: 0.35, minSpeechMs: 200 };
  const reglageExigeant = { positiveSpeechThreshold: 0.65, negativeSpeechThreshold: 0.45, minSpeechMs: 300 };

  const micVad = await vad.MicVAD.new({
    model: "v5",
    baseAssetPath: "/vad/",
    onnxWASMBasePath: "/vad/",
    redemptionMs: 600,
    preSpeechPadMs: 300,
    submitUserSpeechOnPause: true,
    ...reglageNormal,
    getStream: obtenirFlux,
    resumeStream: obtenirFlux,
    pauseStream: mettreEnSourdine,
    onSpeechRealStart: () => { console.log('[VAD] Début de parole détecté'); o.onDebutParole(); },
    onSpeechEnd: (audio: Float32Array) => o.onFinParole(audio),
  });
  await micVad.start();
  return {
    pause: () => micVad.pause(),
    reprendre: () => micVad.start(),
    detruire: () => micVad.destroy(),
    regler: (exigeant: boolean) => micVad.setOptions(exigeant ? reglageExigeant : reglageNormal),
  };
}

export function versWav(audio: Float32Array, frequence = 16000): ArrayBuffer {
  const buf = new ArrayBuffer(44 + audio.length * 2);
  const v = new DataView(buf);
  const ecrire = (pos: number, s: string) => [...s].forEach((c, i) => v.setUint8(pos + i, c.charCodeAt(0)));
  ecrire(0, "RIFF");
  v.setUint32(4, 36 + audio.length * 2, true);
  ecrire(8, "WAVE");
  ecrire(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, frequence, true);
  v.setUint32(28, frequence * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  ecrire(36, "data");
  v.setUint32(40, audio.length * 2, true);
  for (let i = 0; i < audio.length; i++) {
    const s = Math.max(-1, Math.min(1, audio[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return buf;
}

export function pourLaVoix(t: string) {
  return t
    .replace(/https?:\/\/\S+/g, "")
    .replace(/[*_#`>|~]+/g, "")
    .replace(/\p{Extended_Pictographic}/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

export class HautParleur {
  private ctx: AudioContext;
  private volume: GainNode;
  private muteNode: GainNode;
  private file: Promise<AudioBuffer | null>[] = [];
  private source: AudioBufferSourceNode | null = null;
  private generation = 0;
  private enLecture = false;
  private muted = false;
  private abortControllers = new Set<AbortController>();
  /**
   * Réécouter : l'audio déjà reçu de la dernière réponse (phrases dans l'ordre), gardé dans le navigateur.
   * Une réponse commence quand Élisée reprend la parole après un silence (ou après une coupure).
   * Rien n'est gardé après un rechargement : c'est la limite, il n'y a alors rien à réécouter.
   */
  private derniereReponse: (AudioBuffer | null)[] = [];
  private nouvelleReponse = true;
  private finDeLecture = 0;
  private enReecoute = false;
  onParle: (parle: boolean) => void = () => {};
  onSon: () => void = () => {};

  constructor() {
    this.ctx = new AudioContext();
    this.volume = this.ctx.createGain();
    this.muteNode = this.ctx.createGain();
    this.volume.connect(this.muteNode);
    this.muteNode.connect(this.ctx.destination);
  }

  async reveiller() {
    if (this.ctx.state !== "suspended") return;
    try {
      await Promise.race([
        this.ctx.resume(),
        new Promise<void>((_, ko) => setTimeout(() => ko(new Error("timeout")), 500)),
      ]);
    } catch {}
  }

  couper(muet: boolean) {
    this.volume.gain.value = muet ? 0 : 1;
  }

  get parle() {
    return this.enLecture || this.file.length > 0;
  }

  dire(phrase: string, langue: string = "fr") {
    const texte = pourLaVoix(phrase);
    if (!texte || !/[\p{L}\p{N}]/u.test(texte)) return;
    
    const ctrl = new AbortController();
    this.abortControllers.add(ctrl);

    // Élisée se tait depuis plus d'une seconde et demie (ou a été coupée) : c'est une nouvelle réponse.
    if (!this.enLecture && this.file.length === 0 && (this.nouvelleReponse || performance.now() - this.finDeLecture > 1500)) {
      this.derniereReponse = [];
    }
    this.nouvelleReponse = false;
    // Place réservée dans l'ordre des phrases : une synthèse plus rapide ne passe pas devant.
    const gardee = this.derniereReponse;
    const rang = gardee.push(null) - 1;
    const gen = this.generation;
    const debut = performance.now();
    const audio = fetch("/api/local/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: texte, langue }),
      signal: ctrl.signal,
    })
      .then(async (r) => (r.ok && r.status !== 204 ? this.ctx.decodeAudioData(await r.arrayBuffer()) : null))
      .then((b) => {
        console.log(`[Piper] ${Math.round(performance.now() - debut)}ms de synthèse (${texte.length} car., ${langue})`);
        if (b) gardee[rang] = b;
        return b;
      })
      .catch(() => null)
      .finally(() => this.abortControllers.delete(ctrl));

    this.file.push(audio);
    if (!this.enLecture) this.lire(gen);
  }

  private async lire(gen: number) {
    this.enLecture = true;
    this.onParle(true);
    while (this.file.length && gen === this.generation) {
      const buffer = await this.file.shift()!;
      if (!buffer || gen !== this.generation) continue;
      
      if (this.ctx.state === "suspended") await this.ctx.resume().catch(() => {});
      if (this.muted) { this.muteNode.gain.value = 1; this.muted = false; }
      
      if (gen !== this.generation) continue;
      
      await new Promise<void>((fin) => {
        const s = this.ctx.createBufferSource();
        s.buffer = buffer;
        s.connect(this.volume);
        s.onended = () => fin();
        this.source = s;
        this.onSon();
        s.start();
      });
      this.source = null;
    }
    if (gen === this.generation) {
      this.enLecture = false;
      this.enReecoute = false;
      this.finDeLecture = performance.now();
      this.onParle(false);
    }
  }

  /** Vrai s'il y a l'audio d'une réponse à réécouter et qu'Élisée se tait. */
  get reecoutable() {
    return this.derniereReponse.some((b) => b !== null) && !this.parle;
  }

  /**
   * Rejoue l'audio déjà reçu de la dernière réponse : aucune nouvelle synthèse, aucun appel au modèle,
   * aucun son ajouté. « Silence » et la prise de parole coupent la réécoute comme une réponse.
   */
  reecouter(): number {
    if (!this.reecoutable) return 0;
    const phrases = this.derniereReponse.filter((b): b is AudioBuffer => b !== null);
    this.enReecoute = true;
    this.file = phrases.map((b) => Promise.resolve(b));
    console.log(`[Réécouter] ${phrases.length} phrase(s), sans nouvelle synthèse`);
    this.lire(this.generation);
    return phrases.length;
  }

  interrompre() {
    this.generation++;
    this.file = [];
    // Après une coupure, la prochaine phrase ouvre une nouvelle réponse (sauf si on coupait une réécoute).
    if (!this.enReecoute) this.nouvelleReponse = true;
    this.enReecoute = false;
    
    for (const ctrl of this.abortControllers) ctrl.abort();
    this.abortControllers.clear();
    
    try {
      this.source?.stop();
      this.source?.disconnect();
    } catch {}
    
    this.source = null;
    
    this.muteNode.gain.value = 0;
    this.muted = true;
    
    if (this.enLecture) {
      this.enLecture = false;
      this.onParle(false);
    }
  }

  async fermer() {
    this.interrompre();
    await this.ctx.close().catch(() => {});
  }
}
