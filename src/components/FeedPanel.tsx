import { useEffect, useState } from "react";
import {
  Check,
  CloudSun,
  Compass,
  Download,
  ExternalLink,
  History,
  ImagePlus,
  ListPlus,
  Loader2,
  Mic,
  Music,
  Music2,
  Newspaper,
  Pencil,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  Users,
  Volume2,
  X,
} from "lucide-react";
import type {
  DjAccentCountry,
  DjAudioSegment,
  DjSfxPack,
  FeedEvent,
  FeedMixPreset,
  GeminiVoiceName,
  PresetRadioStation,
  RealRadioContext,
  SavedRadioStation,
  Track,
  TransitionMode,
  UserPreferences,
} from "../types";
import {
  createBlankDjConfig,
  DISCOVERY_GENRE_CHIPS,
  DJ_SFX_PACK_OPTIONS,
  FEED_DISCOVERY_MIXES,
  PRESET_COVER_GALLERY,
  PRESET_RADIO_STATIONS,
} from "../constants/presets";
import { getOfflineStorageId, saveCustomSfxFile } from "../storage/OfflineStore";
import {
  ACCENT_COUNTRY_OPTIONS,
  formatTime,
  sourceLabel,
  TRANSITION_MODES,
} from "../constants/stations";
import { ACCENT_THEMES, BACKGROUND_THEMES } from "../constants/themes";

async function resizeCoverImageToDataUrl(file: File): Promise<string> {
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

type FeedSubMenu = "radios" | "mixes" | "envivo" | "historial";

const BLANK_VOICE_OPTIONS: Array<{ value: GeminiVoiceName; label: string }> = [
  { value: "Fenrir", label: "Alonso · Radio nocturna" },
  { value: "Charon", label: "Gonzalo · Profunda" },
  { value: "Kore", label: "Dalia · Femenina expresiva" },
  { value: "Puck", label: "Jorge · Masculina ágil" },
  { value: "Zephyr", label: "Paloma · Cálida" },
  { value: "Tomas", label: "Tomás · Natural" },
  { value: "Elena", label: "Elena · Suave" },
  { value: "Andrew", label: "Andrew · Bilingüe" },
  { value: "Ava", label: "Ava · Femenina bilingüe" },
];

interface FeedPanelProps {
  realContext: RealRadioContext | null;
  contextLoading: boolean;
  contextError: string | null;
  onRefreshContext: () => void;
  feedEvents: FeedEvent[];
  onReplayDj: (clip: string | DjAudioSegment[]) => void;
  preferences: UserPreferences;
  onOpenSettings: () => void;
  onAddTrack: (track: Track, playNow?: boolean, insertNext?: boolean) => void;
  onLaunchMixPreset: (preset: FeedMixPreset, replaceAndPlay: boolean) => Promise<void>;
  onTuneRadioStation: (station: PresetRadioStation) => Promise<void>;
  generatingMixId: string | null;
  activeStationId: string | null;
  offlineIds: Set<string>;
  downloadingTrackId: string | null;
  onDownloadOffline: (track: Track) => void;
  savedStations: SavedRadioStation[];
  onSaveCustomStation: (station: SavedRadioStation) => void;
  onDeleteCustomStation: (id: string) => void;
  onEditCustomStation?: (station: SavedRadioStation) => void;
  onOpenParty?: () => void;
  partyRoomCode?: string | null;
}

function formatClock(date: Date): string {
  return date.toLocaleTimeString("es-ES", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatEventTime(ts: number): string {
  return new Date(ts).toLocaleTimeString("es-ES", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function FeedPanel({
  realContext,
  contextLoading,
  contextError,
  onRefreshContext,
  feedEvents,
  onReplayDj,
  preferences,
  onOpenSettings,
  onAddTrack,
  onLaunchMixPreset,
  onTuneRadioStation,
  generatingMixId,
  activeStationId,
  offlineIds,
  downloadingTrackId,
  onDownloadOffline,
  savedStations,
  onSaveCustomStation,
  onDeleteCustomStation,
  onEditCustomStation,
  onOpenParty,
  partyRoomCode,
}: FeedPanelProps) {
  const [subMenu, setSubMenu] = useState<FeedSubMenu>("radios");
  const [now, setNow] = useState(() => new Date());
  const [discoverQuery, setDiscoverQuery] = useState("");
  const [discoverResults, setDiscoverResults] = useState<Track[]>([]);
  const [discoverLoading, setDiscoverLoading] = useState(false);
  const [discoverError, setDiscoverError] = useState<string | null>(null);

  // Blank "Radio Personalizada" builder state (all empty by default!)
  const [builderOpen, setBuilderOpen] = useState(false);
  const [editingStationId, setEditingStationId] = useState<string | null>(null);
  const [customName, setCustomName] = useState("");
  const [customFreq, setCustomFreq] = useState("");
  const [customGenre, setCustomGenre] = useState("");
  const [customDesc, setCustomDesc] = useState("");
  const [customFormat, setCustomFormat] = useState<"solo" | "duo">("solo");
  const [customDjName, setCustomDjName] = useState("");
  const [customCoHost, setCustomCoHost] = useState("");
  const [customVoice, setCustomVoice] = useState<GeminiVoiceName>("Fenrir");
  const [customCoVoice, setCustomCoVoice] = useState<GeminiVoiceName>("Kore");
  const [customAccent, setCustomAccent] = useState<DjAccentCountry>("neutral");
  const [customTransition, setCustomTransition] = useState<TransitionMode>("beat_drop");
  const [customPrompt, setCustomPrompt] = useState("");
  const [customTracksRaw, setCustomTracksRaw] = useState("");
  const [customCoverUrl, setCustomCoverUrl] = useState("");
  const [customSfxPack, setCustomSfxPack] = useState<DjSfxPack>("auto");
  const [customSfxId, setCustomSfxId] = useState("");
  const [customSfxName, setCustomSfxName] = useState("");
  const [customError, setCustomError] = useState<string | null>(null);

  const accent = ACCENT_THEMES[preferences.accent];
  const bg = BACKGROUND_THEMES[preferences.background];

  const resetBlankBuilder = () => {
    setEditingStationId(null);
    setCustomName("");
    setCustomFreq("");
    setCustomGenre("");
    setCustomDesc("");
    setCustomFormat("solo");
    setCustomDjName("");
    setCustomCoHost("");
    setCustomVoice("Fenrir");
    setCustomCoVoice("Kore");
    setCustomAccent("neutral");
    setCustomTransition("beat_drop");
    setCustomPrompt("");
    setCustomTracksRaw("");
    setCustomCoverUrl("");
    setCustomSfxPack("auto");
    setCustomSfxId("");
    setCustomSfxName("");
    setCustomError(null);
  };

  const openBlankBuilder = () => {
    resetBlankBuilder();
    setBuilderOpen(true);
  };

  const handleEditStation = (st: SavedRadioStation) => {
    setEditingStationId(st.id);
    setCustomName(st.name);
    setCustomFreq(st.frequency);
    setCustomGenre(st.genreLabel);
    setCustomDesc(st.description);
    setCustomFormat(st.djConfig.format);
    setCustomDjName(st.djConfig.djName);
    setCustomCoHost(st.djConfig.coHostName);
    setCustomVoice(st.djConfig.voiceName);
    setCustomCoVoice(st.djConfig.coHostVoiceName);
    setCustomAccent(st.djConfig.accentCountry);
    setCustomTransition(st.transitionMode);
    setCustomPrompt(st.djConfig.personalityPrompt);
    setCustomTracksRaw(st.tracksHint.join("\n"));
    setCustomCoverUrl(st.coverUrl || st.djConfig.stationCoverUrl || "");
    setCustomSfxPack(st.djConfig.sfxPack || "auto");
    setCustomSfxId(st.djConfig.customSfxId || "");
    setCustomSfxName(st.djConfig.customSfxName || "");
    setCustomError(null);
    setBuilderOpen(true);
  };

  const handleSaveBlankStation = (tuneImmediately: boolean) => {
    if (!customName.trim() || !customDjName.trim()) {
      setCustomError("Ponle un nombre a tu emisora y a tu locutor para guardarla.");
      return;
    }

    const baseBlank = createBlankDjConfig();
    const hints = customTracksRaw
      .split(/\n|,/)
      .map((s) => s.trim())
      .filter(Boolean);
    const cleanCover = customCoverUrl.trim();

    const djConfig = {
      ...baseBlank,
      enabled: true,
      format: customFormat,
      stationName: customName.trim(),
      djName: customDjName.trim(),
      coHostName: customFormat === "duo" ? customCoHost.trim() : "",
      voiceName: customVoice,
      coHostVoiceName: customCoVoice,
      accentCountry: customAccent,
      personalityPrompt:
        customPrompt.trim() ||
        `Locutor de ${customName.trim()}. Estilo ${customGenre.trim() || "libre"}.`,
      language: "es" as const,
      sfxPack: customSfxPack,
      customSfxId,
      customSfxName,
      stationCoverUrl: cleanCover,
    };

    const station: SavedRadioStation = {
      id: editingStationId || `custom-radio-${Date.now()}`,
      name: customName.trim(),
      frequency: customFreq.trim() || "100.1 FM",
      genreLabel: customGenre.trim() || "Radio personalizada",
      description:
        customDesc.trim() ||
        (customPrompt.trim()
          ? customPrompt.trim().slice(0, 110)
          : "Emisora creada desde cero a tu medida."),
      coverUrl: cleanCover,
      transitionMode: customTransition,
      djConfig,
      tracksHint: hints,
      createdAt: Date.now(),
    };

    onSaveCustomStation(station);
    setBuilderOpen(false);
    resetBlankBuilder();

    if (tuneImmediately) {
      void onTuneRadioStation({
        id: station.id,
        name: station.name,
        frequency: station.frequency,
        hostsLabel:
          station.djConfig.format === "duo" && station.djConfig.coHostName
            ? `${station.djConfig.djName} & ${station.djConfig.coHostName}`
            : station.djConfig.djName,
        genreLabel: station.genreLabel,
        description: station.description,
        coverUrl: station.coverUrl,
        djConfig: station.djConfig,
        transitionMode: station.transitionMode,
        tracksHint:
          station.tracksHint.length > 0
            ? station.tracksHint
            : [station.genreLabel || preferences.musicTastes || "música variada"],
      });
    }
  };

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 15000);
    return () => window.clearInterval(id);
  }, []);

  const dateLabel = now.toLocaleDateString("es-ES", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });

  const runDiscoverySearch = async (term: string) => {
    const q = term.trim();
    if (!q) return;
    setDiscoverQuery(q);
    setDiscoverLoading(true);
    setDiscoverError(null);
    try {
      const res = await fetch("/api/resolve-media", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ queryOrUrl: q, filter: "audio_topic" }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || "No se pudo buscar música nueva.");
      }
      const mapped: Track[] = (data.results || []).map((item: any) => ({
        id: `${item.source}-${item.youtubeId}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        title: item.title,
        artist: item.artist,
        source: item.source,
        durationSec: item.durationSec,
        youtubeId: item.youtubeId,
        spotifyUrl: item.spotifyUrl,
        thumbnail: item.thumbnail,
        bpm: item.bpm || 120,
        musicalKey: item.musicalKey || "A min",
        camelot: item.camelot || "8A",
      }));
      setDiscoverResults(mapped);
      if (mapped.length === 0) {
        setDiscoverError("No se encontraron canciones para esa búsqueda.");
      }
    } catch (err: any) {
      setDiscoverError(err?.message || "Error al explorar canciones.");
    } finally {
      setDiscoverLoading(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Sub-navigation inside Feed */}
      <div className={`${bg.cardBg} rounded-3xl p-2 flex flex-wrap gap-1.5`}>
        <button
          type="button"
          onClick={() => setSubMenu("radios")}
          className={`flex-1 min-w-[115px] px-3 py-2.5 rounded-2xl text-xs font-medium transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
            subMenu === "radios"
              ? "bg-white text-black font-semibold shadow-sm"
              : "text-neutral-300 hover:text-white hover:bg-white/[0.06]"
          }`}
        >
          <Radio className="w-3.5 h-3.5" />
          <span>Radios FM</span>
        </button>

        <button
          type="button"
          onClick={() => setSubMenu("mixes")}
          className={`flex-1 min-w-[115px] px-3 py-2.5 rounded-2xl text-xs font-medium transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
            subMenu === "mixes"
              ? "bg-white text-black font-semibold shadow-sm"
              : "text-neutral-300 hover:text-white hover:bg-white/[0.06]"
          }`}
        >
          <Compass className="w-3.5 h-3.5" />
          <span>Mixes y Portadas</span>
        </button>

        <button
          type="button"
          onClick={() => setSubMenu("envivo")}
          className={`flex-1 min-w-[115px] px-3 py-2.5 rounded-2xl text-xs font-medium transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
            subMenu === "envivo"
              ? "bg-white text-black font-semibold shadow-sm"
              : "text-neutral-300 hover:text-white hover:bg-white/[0.06]"
          }`}
        >
          <CloudSun className="w-3.5 h-3.5" />
          <span>Clima y Noticias</span>
        </button>

        <button
          type="button"
          onClick={() => setSubMenu("historial")}
          className={`flex-1 min-w-[115px] px-3 py-2.5 rounded-2xl text-xs font-medium transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
            subMenu === "historial"
              ? "bg-white text-black font-semibold shadow-sm"
              : "text-neutral-300 hover:text-white hover:bg-white/[0.06]"
          }`}
        >
          <History className="w-3.5 h-3.5" />
          <span>Historial ({feedEvents.length})</span>
        </button>
      </div>

      {/* Party Shortcut Banner */}
      {onOpenParty && (
        <div className={`${bg.cardBg} rounded-3xl px-4 py-3.5 flex flex-wrap items-center justify-between gap-3`}>
          <div className="flex items-center gap-3 min-w-0">
            <div className={`w-10 h-10 rounded-2xl ${accent.softBgClass} border ${accent.borderClass} flex items-center justify-center shrink-0`}>
              <Users className={`w-4 h-4 ${accent.textClass}`} />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-white">
                {partyRoomCode
                  ? `En vivo en Party · Sala ${partyRoomCode}`
                  : "Modo Party con amigos en tiempo real"}
              </div>
              <div className="text-[11px] text-neutral-400 truncate">
                Escucha la misma canción, los mismos locutores y los mismos textos al mismo tiempo.
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenParty}
            className="liquid-btn px-4 py-2 rounded-full bg-white text-black hover:bg-neutral-200 text-xs font-semibold cursor-pointer shrink-0"
          >
            {partyRoomCode ? "Ver sala Party" : "Abrir Party"}
          </button>
        </div>
      )}

      {/* SUBMENU 1: PRE-MADE FM RADIO STATIONS + BLANK CUSTOM RADIO BUILDER */}
      {subMenu === "radios" && (
        <div className="space-y-5">
          {/* Custom Blank Radio Section */}
          <div className={`${bg.cardBg} rounded-3xl p-5 sm:p-6 space-y-4`}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-white font-[family-name:var(--font-display)]">
                  Radio Personalizada (en blanco)
                </h2>
                <p className="text-xs text-neutral-400">
                  Crea tu propia emisora desde cero con el locutor, acento y música que tú quieras, y guárdala aquí.
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  builderOpen ? setBuilderOpen(false) : openBlankBuilder()
                }
                className="liquid-btn px-4 py-2 rounded-full bg-white text-black hover:bg-neutral-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{builderOpen ? "Cerrar formulario" : "Crear Radio en blanco"}</span>
              </button>
            </div>

            {builderOpen && (
              <div className={`${bg.innerBg} rounded-2xl p-4 sm:p-5 space-y-4`}>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="space-y-1 sm:col-span-2">
                    <label className="text-[11px] text-neutral-300 block">
                      Nombre de la radio *
                    </label>
                    <input
                      type="text"
                      value={customName}
                      onChange={(e) => setCustomName(e.target.value)}
                      placeholder="Ej. Madrugada Caribe FM"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-black/35 border border-white/10 text-xs text-white placeholder:text-neutral-500 focus:outline-none focus:border-white/35"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] text-neutral-300 block">
                      Frecuencia
                    </label>
                    <input
                      type="text"
                      value={customFreq}
                      onChange={(e) => setCustomFreq(e.target.value)}
                      placeholder="Ej. 103.7 FM"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-black/35 border border-white/10 text-xs text-white placeholder:text-neutral-500 focus:outline-none focus:border-white/35"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-[11px] text-neutral-300 block">
                      Género o estilo musical
                    </label>
                    <input
                      type="text"
                      value={customGenre}
                      onChange={(e) => setCustomGenre(e.target.value)}
                      placeholder="Ej. Salsa vieja escuela, House, Lo-Fi..."
                      className="w-full px-3.5 py-2.5 rounded-xl bg-black/35 border border-white/10 text-xs text-white placeholder:text-neutral-500 focus:outline-none focus:border-white/35"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] text-neutral-300 block">
                      Formato de cabina
                    </label>
                    <div className="flex gap-1.5 p-1 rounded-xl bg-black/35 border border-white/10">
                      <button
                        type="button"
                        onClick={() => setCustomFormat("solo")}
                        className={`flex-1 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                          customFormat === "solo"
                            ? "bg-white text-black font-semibold"
                            : "text-neutral-300"
                        }`}
                      >
                        1 Locutor
                      </button>
                      <button
                        type="button"
                        onClick={() => setCustomFormat("duo")}
                        className={`flex-1 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                          customFormat === "duo"
                            ? "bg-white text-black font-semibold"
                            : "text-neutral-300"
                        }`}
                      >
                        Dúo
                      </button>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-[11px] text-neutral-300 block">
                      Nombre del locutor principal *
                    </label>
                    <input
                      type="text"
                      value={customDjName}
                      onChange={(e) => setCustomDjName(e.target.value)}
                      placeholder="Ej. DJ Marcos"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-black/35 border border-white/10 text-xs text-white placeholder:text-neutral-500 focus:outline-none focus:border-white/35"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] text-neutral-300 block">
                      Voz del locutor
                    </label>
                    <select
                      value={customVoice}
                      onChange={(e) => setCustomVoice(e.target.value as GeminiVoiceName)}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-black/35 border border-white/10 text-xs text-white focus:outline-none"
                    >
                      {BLANK_VOICE_OPTIONS.map((v) => (
                        <option key={v.value} value={v.value}>
                          {v.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  {customFormat === "duo" && (
                    <>
                      <div className="space-y-1">
                        <label className="text-[11px] text-neutral-300 block">
                          Nombre del co-locutor
                        </label>
                        <input
                          type="text"
                          value={customCoHost}
                          onChange={(e) => setCustomCoHost(e.target.value)}
                          placeholder="Ej. Camila"
                          className="w-full px-3.5 py-2.5 rounded-xl bg-black/35 border border-white/10 text-xs text-white placeholder:text-neutral-500 focus:outline-none focus:border-white/35"
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="text-[11px] text-neutral-300 block">
                          Voz del co-locutor
                        </label>
                        <select
                          value={customCoVoice}
                          onChange={(e) => setCustomCoVoice(e.target.value as GeminiVoiceName)}
                          className="w-full px-3.5 py-2.5 rounded-xl bg-black/35 border border-white/10 text-xs text-white focus:outline-none"
                        >
                          {BLANK_VOICE_OPTIONS.map((v) => (
                            <option key={v.value} value={v.value}>
                              {v.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-[11px] text-neutral-300 block">
                      Acento / país del locutor
                    </label>
                    <select
                      value={customAccent}
                      onChange={(e) => setCustomAccent(e.target.value as DjAccentCountry)}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-black/35 border border-white/10 text-xs text-white focus:outline-none"
                    >
                      {ACCENT_COUNTRY_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] text-neutral-300 block">
                      Estilo de transición
                    </label>
                    <select
                      value={customTransition}
                      onChange={(e) => setCustomTransition(e.target.value as TransitionMode)}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-black/35 border border-white/10 text-xs text-white focus:outline-none"
                    >
                      {TRANSITION_MODES.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] text-neutral-300 block">
                    Personalidad y estilo de habla
                  </label>
                  <textarea
                    rows={2}
                    value={customPrompt}
                    onChange={(e) => setCustomPrompt(e.target.value)}
                    placeholder="Describe cómo habla el locutor, su humor o de qué temas comenta..."
                    className="w-full px-3.5 py-2.5 rounded-xl bg-black/35 border border-white/10 text-xs text-white placeholder:text-neutral-500 focus:outline-none focus:border-white/35 resize-none"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] text-neutral-300 block">
                    Canciones iniciales sugeridas (opcional, una por línea)
                  </label>
                  <textarea
                    rows={2}
                    value={customTracksRaw}
                    onChange={(e) => setCustomTracksRaw(e.target.value)}
                    placeholder={"Ej.\nBad Bunny - EoO\nRomeo Santos - Eres Mía"}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-black/35 border border-white/10 text-xs text-white placeholder:text-neutral-500 focus:outline-none focus:border-white/35 resize-none"
                  />
                </div>

                {/* Portada de la emisora propia */}
                <div className="rounded-xl bg-black/25 border border-white/[0.08] p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-neutral-200">
                      Portada de la emisora (opcional)
                    </span>
                    {customCoverUrl && (
                      <button
                        type="button"
                        onClick={() => setCustomCoverUrl("")}
                        className="text-[11px] text-neutral-400 hover:text-white flex items-center gap-1 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                        <span>Quitar</span>
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <div className="w-14 h-14 rounded-xl overflow-hidden bg-black/40 border border-white/15 flex items-center justify-center shrink-0">
                      {customCoverUrl ? (
                        <img
                          src={customCoverUrl}
                          alt="Portada"
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <Radio className={`w-5 h-5 ${accent.textClass}`} />
                      )}
                    </div>

                    <div className="flex-1 min-w-[180px] space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <label className="liquid-btn px-3 py-1.5 rounded-full bg-white text-black hover:bg-neutral-200 text-[11px] font-semibold cursor-pointer flex items-center gap-1.5 shrink-0">
                          <ImagePlus className="w-3.5 h-3.5" />
                          <span>Subir foto</span>
                          <input
                            type="file"
                            accept="image/*"
                            className="sr-only"
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              e.target.value = "";
                              if (!file) return;
                              void resizeCoverImageToDataUrl(file)
                                .then(setCustomCoverUrl)
                                .catch(() => {});
                            }}
                          />
                        </label>
                        <input
                          type="url"
                          value={customCoverUrl}
                          onChange={(e) => setCustomCoverUrl(e.target.value)}
                          placeholder="O pega URL de imagen..."
                          className="flex-1 min-w-[140px] px-3 py-1.5 rounded-full bg-black/35 border border-white/10 text-[11px] text-white placeholder:text-neutral-500 focus:outline-none focus:border-white/35"
                        />
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {PRESET_COVER_GALLERY.map((cov) => (
                          <button
                            key={cov.id}
                            type="button"
                            title={cov.label}
                            onClick={() => setCustomCoverUrl(cov.url)}
                            className={`w-8 h-8 rounded-lg overflow-hidden border transition-all cursor-pointer ${
                              customCoverUrl === cov.url
                                ? `${accent.borderClass} ring-2 ring-white/50 scale-105`
                                : "border-white/15 opacity-75 hover:opacity-100"
                            }`}
                          >
                            <img src={cov.url} alt={cov.label} className="w-full h-full object-cover" />
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Sonidos / Jingles de cabina */}
                <div className="rounded-xl bg-black/25 border border-white/[0.08] p-3.5 space-y-2.5">
                  <span className="text-[11px] font-semibold text-neutral-200 block">
                    Sonidos y jingles de cabina
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <select
                      value={customSfxPack}
                      onChange={(e) => setCustomSfxPack(e.target.value as DjSfxPack)}
                      className="w-full px-3 py-2 rounded-xl bg-black/35 border border-white/10 text-xs text-white focus:outline-none"
                    >
                      {DJ_SFX_PACK_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </select>

                    <div className="flex items-center gap-2">
                      <label className="liquid-btn px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-medium text-white cursor-pointer flex items-center gap-1.5 shrink-0">
                        <Upload className="w-3.5 h-3.5" />
                        <span>Subir sonido (MP3/WAV)</span>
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
                                setCustomSfxPack("custom");
                                setCustomSfxId(id);
                                setCustomSfxName(name);
                              })
                              .catch(() => {});
                          }}
                        />
                      </label>
                      {customSfxName && (
                        <span className={`inline-flex items-center gap-1 text-[11px] truncate ${accent.textClass}`}>
                          <Music className="w-3 h-3 shrink-0" />
                          <span className="truncate">{customSfxName}</span>
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {customError && (
                  <p className="text-xs text-red-300 bg-red-500/10 border border-red-500/20 rounded-xl px-3.5 py-2">
                    {customError}
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => handleSaveBlankStation(true)}
                    className="liquid-btn px-4 py-2 rounded-full bg-white text-black hover:bg-neutral-200 text-xs font-semibold cursor-pointer flex items-center gap-1.5"
                  >
                    <Radio className="w-3.5 h-3.5" />
                    <span>Guardar y sintonizar</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSaveBlankStation(false)}
                    className="liquid-btn px-4 py-2 rounded-full bg-white/10 hover:bg-white/20 text-xs font-medium text-white cursor-pointer"
                  >
                    Solo guardar
                  </button>
                </div>
              </div>
            )}

            {savedStations.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
                {savedStations.map((st) => {
                  const isBusy = generatingMixId === st.id;
                  const isActive = activeStationId === st.id;
                  const hostsText =
                    st.djConfig.format === "duo" && st.djConfig.coHostName
                      ? `${st.djConfig.djName} & ${st.djConfig.coHostName}`
                      : st.djConfig.djName;

                  return (
                    <div
                      key={st.id}
                      className={`${bg.innerBg} rounded-2xl p-4 flex flex-col justify-between gap-4 border ${
                        isActive ? `${accent.borderClass} bg-white/[0.07]` : "border-white/[0.08]"
                      }`}
                    >
                      <div className="flex items-start gap-3.5">
                        {st.coverUrl ? (
                          <div className="w-20 h-20 rounded-2xl overflow-hidden bg-white/5 border border-white/10 shrink-0 relative">
                            <img
                              src={st.coverUrl}
                              alt={st.name}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                            <span className="absolute bottom-1 left-1 px-1.5 py-0.5 rounded-md bg-black/80 text-[10px] font-mono text-white">
                              {st.frequency}
                            </span>
                          </div>
                        ) : (
                          <div className={`w-20 h-20 rounded-2xl ${accent.softBgClass} border ${accent.borderClass} flex flex-col items-center justify-center shrink-0`}>
                            <Radio className={`w-5 h-5 ${accent.textClass}`} />
                            <span className="text-[10px] font-mono text-white mt-0.5">
                              {st.frequency}
                            </span>
                          </div>
                        )}
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className={`text-[11px] font-medium truncate ${accent.textClass}`}>
                            {st.genreLabel}
                          </div>
                          <h3 className="text-sm font-bold text-white truncate">{st.name}</h3>
                          <div className="text-xs text-neutral-300 truncate">{hostsText}</div>
                          <p className="text-[11px] text-neutral-400 line-clamp-2">{st.description}</p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={Boolean(generatingMixId)}
                          onClick={() =>
                            void onTuneRadioStation({
                              id: st.id,
                              name: st.name,
                              frequency: st.frequency,
                              hostsLabel: hostsText,
                              genreLabel: st.genreLabel,
                              description: st.description,
                              coverUrl: st.coverUrl,
                              djConfig: st.djConfig,
                              transitionMode: st.transitionMode,
                              tracksHint:
                                st.tracksHint.length > 0
                                  ? st.tracksHint
                                  : [st.genreLabel || preferences.musicTastes || "música variada"],
                            })
                          }
                          className="liquid-btn flex-1 px-3 py-2 rounded-full bg-white hover:bg-neutral-200 disabled:opacity-50 text-xs font-semibold text-black flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          {isBusy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Radio className="w-3.5 h-3.5" />
                          )}
                          <span>{isBusy ? "Sintonizando..." : "Sintonizar"}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            handleEditStation(st);
                            onEditCustomStation?.(st);
                          }}
                          aria-label={`Editar ${st.name}`}
                          className="p-2 rounded-full bg-white/10 hover:bg-white/20 text-neutral-200 cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteCustomStation(st.id)}
                          aria-label={`Eliminar ${st.name}`}
                          className="p-2 rounded-full bg-white/10 hover:bg-red-500/25 text-neutral-300 hover:text-red-200 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className={`${bg.cardBg} rounded-3xl p-5 sm:p-6 space-y-4`}>
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-white font-[family-name:var(--font-display)]">
                Emisoras FM listas para sintonizar
              </h2>
              <p className="text-xs text-neutral-400">
                Cada radio trae su propia música, estilo de transición, acento y locutores como La Gata & El Martillo en Cocoteo FM.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {PRESET_RADIO_STATIONS.map((station) => {
                const isBusy = generatingMixId === station.id;
                const isActive = activeStationId === station.id;
                return (
                  <div
                    key={station.id}
                    className={`${bg.innerBg} rounded-2xl p-4 flex flex-col justify-between gap-4 transition-all border ${
                      isActive
                        ? `${accent.borderClass} bg-white/[0.07]`
                        : "border-white/[0.08] hover:border-white/20"
                    }`}
                  >
                    <div className="flex items-start gap-4">
                      <div className="w-20 h-20 rounded-2xl overflow-hidden bg-white/5 border border-white/10 shrink-0 relative">
                        <img
                          src={station.coverUrl}
                          alt={station.name}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                        <span className="absolute bottom-1 left-1 px-1.5 py-0.5 rounded-md bg-black/80 text-[10px] font-mono text-white">
                          {station.frequency}
                        </span>
                      </div>

                      <div className="min-w-0 flex-1 space-y-1">
                        <div className={`text-[11px] font-medium truncate ${accent.textClass}`}>
                          {station.genreLabel}
                        </div>
                        <h3 className="text-sm font-bold text-white truncate">
                          {station.name}
                        </h3>
                        <div className="text-xs text-neutral-300 font-medium truncate">
                          {station.hostsLabel}
                        </div>
                        <p className="text-[11px] text-neutral-400 line-clamp-2 leading-relaxed">
                          {station.description}
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={Boolean(generatingMixId)}
                      onClick={() => void onTuneRadioStation(station)}
                      className="liquid-btn w-full px-4 py-2.5 rounded-full bg-white hover:bg-neutral-200 disabled:opacity-50 text-xs font-semibold text-black transition-colors cursor-pointer flex items-center justify-center gap-2"
                    >
                      {isBusy ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Radio className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {isBusy
                          ? "Sintonizando radio..."
                          : isActive
                          ? "Volver a sintonizar"
                          : "Sintonizar Radio"}
                      </span>
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* SUBMENU 2: CURATED MIXES WITH COVERS + QUICK EXPLORE */}
      {subMenu === "mixes" && (
        <div className="space-y-5">
          <div className={`${bg.cardBg} rounded-3xl p-5 sm:p-6 space-y-4`}>
            <div>
              <h2 className="text-base font-semibold text-white font-[family-name:var(--font-display)]">
                Mixes predeterminados
              </h2>
              <p className="text-xs text-neutral-400 mt-0.5">
                Portadas curadas por vibra y BPM compatibles, listas para sonar con mezclas automáticas.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {FEED_DISCOVERY_MIXES.map((mix) => {
                const isBusy = generatingMixId === mix.id;
                return (
                  <div
                    key={mix.id}
                    className={`${bg.innerBg} border border-white/[0.08] rounded-2xl p-4 flex flex-col justify-between gap-4 hover:border-white/20 transition-colors`}
                  >
                    <div className="flex items-start gap-4">
                      <img
                        src={mix.coverUrl}
                        alt={mix.title}
                        referrerPolicy="no-referrer"
                        className="w-20 h-20 rounded-xl object-cover shrink-0 bg-white/5 border border-white/10"
                      />
                      <div className="min-w-0 space-y-1">
                        <div className={`text-[11px] font-medium ${accent.textClass}`}>
                          {mix.moodLabel}
                        </div>
                        <h3 className="text-sm font-semibold text-white">
                          {mix.title}
                        </h3>
                        <p className="text-xs text-neutral-400 leading-relaxed line-clamp-2">
                          {mix.subtitle}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={Boolean(generatingMixId)}
                        onClick={() => void onLaunchMixPreset(mix, true)}
                        className="flex-1 px-3 py-2 rounded-full bg-white hover:bg-neutral-200 disabled:opacity-50 text-xs font-semibold text-black transition-colors cursor-pointer flex items-center justify-center gap-1.5"
                      >
                        {isBusy ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Play className="w-3.5 h-3.5 fill-current" />
                        )}
                        <span>{isBusy ? "Cargando..." : "Sonar Mix"}</span>
                      </button>

                      <button
                        type="button"
                        disabled={Boolean(generatingMixId)}
                        onClick={() => void onLaunchMixPreset(mix, false)}
                        className="px-3.5 py-2 rounded-full bg-white/10 hover:bg-white/15 disabled:opacity-50 text-xs font-medium text-white transition-colors cursor-pointer flex items-center gap-1"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Cola</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Quick Explore inside Feed */}
          <div className={`${bg.cardBg} rounded-3xl p-5 sm:p-6 space-y-4`}>
            <div>
              <h2 className="text-base font-semibold text-white font-[family-name:var(--font-display)]">
                Explorar por género o artista
              </h2>
              <p className="text-xs text-neutral-400 mt-0.5">
                Toca un estilo para descubrir canciones al instante.
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              {DISCOVERY_GENRE_CHIPS.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => void runDiscoverySearch(chip)}
                  className={`px-3 py-1.5 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                    discoverQuery === chip
                      ? "bg-white text-black font-semibold"
                      : "bg-white/[0.07] hover:bg-white/[0.14] text-neutral-200"
                  }`}
                >
                  {chip}
                </button>
              ))}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void runDiscoverySearch(discoverQuery);
              }}
              className="flex items-center gap-2"
            >
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-neutral-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={discoverQuery}
                  onChange={(e) => setDiscoverQuery(e.target.value)}
                  placeholder="Explora por artista o vibra (ej. Bad Bunny, Romeo Santos, Radiohead)..."
                  className={`w-full pl-10 pr-4 py-2.5 rounded-full ${bg.innerBg} border border-white/10 text-sm text-white placeholder:text-neutral-500 focus:outline-none focus:border-white/35`}
                />
              </div>
              <button
                type="submit"
                disabled={discoverLoading}
                className="px-4 py-2.5 rounded-full bg-white hover:bg-neutral-200 disabled:opacity-50 text-xs font-semibold text-black transition-colors whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1.5"
              >
                {discoverLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                <span>Explorar</span>
              </button>
            </form>

            {discoverError && (
              <p className="text-xs text-red-300 bg-red-500/10 border border-red-500/20 rounded-xl px-3.5 py-2.5">
                {discoverError}
              </p>
            )}

            {discoverLoading && (
              <div className="space-y-2">
                {[1, 2, 3].map((i) => (
                  <div key={i} className="h-14 rounded-xl bg-white/5 animate-pulse" />
                ))}
              </div>
            )}

            {!discoverLoading && discoverResults.length > 0 && (
              <div className={`divide-y divide-white/[0.06] border border-white/[0.08] rounded-xl overflow-hidden ${bg.innerBg}`}>
                {discoverResults.map((track) => {
                  const storageId = getOfflineStorageId(track);
                  const isSavedOffline = offlineIds.has(storageId);
                  const isDl = downloadingTrackId === track.id;
                  return (
                    <div
                      key={track.id}
                      className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 px-3.5 py-2.5 hover:bg-white/[0.04] transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        {track.thumbnail ? (
                          <img
                            src={track.thumbnail}
                            alt={track.title}
                            referrerPolicy="no-referrer"
                            className="w-11 h-11 rounded-lg object-cover shrink-0 bg-white/5"
                          />
                        ) : (
                          <div className="w-11 h-11 rounded-lg bg-white/5 flex items-center justify-center shrink-0 text-neutral-400">
                            <Music2 className="w-4 h-4" />
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-white truncate">
                            {track.title}
                          </div>
                          <div className="text-xs text-neutral-400 flex items-center gap-1.5 truncate">
                            <span className="truncate">{track.artist}</span>
                            <span aria-hidden="true">·</span>
                            <span>{sourceLabel(track.source)}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">
                              {formatTime(track.durationSec)}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={isDl}
                          onClick={() => onDownloadOffline(track)}
                          title={isSavedOffline ? "Guardada sin conexión" : "Descargar para sin conexión"}
                          className={`p-2 rounded-full transition-colors cursor-pointer ${
                            isSavedOffline
                              ? `${accent.softBgClass} ${accent.textClass}`
                              : "bg-white/[0.07] hover:bg-white/[0.14] text-neutral-300"
                          }`}
                        >
                          {isDl ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : isSavedOffline ? (
                            <Check className="w-3.5 h-3.5" />
                          ) : (
                            <Download className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => onAddTrack(track, false, true)}
                          className="px-2.5 py-1.5 rounded-full bg-white/[0.07] hover:bg-white/[0.14] text-xs font-medium text-neutral-200 transition-colors cursor-pointer flex items-center gap-1"
                        >
                          <ListPlus className="w-3.5 h-3.5" />
                          <span>Siguiente</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onAddTrack(track, false, false)}
                          className="px-2.5 py-1.5 rounded-full bg-white/10 hover:bg-white/15 text-xs font-medium text-white transition-colors cursor-pointer flex items-center gap-1"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Cola</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onAddTrack(track, true, false)}
                          className="px-3.5 py-1.5 rounded-full bg-white hover:bg-neutral-200 text-xs font-semibold text-black transition-colors cursor-pointer flex items-center gap-1"
                        >
                          <Play className="w-3.5 h-3.5 fill-current" />
                          <span>Sonar</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUBMENU 3: LIVE WEATHER & NEWS */}
      {subMenu === "envivo" && (
        <div className={`${bg.cardBg} rounded-3xl p-5 sm:p-6 space-y-5`}>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-xs text-neutral-400">
                <span className={`font-medium ${accent.textClass}`}>En vivo ahora</span>
                <span aria-hidden="true">·</span>
                <span className="capitalize">{dateLabel}</span>
              </div>
              <div className="flex items-baseline gap-3">
                <h2 className="text-2xl font-bold text-white tracking-tight font-mono tabular-nums">
                  {formatClock(now)}
                </h2>
                <span className="text-sm text-neutral-300">
                  {realContext?.city || preferences.city || "Madrid"}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onOpenSettings}
                className="px-3 py-2 rounded-full bg-white/[0.06] hover:bg-white/[0.12] text-xs font-medium text-neutral-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Cambiar ciudad
              </button>
              <button
                type="button"
                onClick={onRefreshContext}
                disabled={contextLoading}
                className="px-3.5 py-2 rounded-full bg-white text-black hover:bg-neutral-200 disabled:opacity-50 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1.5"
              >
                {contextLoading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                <span>Actualizar</span>
              </button>
            </div>
          </div>

          <div className={`${bg.innerBg} border border-white/[0.08] rounded-xl p-4 flex items-center justify-between gap-4`}>
            <div className="flex items-center gap-3 min-w-0">
              <div className={`w-10 h-10 rounded-xl ${accent.softBgClass} flex items-center justify-center shrink-0 ${accent.textClass}`}>
                <CloudSun className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="text-xs text-neutral-400">Clima real actual</div>
                {contextLoading && !realContext ? (
                  <div className="h-4 w-44 bg-white/10 rounded animate-pulse mt-1" />
                ) : (
                  <div className="text-sm font-medium text-white truncate">
                    {realContext?.weatherText || "Sin datos de clima disponibles"}
                  </div>
                )}
              </div>
            </div>
            {realContext?.temperatureC !== null && realContext?.temperatureC !== undefined && (
              <div className="text-xl font-bold font-mono tabular-nums text-white shrink-0">
                {realContext.temperatureC}°C
              </div>
            )}
          </div>

          {contextError && (
            <p className="text-xs text-red-300 bg-red-500/10 border border-red-500/20 rounded-xl px-3.5 py-2.5">
              {contextError}
            </p>
          )}

          <div className="space-y-3">
            <h3 className="text-xs font-semibold text-neutral-300 flex items-center gap-1.5">
              <Newspaper className="w-3.5 h-3.5 text-neutral-400" />
              <span>Noticias reales recientes ({preferences.newsTopics || "actualidad"})</span>
            </h3>

            {contextLoading && (!realContext || realContext.news.length === 0) ? (
              <div className="space-y-2">
                {[1, 2, 3].map((i) => (
                  <div key={i} className="h-14 rounded-xl bg-white/5 animate-pulse" />
                ))}
              </div>
            ) : realContext && realContext.news.length > 0 ? (
              <div className="divide-y divide-white/[0.06] border border-white/[0.08] rounded-xl overflow-hidden bg-black/25">
                {realContext.news.map((item, idx) => (
                  <div key={idx} className="p-3.5 space-y-1">
                    <div className="text-sm font-medium text-white">{item.headline}</div>
                    {item.summary && (
                      <p className="text-xs text-neutral-400 leading-relaxed">{item.summary}</p>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-neutral-500">
                Pulsa «Actualizar» para consultar titulares recientes reales.
              </p>
            )}

            {realContext && realContext.sources.length > 0 && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-1 text-[11px] text-neutral-400">
                <span className="text-neutral-500">Fuentes consultadas:</span>
                {realContext.sources.map((src, idx) => (
                  <a
                    key={idx}
                    href={src.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 hover:text-white underline underline-offset-2 transition-colors truncate max-w-[220px]"
                  >
                    <span className="truncate">{src.title}</span>
                    <ExternalLink className="w-3 h-3 shrink-0" />
                  </a>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUBMENU 4: BROADCAST HISTORY */}
      {subMenu === "historial" && (
        <div className={`${bg.cardBg} rounded-3xl p-5 sm:p-6 space-y-4`}>
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-white font-[family-name:var(--font-display)]">
                Historial de emisión
              </h2>
              <p className="text-xs text-neutral-400 mt-0.5">
                Intervenciones de los locutores, mezclas rítmicas y canciones recientes.
              </p>
            </div>
            <span className="text-xs font-mono text-neutral-500 tabular-nums">
              {feedEvents.length} {feedEvents.length === 1 ? "evento" : "eventos"}
            </span>
          </div>

          {feedEvents.length === 0 ? (
            <div className="py-10 text-center space-y-2">
              <Radio className="w-7 h-7 text-neutral-500 mx-auto" />
              <p className="text-sm text-neutral-300 font-medium">Aún no hay actividad registrada</p>
              <p className="text-xs text-neutral-500 max-w-sm mx-auto">
                Sintoniza Cocoteo FM, Bachata 104.5 o cualquier canción para ver la actividad aquí.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-white/[0.06] border border-white/[0.08] rounded-xl overflow-hidden bg-black/25 max-h-[500px] overflow-y-auto">
              {feedEvents.map((ev) => (
                <div key={ev.id} className="p-4 flex items-start justify-between gap-4">
                  <div className="flex items-start gap-3 min-w-0">
                    <div
                      className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
                        ev.type === "dj"
                          ? `${accent.softBgClass} ${accent.textClass}`
                          : ev.type === "mix"
                          ? "bg-white/10 text-white"
                          : "bg-white/[0.05] text-neutral-300"
                      }`}
                    >
                      {ev.type === "dj" ? (
                        <Mic className="w-4 h-4" />
                      ) : ev.type === "mix" ? (
                        <Sparkles className="w-4 h-4" />
                      ) : (
                        <Radio className="w-4 h-4" />
                      )}
                    </div>
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-semibold text-white">{ev.title}</span>
                        {ev.meta && (
                          <>
                            <span className="text-neutral-500" aria-hidden="true">·</span>
                            <span className="text-neutral-400 font-mono">{ev.meta}</span>
                          </>
                        )}
                        <span className="text-neutral-500" aria-hidden="true">·</span>
                        <span className="text-neutral-500 font-mono tabular-nums">
                          {formatEventTime(ev.timestamp)}
                        </span>
                      </div>
                      <p className="text-xs text-neutral-300 leading-relaxed whitespace-pre-line">
                        {ev.body}
                      </p>
                    </div>
                  </div>

                  {ev.type === "dj" && (ev.audioSegments?.length || ev.audioBase64) && (
                    <button
                      type="button"
                      onClick={() =>
                        onReplayDj(
                          ev.audioSegments && ev.audioSegments.length > 0
                            ? ev.audioSegments
                            : ev.audioBase64!
                        )
                      }
                      className="px-3 py-1.5 rounded-full bg-white/10 hover:bg-white/15 text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1.5"
                    >
                      <Volume2 className="w-3.5 h-3.5" />
                      <span>Escuchar</span>
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
