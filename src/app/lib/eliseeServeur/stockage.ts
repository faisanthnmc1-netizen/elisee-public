
import { promises as fs, constants } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

export type CodeErreurStockage =
  | "JSON_INVALIDE" | "CHAMP_MANQUANT"
  | "TYPE_INVALIDE" | "ACTION_INCONNUE"
  | "INTROUVABLE" | "LIMITE" | "STOCKAGE";

export class StockageErreur extends Error {
  readonly code: CodeErreurStockage;
  constructor(code: CodeErreurStockage, message: string) {
    super(message);
    this.code = code;
    this.name = "StockageErreur";
  }
}

const AUTORISES = new Set([
  "notes.json", "taches.json",
  "courses.json", "journal.json"
]);

const RACINE = path.resolve(process.cwd(), ".elisee-local");
const MAX_OCTETS = 10 * 1024 * 1024;

export function repertoireDonnees(): string {
  return RACINE;
}

function validerNom(nom: string) {
  if (!AUTORISES.has(nom))
    throw new StockageErreur("LIMITE", "Fichier interdit");
}

async function verifierRepertoire() {
  await fs.mkdir(RACINE, { mode: 0o700, recursive: true });
  const st = await fs.lstat(RACINE);
  if (!st.isDirectory() || st.isSymbolicLink() ||
      (st.mode & 0o077) !== 0 ||
      st.uid !== process.getuid?.())
    throw new StockageErreur("STOCKAGE", "Repertoire non conforme");
}

async function lireBrut(nom: string): Promise<Buffer | null> {
  validerNom(nom);
  await verifierRepertoire();
  let fichier;
  try {
    fichier = await fs.open(
      path.join(RACINE, nom),
      constants.O_RDONLY | constants.O_NOFOLLOW
    );
    const st = await fichier.stat();
    if (!st.isFile() || st.nlink !== 1 ||
        st.uid !== process.getuid?.() ||
        (st.mode & 0o077) !== 0 ||
        st.size > MAX_OCTETS)
      throw new StockageErreur("STOCKAGE", "Fichier non conforme");
    return await fichier.readFile();
  } catch (e: any) {
    if (e?.code === "ENOENT") return null;
    throw new StockageErreur("STOCKAGE", "Lecture impossible");
  } finally {
    await fichier?.close();
  }
}

const verrous = new Map<string, Promise<void>>();

export async function avecVerrou<T>(
  nom: string, fn: () => Promise<T>
): Promise<T> {
  validerNom(nom);
  const precedent = verrous.get(nom) ?? Promise.resolve();
  let liberer!: () => void;
  const attente = new Promise<void>(r => { liberer = r; });
  const chaine = precedent.then(() => attente);
  verrous.set(nom, chaine);
  await precedent;

  let verrou;
  const chemin = path.join(RACINE, nom + ".lock");
  try {
    await verifierRepertoire();
    verrou = await fs.open(chemin, "wx", 0o600);
    return await fn();
  } catch (e) {
    if (e instanceof StockageErreur) throw e;
    throw new StockageErreur("STOCKAGE", "Operation indisponible");
  } finally {
    try {
      if (verrou) {
        await verrou.close();
        await fs.unlink(chemin);
      }
    } finally {
      liberer();
      if (verrous.get(nom) === chaine) verrous.delete(nom);
    }
  }
}

export async function lireJson<T>(nom: string): Promise<T[]> {
  const brut = await lireBrut(nom);
  if (brut === null) return [];
  let data: unknown;
  try { data = JSON.parse(brut.toString("utf8")); }
  catch {
    throw new StockageErreur("JSON_INVALIDE", "Donnees invalides");
  }
  if (!Array.isArray(data))
    throw new StockageErreur("STOCKAGE", "Format invalide");
  return data as T[];
}

async function ecrireExclusif(chemin: string, data: Buffer) {
  const fichier = await fs.open(chemin, "wx", 0o600);
  try {
    await fichier.writeFile(data);
    await fichier.sync();
  } finally {
    await fichier.close();
  }
}

export async function ecrireJson<T>(nom: string, data: T[]) {
  validerNom(nom);
  try {
    await verifierRepertoire();
    const ancien = await lireBrut(nom);
    if (ancien !== null) await lireJson(nom);
    const nouveau = Buffer.from(JSON.stringify(data, null, 2));
    if (nouveau.length > MAX_OCTETS)
      throw new StockageErreur("LIMITE", "Capacite atteinte");

    const cible = path.join(RACINE, nom);
    const id = randomUUID();
    if (ancien !== null) {
      const sauvegarde = cible + "." + id + ".bak";
      await ecrireExclusif(sauvegarde, ancien);
      const copie = await fs.readFile(sauvegarde);
      if (!copie.equals(ancien))
        throw new StockageErreur("STOCKAGE", "Sauvegarde invalide");
    }

    const tmp = cible + "." + id + ".tmp";
    await ecrireExclusif(tmp, nouveau);
    await fs.rename(tmp, cible);
  } catch (e) {
    if (e instanceof StockageErreur) throw e;
    throw new StockageErreur("STOCKAGE", "Ecriture impossible");
  }
}

export function parserEntree(input: string): Record<string, unknown> {
  if (typeof input !== "string" || input.length > 500000)
    throw new StockageErreur("TYPE_INVALIDE", "Entree invalide");
  let p: unknown;
  try { p = JSON.parse(input); }
  catch {
    throw new StockageErreur("JSON_INVALIDE", "JSON invalide");
  }
  if (!p || typeof p !== "object" || Array.isArray(p))
    throw new StockageErreur("TYPE_INVALIDE", "Objet requis");
  return p as Record<string, unknown>;
}

export function exigerChaine(
  p: Record<string, unknown>, champ: string, max = 100000
): string {
  const v = p[champ];
  if (typeof v !== "string" || !v.trim())
    throw new StockageErreur("TYPE_INVALIDE", "Texte invalide");
  if (v.length > max)
    throw new StockageErreur("LIMITE", "Texte trop long");
  return v;
}

export function exigerNombre(
  p: Record<string, unknown>, champ: string,
  min = -Infinity, max = Infinity
): number {
  const v = p[champ];
  if (typeof v !== "number" || !Number.isFinite(v))
    throw new StockageErreur("TYPE_INVALIDE", "Nombre invalide");
  if (v < min || v > max)
    throw new StockageErreur("LIMITE", "Nombre hors limites");
  return v;
}
