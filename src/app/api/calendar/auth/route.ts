/**
 * Route API Next.js — Lancer l'autorisation Google OAuth2
 *
 * À placer dans : src/app/api/calendar/auth/route.ts
 *
 * Utilisation : visiter http://localhost:3000/api/calendar/auth
 * → redirige vers Google pour autoriser l'accès au Calendrier
 * → après autorisation, Google redirige vers /api/calendar/callback
 *   qui affiche le refresh_token à copier dans .env
 */

import { NextResponse } from "next/server";

export async function GET() {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  if (!clientId) {
    return NextResponse.json(
      { error: "GOOGLE_CLIENT_ID non configuré dans .env" },
      { status: 500 }
    );
  }

  const baseUrl = process.env.NEXT_PUBLIC_BASE_URL || "http://localhost:3000";

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: `${baseUrl}/api/calendar/callback`,
    response_type: "code",
    scope: [
      "https://www.googleapis.com/auth/calendar.readonly",
      "https://www.googleapis.com/auth/calendar.events",
      "https://www.googleapis.com/auth/gmail.readonly",
      "https://www.googleapis.com/auth/gmail.send",
    ].join(" "),
    access_type: "offline",
    prompt: "consent",
  });

  return NextResponse.redirect(
    `https://accounts.google.com/o/oauth2/v2/auth?${params}`
  );
}
