/**
 * Route API Next.js — Envoyer un email via Gmail
 *
 * À placer dans : src/app/api/gmail/send/route.ts
 *
 * POST /api/gmail/send
 * Body JSON : { destinataire, sujet, corps, cc? }
 *
 * Prérequis : mêmes clés Google que pour le Calendrier.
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

function encodeMime(to: string, subject: string, body: string, cc?: string): string {
  const lines = [
    `To: ${to}`,
    ...(cc ? [`Cc: ${cc}`] : []),
    `Subject: =?UTF-8?B?${btoa(unescape(encodeURIComponent(subject)))}?=`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    btoa(unescape(encodeURIComponent(body))),
  ];
  return btoa(lines.join("\r\n"))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export async function POST(request: NextRequest) {
  if (!process.env.GOOGLE_REFRESH_TOKEN) {
    return NextResponse.json(
      { error: "Gmail non configuré. Visite /api/calendar/auth pour autoriser." },
      { status: 503 }
    );
  }

  try {
    const body = await request.json() as {
      destinataire: string;
      sujet: string;
      corps: string;
      cc?: string;
    };

    const { destinataire, sujet, corps, cc } = body;
    if (!destinataire || !sujet || !corps) {
      return NextResponse.json(
        { error: "destinataire, sujet et corps sont requis." },
        { status: 400 }
      );
    }

    const token = await getAccessToken();
    const raw = encodeMime(destinataire, sujet, corps, cc);

    const res = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ raw }),
    });

    if (!res.ok) {
      const err = await res.json();
      return NextResponse.json(
        { error: err.error?.message || `Gmail send ${res.status}` },
        { status: 502 }
      );
    }

    const sent = await res.json() as { id: string; threadId: string };
    return NextResponse.json({ succes: true, id: sent.id });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
