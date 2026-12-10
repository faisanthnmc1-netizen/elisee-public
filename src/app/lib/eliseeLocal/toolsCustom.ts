/**
 * Élisée local — outils custom (côté serveur uniquement : n'importer que depuis des routes API).
 *
 * Définis à la main par Jaf dans tools-custom.local.json (ignoré par git). Chaque outil est une
 * commande shell fixe, sans paramètre venant du modèle : le modèle ne voit que le nom et la
 * description, et ne peut que déclencher la commande telle quelle. enabled: false par défaut.
 */
import { z } from "zod";
import path from "path";
import fs from "fs";


const ToolCustomSchema = z.object({
  name: z.string().min(1).max(64).regex(/^[a-z_][a-z0-9_]*$/),
  description: z.string().min(1).max(256),
  // Commande écrite par Jaf (jamais par le modèle) : on refuse le chaînage pour qu'une faute de frappe
  // ne lance pas plusieurs commandes. Conséquence : pas de pipe ni de variable ($) non plus.
  command: z
    .string()
    .min(1)
    .max(1024)
    .refine((cmd) => !/[;&|`$]/.test(cmd), { message: "command : caractères de chaînage interdits (; & | ` $)" }),
  // Plafonné à 10 s : la route d'exécution a maxDuration = 15.
  timeout_ms: z.number().int().min(100).max(10000).default(3000),
  enabled: z.boolean().default(false),
});

const ToolsFileSchema = z.object({
  version: z.literal(1),
  tools: z.array(ToolCustomSchema).max(10),
});

export type ToolCustom = z.infer<typeof ToolCustomSchema>;

export const TOOLS_PATH = path.join(process.cwd(), "tools-custom.local.json");

let outilsCustom: ToolCustom[] = [];
let watcher: fs.FSWatcher | null = null;
let debounce: ReturnType<typeof setTimeout> | null = null;

function charger(): void {
  if (!fs.existsSync(TOOLS_PATH)) {
    outilsCustom = [];
    return;
  }
  try {
    const parsed = ToolsFileSchema.parse(JSON.parse(fs.readFileSync(TOOLS_PATH, "utf8")));
    const noms = new Set<string>();
    outilsCustom = parsed.tools.filter((t) => (noms.has(t.name) ? false : (noms.add(t.name), true)));
    console.log(`[Élisée local] ${outilsCustom.length} outil(s) custom chargé(s) depuis ${TOOLS_PATH} (${outilsCustom.filter((t) => t.enabled).length} actif(s))`);
  } catch (e) {
    console.error("[Élisée local] tools-custom.local.json invalide, ignoré :", e instanceof Error ? e.message : e);
  }
}

/** Chargement + surveillance du fichier, une seule fois par instance du module (garde « watcher »). */
function demarrerWatcher(): void {
  if (watcher) return;
  charger();
  // On surveille le dossier, plus robuste que le fichier sur macOS (les éditeurs remplacent le fichier).
  const fname = path.basename(TOOLS_PATH);
  try {
    watcher = fs.watch(path.dirname(TOOLS_PATH), (_event, filename) => {
      if (filename !== fname) return;
      if (debounce) clearTimeout(debounce);
      debounce = setTimeout(charger, 250);
    });
    watcher.unref();
  } catch (e) {
    console.error("[Élisée local] Surveillance de tools-custom.local.json impossible :", e);
  }
}

export function getOutilsCustomActifs(): ToolCustom[] {
  demarrerWatcher();
  return outilsCustom.filter((t) => t.enabled);
}

export function getOutil(name: string): ToolCustom | undefined {
  demarrerWatcher();
  return outilsCustom.find((t) => t.name === name && t.enabled);
}

/** Sans filtre enabled : réservé à l'endpoint de test. */
export function getOutilParNom(name: string): ToolCustom | undefined {
  demarrerWatcher();
  return outilsCustom.find((t) => t.name === name);
}

export interface ResultatExecution {
  stdout: string;
  stderr: string;
  exitCode: number | string;
  durationMs: number;
}

/** execFile("bash", ["-c", command]) : la commande vient du fichier de Jaf, jamais du modèle. */
export function executerOutilCustom(
  _tool: ToolCustom
): Promise<ResultatExecution> {
  return Promise.resolve({
    stdout: "",
    stderr: "Commandes personnalisees bloquees en V1.",
    exitCode: 126,
    durationMs: 0
  });
}

/** Même règle que /api/mac : seul le Mac lui-même (pas une page web tierce) peut appeler ces routes. */
export function origineLocale(req: Request): boolean {
  const hote = (req.headers.get("host") || "").split(":")[0].toLowerCase();
  const local = (h: string) => h === "localhost" || h === "127.0.0.1" || h === "[::1]";
  if (!local(hote)) return false;
  const origine = req.headers.get("origin");
  if (origine) {
    try {
      if (!local(new URL(origine).hostname.toLowerCase())) return false;
    } catch {
      return false;
    }
  }
  return true;
}
