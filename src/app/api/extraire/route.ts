/**
 * Route API Next.js — Extraire le contenu d'une page web
 *
 * À placer dans : src/app/api/extraire/route.ts
 *
 * POST /api/extraire
 * Body JSON : { url: string }
 *
 * Prérequis dans .env :
 *   TAVILY_API_KEY — même clé que pour la recherche
 *
 * Utilise l'endpoint Tavily Extract pour récupérer le contenu lisible d'une page.
 */

import { NextRequest, NextResponse } from "next/server";

export async function POST(request: NextRequest) {
  const key = process.env.TAVILY_API_KEY;
  if (!key) {
    return NextResponse.json(
      { error: "TAVILY_API_KEY non configuré." },
      { status: 503 }
    );
  }

  try {
    const body = await request.json() as { url: string };
    const { url } = body;

    if (!url?.trim()) {
      return NextResponse.json({ error: "Une URL est requise." }, { status: 400 });
    }

    const res = await fetch("https://api.tavily.com/extract", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ urls: [url] }),
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      return NextResponse.json(
        { error: err.message || `Tavily Extract ${res.status}` },
        { status: 502 }
      );
    }

    const data = await res.json() as {
      results?: Array<{ url: string; raw_content: string; failed_results?: unknown[] }>;
    };

    const result = data.results?.[0];
    if (!result) {
      return NextResponse.json({ error: "Aucun contenu extrait." }, { status: 404 });
    }

    // Limiter à 3 000 caractères pour ne pas surcharger le contexte de l'agent
    const contenu = (result.raw_content ?? "").slice(0, 3000);
    return NextResponse.json({ url, contenu, longueur: contenu.length });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : String(e) },
      { status: 500 }
    );
  }
}
