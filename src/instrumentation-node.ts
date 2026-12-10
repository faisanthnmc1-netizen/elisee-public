/** Démarrage côté Node uniquement (importé par instrumentation.ts quand NEXT_RUNTIME === "nodejs"). */
export async function registerNode() {
  const g = globalThis as { __eliseeBooted?: boolean };
  if (g.__eliseeBooted) return;
  g.__eliseeBooted = true;

  const path = await import("path");
  const fs = await import("fs");
  const envPath = path.resolve(".env.local");
  console.log(`[Élisée boot] .env.local : ${envPath} (${fs.existsSync(envPath) ? "trouvé" : "ABSENT"})`);

  if (!process.env.ELISEE_MODEL) {
    console.error("[Élisée boot] ELISEE_MODEL manquant dans .env.local. Modèle effectif : aucun. Démarrage refusé.");
    // exitCode d'abord (au cas où l'arrêt serait intercepté), puis arrêt ; le throw ne sert que de filet.
    process.exitCode = 1;
    process.exit(1);
    throw new Error("ELISEE_MODEL manquant dans .env.local");
  }
  console.log(`[Élisée boot] Modèle effectif : ${process.env.ELISEE_MODEL}`);

  // Garde-fou : en mode local, aucun appel sortant vers api.openai.com, quelle que soit la route.
  if (process.env.NEXT_PUBLIC_ELISEE_MODE === "local") {
    const fetchOriginal = globalThis.fetch;
    globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("api.openai.com")) {
        throw new Error(`[GUARD OPENAI] Appel bloqué en mode local : ${url}`);
      }
      return fetchOriginal(input, init);
    };
    console.log("[Élisée boot] Garde-fou OpenAI actif (NEXT_PUBLIC_ELISEE_MODE=local).");
  }
}
