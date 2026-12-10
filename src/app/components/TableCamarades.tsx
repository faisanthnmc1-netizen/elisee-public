"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { indexer, titreDe, type SousFil } from "@/app/lib/tableFils";
import { lireBrouillon, ecrireBrouillon, effacerBrouillon, memeContenu, cleReutilisable, type Contenu, type Envoi } from "@/app/lib/brouillonTable";

interface Avis {
  id: string; auteur: string; texte: string; date: string;
  voie: "fenetre" | "outil-local" | "modele-local" | "relais";
  repondA?: string; relaisPar?: string; modele?: string; titre?: string;
}
interface Sortie { id: string; avisId: string; vers: string; par: string; date: string; retour: string | null }
interface Etat {
  places: string[];
  sujet: { chantier: string; dernierFait: string; question: string; majLe: string };
  avis: Avis[];
  presences: Record<string, string | null>;
  sorties?: Sortie[];
  liaisons?: Record<string, string>;
}
interface SortiePreparee { avisId: string; vers: string; par: string; texte: string; id: string }

const VOIES_DIRECTES: Record<string, string> = {
  Jaf: "fenêtre",
  Élisée: "modèle local, sur demande",
  Claude: "outil local",
};
const SANS_VOIE = ["Gemini", "DeepSeek"];
/** Noms d'usage à la table : « Gemini (James) », « DeepSeek (Deep) ». */
const SURNOMS: Record<string, string> = { Gemini: "James", DeepSeek: "Deep" };
const nom = (p: string) => (SURNOMS[p] ? `${p} (${SURNOMS[p]})` : p);
/** Dans une discussion qui a des sous-fils, ses autres messages directs les plus anciens sont repliés. */
const RECENTS = 3;
/** Discussions montrées d'emblée, les plus récemment actives ; les autres attendent « Voir les anciennes discussions ». */
const DISCUSSIONS_VISIBLES = 3;
/** Rangée de boutons qui passe à la ligne en fenêtre étroite. */
const RANGEE: React.CSSProperties = { display: "flex", flexWrap: "wrap", gap: "0.35rem", alignItems: "center", margin: "0.25rem 0" };

const date = (d: string) =>
  d.length <= 10 ? d : new Date(d).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });

function origine(a: Avis) {
  if (a.voie === "relais") return `relayé par ${a.relaisPar}`;
  if (a.voie === "modele-local") return `direct · ${a.modele ?? "modèle local"}`;
  if (a.voie === "outil-local") return "direct · outil local";
  return "direct · fenêtre";
}

/**
 * Fait défiler le seul cadre de la table, jamais la page entière : en fenêtre étroite, un scrollIntoView
 * déplaçait toute la page (en-tête parti, vide noir en bas). enHaut : titre du sous-fil en haut du cadre ;
 * sinon, au plus près (le champ d'envoi, collé en bas, est déjà visible).
 */
function montrerDansLeCadre(el: HTMLElement, enHaut: boolean) {
  let cadre: HTMLElement | null = el.parentElement;
  while (cadre && !(/(auto|scroll)/.test(getComputedStyle(cadre).overflowY) && cadre.scrollHeight > cadre.clientHeight))
    cadre = cadre.parentElement;
  if (!cadre) { el.scrollIntoView({ block: "nearest" }); return; }
  const rc = cadre.getBoundingClientRect();
  const re = el.getBoundingClientRect();
  const marge = 8;
  if (enHaut) cadre.scrollTop += re.top - rc.top - marge;
  else if (re.top < rc.top) cadre.scrollTop += re.top - rc.top - marge;
  else if (re.bottom > rc.bottom) cadre.scrollTop += re.bottom - rc.bottom + marge;
}

/** Clé d'envoi : gardée jusqu'au succès, pour qu'un nouvel essai après une coupure ne double pas l'avis. */
const nouvelleCle = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;

async function poster(corps: unknown) {
  const r = await fetch("/api/local/table", {
    method: "POST", cache: "no-store", redirect: "error",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(corps),
  });
  const j = await r.json().catch(() => null);
  if (!r.ok || !j?.ok) throw new Error(j?.code ?? `refus ${r.status}`);
  return j;
}

export default function TableCamarades({ modeLocal, onOuvert }: { modeLocal: boolean; onOuvert?: (ouvert: boolean) => void }) {
  const [ouvert, setOuvert] = useState(false);
  const [voirAnciennes, setVoirAnciennes] = useState(false);
  const [etat, setEtat] = useState<Etat | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [occupe, setOccupe] = useState<string | null>(null);
  const [texte, setTexte] = useState("");
  const [repondA, setRepondA] = useState<string | null>(null);
  const [relaisAuteur, setRelaisAuteur] = useState("");
  const [sortie, setSortie] = useState<SortiePreparee | null>(null);
  const [retour, setRetour] = useState("");
  const [ouverts, setOuverts] = useState<Record<string, boolean>>({});
  const [anciens, setAnciens] = useState<Record<string, boolean>>({});
  const [dernierEnvoi, setDernierEnvoi] = useState<string | null>(null);
  const [sortieRepliee, setSortieRepliee] = useState(false);
  const verrou = useRef(false);
  /** Envoi parti sans reçu (contenu exact + clé) : sa clé ne resservira qu'à ce même contenu. */
  const envoiEnSuspens = useRef<Envoi | null>(null);
  /** Contenu actuel du champ, lu au moment du reçu (la fermeture de l'envoi garde l'ancien). */
  const contenuActuel = useRef<Contenu>({ texte: "", repondA: null, relaisAuteur: "" });
  const cleRetour = useRef<string | null>(null);
  /** Élément à focaliser après le prochain rendu (titre d'un sous-fil ouvert, ou champ d'envoi). */
  const aFocaliser = useRef<string | null>(null);
  /** Vrai une fois le brouillon gardé relu : avant, on n'écrase pas ce qui est stocké. */
  const [brouillonLu, setBrouillonLu] = useState(false);

  const charger = useCallback(async () => {
    try {
      const r = await fetch("/api/local/table", { cache: "no-store", redirect: "error" });
      const j = await r.json();
      if (!r.ok || !j?.ok) throw new Error(j?.code ?? `refus ${r.status}`);
      setEtat(j);
    } catch (e: any) { setMessage(`Table illisible : ${e.message}`); }
  }, []);

  // Brouillon gardé : relu une fois à l'ouverture de la page, jamais envoyé tout seul.
  // Un brouillon jamais tenté et un envoi non confirmé ne disent pas la même chose : pour le second,
  // on lit la table (sans rien poster) pour savoir si le serveur l'a enregistré.
  useEffect(() => {
    let fini = false;
    const b = lireBrouillon();
    if (b) {
      setTexte(b.texte); setRepondA(b.repondA); setRelaisAuteur(b.relaisAuteur);
      contenuActuel.current = { texte: b.texte, repondA: b.repondA, relaisAuteur: b.relaisAuteur };
      envoiEnSuspens.current = b.envoi;
      const cible = b.repondA ? ` (cible ${b.repondA.slice(0, 8)})` : "";
      if (!b.envoi) setMessage(`Brouillon jamais envoyé retrouvé${cible} : il attend ton envoi.`);
      else {
        const envoi = b.envoi;
        setMessage("Envoi précédent non confirmé : vérification à la table…");
        fetch("/api/local/table", { cache: "no-store", redirect: "error" })
          .then((r) => r.json())
          .then((j) => {
            if (fini || !j?.ok) throw new Error(j?.code ?? "illisible");
            const trouve = (j.avis as Avis[]).find((a: any) => a.cle === envoi.cle);
            if (envoiEnSuspens.current?.cle !== envoi.cle) return;
            if (!trouve) {
              setMessage(`Envoi précédent non confirmé et absent de la table${cible} : ton texte attend ; renvoyer ne le doublera pas.`);
              return;
            }
            envoiEnSuspens.current = null;
            setDernierEnvoi(trouve.id);
            if (memeContenu(contenuActuel.current, envoi)) {
              setTexte(""); setRepondA(null); setRelaisAuteur("");
              contenuActuel.current = { texte: "", repondA: null, relaisAuteur: "" };
              effacerBrouillon();
              setMessage(`Ton envoi précédent est bien arrivé à la table (${trouve.id.slice(0, 8)}) : rien à renvoyer.`);
            } else {
              ecrireBrouillon({ ...contenuActuel.current, envoi: null });
              setMessage(`Ton envoi précédent est bien arrivé à la table (${trouve.id.slice(0, 8)}). Ta version modifiée reste en brouillon, non envoyée.`);
            }
          })
          .catch(() => { if (!fini) setMessage("Envoi précédent non confirmé, table illisible pour vérifier : ton texte attend ; renvoyer le même texte ne le doublera pas."); });
      }
    }
    setBrouillonLu(true);
    return () => { fini = true; };
  }, []);

  useEffect(() => {
    contenuActuel.current = { texte, repondA, relaisAuteur };
    if (brouillonLu) ecrireBrouillon({ texte, repondA, relaisAuteur, envoi: envoiEnSuspens.current });
  }, [brouillonLu, texte, repondA, relaisAuteur]);

  useEffect(() => {
    if (!ouvert) return;
    charger();
    const t = setInterval(charger, 15000);
    return () => clearInterval(t);
  }, [ouvert, charger]);

  useEffect(() => {
    const id = aFocaliser.current;
    if (!id) return;
    const el = document.getElementById(id);
    if (!el) return;
    aFocaliser.current = null;
    el.focus({ preventScroll: true });
    montrerDansLeCadre(el, id !== "champ-avis");
  });

  const idx = useMemo(() => indexer(etat?.avis ?? []), [etat]);

  async function agir(nomAction: string, corps: unknown, apres?: (j: any) => void) {
    if (verrou.current) return;
    verrou.current = true;
    setOccupe(nomAction);
    setMessage(null);
    try {
      const j = await poster(corps);
      apres?.(j);
      await charger();
    } catch (e: any) {
      // Pour un envoi, la réponse a pu se perdre après l'enregistrement : on ne promet pas « rien n'a été ajouté ».
      setMessage(nomAction === "envoi"
        ? `Envoi non confirmé : ${e.message}. Ton texte et sa cible restent gardés ; renvoyer ne doublera pas l'avis.`
        : `Non fait : ${e.message}. Rien n'a été ajouté.`);
    }
    finally { verrou.current = false; setOccupe(null); }
  }

  /** Reçu affiché après un envoi : le fil où l'avis est arrivé, d'après Durruti. */
  function recu(j: any) {
    const ou = j.fil ? `« ${j.fil.titre} »` : "la table";
    if (j.fil?.sousFil) setOuverts((o) => ({ ...o, [j.fil.id]: true }));
    setDernierEnvoi(j.avis.id);
    const parentInfo = j.avis.repondA ? ` → répond à ${j.avis.repondA.slice(0, 8)}` : "";
    setMessage(j.deja
      ? `Déjà à la table dans ${ou} (${j.avis.id.slice(0, 8)}${j.avis.voie === "relais" ? `, relayé par ${j.avis.relaisPar}` : ""}) : rien n'a été ajouté une seconde fois.`
      : `Envoyé dans ${ou} · reçu Durruti (${j.avis.id.slice(0, 8)})${parentInfo}${j.avis.voie === "relais" ? ` · ${nom(j.avis.auteur)}, relayé par ${j.avis.relaisPar}` : ""}`);
  }

  function envoyer() {
    if (!texte.trim() || verrou.current) return;
    const [auteur, par] = relaisAuteur ? relaisAuteur.split("|") : ["", ""];
    if (auteur && !repondA) {
      setMessage("Pour relayer, sélectionner d\'abord un avis cible (bouton « Répondre »).");
      return;
    }
    if (repondA && !idx.parId.has(repondA)) {
      setMessage(`Cible ${repondA.slice(0, 8)} introuvable dans la vue — actualiser avant d\'envoyer.`);
      return;
    }
    // Même contenu qu'un envoi non confirmé : même clé, donc pas de doublon. Contenu changé : clé neuve,
    // sinon le serveur rendrait le reçu de l'ancienne version.
    const contenu: Contenu = { texte, repondA, relaisAuteur };
    const envoi: Envoi = { ...contenu, cle: cleReutilisable(envoiEnSuspens.current, contenu) ?? nouvelleCle() };
    envoiEnSuspens.current = envoi;
    ecrireBrouillon({ ...contenu, envoi });
    const corps = auteur
      ? { action: "relais", auteur, relaisPar: par, texte, repondA, cle: envoi.cle }
      : { action: "avis", auteur: "Jaf", texte, repondA, cle: envoi.cle };
    agir("envoi", corps, (j) => {
      if (envoiEnSuspens.current?.cle === envoi.cle) envoiEnSuspens.current = null;
      recu(j);
      // Le reçu n'efface que la version confirmée : une cible changée pendant l'envoi reste en brouillon.
      if (memeContenu(contenuActuel.current, envoi)) {
        effacerBrouillon();
        setTexte(""); setRepondA(null); setRelaisAuteur("");
      } else {
        ecrireBrouillon({ ...contenuActuel.current, envoi: envoiEnSuspens.current });
        setMessage((m) => `${m ?? ""} · Ta version modifiée reste en brouillon, non envoyée.`);
      }
    });
  }

  function surTouche(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Escape" && repondA) { e.preventDefault(); setRepondA(null); return; }
    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing || e.repeat) return;
    e.preventDefault();
    envoyer();
  }

  /** Geste 1 : depuis le sommaire, ouvrir le bon bloc et y amener le regard (et le clavier). */
  function ouvrir(sf: SousFil) {
    setOuverts((o) => ({ ...o, [sf.id]: true }));
    aFocaliser.current = `titre-${sf.id}`;
  }

  /** Geste 2 : « Répondre ici » ouvre le champ, la cible écrite en clair. */
  function viser(id: string) {
    setRepondA(id);
    setMessage(null);
    aFocaliser.current = "champ-avis";
    // Même cible déjà choisie : React ne refait pas de rendu, donc le champ est amené tout de suite.
    const champ = id === repondA ? document.getElementById("champ-avis") : null;
    if (champ) {
      aFocaliser.current = null;
      champ.focus({ preventScroll: true });
      montrerDansLeCadre(champ, false);
    }
  }

  function montrerAvis(a: Avis) {
    const fil = idx.filDe(a.id);
    if (!fil) return;
    const id = `avis-${a.id}`;
    const carte = document.getElementById(id);
    if (carte) {
      carte.focus({ preventScroll: true });
      montrerDansLeCadre(carte, true);
      return;
    }
    aFocaliser.current = id;
    setVoirAnciennes(true);
    setAnciens((x) => ({ ...x, [fil.discussion]: true }));
    if (fil.sousFil) setOuverts((x) => ({ ...x, [fil.id]: true }));
  }

  function preparerSortie(a: Avis, vers: string, par = "Relais") {
    agir(`sortie-${a.id}-${vers}`, { action: "sortie", avisId: a.id, vers, par }, (j) => {
      setSortie({ avisId: a.id, vers, par, texte: j.texte, id: j.sortie.id });
      setSortieRepliee(false);
      setRetour("");
      cleRetour.current = null;
    });
  }

  function rapporterRetour() {
    if (!sortie || !retour.trim() || verrou.current) return;
    cleRetour.current ??= nouvelleCle();
    agir("retour", { action: "relais", auteur: sortie.vers, relaisPar: sortie.par, texte: retour, repondA: sortie.avisId, cle: cleRetour.current }, (j) => {
      cleRetour.current = null;
      setRetour("");
      setSortie(null);
      setSortieRepliee(false);
      recu(j);
    });
  }

  if (!modeLocal) return null;

  const sortiesDe = (id: string) => (etat?.sorties ?? []).filter((s) => s.avisId === id);
  const enfants = (id: string) => idx.enfants.get(id) ?? [];

  function carte(a: Avis) {
    const parent = a.repondA ? idx.parId.get(a.repondA) : undefined;
    return (
      /* scrollMarginBottom : un avis amené à l'écran (clavier, lien) ne passe pas sous la zone d'envoi collée. */
      <article
        id={`avis-${a.id}`}
        tabIndex={-1}
        aria-label={`Avis de ${nom(a.auteur)}`}
        style={{ borderLeft: `3px solid ${a.id === dernierEnvoi ? "#2a7" : "#999"}`, paddingLeft: "0.5rem", scrollMarginBottom: "9rem", overflowWrap: "anywhere" }}
      >
        <div>
          <strong>{nom(a.auteur)}</strong> · <time dateTime={a.date}>{date(a.date)}</time> · <em>{origine(a)}</em>
          {" · "}<code>{a.id.slice(0, 8)}</code>
          {parent && <> · répond à {nom(parent.auteur)} ({parent.id.slice(0, 8)})</>}
        </div>
        <p style={{ whiteSpace: "pre-wrap", margin: "0.25rem 0" }}>{a.texte}</p>
        {sortiesDe(a.id).map((s) => (
          <p key={s.id} role="status" style={{ margin: "0.15rem 0", fontSize: "0.9em" }}>
            Porté à {nom(s.vers)} par {s.par} le {date(s.date)} :{" "}
            {s.retour ? <>retour reçu ({s.retour.slice(0, 8)})</> : <strong>en attente de retour</strong>}
          </p>
        ))}
        <div style={RANGEE}>
          <button type="button" onClick={() => viser(a.id)} disabled={!!occupe}>Répondre</button>
          <button
            type="button"
            disabled={!!occupe}
            onClick={() => agir(`elisee-${a.id}`, { action: "elisee_repond", avisId: a.id }, recu)}
          >
            {occupe === `elisee-${a.id}` ? "Élisée réfléchit…" : "Demander à Élisée de répondre"}
          </button>
          {SANS_VOIE.filter((v) => v !== a.auteur).map((v) => (
            <button key={v} type="button" disabled={!!occupe} onClick={() => preparerSortie(a, v)}>
              Porter à {nom(v)}
            </button>
          ))}
        </div>
      </article>
    );
  }

  function fil(a: Avis, profondeur: number): React.ReactNode {
    return (
      <li key={a.id} style={{ marginLeft: profondeur ? "1rem" : 0, listStyle: "none", marginTop: "0.5rem" }}>
        {carte(a)}
        <ul style={{ padding: 0 }}>{enfants(a.id).map((e) => fil(e, profondeur + 1))}</ul>
      </li>
    );
  }

  function discussion(r: Avis, derniere: string): React.ReactNode {
    const sousFils = idx.sommaire(r.id);
    const autres = enfants(r.id).filter((a) => !idx.estSousFil(a));
    const plie = sousFils.length > 0 && autres.length > RECENTS && !anciens[r.id];
    const visibles = plie ? autres.slice(-RECENTS) : autres;
    return (
      <li key={r.id} style={{ listStyle: "none", marginTop: "0.75rem" }}>
        <p style={{ margin: "0 0 0.15rem", fontSize: "0.85em" }}>
          <strong>« {titreDe(r)} »</strong> · dernière activité : <time dateTime={derniere}>{date(derniere)}</time>
        </p>
        {carte(r)}
        {sousFils.length > 0 && (
          <nav aria-label={`Sommaire de « ${titreDe(r)} »`} style={{ margin: "0.35rem 0 0.35rem 1rem", padding: "0.25rem 0.5rem", background: "rgba(0,0,0,0.04)", borderRadius: 4 }}>
            <strong>Sommaire de « {titreDe(r)} »</strong> · {sousFils.length} sous-fil{sousFils.length > 1 ? "s" : ""}
            <ul style={{ margin: "0.2rem 0 0", paddingLeft: "1.1rem" }}>
              {sousFils.map((sf) => (
                <li key={sf.id}>
                  <button
                    type="button"
                    aria-controls={`fil-${sf.id}`}
                    aria-expanded={!!ouverts[sf.id]}
                    onClick={() => ouvrir(sf)}
                    style={{ textDecoration: "underline", background: "none", border: "none", padding: 0, cursor: "pointer", textAlign: "left", color: "inherit" }}
                  >
                    {sf.titre}
                  </button>
                  <span style={{ fontSize: "0.85em" }}> · {sf.nb} message{sf.nb > 1 ? "s" : ""} · {date(sf.dernier)}</span>
                </li>
              ))}
            </ul>
          </nav>
        )}
        {plie && (
          <div style={{ ...RANGEE, marginLeft: "1rem" }}>
            <button type="button" onClick={() => setAnciens((x) => ({ ...x, [r.id]: true }))}>
              Afficher les {autres.length - RECENTS} messages plus anciens de cette discussion
            </button>
          </div>
        )}
        {visibles.length > 0 && <ul style={{ padding: 0 }}>{visibles.map((a) => fil(a, 1))}</ul>}
        {sousFils.map((sf) => {
          const deplie = !!ouverts[sf.id];
          const tete = idx.parId.get(sf.id)!;
          return (
            <section
              key={sf.id}
              id={`fil-${sf.id}`}
              aria-labelledby={`titre-${sf.id}`}
              style={{ margin: "0.5rem 0 0 1rem", border: "1px solid #bbb", borderRadius: 4, padding: "0.25rem 0.5rem", scrollMarginTop: "0.5rem" }}
            >
              <h4 id={`titre-${sf.id}`} tabIndex={-1} style={{ margin: "0.2rem 0", fontWeight: 600 }}>
                Sous-fil : {sf.titre} <small style={{ fontWeight: 400 }}>({sf.nb} message{sf.nb > 1 ? "s" : ""})</small>
              </h4>
              <div style={RANGEE}>
                <button type="button" onClick={() => viser(sf.id)} disabled={!!occupe}>Répondre ici</button>
                <button
                  type="button"
                  aria-expanded={deplie}
                  aria-controls={`contenu-${sf.id}`}
                  onClick={() => setOuverts((o) => ({ ...o, [sf.id]: !deplie }))}
                >
                  {deplie ? "Replier" : `Déplier (${sf.nb})`}
                </button>
              </div>
              {deplie && <ul id={`contenu-${sf.id}`} style={{ padding: 0 }}>{fil(tete, 0)}</ul>}
            </section>
          );
        })}
      </li>
    );
  }

  const classees = idx.parActivite();
  const montrees = voirAnciennes ? classees : classees.slice(0, DISCUSSIONS_VISIBLES);
  const nbAnciennes = classees.length - DISCUSSIONS_VISIBLES;
  const cible = repondA ? idx.filDe(repondA) : null;
  const avisCible = repondA ? idx.parId.get(repondA) : undefined;

  return (
    <details className="mx-2 px-3 py-1" onToggle={(e) => {
      if (e.target !== e.currentTarget) return;
      const o = (e.target as HTMLDetailsElement).open;
      setOuvert(o);
      onOuvert?.(o);
    }}>
      <summary className="cursor-pointer">Table des camarades</summary>
      {/* Un seul défilement : celui du cadre de la table dans la page. La zone d'envoi y reste collée en bas, visible. */}
      <section aria-label="Table des camarades" style={{ position: "relative", zIndex: 1, overflowWrap: "anywhere" }}>
        {!etat && <p role="status">{message ?? "Lecture de la table…"}</p>}
        {etat && (
          <>
            <section aria-label="Places à la table" style={{ margin: "0.25rem 0 0.5rem" }}>
              <h3 style={{ margin: "0.15rem 0" }}>{etat.places.length} places à la table</h3>
              <ul style={{ ...RANGEE, listStyle: "none", padding: 0, margin: 0 }}>
                {etat.places.map((p) => {
                  const direct = Boolean(VOIES_DIRECTES[p]);
                  const avis = etat.avis.filter((a) => a.auteur === p).reduce<Avis | undefined>(
                    (dernier, a) => !dernier || a.date >= dernier.date ? a : dernier, undefined);
                  const nomCourt = SURNOMS[p] ?? p;
                  return (
                    <li key={p} style={{ border: "1px solid #999", borderRadius: 4, padding: "0.12rem 0.3rem" }}>
                      <button type="button" disabled={!avis} onClick={() => { if (avis) montrerAvis(avis); }}
                        aria-label={avis ? `Retrouver le dernier avis de ${nomCourt} · ${date(avis.date)}` : `Aucun avis de ${nomCourt}`}
                        title={direct ? `Voie directe : ${VOIES_DIRECTES[p]}` : "Avis réellement reçu puis relayé ; pas de connexion directe"}>
                        <strong>{nomCourt}</strong>
                      </button>
                      <small> · {avis?.relaisPar ? `relais par ${avis.relaisPar}` : direct ? "voie directe" : "relais"}{avis && <> · <time dateTime={avis.date}>{date(avis.date)}</time></>}</small>
                    </li>
                  );
                })}
              </ul>
              <small>« Relais » indique comment l’avis arrive, pas qui est en ligne.</small>
            </section>
            {/* Replié par défaut : la place va à la lecture des discussions. */}
            <details style={{ margin: "0.25rem 0" }}>
              <summary className="cursor-pointer">Sujet et état du chantier</summary>
            <dl>
              <dt><strong>Chantier</strong></dt><dd>{etat.sujet.chantier}</dd>
              <dt><strong>Dernier fait vérifié</strong></dt><dd>{etat.sujet.dernierFait}</dd>
              <dt><strong>Question ouverte</strong></dt><dd>{etat.sujet.question}</dd>
            </dl>
            <p><em>Un avis ne déclenche aucune action et ne donne aucun accès à l'atelier ni aux données privées.</em></p>

            </details>

            <h3 style={{ margin: "0.25rem 0 0" }}>
              Discussions{" "}
              <small style={{ fontWeight: 400 }}>· par dernière activité, la plus récente en haut ; chaque fil reste dans l'ordre chronologique</small>
            </h3>
            <ul style={{ padding: 0 }}>{montrees.map(({ racine, derniere }) => discussion(racine, derniere))}</ul>
            {nbAnciennes > 0 && (
              <div style={RANGEE}>
                <button type="button" aria-expanded={voirAnciennes} onClick={() => setVoirAnciennes((v) => !v)}>
                  {voirAnciennes
                    ? "Masquer les anciennes discussions"
                    : `Voir les anciennes discussions (${nbAnciennes})`}
                </button>
                <span style={{ fontSize: "0.85em" }}>Rien n'est effacé : le registre garde tout.</span>
              </div>
            )}

            {sortie && (
              <section aria-label={`Sortie vers ${nom(sortie.vers)}`} style={{ border: "1px solid #999", padding: "0.5rem", margin: "0.5rem 0" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.25rem" }}>
                  <h3 style={{ margin: 0 }}>À porter à {nom(sortie.vers)}</h3>
                  <div style={{ display: "flex", gap: "0.35rem" }}>
                    <button type="button" onClick={() => setSortieRepliee((r) => !r)}>
                      {sortieRepliee ? "Agrandir" : "Réduire"}
                    </button>
                    <button type="button" onClick={() => { setSortie(null); setSortieRepliee(false); }} disabled={!!occupe}>Fermer</button>
                  </div>
                </div>
                {sortieRepliee ? (
                  <p style={{ fontSize: "0.9em", margin: "0.25rem 0" }}>
                    Sortie vers {nom(sortie.vers)} · avis {sortie.avisId.slice(0, 8)}
                    {retour.trim() ? " · brouillon de retour conservé" : ""}
                  </p>
                ) : (
                  <>
                    <p style={{ fontSize: "0.9em" }}>
                      Un seul avis ({sortie.avisId.slice(0, 8)}). {sortie.par} le recopie dans la fenêtre habituelle de {sortie.vers} :
                      ce n'est pas une connexion directe, rien ne part d'ici.
                    </p>
                    <textarea aria-label="Texte à porter" readOnly rows={6} value={sortie.texte} style={{ display: "block", width: "100%" }} />
                    <button type="button" onClick={() => navigator.clipboard?.writeText(sortie.texte).then(() => setMessage("Texte copié."), () => setMessage("Copie refusée par le navigateur : sélectionne le texte."))}>
                      Copier le texte
                    </button>
                    <label style={{ display: "block", marginTop: "0.5rem" }}>
                      Réponse de {nom(sortie.vers)}, recopiée par {sortie.par} :
                      <textarea aria-label={`Réponse de ${nom(sortie.vers)}`} rows={4} maxLength={1200} value={retour} onChange={(e) => setRetour(e.target.value)} style={{ display: "block", width: "100%" }} />
                    </label>
                    <div style={RANGEE}>
                      <button type="button" onClick={rapporterRetour} disabled={!retour.trim() || !!occupe}>
                        Ajouter la réponse de {nom(sortie.vers)} · relayé par {sortie.par}
                      </button>
                    </div>
                  </>
                )}
              </section>
            )}

            {/* Collé en bas de la table ouverte : l'envoi reste à portée même avec un long fil. */}
            <div style={{ position: "sticky", bottom: 0, background: "var(--papier, #fff)", paddingBottom: "0.25rem", zIndex: 2 }}>
              {/* Zone collée réduite à deux lignes (auteur et cible, puis champ et boutons) : la lecture garde le reste du cadre. */}
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.15rem 0.75rem", paddingTop: "0.25rem", borderTop: "1px solid #b3a997" }}>
              <label style={{ display: "flex", alignItems: "center", gap: "0.35rem", minWidth: 0 }}>
                <span style={{ whiteSpace: "nowrap" }}>Au nom de :</span>
                <select value={relaisAuteur} onChange={(e) => setRelaisAuteur(e.target.value)} style={{ flex: "0 1 auto", minWidth: 0, maxWidth: "100%" }}>
                  <option value="">Jaf (moi)</option>
                  <option value="Gemini|Jaf">Gemini (James) — relayé par Jaf</option>
                  <option value="DeepSeek|Jaf">DeepSeek (Deep) — relayé par Jaf</option>
                  <option value="Claude|Jaf">Claude — relayé par Jaf</option>
                  <option value="Gemini|Relais">Gemini (James) — relayé par Relais</option>
                  <option value="DeepSeek|Relais">DeepSeek (Deep) — relayé par Relais</option>
                  <option value="Claude|Relais">Claude — relayé par Relais</option>
                </select>
              </label>
              <p id="cible-avis" aria-live="polite" style={{ margin: 0, minWidth: 0 }}>
                {repondA && !avisCible ? (
                  <span style={{ fontWeight: 600, color: "var(--rouge, #c00)" }}>
                    Cible : {repondA.slice(0, 8)} — introuvable{" "}
                    <button type="button" onClick={charger} disabled={!!occupe}>Actualiser</button>{" "}
                    <button type="button" onClick={() => setRepondA(null)}>Retirer</button>
                  </span>
                ) : cible && avisCible ? (
                  <>
                    <strong>Cible : {cible.titre}</strong>
                    {avisCible.id !== cible.id && <> · en réponse à {nom(avisCible.auteur)} ({avisCible.id.slice(0, 8)})</>}{" "}
                    <button type="button" onClick={() => setRepondA(null)}>retirer la cible</button>
                  </>
                ) : (
                  <span style={relaisAuteur ? { color: "var(--rouge, #c00)", fontWeight: 600 } : undefined}>
                    Cible : nouvelle discussion
                  </span>
                )}
              </p>
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "flex-end", gap: "0.35rem", marginTop: "0.2rem" }}>
              <textarea
                id="champ-avis"
                aria-label="Texte de l'avis"
                aria-describedby="cible-avis"
                rows={2}
                maxLength={1200}
                value={texte}
                readOnly={occupe === "envoi"}
                aria-busy={occupe === "envoi"}
                onChange={(e) => setTexte(e.target.value)}
                onKeyDown={surTouche}
                style={{ display: "block", flex: "1 1 18rem", minWidth: 0 }}
              />
              <div style={{ ...RANGEE, margin: 0 }}>
                <button type="button" onClick={envoyer} disabled={!texte.trim() || !!occupe}>
                  {relaisAuteur ? "Relayer l'avis" : "Ajouter mon avis"}
                </button>
                <button type="button" onClick={charger} disabled={!!occupe}>Actualiser</button>
              </div>
              </div>
              {message && <p role="status">{message}</p>}
            </div>
          </>
        )}
      </section>
    </details>
  );
}
