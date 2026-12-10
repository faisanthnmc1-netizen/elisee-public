import { NextResponse } from "next/server";
import { readFile } from "fs/promises";
import path from "path";
import { corrigerTranscription } from "../../../lib/eliseeLocal/stt-corrections";

// Corrections personnelles (hors git), relues à chaque phrase : on peut enrichir le fichier sans redémarrer.
async function correctionsLocales(): Promise<[RegExp, string][]> {
  try {
    const brut = JSON.parse(await readFile(path.join(process.cwd(), "stt-corrections.local.json"), "utf8"));
    return (Array.isArray(brut) ? brut : [])
      .filter((c: unknown) => Array.isArray(c) && typeof c[0] === "string" && typeof c[1] === "string")
      .map(([motif, remplacement]: [string, string]) => [new RegExp(motif, "gi"), remplacement] as [RegExp, string]);
  } catch {
    return [];
  }
}

// Élisée local — oreilles : relaie l'audio du navigateur (WAV 16 kHz) vers whisper.cpp (whisper-server) sur le Mac.
const WHISPER_URL = process.env.WHISPER_URL || "http://127.0.0.1:8178/inference";
// Vocabulaire soufflé à Whisper (noms propres) : ELISEE_STT_PROMPT dans .env.local, sinon ce défaut.
const STT_PROMPT = process.env.ELISEE_STT_PROMPT || "Jaf, Élisée, Ollama, qwen.";

// Phrases que Whisper « invente » sur du silence ou du bruit, en français et en espagnol.
const HALLUCINATIONS = [
  "sous-titres réalisés par",
  "sous-titrage",
  "amara.org",
  "merci d'avoir regardé",
  "merci de votre attention",
  "abonnez-vous",
  "radio-canada",
  "subtítulos realizados por",
  "subtitulado por",
  "gracias por ver",
  "suscríbete",
];

/**
 * Langue demandée à Whisper : celle de la conversation (?langue=fr|es, envoyée par la fenêtre).
 * En français, forcée (comme avant : pas de bascule intempestive). En espagnol, « auto » : Whisper
 * reconnaît l'espagnol et aussi le français de « reviens au français ». Sans paramètre : français.
 */
function langueWhisper(req: Request): "fr" | "auto" {
  const l = new URL(req.url).searchParams.get("langue");
  return l === "es" ? "auto" : "fr";
}

export async function POST(req: Request) {
  try {
    const audio = await req.arrayBuffer();
    if (audio.byteLength < 2000) return NextResponse.json({ text: "" });

    const form = new FormData();
    form.append("file", new Blob([audio], { type: "audio/wav" }), "parole.wav");
    form.append("response_format", "json");
    form.append("temperature", "0");
    form.append("language", langueWhisper(req));
    form.append("prompt", STT_PROMPT); // whisper.cpp server : équivalent de initial_prompt

    const res = await fetch(WHISPER_URL, { method: "POST", body: form, signal: AbortSignal.timeout(30000) });
    if (!res.ok) {
      return NextResponse.json({ error: `Whisper a répondu ${res.status}` }, { status: 502 });
    }
    const data = await res.json();
    let text = String(data.text ?? "").replace(/\[[^\]]*\]|\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
    const bas = text.toLowerCase();
    if (text.length < 2 || HALLUCINATIONS.some((h) => bas.includes(h))) text = "";
    if (text) text = corrigerTranscription(text, await correctionsLocales());
    return NextResponse.json({ text });
  } catch (e: any) {
    return NextResponse.json(
      { error: "Le serveur Whisper ne répond pas. Lance : launchctl kickstart -k gui/$(id -u)/fr.elisee.whisper", detail: String(e?.message ?? e) },
      { status: 503 },
    );
  }
}
