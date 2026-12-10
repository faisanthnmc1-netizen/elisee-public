
import { NextResponse } from "next/server";
import { executerQuotidien } from "@/app/lib/eliseeServeur/quotidien";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const resultat = await executerQuotidien(
    "courses", await req.text()
  );
  return NextResponse.json(resultat, {
    headers: { "Cache-Control": "no-store" }
  });
}
