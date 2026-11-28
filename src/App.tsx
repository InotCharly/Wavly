import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bookmark,
  Compass,
  Maximize2,
  Pause,
  Play,
  Radio,
  Search,
  Settings,
  SkipForward,
  Users,
  WifiOff,
  X,
} from "lucide-react";
import { scoreTrackCompatibility, sortPlaylistSmartMix } from "./audio/AudioAnalyzer";
import {
  DualDeckEngine,
  type DjRealContextPayload,
} from "./audio/DualDeckEngine";
import { DjBoothPanel } from "./components/DjBoothPanel";
import { FeedPanel } from "./components/FeedPanel";
import { MediaSourcePanel } from "./components/MediaSourcePanel";
import { PartyPanel } from "./components/PartyPanel";
import { PlayerStage } from "./components/PlayerStage";
import { PreferencesPanel } from "./components/PreferencesPanel";
import { PWAInstallButton } from "./components/PWAInstallButton";
import { SavedHubPanel } from "./components/SavedHubPanel";
import { TransitionStudio } from "./components/TransitionStudio";
import {
  ACCENT_THEMES,
  BACKGROUND_THEMES,
  DEFAULT_PREFERENCES,
  getContrastTextForHex,
  hexToRgbTuple,
  resolveThemeColorHex,
} from "./constants/themes";
import { useOnlineStatus } from "./hooks/useOnlineStatus";
import { usePartyRoom } from "./hooks/usePartyRoom";
import {
  deleteOfflineTrack,
  getFullOfflinePlayableTrack,
  getOfflinePlayableTrack,
  getOfflineStorageId,
  listOfflineTracks,
  saveOfflineAudioBlob,
} from "./storage/OfflineStore";
import type {
  DjConfig,
  EngineState,
  FeedEvent,
  FeedMixPreset,
  ListeningStats,
  OfflineTrackRecord,
  PartyDjBroadcast,
  PartyRoomState,
  PresetRadioStation,
  RealRadioContext,
  SavedDjProfile,
  SavedPlaylist,
  SavedRadioStation,
  Track,
  TransitionConfig,
  UserPreferences,
} from "./types";

type BottomTab = "feed" | "buscador" | "guardados";
type SettingsSubTab = "perfil" | "locutor" | "transiciones";

const STORAGE_PREFS_KEY = "wavly_preferences_v1";
const STORAGE_DJ_KEY = "wavly_dj_config_v1";
const STORAGE_TRANSITION_KEY = "wavly_transition_config_v1";
const STORAGE_PLAYLISTS_KEY = "wavly_saved_playlists_v1";
const STORAGE_SAVED_DJS_KEY = "wavly_saved_djs_v1";
const STORAGE_SAVED_STATIONS_KEY = "wavly_saved_stations_v1";
const STORAGE_STATS_KEY = "wavly_listening_stats_v1";

const DEFAULT_TRANSITION_CONFIG: TransitionConfig = {
  overlapOnEnd: true,
  smartMix: true,
  autoRefillQueue: true,
  bars: 4,
  fallbackSec: 8,
  mode: "beat_drop",
  spectralEcho: 0.55,
  staticIntensity: 0,
};

const DEFAULT_DJ_CONFIG: DjConfig = {
  enabled: true,
  voiceEngine: "hybrid",
  format: "duo",
  stationName: "Cocoteo FM 98.5",
  djName: "El Martillo",
  coHostName: "La Gata",
  voiceName: "Puck",
  coHostVoiceName: "Kore",
  accentCountry: "pr",
  personalityPrompt:
    "Dúo de cabina de Cocoteo FM: El Martillo y La Gata. Energía de radio urbana latina, humor pícaro, acento caribeño y presentación dinámica.",
  language: "es",
  frequency: "every",
  includeRandomBanter: true,
  includeTime: true,
  includeWeather: true,
  includeNews: true,
  radioMicEffect: false,
  duckLevel: 0.30,
  sfxPack: "urban_fm",
  customSfxId: "",
  customSfxName: "",
  stationCoverUrl: "/assets/aistudio/images_93a0aa4d.jpeg",
};

const DEFAULT_STATS: ListeningStats = {
  totalSecondsListened: 0,
  tracksPlayedCount: 0,
  mixesCompletedCount: 0,
  lastStationName: "Wavly FM",
};

function loadJsonStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    if (Array.isArray(fallback)) {
      return Array.isArray(parsed) ? (parsed as T) : fallback;
    }
    return { ...fallback, ...parsed };
  } catch {
    return fallback;
  }
}

function migrateLegacyCover(url?: string): string | undefined {
  if (!url) return url;
  if (
    url.includes("radio_cocoteo_fm_1795572673843") ||
    url.includes("dj_gata_martillo_1795377412504")
  ) {
    return "/assets/aistudio/images_93a0aa4d.jpeg";
  }
  if (url.includes("radio_bachata_romance_1795572675222")) {
    return "/src/assets/images/radio_bachata_cover_1795574542848.jpg";
  }
  if (url.includes("dj_fantasma_nocturno_1795377413598")) {
    return "/src/assets/images/radio_frecuencia_cover_1795574543785.jpg";
  }
  if (url.includes("radio_neon_autopista_1795572674759")) {
    return "/src/assets/images/radio_neon_cover_1795574543330.jpg";
  }
  if (url.includes("dj_tres_perros_1795377410946")) {
    return "/src/assets/images/radio_rock_cover_1795574544978.jpg";
  }
  if (url.includes("radio_club_wavly_1795572675503")) {
    return "/src/assets/images/radio_club_cover_1795574545825.jpg";
  }
  return url;
}

export default function App() {
  const engineRef = useRef<DualDeckEngine | null>(null);
  if (!engineRef.current) {
    engineRef.current = new DualDeckEngine();
  }
  const engine = engineRef.current;

  const [tracks, setTracks] = useState<Track[]>([]);
  const [engineState, setEngineState] = useState<EngineState>(() =>
    engine.getSnapshot()
  );

  const [activeTab, setActiveTab] = useState<BottomTab>("feed");
  const [playerOpen, setPlayerOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSubTab, setSettingsSubTab] = useState<SettingsSubTab>("perfil");

  const [masterVolume, setMasterVolume] = useState(0.85);
  const [shuffle, setShuffle] = useState(false);
  const [repeat, setRepeat] = useState(false);

  const [preferences, setPreferences] = useState<UserPreferences>(() =>
    loadJsonStorage(STORAGE_PREFS_KEY, DEFAULT_PREFERENCES)
  );
  const [transitionConfig, setTransitionConfig] = useState<TransitionConfig>(() =>
    loadJsonStorage(STORAGE_TRANSITION_KEY, DEFAULT_TRANSITION_CONFIG)
  );
  const [djConfig, setDjConfig] = useState<DjConfig>(() => {
    const loaded = loadJsonStorage(STORAGE_DJ_KEY, DEFAULT_DJ_CONFIG);
    const nextLoaded = {
      ...loaded,
      stationCoverUrl: migrateLegacyCover(loaded.stationCoverUrl),
    };
    try {
      if (!localStorage.getItem("wavly_dj_freq_migrated_v2")) {
        localStorage.setItem("wavly_dj_freq_migrated_v2", "1");
        return { ...nextLoaded, frequency: "every", includeNews: true };
      }
    } catch {
      // ignore storage errors
    }
    return nextLoaded;
  });
  const [savedPlaylists, setSavedPlaylists] = useState<SavedPlaylist[]>(() =>
    loadJsonStorage<SavedPlaylist[]>(STORAGE_PLAYLISTS_KEY, [])
  );
  const [savedDjs, setSavedDjs] = useState<SavedDjProfile[]>(() =>
    loadJsonStorage<SavedDjProfile[]>(STORAGE_SAVED_DJS_KEY, []).map((d) => ({
      ...d,
      config: {
        ...d.config,
        stationCoverUrl: migrateLegacyCover(d.config?.stationCoverUrl),
      },
    }))
  );
  const [savedStations, setSavedStations] = useState<SavedRadioStation[]>(() =>
    loadJsonStorage<SavedRadioStation[]>(STORAGE_SAVED_STATIONS_KEY, []).map((s) => ({
      ...s,
      coverUrl: migrateLegacyCover(s.coverUrl) || s.coverUrl,
      djConfig: {
        ...s.djConfig,
        stationCoverUrl: migrateLegacyCover(s.djConfig?.stationCoverUrl),
      },
    }))
  );
  const [stats, setStats] = useState<ListeningStats>(() =>
    loadJsonStorage(STORAGE_STATS_KEY, DEFAULT_STATS)
  );
  const [partyOpen, setPartyOpen] = useState(false);

  const isOnline = useOnlineStatus();

  const [offlineRecords, setOfflineRecords] = useState<OfflineTrackRecord[]>([]);
  const [downloadingTrackId, setDownloadingTrackId] = useState<string | null>(null);
  const [offlineNotice, setOfflineNotice] = useState<string | null>(null);

  const [realContext, setRealContext] = useState<RealRadioContext | null>(null);
  const [contextLoading, setContextLoading] = useState(false);
  const [contextError, setContextError] = useState<string | null>(null);
  const [feedEvents, setFeedEvents] = useState<FeedEvent[]>([]);

  const [generatingSmartMix, setGeneratingSmartMix] = useState(false);
  const [smartMixError, setSmartMixError] = useState<string | null>(null);
  const [generatingMixId, setGeneratingMixId] = useState<string | null>(null);
  const [activeStationId, setActiveStationId] = useState<string | null>(null);
  const [refillingQueue, setRefillingQueue] = useState(false);

  const songsSinceDjRef = useRef(0);
  const hasWelcomedRef = useRef(false);
  const refillingRef = useRef(false);
  const refillPromiseRef = useRef<Promise<Track | null> | null>(null);
  const applyingRemotePartyRef = useRef(false);
  const playSessionSeqRef = useRef(0);
  const lastPlayedBroadcastIdRef = useRef<string | null>(null);
  const playedTitlesHistoryRef = useRef<Set<string>>(new Set());
  const playedYtHistoryRef = useRef<Set<string>>(new Set());
  const activeStationGenreRef = useRef<string>("");
  const preparedNextRef = useRef<{
    forTrackId: string;
    nextTrack: Track;
    runDj: boolean;
  } | null>(null);
  const tracksRef = useRef(tracks);
  tracksRef.current = tracks;
  const transitionRef = useRef(transitionConfig);
  transitionRef.current = transitionConfig;
  const djRef = useRef(djConfig);
  djRef.current = djConfig;
  const prefsRef = useRef(preferences);
  prefsRef.current = preferences;
  const realContextRef = useRef(realContext);
  realContextRef.current = realContext;
  const shuffleRef = useRef(shuffle);
  shuffleRef.current = shuffle;
  const repeatRef = useRef(repeat);
  repeatRef.current = repeat;
  const sessionMemoryRef = useRef<string[]>([]);

  const refreshOfflineList = useCallback(async () => {
    try {
      const list = await listOfflineTracks();
      setOfflineRecords(list);
    } catch {
      // ignore IndexedDB errors
    }
  }, []);

  useEffect(() => {
    void refreshOfflineList();
  }, [refreshOfflineList]);

  const offlineIds = useMemo(
    () => new Set(offlineRecords.map((r) => r.id)),
    [offlineRecords]
  );

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_PREFS_KEY, JSON.stringify(preferences));
    } catch {
      // ignore
    }
  }, [preferences]);

  useEffect(() => {
    const hex = resolveThemeColorHex(preferences);
    const root = document.documentElement;
    root.style.setProperty("--wavly-accent", hex);
    root.style.setProperty("--wavly-accent-rgb", hexToRgbTuple(hex));
    root.style.setProperty("--wavly-accent-contrast", getContrastTextForHex(hex));
    root.style.setProperty("--wavly-tint-alpha", String(preferences.tintIntensity ?? 0.58));
    root.dataset.surface = preferences.surfaceStyle || "liquid_glass";
  }, [
    preferences.accent,
    preferences.customColorHex,
    preferences.tintIntensity,
    preferences.surfaceStyle,
  ]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_DJ_KEY, JSON.stringify(djConfig));
    } catch {
      // ignore
    }
  }, [djConfig]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_TRANSITION_KEY, JSON.stringify(transitionConfig));
    } catch {
      // ignore
    }
  }, [transitionConfig]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_PLAYLISTS_KEY, JSON.stringify(savedPlaylists));
    } catch {
      // ignore
    }
  }, [savedPlaylists]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_SAVED_DJS_KEY, JSON.stringify(savedDjs));
    } catch {
      // ignore
    }
  }, [savedDjs]);

  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_SAVED_STATIONS_KEY,
        JSON.stringify(savedStations)
      );
    } catch {
      // ignore
    }
  }, [savedStations]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_STATS_KEY, JSON.stringify(stats));
    } catch {
      // ignore
    }
  }, [stats]);

  // Real-time listening hours tracker (increments while music plays)
  useEffect(() => {
    if (!engineState.isPlaying) return;
    const id = window.setInterval(() => {
      setStats((prev) => ({
        ...prev,
        totalSecondsListened: prev.totalSecondsListened + 1,
      }));
    }, 1000);
    return () => window.clearInterval(id);
  }, [engineState.isPlaying]);

  const appendFeedEvent = useCallback((event: Omit<FeedEvent, "id" | "timestamp">) => {
    setFeedEvents((prev) =>
      [
        {
          ...event,
          id: `ev-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          timestamp: Date.now(),
        },
        ...prev,
      ].slice(0, 40)
    );
  }, []);

  const pushMemoryItem = useCallback((entry: string) => {
    sessionMemoryRef.current = [entry, ...sessionMemoryRef.current].slice(0, 8);
  }, []);

  const fetchRadioContext = useCallback(
    async (city: string, topics: string, forceRefresh = false) => {
      if (prefsRef.current.offlineMode) return;
      setContextLoading(true);
      setContextError(null);
      try {
        const params = new URLSearchParams({
          city: city.trim() || "Madrid",
          topics: topics.trim() || "música, tecnología, cultura",
        });
        if (forceRefresh) params.set("refresh", "1");
        const res = await fetch(`/api/radio/context?${params.toString()}`);
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data?.error || "No se pudo consultar el clima y las noticias.");
        }
        setRealContext(data);
      } catch (err: any) {
        setContextError(
          err?.message || "No se pudieron actualizar los datos en vivo."
        );
      } finally {
        setContextLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    if (preferences.offlineMode) return;
    const timer = window.setTimeout(() => {
      void fetchRadioContext(preferences.city, preferences.newsTopics, false);
    }, 450);
    return () => window.clearTimeout(timer);
  }, [preferences.city, preferences.newsTopics, preferences.offlineMode, fetchRadioContext]);

  const buildRealContextPayload = useCallback((): DjRealContextPayload => {
    const now = new Date();
    const p = prefsRef.current;
    const rc = realContextRef.current;
    return {
      listenerName: p.listenerName.trim() || undefined,
      djMemoryNotes: p.djMemoryNotes.trim() || undefined,
      localTime: now.toLocaleTimeString("es-ES", {
        hour: "2-digit",
        minute: "2-digit",
      }),
      localDate: now.toLocaleDateString("es-ES", {
        weekday: "long",
        day: "numeric",
        month: "long",
      }),
      city: rc?.city || p.city || "Madrid",
      weatherText: rc?.weatherText || undefined,
      news: rc?.news || [],
      recentHistory: sessionMemoryRef.current,
    };
  }, []);

  const syncState = useCallback(() => {
    setEngineState(engine.getSnapshot());
  }, [engine]);

  const resolvePlayableTrack = useCallback(async (track: Track): Promise<Track> => {
    // Always prefer full offline/uploaded local Blob copies so background & screen-off playback works natively
    const fullOffline = await getFullOfflinePlayableTrack(track);
    if (fullOffline) return fullOffline;

    const wantOffline = prefsRef.current.offlineMode || !navigator.onLine;
    if (wantOffline || (!track.youtubeId && !track.url)) {
      const offlineCopy = await getOfflinePlayableTrack(track);
      if (offlineCopy) return offlineCopy;
    }

    // Lazy YouTube resolution for unlimited imported Spotify playlist tracks beyond eager batch
    if (!track.youtubeId && !track.url && navigator.onLine) {
      try {
        const res = await fetch("/api/resolve-track", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: track.title,
            artist: track.artist,
            searchQuery: track.searchQuery || `${track.artist} ${track.title}`,
          }),
        });
        if (res.ok) {
          const data = await res.json();
          if (data?.youtubeId) {
            const enriched: Track = {
              ...track,
              youtubeId: data.youtubeId,
              thumbnail: track.thumbnail || data.thumbnail,
              durationSec: track.durationSec || data.durationSec || 210,
            };
            setTracks((prev) =>
              prev.map((item) => (item.id === track.id ? enriched : item))
            );
            return enriched;
          }
        }
      } catch {
        // ignore network errors
      }
    }

    return track;
  }, []);

  const handleRemotePartyState = useCallback(
    (state: PartyRoomState, forceSeek: boolean) => {
      void (async () => {
        applyingRemotePartyRef.current = true;
        try {
          if (Array.isArray(state.queue) && state.queue.length > 0) {
            setTracks(state.queue);
          }
          if (state.djConfig) {
            setDjConfig(state.djConfig);
          }
          if (state.transitionConfig) {
            setTransitionConfig(state.transitionConfig);
          }
          if (state.currentTrack) {
            const playable = await resolvePlayableTrack(state.currentTrack);
            const ageSec = state.isPlaying
              ? Math.max(0, (Date.now() - state.updatedAtMs) / 1000)
              : 0;
            const targetPos = state.positionSec + (ageSec < 12 ? ageSec : 0);
            await engine.syncFromParty(
              playable,
              state.isPlaying,
              targetPos,
              forceSeek
            );
            syncState();
          }
        } finally {
          window.setTimeout(() => {
            applyingRemotePartyRef.current = false;
          }, 250);
        }
      })();
    },
    [engine, resolvePlayableTrack, syncState]
  );

  const handleRemoteDjBroadcast = useCallback(
    (broadcast: PartyDjBroadcast) => {
      if (lastPlayedBroadcastIdRef.current === broadcast.id) return;
      lastPlayedBroadcastIdRef.current = broadcast.id;
      pushMemoryItem(
        `Locutor en Party dijo sobre ${broadcast.trackTitle}: "${broadcast.transcript.slice(0, 120)}"`
      );
      appendFeedEvent({
        type: "dj",
        title: broadcast.stationLabel,
        body: broadcast.transcript,
        meta: broadcast.trackTitle,
        audioBase64: broadcast.audioBase64,
        audioSegments: broadcast.audioSegments,
      });
      void engine.playExternalDjBroadcast(
        broadcast,
        djRef.current.radioMicEffect,
        djRef.current.duckLevel
      );
    },
    [engine, appendFeedEvent, pushMemoryItem]
  );

  const party = usePartyRoom({
    onRemoteState: handleRemotePartyState,
    onRemoteDjBroadcast: handleRemoteDjBroadcast,
  });

  const partyRef = useRef(party);
  partyRef.current = party;

  // Auto-open Party modal if user clicked an invite link (?party=CODE)
  useEffect(() => {
    if (party.pendingJoinCode) {
      setPartyOpen(true);
    }
  }, [party.pendingJoinCode]);

  // Host 4-second heartbeat to keep connected Party listeners tightly synced
  useEffect(() => {
    if (!party.inRoom || !party.isHost || !engineState.isPlaying) return;
    const id = window.setInterval(() => {
      partyRef.current.sendHeartbeat(
        engine.getActiveDeck().getCurrentTime(),
        true
      );
    }, 4000);
    return () => window.clearInterval(id);
  }, [party.inRoom, party.isHost, engineState.isPlaying, engine]);

  // Sync queue, station, or transition edits to Party members when allowed
  useEffect(() => {
    if (!party.inRoom || !party.canControl || applyingRemotePartyRef.current) return;
    const tid = window.setTimeout(() => {
      if (applyingRemotePartyRef.current) return;
      partyRef.current.syncPlayback({
        queue: tracks,
        djConfig,
        transitionConfig,
      });
    }, 150);
    return () => window.clearTimeout(tid);
  }, [party.inRoom, party.canControl, tracks, djConfig, transitionConfig]);

  const peekShouldDjSpeakNext = useCallback((): boolean => {
    const cfg = djRef.current;
    if (!cfg.enabled) return false;
    const count = songsSinceDjRef.current;
    if (cfg.frequency === "every") return true;
    if (cfg.frequency === "every_2") return count >= 1;
    if (cfg.frequency === "every_3") return count >= 2;
    if (cfg.frequency === "random") return Math.random() < 0.55;
    return false;
  }, []);

  const commitDjTurnCount = useCallback((didSpeak: boolean) => {
    if (didSpeak) {
      songsSinceDjRef.current = 0;
    } else {
      songsSinceDjRef.current += 1;
    }
  }, []);

  const recordPlayedTrack = useCallback((track: Track | null | undefined) => {
    if (!track) return;
    if (track.youtubeId) playedYtHistoryRef.current.add(track.youtubeId);
    playedTitlesHistoryRef.current.add(`${track.title} - ${track.artist}`);
    if (playedTitlesHistoryRef.current.size > 220) {
      const arr = Array.from(playedTitlesHistoryRef.current);
      playedTitlesHistoryRef.current = new Set(arr.slice(-160));
    }
  }, []);

  const fetchAutoRefillTrack = useCallback(
    async (currentTrack: Track | null): Promise<Track | null> => {
      if (prefsRef.current.offlineMode || !navigator.onLine) return null;
      if (refillPromiseRef.current) {
        return await refillPromiseRef.current;
      }
      if (refillingRef.current) return null;

      refillingRef.current = true;
      setRefillingQueue(true);

      const job = (async (): Promise<Track | null> => {
        try {
          const allAvoidTitles = Array.from(
            new Set([
              ...Array.from(playedTitlesHistoryRef.current),
              ...tracksRef.current.map((t) => `${t.title} - ${t.artist}`),
            ])
          );
          const allAvoidYtIds = Array.from(
            new Set([
              ...Array.from(playedYtHistoryRef.current),
              ...tracksRef.current.map((t) => t.youtubeId).filter((x): x is string => Boolean(x)),
            ])
          );

          const res = await fetch("/api/auto-dj/next", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              currentTrack,
              historyTitles: allAvoidTitles,
              excludeYoutubeIds: allAvoidYtIds,
              tastes: prefsRef.current.musicTastes,
              djPersonality: djRef.current.personalityPrompt,
              stationGenre: activeStationGenreRef.current || djRef.current.stationName,
              batchSize: 3,
            }),
          });
          const data = await res.json();
          const rawBatch: any[] = Array.isArray(data?.tracks)
            ? data.tracks
            : data?.track
            ? [data.track]
            : [];
          if (!res.ok || rawBatch.length === 0) return null;

          const existingYt = new Set(
            tracksRef.current.map((t) => t.youtubeId).filter(Boolean)
          );
          const existingTitles = new Set(
            tracksRef.current.map((t) => t.title.toLowerCase().trim())
          );

          const addedTracks: Track[] = [];
          for (let i = 0; i < rawBatch.length; i++) {
            const item = rawBatch[i];
            if (!item?.youtubeId) continue;
            if (existingYt.has(item.youtubeId) || playedYtHistoryRef.current.has(item.youtubeId)) continue;
            if (existingTitles.has(String(item.title || "").toLowerCase().trim())) continue;
            existingYt.add(item.youtubeId);
            existingTitles.add(String(item.title || "").toLowerCase().trim());
            addedTracks.push({
              id: `auto-${item.youtubeId}-${Date.now()}-${i}`,
              title: item.title,
              artist: item.artist,
              source: item.source || "youtube",
              durationSec: item.durationSec || 210,
              youtubeId: item.youtubeId,
              thumbnail: item.thumbnail,
              bpm: item.bpm || 120,
              musicalKey: item.musicalKey || "A min",
              camelot: item.camelot || "8A",
            });
          }

          if (addedTracks.length === 0) return null;
          setTracks((prev) => [...prev, ...addedTracks]);
          return addedTracks[0];
        } catch {
          return null;
        } finally {
          refillingRef.current = false;
          refillPromiseRef.current = null;
          setRefillingQueue(false);
        }
      })();

      refillPromiseRef.current = job;
      return await job;
    },
    []
  );

  const pickNextFromQueue = useCallback((): Track | null => {
    const list = tracksRef.current;
    if (list.length === 0) return null;
    const currentTrack = engine.getActiveDeck().track;
    if (!currentTrack) return list[0];

    const idx = list.findIndex((t) => t.id === currentTrack.id);
    const afterCurrent = idx >= 0 ? list.slice(idx + 1) : list;

    if (afterCurrent.length > 0) {
      if (transitionRef.current.smartMix) {
        let best = afterCurrent[0];
        let bestScore = -1;
        for (const cand of afterCurrent) {
          const { score } = scoreTrackCompatibility(currentTrack, cand);
          if (score > bestScore) {
            bestScore = score;
            best = cand;
          }
        }
        return best;
      }
      if (shuffleRef.current) {
        return afterCurrent[Math.floor(Math.random() * afterCurrent.length)];
      }
      return afterCurrent[0];
    }

    if (repeatRef.current && !transitionRef.current.autoRefillQueue) {
      if (list.length === 1) return list[0];
      const others = list.filter((t) => t.id !== currentTrack.id);
      return others[0] || list[0];
    }

    return null;
  }, [engine]);

  const pickSequentialTrack = useCallback(
    (direction: 1 | -1): Track | null => {
      const list = tracksRef.current;
      if (list.length === 0) return null;
      const currentId = engine.getActiveDeck().track?.id;
      if (!currentId) return list[0];

      if (shuffleRef.current && list.length > 1) {
        const others = list.filter((t) => t.id !== currentId);
        return others[Math.floor(Math.random() * others.length)];
      }

      const idx = list.findIndex((t) => t.id === currentId);
      if (idx === -1) return list[0];
      const nextIdx = idx + direction;
      if (nextIdx >= list.length) return repeatRef.current ? list[0] : null;
      if (nextIdx < 0) return repeatRef.current ? list[list.length - 1] : list[0];
      return list[nextIdx];
    },
    [engine]
  );

  // Automatic pre-buffering + transition ONLY on natural song completion
  useEffect(() => {
    engine.setCallbacks(
      syncState,
      () => {
        // Only host / allowed controllers advance & broadcast automatic transitions in a Party room
        if (partyRef.current.inRoom && !partyRef.current.canControl) return;

        void (async () => {
          const activeTrack = engine.getActiveDeck().track;
          const prepared = preparedNextRef.current;
          let targetTrack: Track | null = null;
          let runDj = false;

          if (prepared && activeTrack && prepared.forTrackId === activeTrack.id) {
            preparedNextRef.current = null;
            targetTrack = prepared.nextTrack;
            runDj = prepared.runDj;
            commitDjTurnCount(runDj);
          } else {
            let next = pickNextFromQueue();
            if (!next && transitionRef.current.autoRefillQueue) {
              next = await fetchAutoRefillTrack(activeTrack);
            }
            if (!next && tracksRef.current.length > 0) {
              next =
                pickSequentialTrack(1) ||
                tracksRef.current.find((t) => t.id !== activeTrack?.id) ||
                tracksRef.current[0];
            }
            if (next) {
              targetTrack = await resolvePlayableTrack(next);
              runDj = peekShouldDjSpeakNext();
              commitDjTurnCount(runDj);
            }
          }

          if (targetTrack) {
            recordPlayedTrack(targetTrack);
            if (partyRef.current.inRoom && partyRef.current.canControl) {
              partyRef.current.syncPlayback({
                currentTrack: targetTrack,
                queue: tracksRef.current,
                isPlaying: true,
                positionSec: 0,
                djConfig: djRef.current,
                transitionConfig: transitionRef.current,
                forceSeek: true,
              });
            }
            void engine.transitionOnTrackEnd(
              targetTrack,
              transitionRef.current,
              djRef.current,
              runDj,
              buildRealContextPayload()
            );
          }
        })();
      },
      () => {
        // Pre-prepare incoming track & DJ audio ~24s BEFORE current track ends
        if (partyRef.current.inRoom && !partyRef.current.canControl) return;
        void (async () => {
          const activeTrack = engine.getActiveDeck().track;
          if (!activeTrack) return;
          if (preparedNextRef.current?.forTrackId === activeTrack.id) return;

          // Proactively top up queue when <= 2 tracks remain ahead so playback is truly endless
          const curIdx = tracksRef.current.findIndex((t) => t.id === activeTrack.id);
          const remainingCount = curIdx >= 0 ? tracksRef.current.length - 1 - curIdx : 0;
          if (remainingCount <= 2 && transitionRef.current.autoRefillQueue) {
            void fetchAutoRefillTrack(activeTrack);
          }

          let upcoming = pickNextFromQueue();
          if (!upcoming && transitionRef.current.autoRefillQueue) {
            upcoming = await fetchAutoRefillTrack(activeTrack);
          }
          if (!upcoming) return;

          const playableUpcoming = await resolvePlayableTrack(upcoming);
          const runDj = peekShouldDjSpeakNext();
          preparedNextRef.current = {
            forTrackId: activeTrack.id,
            nextTrack: playableUpcoming,
            runDj,
          };

          void engine.prewarmIncomingTrack(playableUpcoming);
          if (runDj && djRef.current.enabled) {
            void engine.prewarmDjAnnouncement(
              djRef.current,
              playableUpcoming,
              activeTrack,
              "intro",
              buildRealContextPayload()
            );
          }
        })();
      }
    );

    engine.setFeedCallbacks(
      (ev) => {
        pushMemoryItem(`Locutor dijo sobre ${ev.trackTitle}: "${ev.transcript.slice(0, 120)}"`);
        appendFeedEvent({
          type: "dj",
          title: ev.stationLabel,
          body: ev.transcript,
          meta: ev.trackTitle,
          audioBase64: ev.audioBase64,
          audioSegments: ev.audioSegments,
        });

        // Broadcast the exact synthesized DJ voice clip + transcript to everyone in the Party!
        if (
          partyRef.current.inRoom &&
          partyRef.current.canControl &&
          !applyingRemotePartyRef.current
        ) {
          partyRef.current.sendDjBroadcast({
            id: `dj-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            transcript: ev.transcript,
            stationLabel: ev.stationLabel,
            audioBase64: ev.audioBase64,
            audioSegments: ev.audioSegments,
            trackTitle: ev.trackTitle,
            timestamp: Date.now(),
          });
        }
      },
      (mix) => {
        setStats((prev) => ({
          ...prev,
          mixesCompletedCount: prev.mixesCompletedCount + 1,
        }));
        pushMemoryItem(
          `Mezcla ${mix.bars} compases: ${mix.fromTrack.title} -> ${mix.toTrack.title}`
        );
        appendFeedEvent({
          type: "mix",
          title:
            mix.mode === "beat_drop"
              ? `Drop rítmico (${mix.bars} barras)`
              : mix.mode === "vinyl_brake"
              ? `Frenazo vinilo (${mix.bars} barras)`
              : `Mezcla automática (${mix.bars} bars)`,
          body: `${mix.fromTrack.title} → ${mix.toTrack.title}`,
          meta: `${mix.fromTrack.bpm} BPM (${mix.fromTrack.camelot}) → ${mix.toTrack.bpm} BPM (${mix.toTrack.camelot})`,
        });
      }
    );

    const interval = window.setInterval(() => {
      engine.tickMonitor(transitionRef.current);
      syncState();
    }, 200);

    const onVisibility = () => {
      engine.handleVisibilityChange(transitionRef.current);
      syncState();
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [
    engine,
    syncState,
    pickNextFromQueue,
    pickSequentialTrack,
    fetchAutoRefillTrack,
    resolvePlayableTrack,
    recordPlayedTrack,
    peekShouldDjSpeakNext,
    commitDjTurnCount,
    buildRealContextPayload,
    appendFeedEvent,
    pushMemoryItem,
  ]);

  // Manual immediate playback + DJ announcement (stops any stale previous-track DJ audio immediately!)
  const handlePlayImmediate = useCallback(
    (track: Track) => {
      const mySessionSeq = ++playSessionSeqRef.current;
      const prevActiveTrack = engine.getActiveDeck().track || undefined;
      engine.stopDjSpeech();

      void (async () => {
        engine.resumeAudio();
        preparedNextRef.current = null;
        const playable = await resolvePlayableTrack(track);
        if (mySessionSeq !== playSessionSeqRef.current) return;

        recordPlayedTrack(playable);
        setStats((prev) => ({
          ...prev,
          tracksPlayedCount: prev.tracksPlayedCount + 1,
          lastStationName: djRef.current.stationName || "Wavly FM",
        }));
        pushMemoryItem(`Sonó "${playable.title}" de ${playable.artist}`);
        appendFeedEvent({
          type: "track",
          title: playable.title,
          body: playable.artist,
          meta: `${playable.bpm} BPM · ${playable.camelot}`,
        });

        // Background queue top-up if user skips close to the end of queue
        const curIdx = tracksRef.current.findIndex((t) => t.id === playable.id);
        const rem = curIdx >= 0 ? tracksRef.current.length - 1 - curIdx : 0;
        if (rem <= 2 && transitionRef.current.autoRefillQueue) {
          void fetchAutoRefillTrack(playable);
        }

        const broadcastPartyNow = () => {
          if (
            partyRef.current.inRoom &&
            partyRef.current.canControl &&
            !applyingRemotePartyRef.current
          ) {
            partyRef.current.syncPlayback({
              currentTrack: playable,
              queue: tracksRef.current,
              isPlaying: true,
              positionSec: 0,
              djConfig: djRef.current,
              transitionConfig: transitionRef.current,
              forceSeek: true,
            });
          }
        };

        const shouldWelcome = djRef.current.enabled && !hasWelcomedRef.current;
        if (shouldWelcome) {
          hasWelcomedRef.current = true;
          songsSinceDjRef.current = 0;
          const ctxPayload = buildRealContextPayload();
          await Promise.race([
            Promise.all([
              engine.prewarmIncomingTrack(playable),
              engine.prewarmDjAnnouncement(
                djRef.current,
                playable,
                undefined,
                "welcome",
                ctxPayload
              ),
            ]),
            new Promise((r) => setTimeout(r, 2000)),
          ]);
          if (mySessionSeq !== playSessionSeqRef.current) return;
          await engine.playImmediate(playable);
          syncState();
          broadcastPartyNow();
          if (mySessionSeq !== playSessionSeqRef.current) return;
          void engine.triggerDjAnnouncement(
            djRef.current,
            playable,
            undefined,
            "welcome",
            ctxPayload
          );
        } else {
          await engine.playImmediate(playable);
          if (mySessionSeq !== playSessionSeqRef.current) return;
          syncState();
          broadcastPartyNow();

          // Speak on manual skip/track selection respecting frequency setting (every 1 song by default!)
          if (djRef.current.enabled) {
            const shouldSpeak = peekShouldDjSpeakNext();
            commitDjTurnCount(shouldSpeak);
            if (shouldSpeak) {
              const ctxPayload = buildRealContextPayload();
              void engine.triggerDjAnnouncement(
                djRef.current,
                playable,
                prevActiveTrack?.id === playable.id ? undefined : prevActiveTrack,
                "intro",
                ctxPayload
              );
            }
          }
        }
      })();
    },
    [
      engine,
      resolvePlayableTrack,
      recordPlayedTrack,
      fetchAutoRefillTrack,
      syncState,
      pushMemoryItem,
      appendFeedEvent,
      buildRealContextPayload,
      peekShouldDjSpeakNext,
      commitDjTurnCount,
    ]
  );

  const handleTogglePlay = useCallback(() => {
    engine.resumeAudio();
    const active = engine.getActiveDeck();
    if (!active.track && tracksRef.current.length > 0) {
      handlePlayImmediate(tracksRef.current[0]);
      return;
    }
    engine.togglePlayPause();
    syncState();
    if (
      partyRef.current.inRoom &&
      partyRef.current.canControl &&
      !applyingRemotePartyRef.current
    ) {
      partyRef.current.syncPlayback({
        isPlaying: engine.getActiveDeck().isPlaying,
        positionSec: engine.getActiveDeck().getCurrentTime(),
        forceSeek: true,
      });
    }
  }, [engine, handlePlayImmediate, syncState]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== "Space") return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (
        tag === "input" ||
        tag === "textarea" ||
        tag === "select" ||
        tag === "button" ||
        target?.isContentEditable
      ) {
        return;
      }
      if (tracksRef.current.length === 0) return;
      e.preventDefault();
      handleTogglePlay();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleTogglePlay]);

  const handleManualNext = useCallback(() => {
    const next = pickSequentialTrack(1);
    if (next) {
      handlePlayImmediate(next);
    } else if (transitionRef.current.autoRefillQueue) {
      void fetchAutoRefillTrack(engine.getActiveDeck().track).then((added) => {
        if (added) handlePlayImmediate(added);
      });
    }
  }, [engine, fetchAutoRefillTrack, handlePlayImmediate, pickSequentialTrack]);

  const handleManualPrev = useCallback(() => {
    const prev = pickSequentialTrack(-1);
    if (prev) handlePlayImmediate(prev);
  }, [handlePlayImmediate, pickSequentialTrack]);

  const mediaHandlersRef = useRef({
    togglePlay: handleTogglePlay,
    next: handleManualNext,
    prev: handleManualPrev,
  });
  mediaHandlersRef.current = {
    togglePlay: handleTogglePlay,
    next: handleManualNext,
    prev: handleManualPrev,
  };

  useEffect(() => {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
    const ms = navigator.mediaSession;

    const actions: Array<[MediaSessionAction, MediaSessionActionHandler]> = [
      [
        "play",
        () => {
          if (!engine.getActiveDeck().isPlaying) {
            mediaHandlersRef.current.togglePlay();
          }
        },
      ],
      [
        "pause",
        () => {
          if (engine.getActiveDeck().isPlaying) {
            mediaHandlersRef.current.togglePlay();
          }
        },
      ],
      ["nexttrack", () => mediaHandlersRef.current.next()],
      ["previoustrack", () => mediaHandlersRef.current.prev()],
      [
        "seekto",
        (details) => {
          if (typeof details.seekTime === "number") {
            engine.seekActive(details.seekTime);
            syncState();
          }
        },
      ],
      [
        "seekbackward",
        (details) => {
          const offset = details.seekOffset || 10;
          const cur = engine.getActiveDeck().getCurrentTime();
          engine.seekActive(Math.max(0, cur - offset));
          syncState();
        },
      ],
      [
        "seekforward",
        (details) => {
          const offset = details.seekOffset || 10;
          const active = engine.getActiveDeck();
          engine.seekActive(
            Math.min(active.getDuration() || curPlus(active.getCurrentTime(), offset), active.getCurrentTime() + offset)
          );
          syncState();
        },
      ],
    ];

    function curPlus(cur: number, off: number) {
      return cur + off;
    }

    for (const [action, handler] of actions) {
      try {
        ms.setActionHandler(action, handler);
      } catch {
        // unsupported MediaSession action on this browser
      }
    }

    return () => {
      for (const [action] of actions) {
        try {
          ms.setActionHandler(action, null);
        } catch {
          // ignore
        }
      }
    };
  }, [engine, syncState]);

  const handleAddTrack = (track: Track, playNow = false, insertNext = false) => {
    const currentId = engine.getActiveDeck().track?.id;
    setTracks((prev) => {
      if (insertNext && currentId) {
        const idx = prev.findIndex((t) => t.id === currentId);
        if (idx >= 0) {
          const copy = [...prev];
          copy.splice(idx + 1, 0, track);
          return copy;
        }
      }
      return [...prev, track];
    });
    if (playNow) {
      handlePlayImmediate(track);
    }
  };

  const handleMoveTrack = (index: number, dir: -1 | 1) => {
    setTracks((prev) => {
      const target = index + dir;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(index, 1);
      copy.splice(target, 0, item);
      return copy;
    });
  };

  const handleRemoveTrack = (id: string) => {
    setTracks((prev) => prev.filter((t) => t.id !== id));
  };

  const handleSortSmartMix = () => {
    const currentId = engine.getActiveDeck().track?.id || null;
    setTracks((prev) => sortPlaylistSmartMix(prev, currentId));
  };

  const handleSpeakNow = () => {
    const current = engine.getActiveDeck().track || tracks[0];
    if (!current) return;
    void engine.triggerDjAnnouncement(
      djConfig,
      current,
      undefined,
      "manual",
      buildRealContextPayload()
    );
  };

  const handleDownloadOffline = async (track: Track) => {
    if (downloadingTrackId) return;
    setDownloadingTrackId(track.id);
    setOfflineNotice(null);
    try {
      const params = new URLSearchParams({
        title: track.title,
        artist: track.artist,
      });
      if (track.youtubeId) params.set("youtubeId", track.youtubeId);

      const res = await fetch(`/api/offline/download?${params.toString()}`);
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        throw new Error(errData?.error || "No se pudo descargar esta canción.");
      }
      const blob = await res.blob();
      const mimeType = res.headers.get("Content-Type") || blob.type || "audio/mp4";
      const isPreviewOnly = res.headers.get("X-Offline-Quality") === "preview";
      await saveOfflineAudioBlob(track, blob, mimeType, isPreviewOnly);
      await refreshOfflineList();
    } catch (err: any) {
      setOfflineNotice(err?.message || "No se pudo guardar sin conexión.");
    } finally {
      setDownloadingTrackId(null);
    }
  };

  const handleSaveLocalFileOffline = async (track: Track, file: File) => {
    try {
      await saveOfflineAudioBlob(track, file, file.type || "audio/mpeg", false);
      await refreshOfflineList();
    } catch {
      // ignore
    }
  };

  const handlePlayOfflineTrack = async (storageId: string) => {
    const playable = await getOfflinePlayableTrack(storageId);
    if (!playable) return;
    setTracks((prev) => {
      if (prev.some((t) => getOfflineStorageId(t) === storageId)) return prev;
      return [playable, ...prev];
    });
    handlePlayImmediate(playable);
  };

  const handleAddOfflineToQueue = async (storageId: string) => {
    const playable = await getOfflinePlayableTrack(storageId);
    if (!playable) return;
    setTracks((prev) => [...prev, { ...playable, id: `${storageId}-${Date.now()}` }]);
  };

  const handleDeleteOfflineTrack = async (storageId: string) => {
    await deleteOfflineTrack(storageId);
    await refreshOfflineList();
  };

  const handleGenerateSmartMix = async (
    prompt: string,
    count: number,
    replaceAndPlay: boolean
  ) => {
    setGeneratingSmartMix(true);
    setSmartMixError(null);
    activeStationGenreRef.current = prompt;
    try {
      const res = await fetch("/api/smart-mix/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt,
          tastes: preferences.musicTastes,
          count,
          excludeTitles: Array.from(playedTitlesHistoryRef.current).slice(-60),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || "No se pudo crear el Mix Inteligente.");
      }
      const rawTracks: Track[] = (data.tracks || []).map((item: any, i: number) => ({
        id: `mix-${item.youtubeId}-${Date.now()}-${i}`,
        title: item.title,
        artist: item.artist,
        source: item.source || "youtube",
        durationSec: item.durationSec || 210,
        youtubeId: item.youtubeId,
        thumbnail: item.thumbnail,
        bpm: item.bpm || 120,
        musicalKey: item.musicalKey || "A min",
        camelot: item.camelot || "8A",
      }));
      const ordered = sortPlaylistSmartMix(rawTracks);
      if (replaceAndPlay && ordered.length > 0) {
        setTracks(ordered);
        hasWelcomedRef.current = false;
        handlePlayImmediate(ordered[0]);
      } else {
        setTracks((prev) => [...prev, ...ordered]);
      }
    } catch (err: any) {
      setSmartMixError(err?.message || "Error al generar la playlist.");
    } finally {
      setGeneratingSmartMix(false);
    }
  };

  const handleLaunchMixPreset = async (
    preset: FeedMixPreset,
    replaceAndPlay: boolean
  ) => {
    setGeneratingMixId(preset.id);
    activeStationGenreRef.current = `${preset.title} ${preset.prompt}`;
    try {
      const res = await fetch("/api/smart-mix/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: preset.prompt,
          stationStyle: preset.title,
          seedHints: preset.tracksHint,
          count: 9,
          excludeTitles: Array.from(playedTitlesHistoryRef.current).slice(-60),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || "No se pudo cargar el mix.");
      }
      const rawTracks: Track[] = (data.tracks || []).map((item: any, i: number) => ({
        id: `preset-${item.youtubeId}-${Date.now()}-${i}`,
        title: item.title,
        artist: item.artist,
        source: item.source || "youtube",
        durationSec: item.durationSec || 210,
        youtubeId: item.youtubeId,
        thumbnail: item.thumbnail,
        bpm: item.bpm || 120,
        musicalKey: item.musicalKey || "A min",
        camelot: item.camelot || "8A",
      }));
      const ordered = sortPlaylistSmartMix(rawTracks);
      if (replaceAndPlay && ordered.length > 0) {
        setTracks(ordered);
        hasWelcomedRef.current = false;
        handlePlayImmediate(ordered[0]);
      } else {
        setTracks((prev) => [...prev, ...ordered]);
      }
    } finally {
      setGeneratingMixId(null);
    }
  };

  const handleTuneRadioStation = async (station: PresetRadioStation) => {
    setGeneratingMixId(station.id);
    setActiveStationId(station.id);
    activeStationGenreRef.current = `${station.name} ${station.genreLabel} ${station.description}`;
    try {
      setDjConfig((prev) => ({ ...prev, ...station.djConfig, enabled: true }));
      if (station.transitionMode) {
        setTransitionConfig((prev) => ({
          ...prev,
          mode: station.transitionMode!,
        }));
      }
      const res = await fetch("/api/smart-mix/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: `${station.genreLabel} ${station.description}`,
          stationStyle: station.name,
          seedHints: station.tracksHint,
          count: 9,
          excludeTitles: Array.from(playedTitlesHistoryRef.current).slice(-60),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || "No se pudo sintonizar la emisora.");
      }
      const stationTracks: Track[] = (data.tracks || []).map((item: any, i: number) => ({
        id: `st-${station.id}-${item.youtubeId}-${Date.now()}-${i}`,
        title: item.title,
        artist: item.artist,
        source: item.source || "youtube",
        durationSec: item.durationSec || 210,
        youtubeId: item.youtubeId,
        thumbnail: item.thumbnail,
        bpm: item.bpm || 102,
        musicalKey: item.musicalKey || "A min",
        camelot: item.camelot || "8A",
      }));
      if (stationTracks.length > 0) {
        setTracks(stationTracks);
        hasWelcomedRef.current = false;
        handlePlayImmediate(stationTracks[0]);
      }
    } finally {
      setGeneratingMixId(null);
    }
  };

  const handleSavePlaylist = (name: string) => {
    if (tracks.length === 0) return;
    setSavedPlaylists((prev) => [
      {
        id: `pl-${Date.now()}`,
        name,
        createdAt: Date.now(),
        tracks,
      },
      ...prev,
    ]);
  };

  const handleLoadPlaylist = (pl: SavedPlaylist, playImmediately: boolean) => {
    const cloned = pl.tracks.map((t, i) => ({
      ...t,
      id: `${t.id}-load-${Date.now()}-${i}`,
    }));
    setTracks(cloned);
    if (playImmediately && cloned.length > 0) {
      hasWelcomedRef.current = false;
      handlePlayImmediate(cloned[0]);
    }
  };

  const handleDeletePlaylist = (id: string) => {
    setSavedPlaylists((prev) => prev.filter((p) => p.id !== id));
  };

  const handleImportTracksBatch = (
    imported: Track[],
    options: { playNow?: boolean; saveAsName?: string }
  ) => {
    if (imported.length === 0) return;
    const ordered = transitionConfig.smartMix
      ? sortPlaylistSmartMix(imported)
      : imported;

    if (options.saveAsName) {
      setSavedPlaylists((prev) => [
        {
          id: `pl-sp-${Date.now()}`,
          name: options.saveAsName!,
          createdAt: Date.now(),
          tracks: ordered,
        },
        ...prev,
      ]);
      return;
    }

    if (options.playNow) {
      setTracks(ordered);
      hasWelcomedRef.current = false;
      handlePlayImmediate(ordered[0]);
    } else {
      setTracks((prev) => [...prev, ...ordered]);
    }
  };

  const handleImportSpotifyPlaylist = async (
    url: string,
    action: "play" | "save"
  ): Promise<string | null> => {
    const res = await fetch("/api/resolve-media", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ queryOrUrl: url.trim(), filter: "all" }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data?.error || "No se pudo leer esta playlist de Spotify.");
    }
    const items = Array.isArray(data?.results) ? data.results : [];
    if (items.length === 0) {
      throw new Error("No se encontraron canciones en este enlace de Spotify.");
    }
    const built: Track[] = items.map((item: any, idx: number) => ({
      id: `sp-${item.youtubeId || "lazy"}-${Date.now()}-${idx}`,
      title: item.title,
      artist: item.artist,
      source: "spotify",
      durationSec: item.durationSec || 210,
      youtubeId: item.youtubeId || "",
      searchQuery: item.searchQuery || `${item.artist} ${item.title}`,
      spotifyUrl: item.spotifyUrl,
      thumbnail: item.thumbnail,
      bpm: item.bpm || 120,
      musicalKey: item.musicalKey || "A min",
      camelot: item.camelot || "8A",
    }));
    const ordered = transitionConfig.smartMix ? sortPlaylistSmartMix(built) : built;
    const title = data?.playlistInfo?.title || "Playlist de Spotify";

    if (action === "save") {
      setSavedPlaylists((prev) => [
        {
          id: `pl-sp-${Date.now()}`,
          name: title,
          createdAt: Date.now(),
          tracks: ordered,
        },
        ...prev,
      ]);
      return `Playlist "${title}" guardada con ${ordered.length} canciones.`;
    }

    setTracks(ordered);
    hasWelcomedRef.current = false;
    handlePlayImmediate(ordered[0]);
    return `Importada "${title}" (${ordered.length} canciones) y reproduciendo.`;
  };

  const handleSaveDjProfile = (name: string) => {
    setSavedDjs((prev) => [
      {
        id: `dj-${Date.now()}`,
        name,
        createdAt: Date.now(),
        config: { ...djConfig },
      },
      ...prev,
    ]);
  };

  const handleLoadDjProfile = (profile: SavedDjProfile) => {
    setDjConfig({ ...profile.config });
    hasWelcomedRef.current = false;
  };

  const handleDeleteDjProfile = (id: string) => {
    setSavedDjs((prev) => prev.filter((d) => d.id !== id));
  };

  const handleSaveCustomStation = (station: SavedRadioStation) => {
    setSavedStations((prev) => {
      const exists = prev.some((s) => s.id === station.id);
      if (exists) {
        return prev.map((s) => (s.id === station.id ? station : s));
      }
      return [station, ...prev];
    });
  };

  const handleDeleteCustomStation = (id: string) => {
    setSavedStations((prev) => prev.filter((s) => s.id !== id));
  };

  const handleSaveBoothAsStation = (boothConfig: DjConfig) => {
    const cleanName = boothConfig.stationName.trim() || "Mi Radio Personalizada";
    const cleanDj = boothConfig.djName.trim() || "Locutor Wavly";
    const station: SavedRadioStation = {
      id: `custom-booth-${Date.now()}`,
      name: cleanName,
      frequency: "100.5 FM",
      genreLabel: "Radio personalizada",
      description:
        boothConfig.personalityPrompt.trim().slice(0, 110) ||
        `Cabina creada con ${cleanDj}.`,
      coverUrl: boothConfig.stationCoverUrl || "",
      transitionMode: transitionConfig.mode,
      djConfig: { ...boothConfig, stationName: cleanName, djName: cleanDj, enabled: true },
      tracksHint: preferences.musicTastes
        ? preferences.musicTastes.split(",").map((x) => x.trim()).filter(Boolean)
        : [],
      createdAt: Date.now(),
    };
    handleSaveCustomStation(station);
  };

  const activeTrack =
    engineState.activeDeck === "A"
      ? engineState.deckA.track
      : engineState.deckB.track;

  useEffect(() => {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
    const ms = navigator.mediaSession;
    ms.playbackState =
      engineState.isPlaying || engineState.isTransitioning ? "playing" : "paused";

    if (activeTrack && typeof MediaMetadata !== "undefined") {
      try {
        ms.metadata = new MediaMetadata({
          title: activeTrack.title,
          artist: activeTrack.artist,
          album: djConfig.stationName || "Wavly FM",
          artwork: activeTrack.thumbnail
            ? [
                {
                  src: activeTrack.thumbnail,
                  sizes: "512x512",
                  type: "image/jpeg",
                },
              ]
            : [],
        });
      } catch {
        // ignore MediaMetadata error
      }
    }

    const deck =
      engineState.activeDeck === "A" ? engineState.deckA : engineState.deckB;
    if (
      typeof ms.setPositionState === "function" &&
      deck.duration > 0 &&
      deck.currentTime >= 0 &&
      deck.currentTime <= deck.duration
    ) {
      try {
        ms.setPositionState({
          duration: deck.duration,
          playbackRate: 1,
          position: deck.currentTime,
        });
      } catch {
        // ignore
      }
    }
  }, [
    activeTrack?.id,
    activeTrack?.title,
    activeTrack?.artist,
    activeTrack?.thumbnail,
    djConfig.stationName,
    engineState.isPlaying,
    engineState.isTransitioning,
    engineState.activeDeck,
    engineState.deckA.duration,
    engineState.deckB.duration,
    Math.floor(
      (engineState.activeDeck === "A"
        ? engineState.deckA.currentTime
        : engineState.deckB.currentTime) / 2
    ),
  ]);

  const isCurrentTrackOffline = Boolean(
    activeTrack && offlineIds.has(getOfflineStorageId(activeTrack))
  );

  const bg = BACKGROUND_THEMES[preferences.background];
  const accent = ACCENT_THEMES[preferences.accent];

  const selectBottomTab = (tab: BottomTab) => {
    setActiveTab(tab);
    setPlayerOpen(false);
    setSettingsOpen(false);
  };

  return (
    <div className={`relative min-h-screen ${bg.pageBg} text-[#f4f4f5] flex flex-col transition-colors duration-300 overflow-x-hidden`}>
      {/* Ambient Liquid Glass Cover Glow */}
      {preferences.blurArtworkBackdrop && activeTrack?.thumbnail && (
        <div
          aria-hidden="true"
          className="fixed inset-0 pointer-events-none opacity-[0.18] blur-3xl scale-125 transition-opacity duration-700 z-0"
          style={{
            backgroundImage: `url(${activeTrack.thumbnail})`,
            backgroundSize: "cover",
            backgroundPosition: "center",
          }}
        />
      )}

      {/* TOP BAR: Upper-left Ajustes + Wavly Brand + Party / PWA Install */}
      <header className={`sticky top-0 z-30 safe-top ${bg.headerBg}`}>
        <div className="max-w-[980px] mx-auto px-4 sm:px-6 py-3 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => {
                setSettingsOpen((s) => !s);
                setPlayerOpen(false);
              }}
              aria-label="Ajustes"
              className={`liquid-btn px-3 py-2 rounded-full border text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 ${
                settingsOpen
                  ? "bg-white text-black border-white font-semibold"
                  : "bg-white/[0.09] hover:bg-white/[0.16] text-neutral-100 border-white/15"
              }`}
            >
              {settingsOpen ? <X className="w-3.5 h-3.5" /> : <Settings className="w-3.5 h-3.5" />}
              <span>Ajustes</span>
            </button>

            <span className="font-[family-name:var(--font-display)] text-lg font-bold tracking-tight text-white truncate">
              Wavly
            </span>
          </div>

          <div className="flex items-center gap-2 text-xs text-neutral-400 shrink-0">
            <button
              type="button"
              onClick={() => setPartyOpen(true)}
              className={`liquid-btn px-3 py-1.5 rounded-full border text-xs font-semibold flex items-center gap-1.5 cursor-pointer shrink-0 ${
                party.inRoom
                  ? `${accent.softBgClass} ${accent.borderClass} ${accent.textClass}`
                  : "bg-white/[0.09] hover:bg-white/[0.16] text-white border-white/15"
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              <span>{party.inRoom ? `Party · ${party.roomState?.code}` : "Party"}</span>
            </button>

            <PWAInstallButton preferences={preferences} />

            {(preferences.offlineMode || !isOnline) && (
              <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/[0.08] text-neutral-200 border border-white/10">
                <WifiOff className={`w-3.5 h-3.5 ${accent.textClass}`} />
                <span>{!isOnline ? "Sin Wi-Fi" : "Offline"}</span>
              </span>
            )}
            {djConfig.enabled && djConfig.stationName && (
              <span className="hidden md:inline-flex items-center gap-1.5 text-neutral-300 truncate max-w-[170px]">
                <Radio className={`w-3.5 h-3.5 ${accent.textClass}`} />
                <span className="truncate">{djConfig.stationName}</span>
              </span>
            )}
          </div>
        </div>
      </header>

      {/* MAIN CONTENT (Extra bottom padding so Mini-Player + 3-button Bottom Bar never obscure content) */}
      <main className="relative z-10 flex-1 max-w-[980px] w-full mx-auto px-4 sm:px-6 pt-5 pb-44">
        {!isOnline && (
          <div className="mb-4 liquid-glass-inner rounded-2xl px-4 py-2.5 text-xs text-amber-200 flex items-center justify-between gap-3">
            <span className="flex items-center gap-2">
              <WifiOff className="w-3.5 h-3.5 shrink-0" />
              <span>Sin conexión a internet: usando tu biblioteca guardada offline.</span>
            </span>
          </div>
        )}

        {offlineNotice && (
          <div className="mb-4 rounded-2xl bg-amber-500/10 border border-amber-500/25 px-4 py-2.5 text-xs text-amber-200 flex items-center justify-between gap-3">
            <span>{offlineNotice}</span>
            <button
              type="button"
              onClick={() => setOfflineNotice(null)}
              className="underline shrink-0 cursor-pointer"
            >
              Cerrar
            </button>
          </div>
        )}

        {/* Persistent PlayerStage (kept mounted >=256px even when minimized so YouTube background autoplay never freezes) */}
        <div
          className={
            playerOpen
              ? "block"
              : "fixed bottom-0 right-0 w-64 h-64 opacity-[0.01] pointer-events-none overflow-hidden -z-10"
          }
        >
          <PlayerStage
            engine={engine}
            state={engineState}
            transitionConfig={transitionConfig}
            preferences={preferences}
            masterVolume={masterVolume}
            shuffle={shuffle}
            repeat={repeat}
            fmEnabled={djConfig.enabled}
            hasTracks={tracks.length > 0}
            isTrackOffline={isCurrentTrackOffline}
            downloadingTrackId={downloadingTrackId}
            onDownloadOffline={(tr) => void handleDownloadOffline(tr)}
            onMinimize={() => setPlayerOpen(false)}
            onTogglePlay={handleTogglePlay}
            onPrev={handleManualPrev}
            onNext={handleManualNext}
            onSeek={(sec) => {
              engine.seekActive(sec);
              syncState();
              if (
                partyRef.current.inRoom &&
                partyRef.current.canControl &&
                !applyingRemotePartyRef.current
              ) {
                partyRef.current.syncPlayback({
                  positionSec: sec,
                  isPlaying: engine.getActiveDeck().isPlaying,
                  forceSeek: true,
                });
              }
            }}
            onVolumeChange={(vol) => {
              setMasterVolume(vol);
              engine.setMasterVolume(vol);
            }}
            onToggleShuffle={() => setShuffle((s) => !s)}
            onToggleRepeat={() => setRepeat((r) => !r)}
            onToggleFm={() =>
              setDjConfig((prev) => ({ ...prev, enabled: !prev.enabled }))
            }
            onSpeakNow={handleSpeakNow}
            onStopSpeaking={() => engine.stopDjSpeech()}
            onOpenSearch={() => selectBottomTab("buscador")}
          />
        </div>

        {/* SETTINGS VIEW (opened from upper-left Ajustes button) */}
        {!playerOpen && settingsOpen && (
          <div className="space-y-5">
            <div className={`${bg.cardBg} rounded-3xl p-2 flex flex-wrap gap-1.5`}>
              <button
                type="button"
                onClick={() => setSettingsSubTab("perfil")}
                className={`flex-1 min-w-[130px] px-3 py-2.5 rounded-2xl text-xs font-medium transition-all cursor-pointer ${
                  settingsSubTab === "perfil"
                    ? "bg-white text-black font-semibold shadow-sm"
                    : "text-neutral-300 hover:text-white hover:bg-white/[0.06]"
                }`}
              >
                Perfil, Horas y Estilo
              </button>
              <button
                type="button"
                onClick={() => setSettingsSubTab("locutor")}
                className={`flex-1 min-w-[130px] px-3 py-2.5 rounded-2xl text-xs font-medium transition-all cursor-pointer ${
                  settingsSubTab === "locutor"
                    ? "bg-white text-black font-semibold shadow-sm"
                    : "text-neutral-300 hover:text-white hover:bg-white/[0.06]"
                }`}
              >
                Locutor FM y Acentos
              </button>
              <button
                type="button"
                onClick={() => setSettingsSubTab("transiciones")}
                className={`flex-1 min-w-[130px] px-3 py-2.5 rounded-2xl text-xs font-medium transition-all cursor-pointer ${
                  settingsSubTab === "transiciones"
                    ? "bg-white text-black font-semibold shadow-sm"
                    : "text-neutral-300 hover:text-white hover:bg-white/[0.06]"
                }`}
              >
                Transiciones y Cortes
              </button>
            </div>

            {settingsSubTab === "perfil" && (
              <PreferencesPanel
                preferences={preferences}
                stats={stats}
                onChange={setPreferences}
              />
            )}

            {settingsSubTab === "locutor" && (
              <DjBoothPanel
                config={djConfig}
                onChange={(next) => {
                  if (next.djName !== djConfig.djName) {
                    hasWelcomedRef.current = false;
                  }
                  setDjConfig(next);
                }}
                preferences={preferences}
                onOpenPreferences={() => setSettingsSubTab("perfil")}
                djStatus={engineState.djStatus}
                djTranscript={engineState.djTranscript}
                djError={engineState.djError}
                onPreviewVoice={() => void engine.previewDjVoice(djConfig)}
                onPreviewSfx={() => void engine.previewSfx(djConfig)}
                onSpeakNow={handleSpeakNow}
                onStopSpeaking={() => engine.stopDjSpeech()}
                hasActiveTrack={Boolean(activeTrack || tracks.length > 0)}
                savedDjs={savedDjs}
                onSaveDjProfile={handleSaveDjProfile}
                onLoadDjProfile={handleLoadDjProfile}
                onDeleteDjProfile={handleDeleteDjProfile}
                onSaveAsRadioStation={handleSaveBoothAsStation}
              />
            )}

            {settingsSubTab === "transiciones" && (
              <TransitionStudio
                config={transitionConfig}
                currentTrack={activeTrack}
                preferences={preferences}
                onChange={setTransitionConfig}
                onPreviewTransition={() =>
                  engine.previewTransitionFx(transitionConfig, activeTrack?.bpm || 104)
                }
              />
            )}
          </div>
        )}

        {/* 3 CORE TABS: FEED (Left) · BUSCADOR (Middle) · GUARDADOS (Right) */}
        {!playerOpen && !settingsOpen && (
          <>
            {activeTab === "feed" && (
              <FeedPanel
                realContext={realContext}
                contextLoading={contextLoading}
                contextError={contextError}
                onRefreshContext={() =>
                  void fetchRadioContext(
                    preferences.city,
                    preferences.newsTopics,
                    true
                  )
                }
                feedEvents={feedEvents}
                onReplayDj={(clip) =>
                  void engine.replayDjClip(
                    clip,
                    djConfig.radioMicEffect,
                    djConfig.duckLevel
                  )
                }
                preferences={preferences}
                onOpenSettings={() => {
                  setSettingsOpen(true);
                  setSettingsSubTab("perfil");
                }}
                onAddTrack={handleAddTrack}
                onLaunchMixPreset={handleLaunchMixPreset}
                onTuneRadioStation={handleTuneRadioStation}
                generatingMixId={generatingMixId}
                activeStationId={activeStationId}
                offlineIds={offlineIds}
                downloadingTrackId={downloadingTrackId}
                onDownloadOffline={(tr) => void handleDownloadOffline(tr)}
                savedStations={savedStations}
                onSaveCustomStation={handleSaveCustomStation}
                onDeleteCustomStation={handleDeleteCustomStation}
                onOpenParty={() => setPartyOpen(true)}
                partyRoomCode={party.roomState?.code || null}
              />
            )}

            {activeTab === "buscador" && (
              <MediaSourcePanel
                onAddTrack={handleAddTrack}
                onImportTracksBatch={handleImportTracksBatch}
                preferences={preferences}
                offlineIds={offlineIds}
                downloadingTrackId={downloadingTrackId}
                onDownloadOffline={(tr) => void handleDownloadOffline(tr)}
                onSaveLocalFileOffline={handleSaveLocalFileOffline}
                onGenerateSmartMix={handleGenerateSmartMix}
                generatingSmartMix={generatingSmartMix}
                smartMixError={smartMixError}
              />
            )}

            {activeTab === "guardados" && (
              <SavedHubPanel
                preferences={preferences}
                onToggleOfflineMode={(enabled) =>
                  setPreferences((p) => ({ ...p, offlineMode: enabled }))
                }
                offlineRecords={offlineRecords}
                onPlayOfflineTrack={(id) => void handlePlayOfflineTrack(id)}
                onAddOfflineToQueue={(id) => void handleAddOfflineToQueue(id)}
                onDeleteOfflineTrack={(id) => void handleDeleteOfflineTrack(id)}
                onSaveLocalFileOffline={handleSaveLocalFileOffline}
                savedPlaylists={savedPlaylists}
                onLoadPlaylist={handleLoadPlaylist}
                onDeletePlaylist={handleDeletePlaylist}
                onImportSpotifyPlaylist={handleImportSpotifyPlaylist}
                savedDjs={savedDjs}
                onLoadDjProfile={handleLoadDjProfile}
                onDeleteDjProfile={handleDeleteDjProfile}
                tracks={tracks}
                currentTrack={activeTrack}
                smartMixEnabled={transitionConfig.smartMix}
                autoRefillQueue={transitionConfig.autoRefillQueue}
                refillingQueue={refillingQueue}
                offlineIds={offlineIds}
                downloadingTrackId={downloadingTrackId}
                onDownloadOffline={(tr) => void handleDownloadOffline(tr)}
                onPlayTrack={handlePlayImmediate}
                onMoveTrack={handleMoveTrack}
                onRemoveTrack={handleRemoveTrack}
                onSortSmartMix={handleSortSmartMix}
                onOpenSearch={() => selectBottomTab("buscador")}
                onSavePlaylist={handleSavePlaylist}
              />
            )}
          </>
        )}
      </main>

      {/* REAL-TIME PARTY MODAL */}
      <PartyPanel
        open={partyOpen}
        onClose={() => setPartyOpen(false)}
        preferences={preferences}
        roomState={party.roomState}
        clientId={party.clientId}
        isHost={party.isHost}
        canControl={party.canControl}
        connected={party.connected}
        connecting={party.connecting}
        error={party.error}
        pendingJoinCode={party.pendingJoinCode}
        onClearError={party.clearError}
        onCreateRoom={(name) =>
          void party.createRoom({
            name,
            queue: tracksRef.current,
            currentTrack: engine.getActiveDeck().track,
            isPlaying: engine.getActiveDeck().isPlaying,
            positionSec: engine.getActiveDeck().getCurrentTime(),
            djConfig: djRef.current,
            transitionConfig: transitionRef.current,
          })
        }
        onJoinRoom={(code, name) => void party.joinRoom(code, name)}
        onLeaveRoom={party.leaveRoom}
        onToggleGuestControl={party.toggleGuestControl}
        onUnlockGuestAudio={() => {
          engine.resumeAudio();
          if (party.roomState) {
            handleRemotePartyState(party.roomState, true);
          }
        }}
      />

      {/* BOTTOM DOCK: Minimized Now-Playing Bar + STRICTLY 3 BOTTOM BUTTONS */}
      <div className="fixed bottom-0 inset-x-0 z-40 pointer-events-none">
        <div className="max-w-[980px] mx-auto px-3 sm:px-6 safe-bottom-dock space-y-2">
          {/* Sleek Minimizable Now-Playing Bar (only shown when player is minimized & a track exists) */}
          {!playerOpen && activeTrack && (
            <div className="pointer-events-auto liquid-glass rounded-3xl px-3.5 py-2.5 flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => {
                  setPlayerOpen(true);
                  setSettingsOpen(false);
                }}
                className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
              >
                {activeTrack.thumbnail ? (
                  <img
                    src={activeTrack.thumbnail}
                    alt={activeTrack.title}
                    referrerPolicy="no-referrer"
                    className="w-10 h-10 rounded-xl object-cover shrink-0 bg-white/5"
                  />
                ) : (
                  <div className="w-10 h-10 rounded-xl bg-white/10 flex items-center justify-center shrink-0">
                    <Radio className={`w-4 h-4 ${accent.textClass}`} />
                  </div>
                )}
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-white truncate">
                    {activeTrack.title}
                  </div>
                  <div className="text-[11px] text-neutral-300 truncate">
                    {engineState.djStatus === "speaking"
                      ? `Al aire: ${djConfig.djName} · ${activeTrack.artist}`
                      : activeTrack.artist}
                  </div>
                </div>
              </button>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={handleTogglePlay}
                  aria-label={engineState.isPlaying ? "Pausar" : "Reproducir"}
                  className="liquid-btn w-10 h-10 rounded-full bg-white text-black hover:bg-neutral-200 flex items-center justify-center cursor-pointer"
                >
                  {engineState.isPlaying ? (
                    <Pause className="w-4 h-4 fill-current" />
                  ) : (
                    <Play className="w-4 h-4 fill-current ml-0.5" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleManualNext}
                  aria-label="Siguiente"
                  className="liquid-btn w-10 h-10 rounded-full bg-white/[0.12] hover:bg-white/[0.2] text-white flex items-center justify-center cursor-pointer"
                >
                  <SkipForward className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPlayerOpen(true);
                    setSettingsOpen(false);
                  }}
                  aria-label="Expandir reproductor"
                  className="liquid-btn w-10 h-10 rounded-full bg-white/[0.12] hover:bg-white/[0.2] text-neutral-200 flex items-center justify-center cursor-pointer"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* STRICTLY THREE (3) BOTTOM BUTTONS: Feed (Left) · Buscador (Middle) · Guardados (Right) */}
          <nav
            aria-label="Navegación principal"
            className="pointer-events-auto liquid-glass-dock rounded-[28px] grid grid-cols-3 gap-1.5 p-1.5"
          >
            <button
              type="button"
              onClick={() => selectBottomTab("feed")}
              className={`py-2.5 px-3 rounded-2xl flex flex-col sm:flex-row items-center justify-center gap-1.5 text-xs font-medium transition-all cursor-pointer ${
                !playerOpen && !settingsOpen && activeTab === "feed"
                  ? "bg-white text-black font-semibold shadow-sm"
                  : "text-neutral-200 hover:text-white hover:bg-white/[0.08]"
              }`}
            >
              <Compass className="w-4 h-4" />
              <span>Feed</span>
            </button>

            <button
              type="button"
              onClick={() => selectBottomTab("buscador")}
              className={`py-2.5 px-3 rounded-2xl flex flex-col sm:flex-row items-center justify-center gap-1.5 text-xs font-medium transition-all cursor-pointer ${
                !playerOpen && !settingsOpen && activeTab === "buscador"
                  ? "bg-white text-black font-semibold shadow-sm"
                  : "text-neutral-200 hover:text-white hover:bg-white/[0.08]"
              }`}
            >
              <Search className="w-4 h-4" />
              <span>Buscador</span>
            </button>

            <button
              type="button"
              onClick={() => selectBottomTab("guardados")}
              className={`py-2.5 px-3 rounded-2xl flex flex-col sm:flex-row items-center justify-center gap-1.5 text-xs font-medium transition-all cursor-pointer ${
                !playerOpen && !settingsOpen && activeTab === "guardados"
                  ? "bg-white text-black font-semibold shadow-sm"
                  : "text-neutral-200 hover:text-white hover:bg-white/[0.08]"
              }`}
            >
              <Bookmark className="w-4 h-4" />
              <span>Guardados</span>
            </button>
          </nav>
        </div>
      </div>
    </div>
  );
}
