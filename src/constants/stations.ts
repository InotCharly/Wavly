import type { DjAccentCountry, TrackSource, TransitionMode } from "../types";

export const TRANSITION_MODES: Array<{
  id: TransitionMode;
  label: string;
  summary: string;
}> = [
  {
    id: "beat_drop",
    label: "Drop Rítmico (EoO / Mix)",
    summary:
      "Cuela percusiones y cortes rítmicos de la siguiente canción al compás, sube la tensión con riser y suelta el drop de graves justo al golpe.",
  },
  {
    id: "club_bass",
    label: "Bass-Swap Pro",
    summary:
      "Intercambio quirúrgico de graves en el compás exacto + cola de eco al BPM para que los bombos nunca choquen.",
  },
  {
    id: "smart_6bar",
    label: "Armónica + Eco BPM",
    summary:
      "Empareja BPM y escala Camelot, mezcla en curva S de potencia constante y despide la pista con eco sincronizado.",
  },
  {
    id: "vinyl_brake",
    label: "Frenazo Vinilo + Drop",
    summary:
      "Frena la canción saliente como plato de vinilo en el último compás y dispara el arranque limpio del siguiente tema.",
  },
  {
    id: "paranormal",
    label: "Paranormal (Espectral)",
    summary:
      "Barrido resonante nocturno, eco etéreo y filtro envolvente mientras la siguiente pista emerge desde el fondo.",
  },
  {
    id: "radio_fm",
    label: "Dial Radio FM",
    summary:
      "Brisa suave de sintonización analógica de dial FM y entrada fluida del locutor y la nueva canción.",
  },
  {
    id: "classic",
    label: "Suave",
    summary:
      "Fundido cruzado de potencia constante en los últimos segundos de la pista.",
  },
];

export const ACCENT_COUNTRY_OPTIONS: Array<{
  id: DjAccentCountry;
  label: string;
  hint: string;
}> = [
  { id: "neutral", label: "Español Neutro", hint: "Claro, sin modismos regionales" },
  { id: "pr", label: "Puerto Rico / Caribe", hint: "Urbano, reguetón, Cocoteo FM" },
  { id: "do", label: "República Dominicana", hint: "Cálido, sabor latino y bachata" },
  { id: "co", label: "Colombia", hint: "Agradable, fluido y expresivo" },
  { id: "mx", label: "México", hint: "Cercano, ágil y natural" },
  { id: "ar", label: "Argentina", hint: "Porteño nocturno y rock" },
  { id: "es", label: "España", hint: "Castellano peninsular" },
  { id: "cl", label: "Chile", hint: "Austral y relajado" },
];

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

export function sourceLabel(source: TrackSource): string {
  switch (source) {
    case "youtube":
      return "YouTube";
    case "spotify":
      return "Spotify";
    case "local":
      return "Archivo local";
  }
}
