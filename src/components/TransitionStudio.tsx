import { Play } from "lucide-react";
import type { Track, TransitionConfig, UserPreferences } from "../types";
import { computeBarsDurationSec } from "../audio/AudioAnalyzer";
import { TRANSITION_MODES } from "../constants/stations";
import { ACCENT_THEMES, BACKGROUND_THEMES } from "../constants/themes";

interface TransitionStudioProps {
  config: TransitionConfig;
  currentTrack: Track | null;
  preferences: UserPreferences;
  onChange: (next: TransitionConfig) => void;
  onPreviewTransition?: () => void;
}

export function TransitionStudio({
  config,
  currentTrack,
  preferences,
  onChange,
  onPreviewTransition,
}: TransitionStudioProps) {
  const activeMode = TRANSITION_MODES.find((m) => m.id === config.mode);
  const referenceBpm = currentTrack?.bpm || 104;
  const computedBarSec = computeBarsDurationSec(referenceBpm, config.bars);
  const accent = ACCENT_THEMES[preferences.accent];
  const bg = BACKGROUND_THEMES[preferences.background];

  const barCountVisual = Math.max(4, Math.min(12, config.bars));
  const waveBars = Array.from({ length: 36 }, (_, idx) => {
    const t = idx / 35;
    let hOut = 50;
    let hIn = 50;

    if (config.mode === "beat_drop") {
      hOut =
        t < 0.72
          ? 34 + Math.abs(Math.sin(idx * 1.15)) * 52
          : Math.max(8, (1 - (t - 0.72) / 0.28) * 58);
      hIn =
        t < 0.72
          ? idx % 4 === 0
            ? 50
            : 16 + Math.abs(Math.cos(idx * 1.3)) * 22
          : 58 + Math.abs(Math.sin(idx * 1.1)) * 38;
    } else if (config.mode === "vinyl_brake") {
      hOut = t < 0.62 ? 62 + Math.sin(idx) * 20 : t < 0.84 ? Math.max(12, (1 - (t - 0.62) / 0.22) * 65) : 6;
      hIn = t < 0.84 ? 6 : 64 + Math.abs(Math.cos(idx * 1.1)) * 30;
    } else if (config.mode === "club_bass") {
      hOut = t < 0.5 ? 58 + Math.sin(idx) * 24 : Math.max(10, (1 - (t - 0.5) / 0.5) * 68);
      hIn = t < 0.5 ? 24 + t * 50 : 60 + Math.abs(Math.sin(idx * 0.9)) * 34;
    } else {
      hOut = Math.max(10, (1 - t * 0.85) * (35 + Math.abs(Math.sin(idx * 0.9)) * 45));
      hIn = Math.max(10, t * (35 + Math.abs(Math.cos(idx * 0.8)) * 45));
    }
    return { hOut, hIn };
  });

  return (
    <div className="space-y-5">
      <div className={`${bg.cardBg} rounded-3xl p-5 sm:p-6 space-y-6`}>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-white font-[family-name:var(--font-display)]">
              Estudio de Mezclas y Transiciones
            </h2>
            <p className="text-xs text-neutral-400 max-w-2xl">
              Se prepara antes de acabar cada tema para mezclar al compás con riser, bass-swap, frenazo de vinilo o eco al BPM. Al cambiar manualmente, suena al instante.
            </p>
          </div>

          <label className="flex items-center gap-2.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={config.overlapOnEnd}
              onChange={(e) =>
                onChange({ ...config, overlapOnEnd: e.target.checked })
              }
              className="sr-only"
            />
            <span
              className={`w-10 h-5 rounded-full transition-colors relative inline-flex items-center ${
                config.overlapOnEnd ? accent.bgClass : "bg-white/15"
              }`}
            >
              <span
                className={`w-3.5 h-3.5 rounded-full bg-white transition-transform ${
                  config.overlapOnEnd ? "translate-x-5.5" : "translate-x-1"
                }`}
              />
            </span>
            <span className="text-xs font-medium text-neutral-200 whitespace-nowrap">
              Mezclar al terminar
            </span>
          </label>
        </div>

        {/* Visual Dual-Waveform Transition Curve Inspector */}
        <div className={`${bg.innerBg} border border-white/[0.08] rounded-xl p-4 space-y-3`}>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-neutral-300 font-medium">
              Curva de mezcla · {activeMode?.label}
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {[4, 6, 8, 12].map((b) => (
                <button
                  key={b}
                  type="button"
                  onClick={() => onChange({ ...config, bars: b })}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-mono transition-colors cursor-pointer ${
                    config.bars === b
                      ? "bg-white text-black font-semibold"
                      : "bg-white/[0.06] text-neutral-300 hover:text-white"
                  }`}
                >
                  {b} barras
                </button>
              ))}
              {onPreviewTransition && (
                <button
                  type="button"
                  onClick={onPreviewTransition}
                  className={`px-3 py-1 rounded-full text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors ${accent.bgClass} text-black`}
                >
                  <Play className="w-3 h-3 fill-current" />
                  <span>Probar efecto</span>
                </button>
              )}
            </div>
          </div>

          <div className="relative rounded-lg bg-black/50 border border-white/[0.06] px-3 py-3 space-y-2 overflow-hidden">
            <div className="absolute inset-0 flex pointer-events-none">
              {Array.from({ length: barCountVisual }).map((_, i) => (
                <div
                  key={i}
                  className="flex-1 border-r border-white/[0.06] last:border-r-0"
                />
              ))}
            </div>

            <div className="relative h-10 flex items-end gap-[2px]">
              {waveBars.map((bar, i) => (
                <div
                  key={`a-${i}`}
                  className="flex-1 rounded-t-sm bg-sky-400/75"
                  style={{ height: `${bar.hOut}%` }}
                />
              ))}
            </div>

            <div className="relative h-10 flex items-start gap-[2px]">
              {waveBars.map((bar, i) => (
                <div
                  key={`b-${i}`}
                  className="flex-1 rounded-b-sm bg-amber-400/80"
                  style={{ height: `${bar.hIn}%` }}
                />
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between text-[11px] text-neutral-400 tabular-nums">
            <span>Pista saliente</span>
            <span className="font-mono text-neutral-300">
              {config.bars} barras · {computedBarSec.toFixed(1)}s @ {referenceBpm} BPM
            </span>
            <span>Pista entrante (desde 0:00)</span>
          </div>
        </div>

        {/* Mode Selector */}
        <div className="space-y-2">
          <span className="text-xs text-neutral-300 block">Estilo de transición</span>
          <div className={`grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-1.5 p-1 ${bg.innerBg} border border-white/[0.08] rounded-xl`}>
            {TRANSITION_MODES.map((mode) => {
              const active = config.mode === mode.id;
              return (
                <button
                  key={mode.id}
                  type="button"
                  onClick={() => onChange({ ...config, mode: mode.id })}
                  className={`px-3 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer text-center ${
                    active
                      ? "bg-white text-black font-semibold"
                      : "text-neutral-300 hover:text-white hover:bg-white/5"
                  }`}
                >
                  {mode.label}
                </button>
              );
            })}
          </div>
          {activeMode && (
            <p className="text-xs text-neutral-400">{activeMode.summary}</p>
          )}
        </div>

        {/* Smart Mode & Infinite Auto-DJ Toggles */}
        <div className="grid grid-cols-1 gap-3">
          <div className={`rounded-xl ${bg.innerBg} border border-white/[0.08] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4`}>
            <div className="space-y-0.5">
              <div className="text-sm font-medium text-white">
                Modo Inteligente por BPM y Escala (Camelot)
              </div>
              <p className="text-xs text-neutral-400">
                Al terminar una canción, elige automáticamente de tu cola la siguiente con BPM y tonalidad más compatible.
              </p>
            </div>

            <label className="flex items-center gap-2.5 cursor-pointer select-none shrink-0">
              <input
                type="checkbox"
                checked={config.smartMix}
                onChange={(e) =>
                  onChange({ ...config, smartMix: e.target.checked })
                }
                className="sr-only"
              />
              <span
                className={`w-10 h-5 rounded-full transition-colors relative inline-flex items-center ${
                  config.smartMix ? accent.bgClass : "bg-white/15"
                }`}
              >
                <span
                  className={`w-3.5 h-3.5 rounded-full bg-white transition-transform ${
                    config.smartMix ? "translate-x-5.5" : "translate-x-1"
                  }`}
                />
              </span>
              <span className="text-xs font-medium text-neutral-200 whitespace-nowrap">
                Armónico
              </span>
            </label>
          </div>

          <div className={`rounded-xl ${bg.innerBg} border border-white/[0.08] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4`}>
            <div className="space-y-0.5">
              <div className="text-sm font-medium text-white">
                Auto-completar cola al acabarse la música
              </div>
              <p className="text-xs text-neutral-400">
                Prepara la siguiente canción antes de que termine la actual para que la sesión nunca se detenga.
              </p>
            </div>

            <label className="flex items-center gap-2.5 cursor-pointer select-none shrink-0">
              <input
                type="checkbox"
                checked={config.autoRefillQueue}
                onChange={(e) =>
                  onChange({ ...config, autoRefillQueue: e.target.checked })
                }
                className="sr-only"
              />
              <span
                className={`w-10 h-5 rounded-full transition-colors relative inline-flex items-center ${
                  config.autoRefillQueue ? accent.bgClass : "bg-white/15"
                }`}
              >
                <span
                  className={`w-3.5 h-3.5 rounded-full bg-white transition-transform ${
                    config.autoRefillQueue ? "translate-x-5.5" : "translate-x-1"
                  }`}
                />
              </span>
              <span className="text-xs font-medium text-neutral-200 whitespace-nowrap">
                Cola infinita
              </span>
            </label>
          </div>
        </div>

        {/* Fine-Tuning Sliders */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-neutral-300">Eco espectral (Paranormal)</span>
              <span className="font-mono text-neutral-200 tabular-nums">
                {Math.round(config.spectralEcho * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={config.spectralEcho}
              onChange={(e) =>
                onChange({ ...config, spectralEcho: parseFloat(e.target.value) })
              }
              className="w-full studio-slider"
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-neutral-300">Brisa suave de dial / transición</span>
              <span className="font-mono text-neutral-200 tabular-nums">
                {Math.round(config.staticIntensity * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={config.staticIntensity}
              onChange={(e) =>
                onChange({
                  ...config,
                  staticIntensity: parseFloat(e.target.value),
                })
              }
              className="w-full studio-slider"
            />
          </div>
        </div>
      </div>
    </div>
  );
}
