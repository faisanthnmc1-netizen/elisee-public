/**
 * Élisée — détecteur d'énergie (RMS) pour le barge-in automatique.
 * Calcule le RMS sur des fenêtres de 20 ms et prévient le thread principal :
 *   { type: "voix", t, rms }    à chaque fenêtre au-dessus du seuil
 *   { type: "silence", t }      une fois, quand l'énergie repasse sous le seuil
 * Le seuil se règle via processorOptions.seuil ou port.postMessage({ seuil }).
 * Aucune dépendance.
 */
class VadRmsProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const o = (options && options.processorOptions) || {};
    this.seuil = typeof o.seuil === "number" ? o.seuil : 0.02;
    this.taille = Math.max(1, Math.round(sampleRate * 0.02)); // 20 ms
    this.somme = 0;
    this.compte = 0;
    this.auDessus = false;
    this.port.onmessage = (e) => {
      if (e.data && typeof e.data.seuil === "number") this.seuil = e.data.seuil;
    };
  }

  process(inputs) {
    const canal = inputs[0] && inputs[0][0];
    if (!canal) return true;
    for (let i = 0; i < canal.length; i++) {
      this.somme += canal[i] * canal[i];
      if (++this.compte >= this.taille) {
        const rms = Math.sqrt(this.somme / this.compte);
        this.somme = 0;
        this.compte = 0;
        if (rms > this.seuil) {
          this.auDessus = true;
          this.port.postMessage({ type: "voix", t: currentTime, rms });
        } else if (this.auDessus) {
          this.auDessus = false;
          this.port.postMessage({ type: "silence", t: currentTime });
        }
      }
    }
    return true;
  }
}

registerProcessor("vad-rms", VadRmsProcessor);
