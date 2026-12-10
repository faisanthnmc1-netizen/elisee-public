/**
 * Route API Next.js — Lire les emails Gmail
 *
 * À placer dans : src/app/api/gmail/route.ts
 *
 * GET /api/gmail?n=5    → renvoie les N derniers emails non lus de la boîte de réception
 * GET /api/gmail?id=... → renvoie le contenu complet d'un email
 *
 * Prérequis dans .env :
 *   GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN
 *   (même token que pour le Calendrier — les scopes Gmail sont demandés lors de l'auth)
 */

import { NextRequest, NextResponse } from "next/server";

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
  if (!res.ok) throw new Error(data.error_description || "Token refresh failed");
  return data.access_token as string;
}

function decodeBase64Url(str: string): string {
  try {
    return atob(str.replace(/-/g, "+").replace(/_/g, "/"));
  } catch {
    return "";
  }
}

function extractTextFromParts(parts: Array<{ mimeType: string; body: { data?: string }; parts?: unknown[] }>): string {
  for (const part of parts) {
    if (part.mimeType === "text/plain" && part.body?.data) {
      return decodeBase64Url(part.body.data).slice(0, 1000);
    }
  }
  // Fallback : HTML stripped
  for (const part of parts) {
    if (part.mimeType === "text/html" && part.body?.data) {
      const html = decodeBase64Url(part.body.data);
      return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 1000);
    }
  }
  return "";
}

export async function GET(request: NextRequest) {
  if (!process.env.GOOGLE_REFRESH_TOKEN) {
    return NextResponse.json(
      { error: "Gmail non configuré. Visite /api/calendar/auth pour autoriser l'accès." },
      { status: 503 }
    );
  }

  try {
    const token = await getAccessToken();
    const msgId = request.nextUrl.searchParams.get("id");

    // ─── Lire un email complet par id ────────────────────────────────────────
    if (msgId) {
      const res = await fetch(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${msgId}?format=full`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (!res.ok) {
        const err = await res.json();
        return NextResponse.json({ error: err.error?.message || `Gmail ${res.status}` }, { status: 502 });
      }
      const msg = await res.json() as {
        payload: {
          headers: Array<{ name: string; value: string }>;
          body: { data?: string };
          parts?: Array<{ mimeType: string; body: { data?: string }; parts?: unknown[] }>;
        };
        internalDate: string;
      };

      const headers = msg.payload.headers;
      const get = (name: string) => headers.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? "";

      let corps = "";
      if (msg.payload.parts) {
        corps = extractTextFromParts(msg.payload.parts);
      } else if (msg.payload.body?.data) {
        corps = decodeBase64Url(msg.payload.body.data).slice(0, 1000);
      }

      return NextResponse.json({
        id: msgId,
        de: get("From"),
        sujet: get("Subject"),
        date: new Date(parseInt(msg.internalDate)).toLocaleDateString("fr-FR", {
          weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris",
        }),
        corps: corps || "(corps vide ou format non lisible)",
      });
    }

    // ─── Lister les N derniers emails non lus ────────────────────────────────
    const n = Math.min(10, Math.max(1, parseInt(request.nextUrl.searchParams.get("n") || "5")));

    const listRes = await fetch(
      `https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=${n}&q=in:inbox`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!listRes.ok) {
      const err = await listRes.json();
      return NextResponse.json({ error: err.error?.message || `Gmail ${listRes.status}` }, { status: 502 });
    }

    const list = await listRes.json() as { messages?: Array<{ id: string }> };
    if (!list.messages?.length) {
      return NextResponse.json({ emails: [], total: 0 });
    }

    // Récupérer les métadonnées de chaque email (en parallèle)
    const emails = await Promise.all(
      list.messages.map(async ({ id }) => {
        const r = await fetch(
          `https://gmail.googleapis.com/gmail/v1/users/me/messages/${id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`,
          { headers: { Authorization: `Bearer ${token}` } }
        );
        if (!r.ok) return null;
        const m = await r.json() as {
          id: string;
          snippet: string;
          internalDate: string;
          labelIds: string[];
          payload: { headers: Array<{ name: string; value: string }> };
        };
        const h = m.payload.headers;
        const get = (name: string) => h.find((x) => x.name.toLowerCase() === name.toLowerCase())?.value ?? "";
        return {
          id: m.id,
          de: get("From"),
          sujet: get("Subject"),
          extrait: m.snippet?.slice(0, 200) ?? "",
          date: new Date(parseInt(m.internalDate)).toLocaleDateString("fr-FR", {
            weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris",
          }),
          non_lu: (m.labelIds || []).includes("UNREAD"),
        };
      })
    );

    const valides = emails.filter(Boolean);
    return NextResponse.json({ emails: valides, total: valides.length });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
