/**
 * Route API Next.js — Mémoire persistante d'Élisée
 *
 * À placer dans : src/app/api/memory/route.ts
 *
 * Les souvenirs sont stockés dans data/elisee-memory.json à la racine du projet.
 * Ce fichier persiste entre les redémarrages de `npm run dev`.
 *
 * GET  /api/memory          → renvoie tous les souvenirs
 * POST /api/memory          → enregistre ou met à jour un souvenir { cle, valeur }
 * DELETE /api/memory?cle=X  → supprime un souvenir
 */

import { NextRequest, NextResponse } from "next/server";
import fs from "fs";
import path from "path";

const MEMORY_DIR = path.join(process.cwd(), "data");
const MEMORY_FILE = path.join(MEMORY_DIR, "elisee-memory.json");

type Memory = Record<string, { valeur: string; date: string }>;

function readMemory(): Memory {
  try {
    if (!fs.existsSync(MEMORY_FILE)) return {};
    return JSON.parse(fs.readFileSync(MEMORY_FILE, "utf-8")) as Memory;
  } catch {
    return {};
  }
}

function writeMemory(memory: Memory): void {
  if (!fs.existsSync(MEMORY_DIR)) {
    fs.mkdirSync(MEMORY_DIR, { recursive: true });
  }
  fs.writeFileSync(MEMORY_FILE, JSON.stringify(memory, null, 2), "utf-8");
}

// ─── GET — lire tous les souvenirs ────────────────────────────────────────────
export async function GET() {
  const memory = readMemory();
  const total = Object.keys(memory).length;
  return NextResponse.json({ memory, total });
}

// ─── POST — enregistrer ou mettre à jour un souvenir ─────────────────────────
export async function POST(request: NextRequest) {
  const body = await request.json() as { cle?: string; valeur?: string };
  const { cle, valeur } = body;

  if (!cle || !valeur) {
    return NextResponse.json(
      { error: "cle et valeur sont requis." },
      { status: 400 }
    );
  }

  const memory = readMemory();
  memory[cle] = {
    valeur,
    date: new Date().toLocaleDateString("fr-FR", {
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "Europe/Paris",
    }),
  };
  writeMemory(memory);

  return NextResponse.json({ succes: true, cle, valeur });
}

// ─── DELETE — oublier un souvenir ────────────────────────────────────────────
export async function DELETE(request: NextRequest) {
  const cle = request.nextUrl.searchParams.get("cle");
  if (!cle) {
    return NextResponse.json({ error: "Paramètre cle manquant." }, { status: 400 });
  }

  const memory = readMemory();
  if (!(cle in memory)) {
    return NextResponse.json({ error: `Aucun souvenir "${cle}".` }, { status: 404 });
  }

  delete memory[cle];
  writeMemory(memory);

  return NextResponse.json({ succes: true, oublié: cle });
}
