/**
 * Table des camarades — discussions et sous-fils. Module pur (aucune dépendance), partagé par le serveur et la fenêtre.
 *
 * - Une discussion est un avis qui ne répond à rien (ex. « La longue-vue d'Élisée »).
 * - Un sous-fil est une réponse directe à une discussion qui ouvre un sujet : un titre explicite, un premier vers
 *   « Tour de table · … » (l'usage de Relais), ou déjà au moins une réponse (ex. « Robustesse de la longue-vue »).
 * - Tout autre avis appartient au sous-fil de son ancêtre direct de la discussion, ou à la discussion elle-même.
 * Rien n'est réécrit dans les avis : le découpage se recalcule à chaque lecture.
 */

export interface AvisFil {
  id: string;
  auteur: string;
  texte: string;
  date: string;
  repondA?: string;
  titre?: string;
}

export interface SousFil {
  id: string;
  titre: string;
  discussion: string;
  nb: number;
  dernier: string;
}

export interface Fil {
  /** Avis de tête : la discussion elle-même, ou la tête du sous-fil. */
  id: string;
  titre: string;
  sousFil: boolean;
  discussion: string;
}

const RE_TOUR = /^\s*tour de table\s*[·:—-]\s*/i;
export const MAX_TITRE = 80;

/** Titre lisible d'un avis de tête : son titre explicite, sinon le début de son premier vers. */
export function titreDe(a: AvisFil): string {
  if (a.titre && a.titre.trim()) return a.titre.trim().slice(0, MAX_TITRE);
  let l = (a.texte.split("\n")[0] ?? "").trim().replace(RE_TOUR, "");
  l = l.split(/\s+—\s+|\s+\(|\.\s|\s:\s/)[0] ?? l;
  l = l.replace(/,\s*à la demande de [^,.;]+$/i, "").replace(/[\s.;,·—-]+$/, "").trim();
  if (!l) return a.id.slice(0, 8);
  return l.length > 60 ? l.slice(0, 59).trimEnd() + "…" : l;
}

/** Index des avis, de leurs réponses directes et des avis de tête. */
export function indexer<T extends AvisFil>(avis: T[]) {
  const parId = new Map(avis.map((a) => [a.id, a]));
  const enfants = new Map<string | undefined, T[]>();
  for (const a of avis) {
    const parent = a.repondA && parId.has(a.repondA) ? a.repondA : undefined;
    if (!enfants.has(parent)) enfants.set(parent, []);
    enfants.get(parent)!.push(a);
  }
  const estRacine = (a: T) => !a.repondA || !parId.has(a.repondA);
  const estSousFil = (a: T) => {
    if (estRacine(a)) return false;
    const parent = parId.get(a.repondA!)!;
    if (!estRacine(parent)) return false;
    return !!(a.titre && a.titre.trim()) || RE_TOUR.test(a.texte) || (enfants.get(a.id)?.length ?? 0) > 0;
  };
  /** Fil d'un avis : le sous-fil qui le contient, sinon sa discussion. */
  const filDe = (id: string): Fil | null => {
    let a = parId.get(id);
    if (!a) return null;
    for (let garde = 0; garde < 1000 && !estRacine(a); garde++) {
      const parent: T = parId.get(a.repondA!)!;
      if (estRacine(parent)) {
        return estSousFil(a)
          ? { id: a.id, titre: titreDe(a), sousFil: true, discussion: parent.id }
          : { id: parent.id, titre: titreDe(parent), sousFil: false, discussion: parent.id };
      }
      a = parent;
    }
    return { id: a.id, titre: titreDe(a), sousFil: false, discussion: a.id };
  };
  /** Avis d'un sous-fil : sa tête et toutes les réponses en dessous (ordre de la table). */
  const membres = (teteId: string): T[] => {
    const vus = new Set<string>([teteId]);
    for (const a of avis) if (a.repondA && vus.has(a.repondA)) vus.add(a.id);
    return avis.filter((a) => vus.has(a.id));
  };
  /** Sommaire d'une discussion : ses sous-fils, dans l'ordre où ils ont été ouverts. */
  const sommaire = (discussionId: string): SousFil[] =>
    (enfants.get(discussionId) ?? []).filter(estSousFil).map((t) => {
      const m = membres(t.id);
      return { id: t.id, titre: titreDe(t), discussion: discussionId, nb: m.length, dernier: m.reduce((d, x) => (x.date > d ? x.date : d), t.date) };
    });
  /** Dernière activité d'une discussion : la date la plus récente parmi elle et toutes ses réponses. */
  const derniereActivite = (discussionId: string): string =>
    membres(discussionId).reduce((d, x) => (x.date > d ? x.date : d), parId.get(discussionId)?.date ?? "");
  /**
   * Discussions par dernière activité, la plus récente d'abord : une réponse récente fait remonter son fil.
   * À égalité, la discussion ouverte le plus tard passe devant. Rien n'est réécrit : l'ordre du registre reste intact.
   */
  const parActivite = (): { racine: T; derniere: string }[] =>
    avis
      .map((a, rang) => ({ a, rang }))
      .filter(({ a }) => estRacine(a))
      .map(({ a, rang }) => ({ racine: a, derniere: derniereActivite(a.id), rang }))
      .sort((x, y) => (x.derniere === y.derniere ? y.rang - x.rang : x.derniere < y.derniere ? 1 : -1))
      .map(({ racine, derniere }) => ({ racine, derniere }));
  return { parId, enfants, estRacine, estSousFil, filDe, membres, sommaire, derniereActivite, parActivite };
}

/**
 * Texte comparé pour reconnaître un même relais : apostrophes et guillemets courbes, espaces de la typographie
 * française (« … », avant ? ! : ;) et blancs multiples ramenés à une forme unique.
 */
export function texteCompare(t: string): string {
  return t
    .normalize("NFC")
    .replace(/[’‘]/g, "'")
    .replace(/«\s*/g, '"')
    .replace(/\s*»/g, '"')
    .replace(/[“”]/g, '"')
    .replace(/\s+([?!:;])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}
