/**
 * Service Worker Élisée
 *
 * À placer dans : public/sw.js
 *
 * Ce service worker fait tourner les minuteurs en arrière-plan.
 * Les timers sonnent même si l'onglet est fermé ou en arrière-plan.
 *
 * Mécanisme :
 * - Les timers sont stockés avec leur timestamp d'échéance absolu
 * - Un setInterval vérifie toutes les 5 secondes
 * - Si l'onglet est ouvert : postMessage → la page fait parler Élisée
 * - Si l'onglet est fermé : notification navigateur uniquement
 */

/* eslint-disable no-undef */
"use strict";

// Map id → { endTime: number (ms epoch), message: string }
const pendingTimers = new Map();

// Vérification toutes les 5 secondes
setInterval(() => {
  const now = Date.now();
  for (const [id, { endTime, message }] of pendingTimers.entries()) {
    if (now >= endTime) {
      pendingTimers.delete(id);

      // Notification navigateur
      self.registration.showNotification("Élisée", {
        body: message,
        icon: "/favicon.ico",
        badge: "/favicon.ico",
        vibrate: [200, 100, 200],
        requireInteraction: false,
      });

      // Synthèse vocale via la page si elle est ouverte
      self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
        clients.forEach((client) =>
          client.postMessage({ type: "ELISEE_SPEAK", message })
        );
      });
    }
  }
}, 5000);

// Messages depuis la page principale
self.addEventListener("message", (event) => {
  const data = event.data;
  if (!data || !data.type) return;

  if (data.type === "ELISEE_SET_TIMER") {
    pendingTimers.set(data.id, { endTime: data.endTime, message: data.message });
  }

  if (data.type === "ELISEE_CANCEL_TIMER") {
    pendingTimers.delete(data.id);
  }

  if (data.type === "ELISEE_LIST_TIMERS") {
    const now = Date.now();
    const list = Array.from(pendingTimers.entries()).map(([id, { endTime, message }]) => ({
      id,
      message,
      restant_secondes: Math.max(0, Math.round((endTime - now) / 1000)),
    }));
    if (event.source) {
      event.source.postMessage({ type: "ELISEE_TIMER_LIST", timers: list });
    }
  }
});

// Clic sur une notification → ouvrir ou focus l'onglet
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((clients) => {
        if (clients.length > 0) {
          return clients[0].focus();
        }
        return self.clients.openWindow("/");
      })
  );
});

// Installation silencieuse
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});
