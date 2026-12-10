/**
 * Route API Next.js — Callback OAuth2 Google
 *
 * À placer dans : src/app/api/calendar/callback/route.ts
 *
 * Cette route reçoit le code d'autorisation de Google,
 * l'échange contre un refresh_token, et l'affiche pour
 * que tu le copies dans .env (une seule fois).
 */

import { NextRequest, NextResponse } from "next/server";

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  if (!code) {
    return NextResponse.json({ error: "Code OAuth manquant" }, { status: 400 });
  }

  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    return NextResponse.json(
      { error: "GOOGLE_CLIENT_ID ou GOOGLE_CLIENT_SECRET non configuré" },
      { status: 500 }
    );
  }

  const baseUrl = process.env.NEXT_PUBLIC_BASE_URL || "http://localhost:3000";

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: `${baseUrl}/api/calendar/callback`,
      grant_type: "authorization_code",
    }),
  });

  const tokens = await res.json();
  if (!res.ok) {
    return NextResponse.json(
      { error: tokens.error_description || "Échange du code échoué" },
      { status: 502 }
    );
  }

  if (!tokens.refresh_token) {
    const html = `<!DOCTYPE html>
<html lang="fr"><body style="font-family:monospace;padding:2rem;max-width:600px">
<h2>⚠️ Pas de refresh_token reçu</h2>
<p>Google ne renvoie un refresh_token que lors de la <strong>première</strong> autorisation avec <code>prompt=consent</code>.</p>
<p>Va sur <a href="https://myaccount.google.com/permissions" target="_blank">myaccount.google.com/permissions</a>,
révoque l'accès à l'application, puis revisite <code>/api/calendar/auth</code>.</p>
</body></html>`;
    return new Response(html, { headers: { "Content-Type": "text/html" } });
  }

  const html = `<!DOCTYPE html>
<html lang="fr"><body style="font-family:monospace;padding:2rem;max-width:650px;line-height:1.6">
<h2>✅ Google Agenda autorisé !</h2>
<p>Copie cette ligne dans ton fichier <code>.env</code> :</p>
<pre style="background:#f4f4f4;padding:1rem;border-radius:6px;overflow-x:auto;word-break:break-all">GOOGLE_REFRESH_TOKEN=${tokens.refresh_token}</pre>
<p>Puis relance <code>npm run dev</code>. Tu peux fermer cet onglet.</p>
<hr>
<small>Ce token est personnel — ne le partage pas.</small>
</body></html>`;
  return new Response(html, { headers: { "Content-Type": "text/html" } });
}
