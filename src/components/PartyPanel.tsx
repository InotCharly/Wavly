import { useEffect, useState } from "react";
import {
  Check,
  Copy,
  Crown,
  Link2,
  Loader2,
  LogOut,
  Mic,
  Radio,
  Users,
  Volume2,
  X,
} from "lucide-react";
import type { PartyRoomState, UserPreferences } from "../types";
import { ACCENT_THEMES } from "../constants/themes";

interface PartyPanelProps {
  open: boolean;
  onClose: () => void;
  preferences: UserPreferences;
  roomState: PartyRoomState | null;
  clientId: string | null;
  isHost: boolean;
  canControl: boolean;
  connected: boolean;
  connecting: boolean;
  error: string | null;
  pendingJoinCode: string;
  onClearError: () => void;
  onCreateRoom: (displayName: string) => void;
  onJoinRoom: (code: string, displayName: string) => void;
  onLeaveRoom: () => void;
  onToggleGuestControl: (allow: boolean) => void;
  onUnlockGuestAudio: () => void;
}

export function PartyPanel({
  open,
  onClose,
  preferences,
  roomState,
  clientId,
  isHost,
  canControl,
  connected,
  connecting,
  error,
  pendingJoinCode,
  onClearError,
  onCreateRoom,
  onJoinRoom,
  onLeaveRoom,
  onToggleGuestControl,
  onUnlockGuestAudio,
}: PartyPanelProps) {
  const [displayName, setDisplayName] = useState(
    () => preferences.listenerName.trim() || "Oyente Wavly"
  );
  const [joinCode, setJoinCode] = useState(pendingJoinCode || "");
  const [copiedType, setCopiedType] = useState<"code" | "link" | null>(null);
  const [audioUnlocked, setAudioUnlocked] = useState(false);

  const accent = ACCENT_THEMES[preferences.accent];

  useEffect(() => {
    if (pendingJoinCode) {
      setJoinCode(pendingJoinCode);
    }
  }, [pendingJoinCode]);

  if (!open) return null;

  const copyText = async (text: string, kind: "code" | "link") => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedType(kind);
      window.setTimeout(() => setCopiedType(null), 1800);
    } catch {
      // ignore
    }
  };

  const inviteUrl = roomState
    ? `${window.location.origin}/?party=${roomState.code}`
    : "";

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xl flex items-end sm:items-center justify-center p-3 sm:p-5"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="liquid-glass rounded-3xl max-w-lg w-full max-h-[88vh] overflow-y-auto p-5 sm:p-6 space-y-5 text-left"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div
              className={`w-11 h-11 rounded-2xl ${accent.softBgClass} border ${accent.borderClass} flex items-center justify-center shrink-0`}
            >
              <Users className={`w-5 h-5 ${accent.textClass}`} />
            </div>
            <div>
              <h2 className="text-base font-bold text-white font-[family-name:var(--font-display)]">
                Modo Party en Tiempo Real
              </h2>
              <p className="text-xs text-neutral-400">
                Escuchen la misma canción, los mismos locutores y los mismos textos al mismo segundo.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar Party"
            className="p-2 rounded-full bg-white/10 hover:bg-white/20 text-neutral-300 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && (
          <div className="rounded-2xl bg-red-500/15 border border-red-500/30 px-4 py-2.5 text-xs text-red-200 flex items-center justify-between gap-2">
            <span>{error}</span>
            <button
              type="button"
              onClick={onClearError}
              className="underline shrink-0 cursor-pointer"
            >
              Cerrar
            </button>
          </div>
        )}

        {!roomState ? (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs text-neutral-300 block">
                Tu nombre en la sala
              </label>
              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Ej. Carlos"
                className="w-full px-4 py-2.5 rounded-2xl bg-black/35 border border-white/15 text-sm text-white placeholder:text-neutral-500 focus:outline-none focus:border-white/40"
              />
            </div>

            <div className="liquid-glass-inner rounded-2xl p-4 space-y-3">
              <div>
                <div className="text-sm font-semibold text-white">
                  Crear nueva Party
                </div>
                <p className="text-xs text-neutral-400 mt-0.5">
                  Tú controlas la cola, las transiciones y el locutor FM para todos tus amigos.
                </p>
              </div>
              <button
                type="button"
                disabled={connecting}
                onClick={() => onCreateRoom(displayName.trim() || "Anfitrión")}
                className="w-full py-2.5 px-4 rounded-full bg-white hover:bg-neutral-200 disabled:opacity-50 text-black text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer transition-colors"
              >
                {connecting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Radio className="w-4 h-4" />
                )}
                <span>Crear sala y generar código</span>
              </button>
            </div>

            <div className="liquid-glass-inner rounded-2xl p-4 space-y-3">
              <div>
                <div className="text-sm font-semibold text-white">
                  Unirse a una Party
                </div>
                <p className="text-xs text-neutral-400 mt-0.5">
                  Introduce el código de 6 caracteres que compartió tu amigo.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={joinCode}
                  onChange={(e) =>
                    setJoinCode(
                      e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8)
                    )
                  }
                  placeholder="CÓDIGO (ej. A7K92M)"
                  className="flex-1 px-4 py-2.5 rounded-2xl bg-black/40 border border-white/15 text-sm font-mono tracking-widest uppercase text-white placeholder:text-neutral-500 focus:outline-none focus:border-white/40"
                />
                <button
                  type="button"
                  disabled={connecting || !joinCode.trim()}
                  onClick={() =>
                    onJoinRoom(joinCode, displayName.trim() || "Invitado")
                  }
                  className="px-5 py-2.5 rounded-full bg-white/15 hover:bg-white/25 disabled:opacity-45 text-white text-xs font-semibold cursor-pointer transition-colors shrink-0"
                >
                  Unirse
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Room Code & Share Link */}
            <div className="liquid-glass-inner rounded-2xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-[11px] text-neutral-400 uppercase tracking-wider">
                    Código de la Party
                  </div>
                  <div className="text-2xl font-bold font-mono tracking-[0.2em] text-white mt-0.5">
                    {roomState.code}
                  </div>
                </div>
                <span
                  className={`px-2.5 py-1 rounded-full text-[11px] font-medium border ${
                    connected
                      ? `${accent.softBgClass} ${accent.borderClass} ${accent.textClass}`
                      : "bg-amber-500/15 border-amber-500/30 text-amber-200"
                  }`}
                >
                  {connected ? "Conectado en vivo" : "Reconectando..."}
                </span>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void copyText(roomState.code, "code")}
                  className="flex-1 min-w-[130px] px-3 py-2 rounded-full bg-white/10 hover:bg-white/20 text-xs font-medium text-white flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {copiedType === "code" ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {copiedType === "code" ? "Código copiado" : "Copiar código"}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => void copyText(inviteUrl, "link")}
                  className="flex-1 min-w-[130px] px-3 py-2 rounded-full bg-white text-black hover:bg-neutral-200 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {copiedType === "link" ? (
                    <Check className="w-3.5 h-3.5" />
                  ) : (
                    <Link2 className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {copiedType === "link" ? "¡Enlace copiado!" : "Copiar enlace"}
                  </span>
                </button>
              </div>
            </div>

            {/* Guest Audio Unlock button on mobile browsers */}
            {!isHost && (
              <button
                type="button"
                onClick={() => {
                  onUnlockGuestAudio();
                  setAudioUnlocked(true);
                }}
                className={`w-full py-2.5 px-4 rounded-full text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer transition-colors ${
                  audioUnlocked
                    ? `${accent.softBgClass} ${accent.textClass} border ${accent.borderClass}`
                    : "bg-white text-black hover:bg-neutral-200"
                }`}
              >
                <Volume2 className="w-4 h-4" />
                <span>
                  {audioUnlocked
                    ? "Audio sincronizado desbloqueado"
                    : "Activar y sincronizar audio de la Party"}
                </span>
              </button>
            )}

            {/* Live Synced Song & DJ Text Preview */}
            <div className="liquid-glass-inner rounded-2xl p-4 space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-neutral-400">Sonando para todos</span>
                <span className="text-neutral-300 font-medium">
                  {roomState.djConfig?.stationName || "Wavly Party"}
                </span>
              </div>
              <div className="text-sm font-semibold text-white truncate">
                {roomState.currentTrack
                  ? `${roomState.currentTrack.title} · ${roomState.currentTrack.artist}`
                  : "Esperando canción del anfitrión..."}
              </div>
              {roomState.latestDjBroadcast && (
                <div className="rounded-xl bg-black/35 border border-white/10 p-3 space-y-1">
                  <div className="text-[11px] font-medium text-neutral-400 flex items-center gap-1.5">
                    <Mic className={`w-3 h-3 ${accent.textClass}`} />
                    <span>{roomState.latestDjBroadcast.stationLabel}</span>
                  </div>
                  <p className="text-xs text-neutral-200 leading-relaxed whitespace-pre-line">
                    {roomState.latestDjBroadcast.transcript}
                  </p>
                </div>
              )}
            </div>

            {/* Host Controls */}
            {isHost ? (
              <label className="liquid-glass-inner rounded-2xl p-4 flex items-center justify-between gap-3 cursor-pointer">
                <div>
                  <div className="text-xs font-semibold text-white">
                    Control compartido para invitados
                  </div>
                  <div className="text-[11px] text-neutral-400 mt-0.5">
                    Si está activo, tus amigos también pueden cambiar canciones o llamar al locutor.
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={roomState.allowGuestControl}
                  onChange={(e) => onToggleGuestControl(e.target.checked)}
                  className={`${accent.checkboxClass} w-4 h-4 rounded shrink-0`}
                />
              </label>
            ) : (
              <div className="text-xs text-neutral-400 px-1">
                {canControl
                  ? "Modo colaborativo activo: puedes cambiar música para la sala."
                  : "Solo el anfitrión controla la música y los locutores."}
              </div>
            )}

            {/* Members List */}
            <div className="liquid-glass-inner rounded-2xl p-4 space-y-2.5">
              <div className="text-xs font-semibold text-neutral-300">
                Conectados ahora ({roomState.members.length})
              </div>
              <div className="flex flex-wrap gap-2">
                {roomState.members.map((m) => (
                  <span
                    key={m.id}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs border ${
                      m.id === clientId
                        ? `${accent.softBgClass} ${accent.borderClass} text-white font-medium`
                        : "bg-white/[0.06] border-white/10 text-neutral-200"
                    }`}
                  >
                    {m.isHost && <Crown className="w-3 h-3 text-amber-400" />}
                    <span>
                      {m.name}
                      {m.id === clientId ? " (Tú)" : ""}
                    </span>
                  </span>
                ))}
              </div>
            </div>

            <button
              type="button"
              onClick={onLeaveRoom}
              className="w-full py-2.5 rounded-full bg-red-500/20 hover:bg-red-500/30 border border-red-500/35 text-xs font-semibold text-red-200 flex items-center justify-center gap-2 cursor-pointer transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Salir de la Party</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
