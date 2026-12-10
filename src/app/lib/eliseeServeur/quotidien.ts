
import { randomUUID } from "node:crypto";
import {
  StockageErreur, avecVerrou, lireJson,
  ecrireJson, parserEntree, exigerChaine
} from "./stockage";

type Genre = "notes" | "taches" | "courses" | "journal";

const config = {
  notes: {
    creation: "creer", objet: "note", pluriel: "notes",
    actions: ["creer", "lister", "lire", "lireParTitre", "modifier"]
  },
  taches: {
    creation: "creer", objet: "tache", pluriel: "taches",
    actions: ["creer", "lister", "lire", "lireParTitre", "terminer", "rouvrir", "modifier"]
  },
  courses: {
    creation: "ajouter", objet: "article", pluriel: "articles",
    actions: ["ajouter", "lister", "lireParNom", "cocher", "decocher", "modifier"]
  },
  journal: {
    creation: "ecrire", objet: "entree", pluriel: "entrees",
    actions: ["ecrire", "lister", "lire", "lireParDate", "modifier"]
  }
};

function invalide(): never {
  throw new StockageErreur("TYPE_INVALIDE", "Parametres invalides");
}

function texte(v: unknown, max: number): string {
  if (typeof v !== "string" || v.length > max) invalide();
  return v;
}

function dateISO(v: unknown): string {
  if (typeof v !== "string") invalide();
  if (!/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z)?$/.test(v))
    invalide();
  const d = new Date(v);
  if (!Number.isFinite(d.getTime())) invalide();
  const iso = d.toISOString();
  if (iso.slice(0,10) !== v.slice(0,10)) invalide();
  if (v.length > 10 && iso.slice(11,19) !== v.slice(11,19))
    invalide();
  return iso;
}

function champs(
  genre: Genre, p: Record<string, unknown>, creation: boolean
): Record<string, any> {
  const x: Record<string, any> = {};
  const present = (k: string) => p[k] !== undefined;

  if (genre === "notes" || genre === "taches") {
    if (creation || present("titre"))
      x.titre = exigerChaine(p, "titre", 200);
  }

  if (genre === "notes" || genre === "journal") {
    if (creation || present("contenu"))
      x.contenu = exigerChaine(
        p, "contenu", genre === "notes" ? 50000 : 100000
      );
  }

  if (genre === "notes") {
    if (present("tags")) {
      if (!Array.isArray(p.tags) || p.tags.length > 20) invalide();
      x.tags = p.tags.map(t => texte(t, 50));
    } else if (creation) x.tags = [];
  }

  if (genre === "taches") {
    if (present("priorite")) {
      if (!["basse","normale","haute"].includes(String(p.priorite))
          || typeof p.priorite !== "string") invalide();
      x.priorite = p.priorite;
    } else if (creation) x.priorite = "normale";

    if (present("echeance"))
      x.echeance = p.echeance === null ? null : dateISO(p.echeance);
    else if (creation) x.echeance = null;

    if (creation) x.terminee = false;
  }

  if (genre === "courses") {
    if (creation || present("nom"))
      x.nom = exigerChaine(p, "nom", 200);
    if (present("quantite")) {
      if (typeof p.quantite !== "number" ||
          !Number.isFinite(p.quantite) ||
          p.quantite < 0 || p.quantite > 1000000) invalide();
      x.quantite = p.quantite;
    } else if (creation) x.quantite = 1;

    if (present("unite")) x.unite = texte(p.unite, 20);
    else if (creation) x.unite = "";
    if (creation) x.coche = false;
  }

  if (genre === "journal") {
    if (present("date")) x.date = dateISO(p.date);
    else if (creation) x.date = new Date().toISOString();
    if (present("humeur")) x.humeur = texte(p.humeur, 50);
    else if (creation) x.humeur = "";
  }

  return x;
}

export async function executerQuotidien(
  genre: Genre, brut: string
): Promise<any> {
  try {
    const p = parserEntree(brut);
    const cfg = config[genre];
    
    let action = p.action;

    if (action === "lire" && p.id === undefined) {
      if ((genre === "notes" || genre === "taches")
          && typeof p.titre === "string")
        action = "lireParTitre";
      if (genre === "courses" && typeof p.nom === "string")
        action = "lireParNom";
      if (genre === "journal" && typeof p.date === "string")
        action = "lireParDate";
    }

    if (typeof action !== "string" ||
        !cfg.actions.includes(action))
      throw new StockageErreur(
        "ACTION_INCONNUE", "Action non autorisee"
      );

    const fichier = genre + ".json";

    return await avecVerrou(fichier, async () => {
      let items = await lireJson<Record<string, any>>(fichier);
      const maintenant = new Date().toISOString();


      if (["lireParTitre", "lireParNom", "lireParDate"].includes(action)) {
        const normaliser = (v: string) =>
          v.normalize("NFC").trim().toLocaleLowerCase("fr-FR");

        let correspondances: Record<string, any>[];

        if (action === "lireParDate") {
          const jour = exigerChaine(p, "date", 10);
          if (!/^\d{4}-\d{2}-\d{2}$/.test(jour)) invalide();
          dateISO(jour);

          const format = new Intl.DateTimeFormat("sv-SE", {
            timeZone: "Europe/Paris",
            year: "numeric",
            month: "2-digit",
            day: "2-digit"
          });

          correspondances = items.filter(i =>
            format.format(new Date(i.date)) === jour
          );
        } else {
          const champ = action === "lireParNom" ? "nom" : "titre";
          const recherche = normaliser(
            exigerChaine(p, champ, 200)
          );

          correspondances = items.filter(i =>
            typeof i[champ] === "string" &&
            normaliser(i[champ]) === recherche
          );
        }

        if (!correspondances.length)
          throw new StockageErreur(
            "INTROUVABLE", "Element introuvable"
          );

        if (genre === "notes" && correspondances.length === 1)
          return {
            ok: true,
            ambigu: false,
            note: correspondances[0]
          };

        const resumes = correspondances.map(i => {
          const { contenu, ...meta } = i;
          return meta;
        });

        return {
          ok: true,
          ambigu: correspondances.length > 1,
          nombre: correspondances.length,
          [cfg.pluriel]: resumes,
          message: correspondances.length > 1
            ? "Plusieurs resultats. Demander le choix de Jaf."
            : "Resultat unique. Utiliser son identifiant."
        };
      }

      if (action === "lister") {
        if (genre === "notes" && p.tag !== undefined) {
          const tag = texte(p.tag, 50);
          items = items.filter(i => i.tags.includes(tag));
        }

        if (genre === "taches") {
          const statut = p.statut ?? "toutes";
          if (statut === "a_faire")
            items = items.filter(i => !i.terminee);
          else if (statut === "terminee")
            items = items.filter(i => i.terminee);
          else if (statut !== "toutes") invalide();
        }

        if (genre === "courses") {
          if (p.inclureCoches !== undefined &&
              typeof p.inclureCoches !== "boolean") invalide();
          if (p.inclureCoches !== true)
            items = items.filter(i => !i.coche);
        }

        if (genre === "journal") {
          const debut = p.debut === undefined ? "" : dateISO(p.debut);
          const fin = p.fin === undefined ? "" : dateISO(p.fin);
          if (debut && fin && debut > fin) invalide();

          items = items.filter(i =>
            (!debut || i.date >= debut) && (!fin || i.date <= fin)
          ).map(i => ({
            id: i.id, date: i.date, humeur: i.humeur
          }));
        }

        if (genre === "notes") {
          items = items.map(i => ({
            id: i.id, titre: i.titre, tags: i.tags,
            creeLe: i.creeLe, modifieLe: i.modifieLe
          }));
        }

        return { ok: true, [cfg.pluriel]: items };
      }

      let objet: Record<string, any>;

      if (action === cfg.creation) {
        objet = {
          ...champs(genre, p, true),
          id: randomUUID(),
          creeLe: maintenant,
          modifieLe: maintenant
        };
        items.push(objet);
      } else {
        const id = exigerChaine(p, "id", 100);
        const trouve = items.find(i => i.id === id);

        if (!trouve)
          throw new StockageErreur("INTROUVABLE", "Element introuvable");

        objet = trouve;

        if (action === "lire")
          return { ok: true, [cfg.objet]: objet };

        if (action === "modifier")
          Object.assign(objet, champs(genre, p, false));

        if (action === "terminer") objet.terminee = true;
        if (action === "rouvrir") objet.terminee = false;
        if (action === "cocher") objet.coche = true;
        if (action === "decocher") objet.coche = false;

        objet.modifieLe = maintenant;
      }

      await ecrireJson(fichier, items);

      if (genre === "journal")
        return { ok: true, id: objet.id, date: objet.date };

      return { ok: true, [cfg.objet]: objet };
    });
  } catch (e) {
    return {
      ok: false,
      code: e instanceof StockageErreur ? e.code : "STOCKAGE",
      message: "Operation impossible"
    };
  }
}
