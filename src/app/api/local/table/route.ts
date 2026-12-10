// Table des camarades : lecture libre en local, ajouts bornés par voie.
// - Jaf écrit depuis la fenêtre (son avis, ses réponses, le sujet, et les relais qu'il apporte).
// - Claude écrit par l'outil local (scripts/table-camarade.cjs), seulement à sa place.
// - Élisée ne répond que par « elisee_repond » : un appel au modèle local, sans outil, sur un avis précis
//   (l'avis ciblé et sa question priment ; le sujet général n'est qu'un contexte, cf. demandeElisee.ts).
// - Gemini et DeepSeek n'ont pas de voie directe : leurs avis arrivent relayés par Jaf ou par Relais.
//   « sortie » prépare le texte d'UN avis à porter à la main dans leur interface habituelle ; le retour
//   revient par « relais ». Aucune requête ne part d'ici vers Gemini ou DeepSeek.
// - Sous-fils : chaque ajout renvoie le fil où il est arrivé (« Envoyé dans … ») ; un même avis relayé deux fois
//   dans le même fil, par Jaf ou par Relais, n'est gardé qu'une fois (cf. table.ts et lib/tableFils.ts).
// Un avis ne déclenche aucune action et ne donne aucun accès à l'atelier ni aux données privées.
import {
  ajouterAvis, lireTable, majSujet, presences, trouverAvis, enregistrerSortie, etatSorties,
  PLACES, RELAYEURS, TableErreur, MAX_TEXTE, type Relayeur,
} from "@/app/lib/eliseeServeur/table";
import { messagesReponse } from "@/app/lib/eliseeServeur/demandeElisee";
import { indexer } from "@/app/lib/tableFils";

const reply = (value: unknown, status = 200) =>
  Response.json(value, { status, headers: { "Cache-Control": "no-store" } });

const actif = () => process.env.NEXT_PUBLIC_ELISEE_MODE === "local";
const DIRECTS: Record<string, "fenetre" | "outil-local"> = { Jaf: "fenetre", Claude: "outil-local" };
const RELAYABLES = ["Gemini", "DeepSeek", "Claude"];

/** Pourquoi il n'y a pas de liaison directe, service par service (vérifié le 5 décembre 2026). */
const LIAISONS = {
  Gemini: "Pas de liaison directe : l'accès gratuit à l'API demande de créer une clé et d'accepter les conditions de Google sur les données. Rien de cela n'est autorisé à ce jour : relais à la main.",
  DeepSeek: "Pas de liaison directe : l'API est payante (solde prépayé). Relais à la main.",
};
function erreur(e: unknown) {
  if (e instanceof TableErreur) {
    const statut = ["INTROUVABLE"].includes(e.code) ? 404 : ["CLE_CONFLIT"].includes(e.code) ? 409 : ["ESPACE_REFUSE", "STOCKAGE"].includes(e.code) ? 503 : 400;
    return reply({ ok: false, code: e.code, message: e.message }, statut);
  }
  return reply({ ok: false, code: "INTERNE" }, 500);
}

export async function GET() {
  if (!actif()) return reply(null, 503);
  try {
    const t = await lireTable();
    const idx = indexer(t.avis);
    const fils = t.avis.filter((a) => idx.estRacine(a)).flatMap((d) => idx.sommaire(d.id));
    return reply({ ok: true, places: PLACES, sujet: t.sujet, avis: t.avis, presences: presences(t), sorties: etatSorties(t), liaisons: LIAISONS, fils });
  } catch (e) { return erreur(e); }
}

async function reponseElisee(avisId: unknown) {
  const t = await lireTable();
  const cible = trouverAvis(t, avisId);
  const base = process.env.OLLAMA_URL || "http://127.0.0.1:11434";
  const modele = process.env.ELISEE_MODEL;
  if (!/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(base) || !modele)
    return reply({ ok: false, code: "MODELE_INDISPONIBLE" }, 503);
  let r: Response;
  try {
    r = await fetch(base + "/api/chat", {
      method: "POST", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(120000),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: modele, stream: false, think: false,
        // L'avis ciblé (et son fil) est la demande ; le sujet général n'est qu'un contexte.
        messages: messagesReponse(t, cible),
        options: { temperature: 0.3, num_predict: 220 },
      }),
    });
  } catch { return reply({ ok: false, code: "MODELE_INDISPONIBLE" }, 503); }
  if (!r.ok) return reply({ ok: false, code: "MODELE_INDISPONIBLE" }, 503);
  const message = (await r.json().catch(() => null))?.message;
  if (!message || message.tool_calls?.length) return reply({ ok: false, code: "REPONSE_REFUSEE" }, 502);
  const texte = String(message.content ?? "").replace(/<think>[\s\S]*?<\/think>/g, "").trim().slice(0, MAX_TEXTE);
  if (!texte) return reply({ ok: false, code: "REPONSE_VIDE" }, 502);
  const { avis, fil } = await ajouterAvis({ auteur: "Élisée", texte, voie: "modele-local", repondA: cible.id, modele });
  return reply({ ok: true, avis, fil });
}

export async function POST(req: Request) {
  if (!actif()) return reply(null, 503);
  const host = req.headers.get("host");
  const origin = req.headers.get("origin");
  if (!host || !origin || origin !== `http://${host}`) return reply(null, 403);
  let corps: any;
  try { corps = JSON.parse(await req.text()); } catch { return reply(null, 400); }
  if (!corps || typeof corps !== "object" || Array.isArray(corps)) return reply(null, 400);
  try {
    switch (corps.action) {
      case "avis": {
        const voie = DIRECTS[corps.auteur];
        if (!voie) return reply({ ok: false, code: "AUTEUR_INVALIDE" }, 400);
        const { avis, deja, fil } = await ajouterAvis({ auteur: corps.auteur, texte: corps.texte, voie, repondA: corps.repondA || undefined, cle: corps.cle, titre: corps.titre });
        return reply({ ok: true, avis, deja, fil });
      }
      case "relais": {
        if (!RELAYABLES.includes(corps.auteur)) return reply({ ok: false, code: "AUTEUR_INVALIDE" }, 400);
        const rp = corps.relaisPar ?? "Jaf";
        if (!RELAYEURS.includes(rp)) return reply({ ok: false, code: "RELAIS_INVALIDE" }, 400);
        const { avis, deja, fil } = await ajouterAvis({
          auteur: corps.auteur, texte: corps.texte, voie: "relais", relaisPar: rp as Relayeur, repondA: corps.repondA || undefined, cle: corps.cle, titre: corps.titre,
        });
        return reply({ ok: true, avis, deja, fil });
      }
      case "sortie":
        return reply({ ok: true, ...(await enregistrerSortie({ avisId: corps.avisId, vers: corps.vers, par: corps.par })) });
      case "elisee_repond":
        return await reponseElisee(corps.avisId);
      case "sujet":
        return reply({ ok: true, sujet: await majSujet(corps) });
      default:
        return reply(null, 400);
    }
  } catch (e) { return erreur(e); }
}
