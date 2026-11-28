import { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  Disc3,
  Download,
  Eye,
  EyeOff,
  Loader2,
  Mic,
  Pause,
  Play,
  Radio,
  Repeat,
  Shuffle,
  SkipBack,
  SkipForward,
  Sparkles,
  Type,
  Volume2,
  VolumeX,
} from "lucide-react";
import type { DualDeckEngine } from "../audio/DualDeckEngine";
import type {
  EngineState,
  LyricsData,
  Track,
  TransitionConfig,
  UserPreferences,
} from "../types";
import { formatTime, sourceLabel } from "../constants/stations";
import { ACCENT_THEMES, BACKGROUND_THEMES } from "../constants/themes";

interface PlayerStageProps {
  engine: DualDeckEngine;
  state: EngineState;
  transitionConfig: TransitionConfig;
  preferences: UserPreferences;
  masterVolume: number;
  shuffle: boolean;
  repeat: boolean;
  fmEnabled: boolean;
  hasTracks: boolean;
  isTrackOffline: boolean;
  downloadingTrackId: string | null;
  onDownloadOffline: (track: Track) => void;
  onMinimize: () => void;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (sec: number) => void;
  onVolumeChange: (vol: number) => void;
  onToggleShuffle: () => void;
  onToggleRepeat: () => void;
  onToggleFm: () => void;
  onSpeakNow: () => void;
  onStopSpeaking: () => void;
  onOpenSearch: () => void;
}

export function PlayerStage({
  engine,
  state,
  transitionConfig,
  preferences,
  masterVolume,
  shuffle,
  repeat,
  fmEnabled,
  hasTracks,
  isTrackOffline,
  downloadingTrackId,
  onDownloadOffline,
  onMinimize,
  onTogglePlay,
  onPrev,
  onNext,
  onSeek,
  onVolumeChange,
  onToggleShuffle,
  onToggleRepeat,
  onToggleFm,
  onSpeakNow,
  onStopSpeaking,
  onOpenSearch,
}: PlayerStageProps) {
  const [showVideo, setShowVideo] = useState(false);
  const [lyricsExpanded, setLyricsExpanded] = useState(false);
  const [lyrics, setLyrics] = useState<LyricsData | null>(null);
  const [lyricsLoading, setLyricsLoading] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const lyricsCacheRef = useRef<Map<string, LyricsData>>(new Map());
  const lyricsScrollRef = useRef<HTMLDivElement | null>(null);
  const activeLyricRef = useRef<HTMLButtonElement | null>(null);

  const accent = ACCENT_THEMES[preferences.accent];
  const bg = BACKGROUND_THEMES[preferences.background];

  const activeDeck = state.activeDeck === "A" ? state.deckA : state.deckB;
  const track = activeDeck.track;
  const progressPct =
    activeDeck.duration > 0
      ? Math.min(100, (activeDeck.currentTime / activeDeck.duration) * 100)
      : 0;

  useEffect(() => {
    engine.mountPlayers();
  }, [engine]);

  // Fetch synced/plain lyrics when preferences.showLyrics is active
  useEffect(() => {
    if (!preferences.showLyrics || !track) {
      setLyrics(null);
      return;
    }

    const key = `${track.title.toLowerCase()}::${track.artist.toLowerCase()}`;
    const cached = lyricsCacheRef.current.get(key);
    if (cached) {
      setLyrics(cached);
      return;
    }

    let cancelled = false;
    setLyricsLoading(true);
    fetch(
      `/api/lyrics?title=${encodeURIComponent(track.title)}&artist=${encodeURIComponent(
        track.artist
      )}`
    )
      .then((r) => r.json())
      .then((data: LyricsData) => {
        if (cancelled) return;
        const normalized: LyricsData = {
          syncedLines: Array.isArray(data?.syncedLines) ? data.syncedLines : [],
          plainText: String(data?.plainText || ""),
          source: String(data?.source || "none"),
        };
        lyricsCacheRef.current.set(key, normalized);
        setLyrics(normalized);
      })
      .catch(() => {
        if (!cancelled) setLyrics({ syncedLines: [], plainText: "", source: "none" });
      })
      .finally(() => {
        if (!cancelled) setLyricsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [track?.id, track?.title, track?.artist, preferences.showLyrics]);

  const activeLyricIndex = useMemo(() => {
    if (!lyrics?.syncedLines?.length) return -1;
    const t = activeDeck.currentTime;
    let idx = -1;
    for (let i = 0; i < lyrics.syncedLines.length; i++) {
      if (lyrics.syncedLines[i].timeSec <= t + 0.35) {
        idx = i;
      } else {
        break;
      }
    }
    return idx;
  }, [lyrics, activeDeck.currentTime]);

  useEffect(() => {
    if (!preferences.showLyrics && lyricsExpanded) {
      setLyricsExpanded(false);
    }
  }, [preferences.showLyrics, lyricsExpanded]);

  useEffect(() => {
    const container = lyricsScrollRef.current;
    const el = activeLyricRef.current;
    if (container && el) {
      const targetTop = Math.max(0, el.offsetTop - container.clientHeight / 2 + el.clientHeight / 2);
      container.scrollTo({
        top: targetTop,
        behavior: "smooth",
      });
    }
  }, [activeLyricIndex]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const prefersReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let rafId = 0;

    const renderBars = () => {
      const dpr = window.devicePixelRatio || 1;
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, w, h);

      const accentRgb =
        getComputedStyle(document.documentElement)
          .getPropertyValue("--wavly-accent-rgb")
          .trim() || "255, 255, 255";

      const bins = engine.getVisualizerBins();
      const gap = 3;
      const barW = Math.max(2, (w - gap * (bins.length - 1)) / bins.length);
      for (let i = 0; i < bins.length; i++) {
        const val = prefersReduced ? (state.isPlaying ? 0.25 : 0.05) : bins[i];
        const barH = Math.max(2, val * (h - 2));
        ctx.fillStyle =
          state.djStatus === "speaking"
            ? `rgba(${accentRgb}, 0.95)`
            : state.isPlaying
            ? `rgba(${accentRgb}, ${0.28 + val * 0.65})`
            : "rgba(255, 255, 255, 0.12)";
        ctx.fillRect(i * (barW + gap), h - barH, barW, barH);
      }
      ctx.restore();
      rafId = window.requestAnimationFrame(renderBars);
    };

    rafId = window.requestAnimationFrame(renderBars);
    return () => window.cancelAnimationFrame(rafId);
  }, [engine, state.isPlaying, state.djStatus]);

  const playerStyle = preferences.playerStyle || "cover";
  const surfaceStyle = preferences.surfaceStyle || "liquid_glass";
  const isDownloading = Boolean(track && downloadingTrackId === track.id);

  return (
    <div className={`relative overflow-hidden rounded-3xl ${bg.cardBg} p-5 sm:p-8`}>
      {/* Ambient Artwork Glow */}
      {track?.thumbnail && preferences.blurArtworkBackdrop && (
        <div
          aria-hidden="true"
          className={`absolute inset-0 pointer-events-none blur-3xl scale-125 transition-opacity duration-700 ${
            playerStyle === "immersive" ? "opacity-45" : "opacity-25"
          }`}
          style={{
            backgroundImage: `url(${track.thumbnail})`,
            backgroundSize: "cover",
            backgroundPosition: "center",
          }}
        />
      )}
      <div
        aria-hidden="true"
        className={`absolute inset-0 pointer-events-none ${
          surfaceStyle === "oled"
            ? "bg-gradient-to-b from-black/45 via-black/80 to-black"
            : surfaceStyle === "liquid_tinted" || surfaceStyle === "liquid_glass"
            ? playerStyle === "immersive"
              ? "bg-gradient-to-b from-black/15 via-black/35 to-black/65"
              : "bg-gradient-to-b from-black/20 via-black/45 to-black/75"
            : playerStyle === "immersive"
            ? "bg-gradient-to-b from-black/30 via-[#101218]/65 to-[#101218]/95"
            : "bg-gradient-to-b from-black/35 via-[#14161e]/80 to-[#14161e]"
        }`}
      />

      <div className="relative z-10 max-w-2xl mx-auto space-y-6">
        {/* Top Bar inside Expanded Player: Minimize + Lyrics Toggle + Offline Download */}
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onMinimize}
            className="px-3 py-1.5 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-xs font-medium text-neutral-200 flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <ChevronDown className="w-4 h-4" />
            <span>Minimizar</span>
          </button>

          <div className="flex items-center gap-2">
            {preferences.showLyrics && track && (
              <button
                type="button"
                onClick={() => setLyricsExpanded((v) => !v)}
                className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors flex items-center gap-1.5 cursor-pointer ${
                  lyricsExpanded
                    ? "bg-white text-black border-white font-semibold"
                    : "bg-white/[0.08] text-neutral-200 border-white/10 hover:bg-white/[0.14]"
                }`}
              >
                <Type className="w-3.5 h-3.5" />
                <span>Letra</span>
              </button>
            )}

            {track && (
              <button
                type="button"
                disabled={isDownloading}
                onClick={() => onDownloadOffline(track)}
                className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors flex items-center gap-1.5 cursor-pointer ${
                  isTrackOffline
                    ? `${accent.softBgClass} ${accent.borderClass} ${accent.textClass}`
                    : "bg-white/[0.08] text-neutral-200 border-white/10 hover:bg-white/[0.14]"
                }`}
              >
                {isDownloading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : isTrackOffline ? (
                  <Check className="w-3.5 h-3.5" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                <span>
                  {isDownloading
                    ? "Guardando..."
                    : isTrackOffline
                    ? "Guardada offline"
                    : "Descargar"}
                </span>
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-col items-center text-center max-w-md mx-auto space-y-6">
          {/* Artwork / Vinyl / YouTube Viewport (ALWAYS kept mounted >=256px so YouTube never unmounts or freezes when Lyrics open) */}
          <div
            className={
              lyricsExpanded && preferences.showLyrics && track
                ? "fixed bottom-0 right-0 w-64 h-64 opacity-[0.01] pointer-events-none overflow-hidden -z-10"
                : `relative w-full max-w-[290px] aspect-square overflow-hidden shadow-[0_24px_60px_rgba(0,0,0,0.65)] border border-white/10 bg-[#1c1c22] ${
                    playerStyle === "vinyl" ? "rounded-full" : "rounded-2xl"
                  }`
            }
          >
            {/* YouTube IFrames kept inside visible viewport so audio never freezes */}
            <div
              className={`absolute inset-0 w-full h-full transition-opacity duration-300 ${
                state.activeDeck === "A" ? "z-[2]" : "z-[1]"
              }`}
            >
              <div id="yt-deck-a" className="w-full h-full" />
            </div>
            <div
              className={`absolute inset-0 w-full h-full transition-opacity duration-300 ${
                state.activeDeck === "B" ? "z-[2]" : "z-[1]"
              }`}
            >
              <div id="yt-deck-b" className="w-full h-full" />
            </div>

            {(!showVideo || !track?.youtubeId) && (
              <div className="absolute inset-0 z-10 bg-[#141419] flex items-center justify-center">
                {playerStyle === "vinyl" ? (
                  <div
                    className={`relative w-full h-full rounded-full bg-[radial-gradient(circle,#26262f_0%,#111116_62%,#08080a_100%)] flex items-center justify-center p-12 ${
                      state.isPlaying ? "animate-[spin_10s_linear_infinite]" : ""
                    }`}
                  >
                    <div className="w-full h-full rounded-full overflow-hidden border-4 border-black/80 shadow-xl relative">
                      {track?.thumbnail ? (
                        <img
                          src={track.thumbnail}
                          alt={track.title}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full bg-[#1e1e26] flex items-center justify-center">
                          <Disc3 className="w-14 h-14 text-neutral-400" />
                        </div>
                      )}
                    </div>
                    <div className="absolute w-5 h-5 rounded-full bg-[#0a0a0c] border border-white/25" />
                  </div>
                ) : track?.thumbnail ? (
                  <img
                    src={track.thumbnail}
                    alt={track.title}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="flex flex-col items-center justify-center gap-3 text-neutral-500 p-6">
                    <Disc3
                      className={`w-16 h-16 ${
                        state.isPlaying
                          ? "animate-[spin_8s_linear_infinite] text-neutral-300"
                          : ""
                      }`}
                    />
                    {!track && (
                      <span className="text-xs text-neutral-400">
                        Elige una radio del Feed o busca una canción
                      </span>
                    )}
                  </div>
                )}
              </div>
            )}

            {track?.youtubeId && (
              <button
                type="button"
                onClick={() => setShowVideo((v) => !v)}
                title={showVideo ? "Volver a portada" : "Mostrar video"}
                className="absolute bottom-3 right-3 z-30 px-2.5 py-1.5 rounded-lg bg-black/70 hover:bg-black/85 border border-white/15 text-[11px] font-medium text-neutral-200 flex items-center gap-1.5 backdrop-blur-md cursor-pointer transition-colors"
              >
                {showVideo ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                <span>{showVideo ? "Portada" : "Video"}</span>
              </button>
            )}
          </div>

          {/* Synced Real-Time Lyrics Card when toggled open */}
          {lyricsExpanded && preferences.showLyrics && track && (
            <div
              ref={lyricsScrollRef}
              className="relative w-full h-[290px] rounded-2xl bg-black/45 border border-white/10 p-5 overflow-y-auto text-left space-y-2.5"
            >
              {lyricsLoading ? (
                <div className="h-full flex flex-col items-center justify-center gap-2 text-xs text-neutral-400">
                  <Loader2 className="w-5 h-5 animate-spin" />
                  <span>Buscando letra sincronizada...</span>
                </div>
              ) : lyrics?.syncedLines && lyrics.syncedLines.length > 0 ? (
                lyrics.syncedLines.map((line, i) => {
                  const isCurrent = i === activeLyricIndex;
                  const isPast = i < activeLyricIndex;
                  return (
                    <button
                      key={`${line.timeSec}-${i}`}
                      ref={isCurrent ? activeLyricRef : null}
                      type="button"
                      onClick={() => onSeek(line.timeSec)}
                      className={`block w-full text-left transition-all cursor-pointer leading-snug ${
                        isCurrent
                          ? "text-white text-base font-semibold scale-[1.01]"
                          : isPast
                          ? "text-neutral-500 text-sm hover:text-neutral-300"
                          : "text-neutral-300 text-sm hover:text-white"
                      }`}
                    >
                      {line.text}
                    </button>
                  );
                })
              ) : lyrics?.plainText ? (
                <p className="text-sm text-neutral-200 whitespace-pre-line leading-relaxed">
                  {lyrics.plainText}
                </p>
              ) : (
                <div className="h-full flex flex-col items-center justify-center text-center text-xs text-neutral-400">
                  <span>Letra no disponible para esta canción.</span>
                </div>
              )}
            </div>
          )}

          {/* Track Title & Metadata */}
          <div className="w-full space-y-1.5">
            {track ? (
              <>
                <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight truncate font-[family-name:var(--font-display)]">
                  {track.title}
                </h1>
                <p className="text-sm text-neutral-300 truncate">{track.artist}</p>
                <div className="text-xs text-neutral-400 flex items-center justify-center gap-2 tabular-nums">
                  <span>
                    {track.youtubeId ? sourceLabel(track.source) : "Sin conexión / Local"}
                  </span>
                  {preferences.showMusicalTheory && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">{track.bpm} BPM</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">
                        {track.camelot} ({track.musicalKey})
                      </span>
                    </>
                  )}
                </div>
              </>
            ) : (
              <div className="space-y-2 py-1">
                <h1 className="text-xl font-semibold text-white font-[family-name:var(--font-display)]">
                  Wavly está listo
                </h1>
                <p className="text-xs text-neutral-400">
                  Elige una radio del Feed o busca canciones para empezar.
                </p>
                <button
                  type="button"
                  onClick={onOpenSearch}
                  className="mt-1 px-4 py-2 rounded-full bg-white text-black hover:bg-neutral-200 text-xs font-semibold transition-colors cursor-pointer"
                >
                  Ir al Buscador
                </button>
              </div>
            )}
          </div>

          {state.playbackError && (
            <div className="w-full rounded-xl bg-red-500/10 border border-red-500/25 px-3.5 py-2.5 text-xs text-red-300 flex items-center justify-between gap-3 text-left">
              <span>{state.playbackError}</span>
              <button
                type="button"
                onClick={() => engine.clearPlaybackError()}
                className="text-red-200 underline shrink-0 cursor-pointer"
              >
                Cerrar
              </button>
            </div>
          )}

          {state.isTransitioning && (
            <div className="w-full rounded-xl bg-white/[0.06] border border-white/10 px-3.5 py-2 flex items-center justify-between gap-3 text-xs text-neutral-200">
              <span className="flex items-center gap-1.5 font-medium">
                <Sparkles className={`w-3.5 h-3.5 ${accent.textClass}`} />
                <span>
                  {transitionConfig.mode === "beat_drop"
                    ? "Corte rítmico en vivo"
                    : "Mezcla automática"}
                </span>
              </span>
              <span className={`font-mono ${accent.textClass} tabular-nums`}>
                Compás {Math.min(transitionConfig.bars, Math.max(1, Math.ceil(state.transitionBarsProgress)))} / {transitionConfig.bars}
              </span>
            </div>
          )}

          {(state.djStatus !== "idle" || state.djTranscript || state.djError) && (
            <div className="w-full rounded-xl bg-black/40 border border-white/10 px-4 py-3 text-left space-y-1">
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="font-medium text-neutral-200">
                  {state.djStationLabel || "Locutor FM"}
                </span>
                <span className="text-neutral-400">
                  {state.djStatus === "generating"
                    ? "Preparando voz..."
                    : state.djStatus === "speaking"
                    ? "Al aire"
                    : "Última intervención"}
                </span>
              </div>
              {state.djError ? (
                <p className="text-xs text-red-300">{state.djError}</p>
              ) : (
                <p className="text-xs text-neutral-300 leading-relaxed whitespace-pre-line">
                  {state.djTranscript}
                </p>
              )}
            </div>
          )}

          {/* Scrubber */}
          <div className="w-full space-y-1.5">
            <input
              type="range"
              min={0}
              max={Math.max(1, activeDeck.duration)}
              step={0.5}
              value={activeDeck.currentTime}
              disabled={!track}
              onChange={(e) => onSeek(parseFloat(e.target.value))}
              aria-label="Progreso de la canción"
              className="w-full studio-slider"
              style={{
                background: `linear-gradient(to right, rgba(var(--wavly-accent-rgb), 0.92) ${progressPct}%, transparent ${progressPct}%)`,
              }}
            />
            <div className="flex justify-between font-mono text-[11px] text-neutral-400 tabular-nums">
              <span>{formatTime(activeDeck.currentTime)}</span>
              <span>{formatTime(activeDeck.duration)}</span>
            </div>
          </div>

          {/* Transport Controls */}
          <div className="w-full flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={onToggleShuffle}
              aria-label="Aleatorio"
              className={`w-10 h-10 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                shuffle
                  ? `${accent.textClass} ${accent.softBgClass}`
                  : "text-neutral-400 hover:text-white"
              }`}
            >
              <Shuffle className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={onPrev}
              disabled={!hasTracks}
              aria-label="Canción anterior"
              className="w-11 h-11 rounded-full text-neutral-200 hover:text-white hover:bg-white/5 disabled:opacity-35 flex items-center justify-center transition-colors cursor-pointer"
            >
              <SkipBack className="w-5 h-5 fill-current" />
            </button>

            <button
              type="button"
              onClick={onTogglePlay}
              disabled={!hasTracks}
              aria-label={state.isPlaying ? "Pausar" : "Reproducir"}
              className="w-14 h-14 rounded-full bg-white text-black hover:scale-105 active:scale-95 disabled:opacity-35 flex items-center justify-center transition-transform cursor-pointer shadow-lg"
            >
              {state.isPlaying ? (
                <Pause className="w-6 h-6 fill-current" />
              ) : (
                <Play className="w-6 h-6 fill-current ml-0.5" />
              )}
            </button>

            <button
              type="button"
              onClick={onNext}
              disabled={!hasTracks}
              aria-label="Siguiente canción"
              className="w-11 h-11 rounded-full text-neutral-200 hover:text-white hover:bg-white/5 disabled:opacity-35 flex items-center justify-center transition-colors cursor-pointer"
            >
              <SkipForward className="w-5 h-5 fill-current" />
            </button>

            <button
              type="button"
              onClick={onToggleRepeat}
              aria-label="Repetir"
              className={`w-10 h-10 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                repeat
                  ? `${accent.textClass} ${accent.softBgClass}`
                  : "text-neutral-400 hover:text-white"
              }`}
            >
              <Repeat className="w-4 h-4" />
            </button>
          </div>

          {/* Volume & FM Controls */}
          <div className="w-full pt-2 border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-2.5 flex-1 min-w-[140px]">
              <Volume2 className="w-4 h-4 text-neutral-400 shrink-0" />
              <input
                type="range"
                min={0}
                max={1}
                step={0.02}
                value={masterVolume}
                onChange={(e) => onVolumeChange(parseFloat(e.target.value))}
                aria-label="Volumen"
                className="w-full studio-slider"
              />
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onToggleFm}
                className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors flex items-center gap-1.5 cursor-pointer ${
                  fmEnabled
                    ? "bg-white text-black border-white"
                    : "bg-white/5 text-neutral-300 border-white/10 hover:text-white"
                }`}
              >
                <Radio className="w-3.5 h-3.5" />
                <span>Radio FM</span>
              </button>

              {state.djStatus === "speaking" ? (
                <button
                  type="button"
                  onClick={onStopSpeaking}
                  className="px-3 py-1.5 rounded-full bg-red-500/20 border border-red-500/40 text-xs font-medium text-red-200 flex items-center gap-1.5 cursor-pointer"
                >
                  <VolumeX className="w-3.5 h-3.5" />
                  <span>Cortar voz</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!hasTracks || state.djStatus === "generating"}
                  onClick={onSpeakNow}
                  className="px-3 py-1.5 rounded-full bg-white/10 hover:bg-white/15 disabled:opacity-40 text-xs font-medium text-white flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <Mic className="w-3.5 h-3.5" />
                  <span>{state.djStatus === "generating" ? "Cargando..." : "Locutor"}</span>
                </button>
              )}
            </div>
          </div>

          <div className="w-full h-7 opacity-80">
            <canvas ref={canvasRef} className="w-full h-full block" />
          </div>
        </div>
      </div>
    </div>
  );
}
