import { useEffect, useRef, useState } from "react";
import {
  Check,
  Clock,
  Download,
  FolderUp,
  ListPlus,
  Loader2,
  Music2,
  Play,
  Plus,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react";
import type { SpotifyPlaylistInfo, Track, UserPreferences } from "../types";
import { analyzeLocalAudioFile } from "../audio/AudioAnalyzer";
import { getOfflineStorageId } from "../storage/OfflineStore";
import { formatTime, sourceLabel } from "../constants/stations";
import { ACCENT_THEMES, BACKGROUND_THEMES } from "../constants/themes";

interface MediaSourcePanelProps {
  onAddTrack: (track: Track, playNow?: boolean, insertNext?: boolean) => void;
  onImportTracksBatch?: (
    tracks: Track[],
    options: { playNow?: boolean; saveAsName?: string }
  ) => void;
  preferences: UserPreferences;
  offlineIds: Set<string>;
  downloadingTrackId: string | null;
  onDownloadOffline: (track: Track) => void;
  onSaveLocalFileOffline: (track: Track, file: File) => Promise<void>;
  onGenerateSmartMix: (
    prompt: string,
    count: number,
    replaceAndPlay: boolean
  ) => Promise<void>;
  generatingSmartMix: boolean;
  smartMixError: string | null;
}

type SearchFilter = "all" | "audio_topic" | "spotify" | "local";

interface ResolvedResult {
  youtubeId: string;
  searchQuery?: string;
  title: string;
  artist: string;
  durationSec: number;
  durationLabel: string;
  thumbnail: string;
  source: "youtube" | "spotify";
  spotifyUrl?: string;
  bpm: number;
  musicalKey: string;
  camelot: string;
}

const SEARCH_HISTORY_KEY = "wavly_search_history_v1";

export function MediaSourcePanel({
  onAddTrack,
  onImportTracksBatch,
  preferences,
  offlineIds,
  downloadingTrackId,
  onDownloadOffline,
  onSaveLocalFileOffline,
  onGenerateSmartMix,
  generatingSmartMix,
  smartMixError,
}: MediaSourcePanelProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<SearchFilter>("all");
  const [searching, setSearching] = useState(false);
  const [analyzingFiles, setAnalyzingFiles] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<ResolvedResult[]>([]);
  const [playlistInfo, setPlaylistInfo] = useState<SpotifyPlaylistInfo | null>(null);
  const [importFeedback, setImportFeedback] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);

  const [mixPrompt, setMixPrompt] = useState(preferences.musicTastes || "");
  const [mixCount, setMixCount] = useState(6);

  const [history, setHistory] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem(SEARCH_HISTORY_KEY);
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  const accent = ACCENT_THEMES[preferences.accent];
  const bg = BACKGROUND_THEMES[preferences.background];

  useEffect(() => {
    try {
      localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(history));
    } catch {
      // ignore
    }
  }, [history]);

  const recordSearchHistory = (term: string) => {
    if (/^https?:\/\//i.test(term) || term.startsWith("spotify:")) return;
    setHistory((prev) =>
      [term, ...prev.filter((h) => h.toLowerCase() !== term.toLowerCase())].slice(0, 6)
    );
  };

  const handleLocalFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setAnalyzingFiles(true);
    try {
      for (const file of Array.from(files)) {
        if (
          !file.type.startsWith("audio/") &&
          !/\.(mp3|wav|ogg|flac|m4a|aac)$/i.test(file.name)
        ) {
          continue;
        }
        const blobUrl = URL.createObjectURL(file);
        const analysis = await analyzeLocalAudioFile(file);
        const cleanName = file.name.replace(/\.[^/.]+$/, "");
        const parts = cleanName.split(" - ");
        const artist = parts.length >= 2 ? parts[0].trim() : "Archivo Local";
        const title =
          parts.length >= 2 ? parts.slice(1).join(" - ").trim() : cleanName;

        const newTrack: Track = {
          id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          title,
          artist,
          source: "local",
          durationSec: analysis.durationSec,
          url: blobUrl,
          bpm: analysis.bpm,
          musicalKey: analysis.musicalKey,
          camelot: analysis.camelot,
        };
        await onSaveLocalFileOffline(newTrack, file);
        onAddTrack(newTrack);
      }
    } finally {
      setAnalyzingFiles(false);
    }
  };

  const runSearch = async (searchText: string, overrideFilter?: SearchFilter) => {
    const trimmed = searchText.trim();
    if (!trimmed) return;
    const activeFilter = overrideFilter ?? filter;
    setQuery(trimmed);
    setSearching(true);
    setError(null);
    setPlaylistInfo(null);
    setImportFeedback(null);
    recordSearchHistory(trimmed);

    try {
      const res = await fetch("/api/resolve-media", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          queryOrUrl: trimmed,
          filter: activeFilter === "audio_topic" ? "audio_topic" : "all",
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || "No se pudo encontrar la canción.");
      }
      setResults(data.results || []);
      setPlaylistInfo(data.playlistInfo || null);
      if (!data.results || data.results.length === 0) {
        setError("Sin resultados para esa búsqueda o enlace.");
      }
    } catch (err: any) {
      setError(err?.message || "Error al conectar con el servidor de música.");
    } finally {
      setSearching(false);
    }
  };

  const buildRemoteTrack = (item: ResolvedResult, index = 0): Track => ({
    id: `${item.source}-${item.youtubeId || "lazy"}-${Date.now()}-${index}-${Math.random()
      .toString(36)
      .slice(2, 5)}`,
    title: item.title,
    artist: item.artist,
    source: item.source,
    durationSec: item.durationSec,
    youtubeId: item.youtubeId || "",
    searchQuery: item.searchQuery || `${item.artist} ${item.title}`,
    spotifyUrl: item.spotifyUrl,
    thumbnail: item.thumbnail,
    bpm: item.bpm || 120,
    musicalKey: item.musicalKey || "A min",
    camelot: item.camelot || "8A",
  });

  const handleBatchImport = (options: { playNow?: boolean; saveAsName?: string }) => {
    if (results.length === 0) return;
    const built = results.map((r, idx) => buildRemoteTrack(r, idx));
    if (onImportTracksBatch) {
      onImportTracksBatch(built, options);
    } else {
      built.forEach((tr, i) => onAddTrack(tr, Boolean(options.playNow && i === 0), false));
    }
    if (options.saveAsName) {
      setImportFeedback(`Playlist "${options.saveAsName}" guardada en Guardados (${built.length} pistas).`);
    } else if (options.playNow) {
      setImportFeedback(`Importadas ${built.length} canciones a la cola y sonando.`);
    } else {
      setImportFeedback(`Se añadieron ${built.length} canciones a tu cola.`);
    }
  };

  const handleFilterChange = (nextFilter: SearchFilter) => {
    setFilter(nextFilter);
    if (nextFilter === "local") {
      fileInputRef.current?.click();
      return;
    }
    if (nextFilter === "spotify") {
      searchInputRef.current?.focus();
    }
    if (query.trim() && (nextFilter === "all" || nextFilter === "audio_topic")) {
      void runSearch(query, nextFilter);
    }
  };

  const placeholderText =
    filter === "spotify"
      ? "Pega enlace de canción, álbum o playlist de Spotify..."
      : filter === "audio_topic"
      ? "Busca artista o canción (priorizando versión audio limpia)..."
      : "Busca canción o pega link de YouTube / Playlist Spotify...";

  return (
    <div className="space-y-5">
      {/* Main Search Card */}
      <div className={`${bg.cardBg} rounded-3xl p-5 sm:p-6 space-y-4`}>
        <div>
          <h2 className="text-base font-semibold text-white font-[family-name:var(--font-display)]">
            Buscador y Spotify Playlists
          </h2>
          <p className="text-xs text-neutral-400 mt-0.5">
            Busca canciones, importa playlists públicas completas sin límite o descarga temas para escuchar sin conexión.
          </p>
        </div>

        <div className={`flex flex-wrap gap-1.5 p-1 ${bg.innerBg} border border-white/[0.08] rounded-xl`}>
          {(
            [
              ["all", "Todo"],
              ["audio_topic", "Solo Audio"],
              ["spotify", "Enlace Spotify"],
              ["local", "Archivos Locales"],
            ] as Array<[SearchFilter, string]>
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => handleFilterChange(key)}
              className={`flex-1 min-w-[95px] px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                filter === key
                  ? "bg-white text-black font-semibold"
                  : "text-neutral-300 hover:text-white hover:bg-white/5"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runSearch(query);
          }}
          className="flex items-center gap-2"
        >
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-neutral-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={placeholderText}
              className={`w-full pl-10 pr-4 py-2.5 rounded-full ${bg.innerBg} border border-white/10 text-sm text-white placeholder:text-neutral-500 focus:outline-none focus:border-white/35`}
            />
          </div>
          <button
            type="submit"
            disabled={searching}
            className="px-5 py-2.5 rounded-full bg-white hover:bg-neutral-200 disabled:opacity-50 text-xs font-semibold text-black transition-colors whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-2"
          >
            {searching ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
            <span>{searching ? "Buscando" : "Buscar"}</span>
          </button>
        </form>

        {history.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-neutral-500 flex items-center gap-1">
              <Clock className="w-3 h-3" />
              <span>Recientes:</span>
            </span>
            {history.map((term) => (
              <button
                key={term}
                type="button"
                onClick={() => void runSearch(term)}
                className="px-2.5 py-1 rounded-full bg-white/[0.06] hover:bg-white/[0.12] text-neutral-300 hover:text-white transition-colors cursor-pointer"
              >
                {term}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setHistory([])}
              title="Limpiar historial"
              className="p-1 text-neutral-500 hover:text-neutral-300 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {error && (
          <p className="text-xs text-red-300 bg-red-500/10 border border-red-500/20 rounded-xl px-3.5 py-2.5">
            {error}
          </p>
        )}

        {searching && (
          <div className="space-y-2 pt-1">
            {[1, 2, 3, 4].map((idx) => (
              <div key={idx} className="h-14 rounded-xl bg-white/5 animate-pulse" />
            ))}
          </div>
        )}

        {!searching && playlistInfo && (
          <div className={`${bg.innerBg} border border-white/15 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4`}>
            <div className="flex items-center gap-3.5 min-w-0">
              {playlistInfo.cover ? (
                <img
                  src={playlistInfo.cover}
                  alt={playlistInfo.title}
                  referrerPolicy="no-referrer"
                  className="w-14 h-14 rounded-xl object-cover shrink-0 bg-white/5"
                />
              ) : (
                <div className="w-14 h-14 rounded-xl bg-white/10 flex items-center justify-center shrink-0">
                  <Music2 className="w-6 h-6 text-neutral-300" />
                </div>
              )}
              <div className="min-w-0 space-y-0.5">
                <div className="text-sm font-semibold text-white truncate">
                  {playlistInfo.title}
                </div>
                <div className="text-xs text-neutral-400">
                  Playlist de Spotify · {playlistInfo.importedCount} de {playlistInfo.totalCount} canciones importadas
                </div>
                {importFeedback && (
                  <div className={`text-[11px] font-medium ${accent.textClass}`}>
                    {importFeedback}
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => handleBatchImport({ playNow: true })}
                className="px-4 py-2 rounded-full bg-white hover:bg-neutral-200 text-xs font-semibold text-black transition-colors cursor-pointer flex items-center gap-1.5"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>Importar y sonar</span>
              </button>
              <button
                type="button"
                onClick={() => handleBatchImport({ playNow: false })}
                className="px-3.5 py-2 rounded-full bg-white/10 hover:bg-white/15 text-xs font-medium text-white transition-colors cursor-pointer flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>A la cola</span>
              </button>
              <button
                type="button"
                onClick={() => handleBatchImport({ saveAsName: playlistInfo.title })}
                className={`px-3.5 py-2 rounded-full border ${accent.borderClass} ${accent.softBgClass} ${accent.textClass} text-xs font-medium transition-colors cursor-pointer`}
              >
                Guardar playlist
              </button>
            </div>
          </div>
        )}

        {!searching && results.length > 0 && (
          <div className={`divide-y divide-white/[0.06] border border-white/[0.08] rounded-2xl overflow-hidden ${bg.innerBg}`}>
            {results.map((item, idx) => {
              const built = buildRemoteTrack(item, idx);
              const storageId = getOfflineStorageId(built);
              const isSavedOffline = offlineIds.has(storageId);
              const isDl = Boolean(
                item.youtubeId &&
                  downloadingTrackId &&
                  downloadingTrackId.includes(item.youtubeId)
              );

              return (
                <div
                  key={`${item.youtubeId || item.title}-${idx}`}
                  className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 px-3.5 py-3 hover:bg-white/[0.04] transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    {item.thumbnail ? (
                      <img
                        src={item.thumbnail}
                        alt={item.title}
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
                        {item.title}
                      </div>
                      <div className="text-xs text-neutral-400 flex items-center gap-1.5 truncate">
                        <span className="truncate">{item.artist}</span>
                        <span aria-hidden="true">·</span>
                        <span>{sourceLabel(item.source)}</span>
                        {preferences.showMusicalTheory && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">{item.bpm} BPM</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono">{item.camelot}</span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {formatTime(item.durationSec)}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={isDl}
                      onClick={() => onDownloadOffline(built)}
                      title={
                        isSavedOffline
                          ? "Guardada sin conexión"
                          : "Descargar para sin conexión"
                      }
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
                      onClick={() => onAddTrack(built, false, true)}
                      title="Poner justo después de la canción actual"
                      className="px-2.5 py-1.5 rounded-full bg-white/[0.07] hover:bg-white/[0.14] text-xs font-medium text-neutral-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1"
                    >
                      <ListPlus className="w-3.5 h-3.5" />
                      <span>Siguiente</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onAddTrack(built, false, false)}
                      className="px-2.5 py-1.5 rounded-full bg-white/10 hover:bg-white/15 text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Cola</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onAddTrack(built, true, false)}
                      className="px-3.5 py-1.5 rounded-full bg-white hover:bg-neutral-200 text-xs font-semibold text-black transition-colors whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1"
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

      {/* Instant Smart Mix Generator inside Buscador */}
      <div className={`${bg.cardBg} rounded-3xl p-5 sm:p-6 space-y-4`}>
        <div className="space-y-1">
          <h3 className="text-sm font-semibold text-white flex items-center gap-2 font-[family-name:var(--font-display)]">
            <Sparkles className={`w-4 h-4 ${accent.textClass}`} />
            <span>Crear Mix Inteligente en segundos</span>
          </h3>
          <p className="text-xs text-neutral-400">
            Escribe un estilo, artista o vibra para generar una playlist armada por BPM y tonalidad compatible.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            value={mixPrompt}
            onChange={(e) => setMixPrompt(e.target.value)}
            placeholder="Ej. Bad Bunny, reguetón, bachata nocturna, Radiohead..."
            className={`flex-1 px-4 py-2.5 rounded-xl ${bg.innerBg} border border-white/10 text-sm text-white placeholder:text-neutral-500 focus:outline-none focus:border-white/35`}
          />
          <select
            value={mixCount}
            onChange={(e) => setMixCount(parseInt(e.target.value, 10))}
            aria-label="Cantidad de canciones"
            className={`px-3.5 py-2.5 rounded-xl ${bg.innerBg} border border-white/10 text-xs font-medium text-white focus:outline-none`}
          >
            <option value={5}>5 canciones</option>
            <option value={8}>8 canciones</option>
            <option value={10}>10 canciones</option>
          </select>
        </div>

        {smartMixError && (
          <p className="text-xs text-red-300 bg-red-500/10 border border-red-500/20 rounded-xl px-3.5 py-2.5">
            {smartMixError}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={generatingSmartMix}
            onClick={() => void onGenerateSmartMix(mixPrompt, mixCount, true)}
            className="px-4 py-2 rounded-full bg-white hover:bg-neutral-200 disabled:opacity-50 text-xs font-semibold text-black transition-colors cursor-pointer flex items-center gap-1.5"
          >
            {generatingSmartMix ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Play className="w-3.5 h-3.5 fill-current" />
            )}
            <span>{generatingSmartMix ? "Creando Mix..." : "Crear y sonar"}</span>
          </button>

          <button
            type="button"
            disabled={generatingSmartMix}
            onClick={() => void onGenerateSmartMix(mixPrompt, mixCount, false)}
            className="px-4 py-2 rounded-full bg-white/10 hover:bg-white/15 disabled:opacity-50 text-xs font-medium text-white transition-colors cursor-pointer flex items-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Añadir a cola</span>
          </button>
        </div>
      </div>

      {/* Local Audio Files Dropzone (Automatically persisted offline!) */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragActive(false);
          void handleLocalFiles(e.dataTransfer.files);
        }}
        className={`border border-dashed rounded-2xl p-5 transition-colors flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 ${
          dragActive
            ? `${accent.borderClass} ${accent.softBgClass}`
            : `border-white/15 ${bg.cardBg}`
        }`}
      >
        <div className="flex items-center gap-4">
          <div className="w-11 h-11 rounded-xl bg-white/[0.06] border border-white/10 flex items-center justify-center shrink-0 text-neutral-200">
            {analyzingFiles ? (
              <Loader2 className="w-5 h-5 animate-spin" />
            ) : (
              <FolderUp className="w-5 h-5" />
            )}
          </div>
          <div>
            <h3 className="text-sm font-semibold text-white">
              Subir archivos locales (MP3, WAV, FLAC, M4A)
            </h3>
            <p className="text-xs text-neutral-400 mt-0.5">
              Se analizan con BPM/escala real para cortes rítmicos y quedan guardados para modo sin conexión.
            </p>
          </div>
        </div>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="audio/*"
          className="hidden"
          onChange={(e) => {
            void handleLocalFiles(e.target.files);
            e.target.value = "";
          }}
        />
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={analyzingFiles}
          className="px-4 py-2 rounded-full bg-white/10 hover:bg-white/15 text-xs font-semibold text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          {analyzingFiles ? "Analizando..." : "Elegir archivos"}
        </button>
      </div>
    </div>
  );
}
