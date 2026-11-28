import { useCallback, useEffect, useRef, useState } from "react";
import type {
  DjConfig,
  PartyDjBroadcast,
  PartyRoomState,
  Track,
  TransitionConfig,
} from "../types";

interface UsePartyRoomOptions {
  onRemoteState: (state: PartyRoomState, forceSeek: boolean) => void;
  onRemoteDjBroadcast: (broadcast: PartyDjBroadcast) => void;
}

export function usePartyRoom({
  onRemoteState,
  onRemoteDjBroadcast,
}: UsePartyRoomOptions) {
  const [roomState, setRoomState] = useState<PartyRoomState | null>(null);
  const [clientId, setClientId] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingJoinCode, setPendingJoinCode] = useState<string>(() => {
    if (typeof window === "undefined") return "";
    const params = new URLSearchParams(window.location.search);
    return (params.get("party") || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
  });

  const wsRef = useRef<WebSocket | null>(null);
  const clientIdRef = useRef<string | null>(null);
  clientIdRef.current = clientId;
  const onRemoteStateRef = useRef(onRemoteState);
  onRemoteStateRef.current = onRemoteState;
  const onRemoteDjBroadcastRef = useRef(onRemoteDjBroadcast);
  onRemoteDjBroadcastRef.current = onRemoteDjBroadcast;

  const closeSocket = useCallback(() => {
    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // ignore
      }
      wsRef.current = null;
    }
    setConnected(false);
    setConnecting(false);
  }, []);

  useEffect(() => {
    return () => {
      closeSocket();
    };
  }, [closeSocket]);

  const ensureSocket = useCallback((): Promise<WebSocket> => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      return Promise.resolve(wsRef.current);
    }

    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // ignore
      }
    }

    setConnecting(true);
    setError(null);

    return new Promise<WebSocket>((resolve, reject) => {
      const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
      const ws = new WebSocket(`${proto}//${window.location.host}/ws/party`);
      wsRef.current = ws;

      const timeout = window.setTimeout(() => {
        if (ws.readyState !== WebSocket.OPEN) {
          setConnecting(false);
          reject(new Error("Tiempo agotado al conectar con la sala Party."));
        }
      }, 6500);

      ws.onopen = () => {
        window.clearTimeout(timeout);
        setConnected(true);
        setConnecting(false);
        resolve(ws);
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data || "{}"));
          const normalizeState = (st: PartyRoomState): PartyRoomState => {
            if (typeof msg.serverNow === "number" && typeof st?.updatedAtMs === "number") {
              const skew = Date.now() - msg.serverNow;
              return { ...st, updatedAtMs: st.updatedAtMs + skew };
            }
            return st;
          };

          if (msg.type === "party:created") {
            const st = normalizeState(msg.state);
            setClientId(msg.clientId);
            clientIdRef.current = msg.clientId;
            setRoomState(st);
            setError(null);
          } else if (msg.type === "party:joined") {
            const st = normalizeState(msg.state);
            setClientId(msg.clientId);
            clientIdRef.current = msg.clientId;
            setRoomState(st);
            setPendingJoinCode("");
            setError(null);
            onRemoteStateRef.current(st, true);
          } else if (msg.type === "party:state") {
            const st = normalizeState(msg.state);
            setRoomState(st);
            if (msg.senderId && msg.senderId !== clientIdRef.current) {
              onRemoteStateRef.current(st, Boolean(msg.forceSeek));
            }
          } else if (msg.type === "party:dj_broadcast") {
            if (msg.senderId && msg.senderId !== clientIdRef.current && msg.broadcast) {
              onRemoteDjBroadcastRef.current(msg.broadcast);
            }
          } else if (msg.type === "party:error") {
            setError(msg.message || "Error en la sala Party.");
          }
        } catch {
          // ignore malformed messages
        }
      };

      ws.onerror = () => {
        window.clearTimeout(timeout);
        setConnecting(false);
        setError("No se pudo conectar en tiempo real con la Party.");
        reject(new Error("Error de conexión WebSocket."));
      };

      ws.onclose = () => {
        setConnected(false);
        setConnecting(false);
      };
    });
  }, []);

  const sendMessage = useCallback((payload: unknown) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify(payload));
  }, []);

  const createRoom = useCallback(
    async (payload: {
      name: string;
      queue: Track[];
      currentTrack: Track | null;
      isPlaying: boolean;
      positionSec: number;
      djConfig: DjConfig;
      transitionConfig: TransitionConfig;
    }) => {
      try {
        const ws = await ensureSocket();
        ws.send(
          JSON.stringify({
            type: "party:create",
            ...payload,
          })
        );
      } catch (err: any) {
        setError(err?.message || "No se pudo crear la sala Party.");
      }
    },
    [ensureSocket]
  );

  const joinRoom = useCallback(
    async (code: string, name: string) => {
      const cleanCode = code.trim().toUpperCase();
      if (!cleanCode) {
        setError("Escribe el código de la Party.");
        return;
      }
      try {
        const ws = await ensureSocket();
        ws.send(
          JSON.stringify({
            type: "party:join",
            code: cleanCode,
            name,
          })
        );
      } catch (err: any) {
        setError(err?.message || "No se pudo unir a la sala Party.");
      }
    },
    [ensureSocket]
  );

  const leaveRoom = useCallback(() => {
    sendMessage({ type: "party:leave" });
    setRoomState(null);
    setClientId(null);
    closeSocket();
  }, [sendMessage, closeSocket]);

  const toggleGuestControl = useCallback(
    (allow: boolean) => {
      sendMessage({ type: "party:toggle_guest_control", allow });
    },
    [sendMessage]
  );

  const syncPlayback = useCallback(
    (payload: {
      currentTrack?: Track | null;
      queue?: Track[];
      isPlaying?: boolean;
      positionSec?: number;
      djConfig?: DjConfig;
      transitionConfig?: TransitionConfig;
      forceSeek?: boolean;
    }) => {
      sendMessage({
        type: "party:sync_playback",
        ...payload,
      });
    },
    [sendMessage]
  );

  const sendHeartbeat = useCallback(
    (positionSec: number, isPlaying: boolean) => {
      sendMessage({
        type: "party:heartbeat",
        positionSec,
        isPlaying,
      });
    },
    [sendMessage]
  );

  const sendDjBroadcast = useCallback(
    (broadcast: PartyDjBroadcast) => {
      sendMessage({
        type: "party:dj_broadcast",
        broadcast,
      });
    },
    [sendMessage]
  );

  const inRoom = Boolean(roomState);
  const isHost = Boolean(
    roomState && clientId && roomState.hostClientId === clientId
  );
  const canControl = Boolean(
    roomState && (isHost || roomState.allowGuestControl)
  );

  return {
    roomState,
    clientId,
    connected,
    connecting,
    error,
    pendingJoinCode,
    clearPendingJoinCode: () => setPendingJoinCode(""),
    clearError: () => setError(null),
    inRoom,
    isHost,
    canControl,
    createRoom,
    joinRoom,
    leaveRoom,
    toggleGuestControl,
    syncPlayback,
    sendHeartbeat,
    sendDjBroadcast,
  };
}
