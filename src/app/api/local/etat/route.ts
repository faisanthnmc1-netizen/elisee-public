// Élisée local — vérifie que les services du Mac répondent (Ollama, Whisper, Piper français et espagnol).
const OLLAMA_URL = process.env.OLLAMA_URL || "http://127.0.0.1:11434";
const WHISPER_URL = process.env.WHISPER_URL || "http://127.0.0.1:8178/inference";
const PIPER_URL = process.env.PIPER_URL_FR || process.env.PIPER_URL || "http://127.0.0.1:5005/synthesize";
const PIPER_URL_ES = process.env.PIPER_URL_ES || "http://127.0.0.1:5006/synthesize";
import { MODELE } from "@/app/lib/eliseeLocal/modele";
const MODELE_EMPREINTES = process.env.OLLAMA_EMBED_MODEL || "bge-m3";

async function repond(url: string) {
  try {
    await fetch(url, { signal: AbortSignal.timeout(2000) });
    return true; // n'importe quelle réponse HTTP suffit : le service tourne
  } catch {
    return false;
  }
}

export async function GET() {
  let ollama = false;
  let modele = false;
  let empreintes = false;
  try {
    const res = await fetch(`${OLLAMA_URL}/api/tags`, { signal: AbortSignal.timeout(2000) });
    ollama = res.ok;
    const noms: string[] = ((await res.json())?.models ?? []).map((m: any) => String(m.name));
    const present = (n: string) => noms.some((x) => x === n || x === `${n}:latest` || x.startsWith(`${n}:`) && !n.includes(":"));
    modele = present(MODELE);
    empreintes = present(MODELE_EMPREINTES);
  } catch {}
  const whisper = await repond(new URL(WHISPER_URL).origin);
  const piper = await repond(PIPER_URL);
  // Voix espagnole : sans elle, l'espagnol passe par la voix macOS espagnole (secours de /api/local/tts).
  const piperEs = await repond(PIPER_URL_ES);
  return Response.json({
    ollama,
    modele,
    nomModele: MODELE,
    empreintes,
    whisper,
    piper,
    piperEs,
    voixMac: process.platform === "darwin",
  });
}
