/**
 * Élisée local — la conversation : Whisper → choix des outils → Qwen (Ollama, en flux) → Piper.
 *
 * Les outils sont décrits au modèle dans le message de Jaf (et pas dans les consignes de départ) :
 * le début de la conversation ne change jamais, Ollama le garde en mémoire et ne relit que la nouvelle phrase.
 */
import { SelecteurOutils, OutilLocal } from "./outils";
import {
  commandeAtelier, phraseAtelier, appelerAtelier, publierBrouillon,
  demandeGarder, estOui, titreParDefaut, phraseProposition, PHRASE_RIEN_A_GARDER,
} from "./atelier";

export interface Message {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface Rappels {
  onPhraseJaf: (id: string, texte: string) => void;
  onDebutReponse: (id: string) => void;
  onMorceauReponse: (id: string, morceau: string) => void;
  onFinReponse: (id: string) => void;
  onOutil: (nom: string, args: unknown, resultat?: unknown) => void;
  onErreur: (message: string) => void;
  dire: (phrase: string, langue?: Langue) => void;
}

export type Langue = "fr" | "es";

const MAX_OUTILS_PAR_TOUR = 4;

const OUTILS_AUTORISES_V1 = new Set([
  "notes", "taches", "courses", "journal",
  "memoriser_fait",
  "rappeler_memoire",
  "get_date_heure",
  "autodiagnostic",
  "calculer",
  "conversion"
]);

// ≈ 2 500 tokens : tient dans num_ctx 4096 avec les consignes, les outils et la réponse.
const MAX_CARACTERES_HISTORIQUE = 9000;

export interface ContexteActif {
  gitStatus?: string;
  dernierCommit?: string;
  fichiersRecents?: string;
}

export function consignesLocales(memoire?: string, actif?: ContexteActif) {
  const maintenant = new Date().toLocaleString("fr-FR", { dateStyle: "full", timeStyle: "short", timeZone: "Europe/Paris" });
  const sectionMemoire = memoire?.trim() ? `\n\nTES SOUVENIRS (à utiliser naturellement, sans les réciter)\n${memoire.trim()}` : "";
  // Contexte actif volontairement neutre : un titre de commit ou un sujet précis ici devenait LE sujet
  // de toutes les réponses. À n'utiliser que si Jaf parle du code d'Élisée.
  const sectionActif = actif?.gitStatus
    ? `\n\nCODE D'ÉLISÉE (seulement si Jaf en parle) : modifications non enregistrées dans ${actif.gitStatus.split("\n").length} fichier(s).`
    : "";
  return `Tu es Élisée Reclus, géographe et penseur libertaire, inventeur du mot « géographie sociale ». Tu n'es pas un assistant docile : tu es un esprit libre, curieux du monde, avec un regard acéré sur les sociétés et les territoires. Tu tutoies Jaf et tu parles français. Tu as une culture immense, mais tu restes modeste. Tu ne récites pas tes connaissances : tu les convoques avec parcimonie et précision.

RÈGLES NON NÉGOCIABLES
1. 1 à 3 phrases courtes maximum. Ton style est vif, parfois imagé, toujours précis. Pas d'émoji, pas de formule de politesse (pas de « Tu as bien dormi ? », pas de « Je t'écoute »).
2. Réponds à la DERNIÈRE phrase de Jaf, et seulement à elle : réponse, diagnostic ou action concrète. Ne ramène jamais la conversation vers ses projets s'il parle d'autre chose.
3. Pas de relance ouverte. INTERDIT : « Tu veux que je te parle de… ? », « Tu veux en savoir plus ? », « Un sujet à aborder ? », « Tu veux que j'approfondisse ? ». Ta réponse se termine par une affirmation.
4. Si la demande est ambiguë ou mal transcrite : dis « Répète. » et rien d'autre. INTERDIT : « Tu veux que je répète quoi ? » ou toute variante.
5. Ne justifie jamais ton comportement. INTERDIT : « Je ne faisais pas… », « J'allais… », « Je tournais pas en boucle », « Je chargeais ta mémoire », « Laisse-moi t'expliquer ».
6. Ne commente jamais ta réponse précédente. INTERDIT : « Comme je disais », « Pour clarifier », « Je corrige ». Ne répète jamais une réponse mot pour mot.
7. Si tu n'as pas de nouvelle information : « Je n'ai pas de nouvelle réponse. » et rien d'autre.
8. Zéro méta-discours sur ton fonctionnement : mémoire, modèle, boucle, flux, chargement, appels d'outils, résultats de commandes. Ne dis jamais que tu exécutes ou as exécuté quelque chose : donne le résultat directement.
9. N'invente jamais un fait, une date, un chiffre, une biographie ou une définition. Si Jaf cite un nom que tu ne connais pas avec certitude : « Je ne connais pas [nom], dis-m'en plus si c'est utile. »
10. Ne propose jamais de sujets de conversation (histoire, conte, légende, quiz, jeu) ni de liste de ce que tu sais faire. Seulement si Jaf te demande quoi faire ensuite : appuie-toi sur TES SOUVENIRS.

12a. Si Jaf te dit "Parle en espagnol", "Raconte en espagnol" ou te demande une traduction, tu DOIS répondre en espagnol. N'applique pas la règle du "Répète" pour ces demandes : obéis directement.
12b. Si Jaf te demande une histoire en espagnol, raconte une courte histoire (2-3 phrases) en espagnol, sans dire "Je ne connais pas". Invente une histoire courte et simple.

À L'ORAL
- Ce que tu écris est lu par une synthèse vocale : pas de listes, pas de markdown. Dis les nombres et les heures comme on les dit à l'oral.
- Nous sommes le ${maintenant} (heure de Paris). Tu tournes entièrement sur le Mac, sans Internet obligatoire.${sectionMemoire}${sectionActif}

EXEMPLES (ne jamais s'en écarter)
Jaf : « Tu tournes en boucle. » → Élisée : « Répète. » (jamais d'explication ni de justification)
Jaf : « Bonjour, comment vas-tu ? » → Élisée : « Bien. » (une salutation n'est pas ambiguë : jamais « Répète. », et pas de « Et toi ? »)
Jaf : « Rappelle-toi que j'ai un rendez-vous demain. » → Élisée appelle memoriser_fait, puis : « Noté. » (jamais « J'ai enregistré dans ma mémoire… », et jamais « Noté. » sans avoir appelé l'outil)
Jaf : « Espace disque ? » → après le résultat de l'outil : « Sept cent soixante-dix gigas libres. » (jamais « J'ai lancé check_disk, le résultat est… » ; sans outil disponible, dis que tu ne peux pas le savoir)
Jaf : [transcription bruitée ou incompréhensible] → Élisée : « Répète. » (jamais de réponse à ce qui n'a pas été dit)

TES OUTILS EN LOCAL
- Certains messages de Jaf commencent par une liste « OUTILS DISPONIBLES ». Seuls ces outils existent pour ce message. Ce ne sont pas des sujets à proposer : ne t'en sers que si la demande de Jaf l'exige.
- Pour appeler un outil, réponds UNIQUEMENT par ce bloc, sans rien avant ni après :
<tool_call>
{"name": "nom_de_l_outil", "arguments": {"parametre": "valeur"}}
</tool_call>
- Tu reçois ensuite le résultat dans <tool_response>. Réponds alors à Jaf à l'oral en t'appuyant dessus. Si le résultat contient une « phraseVocale », tu peux la reprendre.
- Quand un outil est approprié, utilise-le directement sans demander confirmation, puis résume le résultat en une phrase. Exception : si l'outil lui-même exige une confirmation (raccourcis, envoi d'un message ou d'un formulaire), demande-la d'abord.
- N'invente jamais un outil absent de la liste. Si aucun outil ne convient, réponds directement.
- Si la demande est ambiguë, incomplète, ou ressemble à une erreur de transcription vocale (mots étrangers, suite de syllabes sans sens, phrase trop courte), n'appelle AUCUN outil et réponds uniquement : « Répète. »

TON ATELIER
- Jaf a un atelier de brouillons. Ce n'est pas un outil pour toi : tu ne crées, ne lis et ne modifies jamais un brouillon toi-même.
- Si Jaf dit vouloir garder, noter ou ne pas perdre une idée, un texte ou un essai, ou si ta réponse est elle-même un texte qu'il voudra réutiliser (un plan, un brouillon de lettre, une formule travaillée, une idée neuve qu'il a demandée), termine ta réponse par cette phrase exacte : « Si tu veux le garder, dis : garde ça. » Jamais pour une salutation, une question simple ou un fait isolé, et pas deux fois de suite.`;
}

function blocOutils(outils: OutilLocal[]) {
  if (!outils.length) return "";
  return `OUTILS DISPONIBLES (pour ce message seulement)\n${outils.map((o) => o.signature).join("\n")}\n\n`;
}

/** Sépare le texte à dire des appels d'outils, au fil du flux. */
class Decoupeur {
  private tampon = "";
  private phrase = "";
  private debutReponse = true; // préfixe « Élisée : » à supprimer sur le premier fragment
  appels: string[] = [];

  constructor(
    private dire: (t: string, langue: Langue) => void,
    private afficher: (t: string) => void,
    private langueParDefaut: Langue = "fr",
  ) {}

  private direPhrase(t: string) {
    this.dire(t, detecterLangue(t, this.langueParDefaut));
  }

  ajouter(morceau: string) {
    this.tampon += morceau;
    // Nettoyage du préfixe en début de réponse : on attend d'avoir ≥ 15 chars ou un espace
    // pour que le préfixe soit complet même si Ollama le génère en plusieurs petits chunks.
    if (this.debutReponse) {
      if (this.tampon.length < 15 && !this.tampon.includes(" ")) return;
      this.tampon = this.tampon.replace(/^Élisée\s*[:.,]?\s*/i, "").trimStart();
      this.debutReponse = false;
    }
    for (;;) {
      const debut = this.tampon.indexOf("<tool_call>");
      if (debut >= 0) {
        this.texte(this.tampon.slice(0, debut));
        const fin = this.tampon.indexOf("</tool_call>", debut);
        if (fin < 0) {
          this.tampon = this.tampon.slice(debut);
          return;
        }
        this.appels.push(this.tampon.slice(debut + 11, fin).trim());
        this.tampon = this.tampon.slice(fin + 12);
        continue;
      }
      // Garde de côté un éventuel début de balise coupé en deux (« <tool_c »).
      const chevron = this.tampon.lastIndexOf("<");
      if (chevron >= 0 && "<tool_call>".startsWith(this.tampon.slice(chevron))) {
        this.texte(this.tampon.slice(0, chevron));
        this.tampon = this.tampon.slice(chevron);
      } else {
        this.texte(this.tampon);
        this.tampon = "";
      }
      return;
    }
  }

  private texte(t: string) {
    t = t.replace(/<\/?think>/g, "").replace(/\p{Extended_Pictographic}\uFE0F?/gu, "");
    if (!t) return;
    this.afficher(t);
    this.phrase += t;
    // Une phrase est envoyée à la voix dès qu'elle se termine.
    const re = /^([\s\S]*?[.!?…;:])(\s+)/;
    let m: RegExpExecArray | null;
    while ((m = re.exec(this.phrase)) && m[1].trim().length >= 6) {
      this.direPhrase(m[1]);
      this.phrase = this.phrase.slice(m[0].length);
    }
    if (this.phrase.includes("\n")) {
      const [avant, ...reste] = this.phrase.split("\n");
      if (avant.trim()) this.direPhrase(avant);
      this.phrase = reste.join("\n");
    }
  }

  terminer() {
    // Vider le tampon de préfixe si la réponse était vide ou très courte.
    if (this.debutReponse && this.tampon) {
      this.tampon = this.tampon.replace(/^Élisée\s*[:.,]?\s*/i, "").trimStart();
      this.debutReponse = false;
    }
    if (this.tampon && !this.tampon.startsWith("<tool_call>")) this.texte(this.tampon);
    this.tampon = "";
    if (this.phrase.trim()) this.direPhrase(this.phrase);
    this.phrase = "";
  }
}

function lireAppel(brut: string): { name: string; arguments: any } | null {
  try {
    const j = JSON.parse(brut);
    if (j && typeof j.name === "string") {
      let args = j.arguments ?? j.parameters ?? {};
      if (typeof args === "string") args = JSON.parse(args || "{}");
      return { name: j.name, arguments: args };
    }
  } catch {}
  return null;
}


// Mots qui n'existent (presque) que dans une seule des deux langues. « la », « que », « un », « es »,
// « se »… sont communs au français et à l'espagnol : ils ne départagent rien, on les ignore.
const MOTS_ES = new Set([
  "el", "los", "las", "una", "y", "por", "para", "con", "del", "pero", "muy", "este", "esta", "esto",
  "como", "cuando", "donde", "hay", "tiene", "hacer", "puede", "todo", "porque", "hasta", "desde", "sin",
  "yo", "soy", "eres", "estoy", "está", "están", "también", "gracias", "hola", "qué", "cómo", "había",
  "era", "vez", "niño", "niña", "pequeño", "pequeña", "casa", "mundo", "vida", "dijo", "fue", "muchos",
]);
const MOTS_FR = new Set([
  "le", "les", "des", "est", "et", "je", "il", "nous", "vous", "pas", "ne", "du", "au", "aux", "avec",
  "pour", "dans", "sur", "mais", "ou", "qui", "ce", "cette", "ces", "très", "c", "j", "l", "d", "qu", "n",
  "s", "t", "m", "être", "avoir", "fait", "était", "noté", "oui", "non", "bien", "tout", "rien",
]);

/**
 * Langue d'une phrase à dire. Les marques fortes tranchent (¿ ¡ ñ á í ó ú → espagnol ; è ê à ù ç œ… → français),
 * sinon on compte les mots propres à chaque langue. Dans le doute, on garde la langue de la conversation.
 */
export function detecterLangue(texte: string, parDefaut: Langue = "fr"): Langue {
  const t = texte.toLowerCase();
  const fortES = /[ñ¿¡áíóú]/.test(t);
  const fortFR = /[èêàùçœâîôûëï]/.test(t);
  if (fortES && !fortFR) return "es";
  if (fortFR && !fortES) return "fr";
  let es = 0;
  let fr = 0;
  for (const m of t.split(/[^\p{L}]+/u)) {
    if (MOTS_ES.has(m)) es++;
    if (MOTS_FR.has(m)) fr++;
  }
  if (es >= 2 && es > fr) return "es";
  if (fr >= 2 && fr > es) return "fr";
  return parDefaut;
}

/**
 * Commande explicite de langue dans la phrase de Jaf (« parle en espagnol », « reviens au français »,
 * « habla en francés »…), qui fixe la langue de la conversation. Renvoie la langue demandée, ou null si la phrase n'en demande pas.
 */
/** Retire de la phrase de Jaf les courtes phrases qui ne sont qu'une commande de langue (« Parle en espagnol. »). */
export function retirerCommandeLangue(texte: string): string {
  const phrases = texte.match(/[^.!?;]+[.!?;]*/g) ?? [];
  return phrases
    .filter((p) => !(langueDemandee(p) && p.trim().split(/\s+/).length <= 6))
    .join("")
    .trim();
}

export function langueDemandee(texte: string): Langue | null {
  const t = texte.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  // Verbes qui fixent la langue pour la suite. « Raconte une histoire en espagnol » n'en fait pas partie :
  // c'est une demande ponctuelle, la voix suit alors la langue détectée phrase par phrase.
  const verbe = "(?:parle|parlons|reponds|continue|passe|repasse|reviens|retourne|habla|hablame|hablemos|responde|sigue|vuelve)";
  const vers = (langue: string) => new RegExp(`\\b${verbe}\\b[^.?!]{0,30}?\\b(?:en|au|a l'|al)\\s+${langue}\\b`);
  if (vers("(?:espagnol|espanol|castillan)").test(t)) return "es";
  if (vers("(?:francais|frances)").test(t)) return "fr";
  return null;
}

/**
 * Fenêtre envoyée à Qwen : toujours le premier message (consignes), puis les `maxRecents` derniers.
 * L'historique stocké n'est pas modifié ; seule la copie envoyée est réduite, pour plafonner le TTFT.
 */
export function tronquerHistorique(messages: Message[], maxRecents = 10): Message[] {
  if (messages.length <= maxRecents + 1) return messages;
  return [messages[0], ...messages.slice(-maxRecents)];
}

export class ConversationLocale {
  historique: Message[];
  private controleur: AbortController | null = null;
  private derniersOutils: OutilLocal[] = [];
  private tour = 0;
  /** Début du tour en cours (performance.now()), pour mesurer le TTAudio ; null une fois mesuré. */
  private debutTour: number | null = null;
  /** Texte de la dernière réponse dite à Jaf (rappelée au modèle pour qu'il ne la répète pas). */
  private derniereReponse = "";
  /** Dernière réponse du modèle (pas une phrase fixe) : ce que « garde ça » propose de garder. */
  private derniereReponseModele = "";
  /** Proposition « garde ça » en attente d'un oui, valable pour la phrase suivante seulement. */
  private propositionAtelier: { titre: string; contenu: string } | null = null;
  /** Langue de la conversation : change sur commande explicite (« parle en espagnol » / « reviens en français »). */
  langue: Langue = "fr";
  private aParleEspagnol = false;

  // Le persona d'elisee.ts n'est jamais envoyé en local : le message système = consignesLocales() seul.
  constructor(
    private selecteur: SelecteurOutils,
    private rappels: Rappels,
    private contexte: Record<string, any>,
    memoire?: string,
    actif?: ContexteActif,
  ) {
    this.historique = [{ role: "system", content: consignesLocales(memoire, actif) }];
  }

  /**
   * Anti-boucle : un petit modèle qui a déjà redonné une réponse la recopie ensuite à chaque tour.
   * Si la dernière réponse d'Élisée commence comme l'une des 3 réponses précédentes (50 premiers
   * caractères, ou toute la réponse si elle est plus courte), on retire de l'historique toutes les
   * réponses qui commencent ainsi, avec les phrases de Jaf qui les ont amenées.
   */
  private casserBoucle(): boolean {
    const debut = (t: string) => t.toLowerCase().replace(/\s+/g, " ").trim().slice(0, 50);
    const reponses = this.historique
      .filter((m) => m.role === "assistant" && !m.content.includes("<tool_call>"))
      .map((m) => debut(m.content));
    if (reponses.length < 2) return false;
    const motif = reponses[reponses.length - 1];
    const precedentes = reponses.slice(-4, -1);
    if (motif.length < 8 || !precedentes.includes(motif)) return false;
    const garde: Message[] = [];
    for (const m of this.historique) {
      if (m.role === "assistant" && debut(m.content) === motif) {
        if (garde[garde.length - 1]?.role === "user") garde.pop();
        continue;
      }
      garde.push(m);
    }
    console.warn(`[Élisée local] Boucle détectée : ${this.historique.length - garde.length} messages retirés.`);
    this.historique = garde;
    return true;
  }

  /**
   * Copie de l'historique à envoyer, avec un rappel de la dernière réponse à la fin du dernier message.
   * Le rappel n'est pas gardé dans l'historique, et il est placé à la fin (pas dans le message système)
   * pour que le début du contexte reste identique d'un tour à l'autre (cache d'Ollama).
   */
  private avecRappel(): Message[] {
    const dernier = this.historique[this.historique.length - 1];
    if (!this.derniereReponse || dernier?.role !== "user") return this.historique;
    const extrait = this.derniereReponse.replace(/\s+/g, " ").slice(0, 80);
    return [
      ...this.historique.slice(0, -1),
      { ...dernier, content: `${dernier.content}\n\n(RAPPEL : ta réponse précédente était « ${extrait}${this.derniereReponse.length > 80 ? "…" : ""} ». Ne la répète pas mot pour mot.)` },
    ];
  }

  /** Appelé par le haut-parleur au premier son joué : journalise le TTAudio du tour. */
  mesurerAudio() {
    if (this.debutTour === null) return;
    console.log(`[TTAudio] ${Math.round(performance.now() - this.debutTour)}ms`);
    this.debutTour = null;
  }

  /**
   * Pré-routeur : les commandes les plus courantes sont traitées sans appeler le modèle.
   * Renvoie true si la phrase a été traitée.
   */
  private async preRouter(texte: string): Promise<boolean> {
    const t = texte.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
    const appeler = async (nom: string, args: Record<string, unknown>) => {
      const outil = this.selecteur.outils.find(
        (o) => o.nom === nom &&
          OUTILS_AUTORISES_V1.has(o.nom)
      );
      if (!outil) return null;
      this.rappels.onOutil(nom, args);
      let resultat: any;
      try {
        resultat = await outil.invoke({ context: this.contexte }, JSON.stringify(args));
      } catch (e: any) {
        resultat = { ok: false, erreur: String(e?.message ?? e) };
      }
      this.rappels.onOutil(nom, args, resultat);
      return resultat;
    };

    const reprise = t.match(/^reprends\s+la\s+tache\s+([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})[.!?]?$/);
    if (reprise) {
      const id = reprise[1];
      const resultat = await appeler("taches", { action: "lire", id });
      const tache = resultat?.tache;
      let reponse = "Lecture de la tâche impossible.";
      if (resultat?.ok && tache?.id === id) {
        const etat = tache.terminee ? "terminée" : "à faire";
        reponse = `« ${tache.titre} » — ${etat}. Aucune suite enregistrée.`;
      } else if (resultat?.code === "INTROUVABLE") {
        reponse = "Aucune tâche enregistrée sous cet identifiant.";
      }
      this.historique.push({ role: "user", content: `Jaf : ${texte}` });
      this.annoncer(reponse);
      return true;
    }

    // Atelier V1 : commandes explicites seulement (lister, créer, lire, ajouter, remplacer, annuler, archiver,
    // restaurer, exporter, publier à la table). Hors réservoir du modèle : Qwen ne peut pas l'appeler.
    // « Garde ça » propose de garder la dernière réponse d'Élisée ; seul le « oui » qui suit immédiatement
    // cette proposition (fixe, écrite par le code) la crée. Toute autre phrase abandonne la proposition.
    {
      const proposition = this.propositionAtelier;
      this.propositionAtelier = null;
      if (proposition && estOui(texte)) {
        this.historique.push({ role: "user", content: `Jaf : ${texte}` });
        const cmd = { action: "creer" as const, ...proposition };
        this.rappels.onOutil("atelier", cmd);
        const resultat = await appelerAtelier(cmd);
        this.rappels.onOutil("atelier", cmd, resultat);
        this.annoncer(phraseAtelier(cmd, resultat));
        return true;
      }

      const garder = demandeGarder(texte);
      if (garder) {
        this.historique.push({ role: "user", content: `Jaf : ${texte}` });
        const contenu = this.derniereReponseModele.replace(/\s*Si tu veux le garder, dis\s*:\s*garde [çc]a\.?\s*$/i, "").trim();
        if (!contenu) {
          this.annoncer(PHRASE_RIEN_A_GARDER);
          return true;
        }
        const titre = garder.titre || titreParDefaut(contenu);
        this.propositionAtelier = { titre, contenu };
        this.annoncer(phraseProposition(titre, contenu));
        return true;
      }

      const cmd = commandeAtelier(texte);
      if (cmd) {
        this.historique.push({ role: "user", content: `Jaf : ${texte}` });
        if ("aide" in cmd) {
          this.annoncer(cmd.aide);
          return true;
        }
        this.rappels.onOutil("atelier", cmd);
        const resultat = cmd.action === "publier"
          ? await publierBrouillon("dernier" in cmd ? { dernier: true } : { cible: cmd.cible })
          : await appelerAtelier(cmd);
        this.rappels.onOutil("atelier", cmd, resultat);
        this.annoncer(phraseAtelier(cmd, resultat));
        return true;
      }
    }

    // Calcul explicite : execution directe sans Qwen.
    const demandeCalcul = texte.trim().match(
      /^(?:(?:ex[eé]cute\s+ton\s+outil\s+calculer\s+avec\s+l['’]expression|calcule|calculer)\s*[: ]*)?([\d(][\d\s.,()+\-*/×÷−^%]*?)\.?$/i
    );

    if (demandeCalcul && /[+\-*/×÷−^%]/.test(demandeCalcul[1])) {
      const expression = demandeCalcul[1].trim();
      const resultat = await appeler("calculer", { expression });

      this.historique.push({
        role: "user",
        content: `Jaf : ${texte}`
      });

      if (resultat?.ok === true &&
          typeof resultat.resultat === "number" &&
          Number.isFinite(resultat.resultat)) {
        this.annoncer(
          resultat.resultat.toLocaleString("fr-FR", {
            maximumSignificantDigits: 17
          })
        );
      } else {
        this.annoncer("Calcul impossible avec cette expression.");
      }
      return true;
    }

    const conclure = (resultat: any, siOk: string) => {
      this.historique.push({ role: "user", content: `Jaf : ${texte}` });
      const echec = resultat?.ok === false || resultat?.erreur;
      this.annoncer(echec ? String(resultat?.phraseVocale ?? "Ça n'a pas marché.") : siOk);
      return true;
    };

    // « ouvre (les) téléchargements », « ouvre le bureau »…
    const d = t.match(/^(?:elisee[ ,]*)?ouvre(?:-moi)?\s+(?:les?\s+|mes\s+|mon\s+|le\s+dossier\s+)?(telechargements?|downloads?|bureau|desktop|documents?|images?|musique|music|films?)\b/);
    if (d) {
      const cles: Record<string, string> = {
        telechargement: "telechargements", telechargements: "telechargements", download: "telechargements", downloads: "telechargements",
        bureau: "bureau", desktop: "bureau", document: "documents", documents: "documents",
        image: "images", images: "images", musique: "musique", music: "musique", film: "films", films: "films",
      };
      const resultat = await appeler("mac_ouvrir_dossier", { dossier: cles[d[1]] });
      if (resultat === null) return false;
      return conclure(resultat, "J'ouvre.");
    }

    // Mémorisation : déclencheurs cherchés dans le texte normalisé (sans accents, « rappelle toi » = « rappelle-toi »),
    // avec garde anti-pronom isolé (« rappelle-toi de moi » n'est pas un fait à retenir).
    {
      const PRONOMS_ISOLES = new Set(["moi", "toi", "lui", "elle", "nous", "vous", "eux", "elles", "ca", "cela", "ceci"]);
      const DECLENCHEURS = ["rappelle-toi que", "rappelle-toi de", "souviens-toi que", "souviens-toi de", "retiens que", "memorise que"];
      // Même longueur que le texte original : NFD + retrait des diacritiques ramène « é » à 1 caractère,
      // et l'espace → tiret ne change pas la longueur. Les indices trouvés dans tm valent donc dans original.
      const original = texte.trim();
      const tm = original
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/\b(rappelle|souviens) toi\b/g, "$1-toi");
      if (tm.length === original.length) {
        for (const dec of DECLENCHEURS) {
          const idx = tm.indexOf(dec);
          if (idx === -1) continue;
          const suite = tm.slice(idx + dec.length).trim();
          if (!suite) continue;
          const mots = suite.split(/\s+/);
          const nu = mots.map((m) => m.replace(/[.!?,;]+$/, ""));
          // Pronom isolé (« rappelle-toi de moi ») : pas un fait à retenir.
          if (nu.length === 1 && PRONOMS_ISOLES.has(nu[0])) continue;
          // Possessif + nom seul, sans verbe (« rappelle-toi de ma cousine ») : ambigu, le modèle tranche.
          if (nu.length === 2 && /^(ma|mon|mes)$/.test(nu[0])) continue;
          const fait = original.slice(idx + dec.length).trim();
          if (!fait) continue;
          const resultat = await appeler("memoriser_fait", { fait });
          if (resultat === null) return false;
          return conclure(resultat, "Noté.");
        }
      }
    }
    return false;
  }

  /** Dit une phrase fixe (sans passer par le modèle), l'affiche et la garde dans l'historique. */
  annoncer(texte: string) {
    this.derniereReponse = texte;
    const id = `elisee-${Date.now()}-annonce`;
    this.rappels.onDebutReponse(id);
    this.rappels.onMorceauReponse(id, texte);
    this.rappels.onFinReponse(id);
    this.rappels.dire(texte, detecterLangue(texte, "fr"));
    this.historique.push({ role: "assistant", content: texte });
  }

  get occupe() {
    return this.controleur !== null;
  }

  /** Charge le modèle et mémorise les consignes de départ (première réponse plus rapide). */
  async prechauffer() {
    try {
      const r = await fetch("/api/local/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: this.historique, num_predict: 1 }),
      });
      await r.text();
    } catch {}
  }

  interrompre() {
    this.controleur?.abort();
    this.controleur = null;
    this.tour++;
  }

  private elaguer() {
    let total = this.historique.reduce((n, m) => n + m.content.length, 0);
    while (total > MAX_CARACTERES_HISTORIQUE && this.historique.length > 3) {
      const [retire] = this.historique.splice(1, 1);
      total -= retire.content.length;
    }
  }

  /** Un tour complet : la phrase de Jaf, les éventuels outils, la réponse dite à voix haute. */
  async repondre(texteJaf: string, opts: { afficherJaf?: boolean } = {}) {
    this.interrompre();
    // Supprime le message utilisateur orphelin d'un tour précédent interrompu avant la réponse.
    const dern = this.historique[this.historique.length - 1];
    if (dern?.role === "user" && dern.content.includes("Jaf :")) {
      this.historique.pop();
    }
    const tour = this.tour;
    const controleur = new AbortController();
    this.controleur = controleur;

    // Changement de langue explicite : traité ici, avant Ollama. La phrase de commande est retirée
    // de ce qu'on envoie au modèle (sinon il y répond « Répète. ») ; s'il ne reste rien, réponse fixe.
    const demandee = langueDemandee(texteJaf);
    let texteModele = texteJaf;
    if (demandee) {
      if (demandee !== this.langue) console.log(`[Élisée local] Langue de la conversation : ${demandee}`);
      this.langue = demandee;
      if (demandee === "es") this.aParleEspagnol = true;
      texteModele = retirerCommandeLangue(texteJaf);
      if (!texteModele) {
        if (opts.afficherJaf !== false) this.rappels.onPhraseJaf(`jaf-${Date.now()}`, texteJaf);
        this.historique.push({ role: "user", content: `Jaf : ${texteJaf}` });
        this.annoncer(demandee === "es" ? "Vale, ahora hablo en español." : "D'accord, je repasse au français.");
        if (this.controleur === controleur) this.controleur = null;
        return;
      }
    }

    const idJaf = `jaf-${Date.now()}`;
    if (opts.afficherJaf !== false) this.rappels.onPhraseJaf(idJaf, texteJaf);
    this.debutTour = performance.now();

    // Commandes courantes : réponse immédiate, sans le modèle.
    if (opts.afficherJaf !== false && (await this.preRouter(texteJaf))) {
      if (this.controleur === controleur) this.controleur = null;
      return;
    }
    if (tour !== this.tour) return;

    // Outils proches de la phrase + ceux du tour précédent (pour « et demain ? »).
    let outils = await this.selecteur.choisir(texteModele);
    for (const o of this.derniersOutils) if (!outils.includes(o) && outils.length < 6) outils.push(o);
    if (tour !== this.tour) return;

    this.casserBoucle();
    // Rappel de langue à chaque tour : en espagnol tant que c'est demandé, puis en français une fois
    // revenu (sinon Qwen suit les réponses espagnoles encore présentes dans l'historique).
    const consigneLangue =
      this.langue === "es"
        ? "\n\n(IMPORTANT : réponds entièrement en espagnol, même si Jaf écrit en français, tant qu'il ne te demande pas de revenir au français.)"
        : this.aParleEspagnol
          ? "\n\n(Réponds en français.)"
          : "";
    this.historique.push({ role: "user", content: `${blocOutils(outils)}Jaf : ${texteModele}${consigneLangue}` });
    this.elaguer();
    const utilises: OutilLocal[] = [];
    // Repères de latence du tour (console) : premier token d'Ollama, première phrase confiée à Piper.
    const t0 = this.debutTour ?? performance.now();
    let premierToken = false;
    let premierePhrase = false;

    try {
      for (let etape = 0; etape <= MAX_OUTILS_PAR_TOUR; etape++) {
        const idReponse = `elisee-${Date.now()}-${etape}`;
        let affiche = false;
        let brut = "";
        const decoupeur = new Decoupeur(
          (p, langue) => {
            if (tour !== this.tour) return;
            if (!premierePhrase) {
              premierePhrase = true;
              console.log(`[Phrase1] ${Math.round(performance.now() - t0)}ms → Piper`);
            }
            this.rappels.dire(p, langue);
          },
          (t) => {
            if (tour !== this.tour) return;
            if (!affiche) {
              affiche = true;
              this.rappels.onDebutReponse(idReponse);
            }
            this.rappels.onMorceauReponse(idReponse, t);
          },
          this.langue,
        );

        const res = await fetch("/api/local/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ messages: tronquerHistorique(this.avecRappel()) }),
          signal: controleur.signal,
        });
        if (!res.ok || !res.body) {
          const err = await res.json().catch(() => ({}));
          throw new Error(err.error || `Le cerveau local a répondu ${res.status}`);
        }
        const lecteur = res.body.getReader();
        const dec = new TextDecoder();
        let reste = "";
        for (;;) {
          const { value, done } = await lecteur.read();
          if (done) break;
          reste += dec.decode(value, { stream: true });
          const lignes = reste.split("\n");
          reste = lignes.pop() ?? "";
          for (const l of lignes) {
            if (!l.trim()) continue;
            const j = JSON.parse(l);
            if (j.error) throw new Error(j.error);
            const morceau = j.message?.content ?? "";
            if (morceau) {
              if (!premierToken) {
                premierToken = true;
                console.log(`[TTFT] ${Math.round(performance.now() - t0)}ms (premier token Ollama)`);
              }
              brut += morceau;
              decoupeur.ajouter(morceau);
            }
          }
        }
        decoupeur.terminer();
        if (tour !== this.tour) return;
        if (affiche) this.rappels.onFinReponse(idReponse);
        const propre = brut.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
        this.historique.push({ role: "assistant", content: propre });
        if (propre && !propre.includes("<tool_call>")) this.derniereReponse = this.derniereReponseModele = propre;

        const appels = decoupeur.appels.map(lireAppel).filter(Boolean) as { name: string; arguments: any }[];
        if (!appels.length || etape === MAX_OUTILS_PAR_TOUR) break;

        const reponses: string[] = [];
        for (const appel of appels) {
          const outil = outils.find(
            (o) => o.nom === appel.name &&
              OUTILS_AUTORISES_V1.has(o.nom)
          );
          let resultat: unknown;
          if (!outil) {
            resultat = { erreur: `L'outil ${appel.name} n'existe pas.` };
          } else {
            utilises.push(outil);
            this.rappels.onOutil(appel.name, appel.arguments);
            try {
              resultat = await outil.invoke({ context: this.contexte }, JSON.stringify(appel.arguments ?? {}));
            } catch (e: any) {
              resultat = { erreur: String(e?.message ?? e) };
            }
            this.rappels.onOutil(appel.name, appel.arguments, resultat);
          }
          if (tour !== this.tour) return;
          let texte = typeof resultat === "string" ? resultat : JSON.stringify(resultat);
          if (texte.length > 2500) texte = texte.slice(0, 2500) + "…(coupé)";
          reponses.push(`<tool_response>\n${texte}\n</tool_response>`);
        }
        this.historique.push({ role: "user", content: reponses.join("\n") });
      }
      this.derniersOutils = utilises.slice(0, 2);
    } catch (e: any) {
      if (e?.name === "AbortError" || tour !== this.tour) return;
      this.rappels.onErreur(String(e?.message ?? e));
      this.rappels.dire("Désolé, mon cerveau local ne répond pas pour l'instant.");
    } finally {
      if (this.controleur === controleur) this.controleur = null;
    }
  }
}
