import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

// Élisée local — empreintes de sens (embeddings) pour choisir les outils utiles à chaque phrase.
// Les empreintes des outils sont gardées dans data/empreintes-outils.json : calculées une seule fois.
const OLLAMA_URL = process.env.OLLAMA_URL || "http://127.0.0.1:11434";
const MODELE = process.env.OLLAMA_EMBED_MODEL || "bge-m3";
const FICHIER = join(process.cwd(), "data", "empreintes-outils.json");

let cache: Record<string, number[]> | null = null;

async function chargerCache() {
  if (cache) return cache;
  try {
    cache = JSON.parse(await readFile(FICHIER, "utf8"));
  } catch {
    cache = {};
  }
  return cache!;
}

const cle = (t: string) => createHash("sha1").update(MODELE + "\n" + t).digest("hex");

export async function POST(req: Request) {
  let textes: string[];
  let garder = false;
  try {
    const corps = await req.json();
    textes = (corps?.textes ?? []).map((t: unknown) => String(t).slice(0, 2000));
    garder = Boolean(corps?.garder);
  } catch {
    return Response.json({ error: "JSON invalide" }, { status: 400 });
  }
  if (!textes.length) return Response.json({ vecteurs: [] });

  const c = await chargerCache();
  const manquants = [...new Set(textes.filter((t) => !c[cle(t)]))];

  // Par paquets de 32 pour ne pas saturer Ollama.
  for (let i = 0; i < manquants.length; i += 32) {
    const paquet = manquants.slice(i, i + 32);
    let res: Response;
    try {
      res = await fetch(`${OLLAMA_URL}/api/embed`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: MODELE, input: paquet, keep_alive: "30m" }),
        signal: AbortSignal.timeout(120000),
      });
    } catch (e: any) {
      return Response.json({ error: "Ollama ne répond pas.", detail: String(e?.message ?? e) }, { status: 503 });
    }
    if (!res.ok) return Response.json({ error: `Ollama a répondu ${res.status}` }, { status: 502 });
    const data = await res.json();
    paquet.forEach((t, j) => {
      c[cle(t)] = data.embeddings[j];
    });
  }

  if (garder && manquants.length) {
    await mkdir(join(process.cwd(), "data"), { recursive: true });
    await writeFile(FICHIER, JSON.stringify(c));
  }
  const vecteurs = textes.map((t) => c[cle(t)]);
  // Les phrases de Jaf ne sont pas gardées sur disque.
  if (!garder) for (const t of manquants) delete c[cle(t)];
  return Response.json({ vecteurs });
}
