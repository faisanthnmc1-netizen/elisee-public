
import type { OutilLocal } from "./outils";

function outil(
  nom: string, actions: string[], champs: Record<string, any>
): OutilLocal {
  const description =
    "Gestion locale de " + nom + ". Actions : " + actions.join(", ") +
    ". Utiliser uniquement sur demande explicite de Jaf. " +
    "Rechercher par titre, nom ou date avant une action par id. " +
    "Si ambigu, demander le choix de Jaf sans modifier.";

  return {
    nom,
    description,
    schema: {
      type: "object",
      properties: {
        action: { type: "string", enum: actions },
        ...champs
      },
      required: ["action"],
      additionalProperties: false
    },
    signature: "- " + nom + " : " + description +
      "\nparametres : action (" + actions.join("|") + "); " +
      Object.entries(champs).map(([k,v]) =>
        k + ": " + v.type +
        (v.enum ? " (" + v.enum.join("|") + ")" : "")
      ).join("; "),
    invoke: async (_ctx, input) => {
      try {
        const p = JSON.parse(input);
        if (!p || typeof p !== "object" || Array.isArray(p))
          return { ok: false, code: "TYPE_INVALIDE" };

        const r = await fetch("/api/local/" + nom, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(p),
          cache: "no-store",
          redirect: "error"
        });

        if (!r.ok) return { ok: false, code: "STOCKAGE" };
        return await r.json();
      } catch {
        return { ok: false, code: "STOCKAGE" };
      }
    }
  };
}

const s = { type: "string" };

export const outilsQuotidiens: OutilLocal[] = [
  outil("notes", ["creer","lister","lire","lireParTitre","modifier"], {
    id:s, titre:s, contenu:s, tag:s,
    tags:{type:"array",items:s}
  }),
  outil("taches", ["creer","lister","lire","lireParTitre","terminer","rouvrir","modifier"], {
    id:s, titre:s, echeance:s,
    priorite:{type:"string",enum:["basse","normale","haute"]},
    statut:{type:"string",enum:["a_faire","terminee","toutes"]}
  }),
  outil("courses", ["ajouter","lister","lireParNom","cocher","decocher","modifier"], {
    id:s, nom:s, unite:s, quantite:{type:"number"},
    inclureCoches:{type:"boolean"}
  }),
  outil("journal", ["ecrire","lister","lire","lireParDate","modifier"], {
    id:s, date:s, contenu:s, humeur:s, debut:s, fin:s
  })
];
