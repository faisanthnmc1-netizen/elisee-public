/**
 * Élisée local — modèle Ollama (côté serveur uniquement).
 * ELISEE_MODEL est requis dans .env.local ; vérification au démarrage dans src/instrumentation.ts.
 */
export const MODELE = process.env.ELISEE_MODEL!;

let annonce = false;
/** Journalise le modèle actif une seule fois (premier appel). */
export function annoncerModele() {
  if (annonce) return;
  annonce = true;
  console.log(`[Élisée local] Modèle actif : ${MODELE}`);
}
