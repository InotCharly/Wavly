import type {
  DeckSnapshot,
  DjAudioSegment,
  DjConfig,
  DjSfxPack,
  EngineState,
  PartyDjBroadcast,
  RealNewsItem,
  Track,
  TransitionConfig,
} from "../types";
import { computeBarsDurationSec } from "./AudioAnalyzer";
import {
  getCustomSfxArrayBuffer,
  getCustomSfxObjectUrl,
} from "../storage/OfflineStore";

export interface DjRealContextPayload {
  listenerName?: string;
  djMemoryNotes?: string;
  localTime?: string;
  localDate?: string;
  city?: string;
  weatherText?: string;
  news?: RealNewsItem[];
  recentHistory?: string[];
}

interface PrewarmedDjClip {
  key: string;
  transcript: string;
  stationLabel: string;
  audioBase64?: string;
  audioSegments: DjAudioSegment[];
  decodedBuffer?: AudioBuffer;
}

declare global {
  interface Window {
    YT?: any;
    onYouTubeIframeAPIReady?: () => void;
  }
}

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

let ytApiPromise: Promise<void> | null = null;

export function ensureYouTubeApiLoaded(): Promise<void> {
  if (window.YT && window.YT.Player) return Promise.resolve();
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise<void>((resolve) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (prev) prev();
      resolve();
    };
    if (!document.querySelector('script[src="https://www.youtube.com/iframe_api"]')) {
      const tag = document.createElement("script");
      tag.src = "https://www.youtube.com/iframe_api";
      tag.async = true;
      document.head.appendChild(tag);
    }
  });
  return ytApiPromise;
}

const streamProbeCache = new Map<string, { ok: boolean; expiresAt: number }>();

async function probeDirectYoutubeStream(youtubeId: string): Promise<boolean> {
  if (!youtubeId) return false;
  const cached = streamProbeCache.get(youtubeId);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.ok;
  }
  try {
    const res = await fetch(
      `/api/audio/probe?youtubeId=${encodeURIComponent(youtubeId)}`,
      { signal: AbortSignal.timeout(6500) }
    );
    if (!res.ok) {
      streamProbeCache.set(youtubeId, { ok: false, expiresAt: Date.now() + 35000 });
      return false;
    }
    const data = await res.json();
    const ok = Boolean(data?.streamable);
    streamProbeCache.set(youtubeId, {
      ok,
      expiresAt: Date.now() + (ok ? 25 * 60 * 1000 : 45000),
    });
    return ok;
  } catch {
    return false;
  }
}

function createSilentWavUrl(): string {
  // 0.6s 8kHz 16-bit mono near-silent PCM WAV (~9.6KB) so mobile OS preserves audio focus across track handoffs
  const sampleRate = 8000;
  const numSamples = 4800;
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);
  const writeStr = (off: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, numSamples * 2, true);
  const blob = new Blob([buffer], { type: "audio/wav" });
  return URL.createObjectURL(blob);
}

class SingleDeck {
  readonly id: "A" | "B";
  private ctx: AudioContext;
  private destination: AudioNode;

  readonly audioEl: HTMLAudioElement;
  readonly bgAudioEl: HTMLAudioElement; // Pure native HTMLAudio never captured by AudioContext (survives screen lock on iOS/Android)
  private usingBgEl = false;
  private mediaSource: MediaElementAudioSourceNode;
  readonly eqLow: BiquadFilterNode;
  readonly eqMid: BiquadFilterNode;
  readonly eqHigh: BiquadFilterNode;
  readonly filterNode: BiquadFilterNode;
  readonly delayNode: DelayNode;
  readonly feedbackGain: GainNode;
  readonly wetGain: GainNode;
  readonly dryGain: GainNode;
  readonly deckGain: GainNode;

  private ytPlayer: any = null;
  private ytReady = false;
  private ytInitPromise: Promise<void> | null = null;
  private loadedYtId: string | null = null;
  private prewarmedYtId: string | null = null;
  private directStreamYtId: string | null = null;
  private prewarmedDirectYtId: string | null = null;
  private suppressEndEventsUntil = 0;
  private playRetries: number[] = [];
  private loadStartedAt = 0;
  private expectedStartSec = 0;
  private lastSentYtVol = -1;
  private lastYtVolAt = 0;
  private onPlaybackError: (msg: string) => void;
  private onNaturalEnd: (deckId: "A" | "B") => void;
  private onDeckProgress?: (deckId: "A" | "B") => void;

  track: Track | null = null;
  isPlaying = false;
  logicalGain = 1;
  duckMultiplier = 1;
  masterVolume = 0.85;

  constructor(
    id: "A" | "B",
    ctx: AudioContext,
    destination: AudioNode,
    onPlaybackError: (msg: string) => void,
    onNaturalEnd: (deckId: "A" | "B") => void,
    onDeckProgress?: (deckId: "A" | "B") => void
  ) {
    this.id = id;
    this.ctx = ctx;
    this.destination = destination;
    this.onPlaybackError = onPlaybackError;
    this.onNaturalEnd = onNaturalEnd;
    this.onDeckProgress = onDeckProgress;

    this.audioEl = new Audio();
    this.audioEl.preload = "auto";
    this.audioEl.crossOrigin = "anonymous";
    this.audioEl.setAttribute("playsinline", "true");
    this.audioEl.setAttribute("webkit-playsinline", "true");

    this.bgAudioEl = new Audio();
    this.bgAudioEl.preload = "auto";
    this.bgAudioEl.crossOrigin = "anonymous";
    this.bgAudioEl.setAttribute("playsinline", "true");
    this.bgAudioEl.setAttribute("webkit-playsinline", "true");

    this.bindHtmlEvents(this.audioEl, false);
    this.bindHtmlEvents(this.bgAudioEl, true);

    this.mediaSource = ctx.createMediaElementSource(this.audioEl);

    // Pro 3-Band DJ Mixer EQ
    this.eqLow = ctx.createBiquadFilter();
    this.eqLow.type = "lowshelf";
    this.eqLow.frequency.value = 180;
    this.eqLow.gain.value = 0;

    this.eqMid = ctx.createBiquadFilter();
    this.eqMid.type = "peaking";
    this.eqMid.frequency.value = 1000;
    this.eqMid.Q.value = 0.8;
    this.eqMid.gain.value = 0;

    this.eqHigh = ctx.createBiquadFilter();
    this.eqHigh.type = "highshelf";
    this.eqHigh.frequency.value = 4600;
    this.eqHigh.gain.value = 0;

    this.filterNode = ctx.createBiquadFilter();
    this.filterNode.type = "lowpass";
    this.filterNode.frequency.value = 22000;
    this.filterNode.Q.value = 0.7;

    this.delayNode = ctx.createDelay(2.0);
    this.delayNode.delayTime.value = 0.32;
    this.feedbackGain = ctx.createGain();
    this.feedbackGain.gain.value = 0.42;

    this.dryGain = ctx.createGain();
    this.dryGain.gain.value = 1;
    this.wetGain = ctx.createGain();
    this.wetGain.gain.value = 0;

    this.deckGain = ctx.createGain();
    this.deckGain.gain.value = 1;

    this.mediaSource.connect(this.eqLow);
    this.eqLow.connect(this.eqMid);
    this.eqMid.connect(this.eqHigh);
    this.eqHigh.connect(this.filterNode);

    this.filterNode.connect(this.dryGain);
    this.dryGain.connect(this.deckGain);

    this.filterNode.connect(this.delayNode);
    this.delayNode.connect(this.feedbackGain);
    this.feedbackGain.connect(this.delayNode);
    this.delayNode.connect(this.wetGain);
    this.wetGain.connect(this.deckGain);

    this.deckGain.connect(this.destination);
  }

  private get htmlEl(): HTMLAudioElement {
    return this.usingBgEl ? this.bgAudioEl : this.audioEl;
  }

  private computeNativeVolume(): number {
    return Math.max(0, Math.min(1, this.logicalGain * this.duckMultiplier * this.masterVolume));
  }

  private bindHtmlEvents(el: HTMLAudioElement, isBg: boolean): void {
    el.addEventListener("ended", () => {
      if (isBg !== this.usingBgEl) return;
      if (performance.now() < this.suppressEndEventsUntil) return;
      if (!this.usesWebAudio()) return;
      this.isPlaying = false;
      this.onNaturalEnd(this.id);
    });

    el.addEventListener("timeupdate", () => {
      if (isBg !== this.usingBgEl) return;
      if (!this.usesWebAudio() || !this.isPlaying) return;
      this.onDeckProgress?.(this.id);
    });

    el.addEventListener("error", () => {
      if (isBg !== this.usingBgEl) return;
      // Seamless automatic fallback to YouTube IFrame if direct proxy audio fails
      const failedYt = this.directStreamYtId;
      if (!failedYt || !this.track || this.track.youtubeId !== failedYt) return;
      const resumeAt = Math.max(this.expectedStartSec, el.currentTime || 0);
      const shouldAutoplay = this.isPlaying;
      streamProbeCache.set(failedYt, { ok: false, expiresAt: Date.now() + 45000 });
      this.directStreamYtId = null;
      this.prewarmedDirectYtId = null;
      try {
        el.removeAttribute("src");
        el.load();
      } catch {
        // ignore
      }
      void this.startYouTubeIframePlayback(failedYt, resumeAt, shouldAutoplay);
    });
  }

  enterBackgroundMode(): void {
    if (!this.usesWebAudio() || this.usingBgEl || !this.track) return;
    const curSrc = this.audioEl.currentSrc || this.audioEl.src;
    if (!curSrc) {
      this.usingBgEl = true;
      return;
    }
    const pos = this.audioEl.currentTime || 0;
    const wasPlaying = this.isPlaying && !this.audioEl.paused;
    this.usingBgEl = true;

    try {
      if (this.bgAudioEl.src !== curSrc) {
        this.bgAudioEl.src = curSrc;
      }
      if (Number.isFinite(pos) && pos > 0) {
        this.bgAudioEl.currentTime = pos;
      }
      this.bgAudioEl.playbackRate = 1;
      this.bgAudioEl.volume = this.computeNativeVolume();
    } catch {
      // ignore seek/src errors before ready
    }

    if (wasPlaying) {
      void this.bgAudioEl
        .play()
        .then(() => {
          if (this.usingBgEl) {
            try {
              this.audioEl.pause();
            } catch {
              // ignore
            }
          }
        })
        .catch(() => {
          // If locked OS refused secondary start, keep audioEl running as fallback
          this.usingBgEl = false;
        });
    } else {
      try {
        this.audioEl.pause();
      } catch {
        // ignore
      }
    }
  }

  exitBackgroundMode(): void {
    if (!this.usesWebAudio() || !this.usingBgEl || !this.track) return;
    if (this.ctx.state !== "running") return;
    const curSrc = this.bgAudioEl.currentSrc || this.bgAudioEl.src;
    if (!curSrc) {
      this.usingBgEl = false;
      return;
    }
    const pos = this.bgAudioEl.currentTime || 0;
    const wasPlaying = this.isPlaying && !this.bgAudioEl.paused;
    this.usingBgEl = false;

    try {
      if (this.audioEl.src !== curSrc) {
        this.audioEl.src = curSrc;
      }
      if (Number.isFinite(pos) && pos > 0) {
        this.audioEl.currentTime = pos;
      }
      this.applyVolume(true);
    } catch {
      // ignore
    }

    if (wasPlaying) {
      void this.audioEl
        .play()
        .then(() => {
          if (!this.usingBgEl) {
            try {
              this.bgAudioEl.pause();
            } catch {
              // ignore
            }
          }
        })
        .catch(() => {
          this.usingBgEl = true;
        });
    }
  }

  private clearPlayRetries(): void {
    for (const id of this.playRetries) {
      window.clearTimeout(id);
    }
    this.playRetries = [];
  }

  initYouTubeContainer(): Promise<void> {
    if (this.ytReady && this.ytPlayer) return Promise.resolve();
    if (this.ytInitPromise) return this.ytInitPromise;

    this.ytInitPromise = ensureYouTubeApiLoaded().then(
      () =>
        new Promise<void>((resolve) => {
          const containerId = this.id === "A" ? "yt-deck-a" : "yt-deck-b";
          const el = document.getElementById(containerId);
          if (!el) {
            resolve();
            return;
          }

          this.ytPlayer = new window.YT.Player(containerId, {
            width: "100%",
            height: "100%",
            playerVars: {
              autoplay: 1,
              controls: 0,
              disablekb: 1,
              fs: 0,
              modestbranding: 1,
              playsinline: 1,
              rel: 0,
              start: 0,
            },
            events: {
              onReady: () => {
                this.ytReady = true;
                this.applyVolume();
                resolve();
              },
              onStateChange: (ev: any) => {
                if (!this.track?.youtubeId || this.directStreamYtId === this.track.youtubeId) {
                  return;
                }
                if (ev.data === 0) {
                  // Ignore delayed ENDED events from a previous video we just stopped/replaced
                  if (performance.now() < this.suppressEndEventsUntil) return;
                  if (this.loadedYtId !== this.track.youtubeId) return;
                  const cur = Number(this.ytPlayer?.getCurrentTime?.() || 0);
                  const dur = Number(this.ytPlayer?.getDuration?.() || this.track.durationSec || 0);
                  if (dur > 10 && cur < 2) return;
                  this.isPlaying = false;
                  this.onNaturalEnd(this.id);
                } else if (ev.data === 1 || ev.data === 3) {
                  if (this.loadedYtId !== this.track.youtubeId) return;
                  this.isPlaying = true;
                  // Guard against YouTube resuming from a stale middle timestamp when expectedStartSec === 0
                  if (
                    ev.data === 1 &&
                    this.expectedStartSec < 1 &&
                    performance.now() - this.loadStartedAt < 2500
                  ) {
                    const pos = Number(this.ytPlayer?.getCurrentTime?.() || 0);
                    if (pos > 2.8) {
                      this.ytPlayer?.seekTo?.(0, true);
                    }
                  }
                } else if (ev.data === 2) {
                  if (performance.now() < this.suppressEndEventsUntil) return;
                  this.isPlaying = false;
                } else if (ev.data === 5 && this.isPlaying) {
                  // Cued while intending to play: start at expectedStartSec
                  this.ytPlayer?.seekTo?.(this.expectedStartSec, true);
                  this.ytPlayer?.playVideo?.();
                }
              },
              onError: (ev: any) => {
                if (this.directStreamYtId) return;
                this.isPlaying = false;
                if (ev.data === 101 || ev.data === 150) {
                  this.onPlaybackError(
                    "Este video de YouTube restringe reproducción externa. Prueba otro resultado."
                  );
                } else if (ev.data === 100 || ev.data === 2) {
                  this.onPlaybackError("No se encontró el video en YouTube.");
                } else {
                  this.onPlaybackError("Error al reproducir la pista de YouTube.");
                }
              },
            },
          });
        })
    );

    return this.ytInitPromise;
  }

  usesWebAudio(): boolean {
    if (!this.track) return false;
    if (!this.track.youtubeId) return true;
    return this.directStreamYtId === this.track.youtubeId;
  }

  hasNaturalEndState(): boolean {
    if (!this.track) return false;
    if (this.usesWebAudio()) {
      return this.htmlEl.ended;
    }
    return this.getYouTubePlayerState() === 0;
  }

  private async startYouTubeIframePlayback(
    youtubeId: string,
    startAtSeconds: number,
    autoplay: boolean
  ): Promise<void> {
    await this.initYouTubeContainer();
    if (!this.ytPlayer || !this.track || this.track.youtubeId !== youtubeId) {
      if (!this.ytPlayer) {
        this.onPlaybackError("No se pudo inicializar el reproductor de YouTube.");
      }
      return;
    }

    const wasPrewarmed = this.prewarmedYtId === youtubeId;
    this.prewarmedYtId = null;
    this.loadedYtId = youtubeId;
    this.loadStartedAt = performance.now();
    this.expectedStartSec = Math.max(0, startAtSeconds);
    this.suppressEndEventsUntil = performance.now() + 1400;
    this.isPlaying = autoplay;
    this.ytPlayer.unMute?.();
    this.applyVolume(true);

    const stBefore = Number(this.ytPlayer.getPlayerState?.() ?? -1);
    if (wasPrewarmed && (stBefore === 5 || stBefore === 2)) {
      this.ytPlayer.seekTo?.(this.expectedStartSec, true);
      if (autoplay) {
        this.ytPlayer.playVideo?.();
      }
    } else if (autoplay) {
      this.ytPlayer.loadVideoById?.({
        videoId: youtubeId,
        startSeconds: this.expectedStartSec,
      });
    } else {
      this.ytPlayer.cueVideoById?.({
        videoId: youtubeId,
        startSeconds: this.expectedStartSec,
      });
    }

    if (!autoplay) return;

    // Resilient multi-stage autoplay & start-position guard
    for (const delayMs of [320, 850, 1600, 2600]) {
      const tid = window.setTimeout(() => {
        if (!this.isPlaying || this.loadedYtId !== youtubeId || this.directStreamYtId === youtubeId) return;
        const st = Number(this.ytPlayer?.getPlayerState?.() ?? -1);
        if (st === -1 || st === 5 || st === 2) {
          this.ytPlayer?.unMute?.();
          this.applyVolume(true);
          if (st === 5) this.ytPlayer?.seekTo?.(this.expectedStartSec, true);
          this.ytPlayer?.playVideo?.();
        } else if (st === 1 && this.expectedStartSec < 1) {
          const cur = Number(this.ytPlayer?.getCurrentTime?.() || 0);
          if (delayMs <= 1600 && cur > 3.2) {
            this.ytPlayer?.seekTo?.(0, true);
          }
        }
      }, delayMs);
      this.playRetries.push(tid);
    }
  }

  /**
   * Pre-load incoming track silently on this deck BEFORE the active track finishes,
   * so playback starts instantly at 0:00 when the transition triggers.
   */
  async prewarm(track: Track): Promise<void> {
    if (this.isPlaying) return;
    const useBg = (typeof document !== "undefined" && document.hidden) || this.ctx.state !== "running";
    const targetEl = useBg ? this.bgAudioEl : this.audioEl;
    if (track.youtubeId) {
      this.suppressEndEventsUntil = performance.now() + 1200;
      const streamable = await probeDirectYoutubeStream(track.youtubeId);
      if (this.isPlaying) return;
      if (streamable) {
        if (this.prewarmedDirectYtId === track.youtubeId) return;
        try {
          this.prewarmedDirectYtId = track.youtubeId;
          this.prewarmedYtId = null;
          this.setGain(0);
          targetEl.src = `/api/audio/stream?youtubeId=${encodeURIComponent(track.youtubeId)}`;
          targetEl.currentTime = 0;
          targetEl.load();
        } catch {
          // ignore prewarm errors
        }
        return;
      }

      if (this.prewarmedYtId === track.youtubeId) return;
      await this.initYouTubeContainer();
      if (!this.ytPlayer || this.isPlaying) return;
      try {
        this.prewarmedYtId = track.youtubeId;
        this.loadedYtId = track.youtubeId;
        this.setGain(0);
        this.ytPlayer.setVolume?.(0);
        this.ytPlayer.cueVideoById?.({
          videoId: track.youtubeId,
          startSeconds: 0,
        });
      } catch {
        // ignore prewarm errors
      }
    } else if (track.url) {
      if (targetEl.src === track.url) return;
      try {
        this.setGain(0);
        targetEl.src = track.url;
        targetEl.currentTime = 0;
        targetEl.load();
      } catch {
        // ignore
      }
    }
  }

  async waitUntilPlaying(timeoutMs = 1750): Promise<void> {
    if (!this.track) return;
    const deadline = performance.now() + timeoutMs;

    if (this.usesWebAudio()) {
      const el = this.htmlEl;
      while (performance.now() < deadline) {
        if (el.readyState >= 2 && !el.paused) {
          return;
        }
        await new Promise((r) => setTimeout(r, 35));
      }
      return;
    }

    if (this.track.youtubeId) {
      while (performance.now() < deadline) {
        const st = Number(this.ytPlayer?.getPlayerState?.() ?? -1);
        const cur = Number(this.ytPlayer?.getCurrentTime?.() || 0);
        if (st === 1 && cur >= 0.01) {
          return;
        }
        await new Promise((r) => setTimeout(r, 45));
      }
    }
  }

  async loadAndPlay(
    track: Track,
    startAtSeconds = 0,
    autoplay = true
  ): Promise<void> {
    this.clearPlayRetries();
    this.stop();
    this.suppressEndEventsUntil = performance.now() + 1400;
    this.track = track;
    this.loadedYtId = null;
    this.directStreamYtId = null;
    this.loadStartedAt = performance.now();
    this.expectedStartSec = Math.max(0, startAtSeconds);
    this.resetEffects();

    if (this.ctx.state === "suspended" && (!document.hidden)) {
      await Promise.race([
        this.ctx.resume().catch(() => {}),
        new Promise((r) => setTimeout(r, 80)),
      ]);
    }

    // Use native uncaptured bgAudioEl whenever page is hidden OR AudioContext stays suspended!
    this.usingBgEl =
      (typeof document !== "undefined" && document.hidden) ||
      this.ctx.state !== "running";
    const el = this.htmlEl;

    if (track.youtubeId) {
      const streamable =
        this.prewarmedDirectYtId === track.youtubeId ||
        (await probeDirectYoutubeStream(track.youtubeId));

      if (!this.track || this.track.id !== track.id) return;

      if (streamable) {
        const streamUrl = `/api/audio/stream?youtubeId=${encodeURIComponent(track.youtubeId)}`;
        const wasPrewarmed = this.prewarmedDirectYtId === track.youtubeId && el.src.endsWith(streamUrl);
        this.prewarmedDirectYtId = null;
        this.directStreamYtId = track.youtubeId;

        if (!wasPrewarmed && !el.src.endsWith(streamUrl)) {
          el.src = streamUrl;
          el.load();
        }
        try {
          el.currentTime = this.expectedStartSec;
        } catch {
          // ignore
        }
        this.applyVolume(true);
        if (autoplay) {
          try {
            await el.play();
            this.isPlaying = true;
            return;
          } catch {
            // Fall back to YouTube IFrame seamlessly if proxy stream play rejects
            streamProbeCache.set(track.youtubeId, { ok: false, expiresAt: Date.now() + 45000 });
            this.directStreamYtId = null;
          }
        } else {
          this.isPlaying = false;
          return;
        }
      }

      await this.startYouTubeIframePlayback(track.youtubeId, startAtSeconds, autoplay);
    } else if (track.url) {
      if (el.src !== track.url) {
        el.src = track.url;
        el.load();
      }
      try {
        el.currentTime = this.expectedStartSec;
      } catch {
        // ignore
      }
      this.applyVolume(true);
      if (autoplay) {
        await el.play().catch(() => {
          this.onPlaybackError("El navegador bloqueó el audio automático. Pulsa Play.");
        });
        this.isPlaying = true;
      } else {
        this.isPlaying = false;
      }
    }
  }

  async resumePlay(): Promise<void> {
    if (!this.track) return;
    if (this.ctx.state === "suspended" && !document.hidden) {
      await Promise.race([
        this.ctx.resume().catch(() => {}),
        new Promise((r) => setTimeout(r, 80)),
      ]);
    }
    if (this.usesWebAudio()) {
      if ((typeof document !== "undefined" && document.hidden) || this.ctx.state !== "running") {
        this.enterBackgroundMode();
      }
      const el = this.htmlEl;
      this.applyVolume(true);
      if (
        el.ended ||
        (Number.isFinite(el.duration) &&
          el.duration > 5 &&
          el.currentTime >= el.duration - 0.4)
      ) {
        try {
          el.currentTime = 0;
        } catch {
          // ignore
        }
      }
      await el.play().catch(() => {});
      this.isPlaying = true;
    } else if (this.track.youtubeId) {
      await this.initYouTubeContainer();
      this.ytPlayer?.unMute?.();
      this.applyVolume();
      if (this.loadedYtId !== this.track.youtubeId) {
        this.loadedYtId = this.track.youtubeId;
        this.loadStartedAt = performance.now();
        this.suppressEndEventsUntil = performance.now() + 1200;
        this.ytPlayer?.loadVideoById?.({
          videoId: this.track.youtubeId,
          startSeconds: 0,
        });
      } else {
        if (this.getYouTubePlayerState() === 0) {
          this.ytPlayer?.seekTo?.(0, true);
        }
        this.ytPlayer?.playVideo?.();
      }
      this.isPlaying = true;
    }
  }

  pause(): void {
    if (!this.track) return;
    this.clearPlayRetries();
    if (this.usesWebAudio()) {
      this.audioEl.pause();
      this.bgAudioEl.pause();
    } else if (this.track.youtubeId) {
      this.ytPlayer?.pauseVideo?.();
    } else {
      this.audioEl.pause();
      this.bgAudioEl.pause();
    }
    this.isPlaying = false;
  }

  stop(): void {
    this.clearPlayRetries();
    this.suppressEndEventsUntil = performance.now() + 1200;
    this.directStreamYtId = null;
    for (const el of [this.audioEl, this.bgAudioEl]) {
      try {
        el.pause();
        el.currentTime = 0;
      } catch {
        // ignore
      }
    }
    try {
      if (this.ytPlayer?.stopVideo) {
        this.ytPlayer.stopVideo();
      }
    } catch {
      // ignore
    }
    this.isPlaying = false;
  }

  seek(sec: number): void {
    if (!this.track) return;
    const clamped = Math.max(0, sec);
    if (this.usesWebAudio()) {
      this.htmlEl.currentTime = clamped;
    } else if (this.track.youtubeId) {
      this.ytPlayer?.seekTo?.(clamped, true);
    } else {
      this.htmlEl.currentTime = clamped;
    }
  }

  getCurrentTime(): number {
    if (!this.track) return 0;
    if (this.usesWebAudio()) {
      return this.htmlEl.currentTime || 0;
    }
    if (this.track.youtubeId) {
      return Number(this.ytPlayer?.getCurrentTime?.() || 0);
    }
    return this.htmlEl.currentTime || 0;
  }

  getDuration(): number {
    if (!this.track) return 0;
    if (this.usesWebAudio()) {
      const dur = this.htmlEl.duration;
      return Number.isFinite(dur) && dur > 0 ? dur : this.track.durationSec;
    }
    if (this.track.youtubeId) {
      const ytDur = Number(this.ytPlayer?.getDuration?.() || 0);
      return ytDur > 0 ? ytDur : this.track.durationSec;
    }
    const dur = this.htmlEl.duration;
    return Number.isFinite(dur) && dur > 0 ? dur : this.track.durationSec;
  }

  getYouTubePlayerState(): number {
    if (!this.track?.youtubeId || this.directStreamYtId === this.track.youtubeId || !this.ytPlayer?.getPlayerState) {
      return -99;
    }
    return Number(this.ytPlayer.getPlayerState());
  }

  setGain(logicalGain: number, force = false): void {
    this.logicalGain = Math.max(0, Math.min(1, logicalGain));
    this.applyVolume(force);
  }

  setDuck(duckMultiplier: number): void {
    this.duckMultiplier = Math.max(0, Math.min(1, duckMultiplier));
    this.applyVolume(true);
  }

  setMasterVolume(vol: number): void {
    this.masterVolume = Math.max(0, Math.min(1, vol));
    this.applyVolume(true);
  }

  applyVolume(force = false): void {
    const now = this.ctx.currentTime;
    const effective = Math.max(0, Math.min(1, this.logicalGain * this.duckMultiplier));
    this.deckGain.gain.setTargetAtTime(effective, now, 0.025);

    try {
      this.bgAudioEl.volume = this.computeNativeVolume();
    } catch {
      // ignore
    }

    if (this.ytPlayer?.setVolume) {
      const ytVol = Math.round(effective * this.masterVolume * 100);
      const tNow = performance.now();
      const shouldSend =
        force ||
        (ytVol !== this.lastSentYtVol &&
          (ytVol === 0 ||
            ytVol === 100 ||
            (Math.abs(ytVol - this.lastSentYtVol) >= 2 && tNow - this.lastYtVolAt >= 55)));
      if (shouldSend) {
        this.lastSentYtVol = ytVol;
        this.lastYtVolAt = tNow;
        this.ytPlayer.setVolume(ytVol);
      }
    }
  }

  resetEffects(): void {
    const now = this.ctx.currentTime;
    this.eqLow.gain.setTargetAtTime(0, now, 0.03);
    this.eqMid.gain.setTargetAtTime(0, now, 0.03);
    this.eqHigh.gain.setTargetAtTime(0, now, 0.03);
    this.filterNode.type = "lowpass";
    this.filterNode.frequency.setTargetAtTime(22000, now, 0.04);
    this.filterNode.Q.setTargetAtTime(0.7, now, 0.04);
    this.wetGain.gain.setTargetAtTime(0, now, 0.04);
    this.dryGain.gain.setTargetAtTime(1, now, 0.04);
    try {
      this.audioEl.playbackRate = 1.0;
      this.bgAudioEl.playbackRate = 1.0;
    } catch {
      // ignore
    }
  }

  snapshot(): DeckSnapshot {
    return {
      deckId: this.id,
      track: this.track,
      currentTime: this.getCurrentTime(),
      duration: this.getDuration(),
      isPlaying: this.isPlaying,
      gain: this.logicalGain,
    };
  }
}

export class DualDeckEngine {
  readonly ctx: AudioContext;
  readonly masterGain: GainNode;
  readonly analyser: AnalyserNode;
  readonly deckA: SingleDeck;
  readonly deckB: SingleDeck;

  private activeDeckId: "A" | "B" = "A";
  private crossfader = 0;
  private masterVolume = 0.85;
  private userPaused = false;
  private isTransitioning = false;
  private transitionBarsProgress = 0;
  private transitionRafId: number | null = null;
  private transitionTimer: number | null = null;
  private autoTriggeredTrackId: string | null = null;
  private preparedForTrackId: string | null = null;
  private stalledEndTicks = 0;
  private playbackError: string | null = null;

  private djSource: AudioBufferSourceNode | null = null;
  private djAudioEl: HTMLAudioElement;
  private keepaliveEl: HTMLAudioElement;
  private keepaliveUrl: string;
  private lastTransitionConfig: TransitionConfig | null = null;
  private lastProgressTickAt = 0;
  private bgTransitionStepFn: (() => void) | null = null;
  private sfxSource: AudioBufferSourceNode | null = null;
  private djStatus: "idle" | "generating" | "speaking" = "idle";
  private djTranscript = "";
  private djStationLabel = "";
  private djError: string | null = null;
  private djSpeechSeq = 0;
  private djAnnounceAbort: AbortController | null = null;
  private prewarmedDjCache: PrewarmedDjClip | null = null;
  private prewarmDjInFlightKey: string | null = null;
  private prewarmDjInFlightPromise: Promise<void> | null = null;

  private djGainNode: GainNode;
  private djStudioHighpass: BiquadFilterNode;
  private djStudioWarmth: BiquadFilterNode;
  private djStudioPresence: BiquadFilterNode;
  private djCompressor: DynamicsCompressorNode;

  private onAutoTransitionNeeded: (() => void) | null = null;
  private onPrepareNextNeeded: (() => void) | null = null;
  private onStateChange: (() => void) | null = null;
  private onDjClipGenerated:
    | ((ev: {
        transcript: string;
        stationLabel: string;
        audioBase64?: string;
        audioSegments?: DjAudioSegment[];
        trackTitle: string;
      }) => void)
    | null = null;
  private onMixTransition:
    | ((ev: {
        fromTrack: Track;
        toTrack: Track;
        mode: string;
        bars: number;
      }) => void)
    | null = null;
  private freqBins: Uint8Array<ArrayBuffer>;

  constructor() {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    this.ctx = new AudioCtx();

    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.masterVolume;

    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 128;
    this.analyser.smoothingTimeConstant = 0.82;
    this.freqBins = new Uint8Array(new ArrayBuffer(this.analyser.frequencyBinCount));

    this.masterGain.connect(this.analyser);
    this.analyser.connect(this.ctx.destination);

    this.djAudioEl = new Audio();
    this.djAudioEl.preload = "auto";
    this.djAudioEl.setAttribute("playsinline", "true");

    this.keepaliveUrl = createSilentWavUrl();
    this.keepaliveEl = new Audio(this.keepaliveUrl);
    this.keepaliveEl.loop = true;
    this.keepaliveEl.volume = 0.01;
    this.keepaliveEl.setAttribute("playsinline", "true");

    this.ctx.onstatechange = () => {
      if (this.ctx.state === "suspended" && !this.userPaused && this.getActiveDeck().isPlaying) {
        if (typeof document !== "undefined" && document.hidden) {
          this.deckA.enterBackgroundMode();
          this.deckB.enterBackgroundMode();
        } else {
          void this.ctx.resume().catch(() => {});
        }
      }
    };

    const handleDeckError = (msg: string) => {
      this.playbackError = msg;
      this.emit();
    };

    const handleNaturalEnd = (deckId: "A" | "B") => {
      if (deckId !== this.activeDeckId) return;
      if (this.isTransitioning || this.userPaused) return;
      const track = this.getActiveDeck().track;
      if (!track) return;
      if (this.autoTriggeredTrackId !== track.id) {
        this.autoTriggeredTrackId = track.id;
        this.onAutoTransitionNeeded?.();
      }
    };

    const handleDeckProgress = (deckId: "A" | "B") => {
      if (this.isTransitioning && this.bgTransitionStepFn) {
        this.bgTransitionStepFn();
      }
      if (deckId !== this.activeDeckId) return;
      const now = performance.now();
      if (now - this.lastProgressTickAt < 200) return;
      this.lastProgressTickAt = now;
      if (this.lastTransitionConfig) {
        this.tickMonitor(this.lastTransitionConfig);
      }
    };

    this.deckA = new SingleDeck(
      "A",
      this.ctx,
      this.masterGain,
      handleDeckError,
      handleNaturalEnd,
      handleDeckProgress
    );
    this.deckB = new SingleDeck(
      "B",
      this.ctx,
      this.masterGain,
      handleDeckError,
      handleNaturalEnd,
      handleDeckProgress
    );
    this.deckA.setGain(1);
    this.deckB.setGain(0);

    this.djGainNode = this.ctx.createGain();
    this.djGainNode.gain.value = 1.0;

    this.djStudioHighpass = this.ctx.createBiquadFilter();
    this.djStudioHighpass.type = "highpass";
    this.djStudioHighpass.frequency.value = 82;

    this.djStudioWarmth = this.ctx.createBiquadFilter();
    this.djStudioWarmth.type = "lowshelf";
    this.djStudioWarmth.frequency.value = 165;
    this.djStudioWarmth.gain.value = 2.4;

    this.djStudioPresence = this.ctx.createBiquadFilter();
    this.djStudioPresence.type = "peaking";
    this.djStudioPresence.frequency.value = 5200;
    this.djStudioPresence.Q.value = 0.8;
    this.djStudioPresence.gain.value = -1.6;

    this.djCompressor = this.ctx.createDynamicsCompressor();
    this.djCompressor.threshold.value = -18;
    this.djCompressor.knee.value = 14;
    this.djCompressor.ratio.value = 2.8;
    this.djCompressor.attack.value = 0.01;
    this.djCompressor.release.value = 0.24;

    this.djStudioHighpass.connect(this.djStudioWarmth);
    this.djStudioWarmth.connect(this.djStudioPresence);
    this.djStudioPresence.connect(this.djCompressor);
    this.djCompressor.connect(this.djGainNode);
    this.djGainNode.connect(this.masterGain);

    void ensureYouTubeApiLoaded();
  }

  private startKeepalive(): void {
    try {
      if (this.keepaliveEl.paused) {
        void this.keepaliveEl.play().catch(() => {});
      }
    } catch {
      // ignore
    }
  }

  private stopKeepalive(): void {
    try {
      if (!this.keepaliveEl.paused) {
        this.keepaliveEl.pause();
      }
    } catch {
      // ignore
    }
  }

  mountPlayers(): void {
    void this.deckA.initYouTubeContainer();
    void this.deckB.initYouTubeContainer();
  }

  setCallbacks(
    onStateChange: () => void,
    onAutoTransitionNeeded: () => void,
    onPrepareNextNeeded?: () => void
  ) {
    this.onStateChange = onStateChange;
    this.onAutoTransitionNeeded = onAutoTransitionNeeded;
    this.onPrepareNextNeeded = onPrepareNextNeeded || null;
  }

  setFeedCallbacks(
    onDjClipGenerated: (ev: {
      transcript: string;
      stationLabel: string;
      audioBase64?: string;
      audioSegments?: DjAudioSegment[];
      trackTitle: string;
    }) => void,
    onMixTransition: (ev: {
      fromTrack: Track;
      toTrack: Track;
      mode: string;
      bars: number;
    }) => void
  ) {
    this.onDjClipGenerated = onDjClipGenerated;
    this.onMixTransition = onMixTransition;
  }

  private emit() {
    this.onStateChange?.();
  }

  resumeAudio(): void {
    if (this.ctx.state === "suspended" && (!document.hidden)) {
      void this.ctx.resume().catch(() => {});
    }
  }

  handleVisibilityChange(config: TransitionConfig): void {
    this.lastTransitionConfig = config;
    if (typeof document !== "undefined" && document.hidden) {
      this.deckA.enterBackgroundMode();
      this.deckB.enterBackgroundMode();
      if (!this.userPaused && (this.getActiveDeck().isPlaying || this.isTransitioning)) {
        this.startKeepalive();
      }
      const active = this.getActiveDeck();
      if (!this.userPaused && active.track?.youtubeId && !active.usesWebAudio()) {
        window.setTimeout(() => {
          if (
            document.hidden &&
            !this.userPaused &&
            active.track?.youtubeId &&
            !active.usesWebAudio()
          ) {
            void active.resumePlay();
          }
        }, 320);
      }
    } else {
      if (!this.userPaused && this.getActiveDeck().isPlaying) {
        this.resumeAudio();
      }
      window.setTimeout(() => {
        if (!document.hidden && this.ctx.state === "running") {
          this.deckA.exitBackgroundMode();
          this.deckB.exitBackgroundMode();
        }
      }, 180);
    }
    this.tickMonitor(config);
  }

  clearPlaybackError(): void {
    this.playbackError = null;
    this.emit();
  }

  getActiveDeck(): SingleDeck {
    return this.activeDeckId === "A" ? this.deckA : this.deckB;
  }

  getInactiveDeck(): SingleDeck {
    return this.activeDeckId === "A" ? this.deckB : this.deckA;
  }

  setMasterVolume(vol: number) {
    this.masterVolume = Math.max(0, Math.min(1, vol));
    this.masterGain.gain.setTargetAtTime(this.masterVolume, this.ctx.currentTime, 0.04);
    this.deckA.setMasterVolume(this.masterVolume);
    this.deckB.setMasterVolume(this.masterVolume);
    this.emit();
  }

  setCrossfader(val: number) {
    this.crossfader = Math.max(0, Math.min(1, val));
    const gainA = Math.cos(this.crossfader * Math.PI * 0.5);
    const gainB = Math.sin(this.crossfader * Math.PI * 0.5);
    this.deckA.setGain(gainA);
    this.deckB.setGain(gainB);
    this.emit();
  }

  private clearTransitionLoops(): void {
    this.bgTransitionStepFn = null;
    if (this.transitionRafId !== null) {
      window.cancelAnimationFrame(this.transitionRafId);
      this.transitionRafId = null;
    }
    if (this.transitionTimer !== null) {
      window.clearInterval(this.transitionTimer);
      this.transitionTimer = null;
    }
  }

  async prewarmIncomingTrack(track: Track): Promise<void> {
    const inactive = this.getInactiveDeck();
    await inactive.prewarm(track);
  }

  /**
   * Direct immediate play (manual Next/Prev/Queue click — NO overlap transition).
   */
  async playImmediate(track: Track): Promise<void> {
    this.resumeAudio();
    this.playbackError = null;
    this.userPaused = false;
    this.clearTransitionLoops();
    this.isTransitioning = false;
    this.transitionBarsProgress = 0;
    this.autoTriggeredTrackId = null;
    this.preparedForTrackId = null;
    this.stalledEndTicks = 0;
    this.startKeepalive();

    // Immediately stop any stale DJ speech/generation from the previous track
    this.stopDjSpeech();
    if (this.prewarmedDjCache && !this.prewarmedDjCache.key.endsWith(`::${track.id}`)) {
      this.prewarmedDjCache = null;
    }

    this.deckA.stop();
    this.deckB.stop();
    this.activeDeckId = "A";
    this.crossfader = 0;
    this.deckA.setGain(1);
    this.deckB.setGain(0);

    await this.deckA.loadAndPlay(track);
    this.emit();
  }

  togglePlayPause(): void {
    this.resumeAudio();
    const active = this.getActiveDeck();
    if (!active.track) return;
    if (active.isPlaying) {
      this.userPaused = true;
      this.stopKeepalive();
      this.stopDjSpeech();
      this.deckA.pause();
      this.deckB.pause();
    } else {
      this.userPaused = false;
      this.startKeepalive();
      void active.resumePlay();
    }
    this.emit();
  }

  seekActive(sec: number): void {
    this.getActiveDeck().seek(sec);
    this.emit();
  }

  // ==================== PRO CLUB & STUDIO FX GENERATORS ====================

  playStaticBurst(durationSec: number, intensity: number): void {
    if (intensity <= 0.02) return;
    const sampleRate = this.ctx.sampleRate;
    const frames = Math.floor(sampleRate * durationSec);
    const buffer = this.ctx.createBuffer(1, frames, sampleRate);
    const data = buffer.getChannelData(0);
    let lastOut = 0;
    for (let i = 0; i < frames; i++) {
      const env = Math.sin((i / frames) * Math.PI);
      const white = Math.random() * 2 - 1;
      lastOut = (lastOut + 0.04 * white) / 1.04;
      data[i] = lastOut * env * 0.25 * intensity;
    }
    const noise = this.ctx.createBufferSource();
    noise.buffer = buffer;

    const lp = this.ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 780;

    const gain = this.ctx.createGain();
    gain.gain.value = 0.42;

    noise.connect(lp);
    lp.connect(gain);
    gain.connect(this.masterGain);
    noise.start();
  }

  /**
   * Filtered air riser sweeping up into the downbeat drop.
   */
  playClubRiser(durationSec: number, peakLevel = 0.16): void {
    const dur = Math.max(0.8, Math.min(6, durationSec));
    const sampleRate = this.ctx.sampleRate;
    const frames = Math.floor(sampleRate * dur);
    const buffer = this.ctx.createBuffer(1, frames, sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < frames; i++) {
      const progress = i / frames;
      data[i] = (Math.random() * 2 - 1) * Math.pow(progress, 1.8);
    }

    const src = this.ctx.createBufferSource();
    src.buffer = buffer;

    const now = this.ctx.currentTime;
    const bp = this.ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.Q.setValueAtTime(2.6, now);
    bp.frequency.setValueAtTime(280, now);
    bp.frequency.exponentialRampToValueAtTime(5800, now + dur);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.005, now);
    gain.gain.linearRampToValueAtTime(peakLevel, now + dur * 0.92);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    src.connect(bp);
    bp.connect(gain);
    gain.connect(this.masterGain);
    src.start(now);
  }

  /**
   * Tight 808 Sub-Drop Impact + Stereo Air Release right at the transition drop beat.
   */
  playDropImpact(punch = 0.34): void {
    const now = this.ctx.currentTime;

    // 1. Tight Sub-Bass Boom
    const osc = this.ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(92, now);
    osc.frequency.exponentialRampToValueAtTime(34, now + 0.42);

    const subGain = this.ctx.createGain();
    subGain.gain.setValueAtTime(punch, now);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.48);

    osc.connect(subGain);
    subGain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.5);

    // 2. Crisp Crash / Air Sweep Release
    const frames = Math.floor(this.ctx.sampleRate * 0.9);
    const buf = this.ctx.createBuffer(1, frames, this.ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < frames; i++) {
      ch[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / frames, 2.2);
    }
    const airSrc = this.ctx.createBufferSource();
    airSrc.buffer = buf;

    const hp = this.ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.setValueAtTime(2200, now);
    hp.frequency.exponentialRampToValueAtTime(750, now + 0.85);

    const airGain = this.ctx.createGain();
    airGain.gain.setValueAtTime(0.11, now);
    airGain.gain.exponentialRampToValueAtTime(0.001, now + 0.88);

    airSrc.connect(hp);
    hp.connect(airGain);
    airGain.connect(this.masterGain);
    airSrc.start(now);
  }

  /**
   * Realistic turntable vinyl-stop pitch drop FX.
   */
  playVinylBrakeFx(durationSec = 1.15): void {
    const now = this.ctx.currentTime;
    const dur = Math.max(0.5, Math.min(2.2, durationSec));

    const osc = this.ctx.createOscillator();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(220, now);
    osc.frequency.exponentialRampToValueAtTime(28, now + dur);

    const lp = this.ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(1600, now);
    lp.frequency.exponentialRampToValueAtTime(90, now + dur);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.01, now);
    g.gain.linearRampToValueAtTime(0.18, now + dur * 0.15);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);

    osc.connect(lp);
    lp.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + dur + 0.05);
  }

  playParanormalSweep(durationSec: number, intensity: number): void {
    if (intensity <= 0.01) return;
    const now = this.ctx.currentTime;
    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    osc1.type = "sine";
    osc2.type = "triangle";

    osc1.frequency.setValueAtTime(160, now);
    osc1.frequency.exponentialRampToValueAtTime(56, now + durationSec);

    osc2.frequency.setValueAtTime(322, now);
    osc2.frequency.exponentialRampToValueAtTime(112, now + durationSec);

    const sweepFilter = this.ctx.createBiquadFilter();
    sweepFilter.type = "lowpass";
    sweepFilter.frequency.setValueAtTime(900, now);
    sweepFilter.frequency.exponentialRampToValueAtTime(180, now + durationSec);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.14 * intensity, now + durationSec * 0.35);
    gain.gain.exponentialRampToValueAtTime(0.001, now + durationSec);

    osc1.connect(sweepFilter);
    osc2.connect(sweepFilter);
    sweepFilter.connect(gain);
    gain.connect(this.masterGain);

    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + durationSec + 0.05);
    osc2.stop(now + durationSec + 0.05);
  }

  /**
   * Short interactive FX demo so users can audition a transition curve anytime in Settings.
   */
  previewTransitionFx(config: TransitionConfig, referenceBpm = 104): void {
    this.resumeAudio();
    if (config.mode === "vinyl_brake") {
      this.playVinylBrakeFx(1.1);
      window.setTimeout(() => this.playDropImpact(0.32), 1050);
    } else if (config.mode === "paranormal") {
      this.playParanormalSweep(2.6, Math.max(0.5, config.spectralEcho));
      this.playStaticBurst(1.6, 0.35);
    } else if (config.mode === "radio_fm") {
      this.playStaticBurst(1.5, Math.max(0.45, config.staticIntensity || 0.6));
    } else {
      const riserDur = Math.max(1.5, Math.min(3.2, (60 / referenceBpm) * 4));
      this.playClubRiser(riserDur, 0.16);
      window.setTimeout(() => this.playDropImpact(0.34), Math.round(riserDur * 960));
    }
  }

  getEffectiveTransitionSeconds(config: TransitionConfig, outgoingTrack?: Track | null): number {
    if (!config.overlapOnEnd) return 0.6;
    if (
      config.mode === "beat_drop" ||
      config.mode === "smart_6bar" ||
      config.mode === "club_bass" ||
      config.mode === "vinyl_brake" ||
      config.smartMix
    ) {
      const bpm = outgoingTrack?.bpm || 112;
      return Math.max(4, Math.min(20, computeBarsDurationSec(bpm, config.bars)));
    }
    return Math.max(2, Math.min(16, config.fallbackSec));
  }

  /**
   * Automatic end-of-track overlap transition (Drop Rítmico EoO / Bass-Swap / Armónica / Frenazo Vinilo / Paranormal / FM).
   */
  async transitionOnTrackEnd(
    nextTrack: Track,
    config: TransitionConfig,
    djConfig: DjConfig,
    shouldRunDj: boolean,
    realContext?: DjRealContextPayload
  ): Promise<void> {
    if (this.isTransitioning) return;

    const outgoing = this.getActiveDeck();
    const incoming = this.getInactiveDeck();

    if (!outgoing.track || (!outgoing.isPlaying && outgoing.getCurrentTime() < 2)) {
      await this.playImmediate(nextTrack);
      if (shouldRunDj && djConfig.enabled) {
        void this.triggerDjAnnouncement(djConfig, nextTrack, undefined, "intro", realContext);
      }
      return;
    }

    // If outgoing just ended right before transition began, still load incoming cleanly from 0:00
    const outgoingEndedAlready = !outgoing.isPlaying && outgoing.hasNaturalEndState();
    if (outgoingEndedAlready) {
      await this.playImmediate(nextTrack);
      if (shouldRunDj && djConfig.enabled) {
        void this.triggerDjAnnouncement(djConfig, nextTrack, outgoing.track, "intro", realContext);
      }
      return;
    }

    this.isTransitioning = true;
    this.userPaused = false;
    this.transitionBarsProgress = 0;
    const prevTrack = outgoing.track;
    // Mark outgoing track as handled — NEVER mark nextTrack as already auto-triggered!
    this.autoTriggeredTrackId = prevTrack.id;
    this.preparedForTrackId = null;
    this.stalledEndTicks = 0;

    const rawDurationSec = this.getEffectiveTransitionSeconds(config, prevTrack);
    const isBgMode =
      (typeof document !== "undefined" && document.hidden) ||
      this.ctx.state !== "running";
    const durationSec = isBgMode ? Math.min(rawDurationSec, 3.2) : rawDurationSec;
    const durationMs = durationSec * 1000;
    const bpm = prevTrack.bpm || 110;
    const beatDurSec = 60 / Math.max(60, bpm);

    this.startKeepalive();
    // Keep incoming completely silent while buffering & wait until real audio playback begins!
    incoming.setGain(0, true);
    await incoming.loadAndPlay(nextTrack, 0, true);
    await incoming.waitUntilPlaying(1750);

    const outUsesWebAudio = outgoing.usesWebAudio();
    const inUsesWebAudio = incoming.usesWebAudio();

    // Beat-matched tempo sync for WebAudio decks
    let initialRatio = 1;
    if (
      (config.mode === "beat_drop" || config.mode === "smart_6bar" || config.mode === "club_bass") &&
      inUsesWebAudio
    ) {
      const ratio = prevTrack.bpm / Math.max(60, nextTrack.bpm);
      initialRatio = Math.max(0.92, Math.min(1.08, ratio));
      try {
        incoming.audioEl.playbackRate = initialRatio;
      } catch {
        // ignore
      }
    }

    // Configure BPM-synced delay & DSP channel strip per transition mode
    const now = this.ctx.currentTime;
    const eighthDelay = Math.max(0.16, Math.min(0.65, beatDurSec * 0.75));
    outgoing.delayNode.delayTime.setValueAtTime(eighthDelay, now);
    outgoing.feedbackGain.gain.setValueAtTime(0.38, now);

    if (config.mode === "beat_drop") {
      if (inUsesWebAudio) {
        incoming.filterNode.type = "highpass";
        incoming.filterNode.Q.setValueAtTime(1.25, now);
        incoming.filterNode.frequency.setValueAtTime(620, now);
        incoming.eqLow.gain.setValueAtTime(-20, now);
        incoming.eqMid.gain.setValueAtTime(1.5, now);
      }
      if (outUsesWebAudio) {
        outgoing.filterNode.type = "highpass";
        outgoing.filterNode.frequency.setValueAtTime(24, now);
      }
    } else if (config.mode === "club_bass") {
      if (inUsesWebAudio) {
        incoming.eqLow.gain.setValueAtTime(-24, now);
        incoming.eqHigh.gain.setValueAtTime(1.5, now);
      }
    } else if (config.mode === "smart_6bar") {
      if (outUsesWebAudio) {
        outgoing.wetGain.gain.linearRampToValueAtTime(0.32, now + durationSec * 0.75);
      }
      if (inUsesWebAudio) {
        incoming.filterNode.type = "lowpass";
        incoming.filterNode.frequency.setValueAtTime(850, now);
        incoming.filterNode.frequency.exponentialRampToValueAtTime(22000, now + durationSec * 0.8);
      }
    } else if (config.mode === "paranormal") {
      this.playParanormalSweep(durationSec, Math.max(0.45, config.spectralEcho));
      if (config.staticIntensity > 0.08) {
        this.playStaticBurst(Math.min(3.2, durationSec * 0.55), config.staticIntensity * 0.55);
      }
      if (outUsesWebAudio) {
        outgoing.filterNode.type = "lowpass";
        outgoing.filterNode.Q.setValueAtTime(4.0, now);
        outgoing.filterNode.frequency.exponentialRampToValueAtTime(260, now + durationSec);
        outgoing.wetGain.gain.linearRampToValueAtTime(
          0.65 * config.spectralEcho,
          now + durationSec * 0.7
        );
      }
      if (inUsesWebAudio) {
        incoming.filterNode.type = "lowpass";
        incoming.filterNode.frequency.setValueAtTime(340, now);
        incoming.filterNode.frequency.exponentialRampToValueAtTime(22000, now + durationSec);
      }
    } else if (config.mode === "radio_fm") {
      this.playStaticBurst(Math.min(2.4, durationSec * 0.6), Math.max(0.45, config.staticIntensity || 0.55));
    }

    this.onMixTransition?.({
      fromTrack: prevTrack,
      toTrack: nextTrack,
      mode: config.mode,
      bars: config.bars,
    });

    // Trigger pre-warmed DJ speech right at the start of the synchronized transition (0ms delay!)
    if (shouldRunDj && djConfig.enabled) {
      void this.triggerDjAnnouncement(djConfig, nextTrack, prevTrack, "intro", realContext);
    }

    const startTime = performance.now();
    const startCross = this.crossfader;
    const targetCross = incoming.id === "B" ? 1 : 0;

    let riserFired = false;
    let dropFired = false;
    let brakeFired = false;
    let bassSwapped = false;

    this.clearTransitionLoops();

    const stepEnvelope = (fromInterval = false) => {
      if (!this.isTransitioning) return;

      const elapsed = performance.now() - startTime;
      const t = Math.min(1, elapsed / durationMs);
      this.transitionBarsProgress = Number((t * config.bars).toFixed(1));
      const ctxNow = this.ctx.currentTime;

      if (config.mode === "beat_drop") {
        // Balanced Beat-Drop: duck outgoing smoothly on pocket hits so two kicks never clash
        const beatPos = ((elapsed / 1000) * (bpm / 60)) % 1;
        const pocketPulse = Math.pow(Math.max(0, Math.sin(beatPos * Math.PI)), 2.2);

        if (t >= 0.40 && !riserFired) {
          riserFired = true;
          this.playClubRiser(Math.max(1.2, durationSec * 0.28), 0.14);
        }

        if (t < 0.68) {
          const p = t / 0.68;
          const outGain = Math.max(0.42, 0.96 - p * 0.36 - pocketPulse * 0.14);
          const inGain = Math.min(0.58, 0.1 + p * 0.28 + pocketPulse * 0.2);
          outgoing.setGain(outGain);
          incoming.setGain(inGain);
          if (outUsesWebAudio && t > 0.30) {
            const prog = (t - 0.30) / 0.38;
            outgoing.eqLow.gain.setTargetAtTime(-14 * prog, ctxNow, 0.03);
            outgoing.filterNode.frequency.setTargetAtTime(24 + prog * 1100, ctxNow, 0.04);
          }
          this.crossfader = startCross + (targetCross - startCross) * (p * 0.5);
        } else {
          if (!dropFired) {
            dropFired = true;
            this.playDropImpact(0.32);
            if (inUsesWebAudio) {
              incoming.eqLow.gain.setTargetAtTime(1.5, ctxNow, 0.015);
              incoming.eqMid.gain.setTargetAtTime(0, ctxNow, 0.03);
              incoming.filterNode.frequency.setTargetAtTime(20, ctxNow, 0.015);
            }
            if (outUsesWebAudio) {
              outgoing.wetGain.gain.setTargetAtTime(0.48, ctxNow, 0.02);
            }
          }
          const dropT = (t - 0.68) / 0.32;
          const outGain = Math.max(0, 0.46 * Math.pow(1 - dropT, 2.2));
          const inGain = Math.min(1, 0.86 + 0.14 * dropT);
          outgoing.setGain(outGain);
          incoming.setGain(inGain);
          this.crossfader = startCross + (targetCross - startCross) * (0.5 + dropT * 0.5);
        }
        this.emit();
      } else if (config.mode === "club_bass") {
        if (t >= 0.34 && !riserFired) {
          riserFired = true;
          this.playClubRiser(Math.max(1.0, durationSec * 0.16), 0.1);
        }
        if (t < 0.5) {
          const p = t / 0.5;
          outgoing.setGain(1 - p * 0.28);
          incoming.setGain(Math.sin(p * Math.PI * 0.5) * 0.62);
          if (outUsesWebAudio) {
            outgoing.eqLow.gain.setTargetAtTime(-12 * p, ctxNow, 0.03);
          }
        } else {
          if (!bassSwapped) {
            bassSwapped = true;
            this.playDropImpact(0.24);
            if (inUsesWebAudio) {
              incoming.eqLow.gain.setTargetAtTime(0, ctxNow, 0.015);
            }
            if (outUsesWebAudio) {
              outgoing.eqLow.gain.setTargetAtTime(-24, ctxNow, 0.015);
              outgoing.wetGain.gain.setTargetAtTime(0.42, ctxNow, 0.03);
            }
          }
          const p = (t - 0.5) / 0.5;
          outgoing.setGain(Math.max(0, 0.72 * Math.cos(p * Math.PI * 0.5)));
          incoming.setGain(Math.min(1, 0.68 + 0.32 * p));
        }
        this.crossfader = startCross + (targetCross - startCross) * t;
        this.emit();
      } else if (config.mode === "vinyl_brake") {
        if (t < 0.62) {
          outgoing.setGain(1);
          incoming.setGain(0);
          this.crossfader = startCross;
        } else if (t < 0.84) {
          if (!brakeFired) {
            brakeFired = true;
            if (!outUsesWebAudio) {
              this.playVinylBrakeFx(durationSec * 0.22);
            }
          }
          const brakeP = (t - 0.62) / 0.22;
          outgoing.setGain(Math.max(0, 1 - brakeP * 0.92));
          if (outUsesWebAudio) {
            try {
              outgoing.audioEl.playbackRate = Math.max(0.22, 1 - brakeP * 0.78);
            } catch {
              // ignore
            }
          }
          incoming.setGain(0);
        } else {
          if (!dropFired) {
            dropFired = true;
            this.playDropImpact(0.36);
            outgoing.setGain(0, true);
          }
          const dropP = (t - 0.84) / 0.16;
          incoming.setGain(Math.min(1, 0.88 + 0.12 * dropP));
          this.crossfader = targetCross;
        }
        this.emit();
      } else {
        const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
        this.setCrossfader(startCross + (targetCross - startCross) * eased);
      }

      if (initialRatio !== 1 && inUsesWebAudio) {
        try {
          incoming.audioEl.playbackRate = initialRatio + (1 - initialRatio) * t;
        } catch {
          // ignore
        }
      }

      if (t >= 1) {
        this.clearTransitionLoops();
        outgoing.stop();
        outgoing.resetEffects();
        incoming.resetEffects();
        incoming.setGain(1, true);
        outgoing.setGain(0, true);
        this.activeDeckId = incoming.id;
        this.crossfader = targetCross;
        this.isTransitioning = false;
        this.transitionBarsProgress = 0;
        // CRITICAL: Clear auto-trigger guards so Song 2 -> Song 3 -> N always advances naturally!
        this.autoTriggeredTrackId = null;
        this.preparedForTrackId = null;
        this.stalledEndTicks = 0;
        this.emit();
        return;
      }

      if (!fromInterval) {
        this.transitionRafId = window.requestAnimationFrame(() => stepEnvelope(false));
      }
    };

    // High-precision 60fps loop + 120ms background interval + timeupdate-driven step so locked screens finish reliably!
    this.bgTransitionStepFn = () => stepEnvelope(true);
    this.transitionRafId = window.requestAnimationFrame(() => stepEnvelope(false));
    this.transitionTimer = window.setInterval(() => {
      if (this.isTransitioning && (document.hidden || performance.now() - startTime >= durationMs)) {
        stepEnvelope(true);
      }
    }, 120);
  }

  // ==================== DJ VOICE PRE-WARM & PLAYBACK ====================

  private buildDjCacheKey(
    djConfig: DjConfig,
    nextTrack: Track,
    prevTrack?: Track,
    mode: "intro" | "manual" | "welcome" = "intro"
  ): string {
    return [
      djConfig.voiceEngine,
      djConfig.stationName,
      djConfig.djName,
      djConfig.coHostName,
      djConfig.accentCountry,
      djConfig.voiceName,
      djConfig.coHostVoiceName,
      djConfig.language,
      djConfig.format,
      djConfig.personalityPrompt.slice(0, 48),
      mode,
      prevTrack?.id || "none",
      nextTrack.id,
    ].join("::");
  }

  private async decodeSegmentsToBuffer(segments: DjAudioSegment[]): Promise<AudioBuffer | undefined> {
    if (segments.length === 0) return undefined;
    try {
      const decodedBuffers = await Promise.all(
        segments.map((seg) => this.ctx.decodeAudioData(base64ToArrayBuffer(seg.audioBase64)))
      );
      if (decodedBuffers.length === 1) return decodedBuffers[0];

      const sampleRate = decodedBuffers[0].sampleRate;
      const gapFramesList = decodedBuffers.map((_, idx) => {
        if (idx === decodedBuffers.length - 1) return 0;
        const pauseMs = segments[idx]?.pauseAfterMs ?? 180;
        return Math.max(0, Math.floor(sampleRate * (pauseMs / 1000)));
      });
      const totalLength =
        decodedBuffers.reduce((acc, b) => acc + b.length, 0) +
        gapFramesList.reduce((acc, g) => acc + g, 0);

      const combined = this.ctx.createBuffer(1, totalLength, sampleRate);
      const outChannel = combined.getChannelData(0);
      let offset = 0;
      for (let i = 0; i < decodedBuffers.length; i++) {
        outChannel.set(decodedBuffers[i].getChannelData(0), offset);
        offset += decodedBuffers[i].length + gapFramesList[i];
      }
      return combined;
    } catch {
      return undefined;
    }
  }

  /**
   * Generates & decodes DJ announcement BEFORE the song finishes so it fires at 0ms latency!
   */
  async prewarmDjAnnouncement(
    djConfig: DjConfig,
    nextTrack: Track,
    prevTrack?: Track,
    mode: "intro" | "manual" | "welcome" = "intro",
    realContext?: DjRealContextPayload
  ): Promise<void> {
    if (!djConfig.enabled) return;
    const key = this.buildDjCacheKey(djConfig, nextTrack, prevTrack, mode);
    if (this.prewarmedDjCache?.key === key) return;
    if (this.prewarmDjInFlightKey === key && this.prewarmDjInFlightPromise) {
      return this.prewarmDjInFlightPromise;
    }

    this.prewarmDjInFlightKey = key;
    const job = (async () => {
      try {
        const res = await fetch("/api/dj/announce", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            djConfig,
            nextTrack: {
              title: nextTrack.title,
              artist: nextTrack.artist,
              source: nextTrack.source,
            },
            prevTrack: prevTrack ? { title: prevTrack.title, artist: prevTrack.artist } : undefined,
            mode,
            realContext,
          }),
        });
        const data = await res.json();
        if (!res.ok) return;

        const segments: DjAudioSegment[] =
          Array.isArray(data.audioSegments) && data.audioSegments.length > 0
            ? data.audioSegments
            : data.audioBase64
            ? [{ audioBase64: data.audioBase64, mimeType: data.mimeType || "audio/mpeg" }]
            : [];

        const decodedBuffer = await this.decodeSegmentsToBuffer(segments);
        this.prewarmedDjCache = {
          key,
          transcript: data.transcript || "",
          stationLabel: data.stationLabel || djConfig.stationName,
          audioBase64: data.audioBase64,
          audioSegments: segments,
          decodedBuffer,
        };
      } catch {
        // ignore prewarm failures; triggerDjAnnouncement has fallback
      } finally {
        if (this.prewarmDjInFlightKey === key) {
          this.prewarmDjInFlightKey = null;
          this.prewarmDjInFlightPromise = null;
        }
      }
    })();

    this.prewarmDjInFlightPromise = job;
    return job;
  }

  private resolveEffectiveSfxPack(djConfig?: Partial<DjConfig>): DjSfxPack {
    const requested = djConfig?.sfxPack || "auto";
    if (requested !== "auto") return requested;
    const text = `${djConfig?.stationName || ""} ${djConfig?.djName || ""} ${djConfig?.personalityPrompt || ""}`.toLowerCase();
    if (/cocoteo|martillo|gata|perreo|reguet|bachata|urbano|marquesina/.test(text)) {
      return "urban_fm";
    }
    if (/club|house|electronic|mix/.test(text)) return "club";
    if (/lukas|roto|melanc|trist|nocturn/.test(text)) return "nocturnal";
    if (/neon|neón|synth|rock|retro/.test(text)) return "retro_fm";
    return "urban_fm";
  }

  /**
   * Station signature jingles / sound effects ("sonidos propios") that play cleanly over music.
   */
  async playDjStinger(djConfig: Partial<DjConfig>): Promise<number> {
    const pack = this.resolveEffectiveSfxPack(djConfig);
    if (pack === "none") return 0;
    this.resumeAudio();

    if (pack === "custom" && djConfig.customSfxId) {
      try {
        if (this.ctx.state === "running") {
          const arr = await getCustomSfxArrayBuffer(djConfig.customSfxId);
          if (arr) {
            const decoded = await this.ctx.decodeAudioData(arr);
            try {
              this.sfxSource?.stop();
            } catch {
              // ignore
            }
            const src = this.ctx.createBufferSource();
            src.buffer = decoded;
            const g = this.ctx.createGain();
            g.gain.value = 0.72;
            src.connect(g);
            g.connect(this.djGainNode);
            this.sfxSource = src;
            src.start();
            const durMs = Math.min(2600, Math.max(250, decoded.duration * 1000 * 0.65));
            return durMs;
          }
        } else {
          const objUrl = await getCustomSfxObjectUrl(djConfig.customSfxId);
          if (objUrl) {
            const sfxEl = new Audio(objUrl);
            sfxEl.volume = 0.75;
            await sfxEl.play().catch(() => {});
            return 450;
          }
        }
      } catch {
        // Fallback to synth stinger if custom buffer fails
      }
    }

    if (this.ctx.state !== "running") return 0;
    const now = this.ctx.currentTime;

    if (pack === "urban_fm") {
      // 1. Crisp turntable scratch chirp
      const scratchOsc = this.ctx.createOscillator();
      scratchOsc.type = "sawtooth";
      scratchOsc.frequency.setValueAtTime(140, now);
      scratchOsc.frequency.exponentialRampToValueAtTime(760, now + 0.07);
      scratchOsc.frequency.exponentialRampToValueAtTime(110, now + 0.16);

      const bp = this.ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.setValueAtTime(1250, now);
      bp.Q.value = 1.9;

      const sg = this.ctx.createGain();
      sg.gain.setValueAtTime(0.005, now);
      sg.gain.linearRampToValueAtTime(0.18, now + 0.04);
      sg.gain.exponentialRampToValueAtTime(0.001, now + 0.19);

      scratchOsc.connect(bp);
      bp.connect(sg);
      sg.connect(this.djGainNode);
      scratchOsc.start(now);
      scratchOsc.stop(now + 0.21);

      // 2. Cocoteo-style punchy double FM horn/synth stinger
      for (const offset of [0.14, 0.29]) {
        const hitAt = now + offset;
        for (const freq of [440, 554.37, 659.25]) {
          const osc = this.ctx.createOscillator();
          osc.type = "sawtooth";
          osc.frequency.setValueAtTime(freq * 1.03, hitAt);
          osc.frequency.exponentialRampToValueAtTime(freq, hitAt + 0.05);

          const lp = this.ctx.createBiquadFilter();
          lp.type = "lowpass";
          lp.frequency.setValueAtTime(3400, hitAt);
          lp.frequency.exponentialRampToValueAtTime(950, hitAt + 0.22);

          const g = this.ctx.createGain();
          g.gain.setValueAtTime(0.001, hitAt);
          g.gain.linearRampToValueAtTime(0.075, hitAt + 0.015);
          g.gain.exponentialRampToValueAtTime(0.001, hitAt + 0.22);

          osc.connect(lp);
          lp.connect(g);
          g.connect(this.djGainNode);
          osc.start(hitAt);
          osc.stop(hitAt + 0.24);
        }
      }
      return 420;
    }

    if (pack === "club") {
      this.playDropImpact(0.22);
      return 320;
    }

    if (pack === "retro_fm") {
      // Analog FM radio sweep + bright 80s chord chime
      const sweep = this.ctx.createOscillator();
      sweep.type = "sine";
      sweep.frequency.setValueAtTime(320, now);
      sweep.frequency.exponentialRampToValueAtTime(1480, now + 0.18);
      const sg = this.ctx.createGain();
      sg.gain.setValueAtTime(0.005, now);
      sg.gain.linearRampToValueAtTime(0.11, now + 0.06);
      sg.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      sweep.connect(sg);
      sg.connect(this.djGainNode);
      sweep.start(now);
      sweep.stop(now + 0.24);

      [523.25, 659.25, 783.99].forEach((freq, i) => {
        const osc = this.ctx.createOscillator();
        osc.type = "triangle";
        osc.frequency.setValueAtTime(freq, now + 0.14 + i * 0.04);
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(0.001, now + 0.14 + i * 0.04);
        g.gain.linearRampToValueAtTime(0.09, now + 0.17 + i * 0.04);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.52 + i * 0.04);
        osc.connect(g);
        g.connect(this.djGainNode);
        osc.start(now + 0.14 + i * 0.04);
        osc.stop(now + 0.55 + i * 0.04);
      });
      return 380;
    }

    // nocturnal
    const pad = this.ctx.createOscillator();
    pad.type = "sine";
    pad.frequency.setValueAtTime(130.81, now);
    const pg = this.ctx.createGain();
    pg.gain.setValueAtTime(0.001, now);
    pg.gain.linearRampToValueAtTime(0.14, now + 0.12);
    pg.gain.exponentialRampToValueAtTime(0.001, now + 0.65);
    pad.connect(pg);
    pg.connect(this.djGainNode);
    pad.start(now);
    pad.stop(now + 0.68);
    return 320;
  }

  async previewSfx(djConfig: Partial<DjConfig>): Promise<void> {
    this.resumeAudio();
    await this.playDjStinger(djConfig);
  }

  async previewDjVoice(djConfig: DjConfig): Promise<void> {
    this.resumeAudio();
    if (this.djStatus === "generating") return;
    this.djStatus = "generating";
    this.djError = null;
    this.emit();

    try {
      const res = await fetch("/api/dj/preview-voice", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(djConfig),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || "No se pudo reproducir la prueba de voz.");
      }

      this.djTranscript = data.transcript || "";
      this.djStationLabel = `${djConfig.stationName || "Cabina"} · Prueba de voz`;

      const segments: DjAudioSegment[] =
        Array.isArray(data.audioSegments) && data.audioSegments.length > 0
          ? data.audioSegments
          : data.audioBase64
          ? [{ audioBase64: data.audioBase64, mimeType: data.mimeType || "audio/mpeg" }]
          : [];

      const effectiveDuck = Math.max(0.18, Math.min(0.65, djConfig.duckLevel || 0.3));
      this.deckA.setDuck(effectiveDuck);
      this.deckB.setDuck(effectiveDuck);
      const stingerWaitMs = await this.playDjStinger(djConfig);
      if (stingerWaitMs > 0) {
        await new Promise((r) => setTimeout(r, Math.min(480, stingerWaitMs)));
      }

      if (segments.length > 0) {
        await this.playDjSegments(segments, djConfig.radioMicEffect, effectiveDuck);
      } else {
        this.speakBrowserFallback(this.djTranscript, djConfig.language, effectiveDuck);
      }
    } catch (err: any) {
      if (this.djTranscript) {
        this.speakBrowserFallback(this.djTranscript, djConfig.language, djConfig.duckLevel);
        return;
      }
      this.djStatus = "idle";
      this.deckA.setDuck(1);
      this.deckB.setDuck(1);
      this.djError = err?.message || "Error al probar la voz del locutor.";
      this.emit();
    }
  }

  async triggerDjAnnouncement(
    djConfig: DjConfig,
    nextTrack: Track,
    prevTrack?: Track,
    mode: "intro" | "manual" | "welcome" = "intro",
    realContext?: DjRealContextPayload
  ): Promise<void> {
    this.resumeAudio();

    // Cancel any previous in-flight announcement or active DJ speech so stale tracks never bleed over!
    try {
      this.djAnnounceAbort?.abort();
    } catch {
      // ignore
    }
    try {
      this.djSource?.stop();
    } catch {
      // ignore
    }
    try {
      this.djAudioEl.pause();
    } catch {
      // ignore
    }
    try {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    } catch {
      // ignore
    }

    const mySeq = ++this.djSpeechSeq;
    const abortCtrl = new AbortController();
    this.djAnnounceAbort = abortCtrl;
    const effectiveDuck = Math.max(0.18, Math.min(0.65, djConfig.duckLevel || 0.3));

    const cacheKey = this.buildDjCacheKey(djConfig, nextTrack, prevTrack, mode);

    if (this.prewarmDjInFlightKey === cacheKey && this.prewarmDjInFlightPromise) {
      this.djStatus = "generating";
      this.emit();
      await this.prewarmDjInFlightPromise.catch(() => {});
      if (mySeq !== this.djSpeechSeq || abortCtrl.signal.aborted) return;
    }

    const fireStingerThenDuck = async () => {
      this.deckA.setDuck(effectiveDuck);
      this.deckB.setDuck(effectiveDuck);
      const stingerWaitMs = await this.playDjStinger(djConfig);
      if (stingerWaitMs > 0 && mySeq === this.djSpeechSeq) {
        await new Promise((r) => setTimeout(r, Math.min(460, stingerWaitMs)));
      }
    };

    // 1. Play immediately from pre-decoded RAM buffer if available (0ms API wait!)
    if (this.prewarmedDjCache && this.prewarmedDjCache.key === cacheKey) {
      const cached = this.prewarmedDjCache;
      this.prewarmedDjCache = null;
      if (mySeq !== this.djSpeechSeq || abortCtrl.signal.aborted) return;
      this.djTranscript = cached.transcript;
      this.djStationLabel = cached.stationLabel;
      this.djError = null;

      if (cached.transcript) {
        this.onDjClipGenerated?.({
          transcript: cached.transcript,
          stationLabel: cached.stationLabel,
          audioBase64: cached.audioBase64,
          audioSegments: cached.audioSegments,
          trackTitle: `${nextTrack.title} · ${nextTrack.artist}`,
        });
      }

      await fireStingerThenDuck();
      if (mySeq !== this.djSpeechSeq || abortCtrl.signal.aborted) return;

      if (cached.decodedBuffer && this.ctx.state === "running") {
        await this.playDecodedDjBuffer(
          cached.decodedBuffer,
          djConfig.radioMicEffect,
          effectiveDuck
        );
        return;
      }
      if (cached.audioSegments.length > 0) {
        await this.playDjSegments(
          cached.audioSegments,
          djConfig.radioMicEffect,
          effectiveDuck
        );
        return;
      }
    }

    this.djStatus = "generating";
    this.djError = null;
    this.emit();

    try {
      const res = await fetch("/api/dj/announce", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: abortCtrl.signal,
        body: JSON.stringify({
          djConfig,
          nextTrack: {
            title: nextTrack.title,
            artist: nextTrack.artist,
            source: nextTrack.source,
          },
          prevTrack: prevTrack ? { title: prevTrack.title, artist: prevTrack.artist } : undefined,
          mode,
          realContext,
        }),
      });

      const data = await res.json();
      if (mySeq !== this.djSpeechSeq || abortCtrl.signal.aborted) return;

      if (!res.ok) {
        throw new Error(data?.error || "Error al contactar con el locutor FM.");
      }

      this.djTranscript = data.transcript || "";
      this.djStationLabel = data.stationLabel || djConfig.stationName;

      const segments: DjAudioSegment[] =
        Array.isArray(data.audioSegments) && data.audioSegments.length > 0
          ? data.audioSegments
          : data.audioBase64
          ? [{ audioBase64: data.audioBase64, mimeType: data.mimeType || "audio/mpeg" }]
          : [];

      if (this.djTranscript) {
        this.onDjClipGenerated?.({
          transcript: this.djTranscript,
          stationLabel: this.djStationLabel,
          audioBase64: data.audioBase64,
          audioSegments: segments,
          trackTitle: `${nextTrack.title} · ${nextTrack.artist}`,
        });
      }

      await fireStingerThenDuck();
      if (mySeq !== this.djSpeechSeq || abortCtrl.signal.aborted) return;

      if (segments.length > 0) {
        await this.playDjSegments(segments, djConfig.radioMicEffect, effectiveDuck);
      } else {
        this.speakBrowserFallback(this.djTranscript, djConfig.language, effectiveDuck);
      }
    } catch (err: any) {
      if (err?.name === "AbortError" || mySeq !== this.djSpeechSeq || abortCtrl.signal.aborted) {
        return;
      }
      const fallbackText =
        djConfig.language === "en"
          ? `Welcome to ${djConfig.stationName}, this is ${djConfig.djName}. Up next: ${nextTrack.title} by ${nextTrack.artist}.`
          : `Aquí ${djConfig.djName} en ${djConfig.stationName}. Ahora suena ${nextTrack.title}, de ${nextTrack.artist}.`;
      this.djTranscript = fallbackText;
      this.djStationLabel = `${djConfig.stationName} · ${djConfig.djName}`;
      this.speakBrowserFallback(fallbackText, djConfig.language, effectiveDuck);
    }
  }

  private speakBrowserFallback(text: string, language: "es" | "en", duckLevel: number): void {
    if (typeof window === "undefined" || !("speechSynthesis" in window) || !text) {
      this.djStatus = "idle";
      this.deckA.setDuck(1);
      this.deckB.setDuck(1);
      this.emit();
      return;
    }

    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = language === "en" ? "en-US" : "es-MX";
      utter.rate = 0.96;
      this.deckA.setDuck(duckLevel);
      this.deckB.setDuck(duckLevel);
      this.djStatus = "speaking";
      this.emit();

      utter.onend = () => {
        this.djStatus = "idle";
        this.deckA.setDuck(1);
        this.deckB.setDuck(1);
        this.emit();
      };
      utter.onerror = () => {
        this.djStatus = "idle";
        this.deckA.setDuck(1);
        this.deckB.setDuck(1);
        this.emit();
      };
      window.speechSynthesis.speak(utter);
    } catch {
      this.djStatus = "idle";
      this.deckA.setDuck(1);
      this.deckB.setDuck(1);
      this.emit();
    }
  }

  async replayDjClip(
    base64OrSegments: string | DjAudioSegment[],
    useRadioMicEffect: boolean,
    duckLevel: number
  ): Promise<void> {
    this.resumeAudio();
    if (Array.isArray(base64OrSegments)) {
      await this.playDjSegments(base64OrSegments, useRadioMicEffect, duckLevel);
    } else {
      await this.playDjWavBase64(base64OrSegments, useRadioMicEffect, duckLevel);
    }
  }

  private async playDecodedDjBuffer(
    audioBuf: AudioBuffer,
    useRadioMicEffect: boolean,
    duckLevel: number
  ): Promise<void> {
    if (this.ctx.state === "suspended") {
      await this.ctx.resume().catch(() => {});
    }
    try {
      this.djSource?.stop();
    } catch {
      // ignore
    }

    this.deckA.setDuck(duckLevel);
    this.deckB.setDuck(duckLevel);

    const src = this.ctx.createBufferSource();
    src.buffer = audioBuf;

    if (useRadioMicEffect) {
      src.connect(this.djStudioHighpass);
    } else {
      src.connect(this.djGainNode);
    }

    this.djSource = src;
    this.djStatus = "speaking";
    this.emit();

    src.onended = () => {
      if (this.djSource === src) {
        this.djStatus = "idle";
        this.deckA.setDuck(1);
        this.deckB.setDuck(1);
        this.emit();
      }
    };

    src.start();
  }

  private async playDjSegmentsViaHtmlAudio(
    segments: DjAudioSegment[],
    duckLevel: number
  ): Promise<void> {
    this.deckA.setDuck(duckLevel);
    this.deckB.setDuck(duckLevel);
    this.djStatus = "speaking";
    this.emit();

    try {
      for (const seg of segments) {
        const mime = seg.mimeType || "audio/mpeg";
        this.djAudioEl.src = `data:${mime};base64,${seg.audioBase64}`;
        this.djAudioEl.volume = Math.min(1, Math.max(0.2, this.masterVolume));
        await new Promise<void>((resolve) => {
          this.djAudioEl.onended = () => resolve();
          this.djAudioEl.onerror = () => resolve();
          this.djAudioEl.play().catch(() => resolve());
        });
      }
    } finally {
      this.djStatus = "idle";
      this.deckA.setDuck(1);
      this.deckB.setDuck(1);
      this.emit();
    }
  }

  async playDjSegments(
    segments: DjAudioSegment[],
    useRadioMicEffect: boolean,
    duckLevel: number
  ): Promise<void> {
    if (segments.length === 0) return;

    if (typeof document !== "undefined" && document.hidden) {
      await this.playDjSegmentsViaHtmlAudio(segments, duckLevel);
      return;
    }

    if (this.ctx.state === "suspended") {
      await Promise.race([
        this.ctx.resume().catch(() => {}),
        new Promise((r) => setTimeout(r, 150)),
      ]);
    }

    // If AudioContext stays suspended (phone screen locked / backgrounded), use direct HTMLAudio!
    if (this.ctx.state !== "running") {
      await this.playDjSegmentsViaHtmlAudio(segments, duckLevel);
      return;
    }

    if (segments.length === 1) {
      await this.playDjWavBase64(segments[0].audioBase64, useRadioMicEffect, duckLevel, segments[0].mimeType);
      return;
    }

    const combined = await this.decodeSegmentsToBuffer(segments);
    if (combined) {
      await this.playDecodedDjBuffer(combined, useRadioMicEffect, duckLevel);
    } else {
      await this.playDjSegmentsViaHtmlAudio(segments, duckLevel);
    }
  }

  async playDjWavBase64(
    base64Audio: string,
    useRadioMicEffect: boolean,
    duckLevel: number,
    mimeType = "audio/mpeg"
  ): Promise<void> {
    if (typeof document !== "undefined" && document.hidden) {
      await this.playDjSegmentsViaHtmlAudio([{ audioBase64: base64Audio, mimeType }], duckLevel);
      return;
    }
    if (this.ctx.state === "suspended") {
      await Promise.race([
        this.ctx.resume().catch(() => {}),
        new Promise((r) => setTimeout(r, 150)),
      ]);
    }
    if (this.ctx.state !== "running") {
      await this.playDjSegmentsViaHtmlAudio([{ audioBase64: base64Audio, mimeType }], duckLevel);
      return;
    }
    const arrayBuf = base64ToArrayBuffer(base64Audio);
    const audioBuf = await this.ctx.decodeAudioData(arrayBuf);
    await this.playDecodedDjBuffer(audioBuf, useRadioMicEffect, duckLevel);
  }

  async syncFromParty(
    track: Track | null,
    isPlaying: boolean,
    positionSec: number,
    forceSeek = false
  ): Promise<void> {
    if (!track) return;
    this.resumeAudio();
    const active = this.getActiveDeck();
    const cur = active.track;
    const isSameTrack =
      Boolean(cur) &&
      ((track.youtubeId && cur?.youtubeId === track.youtubeId) ||
        (!track.youtubeId && cur?.title === track.title && cur?.artist === track.artist));

    if (!isSameTrack) {
      this.playbackError = null;
      this.userPaused = !isPlaying;
      this.clearTransitionLoops();
      this.isTransitioning = false;
      this.deckA.stop();
      this.deckB.stop();
      this.activeDeckId = "A";
      this.crossfader = 0;
      this.deckA.setGain(1, true);
      this.deckB.setGain(0, true);
      await this.deckA.loadAndPlay(track, positionSec, isPlaying);
      this.emit();
      return;
    }

    if (isPlaying && !active.isPlaying) {
      this.userPaused = false;
      await active.resumePlay();
    } else if (!isPlaying && active.isPlaying) {
      this.userPaused = true;
      active.pause();
    }

    const drift = Math.abs(active.getCurrentTime() - positionSec);
    if (forceSeek || drift > 1.8) {
      active.seek(positionSec);
    }
    this.emit();
  }

  async playExternalDjBroadcast(
    broadcast: PartyDjBroadcast,
    useRadioMicEffect: boolean,
    duckLevel: number
  ): Promise<void> {
    this.resumeAudio();
    this.djTranscript = broadcast.transcript;
    this.djStationLabel = broadcast.stationLabel;
    this.djError = null;
    this.emit();

    const segments =
      Array.isArray(broadcast.audioSegments) && broadcast.audioSegments.length > 0
        ? broadcast.audioSegments
        : broadcast.audioBase64
        ? [{ audioBase64: broadcast.audioBase64, mimeType: "audio/mpeg" }]
        : [];

    if (segments.length > 0) {
      await this.playDjSegments(segments, useRadioMicEffect, duckLevel);
    } else if (broadcast.transcript) {
      this.speakBrowserFallback(broadcast.transcript, "es", duckLevel);
    }
  }

  stopDjSpeech(): void {
    this.djSpeechSeq += 1;
    try {
      this.djAnnounceAbort?.abort();
    } catch {
      // ignore
    }
    this.djAnnounceAbort = null;
    try {
      this.djSource?.stop();
    } catch {
      // ignore
    }
    try {
      this.sfxSource?.stop();
    } catch {
      // ignore
    }
    try {
      this.djAudioEl.pause();
    } catch {
      // ignore
    }
    this.djSource = null;
    try {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    } catch {
      // ignore
    }
    this.djStatus = "idle";
    this.deckA.setDuck(1);
    this.deckB.setDuck(1);
    this.emit();
  }

  tickMonitor(config: TransitionConfig): void {
    this.lastTransitionConfig = config;
    const active = this.getActiveDeck();
    if (!active.track || this.isTransitioning) return;

    const current = active.getCurrentTime();
    const duration = active.getDuration();
    if (duration <= 6) return;

    const remaining = duration - current;

    // 1. Pre-prepare upcoming track & DJ audio 24s before the end (zero wait at transition!)
    const prepareThreshold = Math.min(24, Math.max(8, duration * 0.55));
    if (
      active.isPlaying &&
      remaining <= prepareThreshold &&
      current > 2 &&
      this.preparedForTrackId !== active.track.id
    ) {
      this.preparedForTrackId = active.track.id;
      this.onPrepareNextNeeded?.();
    }

    // 2. Safety watchdog if active deck stopped near the end or naturally ended without user pausing
    if (!active.isPlaying) {
      if (!this.userPaused && active.hasNaturalEndState() && this.autoTriggeredTrackId !== active.track.id) {
        this.autoTriggeredTrackId = active.track.id;
        this.onAutoTransitionNeeded?.();
        return;
      }
      if (!this.userPaused && current > 3 && remaining <= 3.5) {
        this.stalledEndTicks += 1;
        if (this.stalledEndTicks >= 2 && this.autoTriggeredTrackId !== active.track.id) {
          this.autoTriggeredTrackId = active.track.id;
          this.onAutoTransitionNeeded?.();
        }
      } else {
        this.stalledEndTicks = 0;
      }
      return;
    }

    this.stalledEndTicks = 0;

    // 3. Fire smooth transition on track completion
    const effectiveSec = this.getEffectiveTransitionSeconds(config, active.track);
    const triggerOffset = config.overlapOnEnd
      ? Math.min(effectiveSec, duration * 0.42)
      : 0.7;

    if (
      remaining <= triggerOffset &&
      current > 2 &&
      this.autoTriggeredTrackId !== active.track.id
    ) {
      this.autoTriggeredTrackId = active.track.id;
      this.onAutoTransitionNeeded?.();
    }
  }

  getVisualizerBins(): number[] {
    this.analyser.getByteFrequencyData(this.freqBins);
    const active = this.getActiveDeck();
    const hasRealSignal = this.freqBins.some((v) => v > 4);

    if (hasRealSignal) {
      const out: number[] = [];
      for (let i = 0; i < 32; i++) {
        out.push(this.freqBins[i] / 255);
      }
      return out;
    }

    if (active.isPlaying && active.track?.youtubeId) {
      const t = performance.now() * 0.004;
      const out: number[] = [];
      for (let i = 0; i < 32; i++) {
        const wave =
          0.32 +
          0.24 * Math.sin(t * 2.1 + i * 0.45) +
          0.16 * Math.cos(t * 3.3 - i * 0.25);
        out.push(Math.max(0.08, Math.min(0.9, wave * (1 - i / 50))));
      }
      return out;
    }

    return new Array(32).fill(0.05);
  }

  getSnapshot(): EngineState {
    const active = this.getActiveDeck();
    return {
      activeDeck: this.activeDeckId,
      isPlaying: active.isPlaying || this.deckA.isPlaying || this.deckB.isPlaying,
      isTransitioning: this.isTransitioning,
      transitionBarsProgress: this.transitionBarsProgress,
      crossfader: this.crossfader,
      deckA: this.deckA.snapshot(),
      deckB: this.deckB.snapshot(),
      playbackError: this.playbackError,
      djStatus: this.djStatus,
      djTranscript: this.djTranscript,
      djStationLabel: this.djStationLabel,
      djError: this.djError,
    };
  }
}
