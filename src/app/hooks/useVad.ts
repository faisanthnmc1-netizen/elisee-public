/**
 * Élisée — barge-in automatique : détecte que Jaf commence à parler (énergie RMS du micro)
 * pour couper Piper sans attendre Silero ni Whisper.
 *
 * - Grâce : le signal n'est envoyé que si l'énergie reste au-dessus du seuil pendant `graceMs`
 *   consécutives (un claquement de porte, plus bref, est ignoré).
 * - Masquage : rien n'est envoyé pendant `masquageMs` après le début de chaque phrase de Piper
 *   (le temps que l'annulation d'écho s'accroche), via `signalerDebutLecture()`.
 *
 * L'AudioContext est partagé et n'est JAMAIS fermé (Safari le laisserait suspendu s'il était
 * recréé sans geste utilisateur) : à l'arrêt, on se contente de débrancher les nœuds.
 */
import { useCallback, useRef } from "react";

export interface OptionsVad {
  onSpeechDetected: () => void;
  seuil?: number;
  graceMs?: number;
  masquageMs?: number;
}

let contexteVad: AudioContext | null = null;
let moduleCharge: Promise<void> | null = null;

async function obtenirContexte(): Promise<AudioContext> {
  if (!contexteVad) contexteVad = new AudioContext();
  const ctx = contexteVad;
  if (!moduleCharge) {
    moduleCharge = ctx.audioWorklet.addModule("/vad-rms.worklet.js").catch((e) => {
      moduleCharge = null;
      throw e;
    });
  }
  await moduleCharge;
  if (ctx.state === "suspended") {
    await Promise.race([ctx.resume(), new Promise<void>((ok) => setTimeout(ok, 500))]).catch(() => {});
  }
  return ctx;
}

export function useVad({ onSpeechDetected, seuil = 0.02, graceMs = 150, masquageMs = 200 }: OptionsVad) {
  const rappel = useRef(onSpeechDetected);
  rappel.current = onSpeechDetected;

  const source = useRef<MediaStreamAudioSourceNode | null>(null);
  const noeud = useRef<AudioWorkletNode | null>(null);
  const debutVoix = useRef<number | null>(null); // en secondes (horloge du worklet)
  const dejaSignale = useRef(false);
  const masqueJusqua = useRef(0); // performance.now()

  const arreter = useCallback(() => {
    if (noeud.current) noeud.current.port.onmessage = null;
    try { source.current?.disconnect(); } catch {}
    try { noeud.current?.disconnect(); } catch {}
    source.current = null;
    noeud.current = null;
    debutVoix.current = null;
    dejaSignale.current = false;
  }, []);

  const demarrer = useCallback(
    async (flux: MediaStream) => {
      arreter();
      const ctx = await obtenirContexte();
      const src = ctx.createMediaStreamSource(flux);
      const n = new AudioWorkletNode(ctx, "vad-rms", {
        numberOfInputs: 1,
        numberOfOutputs: 1, // sortie muette branchée sur destination : garantit que Safari tire le nœud
        processorOptions: { seuil },
      });
      n.port.onmessage = (e: MessageEvent<{ type: "voix" | "silence"; t: number }>) => {
        const { type, t } = e.data;
        if (type === "silence") {
          debutVoix.current = null;
          dejaSignale.current = false;
          return;
        }
        if (performance.now() < masqueJusqua.current) {
          // Énergie pendant le masquage : on ne la compte pas dans la grâce.
          debutVoix.current = null;
          return;
        }
        if (debutVoix.current === null) debutVoix.current = t;
        if (!dejaSignale.current && (t - debutVoix.current) * 1000 >= graceMs) {
          dejaSignale.current = true; // un seul signal par prise de parole
          rappel.current();
        }
      };
      src.connect(n);
      n.connect(ctx.destination);
      source.current = src;
      noeud.current = n;
    },
    [arreter, seuil, graceMs],
  );

  /** À appeler au début de chaque lecture Piper : ouvre la fenêtre de masquage. */
  const signalerDebutLecture = useCallback(() => {
    masqueJusqua.current = performance.now() + masquageMs;
    debutVoix.current = null;
  }, [masquageMs]);

  const reglerSeuil = useCallback((s: number) => noeud.current?.port.postMessage({ seuil: s }), []);

  return { demarrer, arreter, signalerDebutLecture, reglerSeuil } as const;
}
