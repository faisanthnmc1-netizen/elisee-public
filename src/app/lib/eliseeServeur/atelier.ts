/**
 * Atelier Élisée V1 — brouillons dans un espace dédié (toujours l'espace d'essai tant que Jaf n'a pas choisi).
 *
 * Périmètre : lister, creer, lire, archiver, restaurer, completer, remplacer, revenir, exporter. Rien d'autre.
 * - Aucun chemin n'est accepté en entrée : le fichier est fixe (brouillons.json) dans l'espace ; un export
 *   reçoit un nom construit ici (identifiant + titre nettoyé), jamais un nom fourni de l'extérieur.
 * - Un brouillon est visé par son identifiant interne (4 à 8 premiers caractères, ou complet), son titre, ou
 *   « le dernier » (le plus récemment modifié des actifs). Une cible qui ressemble à un chemin est refusée.
 * - Pas de suppression : archiver/restaurer ne change que le statut.
 * - Pas de perte : completer/remplacer/revenir gardent l'ancien contenu dans `versions` (ajout seulement) ;
 *   un brouillon archivé ne se modifie pas ; chaque écriture garde une copie .bak ; un export n'écrase rien.
 * - Pas de shell, pas de réseau, pas d'accès à .elisee-local, à la mémoire, à la table ni au registre d'outils.
 */
import { promises as fs, constants } from "node:fs";
import * as path from "node:path";
import { randomUUID } from "node:crypto";

export type CodeAtelier =
  | "HORS_PERIMETRE" | "CHEMIN_REFUSE" | "ACTION_INCONNUE" | "TYPE_INVALIDE"
  | "INTROUVABLE" | "AMBIGU" | "DEJA_ARCHIVE" | "DEJA_ACTIF" | "ARCHIVE" | "SANS_VERSION" | "INCHANGE"
  | "ESPACE_REFUSE" | "STOCKAGE";

class AtelierErreur extends Error {
  constructor(readonly code: CodeAtelier, message: string, readonly candidats?: { id: string; titre: string }[]) {
    super(message);
  }
}

export interface Version {
  contenu: string;
  le: string;
}

export interface Brouillon {
  id: string;
  titre: string;
  contenu: string;
  /** Vrai pour les brouillons créés par la V0 (« brouillon fictif ») ; absent depuis la V1. */
  fictif?: true;
  statut: "actif" | "archive";
  creeLe: string;
  modifieLe: string;
  /** Contenus précédents, du plus ancien au plus récent. On ajoute seulement. */
  versions?: Version[];
}

const FICHIER = "brouillons.json";
const EXPORTS = "exports";
const MAX_OCTETS = 1024 * 1024;
const MAX_BROUILLONS = 200;
const MAX_VERSIONS = 50;
const MAX_CONTENU = 20000;
const CIBLE = ["id", "cible", "dernier"];
const ACTIONS = new Set(["lister", "creer", "lire", "archiver", "restaurer", "completer", "remplacer", "revenir", "exporter"]);
/** Seules clés acceptées, par action. Toute autre clé (chemin, path, fichier, dossier…) est refusée. */
const CLES: Record<string, Set<string>> = {
  lister: new Set(["action", "inclureArchives"]),
  creer: new Set(["action", "titre", "contenu"]),
  lire: new Set(["action", ...CIBLE]),
  archiver: new Set(["action", ...CIBLE]),
  restaurer: new Set(["action", ...CIBLE]),
  completer: new Set(["action", ...CIBLE, "texte"]),
  remplacer: new Set(["action", ...CIBLE, "texte"]),
  revenir: new Set(["action", ...CIBLE]),
  exporter: new Set(["action", ...CIBLE]),
};
const RE_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?$/;
const RE_PREFIXE = /^[0-9a-f]{4,8}$/;

/** Une cible qui ressemble à un chemin de fichier : refus explicite, jamais d'interprétation. */
export function ressembleAChemin(s: string): boolean {
  return /[\/\\~]/.test(s) || /^\.|\.\./.test(s) || /^[a-z]:/i.test(s) || /\.(?:json|md|txt|ts|js|sh|env|plist)$/i.test(s);
}

/**
 * Espace : ELISEE_ATELIER_DIR (réglé par l'opérateur, jamais par le modèle) ou
 * <projet>/.elisee-atelier-essai. Refusé s'il ne porte pas « atelier-essai » dans son nom,
 * ou s'il recouvre le dossier durable .elisee-local.
 */
export function espaceAtelier(): string {
  const brut = process.env.ELISEE_ATELIER_DIR || path.join(process.cwd(), ".elisee-atelier-essai");
  const racine = path.resolve(brut);
  const durable = path.resolve(process.cwd(), ".elisee-local");
  const dedans = (a: string, b: string) => a === b || a.startsWith(b + path.sep);
  if (!path.basename(racine).includes("atelier-essai") || dedans(racine, durable) || dedans(durable, racine))
    throw new AtelierErreur("ESPACE_REFUSE", "Espace d'essai non conforme");
  return racine;
}

async function verifierDossier(dossier: string) {
  await fs.mkdir(dossier, { mode: 0o700, recursive: true });
  const st = await fs.lstat(dossier);
  if (!st.isDirectory() || st.isSymbolicLink() || (st.mode & 0o077) !== 0 || st.uid !== process.getuid?.())
    throw new AtelierErreur("ESPACE_REFUSE", "Espace d'essai non conforme");
}

async function lireTous(racine: string): Promise<Brouillon[]> {
  let f;
  try {
    f = await fs.open(path.join(racine, FICHIER), constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch (e: any) {
    if (e?.code === "ENOENT") return [];
    throw new AtelierErreur("STOCKAGE", "Lecture impossible");
  }
  try {
    const st = await f.stat();
    if (!st.isFile() || st.nlink !== 1 || (st.mode & 0o077) !== 0 || st.size > MAX_OCTETS)
      throw new AtelierErreur("STOCKAGE", "Fichier non conforme");
    const data = JSON.parse((await f.readFile()).toString("utf8"));
    if (!Array.isArray(data)) throw new AtelierErreur("STOCKAGE", "Format invalide");
    return data;
  } catch (e) {
    if (e instanceof AtelierErreur) throw e;
    throw new AtelierErreur("STOCKAGE", "Lecture impossible");
  } finally {
    await f.close();
  }
}

async function ecrireExclusif(chemin: string, data: Buffer) {
  const f = await fs.open(chemin, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try {
    await f.writeFile(data);
    await f.sync();
  } finally {
    await f.close();
  }
}

/** Écriture atomique : copie .bak de l'ancien fichier, fichier temporaire exclusif, puis rename. */
async function ecrireTous(racine: string, items: Brouillon[]) {
  const cible = path.join(racine, FICHIER);
  const nouveau = Buffer.from(JSON.stringify(items, null, 2));
  if (nouveau.length > MAX_OCTETS) throw new AtelierErreur("STOCKAGE", "Capacité atteinte");
  const suffixe = randomUUID();
  try {
    const ancien = await fs.readFile(cible).catch((e) => (e?.code === "ENOENT" ? null : Promise.reject(e)));
    if (ancien !== null) await ecrireExclusif(`${cible}.${suffixe}.bak`, ancien);
    const tmp = `${cible}.${suffixe}.tmp`;
    await ecrireExclusif(tmp, nouveau);
    await fs.rename(tmp, cible);
  } catch {
    throw new AtelierErreur("STOCKAGE", "Écriture impossible");
  }
}

let file: Promise<unknown> = Promise.resolve();
function enSerie<T>(fn: () => Promise<T>): Promise<T> {
  const suite = file.then(fn, fn);
  file = suite.catch(() => {});
  return suite;
}

function texte(p: Record<string, unknown>, cle: string, max: number, requis: boolean): string {
  const v = p[cle];
  if (v === undefined && !requis) return "";
  if (typeof v !== "string" || (requis && !v.trim()) || v.length > max)
    throw new AtelierErreur("TYPE_INVALIDE", `Champ ${cle} invalide`);
  return v.trim();
}

/** Titre comparable : minuscules, sans accents, sans guillemets ni ponctuation finale, espaces simples. */
export function normaliserTitre(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/[«»"“”’']/g, " ").replace(/[.!?,;:]+$/g, "").replace(/\s+/g, " ").trim();
}

const meta = (b: Brouillon) => ({ id: b.id, titre: b.titre });

/** Retrouve UN brouillon : identifiant, préfixe, titre exact, début de titre, ou « le dernier ». */
function trouver(items: Brouillon[], p: Record<string, unknown>): Brouillon {
  const donnees = CIBLE.filter((k) => p[k] !== undefined);
  if (donnees.length !== 1) throw new AtelierErreur("HORS_PERIMETRE", "Une seule cible : id, cible ou dernier");

  if (p.dernier !== undefined) {
    if (p.dernier !== true) throw new AtelierErreur("TYPE_INVALIDE", "dernier invalide");
    const actifs = items.filter((b) => b.statut === "actif");
    if (!actifs.length) throw new AtelierErreur("INTROUVABLE", "Aucun brouillon actif");
    return actifs.reduce((a, b) => (b.modifieLe > a.modifieLe ? b : a));
  }

  const brut = p.id ?? p.cible;
  if (typeof brut !== "string" || !brut.trim() || brut.length > 200) throw new AtelierErreur("TYPE_INVALIDE", "Cible invalide");
  const c = brut.trim();
  if (ressembleAChemin(c)) throw new AtelierErreur("CHEMIN_REFUSE", "Un chemin de fichier n'est jamais une cible");
  const unique = (res: Brouillon[]) => {
    if (res.length > 1) throw new AtelierErreur("AMBIGU", "Plusieurs brouillons correspondent", res.slice(0, 5).map(meta));
    return res[0];
  };

  if (p.id !== undefined) {
    // Compatibilité V0 : identifiant strict (8 caractères ou complet).
    if (!RE_ID.test(c)) throw new AtelierErreur("HORS_PERIMETRE", "Identifiant interne requis");
    const r = unique(items.filter((b) => (c.length === 8 ? b.id.startsWith(c) : b.id === c)));
    if (!r) throw new AtelierErreur("INTROUVABLE", "Brouillon introuvable");
    return r;
  }

  const minus = c.toLowerCase();
  if (RE_ID.test(minus) || RE_PREFIXE.test(minus)) {
    const r = unique(items.filter((b) => (minus.length > 8 ? b.id === minus : b.id.startsWith(minus))));
    if (r) return r;
  }
  const n = normaliserTitre(c);
  if (!n) throw new AtelierErreur("TYPE_INVALIDE", "Cible vide");
  const exacts = items.filter((b) => normaliserTitre(b.titre) === n);
  // Un titre exact partagé par un actif et des archivés : l'actif l'emporte.
  const exactsActifs = exacts.filter((b) => b.statut === "actif");
  if (exacts.length) return unique(exactsActifs.length ? exactsActifs : exacts);
  if (n.length >= 3) {
    const r = unique(items.filter((b) => normaliserTitre(b.titre).startsWith(n)));
    if (r) return r;
  }
  throw new AtelierErreur("INTROUVABLE", "Brouillon introuvable");
}

const resume = ({ contenu: _c, versions, ...m }: Brouillon) => ({ ...m, versions: versions?.length ?? 0 });

function avecVersion(b: Brouillon, contenu: string, maintenant: string): Brouillon {
  const versions = b.versions ?? [];
  if (versions.length >= MAX_VERSIONS) throw new AtelierErreur("STOCKAGE", "Trop de versions pour ce brouillon");
  return { ...b, contenu, modifieLe: maintenant, versions: [...versions, { contenu: b.contenu, le: b.modifieLe }] };
}

/** Nom d'export construit ici : <id8>-<titre nettoyé>[-n].md. */
function nomExport(b: Brouillon, n: number): string {
  const titre = normaliserTitre(b.titre).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "brouillon";
  return `${b.id.slice(0, 8)}-${titre}${n > 1 ? `-${n}` : ""}.md`;
}

async function exporter(racine: string, b: Brouillon): Promise<{ nom: string; texte: string }> {
  const dossier = path.join(racine, EXPORTS);
  await verifierDossier(dossier);
  const corps = `# ${b.titre}\n\n${b.contenu}\n`;
  for (let n = 1; n <= 50; n++) {
    const nom = nomExport(b, n);
    try {
      await ecrireExclusif(path.join(dossier, nom), Buffer.from(corps));
      return { nom, texte: corps };
    } catch (e: any) {
      if (e?.code !== "EEXIST") throw new AtelierErreur("STOCKAGE", "Export impossible");
    }
  }
  throw new AtelierErreur("STOCKAGE", "Trop d'exports pour ce brouillon");
}

export async function executerAtelier(entree: unknown): Promise<any> {
  try {
    let p: unknown = entree;
    if (typeof entree === "string") {
      if (entree.length > 100000) throw new AtelierErreur("TYPE_INVALIDE", "Entrée trop longue");
      try { p = JSON.parse(entree); } catch { throw new AtelierErreur("TYPE_INVALIDE", "JSON invalide"); }
    }
    if (!p || typeof p !== "object" || Array.isArray(p)) throw new AtelierErreur("TYPE_INVALIDE", "Objet requis");
    const o = p as Record<string, unknown>;
    const action = o.action;
    if (typeof action !== "string" || !ACTIONS.has(action))
      throw new AtelierErreur("ACTION_INCONNUE", "Action hors atelier");
    const interdites = Object.keys(o).filter((k) => !CLES[action].has(k));
    if (interdites.length)
      throw new AtelierErreur("HORS_PERIMETRE", `Paramètre refusé : ${interdites.join(", ")}`);

    const racine = espaceAtelier();
    return await enSerie(async () => {
      await verifierDossier(racine);
      const items = await lireTous(racine);
      const maintenant = new Date().toISOString();
      const remplacerPar = (m: Brouillon) => ecrireTous(racine, items.map((x) => (x.id === m.id ? m : x)));

      if (action === "lister") {
        if (o.inclureArchives !== undefined && typeof o.inclureArchives !== "boolean")
          throw new AtelierErreur("TYPE_INVALIDE", "inclureArchives invalide");
        const vus = items.filter((b) => o.inclureArchives === true || b.statut === "actif");
        return { ok: true, brouillons: vus.map(resume), archives: items.filter((b) => b.statut === "archive").length };
      }
      if (action === "creer") {
        if (items.length >= MAX_BROUILLONS) throw new AtelierErreur("STOCKAGE", "Trop de brouillons");
        const b: Brouillon = {
          id: randomUUID(),
          titre: texte(o, "titre", 200, true),
          contenu: texte(o, "contenu", MAX_CONTENU, false),
          statut: "actif",
          creeLe: maintenant,
          modifieLe: maintenant,
        };
        await ecrireTous(racine, [...items, b]);
        return { ok: true, brouillon: b };
      }

      const b = trouver(items, o);
      if (action === "lire") return { ok: true, brouillon: b };
      if (action === "exporter") return { ok: true, brouillon: b, ...(await exporter(racine, b)) };
      if (action === "archiver" || action === "restaurer") {
        if (action === "archiver" && b.statut === "archive") throw new AtelierErreur("DEJA_ARCHIVE", "Déjà archivé");
        if (action === "restaurer" && b.statut === "actif") throw new AtelierErreur("DEJA_ACTIF", "Déjà actif");
        const m: Brouillon = { ...b, statut: action === "archiver" ? "archive" : "actif", modifieLe: maintenant };
        await remplacerPar(m);
        return { ok: true, brouillon: m };
      }

      // completer, remplacer, revenir : jamais sur un archivé, toujours avec l'ancien contenu gardé.
      if (b.statut === "archive") throw new AtelierErreur("ARCHIVE", "Brouillon archivé : à restaurer d'abord");
      let nouveau: string;
      if (action === "revenir") {
        const v = b.versions?.[b.versions.length - 1];
        if (!v) throw new AtelierErreur("SANS_VERSION", "Aucune version précédente");
        nouveau = v.contenu;
      } else {
        const t = texte(o, "texte", MAX_CONTENU, true);
        nouveau = action === "completer" ? (b.contenu ? `${b.contenu}\n\n${t}` : t) : t;
      }
      if (nouveau === b.contenu) throw new AtelierErreur("INCHANGE", "Contenu identique");
      if (nouveau.length > MAX_CONTENU) throw new AtelierErreur("TYPE_INVALIDE", "Contenu trop long");
      const m = avecVersion(b, nouveau, maintenant);
      await remplacerPar(m);
      return { ok: true, brouillon: m };
    });
  } catch (e) {
    if (!(e instanceof AtelierErreur)) console.error("[Atelier] erreur inattendue :", e);
    return {
      ok: false,
      code: e instanceof AtelierErreur ? e.code : "STOCKAGE",
      message: e instanceof AtelierErreur ? e.message : "Opération impossible",
      ...(e instanceof AtelierErreur && e.candidats ? { candidats: e.candidats } : {}),
    };
  }
}
