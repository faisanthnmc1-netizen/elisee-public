"use client";
import { useState } from "react";

type Piste = { id: string; album: string; titre: string };
const route = "/api/local/bibliotheque-audio";

export default function BibliothequeAudio() {
  const [pistes, setPistes] = useState<Piste[]>([]);
  const [ecoute, setEcoute] = useState<Piste | null>(null);
  const [etat, setEtat] = useState("repos");
  async function charger() {
    setEtat("chargement");
    try {
      const r = await fetch(route, { cache: "no-store" });
      if (!r.ok) throw new Error();
      const data = await r.json() as { pistes: Piste[] };
      setPistes(data.pistes);
      setEtat("charge");
    } catch {
      setEtat("erreur");
    }
  }
  const albums = Array.from(new Set(pistes.map(p => p.album)));
  return (
    <details className="mx-2 shrink-0 px-3 py-1" onToggle={e => {
      if (!e.currentTarget.open) { setEcoute(null); return; }
      void charger();
    }}>
      <summary className="cursor-pointer font-medium">Bibliothèque audio</summary>
      <div className="max-h-[24vh] overflow-y-auto border-t px-1 py-2">
        {etat === "chargement" && <p role="status">Chargement du catalogue…</p>}
        {etat === "erreur" && <p role="status">Bibliothèque indisponible. Referme puis rouvre le volet pour réessayer.</p>}
        {etat === "charge" && !pistes.length && <p>Pas encore de piste audio dans le rayon.</p>}
        {ecoute && <div className="sticky top-0 z-10 rounded bg-white p-2 text-gray-900">
          <p>{ecoute.titre}</p>
          <audio key={ecoute.id} controls preload="none" className="w-full"
            aria-label={"Lecture : " + ecoute.titre}
            src={route + "?piste=" + ecoute.id} />
        </div>}
        {albums.map(album => <section key={album} className="mb-2">
          <h3 className="font-semibold">{album}</h3>
          <ul>{pistes.filter(p => p.album === album).map(p => <li key={p.id}>
            <button type="button" className="px-1 py-0.5 text-left underline" aria-pressed={ecoute?.id === p.id}
              onClick={() => setEcoute(p)}>{p.titre}</button>
          </li>)}</ul>
        </section>)}
      </div>
    </details>
  );
}
