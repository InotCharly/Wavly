import type { AccentTheme, BackgroundTheme, SurfaceStyle, UserPreferences } from "../types";

export interface AccentThemeTokens {
  id: AccentTheme;
  label: string;
  swatchHex: string;
  textClass: string;
  bgClass: string;
  softBgClass: string;
  borderClass: string;
  checkboxClass: string;
}

// Dynamic CSS-variable-backed accent tokens so the Chromatic Color Wheel updates every view smoothly!
export const ACCENT_THEMES: Record<AccentTheme, AccentThemeTokens> = {
  emerald: {
    id: "emerald",
    label: "Esmeralda",
    swatchHex: "#10b981",
    textClass: "wavly-accent-text",
    bgClass: "wavly-accent-bg",
    softBgClass: "wavly-accent-soft",
    borderClass: "wavly-accent-border",
    checkboxClass: "wavly-accent-checkbox",
  },
  amber: {
    id: "amber",
    label: "Ámbar",
    swatchHex: "#f59e0b",
    textClass: "wavly-accent-text",
    bgClass: "wavly-accent-bg",
    softBgClass: "wavly-accent-soft",
    borderClass: "wavly-accent-border",
    checkboxClass: "wavly-accent-checkbox",
  },
  blue: {
    id: "blue",
    label: "Azul",
    swatchHex: "#38bdf8",
    textClass: "wavly-accent-text",
    bgClass: "wavly-accent-bg",
    softBgClass: "wavly-accent-soft",
    borderClass: "wavly-accent-border",
    checkboxClass: "wavly-accent-checkbox",
  },
  rose: {
    id: "rose",
    label: "Rosa",
    swatchHex: "#fb7185",
    textClass: "wavly-accent-text",
    bgClass: "wavly-accent-bg",
    softBgClass: "wavly-accent-soft",
    borderClass: "wavly-accent-border",
    checkboxClass: "wavly-accent-checkbox",
  },
  violet: {
    id: "violet",
    label: "Violeta",
    swatchHex: "#a78bfa",
    textClass: "wavly-accent-text",
    bgClass: "wavly-accent-bg",
    softBgClass: "wavly-accent-soft",
    borderClass: "wavly-accent-border",
    checkboxClass: "wavly-accent-checkbox",
  },
  cyan: {
    id: "cyan",
    label: "Cian",
    swatchHex: "#22d3ee",
    textClass: "wavly-accent-text",
    bgClass: "wavly-accent-bg",
    softBgClass: "wavly-accent-soft",
    borderClass: "wavly-accent-border",
    checkboxClass: "wavly-accent-checkbox",
  },
  white: {
    id: "white",
    label: "Blanco puro",
    swatchHex: "#ffffff",
    textClass: "wavly-accent-text",
    bgClass: "wavly-accent-bg",
    softBgClass: "wavly-accent-soft",
    borderClass: "wavly-accent-border",
    checkboxClass: "wavly-accent-checkbox",
  },
};

export interface SurfaceStyleOption {
  id: SurfaceStyle;
  label: string;
  description: string;
}

export const SURFACE_STYLE_OPTIONS: SurfaceStyleOption[] = [
  {
    id: "liquid_glass",
    label: "Liquid Glass iOS",
    description: "Refracción cristalina y bordes especulares estilo iPhone",
  },
  {
    id: "liquid_tinted",
    label: "Glass + Tintado",
    description: "Cristal líquido teñido dinámicamente con tu color de rueda",
  },
  {
    id: "solid",
    label: "Sólido",
    description: "Superficies mates nítidas con tinte limpio y alto contraste",
  },
  {
    id: "oled",
    label: "OLED Negro Puro",
    description: "Negro absoluto #000 con líneas finas iluminadas por tu color",
  },
];

export interface BackgroundThemeTokens {
  id: BackgroundTheme;
  label: string;
  description: string;
  pageBg: string;
  headerBg: string;
  cardBg: string;
  innerBg: string;
  glowClass: string;
}

export const BACKGROUND_THEMES: Record<BackgroundTheme, BackgroundThemeTokens> = {
  obsidian: {
    id: "obsidian",
    label: "Cristal Obsidiana",
    description: "Liquid Glass oscuro equilibrado",
    pageBg: "wavly-page-bg",
    headerBg: "liquid-glass-header",
    cardBg: "liquid-glass",
    innerBg: "liquid-glass-inner",
    glowClass: "from-emerald-500/15 via-cyan-500/8 to-transparent",
  },
  slate: {
    id: "slate",
    label: "Cristal Pizarra",
    description: "Reflejo frío satinado",
    pageBg: "wavly-page-bg",
    headerBg: "liquid-glass-header",
    cardBg: "liquid-glass",
    innerBg: "liquid-glass-inner",
    glowClass: "from-sky-500/18 via-indigo-500/10 to-transparent",
  },
  oled: {
    id: "oled",
    label: "OLED Cristal",
    description: "Negro profundo con brillo especular",
    pageBg: "wavly-page-bg",
    headerBg: "liquid-glass-header",
    cardBg: "liquid-glass",
    innerBg: "liquid-glass-inner",
    glowClass: "from-white/10 via-neutral-500/5 to-transparent",
  },
  midnight: {
    id: "midnight",
    label: "Cristal Medianoche",
    description: "Azul profundo translúcido",
    pageBg: "wavly-page-bg",
    headerBg: "liquid-glass-header",
    cardBg: "liquid-glass",
    innerBg: "liquid-glass-inner",
    glowClass: "from-blue-500/20 via-violet-500/10 to-transparent",
  },
  wine: {
    id: "wine",
    label: "Cristal Rubí",
    description: "Atmósfera cálida nocturna",
    pageBg: "wavly-page-bg",
    headerBg: "liquid-glass-header",
    cardBg: "liquid-glass",
    innerBg: "liquid-glass-inner",
    glowClass: "from-rose-500/18 via-amber-500/10 to-transparent",
  },
};

export function normalizeHex(hex?: string): string {
  if (!hex) return "#10b981";
  const cleaned = hex.trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    return (
      "#" +
      cleaned
        .split("")
        .map((c) => c + c)
        .join("")
        .toLowerCase()
    );
  }
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return `#${cleaned.toLowerCase()}`;
  }
  return "#10b981";
}

export function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = normalizeHex(hex).slice(1);
  const num = parseInt(clean, 16);
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255,
  };
}

export function hexToRgbTuple(hex: string): string {
  const { r, g, b } = hexToRgb(hex);
  return `${r}, ${g}, ${b}`;
}

export function getContrastTextForHex(hex: string): "#000000" | "#ffffff" {
  const { r, g, b } = hexToRgb(hex);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.62 ? "#000000" : "#ffffff";
}

export function resolveThemeColorHex(prefs: UserPreferences): string {
  if (prefs.customColorHex && /^#?[0-9a-fA-F]{3,6}$/.test(prefs.customColorHex.trim())) {
    return normalizeHex(prefs.customColorHex);
  }
  return ACCENT_THEMES[prefs.accent]?.swatchHex || "#10b981";
}

export const DEFAULT_PREFERENCES: UserPreferences = {
  accent: "emerald",
  background: "obsidian",
  surfaceStyle: "liquid_glass",
  customColorHex: "#10b981",
  tintIntensity: 0.58,
  playerStyle: "cover",
  blurArtworkBackdrop: true,
  showLyrics: true,
  offlineMode: false,
  compactQueue: false,
  showMusicalTheory: true,
  listenerName: "",
  city: "Madrid",
  newsTopics: "música, tecnología, cultura",
  musicTastes: "rock alternativo, synthwave nocturno, indie melancólico",
  djMemoryNotes: "",
};
