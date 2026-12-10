/**
 * Table des camarades — sujet partagé et avis datés, attribués, liés entre eux.
 * - Stockage dédié (ELISEE_TABLE_DIR ou <projet>/.elisee-table), séparé de l'atelier et des données privées.
 * - Un avis est une donnée : il ne déclenche aucune action et ne donne accès à rien.
 * - Pas de suppression ni d'écrasement d'un avis : on ajoute seulement. Le sujet garde sa version précédente en .bak.
 * - Rejouer un ajout ne crée pas de doublon : même clé d'envoi, ou même relais (même auteur, même texte, même fil,
 *   quel que soit le relayeur). Le même texte relayé dans deux sous-fils distincts fait deux avis légitimes.
 * - Sous-fils : voir ../tableFils.ts (découpage recalculé à la lecture, rien n'est réécrit).
 * - Une « sortie » note qu'un avis précis a été porté à Gemini ou DeepSeek par un relayeur humain : ce n'est pas une connexion.
 */
import { promises as fs, constants } from "node:fs";
import * as path from "node:path";
import { randomUUID } from "node:crypto";
import { indexer, texteCompare, MAX_TITRE, type Fil } from "../tableFils";

export const PLACES = ["Jaf", "Élisée", "Claude", "Gemini", "DeepSeek"] as const;
export type Place = (typeof PLACES)[number];
export type Voie = "fenetre" | "outil-local" | "modele-local" | "relais";

export type Relayeur = "Jaf" | "Relais";
export const RELAYEURS: readonly Relayeur[] = ["Jaf", "Relais"];
export const CAMARADES_SANS_VOIE = ["Gemini", "DeepSeek"] as const;
export type CamaradeSansVoie = (typeof CAMARADES_SANS_VOIE)[number];

export interface Avis {
  id: string;
  auteur: Place;
  texte: string;
  date: string;
  voie: Voie;
  repondA?: string;
  relaisPar?: Relayeur;
  modele?: string;
  /** Clé d'envoi choisie par l'expéditeur : renvoyer la même clé ne crée pas un second avis. */
  cle?: string;
  /** Titre court d'un avis qui ouvre une discussion ou un sous-fil (facultatif). */
  titre?: string;
}
/** Un avis précis porté à la main vers un camarade sans voie directe. */
export interface Sortie { id: string; avisId: string; vers: CamaradeSansVoie; par: Relayeur; date: string }
export interface Sujet { chantier: string; dernierFait: string; question: string; majLe: string }
export interface Table { version: 1; sujet: Sujet; avis: Avis[]; sorties?: Sortie[] }

export class TableErreur extends Error {
  constructor(public code: string, message: string) { super(message); }
}

const FICHIER = "table.json";
const MAX_AVIS = 500;
export const MAX_TEXTE = 1200;
const MAX_SUJET = 300;
const RE_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?$/;
const RE_CLE = /^[A-Za-z0-9_-]{8,80}$/;
const MAX_SORTIES = 500;

const DEPART: Table = {
  version: 1,
  sujet: {
    chantier: "Table des camarades",
    dernierFait: "Q2 : Élisée a lu le tour Gemini–DeepSeek le 4 décembre 2026 (Qwen local isolé, sans outil).",
    question: "Comment indiquer qu'une comparaison a eu lieu ?",
    majLe: "2026-12-04",
  },
  avis: [
    {
      id: "6a1f0c2e-3b4d-4e5f-8a9b-0c1d2e3f4a5b",
      auteur: "Gemini",
      texte: "Afficher un état lisible (par exemple : « Comparaison effectuée ») et, en cas d'échec, une raison brève compréhensible.",
      date: "2026-12-04",
      voie: "relais",
      relaisPar: "Jaf",
    },
    {
      id: "7b2e1d3f-4c5e-4f6a-9b0c-1d2e3f4a5b6c",
      auteur: "DeepSeek",
      texte: "Quelle que soit l'issue, une requête venue d'une origine différente doit continuer à être refusée.",
      date: "2026-12-04",
      voie: "relais",
      relaisPar: "Jaf",
    },
  ],
};

export function espaceTable(): string {
  const racine = path.resolve(process.env.ELISEE_TABLE_DIR || path.join(process.cwd(), ".elisee-table"));
  const prives = [".elisee-local", ".elisee-atelier-essai", "data"].map((d) => path.resolve(process.cwd(), d));
  const dedans = (a: string, b: string) => a === b || a.startsWith(b + path.sep);
  if (!path.basename(racine).includes("elisee-table") || prives.some((p) => dedans(racine, p) || dedans(p, racine)))
    throw new TableErreur("ESPACE_REFUSE", "Espace de la table non conforme");
  return racine;
}

async function verifierEspace(racine: string) {
  await fs.mkdir(racine, { mode: 0o700, recursive: true });
  const st = await fs.lstat(racine);
  if (!st.isDirectory() || st.isSymbolicLink() || (st.mode & 0o077) !== 0 || st.uid !== process.getuid?.())
    throw new TableErreur("ESPACE_REFUSE", "Espace de la table non conforme");
}

function valide(t: any): t is Table {
  return t && t.version === 1 && t.sujet && typeof t.sujet.question === "string" && Array.isArray(t.avis)
    && (t.sorties === undefined || Array.isArray(t.sorties));
}

async function lireBrut(racine: string): Promise<Table> {
  let f;
  try {
    f = await fs.open(path.join(racine, FICHIER), constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch (e: any) {
    if (e?.code === "ENOENT") return structuredClone(DEPART);
    throw new TableErreur("STOCKAGE", "Lecture impossible");
  }
  try {
    const t = JSON.parse(await f.readFile("utf8"));
    if (!valide(t)) throw new TableErreur("STOCKAGE", "Format invalide");
    return t;
  } catch (e) {
    if (e instanceof TableErreur) throw e;
    throw new TableErreur("STOCKAGE", "Format invalide");
  } finally {
    await f.close();
  }
}

async function ecrire(racine: string, t: Table) {
  const cible = path.join(racine, FICHIER);
  try { await fs.copyFile(cible, cible + ".bak"); } catch (e: any) { if (e?.code !== "ENOENT") throw e; }
  const tmp = path.join(racine, `.${FICHIER}.${process.pid}.${Date.now()}.tmp`);
  await fs.writeFile(tmp, JSON.stringify(t, null, 2), { mode: 0o600, flag: "wx" });
  await fs.rename(tmp, cible);
}

let file: Promise<unknown> = Promise.resolve();
function enSerie<T>(fn: () => Promise<T>): Promise<T> {
  const p = file.then(fn, fn);
  file = p.catch(() => undefined);
  return p;
}

export async function lireTable(): Promise<Table> {
  const racine = espaceTable();
  await verifierEspace(racine);
  return lireBrut(racine);
}

export function texteValide(v: unknown, max = MAX_TEXTE): string {
  if (typeof v !== "string") throw new TableErreur("TEXTE_INVALIDE", "Texte manquant");
  const t = v.replace(/\r\n?/g, "\n").trim();
  if (!t || t.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(t))
    throw new TableErreur("TEXTE_INVALIDE", "Texte vide, trop long ou invalide");
  return t;
}

export function trouverAvis(t: Table, id: unknown): Avis {
  if (typeof id !== "string" || !RE_ID.test(id)) throw new TableErreur("ID_INVALIDE", "Identifiant invalide");
  const res = t.avis.filter((a) => (id.length === 8 ? a.id.startsWith(id) : a.id === id));
  if (res.length === 0) throw new TableErreur("INTROUVABLE", "Avis introuvable");
  if (res.length > 1) throw new TableErreur("AMBIGU", "Plusieurs avis commencent ainsi");
  return res[0];
}

export interface Ajout {
  auteur: Place;
  texte: string;
  voie: Voie;
  repondA?: string;
  relaisPar?: Relayeur;
  modele?: string;
  cle?: unknown;
  titre?: unknown;
}

function titreValide(v: unknown): string | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  if (typeof v !== "string") throw new TableErreur("TITRE_INVALIDE", "Titre invalide");
  const t = v.trim();
  if (!t || t.length > MAX_TITRE || /[\u0000-\u001f\u007f]/.test(t)) throw new TableErreur("TITRE_INVALIDE", "Titre vide, trop long ou invalide");
  return t;
}

/** Fil (sous-fil ou discussion) d'un avis de la table. */
export function filDe(t: Table, id: string): Fil | null {
  return indexer(t.avis).filDe(id);
}

function cleValide(v: unknown): string | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  if (typeof v !== "string" || !RE_CLE.test(v)) throw new TableErreur("CLE_INVALIDE", "Clé d'envoi invalide");
  return v;
}

/** Ajoute un avis ; s'il est déjà là (même clé, ou même relais), renvoie l'existant avec deja = true, et son fil. */
export function ajouterAvis(a: Ajout): Promise<{ avis: Avis; deja: boolean; fil: Fil | null }> {
  return enSerie(async () => {
    const racine = espaceTable();
    await verifierEspace(racine);
    const t = await lireBrut(racine);
    if (!PLACES.includes(a.auteur)) throw new TableErreur("AUTEUR_INVALIDE", "Place inconnue");
    if (a.relaisPar !== undefined && !RELAYEURS.includes(a.relaisPar)) throw new TableErreur("RELAIS_INVALIDE", "Relayeur inconnu");
    const texte = texteValide(a.texte);
    const cle = cleValide(a.cle);
    const titre = titreValide(a.titre);
    const repondA = a.repondA ? trouverAvis(t, a.repondA).id : undefined;
    if (cle) {
      const meme = t.avis.find((x) => x.cle === cle);
      if (meme) {
        if (meme.auteur !== a.auteur || meme.texte !== texte) throw new TableErreur("CLE_CONFLIT", "Clé déjà utilisée pour un autre avis");
        return { avis: meme, deja: true, fil: filDe(t, meme.id) };
      }
    }
    if (a.voie === "relais") {
      // Même avis signé, porté dans le même fil (par Jaf ou par Relais) : un seul exemplaire à la table.
      const idx = indexer(t.avis);
      const filVise = repondA ? idx.filDe(repondA)?.id ?? null : null;
      const compare = texteCompare(texte);
      const meme = t.avis.find((x) => x.voie === "relais" && x.auteur === a.auteur && texteCompare(x.texte) === compare
        && (x.repondA ? idx.filDe(x.repondA)?.id ?? null : null) === filVise);
      if (meme) return { avis: meme, deja: true, fil: idx.filDe(meme.id) };
    }
    if (t.avis.length >= MAX_AVIS) throw new TableErreur("PLEIN", "La table est pleine");
    const avis: Avis = {
      id: randomUUID(),
      auteur: a.auteur,
      texte,
      date: new Date().toISOString(),
      voie: a.voie,
      ...(repondA ? { repondA } : {}),
      ...(a.relaisPar ? { relaisPar: a.relaisPar } : {}),
      ...(a.modele ? { modele: a.modele } : {}),
      ...(cle ? { cle } : {}),
      ...(titre ? { titre } : {}),
    };
    t.avis.push(avis);
    await ecrire(racine, t);
    return { avis, deja: false, fil: filDe(t, avis.id) };
  });
}

/** Texte à porter à la main : UN avis et le sujet de la table, rien d'autre (ni le fil, ni le registre). */
export function texteSortie(t: Table, avis: Avis, s: Sortie): string {
  const origine = avis.voie === "relais" ? `relayé par ${avis.relaisPar}` : avis.voie === "modele-local" ? "modèle local" : "direct";
  return [
    `Table des camarades d'Élisée — un avis porté à ${s.vers} par ${s.par} (transport à la main, pas de connexion directe).`,
    `Chantier : ${t.sujet.chantier}`,
    `Question ouverte : ${t.sujet.question}`,
    ``,
    `Avis ${avis.id.slice(0, 8)} de ${avis.auteur} (${origine}), ${avis.date.slice(0, 10)} :`,
    `« ${avis.texte} »`,
    ``,
    `Si tu réponds, réponds en texte seul. ${s.par} recopiera ta réponse à la table, liée à l'avis ${avis.id.slice(0, 8)}, avec la mention « relayé par ${s.par} ». Ta réponse ne déclenchera aucune action.`,
    `Réf. sortie ${s.id.slice(0, 8)}`,
  ].join("\n");
}

/**
 * Note la sortie d'un avis vers Gemini ou DeepSeek. Une sortie identique encore sans retour est réutilisée
 * (rejouer l'export ne crée pas de doublon).
 */
export function enregistrerSortie(p: { avisId: unknown; vers: unknown; par: unknown }): Promise<{ sortie: Sortie; texte: string; deja: boolean }> {
  return enSerie(async () => {
    const racine = espaceTable();
    await verifierEspace(racine);
    const t = await lireBrut(racine);
    if (!CAMARADES_SANS_VOIE.includes(p.vers as CamaradeSansVoie)) throw new TableErreur("DESTINATAIRE_INVALIDE", "Gemini ou DeepSeek seulement");
    if (!RELAYEURS.includes(p.par as Relayeur)) throw new TableErreur("RELAIS_INVALIDE", "Relayeur inconnu");
    const avis = trouverAvis(t, p.avisId);
    const sorties = (t.sorties ??= []);
    const enAttente = etatSorties(t).find((s) => s.avisId === avis.id && s.vers === p.vers && s.par === p.par && !s.retour);
    if (enAttente) {
      const { retour: _r, ...sortie } = enAttente;
      return { sortie, texte: texteSortie(t, avis, sortie), deja: true };
    }
    if (sorties.length >= MAX_SORTIES) throw new TableErreur("PLEIN", "Trop de sorties");
    const sortie: Sortie = { id: randomUUID(), avisId: avis.id, vers: p.vers as CamaradeSansVoie, par: p.par as Relayeur, date: new Date().toISOString() };
    sorties.push(sortie);
    await ecrire(racine, t);
    return { sortie, texte: texteSortie(t, avis, sortie), deja: false };
  });
}

/** Chaque sortie avec son retour : le premier avis du destinataire, relayé, lié à cet avis, arrivé après la sortie. */
export function etatSorties(t: Table): (Sortie & { retour: string | null })[] {
  return (t.sorties ?? []).map((s) => {
    const r = t.avis.find((a) => a.voie === "relais" && a.auteur === s.vers && a.repondA === s.avisId && a.date >= s.date);
    return { ...s, retour: r ? r.id : null };
  });
}

export function majSujet(s: { chantier: unknown; dernierFait: unknown; question: unknown }): Promise<Sujet> {
  return enSerie(async () => {
    const racine = espaceTable();
    await verifierEspace(racine);
    const t = await lireBrut(racine);
    t.sujet = {
      chantier: texteValide(s.chantier, MAX_SUJET),
      dernierFait: texteValide(s.dernierFait, MAX_SUJET),
      question: texteValide(s.question, MAX_SUJET),
      majLe: new Date().toISOString(),
    };
    await ecrire(racine, t);
    return t.sujet;
  });
}

/** Présence vérifiée = date de la dernière contribution arrivée par la voie propre de la place (jamais un relais). */
export function presences(t: Table): Record<Place, string | null> {
  const p = Object.fromEntries(PLACES.map((x) => [x, null])) as Record<Place, string | null>;
  for (const a of t.avis) if (a.voie !== "relais" && (!p[a.auteur] || a.date > p[a.auteur]!)) p[a.auteur] = a.date;
  return p;
}
