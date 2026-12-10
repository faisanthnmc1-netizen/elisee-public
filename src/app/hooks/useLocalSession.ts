/**
 * Élisée local — même interface que useRealtimeSession, mais tout tourne sur le Mac :
 * Silero (navigateur) → Whisper → Ollama/Qwen → Piper. Aucun appel à OpenAI.
 */
import { useCallback, useRef, useState } from "react";
import { useEvent } from "../contexts/EventContext";
import { useTranscript } from "../contexts/TranscriptContext";
import { SessionStatus } from "../types";
import type { ConnectOptions, RealtimeSessionCallbacks } from "./useRealtimeSession";
import { demarrerMicro, versWav, HautParleur, fluxMicroActif } from "../lib/eliseeLocal/audio";
import { useVad } from "./useVad";
import { reservoirOutils, SelecteurOutils, chargerOutilsCustom } from "../lib/eliseeLocal/outils";
import { ConversationLocale } from "../lib/eliseeLocal/conversation";

type Micro = Awaited<ReturnType<typeof demarrerMicro>>;

/** Salutation brève selon l'heure locale. */
function salutation() {
  const h = new Date().getHours();
  if (h < 5) return "Élisée prêt, Jaf. On travaille ?";
  if (h < 12) return "Prêt, Jaf. On attaque quoi ?";
  if (h < 18) return "Prêt, Jaf. On continue ?";
  return "Prêt, Jaf. On finit quoi ?";
}

export function useLocalSession(callbacks: RealtimeSessionCallbacks = {}) {
  const [status, setStatus] = useState<SessionStatus>("DISCONNECTED");
  // Vrai pendant qu'Élisée parle (suivi par HautParleur.onParle) : affiche le bouton « Silence ».
  const [parle, setParle] = useState(false);
  const { logClientEvent, logServerEvent, clearEvents } = useEvent();
  const { addTranscriptMessage, updateTranscriptMessage, updateTranscriptItem, addTranscriptBreadcrumb, clearTranscript } = useTranscript();

  const micro = useRef<Micro | null>(null);
  const hp = useRef<HautParleur | null>(null);
  const conv = useRef<ConversationLocale | null>(null);
  const selecteur = useRef<SelecteurOutils | null>(null);
  const cleOutilsCustom = useRef("");
  const modePTT = useRef(false); // « appuyer pour parler » actif
  const boutonEnfonce = useRef(false);
  const finBouton = useRef(0);
  const texteEnAttente = useRef<string | null>(null);
  // Une seule salutation par chargement de la page, même après « Couper » puis reconnexion.
  const hasGreeted = useRef(false);
  // Vrai entre le début et la fin d'une lecture Piper : seul moment où le barge-in auto agit.
  const piperActif = useRef(false);

  const updateStatus = useCallback(
    (s: SessionStatus) => {
      setStatus(s);
      callbacks.onConnectionChange?.(s);
      logClientEvent({}, s);
    },
    [callbacks],
  );

  const interrupt = useCallback(() => {
    conv.current?.interrompre();
    hp.current?.interrompre();
  }, []);

  // Barge-in automatique : Jaf parle par-dessus Élisée (énergie micro > seuil pendant 150 ms) → on coupe.
  // On coupe aussi la génération en cours, sinon les phrases suivantes du modèle relanceraient Piper.
  const vad = useVad({
    onSpeechDetected: () => {
      if (!piperActif.current || modePTT.current) return;
      console.log("[Barge-in] Parole par-dessus Élisée : coupure.");
      interrupt();
    },
  });

  const ecouter = useCallback(async (audio: Float32Array) => {
    if (modePTT.current && !boutonEnfonce.current && Date.now() - finBouton.current > 1500) return;
    const debut = performance.now();
    try {
      // La langue de la conversation (fr/es) part avec l'audio : Whisper ne force plus le français en espagnol.
      const langue = conv.current?.langue === "es" ? "es" : "fr";
      const r = await fetch(`/api/local/stt?langue=${langue}`, { method: "POST", headers: { "Content-Type": "audio/wav" }, body: versWav(audio) });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || `Whisper ${r.status}`);
      logServerEvent({ type: "local.stt", texte: data.text, ms: Math.round(performance.now() - debut) });
      if (data.text) conv.current?.repondre(data.text);
    } catch (e: any) {
      logClientEvent({ message: String(e?.message ?? e) }, "error.local_stt");
      addTranscriptBreadcrumb("Élisée local : oreilles indisponibles", { erreur: String(e?.message ?? e) });
    }
  }, []);

  const connect = useCallback(
    async ({ initialAgents, extraContext }: ConnectOptions) => {
      // Si une session est déjà active, ne pas la couper (double-invoke React strict mode ou HMR).
      // On republie CONNECTED : App vient de passer en CONNECTING avant d'appeler connect().
      if (micro.current || conv.current) {
        updateStatus("CONNECTED");
        return;
      }
      // Nouvelle session : on repart d'un transcript et de logs vides.
      clearTranscript();
      clearEvents();
      updateStatus("CONNECTING");
      try {
        const etat = await fetch("/api/local/etat").then((r) => r.json());
        logServerEvent({ type: "local.etat", ...etat });
        if (!etat.ollama || !etat.modele) {
          throw new Error(
            !etat.ollama
              ? "Ollama ne tourne pas. Lance : brew services restart ollama"
              : `Le modèle ${etat.nomModele} n'est pas installé. Lance : ollama pull ${etat.nomModele}`,
          );
        }
        if (!etat.whisper) addTranscriptBreadcrumb("Whisper ne répond pas : tu peux écrire, mais pas parler.", etat);
        if (!etat.piper) addTranscriptBreadcrumb("Piper ne répond pas : voix macOS utilisée en secours.", etat);

        const haut = new HautParleur();
        await haut.reveiller();
        haut.onParle = (enCours) => {
          piperActif.current = enCours;
          micro.current?.regler(enCours);
          setParle(enCours);
        };
        haut.onSon = () => {
          vad.signalerDebutLecture(); // masque 200 ms au début de chaque phrase (écho de Piper)
          conv.current?.mesurerAudio();
        };
        hp.current = haut;

        // Outils custom actifs (tools-custom.local.json) : relus à chaque connexion ; le sélecteur est
        // reconstruit si la liste a changé (les empreintes déjà calculées restent en cache côté serveur).
        const custom = await chargerOutilsCustom();
        const cleCustom = custom.map((o) => `${o.nom}:${o.description}`).join("|");
        if (!selecteur.current || cleOutilsCustom.current !== cleCustom) {
          selecteur.current = new SelecteurOutils(reservoirOutils(custom));
          cleOutilsCustom.current = cleCustom;
        }
        const sel = selecteur.current;
        sel.preparer(); // en arrière-plan : la première fois, ~1 minute ; ensuite instantané (cache)
        logClientEvent({ outils: sel.outils.length }, "local.outils");

        const lireJson = async (url: string) => {
          const r = await fetch(url).catch(() => null);
          return r?.ok ? await r.json().catch(() => null) : null;
        };
        const [memoireJson, actif] = await Promise.all([lireJson("/api/local/memoire"), lireJson("/api/local/contexte")]);
        const memoire: string = memoireJson?.contenu ?? "";

        const c = new ConversationLocale(sel, {
          onPhraseJaf: (id, t) => addTranscriptMessage(id, "user", t),
          onDebutReponse: (id) => addTranscriptMessage(id, "assistant", ""),
          onMorceauReponse: (id, m) => updateTranscriptMessage(id, m, true),
          onFinReponse: (id) => updateTranscriptItem(id, { status: "DONE" }),
          onOutil: (nom, args, resultat) =>
            resultat === undefined
              ? addTranscriptBreadcrumb(`function call: ${nom}`, { protege: true })
              : addTranscriptBreadcrumb(`function call result: ${nom}`, { protege: true, ok: (resultat as any)?.ok ?? null }),
          onErreur: (m) => {
            logClientEvent({ message: m }, "error.local");
            addTranscriptBreadcrumb("Élisée local : erreur", { erreur: m });
          },
          dire: (p, langue) => haut.dire(p, langue),
        }, { ...(extraContext ?? {}), addTranscriptBreadcrumb }, memoire, actif ?? undefined);
        conv.current = c;
        c.prechauffer();

        if (new URLSearchParams(window.location.search).get("micro") === "on") {
          try {
            micro.current = await demarrerMicro({
              onDebutParole: () => {
                // Jaf reprend la parole : Élisée se tait IMMÉDIATEMENT (sans attendre Whisper).
                console.log("[VAD] Parole détectée : coupure immédiate.");
                interrupt();
              },
              onFinParole: (audio) => ecouter(audio),
            });
            const flux = fluxMicroActif();
            if (flux) {
              vad.demarrer(flux).catch((e) => {
                console.warn("[Barge-in] Détecteur indisponible :", e);
                logClientEvent({ message: String(e?.message ?? e) }, "error.local_bargein");
              });
            }
          } catch (e: any) {
            // Sans micro, Élisée reste joignable par écrit (et continue de parler).
            const m = String(e?.message ?? e);
            console.warn("[Élisée local] Micro indisponible :", e);
            logClientEvent({ message: m, nom: e?.name }, "error.local_micro");
            addTranscriptBreadcrumb(
              e?.name === "NotAllowedError"
                ? "Micro refusé : autorise le micro pour localhost dans le navigateur. En attendant, écris-moi."
                : "Micro indisponible : écris-moi en attendant.",
              { erreur: m },
            );
          }
        } else {
          addTranscriptBreadcrumb("Micro desactive : mode ecrit actif.", {});
        }
        updateStatus("CONNECTED");
      } catch (err: any) {
        console.error("[Élisée local] Échec de connexion :", err);
        logClientEvent({ message: String(err?.message ?? err) }, "error.connect_failed");
        addTranscriptBreadcrumb("Élisée local : connexion impossible", { erreur: String(err?.message ?? err) });
        disconnect();
        throw err;
      }
    },
    [callbacks, updateStatus],
  );

  const disconnect = useCallback(() => {
    conv.current?.interrompre();
    conv.current = null;
    micro.current?.detruire().catch(() => {});
    micro.current = null;
    vad.arreter();
    piperActif.current = false;
    hp.current?.fermer();
    hp.current = null;
    setParle(false);
    updateStatus("DISCONNECTED");
  }, [updateStatus]);

  const sendUserText = useCallback((text: string) => {
    if (!conv.current) throw new Error("Élisée local n'est pas connecté");
    hp.current?.interrompre();
    conv.current.repondre(text);
  }, []);

  /** Traduit les quelques événements Realtime qu'App.tsx envoie. */
  const sendEvent = useCallback((ev: any) => {
    switch (ev?.type) {
      case "session.update": {
        const td = ev.session?.audio?.input?.turn_detection ?? ev.session?.turn_detection;
        modePTT.current = td === null;
        break;
      }
      case "conversation.item.create": {
        const t = ev.item?.content?.find((c: any) => c.type === "input_text")?.text;
        if (t) texteEnAttente.current = t;
        break;
      }
      case "response.create": {
        const t = texteEnAttente.current;
        texteEnAttente.current = null;
        if (t && conv.current) {
          if (t === "hi") {
            // « hi » est le message caché qui déclenche la salutation au démarrage : une seule fois.
            if (!hasGreeted.current) {
              hasGreeted.current = true;
              conv.current.annoncer(salutation());
            }
          } else {
            conv.current.repondre(t, { afficherJaf: false });
          }
        }
        break;
      }
      case "input_audio_buffer.clear":
        interrupt();
        boutonEnfonce.current = true;
        break;
      case "input_audio_buffer.commit":
        boutonEnfonce.current = false;
        finBouton.current = Date.now();
        // Force la fin de la phrase en cours, puis réécoute.
        micro.current?.pause().then(() => micro.current?.reprendre());
        break;
    }
  }, []);

  const mute = useCallback((m: boolean) => {
    hp.current?.couper(m);
  }, []);

  const pushToTalkStart = useCallback(() => sendEvent({ type: "input_audio_buffer.clear" }), []);
  const pushToTalkStop = useCallback(() => sendEvent({ type: "input_audio_buffer.commit" }), []);

  // Réécouter : fonctions simples (aucun nouveau hook, pour qu'une mise à jour à chaud ne remonte pas la session).
  // Un haut-parleur créé avant la mise à jour n'a pas reecouter : le bouton n'apparaît qu'après reconnexion.
  const peutReecouter = () => {
    const h = hp.current as (HautParleur & { reecoutable?: boolean }) | null;
    return !!h && typeof h.reecouter === "function" && !!h.reecoutable;
  };
  const reecouter = () => {
    if (!peutReecouter()) return;
    hp.current!.reecouter();
  };

  return { status, parle, connect, disconnect, sendUserText, sendEvent, mute, pushToTalkStart, pushToTalkStop, interrupt, peutReecouter, reecouter } as const;
}
