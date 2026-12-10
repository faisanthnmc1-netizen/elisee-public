"use client";
import { useEffect, useState } from "react";

/**
 * Bandeau d'alerte quand le navigateur n'a pas (ou plus) l'autorisation du micro.
 * Sans lui, Jaf parle dans le vide et Élisée croit qu'il n'a rien dit. Rien n'est affiché si le micro est autorisé.
 */
export function IndicateurMicro() {
  const [etat, setEtat] = useState<PermissionState | "inconnu">("inconnu");

  useEffect(() => {
    if (!navigator.permissions?.query) return;
    let statut: PermissionStatus | null = null;
    let actif = true;
    const maj = () => statut && actif && setEtat(statut.state);

    navigator.permissions
      .query({ name: "microphone" as PermissionName })
      .then((s) => {
        statut = s;
        maj();
        s.onchange = maj;
      })
      .catch(() => actif && setEtat("inconnu"));

    return () => {
      actif = false;
      if (statut) statut.onchange = null;
    };
  }, []);

  // « inconnu » : navigateur sans API de permissions, on ne peut rien dire, on n'affiche rien.
  if (etat === "granted" || etat === "inconnu") return null;

  return (
    <div
      role="status"
      style={{
        // En haut et sans capter les clics : en bas, il cachait le bouton « Activer le micro » et le témoin d'écoute.
        position: "fixed",
        top: 12,
        left: "50%",
        transform: "translateX(-50%)",
        maxWidth: "calc(100vw - 32px)",
        pointerEvents: "none",
        background: etat === "denied" ? "#b91c1c" : "#b45309",
        color: "#fff",
        padding: "8px 12px",
        borderRadius: 6,
        fontSize: 14,
        zIndex: 9999,
        boxShadow: "0 2px 8px rgba(0,0,0,0.3)",
      }}
    >
      {etat === "denied"
        ? "🎤 Micro bloqué : autorise le micro dans les réglages du navigateur (cadenas dans la barre d'adresse)."
        : "🎤 Micro en attente d'autorisation."}
    </div>
  );
}
