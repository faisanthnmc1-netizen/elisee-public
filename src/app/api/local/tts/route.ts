import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

// Un serveur Piper par voix : français (fr_FR-tom-medium) sur 5005, espagnol (es_ES-davefx-medium) sur 5006.
const PIPER_FR = process.env.PIPER_URL_FR || "http://127.0.0.1:5005/synthesize";
const PIPER_ES = process.env.PIPER_URL_ES || "http://127.0.0.1:5006/synthesize";
const MOTEUR = (process.env.ELISEE_TTS || "piper").toLowerCase();
const VOIX_MAC = process.env.ELISEE_VOIX_MAC || "Rocko (Français (France))";
// Secours espagnol : sans voix espagnole, une phrase en espagnol était lue par la voix française.
const VOIX_MAC_ES = process.env.ELISEE_VOIX_MAC_ES || "Mónica";
const LENTEUR = Number(process.env.PIPER_LENGTH_SCALE || 0.9);

const executer = promisify(execFile);

async function voixPiper(texte: string, langue: string = "fr"): Promise<ArrayBuffer> {
  const url = langue === "es" ? PIPER_ES : PIPER_FR;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: texte, length_scale: LENTEUR }),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`Piper a répondu ${res.status}`);
  return res.arrayBuffer();
}

async function voixMac(texte: string, langue: string = "fr"): Promise<ArrayBuffer> {
  if (process.platform !== "darwin") throw new Error("La voix macOS n'existe que sur Mac.");
  const fichier = join(tmpdir(), `elisee-${randomUUID()}.wav`);
  try {
    await executer("/usr/bin/say", ["-v", langue === "es" ? VOIX_MAC_ES : VOIX_MAC, "--file-format=WAVE", "--data-format=LEI16@22050", "-o", fichier, texte], {
      timeout: 20000,
    });
    const buf = await readFile(fichier);
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
  } finally {
    unlink(fichier).catch(() => {});
  }
}

export async function POST(req: Request) {
  let corps: any = {};
  try {
    corps = await req.json();
  } catch {
    return Response.json({ error: "JSON invalide" }, { status: 400 });
  }

  let texte = String(corps?.text ?? "");
  // Toute valeur autre que « es » retombe sur le français.
  const langue = String(corps?.langue ?? "fr").toLowerCase() === "es" ? "es" : "fr";
  texte = texte.replace(/^[\s-]+/, "").slice(0, 1200).trim();
  if (!texte) return new Response(null, { status: 204 });

  const ordre = MOTEUR === "mac" ? [voixMac, voixPiper] : [voixPiper, voixMac];
  let derniereErreur: unknown = null;

  for (const moteur of ordre) {
    try {
      const audio = await moteur(texte, langue);
      return new Response(audio, {
        headers: {
          "Content-Type": "audio/wav",
          "Cache-Control": "no-store",
          "X-Elisee-Voix": moteur === voixMac ? "mac" : "piper",
          "X-Elisee-Langue": langue,
        },
      });
    } catch (e) {
      derniereErreur = e;
    }
  }

  return Response.json(
    { error: "Aucune voix disponible (Piper et macOS ont échoué).", detail: String((derniereErreur as any)?.message ?? derniereErreur) },
    { status: 503 }
  );
}
