import { NextResponse } from "next/server";
import { execFile } from "child_process";
import { promisify } from "util";

// Élisée local — contexte actif : un aperçu très court de l'état du projet (git), pour ancrer les propositions.
// Le profil de Jaf n'est pas renvoyé ici : il est déjà chargé par /api/local/memoire.
const executer = promisify(execFile);
const REPO = process.cwd();

async function git(args: string[]) {
  try {
    const { stdout } = await executer("git", args, { cwd: REPO, timeout: 3000 });
    return stdout.trim();
  } catch {
    return "";
  }
}

export async function GET() {
  const [gitStatus, dernierCommit, fichiersRecents] = await Promise.all([
    git(["status", "--short"]),
    git(["log", "-1", "--format=%s"]),
    git(["diff", "--name-only", "HEAD~1", "HEAD"]),
  ]);
  return NextResponse.json({
    gitStatus: gitStatus.slice(0, 500),
    dernierCommit: dernierCommit.slice(0, 200),
    fichiersRecents: fichiersRecents.split("\n").filter(Boolean).slice(0, 5).join(", "),
  });
}
