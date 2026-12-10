import { NextRequest, NextResponse } from "next/server";
import { executerOutilCustom, getOutil, origineLocale } from "@/app/lib/eliseeLocal/toolsCustom";

export const maxDuration = 15; // > timeout_ms maximal (10 s)

// Exécution d'un outil custom ACTIF, appelée par Élisée quand le modèle choisit cet outil.
export async function POST(req: NextRequest) {
  if (!origineLocale(req)) return NextResponse.json({ erreur: "Refusé." }, { status: 403 });
  const name = req.nextUrl.searchParams.get("name") ?? "";
  const outil = getOutil(name);
  if (!outil) return NextResponse.json({ erreur: `L'outil ${name} n'existe pas ou n'est pas activé.` }, { status: 404 });
  const r = await executerOutilCustom(outil);
  console.log(`[Élisée local] outil custom ${name} : code ${r.exitCode} en ${r.durationMs}ms`);
  return NextResponse.json(r.exitCode === 0 ? { resultat: r.stdout } : { erreur: r.stderr || `Échec (code ${r.exitCode}).` });
}
