// Brouillon de la Table des camarades gardé dans ce navigateur seulement. Il survit à un rechargement,
// à une fermeture de l'onglet ou à un envoi raté, et rien n'est jamais envoyé tout seul.
//
// Deux choses distinctes sont gardées :
// - le brouillon : ce qui est dans le champ (texte, cible, relais), tel que Jaf l'a laissé ;
// - l'envoi tenté : le contenu exact parti au serveur avec sa clé, tant qu'aucun reçu ne l'a confirmé.
// La clé ne sert qu'à ce contenu exact : dès que le texte, la cible ou le relais changent, un envoi
// prend une clé neuve (le serveur rendrait sinon l'ancien reçu, ou refuserait la clé).

export const CLE_BROUILLON = "tableCamarades.brouillon.v1";

export interface Contenu { texte: string; repondA: string | null; relaisAuteur: string }
export interface Envoi extends Contenu { cle: string }
export interface BrouillonTable extends Contenu {
  /** Envoi parti sans reçu (coupure ou réponse perdue) : il a peut-être été enregistré. */
  envoi: Envoi | null;
  majLe: string;
}

type Stockage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const stockage = (): Stockage | null => {
  try { return typeof window !== "undefined" ? window.localStorage : null; } catch { return null; }
};

const chaine = (v: unknown) => (typeof v === "string" ? v : null);

export function memeContenu(a: Contenu | null, b: Contenu | null) {
  return !!a && !!b && a.texte === b.texte && (a.repondA ?? null) === (b.repondA ?? null) && a.relaisAuteur === b.relaisAuteur;
}

/** Clé d'un nouvel essai : celle de l'envoi tenté si le contenu n'a pas bougé, sinon aucune (à tirer). */
export function cleReutilisable(envoi: Envoi | null, actuel: Contenu): string | null {
  return envoi && memeContenu(envoi, actuel) ? envoi.cle : null;
}

export function lireBrouillon(s: Stockage | null = stockage()): BrouillonTable | null {
  try {
    const b = JSON.parse(s?.getItem(CLE_BROUILLON) ?? "null");
    if (!b || typeof b.texte !== "string") return null;
    const contenu: Contenu = { texte: b.texte, repondA: chaine(b.repondA), relaisAuteur: chaine(b.relaisAuteur) ?? "" };
    let envoi: Envoi | null = null;
    const e = b.envoi;
    if (e && typeof e.cle === "string" && typeof e.texte === "string")
      envoi = { cle: e.cle, texte: e.texte, repondA: chaine(e.repondA), relaisAuteur: chaine(e.relaisAuteur) ?? "" };
    // Première version : une clé seule, tirée pour le contenu alors dans le champ.
    else if (typeof b.cle === "string") envoi = { cle: b.cle, ...contenu };
    if (!contenu.texte.trim() && !envoi) return null;
    return { ...contenu, envoi, majLe: chaine(b.majLe) ?? "" };
  } catch { return null; }
}

/** Champ vide et aucun envoi en suspens : rien à garder. Stockage plein ou refusé : sans effet. */
export function ecrireBrouillon(b: Contenu & { envoi: Envoi | null }, s: Stockage | null = stockage()) {
  try {
    if (!b.texte.trim() && !b.envoi) s?.removeItem(CLE_BROUILLON);
    else s?.setItem(CLE_BROUILLON, JSON.stringify({ ...b, majLe: new Date().toISOString() }));
  } catch { /* le champ garde le texte tant que la page est ouverte */ }
}

export function effacerBrouillon(s: Stockage | null = stockage()) {
  try { s?.removeItem(CLE_BROUILLON); } catch { /* rien */ }
}
