#!/usr/bin/env node
// Pont Relais — porte UN avis vers Gemini ou DeepSeek, et rapporte leur réponse à la table.
// Relais n'est pas une connexion directe : elle recopie à la main dans l'interface habituelle du camarade.
//
//   node scripts/pont-relais.cjs exporter <id-avis> [Gemini|DeepSeek]
//     → Affiche le texte d'un seul avis à porter. Avec un destinataire, la sortie est notée à la table
//       (« en attente de retour ») ; la rejouer réutilise la même sortie.
//   node scripts/pont-relais.cjs retour <id-avis> <Gemini|DeepSeek> "texte de la réponse"
//     → Ajoute la réponse, liée à l'avis, « relayé par Relais ». Rejouer le même retour ne crée pas de doublon.
//   node scripts/pont-relais.cjs relayer <id-cible> <Gemini|DeepSeek|Claude> "avis signé"
//     → Porte un avis signé dans le fil de <id-cible> (tête d'un sous-fil, ou un avis précis dedans), « relayé par Relais ».
//       Le reçu dit dans quel fil il est arrivé. Le même avis déjà relayé dans ce fil (par Jaf ou Relais) n'est pas doublé ;
//       le même texte porté dans un autre sous-fil fait un second avis, légitime.
//   node scripts/pont-relais.cjs lire
//
// Port : TABLE_PORT (3000 par défaut, celui du Dock).
const { createHash } = require("node:crypto");
const port = Number(process.env.TABLE_PORT || 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("TABLE_PORT invalide");
const hote = `127.0.0.1:${port}`;
const url = `http://${hote}/api/local/table`;
const CAMARADES = ["Gemini", "DeepSeek"];
const SIGNATAIRES = ["Gemini", "DeepSeek", "Claude"];

async function appeler(corps) {
  const r = await fetch(url, {
    method: corps ? "POST" : "GET",
    redirect: "error",
    headers: corps ? { "Content-Type": "application/json", Origin: `http://${hote}` } : {},
    body: corps ? JSON.stringify(corps) : undefined,
  });
  const j = await r.json().catch(() => null);
  if (!r.ok || !j?.ok) throw new Error(`Refusé (${r.status}) ${j?.code ?? ""}`);
  return j;
}

function afficher(t) {
  console.log(`Chantier : ${t.sujet.chantier}\nDernier fait vérifié : ${t.sujet.dernierFait}\nQuestion ouverte : ${t.sujet.question}\n`);
  for (const a of t.avis) {
    const voie = a.voie === "relais" ? `relayé par ${a.relaisPar}` : a.voie;
    console.log(`[${a.id.slice(0, 8)}] ${a.auteur} · ${a.date} · ${voie}${a.repondA ? ` · répond à ${a.repondA.slice(0, 8)}` : ""}\n  ${a.texte}\n`);
  }
  for (const f of t.fils ?? [])
    console.log(`Sous-fil ${f.id.slice(0, 8)} « ${f.titre} » (discussion ${f.discussion.slice(0, 8)}) : ${f.nb} message(s), dernier ${f.dernier}`);
  for (const s of t.sorties ?? [])
    console.log(`Sortie ${s.id.slice(0, 8)} : avis ${s.avisId.slice(0, 8)} → ${s.vers} par ${s.par}, ${s.retour ? `retour ${s.retour.slice(0, 8)}` : "en attente"}`);
}

function trouver(avis, id) {
  const res = avis.filter((a) => a.id.startsWith(id));
  if (res.length === 0) throw new Error(`Aucun avis ne commence par « ${id} »`);
  if (res.length > 1) throw new Error(`Plusieurs avis commencent par « ${id} » : précise davantage`);
  return res[0];
}

(async () => {
  const [cmd, a1, a2, a3] = process.argv.slice(2);
  if (cmd === "lire") return afficher(await appeler());

  if (cmd === "exporter" && a1) {
    const t = await appeler();
    const avis = trouver(t.avis, a1);
    if (a2 && !CAMARADES.includes(a2)) throw new Error("Destinataire : Gemini ou DeepSeek");
    if (a2) {
      const r = await appeler({ action: "sortie", avisId: avis.id, vers: a2, par: "Relais" });
      console.log(r.texte);
      console.error(r.deja ? `(sortie ${r.sortie.id.slice(0, 8)} déjà notée, réutilisée)` : `(sortie ${r.sortie.id.slice(0, 8)} notée : en attente de retour)`);
      return;
    }
    console.log(`Avis ${avis.id.slice(0, 8)} de ${avis.auteur}, ${avis.date.slice(0, 10)} :\n« ${avis.texte} »\n(aperçu seul : aucune sortie notée)`);
    return;
  }

  if (cmd === "retour" && a1 && a2 && a3) {
    if (!CAMARADES.includes(a2)) throw new Error("Auteur du retour : Gemini ou DeepSeek");
    const t = await appeler();
    const avis = trouver(t.avis, a1);
    // Même avis + même auteur + même texte = même clé : la table reconnaît le rejeu.
    const cle = "relais-" + createHash("sha256").update(`${avis.id}|${a2}|${a3.trim()}`).digest("hex").slice(0, 40);
    const r = await appeler({ action: "relais", auteur: a2, relaisPar: "Relais", texte: a3, repondA: avis.id, cle });
    console.log(r.deja
      ? `Déjà à la table : ${r.avis.id.slice(0, 8)} (aucun doublon)`
      : `Ajouté : ${r.avis.id.slice(0, 8)} (${a2}, relayé par Relais, répond à ${avis.id.slice(0, 8)})${r.fil ? `, dans « ${r.fil.titre} »` : ""}`);
    return;
  }

  if (cmd === "relayer" && a1 && a2 && a3) {
    if (!SIGNATAIRES.includes(a2)) throw new Error("Auteur de l'avis : Gemini, DeepSeek ou Claude");
    const t = await appeler();
    const cible = trouver(t.avis, a1);
    const cle = "relais-r-" + createHash("sha256").update(`${cible.id}|${a2}|${a3.trim()}`).digest("hex").slice(0, 40);
    const r = await appeler({ action: "relais", auteur: a2, relaisPar: "Relais", texte: a3, repondA: cible.id, cle });
    const ou = r.fil ? `« ${r.fil.titre} »` : "la table";
    console.log(r.deja
      ? `Déjà dans ${ou} : avis ${r.avis.id.slice(0, 8)}, ${r.avis.auteur}, relayé par ${r.avis.relaisPar} le ${r.avis.date} (aucun doublon)`
      : `Reçu : envoyé dans ${ou} · avis ${r.avis.id.slice(0, 8)} · auteur ${a2}, relayé par Relais`);
    return;
  }

  console.error(`Usage :
  exporter <id-avis> [Gemini|DeepSeek]      texte d'un seul avis à porter (avec destinataire : sortie notée)
  retour <id-avis> <Gemini|DeepSeek> "txt"  ajoute la réponse, relayée par Relais, sans doublon
  relayer <id-cible> <Gemini|DeepSeek|Claude> "txt"  avis signé porté dans le bon fil, reçu et anti-doublon
  lire                                      affiche la table et ses sous-fils
Env : TABLE_PORT (défaut 3000)`);
  process.exitCode = 2;
})().catch((e) => { console.error(e.message); process.exitCode = 1; });
