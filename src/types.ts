export type TrackSource = "local" | "youtube" | "spotify";

export interface Track {
  id: string;
  title: string;
  artist: string;
  source: TrackSource;
  durationSec: number;
  url?: string;
  youtubeId?: string;
  searchQuery?: string;
  spotifyUrl?: string;
  thumbnail?: string;
  bpm: number;
  musicalKey: string;
  camelot: string;
}

export type TransitionMode =
  | "beat_drop"
  | "club_bass"
  | "smart_6bar"
  | "vinyl_brake"
  | "paranormal"
  | "radio_fm"
  | "classic";

export interface SpotifyPlaylistInfo {
  title: string;
  cover: string;
  totalCount: number;
  importedCount: number;
  sourceUrl: string;
}

export interface TransitionConfig {
  overlapOnEnd: boolean;
  smartMix: boolean;
  autoRefillQueue: boolean;
  bars: number;
  fallbackSec: number;
  mode: TransitionMode;
  spectralEcho: number;
  staticIntensity: number;
}

export type DjFrequency = "every" | "every_2" | "every_3" | "random";

export type DjAccentCountry =
  | "neutral"
  | "pr"
  | "do"
  | "co"
  | "mx"
  | "ar"
  | "es"
  | "cl";

export type GeminiVoiceName =
  | "Charon"
  | "Fenrir"
  | "Kore"
  | "Puck"
  | "Zephyr"
  | "Tomas"
  | "Elena"
  | "Andrew"
  | "Ava"
  | "Brian";

export type DjVoiceEngineMode = "hybrid" | "unlimited";

export type DjSfxPack =
  | "auto"
  | "none"
  | "urban_fm"
  | "club"
  | "retro_fm"
  | "nocturnal"
  | "custom";

export interface DjConfig {
  enabled: boolean;
  voiceEngine: DjVoiceEngineMode;
  format: "solo" | "duo";
  stationName: string;
  djName: string;
  coHostName: string;
  voiceName: GeminiVoiceName;
  coHostVoiceName: GeminiVoiceName;
  accentCountry: DjAccentCountry;
  personalityPrompt: string;
  language: "es" | "en";
  frequency: DjFrequency;
  includeRandomBanter: boolean;
  includeTime: boolean;
  includeWeather: boolean;
  includeNews: boolean;
  radioMicEffect: boolean;
  duckLevel: number;
  sfxPack?: DjSfxPack;
  customSfxId?: string;
  customSfxName?: string;
  stationCoverUrl?: string;
}

export interface DjPersonaPreset {
  id: string;
  label: string;
  tagline: string;
  config: Partial<DjConfig>;
}

export interface SavedDjProfile {
  id: string;
  name: string;
  createdAt: number;
  config: DjConfig;
}

export interface SavedRadioStation {
  id: string;
  name: string;
  frequency: string;
  genreLabel: string;
  description: string;
  coverUrl: string;
  transitionMode: TransitionMode;
  djConfig: DjConfig;
  tracksHint: string[];
  createdAt: number;
}

export interface SavedPlaylist {
  id: string;
  name: string;
  createdAt: number;
  tracks: Track[];
}

export interface FeedMixPreset {
  id: string;
  title: string;
  subtitle: string;
  moodLabel: string;
  coverUrl: string;
  prompt: string;
  tracksHint: string[];
}

export interface PresetRadioStation {
  id: string;
  name: string;
  frequency: string;
  hostsLabel: string;
  genreLabel: string;
  description: string;
  coverUrl: string;
  djConfig: Partial<DjConfig>;
  transitionMode?: TransitionMode;
  tracksHint: string[];
}

export interface ListeningStats {
  totalSecondsListened: number;
  tracksPlayedCount: number;
  mixesCompletedCount: number;
  lastStationName: string;
}

export type AccentTheme =
  | "emerald"
  | "amber"
  | "blue"
  | "rose"
  | "violet"
  | "cyan"
  | "white";

export type BackgroundTheme =
  | "obsidian"
  | "slate"
  | "oled"
  | "midnight"
  | "wine";

export type SurfaceStyle =
  | "liquid_glass"
  | "liquid_tinted"
  | "solid"
  | "oled";

export type PlayerVisualStyle = "cover" | "vinyl" | "immersive";

export interface UserPreferences {
  accent: AccentTheme;
  background: BackgroundTheme;
  surfaceStyle: SurfaceStyle;
  customColorHex: string;
  tintIntensity: number;
  playerStyle: PlayerVisualStyle;
  blurArtworkBackdrop: boolean;
  showLyrics: boolean;
  offlineMode: boolean;
  compactQueue: boolean;
  showMusicalTheory: boolean;
  listenerName: string;
  city: string;
  newsTopics: string;
  musicTastes: string;
  djMemoryNotes: string;
}

export interface RealNewsItem {
  headline: string;
  summary: string;
}

export interface GroundingSource {
  title: string;
  url: string;
}

export interface RealRadioContext {
  city: string;
  weatherText: string;
  temperatureC: number | null;
  news: RealNewsItem[];
  sources: GroundingSource[];
  fetchedAt: number;
}

export interface DjAudioSegment {
  audioBase64: string;
  mimeType: string;
  pauseAfterMs?: number;
}

export interface PartyMember {
  id: string;
  name: string;
  isHost: boolean;
}

export interface PartyDjBroadcast {
  id: string;
  transcript: string;
  stationLabel: string;
  audioBase64?: string;
  audioSegments?: DjAudioSegment[];
  trackTitle: string;
  timestamp: number;
}

export interface PartyRoomState {
  code: string;
  hostClientId: string;
  members: PartyMember[];
  queue: Track[];
  currentTrack: Track | null;
  isPlaying: boolean;
  positionSec: number;
  updatedAtMs: number;
  djConfig: DjConfig | null;
  transitionConfig: TransitionConfig | null;
  allowGuestControl: boolean;
  latestDjBroadcast: PartyDjBroadcast | null;
}

export interface FeedEvent {
  id: string;
  type: "dj" | "track" | "mix";
  timestamp: number;
  title: string;
  body: string;
  meta?: string;
  audioBase64?: string;
  audioSegments?: DjAudioSegment[];
}

export interface LyricsLine {
  timeSec: number;
  text: string;
}

export interface LyricsData {
  syncedLines: LyricsLine[];
  plainText: string;
  source: string;
}

export interface OfflineTrackRecord {
  id: string;
  track: Track;
  mimeType: string;
  sizeBytes: number;
  isPreviewOnly: boolean;
  savedAt: number;
}

export interface DeckSnapshot {
  deckId: "A" | "B";
  track: Track | null;
  currentTime: number;
  duration: number;
  isPlaying: boolean;
  gain: number;
}

export interface EngineState {
  activeDeck: "A" | "B";
  isPlaying: boolean;
  isTransitioning: boolean;
  transitionBarsProgress: number;
  crossfader: number;
  deckA: DeckSnapshot;
  deckB: DeckSnapshot;
  playbackError: string | null;
  djStatus: "idle" | "generating" | "speaking";
  djTranscript: string;
  djStationLabel: string;
  djError: string | null;
}
