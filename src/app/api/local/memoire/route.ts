import { NextResponse } from "next/server";
import { promises as fs } from "fs";
import path from "path";

// Mémoire locale d'Élisée : fichier ignoré par git, jamais poussé.
const FICHIER = path.join(process.cwd(), "memoire-jaf.local.md");

export async function GET() {
  try {
    const contenu = await fs.readFile(FICHIER, "utf-8");
    return NextResponse.json({ contenu });
  } catch {
    return NextResponse.json({ contenu: "" });
  }
}

export async function POST(req: Request) {
  const { fait } = await req.json().catch(() => ({}));
  if (!fait || typeof fait !== "string" || !fait.trim()) return NextResponse.json({ ok: false }, { status: 400 });
  const ligne = `\n- ${new Date().toLocaleDateString("fr-FR")} : ${fait.trim().replace(/\s+/g, " ")}`;
  await fs.appendFile(FICHIER, ligne, "utf-8");
  return NextResponse.json({ ok: true });
}
