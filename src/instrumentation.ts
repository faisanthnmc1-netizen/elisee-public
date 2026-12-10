/**
 * Élisée — vérifications au démarrage du serveur Next.js (exécuté une fois, avant les routes).
 * Placé dans src/ : avec un dossier src/app, Next.js ne lit instrumentation.ts que là.
 * Le code Node (fs, path) vit dans instrumentation-node.ts : depuis l'ajout de src/middleware.ts,
 * Next compile aussi ce fichier pour le runtime edge, où « path » et « fs » n'existent pas.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { registerNode } = await import("./instrumentation-node");
    await registerNode();
  }
}
