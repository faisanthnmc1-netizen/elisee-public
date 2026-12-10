/**
 * Atelier Élisée V1 — côté conversation.
 *
 * L'atelier n'est PAS un outil du modèle : il n'est ni dans le réservoir ni dans OUTILS_AUTORISES_V1.
 * Seules les phrases de commande explicites ci-dessous, reconnues par le pré-routeur, l'appellent.
 * Les paramètres envoyés sont construits ici (action, titre, texte, cible) : jamais de chemin.
 *
 * « Garde ça » propose de garder la dernière réponse d'Élisée ; seul un « oui » dit JUSTE après cette
 * proposition (fixe, écrite ici, pas par le modèle) la crée. Un « oui » sans proposition en attente reste inerte.
 */

type Cible = { cible: string } | { dernier: true };

export type CommandeAtelier =
  | { action: "lister"; inclureArchives?: boolean }
  | { action: "creer"; titre: string; contenu?: string }
  | ({ action: "lire" | "archiver" | "restaurer" | "revenir" | "exporter" } & Cible)
  | ({ action: "completer" | "remplacer"; texte: string } & Cible)
  | ({ action: "publier" } & Cible)
  | { aide: string };

export type CommandeAtelierValide = Exclude<CommandeAtelier, { aide: string }>;

const ELISEE = "^(?:[ée]lis[ée]e[ ,]*)?";
const REFUS_CHEMIN =
  "Je ne prends jamais un chemin de fichier : je vise un brouillon par son titre, son identifiant ou « le dernier ». Rien n'a été fait.";
const AIDE_CIBLE =
  "Dis-moi quel brouillon : son titre, son identifiant, ou « le dernier ». « Liste mes brouillons » les montre.";

/** Même règle que le serveur : une cible qui ressemble à un chemin est refusée, sans interprétation. */
export function ressembleAChemin(s: string): boolean {
  return /[\/\\~]/.test(s) || /^\.|\.\./.test(s) || /^[a-z]:/i.test(s) || /\.(?:json|md|txt|ts|js|sh|env|plist)$/i.test(s);
}

function nettoyer(texte: string) {
  return texte.trim().replace(/[’]/g, "'").replace(/\s+/g, " ").replace(/[.!]+$/, "").trim();
}

const sansGuillemets = (s: string) => s.trim().replace(/^[«"“]\s*|\s*[»"”]$/g, "").trim();

/** « le dernier » / « dernier » → dernier ; sinon titre ou identifiant. null si vide. */
function lireCible(brut: string | undefined, dernier: boolean): Cible | { aide: string } {
  if (dernier) return { dernier: true };
  const c = sansGuillemets(brut ?? "");
  if (!c) return { aide: AIDE_CIBLE };
  if (/^(?:le )?dernier$/i.test(c)) return { dernier: true };
  if (ressembleAChemin(c)) return { aide: REFUS_CHEMIN };
  return { cible: c };
}

/** Reconnaît une commande d'atelier explicite (phrase entière, à l'impératif). null sinon. */
export function commandeAtelier(texte: string): CommandeAtelier | null {
  const s = nettoyer(texte);
  const re = (motif: string) => s.match(new RegExp(`${ELISEE}${motif}$`, "i"));

  if (re("(?:liste|montre|affiche)(?:-moi)? (?:mes|les) brouillons( archiv[ée]s)?") || re("quels sont mes brouillons ?\\?")) {
    return { action: "lister", inclureArchives: /archiv/i.test(s) };
  }

  // Création : « brouillon » tout court ; « fictif » reste compris (V0).
  const creation = re("(?:cr[ée]e|ouvre|commence)(?:-moi)? un (?:nouveau )?brouillon(?: fictif)?(?: (?:intitul[ée]|appel[ée]|nomm[ée])(?: :)? (.+))?");
  if (creation) {
    if (!creation[1]?.trim()) return { aide: "Donne un titre : « Crée un brouillon intitulé … »." };
    const [titre, contenu] = creation[1].split(/\s*(?: avec le contenu| avec le texte|:)\s*:?\s+/i);
    const t = sansGuillemets(titre);
    if (!t) return { aide: "Donne un titre : « Crée un brouillon intitulé … »." };
    if (ressembleAChemin(t)) return { aide: REFUS_CHEMIN };
    return contenu?.trim() ? { action: "creer", titre: t, contenu: contenu.trim() } : { action: "creer", titre: t };
  }

  // Ajouter du texte : « Ajoute au brouillon <cible> : <texte> », « Complète le dernier brouillon avec : <texte> ».
  const ajout = re("(?:ajoute|compl[eè]te)(?: au| le)? (?:(dernier) brouillon|brouillon (.+?))(?: avec)?(?: le texte)? ?: ?(.+)")
    ?? re("(?:ajoute|compl[eè]te)(?: au| le)? (?:(dernier) brouillon|brouillon (.+?)) avec le texte (.+)");
  if (ajout) {
    const c = lireCible(ajout[2], !!ajout[1]);
    if ("aide" in c) return c;
    return { action: "completer", texte: ajout[3].trim(), ...c };
  }

  // Remplacer : « Remplace le contenu du brouillon <cible> par : <texte> », « Modifie le brouillon <cible> : <texte> ».
  const rempl = re("remplace le contenu (?:du (dernier) brouillon|du brouillon (.+?)) par ?:? ?(.+)")
    ?? re("(?:modifie|r[ée][ée]cris) (?:le (dernier) brouillon|le brouillon (.+?)) ?: ?(.+)");
  if (rempl) {
    const c = lireCible(rempl[2], !!rempl[1]);
    if ("aide" in c) return c;
    return { action: "remplacer", texte: rempl[3].trim(), ...c };
  }

  const annule = re("annule la derni[eè]re modification (?:du (dernier) brouillon|du brouillon(?: (.+))?)");
  if (annule) {
    const c = lireCible(annule[2], !!annule[1]);
    return "aide" in c ? c : { action: "revenir", ...c };
  }

  const publie = re("(?:publie|porte|pose) (?:le (dernier) brouillon|le brouillon (.+?)) (?:[àa]|sur) la table");
  if (publie) {
    const c = lireCible(publie[2], !!publie[1]);
    return "aide" in c ? c : { action: "publier", ...c };
  }

  const simple = re("(lis|relis|archive|restaure|exporte) (?:le (dernier) brouillon|le brouillon(?: (.+))?)");
  if (simple) {
    const verbe = simple[1].toLowerCase();
    const action = verbe === "archive" ? "archiver" : verbe === "restaure" ? "restaurer" : verbe === "exporte" ? "exporter" : "lire";
    const c = lireCible(simple[3], !!simple[2]);
    return "aide" in c ? c : { action, ...c };
  }
  return null;
}

/**
 * « Garde ça », « Garde ça comme brouillon », « Garde ça comme brouillon intitulé X », « Note ça dans l'atelier ».
 * Renvoie le titre demandé (ou "" s'il n'y en a pas), null si ce n'est pas cette demande.
 */
export function demandeGarder(texte: string): { titre: string } | null {
  const s = nettoyer(texte);
  const m = s.match(new RegExp(`${ELISEE}(?:garde|note|mets)(?:-moi)? (?:[çc]a|cette r[ée]ponse|ce que tu viens de dire)(?: (?:comme|en) brouillon| dans l'atelier| de c[ôo]t[ée])?(?: (?:intitul[ée]|appel[ée]|nomm[ée]|sous le titre)(?: :)? (.+))?$`, "i"));
  if (!m) return null;
  return { titre: sansGuillemets(m[1] ?? "") };
}

/** Un « oui » qui confirme une proposition en attente. Rien d'autre. */
export function estOui(texte: string): boolean {
  return /^(?:oui|ouais|d'accord|ok|vas-y|oui,? vas-y|oui,? garde(?:-le)?|confirme|c'est bon)$/i.test(nettoyer(texte));
}

/** Titre par défaut d'un brouillon gardé : les premiers mots de son contenu. */
export function titreParDefaut(contenu: string): string {
  const mots = contenu.replace(/\s+/g, " ").trim().split(" ").slice(0, 6).join(" ").replace(/[.,;:!?]+$/, "");
  return mots ? `${mots}…` : "Note sans titre";
}

const court = (id: string) => String(id).slice(0, 8);
const extrait = (t: string, n = 80) => {
  const s = t.replace(/\s+/g, " ").trim();
  return s.length > n ? `${s.slice(0, n)}…` : s;
};

/** Phrase de proposition après « garde ça » (écrite ici, jamais par le modèle). */
export function phraseProposition(titre: string, contenu: string): string {
  return `Je garde comme brouillon « ${titre} » : « ${extrait(contenu)} ». Dis oui pour le créer ; autre chose, et je n'écris rien.`;
}

export const PHRASE_RIEN_A_GARDER = "Il n'y a rien à garder pour l'instant. Dis « Crée un brouillon intitulé … » avec ton texte.";

/** Phrase dite à Jaf à partir du résultat de /api/local/atelier (et de la table pour « publier »). */
export function phraseAtelier(cmd: CommandeAtelierValide, r: any): string {
  if (!r?.ok) {
    const parCode: Record<string, string> = {
      INTROUVABLE: "Aucun brouillon ne correspond. « Liste mes brouillons » les montre.",
      AMBIGU: `Plusieurs brouillons correspondent${r?.candidats?.length ? " : " + r.candidats.map((c: any) => `« ${c.titre} » (${court(c.id)})`).join(", ") : ""}. Précise le titre ou l'identifiant.`,
      DEJA_ARCHIVE: "Ce brouillon est déjà archivé. Rien n'a changé.",
      DEJA_ACTIF: "Ce brouillon est déjà actif. Rien n'a changé.",
      ARCHIVE: "Ce brouillon est archivé : restaure-le d'abord. Rien n'a changé.",
      SANS_VERSION: "Ce brouillon n'a pas de version précédente. Rien n'a changé.",
      INCHANGE: "C'est déjà son contenu. Rien n'a changé.",
      CHEMIN_REFUSE: REFUS_CHEMIN,
      HORS_PERIMETRE: "Hors de l'atelier : rien n'a été fait.",
      ESPACE_REFUSE: "L'espace de l'atelier n'est pas conforme : rien n'a été fait.",
      TROP_LONG: `Trop long pour un avis de la table (${r?.longueur ?? "?"} caractères sur 1200) : rien n'a été publié. Dis « exporte le brouillon … » pour en tirer un texte.`,
      TABLE: "La table n'a pas pris l'avis : rien n'a été publié.",
    };
    return parCode[r?.code] ?? "L'atelier n'a pas pu le faire. Rien n'a changé.";
  }
  const b = r.brouillon;
  switch (cmd.action) {
    case "lister": {
      const l: any[] = r.brouillons ?? [];
      const archives = r.archives && !cmd.inclureArchives ? ` (${r.archives} archivé${r.archives > 1 ? "s" : ""}, non listé${r.archives > 1 ? "s" : ""})` : "";
      if (!l.length) return `Aucun brouillon${cmd.inclureArchives ? "" : " actif"}${archives}.`;
      return `${l.length} brouillon${l.length > 1 ? "s" : ""}${archives} : ` +
        l.map((x) => `« ${x.titre} », identifiant ${court(x.id)}${x.statut === "archive" ? " (archivé)" : ""}`).join(" ; ") + ".";
    }
    case "creer":
      return `Brouillon « ${b.titre} » créé dans l'atelier, identifiant ${court(b.id)}.`;
    case "lire":
      return `« ${b.titre} », identifiant ${court(b.id)}, ${b.statut === "archive" ? "archivé" : "actif"} : ${b.contenu || "(sans contenu)"}`;
    case "archiver":
      return `Brouillon « ${b.titre} » archivé. Rien n'est supprimé : dis « restaure le brouillon ${b.titre} » pour le reprendre.`;
    case "restaurer":
      return `Brouillon « ${b.titre} » restauré, contenu intact.`;
    case "completer":
      return `Ajouté au brouillon « ${b.titre} ». L'ancienne version est gardée.`;
    case "remplacer":
      return `Contenu du brouillon « ${b.titre} » remplacé. L'ancienne version est gardée : « annule la dernière modification du brouillon ${b.titre} » la remet.`;
    case "revenir":
      return `Brouillon « ${b.titre} » revenu à sa version précédente. Celle d'avant est gardée aussi.`;
    case "exporter":
      return `Brouillon « ${b.titre} » exporté en texte prêt à l'emploi : ${r.nom}, dans le dossier exports de l'atelier.`;
    case "publier":
      return r.deja
        ? `Le brouillon « ${b.titre} » est déjà à la table, tel quel. Rien n'a été ajouté.`
        : `Brouillon « ${b.titre} » publié à la table, à ton nom.`;
  }
}

export async function appelerAtelier(args: Record<string, unknown>): Promise<any> {
  try {
    const r = await fetch("/api/local/atelier", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(args),
      cache: "no-store",
      redirect: "error",
    });
    if (!r.ok) return { ok: false, code: "STOCKAGE" };
    return await r.json();
  } catch {
    return { ok: false, code: "STOCKAGE" };
  }
}

/** Texte publié à la table pour un brouillon (null s'il dépasse la limite d'un avis). */
export function texteTable(b: { titre: string; contenu: string; id: string }): string {
  return `Brouillon de l'atelier « ${b.titre} » (${court(b.id)}) :\n${b.contenu || "(sans contenu)"}`;
}

/** Clé d'envoi : même brouillon, même contenu → un seul avis, même si la commande est redite. */
export function clePublication(b: { id: string; contenu: string; titre: string }): string {
  let h = 2166136261;
  for (const ch of `${b.titre}\n${b.contenu}`) h = Math.imul(h ^ ch.codePointAt(0)!, 16777619) >>> 0;
  return `atelier-${court(b.id)}-${h.toString(16).padStart(8, "0")}`;
}

/**
 * Publier : relire le brouillon dans l'atelier, puis poser UN avis à la table, à la place de Jaf
 * (c'est sa commande, dite dans sa fenêtre). L'atelier lui-même ne touche jamais la table.
 */
export async function publierBrouillon(cible: Cible, appeler = appelerAtelier, poster = posterTable): Promise<any> {
  const lu = await appeler({ action: "lire", ...cible });
  if (!lu?.ok) return lu;
  const b = lu.brouillon;
  const texte = texteTable(b);
  if (texte.length > 1200) return { ok: false, code: "TROP_LONG", longueur: texte.length, brouillon: b };
  const r = await poster({ action: "avis", auteur: "Jaf", texte, cle: clePublication(b) });
  if (!r?.ok) return { ok: false, code: "TABLE" };
  return { ok: true, brouillon: b, deja: !!r.deja, avis: r.avis };
}

async function posterTable(corps: Record<string, unknown>): Promise<any> {
  try {
    const r = await fetch("/api/local/table", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(corps),
      cache: "no-store",
      redirect: "error",
    });
    return await r.json().catch(() => null);
  } catch {
    return null;
  }
}
