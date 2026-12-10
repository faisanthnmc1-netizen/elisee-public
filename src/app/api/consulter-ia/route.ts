/**
 * Route API Next.js — Consulter d'autres modèles d'IA
 *
 * À placer dans : src/app/api/consulter-ia/route.ts
 *
 * POST /api/consulter-ia
 * Body JSON : { question: string, modeles?: string[] }
 *   modeles : ["gpt", "gemini", "deepseek", "ollama"] — tous par défaut si clés présentes
 *
 * Prérequis dans .env (optionnels — les modèles sans clé sont ignorés) :
 *   OPENAI_API_KEY       — GPT-4o-mini (peut réutiliser la même clé qu'Élisée)
 *   GEMINI_API_KEY       — Google Gemini Flash (gratuit jusqu'à 1 500 req/j)
 *   DEEPSEEK_API_KEY     — DeepSeek Chat (très bon rapport qualité/prix)
 *   OLLAMA_HOST          — URL Ollama locale (défaut : http://localhost:11434)
 *   OLLAMA_MODEL         — Modèle Ollama à utiliser (défaut : mistral)
 *
 * Ollama est gratuit, local et sans token. Pour l'installer :
 *   brew install ollama
 *   ollama pull mistral   (ou llama3, gemma2, etc.)
 *   ollama serve
 */

import { NextRequest, NextResponse } from "next/server";

interface ReponseIA {
  modele: string;
  reponse: string;
  erreur?: string;
  local?: boolean;
}

async function consulterGPT(question: string): Promise<ReponseIA> {
  const key = process.env.OPENAI_API_KEY;
  if (!key) return { modele: "GPT", reponse: "", erreur: "OPENAI_API_KEY non configuré" };
  try {
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "gpt-4o-mini",
        messages: [{ role: "user", content: question }],
        max_tokens: 400,
      }),
    });
    if (!res.ok) throw new Error(`OpenAI ${res.status}`);
    const data = await res.json();
    return { modele: "GPT-4o-mini", reponse: data.choices[0]?.message?.content ?? "" };
  } catch (e) {
    return { modele: "GPT-4o-mini", reponse: "", erreur: e instanceof Error ? e.message : String(e) };
  }
}

async function consulterGemini(question: string): Promise<ReponseIA> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return { modele: "Gemini", reponse: "", erreur: "GEMINI_API_KEY non configuré" };
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${key}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contents: [{ parts: [{ text: question }] }] }),
      }
    );
    if (!res.ok) throw new Error(`Gemini ${res.status}`);
    const data = await res.json();
    const texte = data.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
    return { modele: "Gemini Flash", reponse: texte };
  } catch (e) {
    return { modele: "Gemini Flash", reponse: "", erreur: e instanceof Error ? e.message : String(e) };
  }
}

async function consulterDeepSeek(question: string): Promise<ReponseIA> {
  const key = process.env.DEEPSEEK_API_KEY;
  if (!key) return { modele: "DeepSeek", reponse: "", erreur: "DEEPSEEK_API_KEY non configuré" };
  try {
    const res = await fetch("https://api.deepseek.com/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "deepseek-chat",
        messages: [{ role: "user", content: question }],
        max_tokens: 400,
      }),
    });
    if (!res.ok) throw new Error(`DeepSeek ${res.status}`);
    const data = await res.json();
    return { modele: "DeepSeek", reponse: data.choices[0]?.message?.content ?? "" };
  } catch (e) {
    return { modele: "DeepSeek", reponse: "", erreur: e instanceof Error ? e.message : String(e) };
  }
}

async function consulterOllama(question: string): Promise<ReponseIA> {
  const host = process.env.OLLAMA_HOST ?? "http://localhost:11434";
  const model = process.env.OLLAMA_MODEL ?? "mistral";
  try {
    const res = await fetch(`${host}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        messages: [{ role: "user", content: question }],
        stream: false,
      }),
    });
    if (!res.ok) throw new Error(`Ollama ${res.status} — le serveur est-il démarré ? (ollama serve)`);
    const data = await res.json();
    const texte = data.message?.content ?? "";
    return { modele: `Ollama (${model})`, reponse: texte, local: true };
  } catch (e) {
    return {
      modele: `Ollama (${model})`,
      reponse: "",
      erreur: e instanceof Error ? e.message : String(e),
      local: true,
    };
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json() as { question: string; modeles?: string[] };
    const { question, modeles } = body;

    if (!question?.trim()) {
      return NextResponse.json({ error: "Une question est requise." }, { status: 400 });
    }

    const demandes = modeles ?? ["ollama", "gpt", "gemini", "deepseek"];

    const appels: Promise<ReponseIA>[] = [];
    if (demandes.includes("ollama"))   appels.push(consulterOllama(question));
    if (demandes.includes("gpt"))      appels.push(consulterGPT(question));
    if (demandes.includes("gemini"))   appels.push(consulterGemini(question));
    if (demandes.includes("deepseek")) appels.push(consulterDeepSeek(question));

    const reponses = await Promise.all(appels);
    const valides = reponses.filter((r) => !r.erreur && r.reponse.trim());
    const erreurs = reponses.filter((r) => r.erreur);

    return NextResponse.json({ reponses: valides, erreurs, total: valides.length });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : String(e) },
      { status: 500 }
    );
  }
}
