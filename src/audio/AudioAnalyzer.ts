import type { Track } from "../types";

const PITCH_CLASS_NAMES = [
  "C",
  "C#",
  "D",
  "Eb",
  "E",
  "F",
  "F#",
  "G",
  "Ab",
  "A",
  "Bb",
  "B",
];

// Krumhansl-Schmuckler key profiles
const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

const MAJOR_TO_CAMELOT: Record<number, string> = {
  0: "8B", // C
  1: "3B", // C#
  2: "10B", // D
  3: "5B", // Eb
  4: "12B", // E
  5: "7B", // F
  6: "2B", // F#
  7: "9B", // G
  8: "4B", // Ab
  9: "11B", // A
  10: "6B", // Bb
  11: "1B", // B
};

const MINOR_TO_CAMELOT: Record<number, string> = {
  0: "5A", // Cm
  1: "12A", // C#m
  2: "7A", // Dm
  3: "2A", // Ebm
  4: "9A", // Em
  5: "4A", // Fm
  6: "11A", // F#m
  7: "6A", // Gm
  8: "1A", // Abm
  9: "8A", // Am
  10: "3A", // Bbm
  11: "10A", // Bm
};

export async function analyzeLocalAudioFile(
  file: File
): Promise<{ durationSec: number; bpm: number; musicalKey: string; camelot: string }> {
  const arrayBuffer = await file.arrayBuffer();
  const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
  const ctx = new AudioCtx();
  try {
    const audioBuf = await ctx.decodeAudioData(arrayBuffer);
    const durationSec = audioBuf.duration || 180;
    const sampleRate = audioBuf.sampleRate;
    const channel = audioBuf.getChannelData(0);

    // Analyze up to 24 seconds from middle of track for BPM & key
    const sliceLen = Math.min(channel.length, Math.floor(sampleRate * 24));
    const startOffset = Math.max(0, Math.floor((channel.length - sliceLen) / 2));

    // 1. Estimate BPM via energy onset envelope autocorrelation
    const hop = Math.floor(sampleRate / 100); // 10ms frames -> 100 Hz envelope
    const frameCount = Math.floor(sliceLen / hop);
    const env = new Float32Array(frameCount);
    for (let f = 0; f < frameCount; f++) {
      let sum = 0;
      const base = startOffset + f * hop;
      for (let j = 0; j < hop; j++) {
        const s = channel[base + j] || 0;
        sum += s * s;
      }
      env[f] = Math.sqrt(sum / hop);
    }

    // Half-wave rectified onset flux
    const flux = new Float32Array(frameCount);
    for (let f = 1; f < frameCount; f++) {
      flux[f] = Math.max(0, env[f] - env[f - 1]);
    }

    let bestBpm = 120;
    let bestCorr = -1;
    // Check BPM range 75..160
    for (let bpm = 75; bpm <= 160; bpm++) {
      const lag = Math.round((60 / bpm) * 100);
      let corr = 0;
      for (let i = 0; i < frameCount - lag; i++) {
        corr += flux[i] * flux[i + lag];
      }
      if (corr > bestCorr) {
        bestCorr = corr;
        bestBpm = bpm;
      }
    }

    // 2. Estimate Musical Key via DFT chromagram on 8 windows
    const chroma = new Float64Array(12);
    const winSize = 4096;
    const numWindows = Math.min(8, Math.floor(sliceLen / winSize));
    for (let w = 0; w < numWindows; w++) {
      const wStart = startOffset + w * winSize;
      // Goertzel-like energy at musical frequencies C2..B5
      for (let midi = 36; midi < 84; midi++) {
        const freq = 440 * Math.pow(2, (midi - 69) / 12);
        const omega = (2 * Math.PI * freq) / sampleRate;
        let re = 0;
        let im = 0;
        // Subsample by 4 for instant speed
        for (let n = 0; n < winSize; n += 4) {
          const sample = channel[wStart + n] || 0;
          const angle = omega * n;
          re += sample * Math.cos(angle);
          im -= sample * Math.sin(angle);
        }
        chroma[midi % 12] += Math.sqrt(re * re + im * im);
      }
    }

    let bestScore = -Infinity;
    let bestRoot = 0;
    let bestMode: "maj" | "min" = "maj";

    for (let root = 0; root < 12; root++) {
      let majScore = 0;
      let minScore = 0;
      for (let pc = 0; pc < 12; pc++) {
        const val = chroma[(root + pc) % 12];
        majScore += val * MAJOR_PROFILE[pc];
        minScore += val * MINOR_PROFILE[pc];
      }
      if (majScore > bestScore) {
        bestScore = majScore;
        bestRoot = root;
        bestMode = "maj";
      }
      if (minScore > bestScore) {
        bestScore = minScore;
        bestRoot = root;
        bestMode = "min";
      }
    }

    const musicalKey = `${PITCH_CLASS_NAMES[bestRoot]} ${bestMode}`;
    const camelot =
      bestMode === "maj" ? MAJOR_TO_CAMELOT[bestRoot] : MINOR_TO_CAMELOT[bestRoot];

    return {
      durationSec,
      bpm: bestBpm,
      musicalKey,
      camelot,
    };
  } catch {
    return {
      durationSec: 180,
      bpm: 118,
      musicalKey: "A min",
      camelot: "8A",
    };
  } finally {
    await ctx.close().catch(() => {});
  }
}

function parseCamelot(camelot: string): { num: number; letter: "A" | "B" } {
  const match = (camelot || "8A").trim().toUpperCase().match(/^(\d{1,2})([AB])$/);
  if (!match) return { num: 8, letter: "A" };
  return {
    num: Math.max(1, Math.min(12, parseInt(match[1], 10))),
    letter: match[2] as "A" | "B",
  };
}

/**
 * Returns compatibility score 0..100 based on Camelot Wheel harmonic distance + BPM proximity
 */
export function scoreTrackCompatibility(current: Track, candidate: Track): {
  score: number;
  reason: string;
} {
  const c1 = parseCamelot(current.camelot);
  const c2 = parseCamelot(candidate.camelot);

  // Circular distance on Camelot wheel 1..12
  const rawDiff = Math.abs(c1.num - c2.num);
  const wheelDist = Math.min(rawDiff, 12 - rawDiff);

  let harmonicScore = 0;
  let keyNote = "";
  if (c1.num === c2.num && c1.letter === c2.letter) {
    harmonicScore = 55;
    keyNote = "Misma escala";
  } else if (c1.num === c2.num && c1.letter !== c2.letter) {
    harmonicScore = 48;
    keyNote = "Relativa mayor/menor";
  } else if (wheelDist === 1 && c1.letter === c2.letter) {
    harmonicScore = 44;
    keyNote = "Escala vecina";
  } else if (wheelDist <= 2) {
    harmonicScore = 26;
    keyNote = "Escala cercana";
  } else {
    harmonicScore = Math.max(0, 18 - wheelDist * 3);
    keyNote = "Cambio de escala";
  }

  // BPM proximity (also check half/double time)
  const directDiff = Math.abs(current.bpm - candidate.bpm);
  const doubleDiff = Math.abs(current.bpm - candidate.bpm * 2);
  const halfDiff = Math.abs(current.bpm - candidate.bpm / 2);
  const bpmDiff = Math.min(directDiff, doubleDiff, halfDiff);

  let bpmScore = 0;
  let bpmNote = "";
  if (bpmDiff <= 4) {
    bpmScore = 45;
    bpmNote = "BPM casi idéntico";
  } else if (bpmDiff <= 10) {
    bpmScore = 36;
    bpmNote = "BPM compatible";
  } else if (bpmDiff <= 18) {
    bpmScore = 22;
    bpmNote = "BPM adaptable";
  } else {
    bpmScore = Math.max(0, 12 - Math.floor((bpmDiff - 18) / 4));
    bpmNote = "Salto de BPM";
  }

  return {
    score: Math.min(100, harmonicScore + bpmScore),
    reason: `${keyNote} · ${bpmNote}`,
  };
}

/**
 * Computes exact duration in seconds for N musical bars (default 6 bars = 24 beats)
 */
export function computeBarsDurationSec(bpm: number, bars = 6): number {
  const safeBpm = Math.max(60, Math.min(190, bpm || 120));
  const beats = bars * 4;
  return Number(((beats / safeBpm) * 60).toFixed(2));
}

/**
 * Orders a playlist greedily starting from the first/current track to maximize BPM & Camelot flow
 */
export function sortPlaylistSmartMix(tracks: Track[], anchorId?: string | null): Track[] {
  if (tracks.length <= 2) return [...tracks];
  const pool = [...tracks];
  const startIdx = anchorId ? Math.max(0, pool.findIndex((t) => t.id === anchorId)) : 0;
  const ordered: Track[] = [pool.splice(startIdx, 1)[0]];

  while (pool.length > 0) {
    const last = ordered[ordered.length - 1];
    let bestIdx = 0;
    let bestScore = -1;
    for (let i = 0; i < pool.length; i++) {
      const { score } = scoreTrackCompatibility(last, pool[i]);
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    ordered.push(pool.splice(bestIdx, 1)[0]);
  }
  return ordered;
}
