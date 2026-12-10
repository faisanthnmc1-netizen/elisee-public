#!/usr/bin/env node
// Outil local de Claude pour la table des camarades : lire le sujet, ajouter SON avis, répondre.
// Écrit toujours à la place « Claude ». Ne touche qu'à la route locale de la table.
//   node scripts/table-camarade.cjs lire
//   node scripts/table-camarade.cjs avis "texte"
//   node scripts/table-camarade.cjs repondre <id-court> "texte"
// Port : TABLE_PORT (3000 par défaut, celui du Dock).
const port = Number(process.env.TABLE_PORT || 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("TABLE_PORT invalide");
const hote = `127.0.0.1:${port}`;
const url = `http://${hote}/api/local/table`;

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
}

(async () => {
  const [cmd, a1, a2] = process.argv.slice(2);
  if (cmd === "lire") return afficher(await appeler());
  const recu = (r) => `${r.avis.id}${r.fil ? ` · envoyé dans « ${r.fil.titre} »` : ""}${r.deja ? " (déjà là, aucun doublon)" : ""}`;
  if (cmd === "avis" && a1) return console.log(recu(await appeler({ action: "avis", auteur: "Claude", texte: a1 })));
  if (cmd === "repondre" && a1 && a2)
    return console.log(recu(await appeler({ action: "avis", auteur: "Claude", texte: a2, repondA: a1 })));
  console.error("Usage : lire | avis \"texte\" | repondre <id-court> \"texte\"");
  process.exitCode = 2;
})().catch((e) => { console.error(e.message); process.exitCode = 1; });
