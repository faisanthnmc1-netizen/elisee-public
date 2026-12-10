Élisée est un assistant vocal qui tourne entièrement en local, sans rien envoyer chez OpenAI : on lui parle au micro, il répond à voix haute, en français ou en espagnol. Son nom et sa personnalité sont un hommage au géographe et anarchiste Élisée Reclus. Le projet tourne sur un MacBook Air M5 (24 Go), dans Chrome, à l'adresse `http://127.0.0.1:3000`.

Ce dépôt est un fork de `openai-realtime-agents`. Tout le travail d'Élisée vit sur la branche `elisee`. Le mode OpenAI Realtime d'origine existe toujours (`NEXT_PUBLIC_ELISEE_MODE=openai`), mais le mode de référence est le mode local décrit ici.

## Stack

| Brique | Rôle | Détail |
|---|---|---|
| Next.js 15 (React 19, TypeScript) | Interface et routes API | `npm run dev` écoute sur `127.0.0.1:3000` |
| whisper.cpp (`whisper-server`) | Reconnaissance vocale (STT) | modèle `ggml-large-v3-turbo-q5_0.bin`, port **8178** |
| Piper TTS, voix française | Synthèse vocale FR | `fr_FR-tom-medium`, port **5005** |
| Piper TTS, voix espagnole | Synthèse vocale ES | `es_ES-davefx-medium`, port **5006** |
| Ollama | Cerveau (LLM) | `qwen3:14b`, choisi par la variable `ELISEE_MODEL` ; `bge-m3` pour les empreintes (choix des outils) |

Les modèles et voix sont rangés dans `~/.elisee-local/` (`modeles/`, `voix/`, `venv/`, `journaux/`).

## Installation

### Prérequis

- macOS sur Apple Silicon, Homebrew, Node.js 20+.
- Environ 7 Go d'espace disque pour les modèles.

### Installation en une commande

Le script installe Ollama, whisper.cpp et Piper, télécharge les modèles, crée les services launchd `fr.elisee.whisper` (8178) et `fr.elisee.piper` (5005) qui démarrent avec le Mac, et active le mode local dans `.env.local`. Il est relançable sans risque.

```bash
bash ~/openai-realtime-agents/elisee-local/installer_elisee_local.sh
```

Puis les dépendances Node :

```bash
npm install
```

### Voix espagnole (port 5006)

Le script ne crée pas encore de service pour la voix espagnole. Pour la télécharger et la lancer :

```bash
~/.elisee-local/venv/bin/python -m piper.download_voices --data-dir ~/.elisee-local/voix es_ES-davefx-medium
```

```bash
~/.elisee-local/venv/bin/python -m piper.http_server -m es_ES-davefx-medium --data-dir ~/.elisee-local/voix --host 127.0.0.1 --port 5006
```

### Variables d'environnement (`.env.local`, ignoré par git)

```dotenv
# Obligatoire : sans elle, le serveur refuse de démarrer (fail-fast dans src/instrumentation.ts)
ELISEE_MODEL=qwen3:14b

# Mode local (sinon "openai")
NEXT_PUBLIC_ELISEE_MODE=local

# Services locaux (valeurs par défaut si absentes)
WHISPER_URL=http://127.0.0.1:8178/inference
PIPER_URL_FR=http://127.0.0.1:5005/synthesize
PIPER_URL_ES=http://127.0.0.1:5006/synthesize

# Optionnel : vocabulaire soufflé à Whisper (noms propres)
ELISEE_STT_PROMPT="Jaf, Élisée, Ollama, qwen."
```

La configuration par défaut du projet est `qwen3:14b`. Sur une machine avec moins de RAM, `qwen3:8b` est une alternative plus légère et plus rapide (un peu moins fine) : `ollama pull qwen3:8b` puis `ELISEE_MODEL=qwen3:8b`. Attention, le script d'installation télécharge `qwen3:8b` par défaut : pour la configuration du projet, lancer `ollama pull qwen3:14b` ou relancer le script avec `OLLAMA_MODEL=qwen3:14b`.

### Lancer

```bash
npm run dev
```

Ouvrir `http://127.0.0.1:3000` dans Chrome, autoriser le micro, cliquer sur Connect.

## Architecture du pipeline

### État actuel (sans VAD)

Chaque tour suit une chaîne linéaire. Le barge-in est manuel : pour interrompre Élisée pendant qu'il parle, il faut cliquer sur le bouton **Couper**.

```mermaid
flowchart LR
    Micro --> Whisper[Whisper STT<br/>:8178]
    Whisper --> PreRouteur[Pré-routeur<br/>langue, normalisation NFD]
    PreRouteur --> Ollama[Ollama<br/>ELISEE_MODEL]
    Ollama --> Piper[Piper TTS<br/>FR :5005 / ES :5006]
    Piper --> HautParleur[Haut-parleur]
    Couper([Bouton Couper]) -. barge-in manuel .-> HautParleur
```

### Pipeline cible (avec VAD)

Le flux du micro se dédouble. Une branche part vers un VAD qui détecte la voix de Jaf et coupe Piper tout seul (barge-in automatique) ; l'autre suit la chaîne habituelle.

```mermaid
flowchart LR
    Micro --> VAD[VAD<br/>AudioWorklet dédié]
    Micro --> Whisper[Whisper STT<br/>:8178]
    VAD -. barge-in auto .-> Piper
    Whisper --> PreRouteur[Pré-routeur]
    PreRouteur --> Ollama[Ollama]
    Ollama --> Piper[Piper TTS<br/>FR :5005 / ES :5006]
    Piper --> HautParleur[Haut-parleur]
```

### Où se trouve le code

| Fichier | Contenu |
|---|---|
| `src/app/hooks/useLocalSession.ts` | Session locale côté navigateur : connexion, salutation, bouton Couper |
| `src/app/lib/eliseeLocal/conversation.ts` | Personnalité, pré-routeur (commandes de langue, NFD), détection de langue, anti-répétition, appel à Ollama |
| `src/app/lib/eliseeLocal/audio.ts` | Capture micro et lecture audio (`interrompre`, `couper`) |
| `src/app/lib/eliseeLocal/outils.ts`, `toolsCustom.ts` | Outils : mémoire et outils custom |
| `src/app/lib/eliseeLocal/modele.ts` | Lit `ELISEE_MODEL` |
| `src/app/api/local/stt/route.ts` | Proxy vers Whisper |
| `src/app/api/local/tts/route.ts` | Proxy vers Piper, choisit le port selon la langue |
| `src/app/api/local/chat/route.ts` | Proxy vers Ollama |
| `src/app/api/local/etat/route.ts` | Santé des services (Whisper, Piper) |
| `src/instrumentation.ts` | Vérification de `ELISEE_MODEL` au démarrage |
| `src/app/components/IndicateurMicro.tsx` | Indicateur et alerte micro |
| `elisee-local/` | Script d'installation et patch du mode local |

### Données personnelles (ignorées par git)

| Fichier | Contenu |
|---|---|
| `.env.local` | Configuration |
| `memoire-jaf.local.md` | Mémoire d'Élisée sur Jaf |
| `tools-custom.local.json` | Outils custom écrits à la main |
| `stt-corrections.local.json` | Corrections des erreurs de transcription |
| `data/`, `archives/` | Données et sauvegardes |

## Ce qui est stable

- **Personnalité Reclus** : ton, règles de comportement (pas de méta-discours, pas de justification) et citations d'Élisée Reclus.
- **Outils** : réservoir limité à la mémoire et aux outils custom (`tools-custom.local.json`), le code mort a été retiré.
- **Routage bilingue FR/ES** : commande de langue explicite (« parle en espagnol », « reviens au français ») traitée avant Ollama, rappel de langue à chaque tour, voix française sur 5005 et espagnole sur 5006 choisies phrase par phrase.
- **Fail-fast `ELISEE_MODEL`** : le serveur refuse de démarrer si la variable manque, et affiche le modèle effectif au boot.
- **Pré-routeur NFD** : normalisation Unicode (accents retirés) pour reconnaître les commandes quelle que soit la transcription.
- **Guard anti-répétition** : empêche le modèle de recopier une réponse déjà donnée.
- **Indicateur micro** : bandeau d'alerte quand le micro n'est pas autorisé.

## Sprints restants

Dans l'ordre :

1. **Coupe-circuit Piper** : pouvoir arrêter net la lecture et les synthèses en cours, prérequis du barge-in automatique.
2. **VAD** : détection de voix dans un AudioWorklet dédié, qui déclenche le coupe-circuit dès que Jaf parle.
3. **Streaming Piper par phrase** : synthétiser et jouer chaque phrase dès qu'Ollama l'a produite, sans attendre la réponse complète.
4. **Préchauffage Piper** : une synthèse à vide au démarrage pour que la première réponse ne paie pas le chargement de la voix.
5. **Guard OpenAI** : garantir qu'aucune requête ne part vers OpenAI en mode local.

## Commandes de test

### Les deux voix Piper

```bash
curl -s -X POST -H 'Content-Type: application/json' -d '{"text":"Bonjour Jaf, je suis Élisée."}' -o /tmp/fr.wav http://127.0.0.1:5005/synthesize && afplay /tmp/fr.wav
```

```bash
curl -s -X POST -H 'Content-Type: application/json' -d '{"text":"Hola Jaf, soy Elisée."}' -o /tmp/es.wav http://127.0.0.1:5006/synthesize && afplay /tmp/es.wav
```

### Santé des services

```bash
curl -s http://127.0.0.1:3000/api/local/etat
```

### Trois scénarios bilingues au micro

1. **Français par défaut** : dire « Bonjour Élisée, qui était Élisée Reclus ? ». Réponse attendue en français, voix `tom` (5005).
2. **Bascule en espagnol** : dire « Parle en espagnol. Raconte-moi une courte histoire. ». La réponse et les suivantes sont en espagnol, voix `davefx` (5006).
3. **Retour au français** : dire « Reviens au français. ». La réponse repasse en français et y reste aux tours suivants.

## Contraintes

- **Pas de dépendance lourde** : pas de nouveau framework ni de bibliothèque volumineuse sans raison forte.
- **TTFT < 1 s** : le premier son d'Élisée doit arriver moins d'une seconde après la fin de la phrase de Jaf.
- **Données personnelles dans des fichiers ignorés par git** (`*.local.md`, `*.local.json`, `.env*`, `data/`). Rien de personnel dans le code versionné.
- **`npx tsc --noEmit` avant chaque commit**, sans erreur.
- **Zéro auto-génération d'outils** : les outils sont écrits à la main par Jaf ; Élisée ne crée ni ne modifie ses propres outils.
