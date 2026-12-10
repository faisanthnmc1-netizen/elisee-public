/**
 * Route API Next.js — Élisée pilote le Mac
 *
 * À placer dans : src/app/api/mac/route.ts
 *
 * POST /api/mac  { action, ...paramètres }
 *
 * Sécurité :
 * - Liste fermée d'actions. Aucune commande shell libre : tout passe par execFile
 *   (pas de shell) et les textes sont donnés à AppleScript en argument (argv),
 *   jamais collés dans le script.
 * - Refuse les requêtes qui ne viennent pas du Mac lui-même (localhost) ou de
 *   l'adresse Tailscale privée de Jaf (*.ts.net).
 *
 * Premier usage : macOS demandera d'autoriser « node » / « Terminal » à piloter
 * « System Events », « Music » et « Finder ». Répondre OK une fois pour toutes.
 */

import { NextRequest, NextResponse } from "next/server";
import { execFile } from "child_process";
import fs from "fs/promises";
import os from "os";
import path from "path";

function lancer(cmd: string, args: string[], timeoutMs = 8000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: timeoutMs }, (err, stdout, stderr) => {
      if (err && (err as any).killed) {
        reject(new Error("macOS n'a pas répondu à temps. Une fenêtre d'autorisation attend peut-être sur l'écran du Mac : clique sur OK, puis redemande."));
      } else if (err) reject(new Error((stderr || err.message).toString().trim().slice(0, 300)));
      else resolve(stdout.toString().trim());
    });
  });
}

// AppleScript avec arguments passés proprement (pas d'injection possible)
function appleScript(script: string, args: string[] = []): Promise<string> {
  return lancer("osascript", ["-e", script, ...args]);
}

const NOM_APP = /^[\p{L}\p{N} .&'’()+_-]{1,60}$/u;

const DOSSIERS: Record<string, string> = {
  telechargements: "Downloads",
  documents: "Documents",
  bureau: "Desktop",
  images: "Pictures",
  musique: "Music",
  films: "Movies",
  applications: "/Applications",
  maison: "",
};

function origineAutorisee(req: NextRequest): boolean {
  const hote = (req.headers.get("host") || "").split(":")[0].toLowerCase();
  if (!(hote === "localhost" || hote === "127.0.0.1" || hote === "[::1]" || hote.endsWith(".ts.net"))) return false;
  const origine = req.headers.get("origin");
  if (origine) {
    try {
      const h = new URL(origine).hostname.toLowerCase();
      if (!(h === "localhost" || h === "127.0.0.1" || h === "[::1]" || h.endsWith(".ts.net"))) return false;
    } catch {
      return false;
    }
  }
  return true;
}

export async function POST(req: NextRequest) {
  if (process.platform !== "darwin") {
    return NextResponse.json({ error: "Ces commandes ne marchent que sur un Mac." }, { status: 400 });
  }
  if (!origineAutorisee(req)) {
    return NextResponse.json({ error: "Refusé : seul le Mac de Jaf peut piloter le Mac." }, { status: 403 });
  }

  let corps: any = {};
  try {
    corps = await req.json();
  } catch {
    return NextResponse.json({ error: "Requête illisible." }, { status: 400 });
  }
  const action = String(corps.action || "");

  try {
    switch (action) {
      // ─── Applications ────────────────────────────────────────────────
      case "ouvrir_app": {
        const nom = String(corps.nom || "").trim();
        if (!NOM_APP.test(nom)) throw new Error("Nom d'application invalide.");
        await lancer("open", ["-a", nom]);
        return NextResponse.json({ ok: true, message: `${nom} est ouvert.` });
      }
      case "quitter_app": {
        const nom = String(corps.nom || "").trim();
        if (!NOM_APP.test(nom)) throw new Error("Nom d'application invalide.");
        await appleScript('on run argv\ntell application (item 1 of argv) to quit\nend run', [nom]);
        return NextResponse.json({ ok: true, message: `${nom} est fermé.` });
      }
      case "apps_ouvertes": {
        const r = await appleScript(
          'tell application "System Events" to get name of every application process whose background only is false'
        );
        return NextResponse.json({ ok: true, apps: r.split(", ").filter(Boolean) });
      }

      // ─── Son ─────────────────────────────────────────────────────────
      case "volume": {
        const reglage = String(corps.reglage || "");
        if (reglage === "muet") {
          await appleScript("set volume output muted true");
        } else if (reglage === "son") {
          await appleScript("set volume output muted false");
        } else if (reglage === "plus" || reglage === "moins") {
          const actuel = Number(await appleScript("output volume of (get volume settings)")) || 0;
          const cible = Math.max(0, Math.min(100, actuel + (reglage === "plus" ? 15 : -15)));
          await appleScript(`set volume output volume ${cible} without output muted`);
        } else if (reglage === "lire") {
          // rien à régler, on lit juste
        } else {
          const n = Math.round(Number(reglage));
          if (!Number.isFinite(n)) throw new Error("Volume invalide : un nombre de 0 à 100, plus, moins, muet ou son.");
          await appleScript(`set volume output volume ${Math.max(0, Math.min(100, n))} without output muted`);
        }
        const v = await appleScript("output volume of (get volume settings)");
        const muet = (await appleScript("output muted of (get volume settings)")) === "true";
        return NextResponse.json({ ok: true, volume: Number(v), muet });
      }

      // ─── Musique (app Musique ou Spotify si elle tourne) ─────────────
      case "musique": {
        const cmd = String(corps.commande || "");
        const verbes: Record<string, string> = {
          lecture: "play", pause: "pause", basculer: "playpause", suivant: "next track", precedent: "previous track",
        };
        if (cmd === "titre") {
          const r = await appleScript(
            'if application "Spotify" is running then\ntell application "Spotify" to return (name of current track) & " — " & (artist of current track)\nelse if application "Music" is running then\ntell application "Music" to return (name of current track) & " — " & (artist of current track)\nelse\nreturn "Aucune musique en cours."\nend if'
          );
          return NextResponse.json({ ok: true, titre: r });
        }
        const verbe = verbes[cmd];
        if (!verbe) throw new Error("Commande musique inconnue.");
        await appleScript(
          `if application "Spotify" is running then\ntell application "Spotify" to ${verbe}\nelse\ntell application "Music" to ${verbe}\nend if`
        );
        return NextResponse.json({ ok: true, message: "C'est fait." });
      }

      // ─── Web et dossiers ─────────────────────────────────────────────
      case "ouvrir_url": {
        const url = String(corps.url || "").trim();
        let u: URL;
        try { u = new URL(url); } catch { throw new Error("Adresse web invalide."); }
        if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("Seules les adresses web http(s) sont permises.");
        await lancer("open", [u.toString()]);
        return NextResponse.json({ ok: true, message: `J'ai ouvert ${u.hostname}.` });
      }
      case "ouvrir_dossier": {
        const cle = String(corps.dossier || "").toLowerCase();
        if (!(cle in DOSSIERS)) throw new Error("Dossier inconnu.");
        const rel = DOSSIERS[cle];
        const chemin = rel.startsWith("/") ? rel : path.join(os.homedir(), rel);
        await lancer("open", [chemin]);
        return NextResponse.json({ ok: true, message: "Dossier ouvert dans le Finder." });
      }

      // ─── Écran et système ────────────────────────────────────────────
      case "notification": {
        const titre = String(corps.titre || "Élisée").slice(0, 80);
        const texte = String(corps.texte || "").slice(0, 300);
        await appleScript('on run argv\ndisplay notification (item 2 of argv) with title (item 1 of argv)\nend run', [titre, texte]);
        return NextResponse.json({ ok: true, message: "Notification affichée." });
      }
      case "capture_ecran": {
        const horo = new Date().toISOString().replace(/[:T]/g, "-").slice(0, 19);
        const fichier = path.join(os.homedir(), "Desktop", `Capture Élisée ${horo}.png`);
        await lancer("screencapture", ["-x", fichier]);
        return NextResponse.json({ ok: true, message: "Capture enregistrée sur le Bureau." });
      }
      case "mode_sombre": {
        const etat = String(corps.etat || "basculer");
        const valeur = etat === "oui" ? "true" : etat === "non" ? "false" : "not dark mode";
        await appleScript(`tell application "System Events" to tell appearance preferences to set dark mode to ${valeur}`);
        const sombre = await appleScript('tell application "System Events" to tell appearance preferences to get dark mode');
        return NextResponse.json({ ok: true, mode_sombre: sombre === "true" });
      }
      case "eteindre_ecran": {
        await lancer("pmset", ["displaysleepnow"]);
        return NextResponse.json({ ok: true, message: "Écran mis en veille." });
      }
      case "batterie": {
        const r = await lancer("pmset", ["-g", "batt"]);
        const pct = r.match(/(\d+)%/)?.[1];
        const secteur = /AC Power/.test(r);
        return NextResponse.json({ ok: true, pourcentage: pct ? Number(pct) : null, sur_secteur: secteur });
      }
      case "ecrire_presse_papiers": {
        const texte = String(corps.texte || "").slice(0, 5000);
        await new Promise<void>((resolve, reject) => {
          const p = execFile("pbcopy", [], (err) => (err ? reject(err) : resolve()));
          p.stdin?.end(texte);
        });
        return NextResponse.json({ ok: true, message: "Copié dans le presse-papiers." });
      }

      // ─── Fichiers (uniquement dans le dossier personnel) ──────────────
      case "rechercher_fichier": {
        const nom = String(corps.nom || "").trim().slice(0, 80);
        if (nom.length < 2) throw new Error("Donne au moins deux lettres du nom du fichier.");
        const r = await lancer("mdfind", ["-onlyin", os.homedir(), "-name", nom], 10000);
        const sensibles = /(\.env|\.pem|\.key|\.p12|\.pfx|\.crt|\.cer|\.der|\.jks|id_rsa|id_ed25519|id_dsa|id_ecdsa|password|passwd|secret|credentials|token|keychain|wallet)$/i;
        const fichiers = r.split("\n").filter(Boolean)
          .filter((f) => !/\/(Library|node_modules|\.[^/]+)\//.test(f))
          .filter((f) => !sensibles.test(path.basename(f)))
          .slice(0, 10);
        return NextResponse.json({ ok: true, fichiers, nombre: fichiers.length });
      }
      case "ouvrir_fichier": {
        const chemin = path.resolve(String(corps.chemin || ""));
        let cheminReel: string;
        try { cheminReel = await fs.realpath(chemin); } catch { throw new Error("Fichier introuvable."); }
        const maison = os.homedir();
        const dossiersBlancs = ["Documents", "Downloads", "Desktop", "Pictures", "Movies", "Music"].map(
          (d) => path.join(maison, d) + path.sep
        );
        if (!dossiersBlancs.some((d) => cheminReel.startsWith(d)) && !cheminReel.startsWith("/Applications/")) {
          throw new Error("Je n'ouvre que des fichiers de tes dossiers Documents, Téléchargements, Bureau, Images, Films et Musique.");
        }
        await lancer("open", [cheminReel]);
        return NextResponse.json({ ok: true, message: `${path.basename(cheminReel)} est ouvert.` });
      }
      case "lire_document": {
        const chemin = path.resolve(String(corps.chemin || ""));
        let cheminReel: string;
        try { cheminReel = await fs.realpath(chemin); } catch { throw new Error("Fichier introuvable."); }
        const maison = os.homedir();
        const dossiersBlancs = ["Documents", "Downloads", "Desktop", "Pictures", "Movies", "Music"].map(
          (d) => path.join(maison, d) + path.sep
        );
        if (!dossiersBlancs.some((d) => cheminReel.startsWith(d))) {
          throw new Error("Je ne lis que les fichiers dans tes dossiers Documents, Téléchargements, Bureau, Images, Films et Musique.");
        }
        const baseSensible = path.basename(cheminReel).toLowerCase();
        if (/(\.env|\.pem|\.key|\.p12|\.pfx|\.crt|\.cer|\.der|\.jks|id_rsa|id_ed25519|id_dsa|id_ecdsa|password|passwd|secret|credentials|token|keychain|wallet)/.test(baseSensible)) {
          throw new Error("Je ne lis pas les fichiers sensibles (clés, mots de passe, certificats).");
        }
        const ext = path.extname(cheminReel).toLowerCase();
        let contenu: string;
        if (ext === ".pdf") {
          // textutil convertit le PDF en texte brut (sans installation supplémentaire)
          contenu = await lancer("textutil", ["-convert", "txt", "-stdout", cheminReel], 15000);
        } else if ([".txt", ".md", ".csv", ".json", ".xml", ".html", ".rtf"].includes(ext)) {
          if (ext === ".rtf") {
            contenu = await lancer("textutil", ["-convert", "txt", "-stdout", cheminReel], 10000);
          } else {
            const buf = await fs.readFile(cheminReel, { encoding: "utf8" });
            contenu = buf;
          }
        } else {
          throw new Error(`Je ne sais pas lire les fichiers ${ext || "sans extension"}. Je peux lire : txt, md, csv, json, xml, html, rtf, pdf.`);
        }
        return NextResponse.json({ ok: true, contenu: contenu.slice(0, 8000), tronque: contenu.length > 8000 });
      }

      // ─── Presse-papiers et app au premier plan ───────────────────────
      case "lire_presse_papiers": {
        const r = await lancer("pbpaste", []);
        return NextResponse.json({ ok: true, texte: r.slice(0, 3000) });
      }
      case "app_active": {
        const r = await appleScript(
          'tell application "System Events"\nset p to first application process whose frontmost is true\nset n to name of p\nset t to ""\ntry\nset t to name of front window of p\nend try\nreturn n & "||" & t\nend tell'
        );
        const [app, fenetre] = r.split("||");
        return NextResponse.json({ ok: true, app, fenetre: fenetre || null });
      }

      // ─── Clavier (demande l'autorisation « Accessibilité » une fois) ─
      case "ecrire_texte": {
        const texte = String(corps.texte || "").slice(0, 2000);
        if (!texte) throw new Error("Rien à écrire.");
        await appleScript('on run argv\ntell application "System Events" to keystroke (item 1 of argv)\nend run', [texte]);
        return NextResponse.json({ ok: true, message: "Texte tapé." });
      }
      case "raccourci_clavier": {
        const RACCOURCIS: Record<string, string> = {
          copier: 'keystroke "c" using command down',
          coller: 'keystroke "v" using command down',
          couper: 'keystroke "x" using command down',
          tout_selectionner: 'keystroke "a" using command down',
          annuler: 'keystroke "z" using command down',
          enregistrer: 'keystroke "s" using command down',
          rechercher: 'keystroke "f" using command down',
          nouvel_onglet: 'keystroke "t" using command down',
          fermer_onglet: 'keystroke "w" using command down',
          nouvelle_fenetre: 'keystroke "n" using command down',
          actualiser: 'keystroke "r" using command down',
          plein_ecran: 'keystroke "f" using {command down, control down}',
          masquer_app: 'keystroke "h" using command down',
          app_suivante: 'keystroke tab using command down',
          entree: "key code 36",
          echap: "key code 53",
          tab: "key code 48",
          haut: "key code 126",
          bas: "key code 125",
          gauche: "key code 123",
          droite: "key code 124",
          page_suivante: "key code 121",
          page_precedente: "key code 116",
        };
        const cle = String(corps.raccourci || "");
        const script = RACCOURCIS[cle];
        if (!script) throw new Error("Raccourci inconnu.");
        await appleScript(`tell application "System Events" to ${script}`);
        return NextResponse.json({ ok: true, message: "C'est fait." });
      }

      // ─── App Raccourcis (Shortcuts) de macOS ─────────────────────────
      case "lister_raccourcis": {
        const r = await lancer("shortcuts", ["list"], 10000);
        return NextResponse.json({ ok: true, raccourcis: r.split("\n").filter(Boolean).slice(0, 100) });
      }
      case "lancer_raccourci": {
        const nom = String(corps.nom || "").trim();
        if (!nom || nom.length > 100) throw new Error("Nom de raccourci invalide.");
        const r = await lancer("shortcuts", ["run", nom], 60000);
        return NextResponse.json({ ok: true, message: `Raccourci « ${nom} » lancé.`, sortie: r.slice(0, 1000) || null });
      }

      default:
        return NextResponse.json({ error: `Action inconnue : ${action}` }, { status: 400 });
    }
  } catch (e: any) {
    let msg = e?.message || "Erreur inconnue.";
    if (/-25211|-1719|assistive access|accessibilit/i.test(msg)) {
      msg = "macOS bloque le clavier. Ouvre Réglages Système > Confidentialité et sécurité > Accessibilité, et active Terminal (ou node).";
    } else if (/-1743|not authori[sz]ed|Not authorised/i.test(msg)) {
      msg = "macOS bloque l'accès. Ouvre Réglages Système > Confidentialité et sécurité > Automatisation, et autorise Terminal (ou node) à piloter l'app concernée.";
    }
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
