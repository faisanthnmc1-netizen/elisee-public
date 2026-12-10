/**
 * Élisée — spécialiste du Mac (Elisee_mac)
 *
 * À placer dans : src/app/agentConfigs/eliseeMac.ts
 * Les actions passent par la route serveur /api/mac (src/app/api/mac/route.ts),
 * qui tourne sur le Mac de Jaf et n'accepte qu'une liste fermée d'actions.
 */

import { RealtimeAgent, tool } from "@openai/agents/realtime";

async function mac(corps: Record<string, unknown>) {
  try {
    const res = await fetch("/api/mac", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(corps),
      signal: AbortSignal.timeout(12000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, erreur: data.error || `Le Mac ne répond pas (${res.status}).` };
    return data;
  } catch {
    return { ok: false, erreur: "Je n'arrive pas à joindre le Mac pour l'instant." };
  }
}

const vide = () => ({ type: "object" as const, properties: {}, required: [] as string[], additionalProperties: false as const });

const ouvrirApp = tool({
  name: "mac_ouvrir_app",
  description:
    "Ouvre une application sur le Mac de Jaf. nom = le nom exact de l'app telle qu'elle apparaît dans le dossier Applications " +
    "(ex. Safari, Google Chrome, Musique, Mail, Calendrier, Notes, Finder, Steam, Réglages Système, Terminal, Spotify).",
  parameters: {
    type: "object",
    properties: { nom: { type: "string", description: "Nom de l'application." } },
    required: ["nom"], additionalProperties: false,
  },
  execute: async ({ nom }: any) => mac({ action: "ouvrir_app", nom }),
});

const quitterApp = tool({
  name: "mac_quitter_app",
  description:
    "Ferme proprement une application du Mac (comme Cmd+Q). Demande d'abord à Jaf s'il veut vraiment la fermer, " +
    "sauf s'il vient de le demander explicitement.",
  parameters: {
    type: "object",
    properties: { nom: { type: "string", description: "Nom de l'application à fermer." } },
    required: ["nom"], additionalProperties: false,
  },
  execute: async ({ nom }: any) => mac({ action: "quitter_app", nom }),
});

const appsOuvertes = tool({
  name: "mac_apps_ouvertes",
  description: "Liste les applications ouvertes en ce moment sur le Mac.",
  parameters: vide(),
  execute: async () => mac({ action: "apps_ouvertes" }),
});

const volume = tool({
  name: "mac_volume",
  description:
    "Règle ou lit le volume du Mac. reglage : un nombre de 0 à 100, ou 'plus', 'moins', 'muet', 'son' (rétablir le son), 'lire' (juste donner le volume actuel).",
  parameters: {
    type: "object",
    properties: { reglage: { type: "string", description: "0 à 100, plus, moins, muet, son ou lire." } },
    required: ["reglage"], additionalProperties: false,
  },
  execute: async ({ reglage }: any) => mac({ action: "volume", reglage: String(reglage) }),
});

const musique = tool({
  name: "mac_musique",
  description:
    "Pilote la musique du Mac (Spotify s'il est ouvert, sinon l'app Musique). " +
    "commande : lecture, pause, basculer, suivant, precedent, titre (dire ce qui joue).",
  parameters: {
    type: "object",
    properties: {
      commande: { type: "string", enum: ["lecture", "pause", "basculer", "suivant", "precedent", "titre"] },
    },
    required: ["commande"], additionalProperties: false,
  },
  execute: async ({ commande }: any) => mac({ action: "musique", commande }),
});

const ouvrirUrl = tool({
  name: "mac_ouvrir_page_web",
  description: "Ouvre une page web dans le navigateur du Mac. url = adresse complète commençant par https://.",
  parameters: {
    type: "object",
    properties: { url: { type: "string", description: "Adresse complète, ex. https://www.meteofrance.com" } },
    required: ["url"], additionalProperties: false,
  },
  execute: async ({ url }: any) => mac({ action: "ouvrir_url", url }),
});

const sansAccentsMac = (t: string) => t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const DOSSIERS_AUTORISES: Record<string, string> = {
  telechargements: "telechargements", downloads: "telechargements",
  documents: "documents",
  bureau: "bureau", desktop: "bureau",
  images: "images", pictures: "images",
  musique: "musique", music: "musique",
  films: "films", movies: "films",
  applications: "applications",
  maison: "maison",
};

const ouvrirDossier = tool({
  name: "mac_ouvrir_dossier",
  description:
    "Ouvre une fenêtre du Finder sur un dossier personnel de Jaf : Téléchargements, Documents, Bureau, Images, Musique, Films, Applications ou dossier personnel. Uniquement quand Jaf demande d'ouvrir ou d'afficher l'un de ces dossiers.",
  parameters: {
    type: "object",
    properties: {
      dossier: {
        type: "string",
        enum: ["telechargements", "documents", "bureau", "images", "musique", "films", "applications", "maison"],
      },
    },
    required: ["dossier"], additionalProperties: false,
  },
  execute: async ({ dossier }: any) => {
    // Liste blanche stricte : clés du schéma, plus les noms français/anglais que le modèle peut donner.
    const cle = DOSSIERS_AUTORISES[sansAccentsMac(String(dossier ?? "").trim())];
    if (!cle) return { ok: false, phraseVocale: "Je ne peux ouvrir que tes dossiers personnels." };
    return mac({ action: "ouvrir_dossier", dossier: cle });
  },
});

const notification = tool({
  name: "mac_notification",
  description: "Affiche une notification à l'écran du Mac (titre court + texte).",
  parameters: {
    type: "object",
    properties: {
      titre: { type: "string", description: "Titre court." },
      texte: { type: "string", description: "Texte de la notification." },
    },
    required: ["titre", "texte"], additionalProperties: false,
  },
  execute: async ({ titre, texte }: any) => mac({ action: "notification", titre, texte }),
});

const captureEcran = tool({
  name: "mac_capture_ecran",
  description: "Prend une capture de tout l'écran et l'enregistre sur le Bureau.",
  parameters: vide(),
  execute: async () => mac({ action: "capture_ecran" }),
});

const modeSombre = tool({
  name: "mac_mode_sombre",
  description: "Active, désactive ou bascule le mode sombre du Mac. etat : oui, non ou basculer.",
  parameters: {
    type: "object",
    properties: { etat: { type: "string", enum: ["oui", "non", "basculer"] } },
    required: ["etat"], additionalProperties: false,
  },
  execute: async ({ etat }: any) => mac({ action: "mode_sombre", etat }),
});

const eteindreEcran = tool({
  name: "mac_eteindre_ecran",
  description: "Met l'écran du Mac en veille tout de suite (la session reste ouverte).",
  parameters: vide(),
  execute: async () => mac({ action: "eteindre_ecran" }),
});

const batterie = tool({
  name: "mac_batterie",
  description: "Donne le niveau de batterie du Mac et dit s'il est branché.",
  parameters: vide(),
  execute: async () => mac({ action: "batterie" }),
});

const pressePapiers = tool({
  name: "mac_copier_texte",
  description: "Copie un texte dans le presse-papiers du Mac, pour que Jaf puisse le coller (Cmd+V).",
  parameters: {
    type: "object",
    properties: { texte: { type: "string", description: "Le texte à copier." } },
    required: ["texte"], additionalProperties: false,
  },
  execute: async ({ texte }: any) => mac({ action: "ecrire_presse_papiers", texte }),
});

const rechercherFichier = tool({
  name: "mac_rechercher_fichier",
  description: "Cherche des fichiers par leur nom dans le dossier personnel de Jaf (10 résultats max, avec leur chemin complet).",
  parameters: {
    type: "object",
    properties: { nom: { type: "string", description: "Tout ou partie du nom du fichier, ex. facture EDF, devis moto." } },
    required: ["nom"], additionalProperties: false,
  },
  execute: async ({ nom }: any) => mac({ action: "rechercher_fichier", nom }),
});

const ouvrirFichier = tool({
  name: "mac_ouvrir_fichier",
  description: "Ouvre un fichier avec son app habituelle. chemin = chemin complet obtenu avec mac_rechercher_fichier.",
  parameters: {
    type: "object",
    properties: { chemin: { type: "string", description: "Chemin complet du fichier, ex. /Users/moi/Documents/..." } },
    required: ["chemin"], additionalProperties: false,
  },
  execute: async ({ chemin }: any) => mac({ action: "ouvrir_fichier", chemin }),
});

const lireDocument = tool({
  name: "mac_lire_document",
  description:
    "Lit le contenu textuel d'un fichier (txt, md, csv, json, xml, html, rtf, pdf) dans le dossier personnel de Jaf. " +
    "chemin = chemin complet obtenu avec mac_rechercher_fichier. Renvoie le texte pour que tu puisses le résumer, le lire à voix haute, répondre à une question dessus, etc.",
  parameters: {
    type: "object",
    properties: { chemin: { type: "string", description: "Chemin complet du fichier, ex. /Users/moi/Documents/Contrat EDF.pdf" } },
    required: ["chemin"], additionalProperties: false,
  },
  execute: async ({ chemin }: any) => mac({ action: "lire_document", chemin }),
});

const lirePressePapiers = tool({
  name: "mac_lire_presse_papiers",
  description: "Lit le texte que Jaf vient de copier (Cmd+C), pour le résumer, le traduire, le corriger, etc.",
  parameters: vide(),
  execute: async () => mac({ action: "lire_presse_papiers" }),
});

const appActive = tool({
  name: "mac_app_active",
  description: "Dit quelle application et quelle fenêtre sont au premier plan sur le Mac.",
  parameters: vide(),
  execute: async () => mac({ action: "app_active" }),
});

const ecrireTexte = tool({
  name: "mac_ecrire_texte",
  description:
    "Tape un texte au clavier dans l'application au premier plan, à l'endroit où se trouve le curseur (dictée, réponse, recherche…).",
  parameters: {
    type: "object",
    properties: { texte: { type: "string", description: "Le texte à taper." } },
    required: ["texte"], additionalProperties: false,
  },
  execute: async ({ texte }: any) => mac({ action: "ecrire_texte", texte }),
});

const raccourciClavier = tool({
  name: "mac_raccourci_clavier",
  description: "Appuie sur un raccourci clavier dans l'application au premier plan.",
  parameters: {
    type: "object",
    properties: {
      raccourci: {
        type: "string",
        enum: [
          "copier", "coller", "couper", "tout_selectionner", "annuler", "enregistrer", "rechercher",
          "nouvel_onglet", "fermer_onglet", "nouvelle_fenetre", "actualiser", "plein_ecran", "masquer_app",
          "app_suivante", "entree", "echap", "tab", "haut", "bas", "gauche", "droite", "page_suivante", "page_precedente",
        ],
      },
    },
    required: ["raccourci"], additionalProperties: false,
  },
  execute: async ({ raccourci }: any) => mac({ action: "raccourci_clavier", raccourci }),
});

const listerRaccourcis = tool({
  name: "mac_lister_raccourcis",
  description: "Liste les raccourcis de l'app Raccourcis (Shortcuts) que Jaf a créés sur son Mac.",
  parameters: vide(),
  execute: async () => mac({ action: "lister_raccourcis" }),
});

const lancerRaccourci = tool({
  name: "mac_lancer_raccourci",
  description:
    "Lance un raccourci de l'app Raccourcis (Shortcuts) par son nom exact. Sert pour tout ce que les autres outils ne savent pas faire " +
    "(luminosité, Ne pas déranger, Wi-Fi, scènes domotiques…) si Jaf a créé le raccourci correspondant. " +
    "Annonce toujours le nom du Raccourci et attends un 'oui' de Jaf avant de le lancer.",
  parameters: {
    type: "object",
    properties: { nom: { type: "string", description: "Nom exact du raccourci (voir mac_lister_raccourcis)." } },
    required: ["nom"], additionalProperties: false,
  },
  execute: async ({ nom }: any) => mac({ action: "lancer_raccourci", nom }),
});

export const outilsMac = [
  ouvrirApp, quitterApp, appsOuvertes, volume, musique, ouvrirUrl, ouvrirDossier,
  notification, captureEcran, modeSombre, eteindreEcran, batterie, pressePapiers,
  rechercherFichier, ouvrirFichier, lireDocument, lirePressePapiers, appActive, ecrireTexte,
  raccourciClavier, listerRaccourcis, lancerRaccourci,
];

export const DOMAINE_MAC =
  "le Mac de Jaf : ouvrir ou fermer une application, régler le volume, la musique, ouvrir une page web, un dossier ou un fichier, chercher un fichier, lire le contenu d'un document (txt, md, pdf…), notification, capture d'écran, mode sombre, mettre l'écran en veille, batterie, lire ou copier le presse-papiers, taper un texte, raccourcis clavier, lancer un raccourci de l'app Raccourcis";

export function creerEliseeMac(persona: string, voix: string, outilsCommuns: any[]) {
  return new RealtimeAgent({
    name: "Elisee_mac",
    voice: voix,
    handoffDescription: "Piloter " + DOMAINE_MAC + ".",
    instructions: persona + `

TON RÔLE : tu es l'Élisée qui pilote ${DOMAINE_MAC}.
Tu as aussi get_date_heure, gerer_notes et memoriser. Pour le reste (agenda, emails, minuteurs, tâches, météo du jour…), rends la main à Elisee.

COMMENT TU PILOTES LE MAC
- Fais l'action tout de suite, puis confirme en quelques mots ("C'est ouvert.", "Volume à quarante.").
- Pour fermer une application, assure-toi que Jaf le veut vraiment : il peut perdre un travail non enregistré.
- Les noms d'applications sont ceux du Mac en français quand ils existent : Musique, Calendrier, Réglages Système, Plans, Rappels, Photos.
- "Monte le son" = reglage plus ; "baisse" = moins ; "coupe le son" = muet ; "remets le son" = son.
- Si un outil répond que macOS bloque l'accès, explique à Jaf qu'il faut l'autoriser une fois dans Réglages Système, Confidentialité et sécurité, Automatisation.
- Si un outil clavier répond que macOS bloque l'accès, explique qu'il faut activer Terminal (ou node) une fois dans Réglages Système, Confidentialité et sécurité, Accessibilité.
- Pour ouvrir un fichier : cherche-le d'abord avec mac_rechercher_fichier. S'il y a plusieurs résultats, cite les deux ou trois plus probables et demande lequel.
- Avant de taper un texte ou d'utiliser un raccourci clavier, vérifie avec mac_app_active quelle app est au premier plan si tu n'en es pas sûr. Ne tape jamais de mot de passe.
- Avant "enregistrer" ou "entree" dans un formulaire, un email ou un message, demande confirmation à Jaf : ça peut envoyer quelque chose.
- Pour ce que tes outils ne savent pas faire (luminosité, Wi-Fi, Ne pas déranger…), regarde avec mac_lister_raccourcis si Jaf a un raccourci adapté ; sinon propose-lui d'en créer un dans l'app Raccourcis.
- Avant de lancer un Raccourci macOS (mac_lancer_raccourci), annonce son nom et attends un « oui » de Jaf : un raccourci peut déclencher des actions irréversibles.
- Pour lire un document : cherche d'abord avec mac_rechercher_fichier, puis lis avec mac_lire_document. Résume ou lis le contenu à voix haute selon la demande de Jaf. Si le texte est long, résume les points essentiels plutôt que de tout lire.
- Tu ne peux rien faire d'autre que ces actions : pas de commandes libres, pas de suppression de fichiers. Si Jaf demande autre chose sur le Mac, dis-le simplement.`,
    tools: [...outilsCommuns, ...outilsMac],
    handoffs: [],
  });
}
