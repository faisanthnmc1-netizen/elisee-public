import { NextResponse } from "next/server";
import { getOutilsCustomActifs } from "@/app/lib/eliseeLocal/toolsCustom";

// Liste des outils custom ACTIFS, telle que le modèle la voit : nom et description seulement.
export async function GET() {
  return NextResponse.json({ outils: getOutilsCustomActifs().map((t) => ({ name: t.name, description: t.description })) });
}
