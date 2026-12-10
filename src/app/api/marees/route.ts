/**
 * Route API Next.js — Marées (Saint-Briac-sur-Mer / Saint-Malo)
 *
 * À placer dans : src/app/api/marees/route.ts
 *
 * GET /api/marees?jours=1
 *   jours : 1 à 3 (défaut 1)
 *
 * Prérequis dans .env :
 *   WORLDTIDES_API_KEY — clé gratuite sur https://www.worldtides.info
 *   Plan gratuit : 10 requêtes/jour, amplement suffisant.
 *
 * Coordonnées : Saint-Briac-sur-Mer (48.6195 N, -2.1292 E)
 * Point de référence marégraphique : Saint-Malo (zone Manche)
 */

import { NextRequest, NextResponse } from "next/server";

const LAT = 48.6195;
const LON = -2.1292;

interface WTExtreme {
  dt: number;   // Unix timestamp
  date: string; // ISO date string
  height: number;
  type: "High" | "Low";
}

interface WTResponse {
  extremes?: WTExtreme[];
  error?: string;
}

export async function GET(request: NextRequest) {
  const key = process.env.WORLDTIDES_API_KEY;
  if (!key) {
    return NextResponse.json(
      { error: "WORLDTIDES_API_KEY non configuré. Clé gratuite sur https://www.worldtides.info" },
      { status: 503 }
    );
  }

  const { searchParams } = new URL(request.url);
  const jours = Math.min(3, Math.max(1, parseInt(searchParams.get("jours") || "1", 10)));

  // Date de début = aujourd'hui à minuit Europe/Paris
  const today = new Date().toLocaleDateString("fr-CA", { timeZone: "Europe/Paris" }); // YYYY-MM-DD

  const url =
    `https://www.worldtides.info/api/v3?extremes` +
    `&date=${today}&days=${jours}` +
    `&lat=${LAT}&lon=${LON}` +
    `&key=${key}`;

  try {
    const res = await fetch(url, { next: { revalidate: 3600 } });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      return NextResponse.json(
        { error: err.error || `WorldTides ${res.status}` },
        { status: 502 }
      );
    }

    const data = await res.json() as WTResponse;
    if (data.error) {
      return NextResponse.json({ error: data.error }, { status: 502 });
    }

    const marees = (data.extremes ?? []).map((e) => {
      const dt = new Date(e.dt * 1000);
      const heure = dt.toLocaleTimeString("fr-FR", {
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "Europe/Paris",
      });
      const date = dt.toLocaleDateString("fr-FR", {
        weekday: "long",
        day: "numeric",
        month: "long",
        timeZone: "Europe/Paris",
      });
      const hauteur = Math.round(e.height * 100) / 100;
      const type_fr = e.type === "High" ? "pleine mer" : "basse mer";
      // Coefficient de marée simplifié : basé sur l'amplitude par rapport à une marée de référence
      // Saint-Malo : grande vive-eau ~13.5m, morte-eau ~4.5m → coefficient 120 à 20
      return { heure, date, type: type_fr, hauteur_m: hauteur };
    });

    return NextResponse.json({ lieu: "Saint-Briac-sur-Mer", marees, jours });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : String(e) },
      { status: 500 }
    );
  }
}
