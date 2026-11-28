import { useRef, useState } from "react";
import {
  Disc3,
  Download,
  FolderUp,
  ListMusic,
  Loader2,
  Mic,
  Play,
  Plus,
  Trash2,
  WifiOff,
} from "lucide-react";
import type {
  OfflineTrackRecord,
  SavedDjProfile,
  SavedPlaylist,
  Track,
  UserPreferences,
} from "../types";
import { analyzeLocalAudioFile } from "../audio/AudioAnalyzer";
import { ACCENT_THEMES, BACKGROUND_THEMES } from "../constants/themes";
import { PlaylistQueue } from "./PlaylistQueue";

type SavedSubTab = "offline" | "playlists" | "cola" | "locutores";

interface SavedHubPanelProps {
  preferences: UserPreferences;
  onToggleOfflineMode: (enabled: boolean) => void;
  offlineRecords: OfflineTrackRecord[];
  onPlayOfflineTrack: (storageId: string) => void;
  onAddOfflineToQueue: (storageId: string) => void;
  onDeleteOfflineTrack: (storageId: string) => void;
  onSaveLocalFileOffline: (track: Track, file: File) => Promise<void>;
  savedPlaylists: SavedPlaylist[];
  onLoadPlaylist: (pl: SavedPlaylist, playNow: boolean) => void;
  onDeletePlaylist: (id: string) => void;
  onImportSpotifyPlaylist?: (url: string, action: "play" | "save") => Promise<string | null>;
  savedDjs: SavedDjProfile[];
  onLoadDjProfile: (profile: SavedDjProfile) => void;
  onDeleteDjProfile: (id: string) => void;
  // Active Queue props
  tracks: Track[];
  currentTrack: Track | null;
  smartMixEnabled: boolean;
  autoRefillQueue: boolean;
  refillingQueue: boolean;
  offlineIds: Set<string>;
  downloadingTrackId: string | null;
  onDownloadOffline: (track: Track) => void;
  onPlayTrack: (track: Track) => void;
  onMoveTrack: (index: number, dir: -1 | 1) => void;
  onRemoveTrack: (id: string) => void;
  onSortSmartMix: () => void;
  onOpenSearch: () => void;
  onSavePlaylist: (name: string) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function SavedHubPanel({
  preferences,
  onToggleOfflineMode,
  offlineRecords,
  onPlayOfflineTrack,
  onAddOfflineToQueue,
  onDeleteOfflineTrack,
  onSaveLocalFileOffline,
  savedPlaylists,
  onLoadPlaylist,
  onDeletePlaylist,
  onImportSpotifyPlaylist,
  savedDjs,
  onLoadDjProfile,
  onDeleteDjProfile,
  tracks,
  currentTrack,
  smartMixEnabled,
  autoRefillQueue,
  refillingQueue,
  offlineIds,
  downloadingTrackId,
  onDownloadOffline,
  onPlayTrack,
  onMoveTrack,
  onRemoveTrack,
  onSortSmartMix,
  onOpenSearch,
  onSavePlaylist,
}: SavedHubPanelProps) {
  const [subTab, setSubTab] = useState<SavedSubTab>("offline");
  const [uploading, setUploading] = useState(false);
  const [spotifyUrl, setSpotifyUrl] = useState("");
  const [importingSp, setImportingSp] = useState(false);
  const [spStatus, setSpStatus] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const accent = ACCENT_THEMES[preferences.accent];
  const bg = BACKGROUND_THEMES[preferences.background];

  const handleSpotifyImport = async (action: "play" | "save") => {
    const trimmed = spotifyUrl.trim();
    if (!trimmed || !onImportSpotifyPlaylist) return;
    setImportingSp(true);
    setSpStatus(null);
    try {
      const msg = await onImportSpotifyPlaylist(trimmed, action);
      if (msg) {
        setSpStatus(msg);
        setSpotifyUrl("");
      }
    } catch (err: any) {
      setSpStatus(err?.message || "No se pudo importar esta playlist de Spotify.");
    } finally {
      setImportingSp(false);
    }
  };

  const handleImportOfflineFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploading(true);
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
        const artist = parts.length >= 2 ? parts[0].trim() : "Guardado Local";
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
      }
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Guardados Sub-Navigation */}
      <div className={`${bg.cardBg} rounded-3xl p-2 flex flex-wrap gap-1.5`}>
        <button
          type="button"
          onClick={() => setSubTab("offline")}
          className={`flex-1 min-w-[120px] px-3 py-2.5 rounded-2xl text-xs font-medium transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
            subTab === "offline"
              ? "bg-white text-black font-semibold shadow-sm"
              : "text-neutral-300 hover:text-white hover:bg-white/[0.06]"
          }`}
        >
          <Download className="w-3.5 h-3.5" />
          <span>Sin Conexión ({offlineRecords.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setSubTab("cola")}
          className={`flex-1 min-w-[110px] px-3 py-2 rounded-xl text-xs font-medium transition-colors flex items-center justify-center gap-1.5 cursor-pointer ${
            subTab === "cola"
              ? "bg-white text-black font-semibold"
              : "text-neutral-300 hover:text-white hover:bg-white/5"
          }`}
        >
          <Disc3 className="w-3.5 h-3.5" />
          <span>Cola ({tracks.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setSubTab("playlists")}
          className={`flex-1 min-w-[110px] px-3 py-2 rounded-xl text-xs font-medium transition-colors flex items-center justify-center gap-1.5 cursor-pointer ${
            subTab === "playlists"
              ? "bg-white text-black font-semibold"
              : "text-neutral-300 hover:text-white hover:bg-white/5"
          }`}
        >
          <ListMusic className="w-3.5 h-3.5" />
          <span>Playlists ({savedPlaylists.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setSubTab("locutores")}
          className={`flex-1 min-w-[110px] px-3 py-2 rounded-xl text-xs font-medium transition-colors flex items-center justify-center gap-1.5 cursor-pointer ${
            subTab === "locutores"
              ? "bg-white text-black font-semibold"
              : "text-neutral-300 hover:text-white hover:bg-white/5"
          }`}
        >
          <Mic className="w-3.5 h-3.5" />
          <span>Locutores ({savedDjs.length})</span>
        </button>
      </div>

      {/* OFFLINE DOWNLOADS VAULT */}
      {subTab === "offline" && (
        <div className={`${bg.cardBg} rounded-3xl p-5 sm:p-6 space-y-5`}>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-white font-[family-name:var(--font-display)] flex items-center gap-2">
                <WifiOff className={`w-4 h-4 ${accent.textClass}`} />
                <span>Biblioteca Sin Conexión</span>
              </h2>
              <p className="text-xs text-neutral-400">
                Todas las canciones descargadas o archivos MP3/WAV guardados se almacenan en tu dispositivo para escuchar sin internet.
              </p>
            </div>

            <label className="flex items-center gap-2.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={preferences.offlineMode}
                onChange={(e) => onToggleOfflineMode(e.target.checked)}
                className="sr-only"
              />
              <span
                className={`w-10 h-5 rounded-full transition-colors relative inline-flex items-center ${
                  preferences.offlineMode ? accent.bgClass : "bg-white/15"
                }`}
              >
                <span
                  className={`w-3.5 h-3.5 rounded-full bg-white transition-transform ${
                    preferences.offlineMode ? "translate-x-5.5" : "translate-x-1"
                  }`}
                />
              </span>
              <span className="text-xs font-medium text-neutral-200 whitespace-nowrap">
                Modo Sin Conexión
              </span>
            </label>
          </div>

          {/* Import local audio files permanently to IndexedDB */}
          <div className={`${bg.innerBg} border border-white/[0.08] rounded-xl p-4 flex flex-wrap items-center justify-between gap-3`}>
            <div className="text-xs text-neutral-300">
              ¿Tienes MP3, WAV o M4A completos en tu equipo? Guárdalos aquí para mezclarlos offline siempre.
            </div>
            <input
              ref={fileRef}
              type="file"
              multiple
              accept="audio/*"
              className="hidden"
              onChange={(e) => {
                void handleImportOfflineFiles(e.target.files);
                e.target.value = "";
              }}
            />
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileRef.current?.click()}
              className="px-4 py-2 rounded-full bg-white/10 hover:bg-white/15 text-xs font-semibold text-white transition-colors cursor-pointer flex items-center gap-1.5"
            >
              <FolderUp className="w-3.5 h-3.5" />
              <span>{uploading ? "Guardando..." : "Importar MP3 / audio"}</span>
            </button>
          </div>

          {offlineRecords.length === 0 ? (
            <div className="py-10 text-center space-y-2.5">
              <Download className="w-7 h-7 text-neutral-500 mx-auto" />
              <p className="text-sm font-medium text-neutral-300">
                Aún no has descargado canciones sin conexión
              </p>
              <p className="text-xs text-neutral-500 max-w-sm mx-auto">
                Pulsa el icono de descarga en cualquier resultado del Buscador, el Reproductor o la Cola para guardarlo aquí.
              </p>
              <button
                type="button"
                onClick={onOpenSearch}
                className="px-4 py-2 rounded-full bg-white text-black hover:bg-neutral-200 text-xs font-semibold cursor-pointer"
              >
                Buscar canciones para descargar
              </button>
            </div>
          ) : (
            <div className={`divide-y divide-white/[0.06] border border-white/[0.08] rounded-xl overflow-hidden ${bg.innerBg}`}>
              {offlineRecords.map((rec) => (
                <div
                  key={rec.id}
                  className="p-3.5 flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 hover:bg-white/[0.03]"
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    {rec.track.thumbnail ? (
                      <img
                        src={rec.track.thumbnail}
                        alt={rec.track.title}
                        referrerPolicy="no-referrer"
                        className="w-11 h-11 rounded-lg object-cover shrink-0 bg-white/5"
                      />
                    ) : (
                      <div className="w-11 h-11 rounded-lg bg-white/5 flex items-center justify-center shrink-0 text-neutral-400">
                        <Disc3 className="w-5 h-5" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-white truncate">
                        {rec.track.title}
                      </div>
                      <div className="text-xs text-neutral-400 flex items-center gap-1.5 truncate">
                        <span className="truncate">{rec.track.artist}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">{formatBytes(rec.sizeBytes)}</span>
                        <span aria-hidden="true">·</span>
                        <span className={accent.textClass}>
                          {rec.isPreviewOnly ? "Audio offline (clip)" : "Audio completo offline"}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onAddOfflineToQueue(rec.id)}
                      className="px-2.5 py-1.5 rounded-full bg-white/10 hover:bg-white/15 text-xs font-medium text-white cursor-pointer flex items-center gap-1"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Cola</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onPlayOfflineTrack(rec.id)}
                      className="px-3.5 py-1.5 rounded-full bg-white hover:bg-neutral-200 text-xs font-semibold text-black cursor-pointer flex items-center gap-1"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      <span>Sonar</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteOfflineTrack(rec.id)}
                      aria-label="Eliminar descarga"
                      className="p-2 rounded-lg hover:bg-red-500/20 text-neutral-400 hover:text-red-300 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* CURRENT QUEUE */}
      {subTab === "cola" && (
        <PlaylistQueue
          tracks={tracks}
          currentTrack={currentTrack}
          smartMixEnabled={smartMixEnabled}
          autoRefillQueue={autoRefillQueue}
          refillingQueue={refillingQueue}
          preferences={preferences}
          offlineIds={offlineIds}
          downloadingTrackId={downloadingTrackId}
          onDownloadOffline={onDownloadOffline}
          onPlayTrack={onPlayTrack}
          onMoveTrack={onMoveTrack}
          onRemoveTrack={onRemoveTrack}
          onSortSmartMix={onSortSmartMix}
          onOpenSearch={onOpenSearch}
          onSavePlaylist={onSavePlaylist}
        />
      )}

      {/* SAVED PLAYLISTS */}
      {subTab === "playlists" && (
        <div className={`${bg.cardBg} rounded-3xl p-5 sm:p-6 space-y-4`}>
          <div>
            <h2 className="text-base font-semibold text-white font-[family-name:var(--font-display)]">
              Playlists Guardadas & Importar de Spotify
            </h2>
            <p className="text-xs text-neutral-400 mt-0.5">
              Pega el enlace de cualquier playlist o álbum público de Spotify para importar todas sus canciones sin límite.
            </p>
          </div>

          {onImportSpotifyPlaylist && (
            <div className={`${bg.innerBg} border border-white/[0.08] rounded-xl p-3.5 space-y-2.5`}>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={spotifyUrl}
                  onChange={(e) => setSpotifyUrl(e.target.value)}
                  placeholder="https://open.spotify.com/playlist/..."
                  className="flex-1 px-3.5 py-2 rounded-xl bg-black/35 border border-white/10 text-xs text-white placeholder:text-neutral-500 focus:outline-none focus:border-white/35"
                />
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={importingSp || !spotifyUrl.trim()}
                    onClick={() => void handleSpotifyImport("save")}
                    className="px-3.5 py-2 rounded-full bg-white/10 hover:bg-white/15 disabled:opacity-45 text-xs font-medium text-white cursor-pointer flex items-center gap-1.5"
                  >
                    {importingSp && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>Importar y guardar</span>
                  </button>
                  <button
                    type="button"
                    disabled={importingSp || !spotifyUrl.trim()}
                    onClick={() => void handleSpotifyImport("play")}
                    className="px-3.5 py-2 rounded-full bg-white hover:bg-neutral-200 disabled:opacity-45 text-xs font-semibold text-black cursor-pointer flex items-center gap-1"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    <span>Sonar</span>
                  </button>
                </div>
              </div>
              {spStatus && (
                <p className="text-xs text-neutral-200">{spStatus}</p>
              )}
            </div>
          )}

          {savedPlaylists.length === 0 ? (
            <div className="py-10 text-center space-y-2">
              <ListMusic className="w-7 h-7 text-neutral-500 mx-auto" />
              <p className="text-sm text-neutral-300 font-medium">
                Todavía no has guardado ninguna playlist
              </p>
              <p className="text-xs text-neutral-500">
                Arma una cola y pulsa «Guardar playlist» para verla aquí.
              </p>
            </div>
          ) : (
            <div className={`divide-y divide-white/[0.06] border border-white/[0.08] rounded-xl overflow-hidden ${bg.innerBg}`}>
              {savedPlaylists.map((pl) => (
                <div
                  key={pl.id}
                  className="p-3.5 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-white truncate">
                      {pl.name}
                    </div>
                    <div className="text-xs text-neutral-400">
                      {pl.tracks.length} {pl.tracks.length === 1 ? "canción" : "canciones"}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onLoadPlaylist(pl, true)}
                      className="px-3.5 py-1.5 rounded-full bg-white text-black hover:bg-neutral-200 text-xs font-semibold cursor-pointer"
                    >
                      Sonar
                    </button>
                    <button
                      type="button"
                      onClick={() => onLoadPlaylist(pl, false)}
                      className="px-3 py-1.5 rounded-full bg-white/10 hover:bg-white/15 text-xs font-medium text-white cursor-pointer"
                    >
                      Cargar
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeletePlaylist(pl.id)}
                      aria-label="Eliminar playlist"
                      className="p-1.5 rounded-lg hover:bg-red-500/20 text-neutral-400 hover:text-red-300 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* SAVED DJ PROFILES */}
      {subTab === "locutores" && (
        <div className={`${bg.cardBg} rounded-3xl p-5 sm:p-6 space-y-4`}>
          <div>
            <h2 className="text-base font-semibold text-white font-[family-name:var(--font-display)]">
              Locutores Guardados
            </h2>
            <p className="text-xs text-neutral-400 mt-0.5">
              Perfiles personalizados de radio FM que guardaste desde Ajustes.
            </p>
          </div>

          {savedDjs.length === 0 ? (
            <div className="py-10 text-center space-y-2">
              <Mic className="w-7 h-7 text-neutral-500 mx-auto" />
              <p className="text-sm text-neutral-300 font-medium">
                No tienes locutores guardados aún
              </p>
              <p className="text-xs text-neutral-500">
                Crea o edita tu locutor en Ajustes → Locutor FM y guárdalo para cargarlo rápido aquí.
              </p>
            </div>
          ) : (
            <div className={`divide-y divide-white/[0.06] border border-white/[0.08] rounded-xl overflow-hidden ${bg.innerBg}`}>
              {savedDjs.map((dj) => (
                <div
                  key={dj.id}
                  className="p-3.5 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-white truncate">
                      {dj.name}
                    </div>
                    <div className="text-xs text-neutral-400 truncate">
                      {dj.config.stationName} · {dj.config.format === "duo" ? "Dúo" : "1 locutor"}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onLoadDjProfile(dj)}
                      className="px-3.5 py-1.5 rounded-full bg-white text-black hover:bg-neutral-200 text-xs font-semibold cursor-pointer"
                    >
                      Activar
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteDjProfile(dj.id)}
                      aria-label="Eliminar locutor"
                      className="p-1.5 rounded-lg hover:bg-red-500/20 text-neutral-400 hover:text-red-300 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
