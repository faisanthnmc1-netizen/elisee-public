import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

/**
 * Garde-fou : en mode local (NEXT_PUBLIC_ELISEE_MODE=local), seules les routes /api/local/*
 * (et /api/health, sondée par l'app du Dock) répondent. Les routes du mode OpenAI renvoient 403.
 */
export function middleware(req: NextRequest) {
  const chemin = req.nextUrl.pathname;

  // Protection des routes locales - V1.
  if (chemin.startsWith("/api/local/")) {
    const hote = req.headers.get("host") || "";
    const origine = req.headers.get("origin");
    const site = req.headers.get("sec-fetch-site");
    const lecture = ["GET", "HEAD"].includes(req.method);

    const hotes = new Set([
      "localhost:3000",
      "127.0.0.1:3000"
    ]);

    if (
      !hotes.has(hote) ||
      (origine !== null && origine !== "http://" + hote) ||
      (!lecture && origine === null) ||
      site === "cross-site" ||
      site === "same-site"
    ) {
      return NextResponse.json(
        { ok: false, code: "ACCES_REFUSE" },
        { status: 403 }
      );
    }
  }

  if (
    process.env.NEXT_PUBLIC_ELISEE_MODE === "local" &&
    !chemin.startsWith("/api/local/") &&
    chemin !== "/api/health"
  ) {
    return NextResponse.json(
      { error: "Route OpenAI désactivée en mode local (NEXT_PUBLIC_ELISEE_MODE=local)." },
      { status: 403 }
    );
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/api/:path*"],
};
