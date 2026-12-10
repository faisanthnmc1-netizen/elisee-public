import { NextRequest, NextResponse } from "next/server";
import { executerOutilCustom, getOutilParNom, origineLocale } from "@/app/lib/eliseeLocal/toolsCustom";

export const maxDuration = 15; // > timeout_ms maximal (10 s)

/**
 * Test d'un outil custom AVANT de l'activer (marche aussi si enabled: false) :
 *   curl -X POST "http://127.0.0.1:3000/api/local/tools/test?name=check_disk"
 * Renvoie { name, enabled, stdout, stderr, exitCode, durationMs }.
 */
export async function POST(req: NextRequest) {
  if (!origineLocale(req)) return NextResponse.json({ erreur: "Refusé." }, { status: 403 });
  const name = req.nextUrl.searchParams.get("name");
  if (!name) return NextResponse.json({ erreur: "Paramètre ?name manquant" }, { status: 400 });
  const outil = getOutilParNom(name);
  if (!outil) return NextResponse.json({ erreur: `Aucun outil « ${name} » dans tools-custom.local.json.` }, { status: 404 });
  const r = await executerOutilCustom(outil);
  return NextResponse.json({ name: outil.name, enabled: outil.enabled, ...r });
}
