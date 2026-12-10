import { NextResponse } from "next/server";
import { executerAtelier } from "@/app/lib/eliseeServeur/atelier";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const resultat = await executerAtelier(await req.text());
  return NextResponse.json(resultat, { headers: { "Cache-Control": "no-store" } });
}
