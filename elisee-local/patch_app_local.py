#!/usr/bin/env python3
"""Branche le mode local d'Élisée dans src/app/App.tsx (relançable sans risque).

Usage : python3 patch_app_local.py ~/openai-realtime-agents
"""
import pathlib
import shutil
import sys

racine = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else ".").expanduser()
app = racine / "src/app/App.tsx"
src = app.read_text(encoding="utf-8")

if "useLocalSession" in src:
    print("App.tsx : mode local déjà branché.")
    sys.exit(0)

sauvegarde = app.with_name("App.tsx.avant-local")
if not sauvegarde.exists():
    shutil.copy2(app, sauvegarde)

remplacements = [
    (
        'import { useRealtimeSession } from "./hooks/useRealtimeSession";',
        'import { useRealtimeSession } from "./hooks/useRealtimeSession";\n'
        'import { useLocalSession } from "./hooks/useLocalSession";',
    ),
    (
        "  } = useRealtimeSession({\n"
        "    onConnectionChange: (s) => setSessionStatus(s as SessionStatus),\n"
        "    onAgentHandoff: (agentName: string) => {\n"
        "      handoffTriggeredRef.current = true;\n"
        "      setSelectedAgentName(agentName);\n"
        "    },\n"
        "  });",
        "  } = modeLocal ? sessionLocale : sessionOpenAI;",
    ),
    (
        "  const {\n    connect,\n    disconnect,\n    sendUserText,\n    sendEvent,\n    interrupt,\n    mute,\n  } = modeLocal",
        "  // Élisée local : ?mode=openai ou ?mode=local dans l'adresse force le mode ;\n"
        "  // sinon NEXT_PUBLIC_ELISEE_MODE (dans .env.local) décide. Les deux sessions existent, une seule sert.\n"
        '  const modeLocal = (searchParams.get("mode") ?? process.env.NEXT_PUBLIC_ELISEE_MODE ?? "openai") === "local";\n'
        "  const rappelsSession = {\n"
        "    onConnectionChange: (s: SessionStatus) => setSessionStatus(s as SessionStatus),\n"
        "    onAgentHandoff: (agentName: string) => {\n"
        "      handoffTriggeredRef.current = true;\n"
        "      setSelectedAgentName(agentName);\n"
        "    },\n"
        "  };\n"
        "  const sessionOpenAI = useRealtimeSession(rappelsSession);\n"
        "  const sessionLocale = useLocalSession(rappelsSession);\n"
        "  const {\n    connect,\n    disconnect,\n    sendUserText,\n    sendEvent,\n    interrupt,\n    mute,\n  } = modeLocal",
    ),
    (
        "        const EPHEMERAL_KEY = await fetchEphemeralKey();",
        '        const EPHEMERAL_KEY = modeLocal ? "local" : await fetchEphemeralKey();',
    ),
]

for avant, apres in remplacements:
    if avant not in src:
        print("App.tsx : passage introuvable, rien n'a été modifié :\n" + avant[:120])
        sys.exit(1)
    src = src.replace(avant, apres, 1)

app.write_text(src, encoding="utf-8")
print("App.tsx : mode local branché (sauvegarde : App.tsx.avant-local).")
