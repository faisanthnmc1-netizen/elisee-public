#!/bin/bash
# ─────────────────────────────────────────────────────────────────────────────
#  Élisée en local — installation en une commande (gratuit, rien ne part chez OpenAI)
#
#    bash ~/openai-realtime-agents/elisee-local/installer_elisee_local.sh
#
#  Installe : Ollama + Qwen3 (cerveau), bge-m3 (choix des outils),
#             whisper.cpp + large-v3-turbo (oreilles), Piper + voix d'homme (voix).
#  Crée les services qui démarrent avec le Mac, branche le mode local dans Élisée.
#  Relançable sans risque. Environ 7 Go à télécharger la première fois.
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail

PROJET="${ELISEE_PROJET:-$HOME/openai-realtime-agents}"
ICI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LOCAL="$HOME/.elisee-local"
MODELE="${OLLAMA_MODEL:-qwen3:8b}"
MODELE_EMPREINTES="bge-m3"
WHISPER_FICHIER="ggml-large-v3-turbo-q5_0.bin"
VOIX="${ELISEE_VOIX_PIPER:-fr_FR-tom-medium}"
PORT_WHISPER=8178
PORT_PIPER=5005
AGENTS="$HOME/Library/LaunchAgents"

vert()  { printf "\033[32m✔ %s\033[0m\n" "$*"; }
info()  { printf "\033[36m→ %s\033[0m\n" "$*"; }
alerte(){ printf "\033[33m! %s\033[0m\n" "$*"; }
stop()  { printf "\033[31m✘ %s\033[0m\n" "$*"; exit 1; }

[ "$(uname -s)" = "Darwin" ] || stop "Ce script est fait pour macOS."
[ "$(uname -m)" = "arm64" ] || alerte "Mac Intel détecté : ça marchera, mais lentement."
[ -d "$PROJET" ] || stop "Projet Élisée introuvable dans $PROJET."

# ── 1. Homebrew et les outils ───────────────────────────────────────────────
if ! command -v brew >/dev/null 2>&1; then
  [ -x /opt/homebrew/bin/brew ] && eval "$(/opt/homebrew/bin/brew shellenv)" || stop "Homebrew manque. Lance d'abord tout_installer.sh."
fi
info "Installation d'Ollama, whisper.cpp et uv (Homebrew)…"
brew install ollama whisper-cpp uv >/dev/null
vert "Outils installés"

# ── 2. Ollama et les modèles ────────────────────────────────────────────────
info "Démarrage d'Ollama (il redémarrera tout seul avec le Mac)…"
brew services start ollama >/dev/null 2>&1 || brew services restart ollama >/dev/null 2>&1 || true
for i in $(seq 1 30); do curl -s http://127.0.0.1:11434/api/tags >/dev/null && break; sleep 1; done
curl -s http://127.0.0.1:11434/api/tags >/dev/null || stop "Ollama ne démarre pas. Essaie : brew services restart ollama"
info "Téléchargement du cerveau $MODELE (≈ 5 Go)…"
ollama pull "$MODELE"
info "Téléchargement de $MODELE_EMPREINTES pour choisir les outils (≈ 1,2 Go)…"
ollama pull "$MODELE_EMPREINTES"
vert "Modèles prêts"

# ── 3. Whisper (oreilles) ───────────────────────────────────────────────────
mkdir -p "$LOCAL/modeles" "$LOCAL/voix" "$LOCAL/journaux"
if [ ! -s "$LOCAL/modeles/$WHISPER_FICHIER" ]; then
  info "Téléchargement de Whisper large-v3-turbo (≈ 550 Mo)…"
  curl -fL --progress-bar -o "$LOCAL/modeles/$WHISPER_FICHIER.part" \
    "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/$WHISPER_FICHIER"
  mv "$LOCAL/modeles/$WHISPER_FICHIER.part" "$LOCAL/modeles/$WHISPER_FICHIER"
fi
WHISPER_BIN="$(command -v whisper-server || true)"
[ -n "$WHISPER_BIN" ] || WHISPER_BIN="$(brew --prefix whisper-cpp)/bin/whisper-server"
[ -x "$WHISPER_BIN" ] || stop "whisper-server introuvable après installation de whisper-cpp."
vert "Whisper prêt"

# ── 4. Piper (voix) ─────────────────────────────────────────────────────────
if [ ! -x "$LOCAL/venv/bin/python" ]; then
  info "Création de l'environnement Python de Piper…"
  uv venv --python 3.12 "$LOCAL/venv" >/dev/null
fi
info "Installation de Piper…"
uv pip install --python "$LOCAL/venv/bin/python" --upgrade piper-tts flask >/dev/null
if [ ! -s "$LOCAL/voix/$VOIX.onnx" ]; then
  info "Téléchargement de la voix $VOIX…"
  "$LOCAL/venv/bin/python" -m piper.download_voices --data-dir "$LOCAL/voix" "$VOIX" fr_FR-upmc-medium >/dev/null
fi
vert "Piper prêt"

# ── 5. Services qui démarrent avec le Mac ───────────────────────────────────
mkdir -p "$AGENTS"
ecrire_service() { # nom, programme et arguments…
  local nom="$1"; shift
  local plist="$AGENTS/$nom.plist"
  {
    echo '<?xml version="1.0" encoding="UTF-8"?>'
    echo '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">'
    echo '<plist version="1.0"><dict>'
    echo "  <key>Label</key><string>$nom</string>"
    echo '  <key>ProgramArguments</key><array>'
    for a in "$@"; do echo "    <string>$a</string>"; done
    echo '  </array>'
    echo '  <key>RunAtLoad</key><true/>'
    echo '  <key>KeepAlive</key><true/>'
    echo "  <key>StandardOutPath</key><string>$LOCAL/journaux/$nom.log</string>"
    echo "  <key>StandardErrorPath</key><string>$LOCAL/journaux/$nom.log</string>"
    echo '</dict></plist>'
  } > "$plist"
  launchctl bootout "gui/$(id -u)/$nom" >/dev/null 2>&1 || true
  launchctl bootstrap "gui/$(id -u)" "$plist"
}
info "Création des services Whisper et Piper…"
ecrire_service fr.elisee.whisper "$WHISPER_BIN" -m "$LOCAL/modeles/$WHISPER_FICHIER" \
  --host 127.0.0.1 --port "$PORT_WHISPER" -l fr -t 4
ecrire_service fr.elisee.piper "$LOCAL/venv/bin/python" -m piper.http_server \
  -m "$VOIX" --data-dir "$LOCAL/voix" --host 127.0.0.1 --port "$PORT_PIPER"
vert "Services créés"

# ── 6. Fichiers d'Élisée et mode local ──────────────────────────────────────
if [ -d "$ICI/projet" ]; then
  info "Copie des fichiers du mode local dans le projet…"
  cp -R "$ICI/projet/." "$PROJET/"
fi
python3 "$ICI/patch_app_local.py" "$PROJET"

ENV="$PROJET/.env.local"
touch "$ENV"
regler() { # clé valeur : remplace ou ajoute la ligne dans .env.local
  if grep -q "^$1=" "$ENV"; then sed -i '' "s|^$1=.*|$1=$2|" "$ENV"; else echo "$1=$2" >> "$ENV"; fi
}
regler NEXT_PUBLIC_ELISEE_MODE local
regler OLLAMA_MODEL "$MODELE"
regler WHISPER_URL "http://127.0.0.1:$PORT_WHISPER/inference"
regler PIPER_URL "http://127.0.0.1:$PORT_PIPER/synthesize"
vert "Mode local activé (pour revenir à OpenAI : NEXT_PUBLIC_ELISEE_MODE=openai dans .env.local)"

# ── 7. Vérifications ────────────────────────────────────────────────────────
info "Vérification des services (jusqu'à une minute)…"
ok_w=0; ok_p=0
for i in $(seq 1 60); do
  [ $ok_w = 0 ] && curl -s -o /dev/null "http://127.0.0.1:$PORT_WHISPER/" && ok_w=1
  [ $ok_p = 0 ] && curl -s -o /dev/null "http://127.0.0.1:$PORT_PIPER/" && ok_p=1
  [ $ok_w = 1 ] && [ $ok_p = 1 ] && break
  sleep 1
done
[ $ok_w = 1 ] && vert "Whisper répond" || alerte "Whisper ne répond pas encore : voir $LOCAL/journaux/fr.elisee.whisper.log"
[ $ok_p = 1 ] && vert "Piper répond" || alerte "Piper ne répond pas encore : voir $LOCAL/journaux/fr.elisee.piper.log"

if [ $ok_p = 1 ]; then
  curl -s -X POST -H 'Content-Type: application/json' \
    -d '{"text":"Bonjour Jaf. Je suis Élisée, et désormais je vis entièrement dans ton Mac."}' \
    -o /tmp/elisee-test.wav "http://127.0.0.1:$PORT_PIPER/synthesize" && afplay /tmp/elisee-test.wav || true
fi

info "Préchauffage du cerveau (première réponse plus rapide)…"
curl -s http://127.0.0.1:11434/api/chat -d "{\"model\":\"$MODELE\",\"messages\":[{\"role\":\"user\",\"content\":\"Bonjour\"}],\"stream\":false,\"think\":false,\"keep_alive\":\"30m\"}" >/dev/null || true

# Redémarre le serveur d'Élisée s'il tourne en service (iPhone), pour lire le nouveau .env.local.
launchctl kickstart -k "gui/$(id -u)/fr.elisee.serveur" >/dev/null 2>&1 || true

echo
vert "Élisée tourne maintenant en local, gratuitement."
echo "   Ouvre Élisée comme d'habitude et clique sur Connect."
echo "   La toute première connexion prépare les 421 outils (environ une minute), ensuite c'est instantané."
echo "   Pour essayer le cerveau 14B (plus malin, plus lent) : OLLAMA_MODEL=qwen3:14b bash $0"
