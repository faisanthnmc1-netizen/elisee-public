/**
 * Corrections post-transcription Whisper (noms propres mal entendus). À enrichir au fil du temps.
 * Les corrections personnelles (noms de personnes, lieux) vont dans stt-corrections.local.json,
 * à la racine du projet, ignoré par git : [["motif regex", "remplacement"], …] (drapeaux gi).
 */
const CORRECTIONS: [RegExp, string][] = [
  [/\bNestor\s+Mc?\s*Ne?i?ll?\b/gi, "Nestor Makhno"],
  [/\bNestor\s+Mac\s*no?\b/gi, "Nestor Makhno"],
  [/\bNestor\s+Mak?\s*no\b/gi, "Nestor Makhno"],
  [/\bCF[\s-]?MOTO\b/gi, "CFMOTO"],
  [/\b675[\s-]?SR[\s-]?R?\b/gi, "675SR R"],
  [/\bquen\s*3\b/gi, "qwen3"],
  [/\b(?:olama|ola ma)\b/gi, "Ollama"],
];

export function corrigerTranscription(texte: string, supplementaires: [RegExp, string][] = []): string {
  return [...CORRECTIONS, ...supplementaires].reduce((t, [regex, remplacement]) => t.replace(regex, remplacement), texte);
}
