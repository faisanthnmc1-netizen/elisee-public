// Élisée local — cerveau : relaie la conversation vers Ollama (API native, en flux NDJSON).
// L'API native permet de couper la « réflexion » de Qwen3 (think: false), de régler la taille
// du contexte et de garder le modèle chargé entre deux phrases (keep_alive).

const OLLAMA_URL = process.env.OLLAMA_URL || "http://127.0.0.1:11434";
import { MODELE, annoncerModele } from "@/app/lib/eliseeLocal/modele";
// 4096 et pas 2048 : consignes + souvenirs + outils + historique dépassent 2048 tokens, et Ollama
// couperait alors le DÉBUT du contexte (les consignes). L'historique est borné côté client en conséquence.
const CONTEXTE = Number(process.env.OLLAMA_NUM_CTX || 4096);

/**
 * Boucle intra-réponse : vrai si les 40 derniers caractères apparaissent déjà 3 fois dans le texte
 * (le modèle répète la même phrase). Linéaire, testé à chaque morceau reçu.
 */
function boucleDansReponse(texte: string): boolean {
  if (texte.length < 120) return false;
  const motif = texte.slice(-40);
  if (!/[\p{L}]/u.test(motif)) return false;
  let n = 0;
  for (let pos = texte.indexOf(motif); pos !== -1; pos = texte.indexOf(motif, pos + 1)) {
    if (++n >= 3) return true;
  }
  return false;
}

export async function POST(req: Request) {
  annoncerModele();
  let corps: any;
  try {
    corps = await req.json();
  } catch {
    return Response.json({ error: "JSON invalide" }, { status: 400 });
  }
  const messages = Array.isArray(corps?.messages) ? corps.messages : null;
  if (!messages) return Response.json({ error: "messages manquants" }, { status: 400 });

  const options: Record<string, number> = {
    num_ctx: CONTEXTE,
    temperature: 0.7,
    top_p: 0.8,
    top_k: 20,
    repeat_penalty: 1.25,
    repeat_last_n: 64,
    num_predict: 180, // réponses de 1 à 3 phrases, sans les couper en route
  };
  // Préchauffage : on ne génère qu'un mot, juste pour charger le modèle et mémoriser le début des consignes.
  if (typeof corps.num_predict === "number") options.num_predict = Math.max(1, Math.min(2048, corps.num_predict));

  // qwen3 : « /no_think » en fin de consignes, en plus de think: false (double sécurité). Inutile pour les autres modèles.
  const envoyes = messages.map((m: any) => ({ role: String(m.role), content: String(m.content ?? "") }));
  if (/^qwen3/i.test(MODELE) && envoyes[0]?.role === "system" && !envoyes[0].content.includes("/no_think")) {
    envoyes[0].content += "\n/no_think";
  }

  // On garde la main sur l'appel à Ollama pour pouvoir le couper en cas de boucle.
  const coupe = new AbortController();
  req.signal.addEventListener("abort", () => coupe.abort(), { once: true });

  let res: Response;
  const debut = Date.now();
  try {
    res = await fetch(`${OLLAMA_URL}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: MODELE,
        messages: envoyes,
        stream: true,
        think: false, // paramètre de premier niveau de /api/chat (pas dans options) ; ignoré par les modèles sans ce mode
        keep_alive: "60m",
        options,
      }),
      signal: coupe.signal,
    });
  } catch (e: any) {
    return Response.json(
      { error: "Ollama ne répond pas. Lance : brew services restart ollama", detail: String(e?.message ?? e) },
      { status: 503 },
    );
  }
  if (!res.ok || !res.body) {
    const texte = await res.text().catch(() => "");
    return Response.json({ error: `Ollama a répondu ${res.status}`, detail: texte.slice(0, 500) }, { status: 502 });
  }
  // Relais du flux NDJSON ligne par ligne : mesure du TTFT et coupure si le modèle boucle dans sa réponse.
  let premier = true;
  let texte = "";
  let reste = "";
  let coupee = false;
  const dec = new TextDecoder();
  const enc = new TextEncoder();
  const relais = new TransformStream<Uint8Array, Uint8Array>({
    transform(morceau, ctrl) {
      if (coupee) return;
      if (premier && options.num_predict > 1) {
        premier = false;
        console.log(`[TTFT] ${Date.now() - debut}ms (${MODELE}, ${envoyes.length} messages)`);
      }
      reste += dec.decode(morceau, { stream: true });
      const lignes = reste.split("\n");
      reste = lignes.pop() ?? "";
      for (const ligne of lignes) {
        if (!ligne.trim()) continue;
        try {
          texte += JSON.parse(ligne)?.message?.content ?? "";
        } catch {}
        if (boucleDansReponse(texte)) {
          coupee = true;
          console.warn(`[Élisée local] Boucle dans la réponse, flux coupé : « ${texte.slice(-60)} »`);
          ctrl.enqueue(enc.encode(JSON.stringify({ model: MODELE, message: { role: "assistant", content: "" }, done: true, done_reason: "boucle" }) + "\n"));
          coupe.abort();
          ctrl.terminate();
          return;
        }
        ctrl.enqueue(enc.encode(ligne + "\n"));
      }
    },
    flush(ctrl) {
      if (!coupee && reste.trim()) ctrl.enqueue(enc.encode(reste + "\n"));
    },
  });
  return new Response(res.body.pipeThrough(relais), {
    headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" },
  });
}
