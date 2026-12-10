/**
 * Route API Next.js — Lire et créer des événements Google Agenda
 *
 * À placer dans : src/app/api/calendar/events/route.ts
 *
 * GET  /api/calendar/events?jours=7   → renvoie les N prochains jours
 * POST /api/calendar/events           → crée un événement
 *
 * Prérequis dans .env :
 *   GOOGLE_CLIENT_ID=...
 *   GOOGLE_CLIENT_SECRET=...
 *   GOOGLE_REFRESH_TOKEN=...  (obtenu via /api/calendar/auth)
 */

import { NextRequest, NextResponse } from "next/server";

// ─── Helper : obtenir un access_token depuis le refresh_token ─────────────────
async function getAccessToken(): Promise<string> {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID!,
      client_secret: process.env.GOOGLE_CLIENT_SECRET!,
      refresh_token: process.env.GOOGLE_REFRESH_TOKEN!,
      grant_type: "refresh_token",
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error_description || "Impossible de rafraîchir le token Google");
  }
  return data.access_token as string;
}

// ─── GET — liste des événements à venir ───────────────────────────────────────
export async function GET(request: NextRequest) {
  if (!process.env.GOOGLE_REFRESH_TOKEN) {
    return NextResponse.json(
      {
        error:
          "Google Agenda non configuré. " +
          "Visite http://localhost:3000/api/calendar/auth pour autoriser l'accès.",
      },
      { status: 503 }
    );
  }

  try {
    const token = await getAccessToken();
    const jours = Math.min(
      30,
      Math.max(1, parseInt(request.nextUrl.searchParams.get("jours") || "7"))
    );

    const now = new Date();
    const end = new Date(now.getTime() + jours * 24 * 60 * 60 * 1000);

    const params = new URLSearchParams({
      timeMin: now.toISOString(),
      timeMax: end.toISOString(),
      orderBy: "startTime",
      singleEvents: "true",
      maxResults: "15",
    });

    const res = await fetch(
      `https://www.googleapis.com/calendar/v3/calendars/primary/events?${params}`,
      { headers: { Authorization: `Bearer ${token}` } }
    );

    if (!res.ok) {
      const err = await res.json();
      return NextResponse.json(
        { error: err.error?.message || `Google Calendar a répondu ${res.status}` },
        { status: 502 }
      );
    }

    const data = await res.json();

    type GEvent = {
      id: string;
      summary?: string;
      location?: string;
      description?: string;
      start: { dateTime?: string; date?: string };
      end: { dateTime?: string; date?: string };
    };

    const events = ((data.items || []) as GEvent[]).map((e) => {
      const debutRaw = e.start.dateTime || e.start.date || "";
      const finRaw = e.end.dateTime || e.end.date || "";
      const journeeEntiere = !e.start.dateTime;

      const debutDate = new Date(debutRaw);
      const finDate = new Date(finRaw);

      const opts: Intl.DateTimeFormatOptions = journeeEntiere
        ? { weekday: "long", day: "numeric", month: "long", timeZone: "Europe/Paris" }
        : {
            weekday: "long",
            day: "numeric",
            month: "long",
            hour: "2-digit",
            minute: "2-digit",
            timeZone: "Europe/Paris",
          };

      return {
        id: e.id,
        titre: e.summary || "(sans titre)",
        debut: debutDate.toLocaleDateString("fr-FR", opts),
        fin: journeeEntiere
          ? null
          : finDate.toLocaleTimeString("fr-FR", {
              hour: "2-digit",
              minute: "2-digit",
              timeZone: "Europe/Paris",
            }),
        journee_entiere: journeeEntiere,
        lieu: e.location || null,
        description: e.description ? e.description.slice(0, 200) : null,
      };
    });

    return NextResponse.json({ events, total: events.length, periode_jours: jours });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}

// ─── POST — créer un événement ────────────────────────────────────────────────
export async function POST(request: NextRequest) {
  if (!process.env.GOOGLE_REFRESH_TOKEN) {
    return NextResponse.json(
      { error: "Google Agenda non configuré." },
      { status: 503 }
    );
  }

  try {
    const body = await request.json() as {
      titre: string;
      debut: string;
      fin?: string;
      lieu?: string;
      description?: string;
      journee_entiere?: boolean;
    };

    const { titre, debut, fin, lieu, description, journee_entiere } = body;

    if (!titre || !debut) {
      return NextResponse.json(
        { error: "titre et debut sont requis." },
        { status: 400 }
      );
    }

    const token = await getAccessToken();

    type GEventBody = {
      summary: string;
      location?: string;
      description?: string;
      start: { dateTime?: string; date?: string; timeZone?: string };
      end: { dateTime?: string; date?: string; timeZone?: string };
    };

    const eventBody: GEventBody = {
      summary: titre,
      ...(lieu && { location: lieu }),
      ...(description && { description }),
      start: journee_entiere
        ? { date: debut }
        : { dateTime: debut, timeZone: "Europe/Paris" },
      end: journee_entiere
        ? { date: fin || debut }
        : { dateTime: fin || debut, timeZone: "Europe/Paris" },
    };

    const res = await fetch(
      "https://www.googleapis.com/calendar/v3/calendars/primary/events",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(eventBody),
      }
    );

    if (!res.ok) {
      const err = await res.json();
      return NextResponse.json(
        { error: err.error?.message || `Google Calendar a répondu ${res.status}` },
        { status: 502 }
      );
    }

    const created = await res.json() as { id: string; summary: string; htmlLink: string };
    return NextResponse.json({
      id: created.id,
      titre: created.summary,
      lien: created.htmlLink,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
