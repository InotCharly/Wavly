import { useState } from "react";
import {
  BookmarkPlus,
  Eraser,
  ImagePlus,
  Loader2,
  Mic,
  Music,
  Radio,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import type {
  DjAccentCountry,
  DjConfig,
  DjFrequency,
  DjSfxPack,
  GeminiVoiceName,
  SavedDjProfile,
  UserPreferences,
} from "../types";
import {
  createBlankDjConfig,
  DJ_PERSONAS,
  DJ_SFX_PACK_OPTIONS,
  PRESET_COVER_GALLERY,
} from "../constants/presets";
import { ACCENT_COUNTRY_OPTIONS } from "../constants/stations";
import { ACCENT_THEMES, BACKGROUND_THEMES } from "../constants/themes";
import { saveCustomSfxFile } from "../storage/OfflineStore";

interface DjBoothPanelProps {
  config: DjConfig;
  onChange: (next: DjConfig) => void;
  preferences: UserPreferences;
  onOpenPreferences: () => void;
  djStatus: "idle" | "generating" | "speaking";
  djTranscript: string;
  djError: string | null;
  onPreviewVoice: () => void;
  onPreviewSfx?: () => void;
  onSpeakNow: () => void;
  onStopSpeaking: () => void;
  hasActiveTrack: boolean;
  savedDjs: SavedDjProfile[];
  onSaveDjProfile: (name: string) => void;
  onLoadDjProfile: (profile: SavedDjProfile) => void;
  onDeleteDjProfile: (id: string) => void;
  onSaveAsRadioStation?: (config: DjConfig) => void;
}

async function resizeCoverFileToDataUrl(file: File): Promise<string> {
  return await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("No se pudo leer la imagen."));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Formato de imagen no compatible."));
      img.onload = () => {
        const size = 360;
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(String(reader.result || ""));
          return;
        }
        const scale = Math.max(size / img.width, size / img.height);
        const w = img.width * scale;
        const h = img.height * scale;
        ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
        resolve(canvas.toDataURL("image/jpeg", 0.82));
      };
      img.src = String(reader.result || "");
    };
    reader.readAsDataURL(file);
  });
}

const VOICE_OPTIONS: Array<{ value: GeminiVoiceName; label: string }> = [
  { value: "Charon", label: "Gonzalo · Profunda y melancólica" },
  { value: "Fenrir", label: "Alonso · Radio nocturna neutra" },
  { value: "Kore", label: "Dalia · Femenina expresiva" },
  { value: "Puck", label: "Jorge · Masculina ágil" },
  { value: "Zephyr", label: "Paloma · Cálida y cercana" },
  { value: "Tomas", label: "Tomás · Cálida y natural" },
  { value: "Elena", label: "Elena · Suave e íntima" },
  { value: "Andrew", label: "Andrew · Bilingüe español/inglés" },
  { value: "Ava", label: "Ava · Femenina bilingüe" },
  { value: "Brian", label: "Brian · Grave bilingüe" },
];

const FREQUENCY_OPTIONS: Array<{ value: DjFrequency; label: string }> = [
  { value: "every", label: "Cada canción" },
  { value: "every_2", label: "Cada 2 canciones" },
  { value: "every_3", label: "Cada 3 canciones" },
  { value: "random", label: "De vez en cuando" },
];

export function DjBoothPanel({
  config,
  onChange,
  preferences,
  onOpenPreferences,
  djStatus,
  djTranscript,
  djError,
  onPreviewVoice,
  onPreviewSfx,
  onSpeakNow,
  onStopSpeaking,
  hasActiveTrack,
  savedDjs,
  onSaveDjProfile,
  onLoadDjProfile,
  onDeleteDjProfile,
  onSaveAsRadioStation,
}: DjBoothPanelProps) {
  const [saveName, setSaveName] = useState("");
  const [savedStationMsg, setSavedStationMsg] = useState<string | null>(null);
  const [sfxStatusMsg, setSfxStatusMsg] = useState<string | null>(null);
  const accent = ACCENT_THEMES[preferences.accent];
  const bg = BACKGROUND_THEMES[preferences.background];

  const handleSave = () => {
    const label =
      saveName.trim() ||
      `${config.djName || "Locutor"} · ${config.stationName || "Radio Personalizada"}`;
    onSaveDjProfile(label);
    setSaveName("");
  };

  return (
    <div className="space-y-5">
      {/* Selectable DJ Personas (including Lukas Sins) + Saved DJs */}
      <div className={`${bg.cardBg} rounded-3xl p-5 sm:p-6 space-y-5`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-white font-[family-name:var(--font-display)]">
              Locutores y estilos de voz
            </h2>
            <p className="text-xs text-neutral-400">
              Elige una personalidad base como Lukas Sins, crea una radio en blanco desde cero o guárdala en tu Feed.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              onChange(createBlankDjConfig());
              setSavedStationMsg(null);
            }}
            className="liquid-btn px-3.5 py-2 rounded-full bg-white/[0.08] hover:bg-white/[0.15] border border-white/15 text-xs font-medium text-white flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            <Eraser className="w-3.5 h-3.5" />
            <span>Radio en blanco</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {DJ_PERSONAS.map((persona) => {
            const active =
              config.djName.toLowerCase() ===
              (persona.config.djName || "").toLowerCase();
            return (
              <button
                key={persona.id}
                type="button"
                onClick={() => onChange({ ...config, ...persona.config })}
                className={`p-3.5 rounded-xl border text-left transition-colors cursor-pointer space-y-0.5 ${
                  active
                    ? `${accent.borderClass} bg-white/[0.08]`
                    : `${bg.innerBg} border-white/[0.08] hover:border-white/20`
                }`}
              >
                <div className="text-xs font-semibold text-white">
                  {persona.label}
                </div>
                <div className="text-[11px] text-neutral-400">
                  {persona.tagline}
                </div>
              </button>
            );
          })}
        </div>

        {/* Save & Load Custom DJs */}
        <div className={`${bg.innerBg} border border-white/[0.08] rounded-xl p-4 space-y-3`}>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={saveName}
              onChange={(e) => setSaveName(e.target.value)}
              placeholder={`Guardar locutor actual (ej. ${config.djName})...`}
              className="flex-1 min-w-[180px] px-3.5 py-2 rounded-full bg-black/40 border border-white/10 text-xs text-white placeholder:text-neutral-500 focus:outline-none focus:border-white/35"
            />
            <button
              type="button"
              onClick={handleSave}
              className="liquid-btn px-4 py-2 rounded-full bg-white text-black hover:bg-neutral-200 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1.5"
            >
              <BookmarkPlus className="w-3.5 h-3.5" />
              <span>Guardar locutor</span>
            </button>
            {onSaveAsRadioStation && (
              <button
                type="button"
                onClick={() => {
                  onSaveAsRadioStation(config);
                  setSavedStationMsg(
                    `Emisora «${config.stationName.trim() || "Mi Radio Personalizada"}» guardada en Feed → Radios FM.`
                  );
                }}
                className={`liquid-btn px-4 py-2 rounded-full border ${accent.borderClass} ${accent.softBgClass} ${accent.textClass} text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1.5`}
              >
                <Radio className="w-3.5 h-3.5" />
                <span>Guardar Radio en Feed</span>
              </button>
            )}
          </div>

          {savedStationMsg && (
            <p className={`text-xs font-medium ${accent.textClass}`}>{savedStationMsg}</p>
          )}

          {savedDjs.length > 0 && (
            <div className="flex flex-wrap gap-2 pt-1">
              {savedDjs.map((item) => (
                <div
                  key={item.id}
                  className="inline-flex items-center gap-1.5 pl-3 pr-1.5 py-1 rounded-full bg-white/[0.07] border border-white/10 text-xs"
                >
                  <button
                    type="button"
                    onClick={() => onLoadDjProfile(item)}
                    className="text-neutral-200 hover:text-white font-medium cursor-pointer"
                  >
                    {item.name}
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteDjProfile(item.id)}
                    aria-label={`Eliminar ${item.name}`}
                    className="p-1 rounded-full hover:bg-red-500/20 text-neutral-400 hover:text-red-300 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Main Custom DJ Editor */}
      <div className={`${bg.cardBg} rounded-3xl p-5 sm:p-6 space-y-6`}>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-white font-[family-name:var(--font-display)]">
              Cabina del Locutor
            </h2>
            <p className="text-xs text-neutral-400">
              Actuación expresiva viva con respaldo neural automático infinito para que nunca falle ni tire error.
            </p>
          </div>

          <div className="flex items-center gap-3">
            <label className="flex items-center gap-2.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={config.enabled}
                onChange={(e) =>
                  onChange({ ...config, enabled: e.target.checked })
                }
                className="sr-only"
              />
              <span
                className={`w-10 h-5 rounded-full transition-colors relative inline-flex items-center ${
                  config.enabled ? accent.bgClass : "bg-white/15"
                }`}
              >
                <span
                  className={`w-3.5 h-3.5 rounded-full bg-white transition-transform ${
                    config.enabled ? "translate-x-5.5" : "translate-x-1"
                  }`}
                />
              </span>
              <span className="text-xs font-medium text-neutral-200 whitespace-nowrap">
                Modo Radio FM
              </span>
            </label>

            {djStatus === "speaking" ? (
              <button
                type="button"
                onClick={onStopSpeaking}
                className="px-4 py-2 rounded-full bg-red-500/20 hover:bg-red-500/30 border border-red-500/40 text-xs font-semibold text-red-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1.5"
              >
                <VolumeX className="w-3.5 h-3.5" />
                <span>Detener voz</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={!hasActiveTrack || djStatus === "generating"}
                onClick={onSpeakNow}
                className="px-4 py-2 rounded-full bg-white hover:bg-neutral-200 disabled:opacity-40 text-xs font-semibold text-black transition-colors whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1.5"
              >
                {djStatus === "generating" ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Mic className="w-3.5 h-3.5" />
                )}
                <span>
                  {djStatus === "generating" ? "Generando..." : "Hablar ahora"}
                </span>
              </button>
            )}
          </div>
        </div>

        {/* Voice Preview & Live Output Box */}
        <div className={`rounded-xl ${bg.innerBg} border border-white/[0.08] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4`}>
          <div className="space-y-1 min-w-0 flex-1">
            <div className="text-xs font-medium text-neutral-300">
              {djStatus === "speaking"
                ? "Hablando ahora"
                : djStatus === "generating"
                ? "Sintetizando voz limpia..."
                : "Cabina lista"}
            </div>
            {djError ? (
              <p className="text-xs text-red-300">{djError}</p>
            ) : djTranscript ? (
              <p className="text-xs text-neutral-300 leading-relaxed whitespace-pre-line">
                {djTranscript}
              </p>
            ) : (
              <p className="text-xs text-neutral-500">
                Pulsa «Probar voz» para escuchar el acento neutro y la claridad de estudio antes de empezar.
              </p>
            )}
          </div>

          <button
            type="button"
            disabled={djStatus === "generating"}
            onClick={onPreviewVoice}
            className="px-4 py-2 rounded-full bg-white/10 hover:bg-white/15 disabled:opacity-40 text-xs font-semibold text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-2"
          >
            {djStatus === "generating" ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Volume2 className="w-3.5 h-3.5" />
            )}
            <span>Probar voz</span>
          </button>
        </div>

        {/* Voice Engine Selector: Alive Hybrid vs 100% Unlimited */}
        <div className="space-y-2">
          <span className="text-xs text-neutral-300 block">Motor de voz del locutor</span>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => onChange({ ...config, voiceEngine: "hybrid" })}
              className={`p-3.5 rounded-xl border text-left transition-colors cursor-pointer space-y-0.5 ${
                (config.voiceEngine || "hybrid") === "hybrid"
                  ? `${accent.borderClass} bg-white/[0.08]`
                  : `${bg.innerBg} border-white/[0.08] hover:border-white/20`
              }`}
            >
              <div className="text-xs font-semibold text-white">
                Voz viva + respaldo infinito (Recomendado)
              </div>
              <div className="text-[11px] text-neutral-400">
                Usa actuación viva y real cuando hay cuota; si se acaban los tokens cambia al instante a voz neural sin errores.
              </div>
            </button>

            <button
              type="button"
              onClick={() => onChange({ ...config, voiceEngine: "unlimited" })}
              className={`p-3.5 rounded-xl border text-left transition-colors cursor-pointer space-y-0.5 ${
                config.voiceEngine === "unlimited"
                  ? `${accent.borderClass} bg-white/[0.08]`
                  : `${bg.innerBg} border-white/[0.08] hover:border-white/20`
              }`}
            >
              <div className="text-xs font-semibold text-white">
                100% Ilimitado sin tokens
              </div>
              <div className="text-[11px] text-neutral-400">
                Voz neural dramática por pausas y matices directamente sin gastar cuota ni esperar.
              </div>
            </button>
          </div>
        </div>

        {/* Format Switcher: Solo or Duo */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-2">
            <span className="text-xs text-neutral-300 block">Formato</span>
            <div className={`flex gap-1.5 p-1 ${bg.innerBg} border border-white/[0.08] rounded-xl`}>
              <button
                type="button"
                onClick={() => onChange({ ...config, format: "solo" })}
                className={`flex-1 px-3 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  config.format === "solo"
                    ? "bg-white text-black font-semibold"
                    : "text-neutral-300 hover:text-white"
                }`}
              >
                1 Locutor
              </button>
              <button
                type="button"
                onClick={() => onChange({ ...config, format: "duo" })}
                className={`flex-1 px-3 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  config.format === "duo"
                    ? "bg-white text-black font-semibold"
                    : "text-neutral-300 hover:text-white"
                }`}
              >
                Dúo (2 voces)
              </button>
            </div>
          </div>

          <div className="space-y-2">
            <span className="text-xs text-neutral-300 block">Idioma</span>
            <div className={`flex gap-1.5 p-1 ${bg.innerBg} border border-white/[0.08] rounded-xl`}>
              <button
                type="button"
                onClick={() => onChange({ ...config, language: "es" })}
                className={`flex-1 px-3 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  config.language === "es"
                    ? "bg-white text-black font-semibold"
                    : "text-neutral-300 hover:text-white"
                }`}
              >
                Español
              </button>
              <button
                type="button"
                onClick={() => onChange({ ...config, language: "en" })}
                className={`flex-1 px-3 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  config.language === "en"
                    ? "bg-white text-black font-semibold"
                    : "text-neutral-300 hover:text-white"
                }`}
              >
                Inglés
              </button>
            </div>
          </div>
        </div>

        {/* Country Accent Selector */}
        {config.language !== "en" && (
          <div className="space-y-2">
            <span className="text-xs text-neutral-300 block">
              Acento y país del locutor
            </span>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {ACCENT_COUNTRY_OPTIONS.map((opt) => {
                const active = (config.accentCountry || "neutral") === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() =>
                      onChange({
                        ...config,
                        accentCountry: opt.id as DjAccentCountry,
                      })
                    }
                    className={`p-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                      active
                        ? `${accent.borderClass} bg-white/[0.08]`
                        : `${bg.innerBg} border-white/[0.08] hover:border-white/20`
                    }`}
                  >
                    <div className="text-xs font-semibold text-white truncate">
                      {opt.label}
                    </div>
                    <div className="text-[10px] text-neutral-400 truncate mt-0.5">
                      {opt.hint}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Host Identity & Voices */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label className="text-xs text-neutral-300 block">
              Nombre de tu emisora
            </label>
            <input
              type="text"
              value={config.stationName}
              onChange={(e) =>
                onChange({ ...config, stationName: e.target.value })
              }
              placeholder="Ej. Frecuencia Rota 99.9"
              className={`w-full px-3.5 py-2.5 rounded-xl ${bg.innerBg} border border-white/10 text-sm text-white focus:outline-none focus:border-white/35`}
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs text-neutral-300 block">
              Nombre del locutor principal
            </label>
            <input
              type="text"
              value={config.djName}
              onChange={(e) => onChange({ ...config, djName: e.target.value })}
              placeholder="Ej. Lukas Sins"
              className={`w-full px-3.5 py-2.5 rounded-xl ${bg.innerBg} border border-white/10 text-sm text-white focus:outline-none focus:border-white/35`}
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs text-neutral-300 block">
              Voz del locutor principal
            </label>
            <select
              value={config.voiceName}
              onChange={(e) =>
                onChange({
                  ...config,
                  voiceName: e.target.value as GeminiVoiceName,
                })
              }
              className={`w-full px-3.5 py-2.5 rounded-xl ${bg.innerBg} border border-white/10 text-sm text-white focus:outline-none focus:border-white/35`}
            >
              {VOICE_OPTIONS.map((v) => (
                <option key={v.value} value={v.value}>
                  {v.label}
                </option>
              ))}
            </select>
          </div>

          {config.format === "duo" && (
            <>
              <div className="space-y-1.5">
                <label className="text-xs text-neutral-300 block">
                  Nombre del co-locutor
                </label>
                <input
                  type="text"
                  value={config.coHostName}
                  onChange={(e) =>
                    onChange({ ...config, coHostName: e.target.value })
                  }
                  placeholder="Ej. Sofía"
                  className={`w-full px-3.5 py-2.5 rounded-xl ${bg.innerBg} border border-white/10 text-sm text-white focus:outline-none focus:border-white/35`}
                />
              </div>

              <div className="space-y-1.5 md:col-span-2">
                <label className="text-xs text-neutral-300 block">
                  Voz del co-locutor
                </label>
                <select
                  value={config.coHostVoiceName}
                  onChange={(e) =>
                    onChange({
                      ...config,
                      coHostVoiceName: e.target.value as GeminiVoiceName,
                    })
                  }
                  className={`w-full px-3.5 py-2.5 rounded-xl ${bg.innerBg} border border-white/10 text-sm text-white focus:outline-none focus:border-white/35`}
                >
                  {VOICE_OPTIONS.map((v) => (
                    <option key={v.value} value={v.value}>
                      {v.label}
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}

          <div className="md:col-span-2 space-y-1.5">
            <label className="text-xs text-neutral-300 block">
              Personalidad, estado emocional y temas
            </label>
            <textarea
              rows={3}
              value={config.personalityPrompt}
              onChange={(e) =>
                onChange({ ...config, personalityPrompt: e.target.value })
              }
              placeholder="Describe cómo habla tu locutor (ej. roto por dentro, melancólico, cercano...) y de qué habla entre canciones..."
              className={`w-full px-3.5 py-2.5 rounded-xl ${bg.innerBg} border border-white/10 text-sm text-white focus:outline-none focus:border-white/35 resize-none`}
            />
          </div>
        </div>

        {/* Portada de la emisora */}
        <div className={`${bg.innerBg} rounded-2xl p-4 space-y-3`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-white">Portada de tu emisora</div>
              <div className="text-[11px] text-neutral-400">
                Sube tu propia imagen o elige una carátula antes de guardar la radio en el Feed.
              </div>
            </div>
            {config.stationCoverUrl && (
              <button
                type="button"
                onClick={() => onChange({ ...config, stationCoverUrl: "" })}
                className="px-2.5 py-1 rounded-full bg-white/[0.08] hover:bg-white/[0.15] text-[11px] text-neutral-300 cursor-pointer flex items-center gap-1"
              >
                <X className="w-3 h-3" />
                <span>Quitar portada</span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="w-16 h-16 rounded-2xl overflow-hidden bg-black/40 border border-white/15 flex items-center justify-center shrink-0">
              {config.stationCoverUrl ? (
                <img
                  src={config.stationCoverUrl}
                  alt={config.stationName || "Portada emisora"}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              ) : (
                <Radio className={`w-6 h-6 ${accent.textClass}`} />
              )}
            </div>

            <div className="flex-1 min-w-[200px] space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <label className="liquid-btn px-3.5 py-2 rounded-full bg-white text-black hover:bg-neutral-200 text-xs font-semibold cursor-pointer flex items-center gap-1.5 shrink-0">
                  <ImagePlus className="w-3.5 h-3.5" />
                  <span>Subir imagen</span>
                  <input
                    type="file"
                    accept="image/*"
                    className="sr-only"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      if (!file) return;
                      void resizeCoverFileToDataUrl(file)
                        .then((dataUrl) => onChange({ ...config, stationCoverUrl: dataUrl }))
                        .catch(() => {});
                    }}
                  />
                </label>

                <input
                  type="url"
                  value={config.stationCoverUrl || ""}
                  onChange={(e) =>
                    onChange({ ...config, stationCoverUrl: e.target.value })
                  }
                  placeholder="O pega URL de portada..."
                  className="flex-1 min-w-[160px] px-3 py-2 rounded-full bg-black/35 border border-white/10 text-xs text-white placeholder:text-neutral-500 focus:outline-none focus:border-white/35"
                />
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {PRESET_COVER_GALLERY.map((cov) => {
                  const active = config.stationCoverUrl === cov.url;
                  return (
                    <button
                      key={cov.id}
                      type="button"
                      title={cov.label}
                      onClick={() => onChange({ ...config, stationCoverUrl: cov.url })}
                      className={`w-9 h-9 rounded-lg overflow-hidden border transition-all cursor-pointer ${
                        active
                          ? `${accent.borderClass} ring-2 ring-white/50 scale-105`
                          : "border-white/15 opacity-80 hover:opacity-100"
                      }`}
                    >
                      <img
                        src={cov.url}
                        alt={cov.label}
                        className="w-full h-full object-cover"
                      />
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {/* Sonidos propios y efectos de cabina */}
        <div className={`${bg.innerBg} rounded-2xl p-4 space-y-3`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-white">
                Sonidos propios y efectos de cabina (Jingles / SFX)
              </div>
              <div className="text-[11px] text-neutral-400">
                Dispara efectos estilo Cocoteo FM o sube tu propio MP3/WAV antes de que hable el locutor mientras la música sigue de fondo.
              </div>
            </div>
            {onPreviewSfx && (
              <button
                type="button"
                onClick={onPreviewSfx}
                className="liquid-btn px-3.5 py-1.5 rounded-full bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-semibold text-white cursor-pointer flex items-center gap-1.5 shrink-0"
              >
                <Volume2 className="w-3.5 h-3.5" />
                <span>Probar sonido</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {DJ_SFX_PACK_OPTIONS.map((opt) => {
              const active = (config.sfxPack || "auto") === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onChange({ ...config, sfxPack: opt.id as DjSfxPack })}
                  className={`p-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                    active
                      ? `${accent.borderClass} bg-white/[0.1]`
                      : "border-white/[0.08] bg-black/25 hover:border-white/20"
                  }`}
                >
                  <div className="text-xs font-semibold text-white">{opt.label}</div>
                  <div className="text-[10px] text-neutral-400 mt-0.5">{opt.hint}</div>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <label className="liquid-btn px-3.5 py-2 rounded-full bg-white/[0.1] hover:bg-white/[0.18] border border-white/15 text-xs font-semibold text-white cursor-pointer flex items-center gap-1.5 shrink-0">
              <Upload className="w-3.5 h-3.5" />
              <span>Subir MP3 / WAV propio</span>
              <input
                type="file"
                accept="audio/*"
                className="sr-only"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (!file) return;
                  void saveCustomSfxFile(file)
                    .then(({ id, name }) => {
                      onChange({
                        ...config,
                        sfxPack: "custom",
                        customSfxId: id,
                        customSfxName: name,
                      });
                      setSfxStatusMsg(`Sonido propio guardado: «${name}».`);
                    })
                    .catch(() => {
                      setSfxStatusMsg("No se pudo guardar el archivo de sonido.");
                    });
                }}
              />
            </label>

            {config.customSfxName && (
              <span className={`inline-flex items-center gap-1.5 text-xs ${accent.textClass}`}>
                <Music className="w-3.5 h-3.5" />
                <span className="truncate max-w-[220px]">{config.customSfxName}</span>
              </span>
            )}
            {sfxStatusMsg && (
              <span className="text-[11px] text-neutral-300">{sfxStatusMsg}</span>
            )}
          </div>
        </div>

        {/* Frequency & Audio Ducking */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-1">
          <div className="space-y-2">
            <span className="text-xs text-neutral-300 block">
              ¿Cada cuánto habla entre canciones?
            </span>
            <div className={`grid grid-cols-2 sm:grid-cols-4 gap-1.5 p-1 ${bg.innerBg} border border-white/[0.08] rounded-xl`}>
              {FREQUENCY_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onChange({ ...config, frequency: opt.value })}
                  className={`px-2 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    config.frequency === opt.value
                      ? "bg-white text-black font-semibold"
                      : "text-neutral-300 hover:text-white"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-neutral-300">
                Volumen música de fondo mientras habla
              </span>
              <span className="font-mono text-neutral-200 tabular-nums">
                {Math.round(Math.max(0.18, config.duckLevel) * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0.18}
              max={0.60}
              step={0.02}
              value={Math.max(0.18, config.duckLevel)}
              onChange={(e) =>
                onChange({ ...config, duckLevel: parseFloat(e.target.value) })
              }
              className="w-full studio-slider"
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <label className="flex items-center gap-2 text-xs text-neutral-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.includeRandomBanter}
                  onChange={(e) =>
                    onChange({ ...config, includeRandomBanter: e.target.checked })
                  }
                  className={`${accent.checkboxClass} rounded`}
                />
                <span>Charla y pensamientos</span>
              </label>

              <label className="flex items-center gap-2 text-xs text-neutral-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.radioMicEffect}
                  onChange={(e) =>
                    onChange({ ...config, radioMicEffect: e.target.checked })
                  }
                  className={`${accent.checkboxClass} rounded`}
                />
                <span>Realce limpio de estudio</span>
              </label>

              <label className="flex items-center gap-2 text-xs text-neutral-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.includeTime}
                  onChange={(e) =>
                    onChange({ ...config, includeTime: e.target.checked })
                  }
                  className={`${accent.checkboxClass} rounded`}
                />
                <span>Mencionar hora real</span>
              </label>

              <label className="flex items-center gap-2 text-xs text-neutral-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.includeWeather}
                  onChange={(e) =>
                    onChange({ ...config, includeWeather: e.target.checked })
                  }
                  className={`${accent.checkboxClass} rounded`}
                />
                <span>Mencionar clima real</span>
              </label>

              <label className="flex items-center gap-2 text-xs text-neutral-300 cursor-pointer sm:col-span-2">
                <input
                  type="checkbox"
                  checked={config.includeNews}
                  onChange={(e) =>
                    onChange({ ...config, includeNews: e.target.checked })
                  }
                  className={`${accent.checkboxClass} rounded`}
                />
                <span>Comentar noticias reales recientes</span>
              </label>
            </div>
          </div>
        </div>

        {/* Active Memory & City Context Banner */}
        <div className={`${bg.innerBg} border border-white/[0.08] rounded-xl p-4 flex flex-wrap items-center justify-between gap-3`}>
          <div className="space-y-0.5 text-xs">
            <div className="font-medium text-neutral-200">
              Contexto y memoria activa:{" "}
              <span className={accent.textClass}>
                {preferences.city || "Madrid"}
              </span>
              {preferences.listenerName ? ` · Oyente: ${preferences.listenerName}` : ""}
            </div>
            <p className="text-neutral-400">
              {preferences.djMemoryNotes
                ? `Recuerdo guardado: «${preferences.djMemoryNotes.slice(0, 90)}${
                    preferences.djMemoryNotes.length > 90 ? "..." : ""
                  }»`
                : "Añade tu nombre, ciudad y recuerdos personales para que el locutor los tenga en cuenta."}
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenPreferences}
            className="px-3.5 py-1.5 rounded-full bg-white/10 hover:bg-white/15 text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Editar memoria y ciudad
          </button>
        </div>
      </div>
    </div>
  );
}
