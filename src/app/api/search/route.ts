/**
 * Route API Next.js — Recherche Tavily pour Élisée
 *
 * À placer dans : src/app/api/search/route.ts
 *
 * La clé reste côté serveur (jamais exposée au navigateur).
 * Ajouter dans .env : TAVILY_API_KEY=tvly-...
 */

import { NextRequest, NextResponse } from "next/server";

export async function GET(request: NextRequest) {
  const q = request.nextUrl.searchParams.get("q");
  if (!q) {
    return NextResponse.json({ error: "Paramètre q manquant" }, { status: 400 });
  }

  const apiKey = process.env.TAVILY_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      { error: "TAVILY_API_KEY non configurée dans .env" },
      { status: 500 }
    );
  }

  const res = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      api_key: apiKey,
      query: q,
      search_depth: "basic",
      max_results: 5,
      include_answer: true,
    }),
  });

  if (!res.ok) {
    return NextResponse.json(
      { error: `Tavily a répondu ${res.status}` },
      { status: 502 }
    );
  }

  const data = await res.json();
  return NextResponse.json(data);
}
