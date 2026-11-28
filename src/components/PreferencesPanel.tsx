import { useEffect, useRef, useState } from "react";
import { Clock, Disc3, Palette, RotateCcw, Smartphone, Sparkles, User } from "lucide-react";
import type {
  AccentTheme,
  BackgroundTheme,
  ListeningStats,
  SurfaceStyle,
  UserPreferences,
} from "../types";
import {
  ACCENT_THEMES,
  BACKGROUND_THEMES,
  DEFAULT_PREFERENCES,
  hexToRgb,
  normalizeHex,
  resolveThemeColorHex,
  SURFACE_STYLE_OPTIONS,
} from "../constants/themes";
import { PWAInstallButton } from "./PWAInstallButton";

interface PreferencesPanelProps {
  preferences: UserPreferences;
  stats: ListeningStats;
  onChange: (next: UserPreferences) => void;
}

function rgbToHex(r: number, g: number, b: number): string {
  return (
    "#" +
    [r, g, b]
      .map((n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0"))
      .join("")
  );
}

function hsvToRgb(h: number, s: number, v: number): [number, number, number] {
  const c = v * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = v - c;
  let r1 = 0;
  let g1 = 0;
  let b1 = 0;
  if (h < 60) [r1, g1, b1] = [c, x, 0];
  else if (h < 120) [r1, g1, b1] = [x, c, 0];
  else if (h < 180) [r1, g1, b1] = [0, c, x];
  else if (h < 240) [r1, g1, b1] = [0, x, c];
  else if (h < 300) [r1, g1, b1] = [x, 0, c];
  else [r1, g1, b1] = [c, 0, x];
  return [
    Math.round((r1 + m) * 255),
    Math.round((g1 + m) * 255),
    Math.round((b1 + m) * 255),
  ];
}

function rgbToHsv(r: number, g: number, b: number): { h: number; s: number; v: number } {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === rn) h = 60 * (((gn - bn) / d) % 6);
    else if (max === gn) h = 60 * ((bn - rn) / d + 2);
    else h = 60 * ((rn - gn) / d + 4);
  }
  if (h < 0) h += 360;
  const s = max === 0 ? 0 : d / max;
  return { h, s, v: max };
}

function ColorWheelPicker({
  colorHex,
  onChangeColor,
}: {
  colorHex: string;
  onChangeColor: (hex: string) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const draggingRef = useRef(false);
  const normalized = normalizeHex(colorHex);
  const rgb = hexToRgb(normalized);
  const hsv = rgbToHsv(rgb.r, rgb.g, rgb.b);
  const [brightness, setBrightness] = useState(() => Math.max(0.35, hsv.v || 0.92));

  useEffect(() => {
    const nextHsv = rgbToHsv(rgb.r, rgb.g, rgb.b);
    if (nextHsv.v >= 0.3) {
      setBrightness(nextHsv.v);
    }
  }, [normalized]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const size = 196;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const img = ctx.createImageData(canvas.width, canvas.height);
    const data = img.data;
    const cx = canvas.width / 2;
    const cy = canvas.height / 2;
    const radius = canvas.width / 2 - 2 * dpr;

    for (let y = 0; y < canvas.height; y++) {
      for (let x = 0; x < canvas.width; x++) {
        const dx = x - cx;
        const dy = y - cy;
        const dist = Math.sqrt(dx * dx + dy * dy);
        const idx = (y * canvas.width + x) * 4;
        if (dist <= radius) {
          let angle = (Math.atan2(dy, dx) * 180) / Math.PI;
          if (angle < 0) angle += 360;
          const sat = Math.min(1, dist / radius);
          const [cr, cg, cb] = hsvToRgb(angle, sat, brightness);
          data[idx] = cr;
          data[idx + 1] = cg;
          data[idx + 2] = cb;
          data[idx + 3] = dist > radius - 1.5 ? Math.max(0, Math.round((radius - dist) * 170)) : 255;
        } else {
          data[idx + 3] = 0;
        }
      }
    }
    ctx.putImageData(img, 0, 0);
  }, [brightness]);

  const pickAtClientPoint = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const radius = rect.width / 2 - 2;
    const dx = clientX - cx;
    const dy = clientY - cy;
    let dist = Math.sqrt(dx * dx + dy * dy);
    if (dist > radius) dist = radius;
    let angle = (Math.atan2(dy, dx) * 180) / Math.PI;
    if (angle < 0) angle += 360;
    const sat = Math.max(0, Math.min(1, dist / radius));
    const [r, g, b] = hsvToRgb(angle, sat, brightness);
    onChangeColor(rgbToHex(r, g, b));
  };

  const rad = (hsv.h * Math.PI) / 180;
  const thumbRadiusPct = hsv.s * 47;
  const thumbLeft = 50 + Math.cos(rad) * thumbRadiusPct;
  const thumbTop = 50 + Math.sin(rad) * thumbRadiusPct;

  return (
    <div className="flex flex-col sm:flex-row items-center gap-5">
      <div className="relative w-[196px] h-[196px] shrink-0 select-none">
        <canvas
          ref={canvasRef}
          onPointerDown={(e) => {
            draggingRef.current = true;
            e.currentTarget.setPointerCapture(e.pointerId);
            pickAtClientPoint(e.clientX, e.clientY);
          }}
          onPointerMove={(e) => {
            if (!draggingRef.current) return;
            pickAtClientPoint(e.clientX, e.clientY);
          }}
          onPointerUp={(e) => {
            draggingRef.current = false;
            try {
              e.currentTarget.releasePointerCapture(e.pointerId);
            } catch {
              // ignore
            }
          }}
          onPointerCancel={() => {
            draggingRef.current = false;
          }}
          className="w-[196px] h-[196px] rounded-full cursor-crosshair touch-none shadow-[0_12px_32px_rgba(0,0,0,0.55)] ring-1 ring-white/20"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute w-5 h-5 -ml-2.5 -mt-2.5 rounded-full border-2 border-white shadow-[0_2px_8px_rgba(0,0,0,0.85)]"
          style={{
            left: `${thumbLeft}%`,
            top: `${thumbTop}%`,
            backgroundColor: normalized,
          }}
        />
      </div>

      <div className="flex-1 w-full space-y-3.5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span
              className="w-8 h-8 rounded-xl border border-white/25 shadow-inner shrink-0"
              style={{ backgroundColor: normalized }}
            />
            <div>
              <div className="text-xs font-semibold text-white">Color activo</div>
              <div className="text-[11px] font-mono text-neutral-400 uppercase">{normalized}</div>
            </div>
          </div>

          <label className="px-3 py-1.5 rounded-full bg-white/[0.08] hover:bg-white/[0.15] border border-white/15 text-xs font-medium text-neutral-200 cursor-pointer flex items-center gap-1.5 shrink-0">
            <Palette className="w-3.5 h-3.5" />
            <span>Selector fino</span>
            <input
              type="color"
              value={normalized}
              onChange={(e) => onChangeColor(e.target.value)}
              className="sr-only"
            />
          </label>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="text-neutral-300">Luminosidad de la rueda</span>
            <span className="font-mono text-neutral-400 tabular-nums">
              {Math.round(brightness * 100)}%
            </span>
          </div>
          <input
            type="range"
            min={0.35}
            max={1}
            step={0.01}
            value={brightness}
            onChange={(e) => {
              const nextV = parseFloat(e.target.value);
              setBrightness(nextV);
              const [nr, ng, nb] = hsvToRgb(hsv.h, hsv.s, nextV);
              onChangeColor(rgbToHex(nr, ng, nb));
            }}
            className="w-full studio-slider"
          />
        </div>
      </div>
    </div>
  );
}

function formatListeningDuration(totalSeconds: number): string {
  if (totalSeconds < 60) return `${Math.floor(totalSeconds)} seg`;
  const totalMinutes = Math.floor(totalSeconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes} min`;
  return `${hours} h ${minutes} min`;
}

export function PreferencesPanel({
  preferences,
  stats,
  onChange,
}: PreferencesPanelProps) {
  const accent = ACCENT_THEMES[preferences.accent];
  const bg = BACKGROUND_THEMES[preferences.background];
  const displayName = preferences.listenerName.trim() || "Oyente Wavly";
  const initial = displayName.charAt(0).toUpperCase();

  return (
    <div className="space-y-5">
      {/* User Profile & Listening Hours Card */}
      <div className={`${bg.cardBg} rounded-3xl p-5 sm:p-6 space-y-5`}>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div
              className={`w-14 h-14 rounded-full ${accent.softBgClass} border ${accent.borderClass} flex items-center justify-center text-lg font-bold text-white shrink-0`}
            >
              {preferences.listenerName.trim() ? initial : <User className="w-6 h-6" />}
            </div>
            <div>
              <h2 className="text-base font-semibold text-white font-[family-name:var(--font-display)]">
                {displayName}
              </h2>
              <p className="text-xs text-neutral-400">
                Tu perfil Wavly · {preferences.city || "Madrid"}
              </p>
            </div>
          </div>

          <div className={`px-3 py-1.5 rounded-full ${bg.innerBg} border border-white/[0.08] text-xs text-neutral-300`}>
            {stats.lastStationName || "Sesión libre"}
          </div>
        </div>

        {/* Listening Hours & Activity Stats */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className={`${bg.innerBg} border border-white/[0.08] rounded-xl p-4 space-y-1`}>
            <div className="text-[11px] text-neutral-400 flex items-center gap-1.5">
              <Clock className={`w-3.5 h-3.5 ${accent.textClass}`} />
              <span>Horas escuchadas</span>
            </div>
            <div className="text-xl font-bold text-white font-mono tabular-nums">
              {formatListeningDuration(stats.totalSecondsListened)}
            </div>
          </div>

          <div className={`${bg.innerBg} border border-white/[0.08] rounded-xl p-4 space-y-1`}>
            <div className="text-[11px] text-neutral-400 flex items-center gap-1.5">
              <Disc3 className={`w-3.5 h-3.5 ${accent.textClass}`} />
              <span>Canciones reproducidas</span>
            </div>
            <div className="text-xl font-bold text-white font-mono tabular-nums">
              {stats.tracksPlayedCount}
            </div>
          </div>

          <div className={`${bg.innerBg} border border-white/[0.08] rounded-xl p-4 space-y-1`}>
            <div className="text-[11px] text-neutral-400 flex items-center gap-1.5">
              <Sparkles className={`w-3.5 h-3.5 ${accent.textClass}`} />
              <span>Mezclas completadas</span>
            </div>
            <div className="text-xl font-bold text-white font-mono tabular-nums">
              {stats.mixesCompletedCount}
            </div>
          </div>
        </div>

        {/* Installable App Banner for Android & iPhone */}
        <div className={`${bg.innerBg} rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3`}>
          <div className="flex items-center gap-3 min-w-0">
            <div className={`w-10 h-10 rounded-2xl ${accent.softBgClass} border ${accent.borderClass} flex items-center justify-center shrink-0`}>
              <Smartphone className={`w-4 h-4 ${accent.textClass}`} />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-white">
                App descargable para Android y iPhone
              </div>
              <div className="text-[11px] text-neutral-400">
                Instala Wavly en tu pantalla de inicio para que funcione fluida incluso sin Wi-Fi.
              </div>
            </div>
          </div>
          <PWAInstallButton preferences={preferences} showInstalledBadge />
        </div>
      </div>

      {/* Visual Personalization */}
      <div className={`${bg.cardBg} rounded-3xl p-5 sm:p-6 space-y-6`}>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-white font-[family-name:var(--font-display)]">
              Personalización y Funciones
            </h2>
            <p className="text-xs text-neutral-400">
              Ajusta el estilo de Wavly, la letra sincronizada, el diseño del reproductor y el modo sin conexión.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onChange(DEFAULT_PREFERENCES)}
            className="px-3 py-1.5 rounded-full bg-white/[0.07] hover:bg-white/[0.12] text-xs font-medium text-neutral-300 hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1.5"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Restablecer</span>
          </button>
        </div>

        {/* Surface Style Selector (iPhone Liquid Glass, Glass + Tinted, Solid, OLED) */}
        <div className="space-y-2.5">
          <span className="text-xs font-medium text-neutral-300 block">
            Estilo de apariencia (iPhone Liquid Glass & Modos)
          </span>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {SURFACE_STYLE_OPTIONS.map((opt) => {
              const active = (preferences.surfaceStyle || "liquid_glass") === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() =>
                    onChange({
                      ...preferences,
                      surfaceStyle: opt.id as SurfaceStyle,
                      background: opt.id === "oled" ? "oled" : preferences.background,
                    })
                  }
                  className={`p-3.5 rounded-2xl border text-left transition-colors cursor-pointer space-y-0.5 ${
                    active
                      ? `${accent.borderClass} bg-white/[0.10]`
                      : "border-white/[0.08] bg-black/25 hover:bg-white/[0.04]"
                  }`}
                >
                  <div className="text-xs font-semibold text-white">{opt.label}</div>
                  <div className="text-[11px] text-neutral-400">{opt.description}</div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Chromatic Color Wheel + Quick Swatches + Tint Intensity */}
        <div className={`${bg.innerBg} rounded-2xl p-4 sm:p-5 space-y-4`}>
          <div className="space-y-0.5">
            <span className="text-xs font-semibold text-white block">
              Rueda cromática y tintado global
            </span>
            <p className="text-[11px] text-neutral-400">
              Cambia en tiempo real el color de los cristales, controles, bordes OLED y acentos de toda la app.
            </p>
          </div>

          <ColorWheelPicker
            colorHex={resolveThemeColorHex(preferences)}
            onChangeColor={(hex) =>
              onChange({
                ...preferences,
                customColorHex: hex,
              })
            }
          />

          <div className="space-y-1.5 pt-1">
            <div className="flex items-center justify-between text-xs">
              <span className="text-neutral-300">Intensidad del tintado en paneles</span>
              <span className="font-mono text-neutral-400 tabular-nums">
                {Math.round((preferences.tintIntensity ?? 0.58) * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0.15}
              max={1}
              step={0.05}
              value={preferences.tintIntensity ?? 0.58}
              onChange={(e) =>
                onChange({
                  ...preferences,
                  tintIntensity: parseFloat(e.target.value),
                })
              }
              className="w-full studio-slider"
            />
          </div>

          <div className="space-y-2 pt-1">
            <span className="text-[11px] text-neutral-400 block">Atajos rápidos de color</span>
            <div className="flex flex-wrap gap-2">
              {(Object.keys(ACCENT_THEMES) as AccentTheme[]).map((key) => {
                const item = ACCENT_THEMES[key];
                const active =
                  resolveThemeColorHex(preferences).toLowerCase() === item.swatchHex.toLowerCase();
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() =>
                      onChange({
                        ...preferences,
                        accent: key,
                        customColorHex: item.swatchHex,
                      })
                    }
                    className={`px-3 py-1.5 rounded-full border text-xs font-medium flex items-center gap-2 transition-colors cursor-pointer ${
                      active
                        ? `${item.borderClass} bg-white/[0.12] text-white`
                        : "border-white/[0.1] bg-black/30 text-neutral-300 hover:text-white"
                    }`}
                  >
                    <span
                      className="w-3 h-3 rounded-full shrink-0 border border-white/25"
                      style={{ backgroundColor: item.swatchHex }}
                    />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Background Theme */}
        <div className="space-y-2.5">
          <span className="text-xs font-medium text-neutral-300 block">Matiz del fondo</span>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {(Object.keys(BACKGROUND_THEMES) as BackgroundTheme[]).map((key) => {
              const item = BACKGROUND_THEMES[key];
              const active = preferences.background === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => onChange({ ...preferences, background: key })}
                  className={`p-3.5 rounded-xl border text-left transition-colors cursor-pointer space-y-0.5 ${
                    active
                      ? `${accent.borderClass} bg-white/[0.08]`
                      : "border-white/[0.08] bg-black/25 hover:bg-white/[0.04]"
                  }`}
                >
                  <div className="text-xs font-semibold text-white">{item.label}</div>
                  <div className="text-[11px] text-neutral-400">{item.description}</div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Player Visual Style */}
        <div className="space-y-2.5">
          <span className="text-xs font-medium text-neutral-300 block">
            Estilo visual del reproductor
          </span>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {(
              [
                ["cover", "Portada Clásica", "Carátula cuadrada estilo Spotify / Apple Music"],
                ["vinyl", "Vinilo Giratorio", "Disco animado con etiqueta central de portada"],
                ["immersive", "Inmersiva", "Resplandor ambiental intenso de portada"],
              ] as const
            ).map(([styleId, label, desc]) => {
              const active = (preferences.playerStyle || "cover") === styleId;
              return (
                <button
                  key={styleId}
                  type="button"
                  onClick={() => onChange({ ...preferences, playerStyle: styleId })}
                  className={`p-3.5 rounded-xl border text-left transition-colors cursor-pointer space-y-0.5 ${
                    active
                      ? `${accent.borderClass} bg-white/[0.08]`
                      : "border-white/[0.08] bg-black/25 hover:bg-white/[0.04]"
                  }`}
                >
                  <div className="text-xs font-semibold text-white">{label}</div>
                  <div className="text-[11px] text-neutral-400">{desc}</div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Toggles */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-1">
          <label className={`${bg.innerBg} border border-white/[0.08] rounded-xl p-4 flex items-center justify-between gap-3 cursor-pointer`}>
            <div>
              <div className="text-xs font-medium text-white">Mostrar letra de canciones</div>
              <div className="text-[11px] text-neutral-400 mt-0.5">
                Letra sincronizada en vivo dentro del reproductor.
              </div>
            </div>
            <input
              type="checkbox"
              checked={preferences.showLyrics}
              onChange={(e) =>
                onChange({ ...preferences, showLyrics: e.target.checked })
              }
              className={`${accent.checkboxClass} w-4 h-4 rounded shrink-0`}
            />
          </label>

          <label className={`${bg.innerBg} border border-white/[0.08] rounded-xl p-4 flex items-center justify-between gap-3 cursor-pointer`}>
            <div>
              <div className="text-xs font-medium text-white">Modo Sin Conexión</div>
              <div className="text-[11px] text-neutral-400 mt-0.5">
                Prioriza canciones descargadas para sonar sin internet.
              </div>
            </div>
            <input
              type="checkbox"
              checked={preferences.offlineMode}
              onChange={(e) =>
                onChange({ ...preferences, offlineMode: e.target.checked })
              }
              className={`${accent.checkboxClass} w-4 h-4 rounded shrink-0`}
            />
          </label>

          <label className={`${bg.innerBg} border border-white/[0.08] rounded-xl p-4 flex items-center justify-between gap-3 cursor-pointer`}>
            <div>
              <div className="text-xs font-medium text-white">Fondo difuminado de portada</div>
              <div className="text-[11px] text-neutral-400 mt-0.5">
                Ilumina el reproductor con los colores de cada canción.
              </div>
            </div>
            <input
              type="checkbox"
              checked={preferences.blurArtworkBackdrop}
              onChange={(e) =>
                onChange({ ...preferences, blurArtworkBackdrop: e.target.checked })
              }
              className={`${accent.checkboxClass} w-4 h-4 rounded shrink-0`}
            />
          </label>

          <label className={`${bg.innerBg} border border-white/[0.08] rounded-xl p-4 flex items-center justify-between gap-3 cursor-pointer`}>
            <div>
              <div className="text-xs font-medium text-white">Cola compacta</div>
              <div className="text-[11px] text-neutral-400 mt-0.5">
                Muestra más canciones a la vez con filas ajustadas.
              </div>
            </div>
            <input
              type="checkbox"
              checked={preferences.compactQueue}
              onChange={(e) =>
                onChange({ ...preferences, compactQueue: e.target.checked })
              }
              className={`${accent.checkboxClass} w-4 h-4 rounded shrink-0`}
            />
          </label>

          <label className={`${bg.innerBg} border border-white/[0.08] rounded-xl p-4 flex items-center justify-between gap-3 cursor-pointer sm:col-span-2`}>
            <div>
              <div className="text-xs font-medium text-white">Mostrar BPM y escala Camelot</div>
              <div className="text-[11px] text-neutral-400 mt-0.5">
                Muestra u oculta el BPM y tonalidad junto a cada canción.
              </div>
            </div>
            <input
              type="checkbox"
              checked={preferences.showMusicalTheory}
              onChange={(e) =>
                onChange({ ...preferences, showMusicalTheory: e.target.checked })
              }
              className={`${accent.checkboxClass} w-4 h-4 rounded shrink-0`}
            />
          </label>
        </div>
      </div>

      {/* Real-World Data & DJ Long-Term Memory */}
      <div className={`${bg.cardBg} border border-white/[0.08] rounded-2xl p-6 space-y-5`}>
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-white font-[family-name:var(--font-display)]">
            Datos reales y memoria del locutor
          </h2>
          <p className="text-xs text-neutral-400">
            El locutor usará tu ciudad para clima y noticias reales, además de recordar tus gustos y datos personales.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label className="text-xs text-neutral-300 block">
              Tu nombre o apodo
            </label>
            <input
              type="text"
              value={preferences.listenerName}
              onChange={(e) =>
                onChange({ ...preferences, listenerName: e.target.value })
              }
              placeholder="Ej. Carlos"
              className={`w-full px-3.5 py-2.5 rounded-xl ${bg.innerBg} border border-white/10 text-sm text-white focus:outline-none focus:border-white/35`}
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs text-neutral-300 block">
              Ciudad para el clima y noticias reales
            </label>
            <input
              type="text"
              value={preferences.city}
              onChange={(e) =>
                onChange({ ...preferences, city: e.target.value })
              }
              placeholder="Ej. San Juan, Santo Domingo, Madrid..."
              className={`w-full px-3.5 py-2.5 rounded-xl ${bg.innerBg} border border-white/10 text-sm text-white focus:outline-none focus:border-white/35`}
            />
          </div>

          <div className="sm:col-span-2 space-y-1.5">
            <label className="text-xs text-neutral-300 block">
              Tus gustos musicales
            </label>
            <input
              type="text"
              value={preferences.musicTastes}
              onChange={(e) =>
                onChange({ ...preferences, musicTastes: e.target.value })
              }
              placeholder="Ej. Bad Bunny, reguetón, bachata, Radiohead, synthwave"
              className={`w-full px-3.5 py-2.5 rounded-xl ${bg.innerBg} border border-white/10 text-sm text-white focus:outline-none focus:border-white/35`}
            />
          </div>

          <div className="sm:col-span-2 space-y-1.5">
            <label className="text-xs text-neutral-300 block">
              Temas de noticias reales que prefieres escuchar
            </label>
            <input
              type="text"
              value={preferences.newsTopics}
              onChange={(e) =>
                onChange({ ...preferences, newsTopics: e.target.value })
              }
              placeholder="Ej. música, videojuegos, tecnología, cine"
              className={`w-full px-3.5 py-2.5 rounded-xl ${bg.innerBg} border border-white/10 text-sm text-white focus:outline-none focus:border-white/35`}
            />
          </div>

          <div className="sm:col-span-2 space-y-1.5">
            <label className="text-xs text-neutral-300 block">
              Memoria permanente del locutor
            </label>
            <textarea
              rows={3}
              value={preferences.djMemoryNotes}
              onChange={(e) =>
                onChange({ ...preferences, djMemoryNotes: e.target.value })
              }
              placeholder="Ej. Voy manejando de noche; me encanta el perreo clásico y la bachata."
              className={`w-full px-3.5 py-2.5 rounded-xl ${bg.innerBg} border border-white/10 text-sm text-white focus:outline-none focus:border-white/35 resize-none`}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
