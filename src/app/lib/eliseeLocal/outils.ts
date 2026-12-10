import { outilsQuotidiens } from "./quotidien";
import { calculatriceLocale, conversionLocale } from "./calculConversion";
/**
 * Élisée local — réservoir d'outils.
 *
 * Rassemble les outils mémoire natifs et les outils custom actifs dans un seul réservoir,
 * et choisit à chaque phrase les quelques outils utiles grâce aux empreintes de sens.
 * Un petit modèle local se perd s'il voit 400 outils : il n'en voit que 4 à 6.
 */

export interface OutilLocal {
  nom: string;
  description: string;
  schema: any;
  signature: string; // version compacte montrée au modèle
  invoke: (runContext: any, input: string) => Promise<unknown>;
}

const MAX_DESCRIPTION = 220;

function court(t: string, n: number) {
  const s = String(t ?? "").replace(/\s+/g, " ").trim();
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}

function typeDe(p: any): string {
  if (!p) return "texte";
  if (Array.isArray(p.enum)) return p.enum.slice(0, 8).map((v: unknown) => JSON.stringify(v)).join("|");
  const t = Array.isArray(p.type) ? p.type.filter((x: string) => x !== "null")[0] : p.type;
  if (!t && Array.isArray(p.anyOf)) return typeDe(p.anyOf.find((x: any) => x?.type !== "null"));
  if (t === "array") return `liste de ${typeDe(p.items)}`;
  if (t === "integer" || t === "number") return "nombre";
  if (t === "boolean") return "vrai/faux";
  if (t === "object") return "objet";
  return "texte";
}

function signatureDe(nom: string, description: string, schema: any) {
  const props = schema?.properties ?? {};
  const params = Object.entries(props).map(([cle, p]: [string, any]) => {
    const desc = p?.description ? ` — ${court(p.description, 70)}` : "";
    return `${cle}: ${typeDe(p)}${desc}`;
  });
  const lignes = [`- ${nom} : ${court(description, MAX_DESCRIPTION)}`];
  if (params.length) lignes.push(`  paramètres : ${params.join(" ; ")}`);
  return lignes.join("\n");
}

// ─── Outils propres au mode local ──────────────────────────────────────────

const schemaMemoriser = {
  type: "object",
  properties: {
    fait: { type: "string", description: "Le fait à retenir, en une phrase courte à la troisième personne (ex. « Jaf a changé de pneus »)." },
  },
  required: ["fait"],
};
const descriptionMemoriser =
  "Mémoriser durablement un fait marquant sur Jaf (préférence, projet, événement, info perso) quand il dit « retiens que », « note que », « souviens-toi que » ou que c'est important. Mémoriser, retenir, noter, souvenir.";

const memoriserFait: OutilLocal = {
  nom: "memoriser_fait",
  description: descriptionMemoriser,
  schema: schemaMemoriser,
  signature: signatureDe("memoriser_fait", descriptionMemoriser, schemaMemoriser),
  invoke: async (_ctx, input) => {
    let fait = "";
    try {
      fait = String(JSON.parse(input || "{}").fait ?? "").trim();
    } catch {}
    if (!fait) return { ok: false, erreur: "Rien à retenir : le paramètre « fait » est vide." };
    const res = await fetch("/api/local/memoire", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fait }),
    });
    if (!res.ok) return { ok: false, erreur: `Mémoire indisponible (${res.status}).` };
    return { ok: true, phraseVocale: "Noté." };
  },
};

const schemaRappeler = { type: "object", properties: {}, required: [] };
const descriptionRappeler =
  "Relire tout ce qu'Élisée a mémorisé sur Jaf, quand il demande « qu'est-ce que tu sais de moi », « de quoi tu te souviens », « rappelle-moi ce que je t'ai dit ». Mémoire, souvenirs, se rappeler.";

const rappelerMemoire: OutilLocal = {
  nom: "rappeler_memoire",
  description: descriptionRappeler,
  schema: schemaRappeler,
  signature: signatureDe("rappeler_memoire", descriptionRappeler, schemaRappeler),
  invoke: async () => {
    const res = await fetch("/api/local/memoire").catch(() => null);
    if (!res?.ok) return { ok: false, erreur: "Mémoire indisponible." };
    const { contenu } = await res.json().catch(() => ({ contenu: "" }));
    if (!String(contenu ?? "").trim()) return { ok: true, souvenirs: "", phraseVocale: "Je n'ai encore rien retenu sur toi." };
    return { ok: true, souvenirs: contenu, phraseVocale: "Voici ce que je sais de toi." };
  },
};


const schemaDiagnostic = {
  type: "object",
  properties: {},
  required: [],
  additionalProperties: false
};

const dateHeureLocale: OutilLocal = {
  nom: "get_date_heure",
  description: "Donne la date et l'heure actuelles en France.",
  schema: schemaDiagnostic,
  signature: signatureDe(
    "get_date_heure",
    "Date et heure actuelles en France.",
    schemaDiagnostic
  ),
  invoke: async () => {
    const now = new Date();
    return {
      ok: true,
      date: now.toLocaleDateString("fr-FR", {
        dateStyle: "full",
        timeZone: "Europe/Paris"
      }),
      heure: now.toLocaleTimeString("fr-FR", {
        timeZone: "Europe/Paris"
      }),
      fuseau: "Europe/Paris"
    };
  }
};

const autodiagnostic: OutilLocal = {
  nom: "autodiagnostic",
  description: "Controle les services locaux et recense les outils natifs.",
  schema: schemaDiagnostic,
  signature: signatureDe(
    "autodiagnostic",
    "Diagnostic des services locaux et outils natifs.",
    schemaDiagnostic
  ),
  invoke: async () => {
    const res = await fetch("/api/local/etat")
      .catch(() => null);
    const services = res?.ok
      ? await res.json().catch(() => null)
      : null;

    return {
      ok: services !== null,
      mode: "local",
      services,
      outilsNatifs: OUTILS_LOCAUX.map(o => o.nom),
      nombreOutilsNatifs: OUTILS_LOCAUX.length,
      limites: "Disponibilite declaree des services. Aucun test fonctionnel automatique.",
      microphone: "Non teste"
    };
  }
};

const OUTILS_LOCAUX: OutilLocal[] = [
  ...outilsQuotidiens,
  calculatriceLocale,
  conversionLocale,
  memoriserFait,
  rappelerMemoire,
  dateHeureLocale,
  autodiagnostic
];


/**
 * Outils custom de Jaf (tools-custom.local.json, côté serveur) : seuls les actifs sont listés.
 * Le modèle ne voit que le nom et la description ; l'exécution se fait sur le serveur.
 */
export async function chargerOutilsCustom(): Promise<OutilLocal[]> {
  const r = await fetch("/api/local/tools").catch(() => null);
  if (!r?.ok) return [];
  const { outils } = await r.json().catch(() => ({ outils: [] }));
  const schema = { type: "object", properties: {}, required: [] };
  return (Array.isArray(outils) ? outils : []).map((o: { name: string; description: string }) => ({
    nom: o.name,
    description: o.description,
    schema,
    signature: signatureDe(o.name, o.description, schema),
    invoke: async () => {
      const res = await fetch(`/api/local/tools/executer?name=${encodeURIComponent(o.name)}`, { method: "POST" }).catch(() => null);
      if (!res) return { erreur: "Serveur injoignable." };
      return res.json().catch(() => ({ erreur: `Réponse illisible (${res.status}).` }));
    },
  }));
}

/**
 * Réservoir local : uniquement les outils mémoire natifs et les outils custom actifs.
 * Les outils des agents OpenAI (elisee.ts, eliseeMac.ts) ne sont plus repris en local.
 */
export function reservoirOutils(custom: OutilLocal[] = []): OutilLocal[] {
  const vus = new Map<string, OutilLocal>();
  for (const o of OUTILS_LOCAUX) vus.set(o.nom, o);
  // Outils custom en dernier ; ils ne remplacent jamais un outil mémoire.
  for (const o of custom) {
    if (vus.has(o.nom)) console.warn(`[Élisée local] Outil custom « ${o.nom} » ignoré : ce nom existe déjà.`);
    else vus.set(o.nom, o);
  }
  return [...vus.values()];
}

/** Consignes de l'agent principal, sans la partie « équipe » (inutile en local). */
export function personaDe(agents: any[]): string {
  const principal = agents[0];
  const brut = typeof principal?.instructions === "string" ? principal.instructions : "";
  const coupe = brut.indexOf("L'ÉQUIPE ÉLISÉE");
  return (coupe > 0 ? brut.slice(0, coupe) : brut).trim();
}

// ─── Choix des outils par le sens ──────────────────────────────────────────

function cosinus(a: number[], b: number[]) {
  let s = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    s += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return s / (Math.sqrt(na * nb) || 1);
}

async function empreintes(textes: string[], garder: boolean): Promise<number[][]> {
  const res = await fetch("/api/local/embed", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ textes, garder }),
  });
  if (!res.ok) throw new Error(`empreintes : ${res.status}`);
  return (await res.json()).vecteurs;
}

const sansAccents = (t: string) => t.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

export class SelecteurOutils {
  private vecteurs: number[][] | null = null;
  private preparation: Promise<void> | null = null;

  constructor(public outils: OutilLocal[]) {}

  /** Calcule (ou relit depuis le cache du serveur) les empreintes des outils. */
  preparer() {
    if (!this.preparation) {
      const textes = this.outils.map((o) => `${o.nom.replace(/_/g, " ")} : ${court(o.description, 400)}`);
      this.preparation = empreintes(textes, true)
        .then((v) => {
          this.vecteurs = v;
        })
        .catch((e) => {
          console.warn("[Élisée local] Empreintes des outils indisponibles, repli sur les mots-clés.", e);
          this.preparation = null;
        });
    }
    return this.preparation;
  }

  get pret() {
    return this.vecteurs !== null;
  }

  /**
   * Garde les `combien` outils les plus proches de la phrase.
   * `seuil` écarte les outils trop éloignés : une simple discussion ne montre aucun outil (réponse plus rapide).
   */
  async choisir(phrase: string, combien = 5, seuil = 0.42): Promise<OutilLocal[]> {

    const demande = sansAccents(phrase);
    const explicite = this.outils.filter(o =>
      demande.includes(sansAccents(o.nom))
      || (o.nom === "autodiagnostic"
          && /autodiagnostic|auto.diagnostic|etat des services/.test(demande))
      || (o.nom === "get_date_heure"
          && /quelle heure|quelle date|quel jour sommes/.test(demande))
    );
    if (explicite.length) return explicite.slice(0, combien);

    if (this.vecteurs) {
      try {
        const [v] = await empreintes([phrase], false);
        return this.vecteurs
          .map((vec, i) => ({ i, s: cosinus(v, vec) }))
          .filter((x) => x.s >= seuil)
          .sort((a, b) => b.s - a.s)
          .slice(0, combien)
          .map((x) => this.outils[x.i]);
      } catch {
        /* repli ci-dessous */
      }
    }
    // Repli : mots communs entre la phrase et le nom/la description de l'outil.
    const mots = sansAccents(phrase).split(/[^a-z0-9]+/).filter((m) => m.length > 3);
    if (!mots.length) return [];
    return this.outils
      .map((o) => {
        const t = sansAccents(`${o.nom} ${o.description}`);
        return { o, s: mots.reduce((n, m) => n + (t.includes(m) ? 1 : 0), 0) };
      })
      .filter((x) => x.s >= 2)
      .sort((a, b) => b.s - a.s)
      .slice(0, combien)
      .map((x) => x.o);
  }
}
