import { useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  BookmarkPlus,
  Check,
  Disc3,
  Download,
  Loader2,
  Play,
  Sparkles,
  Trash2,
} from "lucide-react";
import type { Track, UserPreferences } from "../types";
import { scoreTrackCompatibility } from "../audio/AudioAnalyzer";
import { getOfflineStorageId } from "../storage/OfflineStore";
import { formatTime, sourceLabel } from "../constants/stations";
import { ACCENT_THEMES, BACKGROUND_THEMES } from "../constants/themes";

interface PlaylistQueueProps {
  tracks: Track[];
  currentTrack: Track | null;
  smartMixEnabled: boolean;
  autoRefillQueue: boolean;
  refillingQueue: boolean;
  preferences: UserPreferences;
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

export function PlaylistQueue({
  tracks,
  currentTrack,
  smartMixEnabled,
  autoRefillQueue,
  refillingQueue,
  preferences,
  offlineIds,
  downloadingTrackId,
  onDownloadOffline,
  onPlayTrack,
  onMoveTrack,
  onRemoveTrack,
  onSortSmartMix,
  onOpenSearch,
  onSavePlaylist,
}: PlaylistQueueProps) {
  const [saveOpen, setSaveOpen] = useState(false);
  const [playlistName, setPlaylistName] = useState("");

  const accent = ACCENT_THEMES[preferences.accent];
  const bg = BACKGROUND_THEMES[preferences.background];

  const submitSave = () => {
    const clean = playlistName.trim() || `Mi Mix (${tracks.length} pistas)`;
    onSavePlaylist(clean);
    setPlaylistName("");
    setSaveOpen(false);
  };

  return (
    <div className={`${bg.cardBg} rounded-3xl p-5 flex flex-col gap-4`}>
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-white/[0.08]">
        <div>
          <h2 className="text-base font-semibold text-white font-[family-name:var(--font-display)]">
            Cola de reproducción
          </h2>
          <p className="text-xs text-neutral-400 tabular-nums mt-0.5 flex flex-wrap items-center gap-1.5">
            <span>
              {tracks.length} {tracks.length === 1 ? "canción" : "canciones"}
            </span>
            <span aria-hidden="true">·</span>
            <span>{smartMixEnabled ? "Smart Mix BPM" : "Orden manual"}</span>
            {autoRefillQueue && (
              <>
                <span aria-hidden="true">·</span>
                <span className={accent.textClass}>Auto-añadir activo</span>
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {tracks.length >= 1 && (
            <button
              type="button"
              onClick={() => setSaveOpen((s) => !s)}
              className="px-3 py-1.5 rounded-full bg-white/[0.07] hover:bg-white/[0.12] text-xs font-medium text-neutral-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1.5"
            >
              <BookmarkPlus className="w-3.5 h-3.5" />
              <span>Guardar playlist</span>
            </button>
          )}

          {tracks.length >= 2 && (
            <button
              type="button"
              onClick={onSortSmartMix}
              title="Ordenar cola por BPM y escala Camelot compatible"
              className="px-3 py-1.5 rounded-full bg-white/[0.07] hover:bg-white/[0.12] text-xs font-medium text-neutral-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1.5"
            >
              <Sparkles className={`w-3.5 h-3.5 ${accent.textClass}`} />
              <span>Ordenar Mix</span>
            </button>
          )}
        </div>
      </div>

      {saveOpen && (
        <div className={`${bg.innerBg} border border-white/[0.08] rounded-xl p-3 flex flex-wrap items-center gap-2`}>
          <input
            type="text"
            value={playlistName}
            onChange={(e) => setPlaylistName(e.target.value)}
            placeholder="Nombre de tu playlist (ej. Cocoteo Nocturno)..."
            className="flex-1 min-w-[180px] px-3.5 py-2 rounded-full bg-black/40 border border-white/10 text-xs text-white placeholder:text-neutral-500 focus:outline-none focus:border-white/35"
          />
          <button
            type="button"
            onClick={submitSave}
            className="px-4 py-2 rounded-full bg-white text-black hover:bg-neutral-200 text-xs font-semibold cursor-pointer"
          >
            Guardar
          </button>
        </div>
      )}

      {refillingQueue && (
        <div className={`${bg.innerBg} border border-white/[0.08] rounded-xl px-3.5 py-2.5 flex items-center gap-2 text-xs text-neutral-300`}>
          <Loader2 className={`w-3.5 h-3.5 animate-spin ${accent.textClass}`} />
          <span>Se acabó la lista: buscando una nueva canción acorde a tus gustos...</span>
        </div>
      )}

      {tracks.length === 0 ? (
        <div className="flex flex-col items-center justify-center text-center py-10 px-4 space-y-3">
          <div className="w-12 h-12 rounded-full bg-white/5 border border-white/10 flex items-center justify-center text-neutral-400">
            <Disc3 className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <p className="text-sm font-medium text-neutral-200">
              No hay canciones en tu cola
            </p>
            <p className="text-xs text-neutral-400 max-w-xs">
              Sintoniza una emisora del Feed o busca música para empezar.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenSearch}
            className="px-4 py-2 rounded-full bg-white text-black hover:bg-neutral-200 text-xs font-semibold transition-colors cursor-pointer"
          >
            Ir al Buscador
          </button>
        </div>
      ) : (
        <div className="divide-y divide-white/[0.06] overflow-y-auto max-h-[420px] pr-1">
          {tracks.map((track, idx) => {
            const isCurrent = track.id === currentTrack?.id;
            const compat =
              currentTrack && !isCurrent
                ? scoreTrackCompatibility(currentTrack, track)
                : null;
            const storageId = getOfflineStorageId(track);
            const isSavedOffline = offlineIds.has(storageId);
            const isDl = downloadingTrackId === track.id;

            return (
              <div
                key={track.id}
                className={`${
                  preferences.compactQueue ? "py-1.5 px-2" : "py-2.5 px-2.5"
                } rounded-xl flex items-center justify-between gap-3 transition-colors group ${
                  isCurrent ? "bg-white/[0.08]" : "hover:bg-white/[0.04]"
                }`}
              >
                <button
                  type="button"
                  onClick={() => onPlayTrack(track)}
                  className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
                >
                  <div
                    className={`${
                      preferences.compactQueue ? "w-9 h-9" : "w-11 h-11"
                    } rounded-lg overflow-hidden bg-[#1e1e26] border border-white/10 shrink-0 relative flex items-center justify-center`}
                  >
                    {track.thumbnail ? (
                      <img
                        src={track.thumbnail}
                        alt={track.title}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <Disc3 className="w-5 h-5 text-neutral-400" />
                    )}
                    {isCurrent && (
                      <div className="absolute inset-0 bg-black/50 flex items-center justify-center">
                        <Play className={`w-4 h-4 ${accent.textClass} fill-current`} />
                      </div>
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div
                      className={`text-sm font-medium truncate ${
                        isCurrent ? accent.textClass : "text-neutral-100"
                      }`}
                    >
                      {track.title}
                    </div>
                    <div className="text-xs text-neutral-400 flex items-center gap-1.5 truncate mt-0.5">
                      <span className="truncate">{track.artist}</span>
                      {preferences.showMusicalTheory && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums shrink-0">
                            {track.bpm} BPM
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono shrink-0">{track.camelot}</span>
                          {compat && compat.score >= 75 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className={`${accent.textClass} shrink-0`}>
                                Compatible
                              </span>
                            </>
                          )}
                        </>
                      )}
                    </div>
                    {!preferences.compactQueue && (
                      <div className="text-[11px] text-neutral-500 flex items-center gap-1.5 truncate">
                        <span>
                          {!track.youtubeId && !track.url && track.source === "spotify"
                            ? "Spotify (lista)"
                            : sourceLabel(track.source)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {formatTime(track.durationSec)}
                        </span>
                      </div>
                    )}
                  </div>
                </button>

                <div className="flex items-center gap-0.5 shrink-0 opacity-85 group-hover:opacity-100 transition-opacity">
                  <button
                    type="button"
                    disabled={isDl}
                    onClick={() => onDownloadOffline(track)}
                    title={
                      isSavedOffline
                        ? "Guardada sin conexión"
                        : "Descargar para sin conexión"
                    }
                    className={`p-1.5 rounded-lg cursor-pointer ${
                      isSavedOffline
                        ? `${accent.textClass}`
                        : "hover:bg-white/10 text-neutral-400 hover:text-white"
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
                    disabled={idx === 0}
                    onClick={() => onMoveTrack(idx, -1)}
                    aria-label="Subir"
                    className="p-1.5 rounded-lg hover:bg-white/10 disabled:opacity-25 text-neutral-400 hover:text-white cursor-pointer"
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === tracks.length - 1}
                    onClick={() => onMoveTrack(idx, 1)}
                    aria-label="Bajar"
                    className="p-1.5 rounded-lg hover:bg-white/10 disabled:opacity-25 text-neutral-400 hover:text-white cursor-pointer"
                  >
                    <ArrowDown className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemoveTrack(track.id)}
                    aria-label="Eliminar"
                    className="p-1.5 rounded-lg hover:bg-red-500/20 text-neutral-400 hover:text-red-300 cursor-pointer"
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
  );
}
