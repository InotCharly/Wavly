import "dotenv/config";
import express from "express";
import http from "http";
import path from "path";
import { fileURLToPath } from "url";
import { createServer as createViteServer } from "vite";
import { WebSocketServer, WebSocket } from "ws";
import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";
import { Readable } from "stream";
import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";
import { Ytdl, chooseFormat, Quality } from "@distube/ytdl-core";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

function getAiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

function getBetaAiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    apiVersion: "v1beta",
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function withRetry<T>(fn: () => Promise<T>, retries = 2): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err: any) {
      lastError = err;
      const msg = String(err?.message || err || "");
      const isTransient =
        msg.includes("503") ||
        msg.includes("UNAVAILABLE") ||
        msg.includes("429") ||
        msg.includes("RESOURCE_EXHAUSTED");
      if (!isTransient || attempt === retries) {
        throw err;
      }
      await sleep(500 * Math.pow(2, attempt));
    }
  }
  throw lastError;
}

function extractYouTubeId(input: string): string | null {
  const trimmed = input.trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) {
    return trimmed;
  }
  try {
    const url = new URL(trimmed);
    if (url.hostname.includes("youtu.be")) {
      const id = url.pathname.replace("/", "").split("/")[0];
      return id && id.length === 11 ? id : null;
    }
    if (url.hostname.includes("youtube.com")) {
      const v = url.searchParams.get("v");
      if (v && v.length === 11) return v;
      const parts = url.pathname.split("/").filter(Boolean);
      const idx = parts.findIndex((p) => p === "shorts" || p === "embed" || p === "live");
      if (idx !== -1 && parts[idx + 1]?.length === 11) {
        return parts[idx + 1];
      }
    }
  } catch {
    // Not a URL
  }
  return null;
}

function parseDurationToSeconds(text?: string): number {
  if (!text) return 210;
  const parts = text.split(":").map((n) => parseInt(n, 10));
  if (parts.some((n) => Number.isNaN(n))) return 210;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] || 210;
}

function splitArtistTitle(rawTitle: string, fallbackAuthor: string): { title: string; artist: string } {
  const cleanAuthor = fallbackAuthor.replace(/\s*-\s*Topic$/i, "").trim();
  const separators = [" - ", " — ", " – ", " | "];
  for (const sep of separators) {
    if (rawTitle.includes(sep)) {
      const [left, ...rest] = rawTitle.split(sep);
      const right = rest.join(sep).trim();
      if (left.trim() && right) {
        return {
          artist: left.trim(),
          title: right.replace(/\((Official|Audio|Video|Lyrics|HD|4K)[^)]*\)/gi, "").trim() || right,
        };
      }
    }
  }
  return {
    title: rawTitle.replace(/\((Official|Audio|Video|Lyrics|HD|4K)[^)]*\)/gi, "").trim() || rawTitle,
    artist: cleanAuthor || "Artista Desconocido",
  };
}

interface SearchTrackResult {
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

const KEY_TO_CAMELOT: Array<{ key: string; camelot: string }> = [
  { key: "C maj", camelot: "8B" },
  { key: "A min", camelot: "8A" },
  { key: "G maj", camelot: "9B" },
  { key: "E min", camelot: "9A" },
  { key: "D maj", camelot: "10B" },
  { key: "B min", camelot: "10A" },
  { key: "A maj", camelot: "11B" },
  { key: "F# min", camelot: "11A" },
  { key: "E maj", camelot: "12B" },
  { key: "C# min", camelot: "12A" },
  { key: "F maj", camelot: "7B" },
  { key: "D min", camelot: "7A" },
  { key: "Bb maj", camelot: "6B" },
  { key: "G min", camelot: "6A" },
  { key: "Eb maj", camelot: "5B" },
  { key: "C min", camelot: "5A" },
];

function fallbackMusicalMeta(title: string, artist: string): {
  bpm: number;
  musicalKey: string;
  camelot: string;
} {
  let hash = 0;
  const str = `${title}:${artist}`;
  for (let i = 0; i < str.length; i++) {
    hash = (hash * 31 + str.charCodeAt(i)) >>> 0;
  }
  const bpm = 86 + (hash % 48); // 86..133 BPM
  const entry = KEY_TO_CAMELOT[hash % KEY_TO_CAMELOT.length];
  return { bpm, musicalKey: entry.key, camelot: entry.camelot };
}

async function enrichMusicalMetadata(results: SearchTrackResult[]): Promise<SearchTrackResult[]> {
  if (results.length === 0) return results;
  try {
    const ai = getAiClient();
    if (!ai) return results;
    const head = results.slice(0, 24);
    const listText = head
      .map((r, i) => `${i}: "${r.title}" por "${r.artist}"`)
      .join("\n");

    const resp: any = await Promise.race([
      ai.models.generateContent({
        model: "gemini-3.1-flash-lite",
        contents: `Estima el BPM (número entero entre 60 y 180), la tonalidad musical (ej. "A min", "C maj", "F# min") y su código Camelot (ej. "8A", "8B", "11A") para cada canción:\n${listText}`,
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                index: { type: Type.INTEGER },
                bpm: { type: Type.INTEGER },
                musicalKey: { type: Type.STRING },
                camelot: { type: Type.STRING },
              },
              required: ["index", "bpm", "musicalKey", "camelot"],
            },
          },
        },
      }),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error("enrich timeout")), 3500)),
    ]);
    const parsed = JSON.parse((resp?.text || "[]").trim());
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        const target = results[item.index];
        if (target && item.bpm >= 55 && item.bpm <= 200) {
          target.bpm = Math.round(item.bpm);
          target.musicalKey = item.musicalKey || target.musicalKey;
          target.camelot = item.camelot || target.camelot;
        }
      }
    }
  } catch {
    // Keep deterministic musical defaults silently if enrichment fails or quota runs out
  }
  return results;
}

async function searchYouTube(query: string, limit = 6): Promise<SearchTrackResult[]> {
  const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
  const res = await fetch(url, {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
      "Accept-Language": "es-ES,es;q=0.9,en;q=0.8",
    },
    signal: AbortSignal.timeout(7500),
  });
  if (!res.ok) {
    throw new Error(`Error al buscar en YouTube (${res.status})`);
  }
  const html = await res.text();
  const match = html.match(/var ytInitialData = (\{.+?\});<\/script>/s);
  if (!match) {
    return [];
  }

  let data: any;
  try {
    data = JSON.parse(match[1]);
  } catch {
    return [];
  }

  const results: SearchTrackResult[] = [];
  const contents =
    data?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents || [];

  for (const section of contents) {
    const items = section?.itemSectionRenderer?.contents || [];
    for (const item of items) {
      const v = item?.videoRenderer;
      if (!v || !v.videoId) continue;
      const rawTitle = v.title?.runs?.map((r: any) => r.text).join("") || "Sin título";
      const channel = v.ownerText?.runs?.[0]?.text || v.longBylineText?.runs?.[0]?.text || "YouTube";
      const durationLabel = v.lengthText?.simpleText || "";
      if (!durationLabel) continue;
      const durationSec = parseDurationToSeconds(durationLabel);

      const { title, artist } = splitArtistTitle(rawTitle, channel);
      const thumbnail = `https://i.ytimg.com/vi/${v.videoId}/hqdefault.jpg`;
      const meta = fallbackMusicalMeta(title, artist);

      results.push({
        youtubeId: v.videoId,
        title,
        artist,
        durationSec,
        durationLabel,
        thumbnail,
        source: "youtube",
        ...meta,
      });

      if (results.length >= limit) break;
    }
    if (results.length >= limit) break;
  }

  return results;
}

interface SpotifyPlaylistInfo {
  title: string;
  cover: string;
  totalCount: number;
  importedCount: number;
  sourceUrl: string;
}

function parseSpotifyEntity(input: string): { kind: "track" | "playlist" | "album"; id: string; url: string } | null {
  const trimmed = input.trim();
  const uriMatch = trimmed.match(/^spotify:(track|playlist|album):([a-zA-Z0-9]+)/i);
  if (uriMatch) {
    const kind = uriMatch[1].toLowerCase() as "track" | "playlist" | "album";
    const id = uriMatch[2];
    return { kind, id, url: `https://open.spotify.com/${kind}/${id}` };
  }
  const urlMatch = trimmed.match(
    /open\.spotify\.com\/(?:intl-[a-z-]+\/)?(track|playlist|album)\/([a-zA-Z0-9]+)/i
  );
  if (urlMatch) {
    const kind = urlMatch[1].toLowerCase() as "track" | "playlist" | "album";
    const id = urlMatch[2];
    return { kind, id, url: `https://open.spotify.com/${kind}/${id}` };
  }
  return null;
}

async function fetchExtraSpotifyTracks(
  kind: "playlist" | "album",
  id: string,
  initialCount: number
): Promise<Array<{ title: string; subtitle: string; duration: number }>> {
  try {
    const tokRes = await fetch(
      "https://open.spotify.com/get_access_token?reason=transport&productType=web_player",
      {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        },
        signal: AbortSignal.timeout(4500),
      }
    );
    if (!tokRes.ok) return [];
    const tokData: any = await tokRes.json().catch(() => null);
    const token = tokData?.accessToken;
    if (!token) return [];

    const extra: Array<{ title: string; subtitle: string; duration: number }> = [];
    let offset = initialCount;
    const limit = kind === "playlist" ? 100 : 50;

    // Fetch remaining pages up to 1000 tracks
    for (let page = 0; page < 10; page++) {
      const endpoint =
        kind === "playlist"
          ? `https://api.spotify.com/v1/playlists/${id}/tracks?offset=${offset}&limit=${limit}`
          : `https://api.spotify.com/v1/albums/${id}/tracks?offset=${offset}&limit=${limit}`;

      const apiRes = await fetch(endpoint, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(5500),
      });
      if (!apiRes.ok) break;
      const pageJson: any = await apiRes.json().catch(() => null);
      const items: any[] = Array.isArray(pageJson?.items) ? pageJson.items : [];
      if (items.length === 0) break;

      for (const entry of items) {
        const trackObj = kind === "playlist" ? entry?.track : entry;
        if (!trackObj?.name) continue;
        const artists = Array.isArray(trackObj.artists)
          ? trackObj.artists.map((a: any) => a?.name).filter(Boolean).join(", ")
          : "Spotify";
        extra.push({
          title: String(trackObj.name),
          subtitle: artists || "Spotify",
          duration: Number(trackObj.duration_ms || 210000),
        });
      }

      if (!pageJson?.next) break;
      offset += items.length;
    }
    return extra;
  } catch {
    return [];
  }
}

async function resolveSpotifyMedia(
  spotifyInput: string
): Promise<{ results: SearchTrackResult[]; playlistInfo?: SpotifyPlaylistInfo }> {
  const entity = parseSpotifyEntity(spotifyInput);
  const normalizedUrl = entity ? entity.url : spotifyInput.trim();

  // Playlist or Album import flow — NO track cap!
  if (entity && (entity.kind === "playlist" || entity.kind === "album")) {
    const embedUrl = `https://open.spotify.com/embed/${entity.kind}/${entity.id}`;
    const [embedRes, oembedRes] = await Promise.all([
      fetch(embedUrl, {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        },
        signal: AbortSignal.timeout(9500),
      }),
      fetch(`https://open.spotify.com/oembed?url=${encodeURIComponent(normalizedUrl)}`, {
        signal: AbortSignal.timeout(6000),
      }).catch(() => null),
    ]);

    let playlistTitle = entity.kind === "album" ? "Álbum de Spotify" : "Playlist de Spotify";
    let playlistCover = "";
    if (oembedRes && oembedRes.ok) {
      const oData: any = await oembedRes.json().catch(() => null);
      if (oData?.title) playlistTitle = String(oData.title);
      if (oData?.thumbnail_url) playlistCover = String(oData.thumbnail_url);
    }

    if (!embedRes.ok) {
      throw new Error("No se pudo abrir esta playlist de Spotify. Verifica que sea pública.");
    }

    const html = await embedRes.text();
    const nextMatch = html.match(/<script id="__NEXT_DATA__" type="application\/json">(.+?)<\/script>/s);
    if (!nextMatch) {
      throw new Error("No se encontraron canciones en este enlace de Spotify (verifica que la playlist sea pública).");
    }

    const nextJson = JSON.parse(nextMatch[1]);
    const dataEntity = nextJson?.props?.pageProps?.state?.data?.entity;
    const rawList: any[] = Array.isArray(dataEntity?.trackList) ? [...dataEntity.trackList] : [];
    if (rawList.length === 0) {
      throw new Error("La playlist de Spotify está vacía o es privada.");
    }

    if (dataEntity?.name) playlistTitle = String(dataEntity.name);
    if (!playlistCover) {
      playlistCover =
        dataEntity?.visualIdentity?.image?.[0]?.url ||
        dataEntity?.coverArt?.sources?.[0]?.url ||
        "";
    }

    // If playlist appears to have >=100 items in embed, try fetching extra pages beyond 100
    if (rawList.length >= 100) {
      const extraTracks = await fetchExtraSpotifyTracks(entity.kind, entity.id, rawList.length);
      if (extraTracks.length > 0) {
        rawList.push(...extraTracks);
      }
    }

    // Eagerly resolve YouTube audio IDs for the first 35 tracks in parallel batches of 10
    // so playback starts immediately, and include ALL remaining tracks for instant on-demand YT match!
    const eagerCount = Math.min(rawList.length, 35);
    const resolved: SearchTrackResult[] = [];
    const batchSize = 10;

    for (let i = 0; i < eagerCount; i += batchSize) {
      const chunk = rawList.slice(i, Math.min(i + batchSize, eagerCount));
      const settled = await Promise.allSettled(
        chunk.map(async (item: any) => {
          const title = String(item?.title || "").trim();
          const artist = String(item?.subtitle || "").replace(/\u00a0/g, " ").trim() || "Spotify";
          if (!title) return null;
          const q = `${artist} ${title} audio`;
          const ytMatches = await searchYouTube(q, 1).catch(() => []);
          const best = ytMatches?.[0];
          const durSec =
            Number(item?.duration) > 1000
              ? Math.round(Number(item.duration) / 1000)
              : best?.durationSec || 210;
          const meta = fallbackMusicalMeta(title, artist);
          const mins = Math.floor(durSec / 60);
          const secs = durSec % 60;
          return {
            youtubeId: best?.youtubeId || "",
            searchQuery: q,
            title,
            artist,
            durationSec: durSec,
            durationLabel: `${mins}:${String(secs).padStart(2, "0")}`,
            thumbnail: playlistCover || best?.thumbnail || "",
            source: "spotify" as const,
            spotifyUrl: normalizedUrl,
            ...meta,
          };
        })
      );
      for (const s of settled) {
        if (s.status === "fulfilled" && s.value) {
          resolved.push(s.value);
        }
      }
    }

    // Include ALL remaining tracks (36..N) with lazy YouTube search query so there is ZERO limit!
    for (let i = eagerCount; i < rawList.length; i++) {
      const item = rawList[i];
      const title = String(item?.title || "").trim();
      const artist = String(item?.subtitle || "").replace(/\u00a0/g, " ").trim() || "Spotify";
      if (!title) continue;
      const durSec = Number(item?.duration) > 1000 ? Math.round(Number(item.duration) / 1000) : 210;
      const meta = fallbackMusicalMeta(title, artist);
      const mins = Math.floor(durSec / 60);
      const secs = durSec % 60;
      resolved.push({
        youtubeId: "",
        searchQuery: `${artist} ${title} audio`,
        title,
        artist,
        durationSec: durSec,
        durationLabel: `${mins}:${String(secs).padStart(2, "0")}`,
        thumbnail: playlistCover || "",
        source: "spotify" as const,
        spotifyUrl: normalizedUrl,
        ...meta,
      });
    }

    if (resolved.length === 0) {
      throw new Error("No se pudieron leer las canciones de esta playlist.");
    }

    return {
      playlistInfo: {
        title: playlistTitle,
        cover: playlistCover || resolved.find((r) => r.thumbnail)?.thumbnail || "",
        totalCount: resolved.length,
        importedCount: resolved.length,
        sourceUrl: normalizedUrl,
      },
      results: resolved,
    };
  }

  // Single Track flow
  const oembedRes = await fetch(
    `https://open.spotify.com/oembed?url=${encodeURIComponent(normalizedUrl)}`,
    { signal: AbortSignal.timeout(7000) }
  );

  let trackTitle = "";
  let artistName = "";
  let thumbnail = "";

  if (oembedRes.ok) {
    const oembedData: any = await oembedRes.json();
    trackTitle = oembedData.title || "";
    thumbnail = oembedData.thumbnail_url || "";
  }

  try {
    const pageRes = await fetch(normalizedUrl, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
      },
      signal: AbortSignal.timeout(7000),
    });
    if (pageRes.ok) {
      const html = await pageRes.text();
      const ogTitle = html.match(/<meta property="og:title" content="([^"]+)"/i)?.[1];
      const ogDesc = html.match(/<meta property="og:description" content="([^"]+)"/i)?.[1];
      if (ogTitle) trackTitle = ogTitle;
      if (ogDesc) {
        const parts = ogDesc.split("·").map((s) => s.trim());
        if (parts.length >= 2) {
          artistName = parts[0].replace(/^Listen to .* on Spotify\.\s*/i, "").trim();
        }
      }
      if (!artistName) {
        const titleTag = html.match(/<title>([^<]+)<\/title>/i)?.[1] || "";
        const byMatch = titleTag.match(/by ([^|]+) \| Spotify/i);
        if (byMatch) artistName = byMatch[1].trim();
      }
    }
  } catch {
    // Fallback to oEmbed title
  }

  const searchQuery = [trackTitle, artistName, "audio"].filter(Boolean).join(" ").trim();
  if (!searchQuery) {
    throw new Error("No se pudo leer el enlace de Spotify.");
  }

  const ytMatches = await searchYouTube(searchQuery, 3);
  if (ytMatches.length === 0) {
    throw new Error("No se encontró audio equivalente para esta canción de Spotify.");
  }

  const best = ytMatches[0];
  const finalTitle = trackTitle || best.title;
  const finalArtist = artistName || best.artist;
  const meta = fallbackMusicalMeta(finalTitle, finalArtist);

  return {
    results: [
      {
        ...best,
        title: finalTitle,
        artist: finalArtist,
        thumbnail: thumbnail || best.thumbnail,
        source: "spotify",
        spotifyUrl: normalizedUrl,
        ...meta,
      },
    ],
  };
}

async function generateTextScript(ai: GoogleGenAI, contents: string, schema: any): Promise<any> {
  try {
    const resp = await Promise.race([
      withRetry(() =>
        ai.models.generateContent({
          model: "gemini-4-hydrogen",
          contents,
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: "application/json",
            responseSchema: schema,
          },
        })
      ),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("timeout")), 9000)
      ),
    ]);
    return JSON.parse((resp.text || "{}").trim());
  } catch {
    const fallbackResp = await withRetry(() =>
      ai.models.generateContent({
        model: "gemini-3.1-flash-lite",
        contents,
        config: {
          responseMimeType: "application/json",
          responseSchema: schema,
        },
      })
    );
    return JSON.parse((fallbackResp.text || "{}").trim());
  }
}

const WMO_ES: Record<number, string> = {
  0: "cielo despejado",
  1: "mayormente despejado",
  2: "parcialmente nublado",
  3: "nublado",
  45: "niebla",
  48: "niebla con escarcha",
  51: "llovizna ligera",
  53: "llovizna moderada",
  55: "llovizna intensa",
  61: "lluvia ligera",
  63: "lluvia moderada",
  65: "lluvia fuerte",
  71: "nevada ligera",
  80: "chubascos ligeros",
  95: "tormenta eléctrica",
};

interface CachedRadioContext {
  city: string;
  weatherText: string;
  temperatureC: number | null;
  news: Array<{ headline: string; summary: string }>;
  sources: Array<{ title: string; url: string }>;
  fetchedAt: number;
}

const radioContextCache = new Map<string, CachedRadioContext>();

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'");
}

async function fetchRealWeather(city: string): Promise<{ weatherText: string; temperatureC: number | null }> {
  if (!city.trim()) return { weatherText: "", temperatureC: null };
  try {
    const geoRes = await fetch(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=es`
    );
    if (!geoRes.ok) return { weatherText: "", temperatureC: null };
    const geo: any = await geoRes.json();
    const loc = geo?.results?.[0];
    if (!loc) return { weatherText: "", temperatureC: null };

    const wxRes = await fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${loc.latitude}&longitude=${loc.longitude}&current=temperature_2m,weather_code,wind_speed_10m&timezone=auto`
    );
    if (!wxRes.ok) return { weatherText: "", temperatureC: null };
    const wx: any = await wxRes.json();
    const temp = typeof wx?.current?.temperature_2m === "number" ? Math.round(wx.current.temperature_2m) : null;
    const code = wx?.current?.weather_code;
    const desc = WMO_ES[code] || "condiciones variables";
    const resolvedName = loc.name || city;
    const weatherText = temp !== null ? `${temp}°C y ${desc} en ${resolvedName}` : `${desc} en ${resolvedName}`;
    return { weatherText, temperatureC: temp };
  } catch {
    return { weatherText: "", temperatureC: null };
  }
}

async function fetchGoogleNewsRss(
  city: string,
  topics: string
): Promise<{ news: Array<{ headline: string; summary: string }>; sources: Array<{ title: string; url: string }> }> {
  try {
    const firstTopic = topics.split(",")[0]?.trim() || "música tecnología";
    const queryParts = [firstTopic, city.trim()].filter(Boolean).join(" ");
    const rssUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(queryParts)}&hl=es&gl=ES&ceid=ES:es`;
    const res = await fetch(rssUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; Frecuencia99/1.0)",
      },
    });
    if (!res.ok) return { news: [], sources: [] };
    const xml = await res.text();
    const itemMatches = xml.match(/<item>[\s\S]*?<\/item>/g) || [];
    const news: Array<{ headline: string; summary: string }> = [];
    const sources: Array<{ title: string; url: string }> = [];

    for (const itemXml of itemMatches.slice(0, 4)) {
      const rawTitle = itemXml.match(/<title>([\s\S]*?)<\/title>/)?.[1] || "";
      const rawLink = itemXml.match(/<link>([\s\S]*?)<\/link>/)?.[1] || "";
      const rawPub = itemXml.match(/<pubDate>([\s\S]*?)<\/pubDate>/)?.[1] || "";
      const rawSource = itemXml.match(/<source[^>]*>([\s\S]*?)<\/source>/)?.[1] || "";

      const fullTitle = decodeXmlEntities(rawTitle.replace(/<!\[CDATA\[|\]\]>/g, "").trim());
      const url = decodeXmlEntities(rawLink.trim());
      const publisher = decodeXmlEntities(rawSource.replace(/<!\[CDATA\[|\]\]>/g, "").trim());

      const dashIdx = fullTitle.lastIndexOf(" - ");
      const headline = dashIdx > 0 ? fullTitle.slice(0, dashIdx).trim() : fullTitle;
      const inferredSource = publisher || (dashIdx > 0 ? fullTitle.slice(dashIdx + 3).trim() : "Actualidad");

      let dateShort = "";
      if (rawPub) {
        const parsedDate = new Date(rawPub);
        if (!Number.isNaN(parsedDate.getTime())) {
          dateShort = parsedDate.toLocaleDateString("es-ES", { day: "numeric", month: "short" });
        }
      }

      if (headline) {
        news.push({
          headline,
          summary: dateShort ? `${inferredSource} · ${dateShort}` : inferredSource,
        });
      }
      if (url && !sources.some((s) => s.url === url)) {
        sources.push({
          title: inferredSource || headline,
          url,
        });
      }
      if (news.length >= 3) break;
    }

    return { news, sources };
  } catch {
    return { news: [], sources: [] };
  }
}

async function fetchGroundedNews(
  city: string,
  topics: string
): Promise<{ news: Array<{ headline: string; summary: string }>; sources: Array<{ title: string; url: string }> }> {
  const rssFirst = await fetchGoogleNewsRss(city, topics);
  if (rssFirst.news.length > 0) {
    return rssFirst;
  }

  const ai = getAiClient();
  if (!ai) return { news: [], sources: [] };

  const topicText = topics.trim() || "música, tecnología, cultura";
  const cityText = city.trim() ? `y actualidad relevante para ${city}` : "";
  const prompt = `Busca 3 noticias reales muy recientes y cortas sobre: ${topicText} ${cityText}.
Responde ÚNICAMENTE con un objeto JSON válido (sin texto adicional) con este formato:
{"news":[{"headline":"Titular breve","summary":"Resumen de 1 frase"}]}`;

  try {
    const resp = await Promise.race([
      ai.models.generateContent({
        model: "gemini-4-hydrogen",
        contents: prompt,
        config: {
          tools: [{ googleSearch: {} }],
        },
      }),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), 10000)),
    ]);

    const rawText = (resp.text || "").trim();
    const cleaned = rawText.replace(/^```json\s*/i, "").replace(/```$/i, "").trim();
    const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
    let news: Array<{ headline: string; summary: string }> = [];

    if (jsonMatch) {
      try {
        const parsed = JSON.parse(jsonMatch[0]);
        if (Array.isArray(parsed?.news)) {
          news = parsed.news
            .slice(0, 3)
            .map((n: any) => ({
              headline: String(n.headline || "").trim(),
              summary: String(n.summary || "").trim(),
            }))
            .filter((n: any) => n.headline);
        }
      } catch {
        // ignore
      }
    }

    const chunks = resp.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
    const sources: Array<{ title: string; url: string }> = [];
    for (const c of chunks) {
      const web = c?.web;
      if (web?.uri && !sources.some((s) => s.url === web.uri)) {
        sources.push({
          title: web.title || web.uri,
          url: web.uri,
        });
      }
      if (sources.length >= 4) break;
    }

    return { news, sources };
  } catch {
    return { news: [], sources: [] };
  }
}

async function getOrRefreshRadioContext(city: string, topics: string, forceRefresh = false): Promise<CachedRadioContext> {
  const key = `${city.toLowerCase().trim()}::${topics.toLowerCase().trim()}`;
  const cached = radioContextCache.get(key);
  if (
    !forceRefresh &&
    cached &&
    cached.news.length > 0 &&
    Date.now() - cached.fetchedAt < 10 * 60 * 1000
  ) {
    return cached;
  }
  const [weather, newsData] = await Promise.all([
    fetchRealWeather(city),
    fetchGroundedNews(city, topics),
  ]);
  const entry: CachedRadioContext = {
    city,
    weatherText: weather.weatherText,
    temperatureC: weather.temperatureC,
    news: newsData.news,
    sources: newsData.sources,
    fetchedAt: Date.now(),
  };
  if (entry.news.length > 0) {
    radioContextCache.set(key, entry);
  }
  return entry;
}

// ---------- UNLIMITED ZERO-TOKEN DJ SPEECH & SCRIPT ENGINE (NO GEMINI) ----------

function escapeXmlText(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

interface EdgeVoiceProfile {
  edgeVoice: string;
  pitch: string;
  rate: number;
  gttsLang: string;
}

function resolveEdgeVoiceProfile(
  voiceName: string,
  language: string,
  personalityPrompt = "",
  accentCountry = "neutral"
): EdgeVoiceProfile {
  const isMelancholic = /roto|melanc|trist|soledad|nocturn|lukas|oscuro|vac[ií]o|lluvia/i.test(
    personalityPrompt
  );
  const isUrban = /cocoteo|perreo|martillo|gata|urbano|calle|fiesta|ritmo/i.test(
    personalityPrompt
  );
  const isFemale = ["Kore", "Zephyr", "Elena", "Ava"].includes(voiceName);

  // IMPORTANT: Keep pitch at +0Hz (or at most ±1Hz) so Microsoft Neural voices NEVER get
  // vocoder/Loquendo distortion! Natural rate adjustments (0.93..1.05) + punctuation sound human.
  if (language === "en") {
    switch (voiceName) {
      case "Charon":
      case "Brian":
        return { edgeVoice: "en-US-BrianMultilingualNeural", pitch: "+0Hz", rate: 0.94, gttsLang: "en" };
      case "Kore":
        return { edgeVoice: "en-US-EmmaMultilingualNeural", pitch: "+0Hz", rate: 1.02, gttsLang: "en" };
      case "Puck":
        return { edgeVoice: "en-US-AndrewMultilingualNeural", pitch: "+0Hz", rate: 1.04, gttsLang: "en" };
      case "Tomas":
        return { edgeVoice: "en-US-AndrewMultilingualNeural", pitch: "+0Hz", rate: 1.01, gttsLang: "en" };
      case "Elena":
      case "Zephyr":
      case "Ava":
        return { edgeVoice: "en-US-AvaMultilingualNeural", pitch: "+0Hz", rate: 0.99, gttsLang: "en" };
      case "Andrew":
      case "Fenrir":
      default:
        return { edgeVoice: "en-US-AndrewMultilingualNeural", pitch: "+0Hz", rate: 0.98, gttsLang: "en" };
    }
  }

  // Country-authentic neural voices (zero pitch warping for lifelike warmth!)
  const countryMap: Record<string, { male: string; female: string }> = {
    pr: { male: "es-PR-VictorNeural", female: "es-PR-KarinaNeural" },
    do: { male: "es-DO-EmilioNeural", female: "es-DO-RamonaNeural" },
    co: { male: "es-CO-GonzaloNeural", female: "es-CO-SalomeNeural" },
    mx: { male: "es-MX-JorgeNeural", female: "es-MX-DaliaNeural" },
    ar: { male: "es-AR-TomasNeural", female: "es-AR-ElenaNeural" },
    es: { male: "es-ES-AlvaroNeural", female: "es-ES-XimenaNeural" },
    cl: { male: "es-CL-LorenzoNeural", female: "es-CL-CatalinaNeural" },
    neutral: {
      // Multilingual Dragon-class voices speak ultra-natural fluent Spanish AND pronounce
      // English artist/song names (Radiohead, Slowdive, Cigarettes After Sex) natively!
      male: "en-US-AndrewMultilingualNeural",
      female: "en-US-AvaMultilingualNeural",
    },
  };

  const country = countryMap[accentCountry] || countryMap.neutral;
  let edgeVoice = isFemale ? country.female : country.male;

  if (accentCountry === "neutral") {
    if (voiceName === "Charon" || voiceName === "Brian") {
      edgeVoice = "en-US-BrianMultilingualNeural";
    } else if (voiceName === "Kore" || voiceName === "Elena") {
      edgeVoice = "en-US-EmmaMultilingualNeural";
    } else if (voiceName === "Ava" || voiceName === "Zephyr") {
      edgeVoice = "en-US-AvaMultilingualNeural";
    } else if (voiceName === "Puck" || voiceName === "Andrew" || voiceName === "Fenrir") {
      edgeVoice = "en-US-AndrewMultilingualNeural";
    } else if (voiceName === "Tomas") {
      edgeVoice = "es-AR-TomasNeural";
    }
  }

  let baseRate = 1.0;
  if (voiceName === "Charon" || voiceName === "Brian") {
    baseRate = isMelancholic ? 0.93 : 0.96;
  } else if (voiceName === "Puck") {
    baseRate = isUrban ? 1.05 : 1.03;
  } else if (voiceName === "Kore") {
    baseRate = isUrban ? 1.04 : 1.01;
  } else if (isMelancholic) {
    baseRate = 0.94;
  } else if (isUrban) {
    baseRate = 1.03;
  }

  return {
    edgeVoice,
    pitch: "+0Hz",
    rate: baseRate,
    gttsLang: "es-419",
  };
}

async function synthesizeEdgeMp3(text: string, profile: EdgeVoiceProfile): Promise<Buffer> {
  const tts = new MsEdgeTTS({ connectionTimeoutMs: 8000, synthesisTimeoutMs: 20000 });
  try {
    await tts.setMetadata(profile.edgeVoice, OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3);
    const { audioStream } = tts.toStream(escapeXmlText(text), {
      pitch: profile.pitch,
      rate: profile.rate,
    });
    const chunks: Buffer[] = [];
    await new Promise<void>((resolve, reject) => {
      audioStream.on("data", (c: Buffer) => chunks.push(Buffer.from(c)));
      audioStream.on("end", () => resolve());
      audioStream.on("error", (err: Error) => reject(err));
    });
    const out = Buffer.concat(chunks);
    if (out.length < 100) {
      throw new Error("Audio vacío recibido de Edge TTS");
    }
    return out;
  } finally {
    try {
      tts.close();
    } catch {
      // ignore
    }
  }
}

function splitTextForGtts(text: string, maxLen = 175): string[] {
  const sentences = text.split(/(?<=[.!?])\s+/).filter(Boolean);
  const parts: string[] = [];
  let cur = "";
  for (const s of sentences) {
    if ((cur + " " + s).trim().length <= maxLen) {
      cur = (cur + " " + s).trim();
    } else {
      if (cur) parts.push(cur);
      cur = s.slice(0, maxLen);
    }
  }
  if (cur) parts.push(cur);
  return parts.length > 0 ? parts : [text.slice(0, maxLen)];
}

async function synthesizeGttsFallbackMp3(text: string, lang: string): Promise<Buffer> {
  const chunks = splitTextForGtts(text);
  const buffers: Buffer[] = [];
  for (const chunk of chunks) {
    const url = `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${encodeURIComponent(
      lang
    )}&q=${encodeURIComponent(chunk)}`;
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0" },
    });
    if (!res.ok) throw new Error(`Fallback TTS error (${res.status})`);
    buffers.push(Buffer.from(await res.arrayBuffer()));
  }
  return Buffer.concat(buffers);
}

/**
 * Synthesize each host turn as ONE fluid, unbroken neural speech pass at native pitch (+0Hz)
 * so intonation, breathing, and emotional flow sound natural instead of chopped/robotic.
 */
async function synthesizeDramaticNeuralSegments(
  text: string,
  voiceName: string,
  language: string,
  personalityPrompt = "",
  accentCountry = "neutral",
  pauseAfterMs = 0
): Promise<Array<{ audioBase64: string; mimeType: string; pauseAfterMs?: number }>> {
  const baseProfile = resolveEdgeVoiceProfile(voiceName, language, personalityPrompt, accentCountry);
  const cleanedText = text.replace(/\s+/g, " ").trim();
  if (!cleanedText) return [];

  try {
    const mp3 = await synthesizeEdgeMp3(cleanedText, baseProfile);
    return [
      {
        audioBase64: mp3.toString("base64"),
        mimeType: "audio/mpeg",
        pauseAfterMs,
      },
    ];
  } catch (edgeErr) {
    console.warn("[EdgeTTS fallback -> gTTS]", (edgeErr as Error)?.message);
    const mp3 = await synthesizeGttsFallbackMp3(cleanedText, baseProfile.gttsLang);
    return [{ audioBase64: mp3.toString("base64"), mimeType: "audio/mpeg", pauseAfterMs }];
  }
}

async function synthesizeUnlimitedVoice(
  text: string,
  voiceName: string,
  language: string,
  personalityPrompt = "",
  accentCountry = "neutral"
): Promise<{ audioBase64: string; mimeType: string }> {
  const segs = await synthesizeDramaticNeuralSegments(
    text,
    voiceName,
    language,
    personalityPrompt,
    accentCountry
  );
  return { audioBase64: segs[0].audioBase64, mimeType: segs[0].mimeType };
}

// ---------- REAL SONG TRIVIA CACHE (iTunes metadata + Wikipedia summary, zero API keys!) ----------
interface SongTriviaInfo {
  factEs: string;
  factEn: string;
  fetchedAt: number;
}

const songTriviaCache = new Map<string, SongTriviaInfo>();

async function fetchSongRealTrivia(title: string, artist: string): Promise<SongTriviaInfo> {
  const cleanTitle = title.replace(/\([^)]*\)|\[[^\]]*\]/g, "").trim() || title;
  const cleanArtist = artist.replace(/\s*-\s*Topic$/i, "").split(/,|feat\.|ft\./i)[0].trim() || artist;
  const cacheKey = `${cleanArtist.toLowerCase()}::${cleanTitle.toLowerCase()}`;
  const cached = songTriviaCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < 6 * 60 * 60 * 1000) {
    return cached;
  }

  let factEs = "";
  let factEn = "";

  try {
    const itRes = await fetch(
      `https://itunes.apple.com/search?term=${encodeURIComponent(`${cleanArtist} ${cleanTitle}`)}&entity=song&limit=8`,
      { signal: AbortSignal.timeout(1600) }
    );
    if (itRes.ok) {
      const itJson: any = await itRes.json();
      const norm = (s: string) =>
        s
          .toLowerCase()
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .replace(/[^a-z0-9\s]/g, " ")
          .replace(/\s+/g, " ")
          .trim();
      const wantArtist = norm(cleanArtist);
      const wantTitle = norm(cleanTitle);
      const wantTitleWords = wantTitle.split(" ").filter((w) => w.length >= 2);
      const hit = (itJson?.results || []).find((r: any) => {
        const gotArtist = norm(String(r.artistName || ""));
        const gotTitle = norm(String(r.trackName || ""));
        if (!gotArtist || !gotTitle) return false;
        const artistOk =
          gotArtist.includes(wantArtist) ||
          wantArtist.includes(gotArtist) ||
          wantArtist
            .split(" ")
            .filter((w) => w.length >= 3)
            .some((w) => gotArtist.includes(w));
        const titleOk =
          gotTitle.includes(wantTitle) ||
          wantTitle.includes(gotTitle) ||
          (wantTitleWords.length > 0 && wantTitleWords.every((w) => gotTitle.includes(w)));
        const isSpamCover =
          /\b(karaoke|tribute|cover|made famous|8-bit|lullaby)\b/i.test(
            `${r.artistName || ""} ${r.trackName || ""} ${r.collectionName || ""}`
          ) && !/\b(remix|cover)\b/i.test(cleanTitle);
        return artistOk && titleOk && !isSpamCover;
      });
      if (hit) {
        const year = hit.releaseDate ? String(hit.releaseDate).slice(0, 4) : "";
        const album = String(hit.collectionName || "").replace(/\s*-\s*(Single|EP)$/i, "").trim();
        const genre = String(hit.primaryGenreName || "").trim();
        if (year && album && album.toLowerCase() !== cleanTitle.toLowerCase()) {
          factEs = `Dato del tema: salió en ${year} dentro del álbum "${album}"${genre ? ` (${genre})` : ""}.`;
          factEn = `Track note: released in ${year} on the album "${album}".`;
        } else if (year) {
          factEs = `Curiosidad: ${cleanArtist} lanzó este tema en ${year}${genre ? ` dentro de su catálogo ${genre}` : ""}.`;
          factEn = `Fun fact: ${cleanArtist} dropped this track back in ${year}.`;
        }
      }
    }
  } catch {
    // ignore iTunes timeout
  }

  if (!factEs && cleanArtist && cleanArtist.toLowerCase() !== "artista") {
    try {
      const wikiRes = await fetch(
        `https://es.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(cleanArtist.replace(/\s+/g, "_"))}`,
        { signal: AbortSignal.timeout(1400) }
      );
      if (wikiRes.ok) {
        const wiki: any = await wikiRes.json();
        const firstSentence = String(wiki?.extract || "").split(/(?<=[.!?])\s+/)[0]?.trim();
        if (firstSentence && firstSentence.length > 25 && firstSentence.length < 185) {
          factEs = `Sobre ${cleanArtist}: ${firstSentence}`;
        }
      }
    } catch {
      // ignore wiki miss
    }
  }

  const out: SongTriviaInfo = { factEs, factEn, fetchedAt: Date.now() };
  songTriviaCache.set(cacheKey, out);
  return out;
}

let djVariationCounter = 0;

function pickRotated<T>(items: T[], offset = 0): T {
  djVariationCounter = (djVariationCounter + 1) % 100000;
  return items[(djVariationCounter + offset) % items.length];
}

function getTimePeriodEs(localTime?: string): string {
  const hour = Number((localTime || "").split(":")[0]);
  if (Number.isNaN(hour)) return "la noche";
  if (hour >= 5 && hour < 12) return "la mañana";
  if (hour >= 12 && hour < 19) return "la tarde";
  if (hour >= 19) return "la noche";
  return "la madrugada";
}

function detectDjArchetype(djName: string, personalityPrompt: string): "melancholic" | "urban" | "indie" | "warm" {
  const text = `${djName} ${personalityPrompt}`.toLowerCase();
  if (/lukas|roto|melanc|trist|soledad|cicatriz|oscuro|vacio|vacío|duelo/.test(text)) {
    return "melancholic";
  }
  if (/cocoteo|martillo|gata|perreo|reguet|bachata|urbano|fiesta|marquesina/.test(text)) {
    return "urban";
  }
  if (/valeria|indie|curador|cultural|alternativ|historia|banda/.test(text)) {
    return "indie";
  }
  return "warm";
}

function buildDailyTipEs(
  localTime?: string,
  weatherText?: string,
  archetype: "melancholic" | "urban" | "indie" | "warm" = "warm"
): string {
  const hour = Number((localTime || "").split(":")[0]);
  const wxLower = String(weatherText || "").toLowerCase();

  if (/lluv|chubasc|torment|lloviz/.test(wxLower)) {
    return pickRotated([
      "Tip para hoy: si sales ahora, lleva paraguas o algo impermeable porque la lluvia anda cerca.",
      "Consejo rápido del día: con este cielo húmedo, tómate un minuto extra en la calle y cuida el calzado.",
    ]);
  }
  if (/calor|despejad|solead/.test(wxLower) || /\b(2[6-9]|3\d)°c\b/i.test(wxLower)) {
    return pickRotated([
      "Tip del día: hidrátate bien hoy y busca sombra si vas a caminar bajo este clima.",
      "Dato útil para tu día: ten una botella de agua fresca a mano para mantener la energía arriba.",
    ]);
  }

  if (!Number.isNaN(hour) && hour >= 5 && hour < 12) {
    return pickRotated([
      "Tip útil para arrancar el día: tómate un vaso de agua antes del primer café y abre la ventana para que te dé luz natural.",
      "Consejo de mañana: haz primero esa tarea que más pospones y te quitas el peso de todo el día.",
      "Dato práctico: estira cuello y hombros treinta segundos ahora mismo, tu espalda te lo va a agradecer.",
    ]);
  }
  if (!Number.isNaN(hour) && hour >= 12 && hour < 19) {
    return pickRotated([
      "Tip de la tarde: aplica la regla veinte-veinte-veinte, cada veinte minutos descansa la vista mirando algo lejano.",
      "Consejo para seguir con pila: una caminata corta de diez minutos despeja más la mente que otro café.",
      "Dato útil del día: revisa tu postura frente a la pantalla y suelta un poco los hombros.",
    ]);
  }

  if (archetype === "melancholic") {
    return pickRotated([
      "Consejo para esta noche: baja el brillo de las pantallas si ya vas a descansar, la mente necesita silencio visual.",
      "Algo que ayuda de madrugada: deja lista una nota con lo que quieres soltar hoy y mañana pesará menos.",
      "Recordatorio breve: toma un poco de agua antes de dormir y respira hondo cuatro segundos.",
    ]);
  }

  return pickRotated([
    "Tip práctico para cerrar el día: deja listas desde hoy las llaves, ropa o cargador para empezar mañana sin prisas.",
    "Consejo nocturno: pon el teléfono lejos de la cama media hora antes de dormir para descansar de verdad.",
    "Dato útil: un vaso de agua y cinco minutos sin notificaciones cambian por completo cómo duermes hoy.",
  ]);
}

function buildDailyTipEn(localTime?: string): string {
  const hour = Number((localTime || "").split(":")[0]);
  if (!Number.isNaN(hour) && hour >= 5 && hour < 12) {
    return pickRotated([
      "Quick morning tip: drink a full glass of water before coffee and get five minutes of natural light.",
      "Daily reminder: knock out one small task early so the rest of the day flows lighter.",
    ]);
  }
  if (!Number.isNaN(hour) && hour >= 12 && hour < 19) {
    return pickRotated([
      "Afternoon reset tip: step away from your screen for two minutes and relax your shoulders.",
      "Handy tip: grab some water right now — even mild dehydration drains focus fast.",
    ]);
  }
  return pickRotated([
    "Tonight's reminder: dim your screens before bed and set tomorrow's essentials out tonight.",
    "Late-night tip: take three slow deep breaths and give your mind permission to unwind.",
  ]);
}

function buildContextClauseEs(
  djConfig: any,
  realContext: any,
  archetype: "melancholic" | "urban" | "indie" | "warm",
  songTriviaFact = ""
): string {
  const options: string[] = [];
  const timeStr = djConfig?.includeTime !== false ? realContext?.localTime : "";
  const wxStr = djConfig?.includeWeather !== false ? realContext?.weatherText : "";
  const listener = realContext?.listenerName ? String(realContext.listenerName).trim() : "";
  const memory = realContext?.djMemoryNotes ? String(realContext.djMemoryNotes).trim() : "";
  const newsArr: Array<{ headline: string }> =
    djConfig?.includeNews !== false && Array.isArray(realContext?.news) ? realContext.news : [];

  if (songTriviaFact) {
    options.push(songTriviaFact, songTriviaFact);
  }

  if (newsArr.length > 0) {
    const headline = newsArr[djVariationCounter % newsArr.length]?.headline;
    if (headline) {
      options.push(`En noticias de hoy: ${headline}.`, `Por cierto, hoy suena fuerte esto en las noticias: ${headline}.`);
    }
  }

  const dailyTip = buildDailyTipEs(timeStr, wxStr, archetype);
  if (dailyTip) {
    options.push(dailyTip);
  }

  if (timeStr && wxStr) {
    if (archetype === "melancholic") {
      options.push(
        `Son las ${timeStr} y afuera hace ${wxStr}.`,
        `El reloj marca las ${timeStr}, con ${wxStr} acompañando la noche.`
      );
    } else {
      options.push(
        `Son las ${timeStr} en directo y afuera tenemos ${wxStr}.`,
        `Marcando las ${timeStr} con ${wxStr} ahora mismo.`
      );
    }
  } else if (timeStr) {
    options.push(
      archetype === "melancholic"
        ? `Las ${timeStr} en punto... otra hora que pesa menos con música.`
        : `Son las ${timeStr} y seguimos en directo contigo.`
    );
  } else if (wxStr) {
    options.push(
      archetype === "melancholic"
        ? `Afuera se siente ${wxStr}, ideal para bajar la luz.`
        : `Afuera tenemos ${wxStr}, ponte cómodo.`
    );
  }

  if (listener && djVariationCounter % 3 === 0) {
    options.push(
      archetype === "melancholic"
        ? `Si sigues despierto, ${listener}, no estás solo en esta frecuencia.`
        : `Un saludo especial para ti, ${listener}, gracias por estar al aire.`
    );
  }

  if (memory && djVariationCounter % 4 === 0) {
    const cleanMem = memory.replace(/\.+$/, "");
    options.push(`Me acuerdo de lo que comentabas: ${cleanMem}.`);
  }

  if (options.length === 0) return "";
  return pickRotated(options);
}

function buildUnlimitedDjScript(params: {
  djConfig: any;
  nextTrack: { title: string; artist: string };
  prevTrack?: { title: string; artist: string };
  mode: "welcome" | "intro" | "manual";
  realContext?: any;
  songTrivia?: SongTriviaInfo;
}): { transcript: string; lines: Array<{ speaker: string; text: string }> } {
  const { djConfig, nextTrack, prevTrack, mode, realContext, songTrivia } = params;
  const format = djConfig?.format === "duo" ? "duo" : "solo";
  const stationName = String(djConfig?.stationName || "Wavly FM").trim();
  const djName = String(djConfig?.djName || "Locutor").trim();
  const coHostName = String(djConfig?.coHostName || "Sofía").trim();
  const accentCountry = String(djConfig?.accentCountry || "neutral");
  const personalityPrompt = String(djConfig?.personalityPrompt || "").trim();
  const isEn = djConfig?.language === "en";
  const includeBanter = djConfig?.includeRandomBanter !== false;
  const archetype = detectDjArchetype(`${stationName} ${djName} ${coHostName}`, personalityPrompt);

  const regionalFlavor = (country: string) => {
    switch (country) {
      case "pr":
        return {
          greet: pickRotated([
            "¡Wepa, mi corillo! ¡Aquí Cocoteo activo!",
            "¡Dímelo, mi gente! ¡Cabina prendía!",
            "¡Saludos desde la cabina, esto no para!",
          ]),
          hype: pickRotated([
            "¡Esto va sin miedo y pa' encima!",
            "¡Sube el bajo que se formó el perreo!",
            "¡Palo tras palo sin bajarle!",
            "¡Sube el volumen en el carro que viene fuego!",
          ]),
        };
      case "do":
        return {
          greet: pickRotated(["¡Qué lo qué, mi gente!", "¡Buenas vibras pa' ti!", "¡Saludos con el corazón!"]),
          hype: pickRotated(["¡Para sentirlo hasta el alma!", "¡Con todo el sentimiento!"]),
        };
      case "ar":
        return {
          greet: pickRotated(["¿Cómo andás? Acá seguimos.", "¡Qué noche espectacular!"]),
          hype: pickRotated(["¡Subile el volumen que arranca!", "¡Tema ideal para esta hora!"]),
        };
      case "mx":
        return {
          greet: pickRotated(["¡Qué tal banda, bienvenidos!", "¡Saludos a toda la gente!"]),
          hype: pickRotated(["¡Súbele sin pena que viene bueno!", "¡Puro ritmo pa' disfrutar!"]),
        };
      case "co":
        return {
          greet: pickRotated(["¡Qué más pues, mi gente!", "¡Bienvenidos con toda la energía!"]),
          hype: pickRotated(["¡Qué temazo el que viene ahora!", "¡Pa' que lo disfrutes al máximo!"]),
        };
      default:
        return {
          greet: pickRotated(["¡Bienvenidos en directo!", "¡Qué gusto acompañarte!"]),
          hype: pickRotated(["¡Sube el volumen que esto arranca!", "¡Seguimos con buena música!"]),
        };
    }
  };
  const flavor = regionalFlavor(accentCountry);

  if (format === "duo") {
    if (isEn) {
      const wx = realContext?.weatherText ? `It's ${realContext.weatherText} outside.` : "";
      const tm = realContext?.localTime ? `Right at ${realContext.localTime}.` : "";
      const extraEn = songTrivia?.factEn || buildDailyTipEn(realContext?.localTime);
      const lines =
        mode === "welcome"
          ? [
              { speaker: djName, text: `Welcome to ${stationName}! I'm ${djName}, kicking things off right now. ${tm} ${extraEn}`.trim() },
              { speaker: coHostName, text: `And I'm ${coHostName}! ${wx} Up first, ${nextTrack.title} by ${nextTrack.artist}.`.trim() },
            ]
          : [
              {
                speaker: djName,
                text: prevTrack
                  ? `That was ${prevTrack.title} by ${prevTrack.artist} on ${stationName}. ${extraEn}`.trim()
                  : `You're locked into ${stationName}. ${tm} ${extraEn}`.trim(),
              },
              {
                speaker: coHostName,
                text: `Turn it up, because coming right up is ${nextTrack.title} by ${nextTrack.artist}.`,
              },
            ];
      return {
        lines,
        transcript: lines.map((l) => `${l.speaker}: ${l.text}`).join("\n"),
      };
    }

    const ctxLine = includeBanter
      ? buildContextClauseEs(djConfig, realContext, archetype, songTrivia?.factEs || "")
      : "";
    const isUrbanDuo = archetype === "urban" || accentCountry === "pr";
    const lines =
      mode === "welcome"
        ? isUrbanDuo
          ? [
              {
                speaker: djName,
                text: `${flavor.greet} ¡Estás escuchando ${stationName}, con ${djName} y ${coHostName} desde la cabina! ${ctxLine}`.trim(),
              },
              {
                speaker: coHostName,
                text: `¡Así mismo! ¡Aquí ${coHostName} mandando en la frecuencia! ${flavor.hype} Arrancamos duro con ${nextTrack.title} de ${nextTrack.artist}!`,
              },
            ]
          : [
              {
                speaker: djName,
                text: `Bienvenidos a ${stationName}. Aquí ${djName} arrancando la transmisión contigo. ${ctxLine}`.trim(),
              },
              {
                speaker: coHostName,
                text: `Y yo soy ${coHostName}, listos para abrir la sesión con ${nextTrack.title} de ${nextTrack.artist}.`,
              },
            ]
        : isUrbanDuo
        ? [
            {
              speaker: djName,
              text: prevTrack
                ? pickRotated([
                    `¡Oye, qué palo fue ${prevTrack.title} de ${prevTrack.artist} en ${stationName}! ${ctxLine}`.trim(),
                    `¡Uff, eso fue ${prevTrack.title} de ${prevTrack.artist}! ¡Seguimos con ${djName} y ${coHostName}! ${ctxLine}`.trim(),
                  ])
                : `${flavor.greet} ¡Seguimos encendidos en ${stationName}! ${ctxLine}`.trim(),
            },
            {
              speaker: coHostName,
              text: pickRotated([
                `¡No le bajes ni un poquito! ${flavor.hype} ¡Ahora entra ${nextTrack.title} de ${nextTrack.artist}!`,
                `¡Súbele al equipo que ${stationName} no frena! Viene ${nextTrack.title} de ${nextTrack.artist}!`,
              ]),
            },
          ]
        : [
            {
              speaker: djName,
              text: prevTrack
                ? `Acaba de sonar ${prevTrack.title} de ${prevTrack.artist}. ${ctxLine}`.trim()
                : `Seguimos en directo por ${stationName}. ${ctxLine}`.trim(),
            },
            {
              speaker: coHostName,
              text: `Sube el volumen, ahora entra ${nextTrack.title} de ${nextTrack.artist}.`,
            },
          ];

    return {
      lines,
      transcript: lines.map((l) => `${l.speaker}: ${l.text}`).join("\n"),
    };
  }

  // SOLO HOST
  if (isEn) {
    const timePart = djConfig?.includeTime !== false && realContext?.localTime ? `It's ${realContext.localTime}. ` : "";
    const wxPart = djConfig?.includeWeather !== false && realContext?.weatherText ? `Outside it's ${realContext.weatherText}. ` : "";
    const extraEn = songTrivia?.factEn || buildDailyTipEn(realContext?.localTime);
    const text =
      mode === "welcome"
        ? `${timePart}Welcome to ${stationName}, this is ${djName}. ${wxPart}${extraEn} Let's start with ${nextTrack.title} by ${nextTrack.artist}.`
        : archetype === "melancholic"
        ? `${timePart}${prevTrack ? `That was ${prevTrack.title} by ${prevTrack.artist}. ` : ""}${extraEn} Still awake out there? Here's ${nextTrack.title} by ${nextTrack.artist}.`
        : `${timePart}${prevTrack ? `Just heard ${prevTrack.title} by ${prevTrack.artist}. ` : ""}${wxPart}${extraEn} Up next on ${stationName}: ${nextTrack.title} by ${nextTrack.artist}.`;

    return {
      lines: [{ speaker: djName, text: text.replace(/\s+/g, " ").trim() }],
      transcript: text.replace(/\s+/g, " ").trim(),
    };
  }

  const period = getTimePeriodEs(realContext?.localTime);
  const ctxClause = includeBanter
    ? buildContextClauseEs(djConfig, realContext, archetype, songTrivia?.factEs || "")
    : "";
  const listenerPrefix = realContext?.listenerName ? `${realContext.listenerName}, ` : "";

  let chosen = "";

  if (mode === "welcome") {
    if (archetype === "melancholic") {
      chosen = pickRotated([
        `Buenas noches... aquí ${djName} en ${stationName}. ${ctxClause} Si la cabeza no te deja descansar, quédate un rato conmigo. Empezamos con ${nextTrack.title}, de ${nextTrack.artist}.`,
        `Bienvenido a ${stationName}. Soy ${djName}. ${ctxClause} Hay noches que pesan demasiado para pasarlas en silencio... así que arrancamos con ${nextTrack.title} de ${nextTrack.artist}.`,
        `Abriendo micrófonos en ${stationName}, te habla ${djName}. ${ctxClause} Qué bueno tenerte del otro lado en ${period}. Esto empieza con ${nextTrack.title}, de ${nextTrack.artist}.`,
      ]);
    } else if (archetype === "indie") {
      chosen = pickRotated([
        `Hola y bienvenido a ${stationName}, te acompaña ${djName}. ${ctxClause} Abrimos esta selección musical con ${nextTrack.title} de ${nextTrack.artist}.`,
        `Arrancamos la emisión en ${stationName}. Soy ${djName} y ${ctxClause ? ctxClause + " " : ""}hoy empezamos fuerte con ${nextTrack.title} de ${nextTrack.artist}.`,
      ]);
    } else {
      chosen = pickRotated([
        `¡Qué tal ${listenerPrefix}bienvenidos a ${stationName}! Aquí ${djName} acompañándote en directo. ${ctxClause} Empezamos la sesión con ${nextTrack.title} de ${nextTrack.artist}.`,
        `Arranca la música en ${stationName}, te habla ${djName}. ${ctxClause} Sube el volumen, vamos con ${nextTrack.title} de ${nextTrack.artist}.`,
      ]);
    }
  } else if (mode === "manual") {
    if (archetype === "melancholic") {
      chosen = pickRotated([
        `Aquí ${djName} en ${stationName}. ${ctxClause} A veces una canción entiende mejor lo que sientes que cualquier palabra. Estás escuchando ${nextTrack.title} de ${nextTrack.artist}.`,
        `Un respiro en medio de ${period}... soy ${djName}. ${ctxClause} Quédate con nosotros mientras suena ${nextTrack.title}, de ${nextTrack.artist}.`,
      ]);
    } else {
      chosen = pickRotated([
        `Estás en sintonía de ${stationName}, te habla ${djName}. ${ctxClause} Ahora mismo suena ${nextTrack.title} de ${nextTrack.artist}.`,
        `Seguimos en vivo por ${stationName}. ${ctxClause} Disfruta de ${nextTrack.title} de ${nextTrack.artist}, aquí seguimos contigo.`,
      ]);
    }
  } else {
    const prevMention = prevTrack
      ? pickRotated([
          `Acaba de sonar ${prevTrack.title} de ${prevTrack.artist}.`,
          `Dejamos atrás ${prevTrack.title} de ${prevTrack.artist}.`,
          `Eso fue ${prevTrack.title}, de ${prevTrack.artist}.`,
        ])
      : `Seguimos al aire en ${stationName}.`;

    if (archetype === "melancholic") {
      chosen = pickRotated([
        `${prevMention} Aquí ${djName} en ${stationName}. ${ctxClause} Hay heridas que no hacen ruido, solo piden una buena canción. Ahora viene ${nextTrack.title}, de ${nextTrack.artist}.`,
        `${prevMention} ${ctxClause} A veces la madrugada se vuelve un espejo... pero no estás solo. Te dejo con ${nextTrack.title}, de ${nextTrack.artist}.`,
        `Soy ${djName}. ${prevMention} ${ctxClause} Baja las luces y deja que entre ${nextTrack.title} de ${nextTrack.artist}.`,
        `${prevMention} En ${stationName} no prometemos arreglar la noche, solo acompañarte en ella. Sigue ${nextTrack.title}, de ${nextTrack.artist}.`,
      ]);
    } else if (archetype === "indie") {
      chosen = pickRotated([
        `${prevMention} Estás escuchando ${stationName} con ${djName}. ${ctxClause} Seguimos hilando sonidos con ${nextTrack.title}, de ${nextTrack.artist}.`,
        `${prevMention} ${ctxClause} La mezcla continúa sin pausas; ahora llega ${nextTrack.title} de ${nextTrack.artist}.`,
      ]);
    } else {
      chosen = pickRotated([
        `${prevMention} Aquí ${djName} en ${stationName}. ${ctxClause} Seguimos con ${nextTrack.title} de ${nextTrack.artist}.`,
        `${prevMention} ${ctxClause} No te separes de la frecuencia porque ahora entra ${nextTrack.title} de ${nextTrack.artist}.`,
        `Seguimos en ${stationName}. ${prevMention} ${ctxClause} Esto continúa con ${nextTrack.title} de ${nextTrack.artist}.`,
      ]);
    }
  }

  const finalScript = chosen.replace(/\s+/g, " ").trim();
  return {
    lines: [{ speaker: djName, text: finalScript }],
    transcript: finalScript,
  };
}

function normalizeTrackKey(title: string, artist = ""): string {
  const clean = (s: string) =>
    s
      .toLowerCase()
      .replace(/\([^)]*\)|\[[^\]]*\]/g, "")
      .replace(/\b(official|audio|video|lyrics|letra|hd|4k|remastered)\b/gi, "")
      .replace(/[^a-z0-9áéíóúñü]/gi, "")
      .trim();
  return artist ? `${clean(title)}::${clean(artist)}` : clean(title);
}

function shuffleArray<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

const VIBE_EXPANSION_POOLS: Array<{ match: RegExp; queries: string[] }> = [
  {
    match: /reguet|perreo|cocoteo|bad bunny|feid|daddy yankee|rauw|karol|leka|urbano/i,
    queries: [
      "Feid",
      "Mora",
      "Myke Towers",
      "Eladio Carrion",
      "Rauw Alejandro",
      "Young Miko",
      "Jhayco",
      "Tainy",
      "Plan B reggaeton",
      "Tego Calderon",
      "Wisin y Yandel",
      "Quevedo",
      "Chencho Corleone",
      "De La Ghetto",
    ],
  },
  {
    match: /bachata|romeo|aventura|prince royce|juan luis|salsa|latina/i,
    queries: [
      "Romeo Santos",
      "Aventura bachata",
      "Prince Royce",
      "Frank Reyes",
      "Zacarias Ferreira",
      "Anthony Santos",
      "Juan Luis Guerra",
      "Domenic Marte",
      "Luis Vargas",
      "Toby Love",
      "Marc Anthony",
    ],
  },
  {
    match: /melanc|roto|radiohead|slowdive|cigarettes|mazzy|joji|shoegaze|alt rock/i,
    queries: [
      "Cigarettes After Sex",
      "Slowdive",
      "Beach House",
      "Mazzy Star",
      "Radiohead",
      "Thom Yorke",
      "Jeff Buckley",
      "Deftones acoustic",
      "The Smiths",
      "Elliott Smith",
      "Portishead",
      "Interpol",
    ],
  },
  {
    match: /synthwave|neon|neón|kavinsky|midnight|daft punk|timecop|retro 80/i,
    queries: [
      "Kavinsky",
      "The Midnight",
      "Timecop1983",
      "FM-84",
      "Gunship synthwave",
      "M83",
      "Chromatics",
      "College synthwave",
      "Carpenter Brut",
      "Perturbator",
      "Daft Punk",
    ],
  },
  {
    match: /rock en tu idioma|rock latino|cerati|soda stereo|caifanes|zoe|zoé|enanitos/i,
    queries: [
      "Gustavo Cerati",
      "Soda Stereo",
      "Zoe rock",
      "Caifanes",
      "Cafe Tacvba",
      "Babasónicos",
      "Enanitos Verdes",
      "Fobia rock",
      "Siddhartha",
      "Leon Larregui",
      "Los Bunkers",
    ],
  },
  {
    match: /house|club|disclosure|fred again|bicep|jamie xx|rufus|electronic/i,
    queries: [
      "Disclosure",
      "Fred again",
      "Bicep",
      "RUFUS DU SOL",
      "Jamie xx",
      "Kaytranada",
      "Caribou",
      "Four Tet",
      "Peggy Gou",
      "Overmono",
    ],
  },
  {
    match: /indie|arctic monkeys|strokes|tame impala|interpol|foster/i,
    queries: [
      "Arctic Monkeys",
      "The Strokes",
      "Tame Impala",
      "Phoenix",
      "Two Door Cinema Club",
      "MGMT",
      "Cage The Elephant",
      "Franz Ferdinand",
      "Vampire Weekend",
      "Metronomy",
    ],
  },
  {
    match: /lo-?fi|lluvia|chill|nujabes|men i trust|khruangbin|mac demarco/i,
    queries: [
      "Men I Trust",
      "Khruangbin",
      "Mac DeMarco",
      "Nujabes",
      "Clairo",
      "Crumb band",
      "Toro y Moi",
      "Homeshake",
      "Lofi hip hop",
      "Mild High Club",
    ],
  },
];

function buildDiverseDiscoveryQueries(baseQuery: string, seedHints: string[] = []): string[] {
  const combined = `${baseQuery} ${seedHints.join(" ")}`.trim();
  const poolQueries: string[] = [];

  for (const pool of VIBE_EXPANSION_POOLS) {
    if (pool.match.test(combined)) {
      poolQueries.push(...pool.queries);
    }
  }

  // Extract artist names from seed hints if provided
  for (const hint of seedHints) {
    const artistPart = String(hint).split(" - ")[0]?.trim();
    if (artistPart && !poolQueries.includes(artistPart)) {
      poolQueries.push(artistPart);
    }
  }

  if (baseQuery.trim()) {
    poolQueries.push(baseQuery.trim());
  }

  if (poolQueries.length === 0) {
    poolQueries.push("top music hits", "indie pop", "latin urban", "rock alternativo");
  }

  return shuffleArray(Array.from(new Set(poolQueries))).slice(0, 6);
}

// Curated multi-query discovery via iTunes Search + YouTube audio matching (zero Gemini tokens, never repeats!)
async function discoverSongsWithoutGemini(
  query: string,
  count: number,
  excludeTitles: string[] = [],
  seedHints: string[] = []
): Promise<Array<{ title: string; artist: string }>> {
  const excludedTitleArtist = new Set<string>();
  const excludedTitleOnly = new Set<string>();

  for (const ex of excludeTitles) {
    const raw = String(ex || "").trim();
    if (!raw) continue;
    const parts = raw.split(/\s+-\s+|\s+·\s+/);
    if (parts.length >= 2) {
      excludedTitleArtist.add(normalizeTrackKey(parts[0], parts[1]));
      excludedTitleArtist.add(normalizeTrackKey(parts[1], parts[0]));
      excludedTitleOnly.add(normalizeTrackKey(parts[0]));
      excludedTitleOnly.add(normalizeTrackKey(parts[1]));
    } else {
      excludedTitleOnly.add(normalizeTrackKey(raw));
    }
  }

  const queriesToRun = buildDiverseDiscoveryQueries(query, seedHints);
  const candidates: Array<{ title: string; artist: string }> = [];

  await Promise.all(
    queriesToRun.slice(0, 4).map(async (q) => {
      try {
        const itRes = await fetch(
          `https://itunes.apple.com/search?term=${encodeURIComponent(q)}&entity=song&limit=35`,
          { signal: AbortSignal.timeout(4500) }
        );
        if (itRes.ok) {
          const itJson: any = await itRes.json();
          for (const item of shuffleArray<any>(itJson?.results || [])) {
            const title = String(item.trackName || "").trim();
            const artist = String(item.artistName || "").trim();
            if (!title || !artist) continue;
            const normPair = normalizeTrackKey(title, artist);
            const normTitle = normalizeTrackKey(title);
            if (!normTitle || excludedTitleArtist.has(normPair) || excludedTitleOnly.has(normTitle)) {
              continue;
            }
            if (candidates.some((s) => normalizeTrackKey(s.title) === normTitle)) continue;
            candidates.push({ title, artist });
          }
        }
      } catch {
        // continue
      }
    })
  );

  const songs: Array<{ title: string; artist: string }> = shuffleArray(candidates).slice(0, count);

  if (songs.length < count) {
    const ytFallback = await searchYouTube(`${queriesToRun[0] || query} music`, count + 8);
    for (const y of shuffleArray(ytFallback)) {
      const normTitle = normalizeTrackKey(y.title);
      if (!normTitle || excludedTitleOnly.has(normTitle)) continue;
      if (songs.some((s) => normalizeTrackKey(s.title) === normTitle)) continue;
      songs.push({ title: y.title, artist: y.artist });
      if (songs.length >= count) break;
    }
  }

  return songs;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "4mb" }));

  // Live weather & real grounded news context
  app.get("/api/radio/context", async (req, res) => {
    try {
      const city = String(req.query.city || "Madrid").trim();
      const topics = String(req.query.topics || "música, tecnología, cultura").trim();
      const refresh = req.query.refresh === "1";
      const data = await getOrRefreshRadioContext(city, topics, refresh);
      res.json(data);
    } catch (error: any) {
      res.status(500).json({ error: error?.message || "No se pudo obtener el contexto en vivo." });
    }
  });

  // Fast single-track YouTube resolver for lazy-loaded Spotify playlist items beyond initial batch
  app.post("/api/resolve-track", async (req, res) => {
    try {
      const title = String(req.body?.title || "").trim();
      const artist = String(req.body?.artist || "").trim();
      const searchQuery = String(req.body?.searchQuery || `${artist} ${title} audio`).trim();
      if (!searchQuery) {
        res.status(400).json({ error: "Falta información de la canción." });
        return;
      }
      const matches = await searchYouTube(searchQuery, 2);
      if (!matches || matches.length === 0) {
        res.status(404).json({ error: "No se encontró audio reproducible para esta canción." });
        return;
      }
      res.json({ youtubeId: matches[0].youtubeId, thumbnail: matches[0].thumbnail });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || "No se pudo resolver la pista." });
    }
  });

  // Resolve YouTube URL, Spotify URL, or search query
  app.post("/api/resolve-media", async (req, res) => {
    try {
      const queryOrUrl = String(req.body?.queryOrUrl || "").trim();
      const filter = String(req.body?.filter || "all");
      if (!queryOrUrl) {
        res.status(400).json({ error: "Escribe una búsqueda o pega un enlace de YouTube o Spotify." });
        return;
      }

      let results: SearchTrackResult[] = [];
      let playlistInfo: SpotifyPlaylistInfo | undefined;

      if (queryOrUrl.includes("open.spotify.com") || queryOrUrl.startsWith("spotify:")) {
        const sp = await resolveSpotifyMedia(queryOrUrl);
        results = sp.results;
        playlistInfo = sp.playlistInfo;
      } else {
        const ytId = extractYouTubeId(queryOrUrl);
        if (ytId) {
          const oembedRes = await fetch(
            `https://www.youtube.com/oembed?url=${encodeURIComponent(
              `https://www.youtube.com/watch?v=${ytId}`
            )}&format=json`
          );
          let rawTitle = "Pista de YouTube";
          let author = "YouTube";
          let thumbnail = `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`;
          if (oembedRes.ok) {
            const info: any = await oembedRes.json();
            rawTitle = info.title || rawTitle;
            author = info.author_name || author;
            thumbnail = info.thumbnail_url || thumbnail;
          }
          const { title, artist } = splitArtistTitle(rawTitle, author);
          const meta = fallbackMusicalMeta(title, artist);
          results = [
            {
              youtubeId: ytId,
              title,
              artist,
              durationSec: 210,
              durationLabel: "03:30",
              thumbnail,
              source: "youtube",
              ...meta,
            },
          ];
        } else {
          const searchTerm =
            filter === "audio_topic" && !/\b(audio|lyrics|topic)\b/i.test(queryOrUrl)
              ? `${queryOrUrl} audio`
              : queryOrUrl;
          results = await searchYouTube(searchTerm, 8);
        }
      }

      results = await enrichMusicalMetadata(results);
      res.json({ results, playlistInfo });
    } catch (error: any) {
      console.error("[/api/resolve-media]", error);
      res.status(500).json({ error: error?.message || "Error al resolver la pista." });
    }
  });

  // Generate a complete Smart Mix playlist in seconds based on tastes/mood (always varied, zero repeats!)
  app.post("/api/smart-mix/generate", async (req, res) => {
    try {
      const {
        prompt = "",
        tastes = "",
        count = 9,
        seedHints = [],
        excludeTitles = [],
        stationStyle = "",
      } = req.body || {};

      const safeCount = Math.max(4, Math.min(14, Number(count) || 9));
      const cleanPrompt = String(prompt || stationStyle || tastes || "música variada").trim();
      const excludeList = Array.isArray(excludeTitles) ? excludeTitles.map(String) : [];
      const excludeNormSet = new Set(excludeList.map((t) => normalizeTrackKey(t)));

      let mixTitle = stationStyle ? `Radio: ${stationStyle}` : "Mix Inteligente";
      let plannedSongs: Array<{
        title: string;
        artist: string;
        bpm?: number;
        musicalKey?: string;
        camelot?: string;
      }> = [];

      // Keep at most 1-2 fresh shuffled anchors from seedHints so radios stay on-genre without repeating the same setlist
      const anchorSeeds: Array<{ title: string; artist: string }> = [];
      if (Array.isArray(seedHints) && seedHints.length > 0) {
        const parsedHints = shuffleArray(seedHints).map((entry: string) => {
          const [artist, ...rest] = String(entry).split(" - ");
          return {
            artist: artist?.trim() || "Artista",
            title: rest.join(" - ").trim() || entry,
          };
        });
        for (const s of parsedHints) {
          if (!excludeNormSet.has(normalizeTrackKey(s.title)) && !excludeNormSet.has(normalizeTrackKey(s.title, s.artist))) {
            anchorSeeds.push(s);
            if (anchorSeeds.length >= 2) break;
          }
        }
      }

      try {
        const ai = getAiClient();
        if (ai) {
          const seedHintText =
            Array.isArray(seedHints) && seedHints.length > 0
              ? `Inspiración de sonido (varía los artistas y canciones, NO repitas siempre las mismas): ${seedHints.join(", ")}.`
              : "";
          const genPrompt = `Eres un selector musical experto estilo Spotify Mix.
Crea una playlist FRESCA y VARIADA de exactamente ${safeCount} canciones reales basadas en:
"${cleanPrompt}"
Gustos adicionales del oyente: "${String(tastes || "").trim()}"
${seedHintText}
NO incluyas ninguna de estas ya escuchadas: ${excludeList.slice(0, 25).join(" | ") || "ninguna"}
Reglas:
- Varía artistas y descubre joyas compatibles del mismo género/vibra para mezclar en 4-6 compases.
- Devuelve un título breve atractivo en español para el mix.`;

          const parsed = await generateTextScript(ai, genPrompt, {
            type: Type.OBJECT,
            properties: {
              mixTitle: { type: Type.STRING },
              songs: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    artist: { type: Type.STRING },
                    bpm: { type: Type.INTEGER },
                    musicalKey: { type: Type.STRING },
                    camelot: { type: Type.STRING },
                  },
                  required: ["title", "artist"],
                },
              },
            },
            required: ["mixTitle", "songs"],
          });

          mixTitle = parsed.mixTitle || mixTitle;
          if (Array.isArray(parsed.songs)) {
            plannedSongs = parsed.songs.slice(0, safeCount);
          }
        }
      } catch {
        // Zero-token discovery fallback below
      }

      if (plannedSongs.length < safeCount) {
        const alreadyChosen = [
          ...excludeList,
          ...anchorSeeds.map((s) => `${s.title} - ${s.artist}`),
          ...plannedSongs.map((s) => `${s.title} - ${s.artist}`),
        ];
        const needed = safeCount - plannedSongs.length - anchorSeeds.length;
        const fresh =
          needed > 0
            ? await discoverSongsWithoutGemini(
                [cleanPrompt, tastes].filter(Boolean).join(" "),
                needed + 3,
                alreadyChosen,
                Array.isArray(seedHints) ? seedHints : []
              )
            : [];

        plannedSongs = shuffleArray([...anchorSeeds, ...plannedSongs, ...fresh]).slice(0, safeCount);
      }

      const resolved = await Promise.all(
        plannedSongs.map(async (song) => {
          try {
            const matches = await searchYouTube(`${song.artist} ${song.title} audio`, 1);
            if (matches.length === 0) return null;
            const match = matches[0];
            const fallback = fallbackMusicalMeta(song.title, song.artist);
            return {
              ...match,
              title: song.title || match.title,
              artist: song.artist || match.artist,
              bpm:
                song.bpm && song.bpm >= 55 && song.bpm <= 195
                  ? Math.round(song.bpm)
                  : fallback.bpm,
              musicalKey: song.musicalKey || fallback.musicalKey,
              camelot: song.camelot || fallback.camelot,
            };
          } catch {
            return null;
          }
        })
      );

      // Deduplicate by youtubeId and normalized title
      const seenYt = new Set<string>();
      const seenTitles = new Set<string>();
      const tracks = resolved.filter((t): t is NonNullable<typeof t> => {
        if (!t || !t.youtubeId) return false;
        const nTitle = normalizeTrackKey(t.title);
        if (seenYt.has(t.youtubeId) || seenTitles.has(nTitle)) return false;
        seenYt.add(t.youtubeId);
        seenTitles.add(nTitle);
        return true;
      });

      if (tracks.length === 0) {
        res.status(500).json({ error: "No se pudieron encontrar pistas reproducibles para este mix." });
        return;
      }

      res.json({ mixTitle, tracks });
    } catch (error: any) {
      console.error("[/api/smart-mix/generate]", error);
      res.status(500).json({
        error: error?.message || "No se pudo generar el Mix Inteligente.",
      });
    }
  });

  // Auto-DJ: pick 1..N fresh compatible non-repeating tracks when the queue gets low (resilient to 0 tokens)
  app.post("/api/auto-dj/next", async (req, res) => {
    try {
      const {
        currentTrack,
        historyTitles = [],
        excludeYoutubeIds = [],
        tastes = "",
        djPersonality = "",
        stationGenre = "",
        batchSize = 3,
      } = req.body || {};

      const safeBatch = Math.max(1, Math.min(5, Number(batchSize) || 3));
      const avoidList = Array.isArray(historyTitles) ? historyTitles.slice(-120).map(String) : [];
      const avoidYtSet = new Set<string>(
        Array.isArray(excludeYoutubeIds) ? excludeYoutubeIds.map(String) : []
      );
      if (currentTrack?.youtubeId) avoidYtSet.add(String(currentTrack.youtubeId));

      let pickedSongs: Array<{
        title: string;
        artist: string;
        bpm?: number;
        musicalKey?: string;
        camelot?: string;
      }> = [];

      try {
        const ai = getAiClient();
        if (ai) {
          const currentDesc = currentTrack
            ? `"${currentTrack.title}" de ${currentTrack.artist} (${currentTrack.bpm || 120} BPM, escala ${currentTrack.camelot || "8A"})`
            : "inicio de sesión";

          const prompt = `Elige ${safeBatch} canciones reales distintas y similares para continuar una radio continua sin repetir nunca.
Canción actual: ${currentDesc}
Género/radio: "${String(stationGenre || tastes || "música variada").trim()}"
Estilo del locutor: "${String(djPersonality || "").slice(0, 140)}"
NO repitas NINGUNA de estas canciones ya sonadas: ${avoidList.slice(-40).join(" | ") || "ninguna"}
Elige temas compatibles en vibra, BPM cercano y tonalidad armónica.`;

          const parsed = await generateTextScript(ai, prompt, {
            type: Type.OBJECT,
            properties: {
              songs: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    artist: { type: Type.STRING },
                    bpm: { type: Type.INTEGER },
                    musicalKey: { type: Type.STRING },
                    camelot: { type: Type.STRING },
                  },
                  required: ["title", "artist"],
                },
              },
            },
            required: ["songs"],
          });

          if (Array.isArray(parsed?.songs) && parsed.songs.length > 0) {
            pickedSongs = parsed.songs.slice(0, safeBatch);
          }
        }
      } catch {
        // Fallback smoothly to expanded related-artist discovery
      }

      if (pickedSongs.length < safeBatch) {
        const seedQuery = [
          currentTrack?.artist,
          currentTrack?.title,
          stationGenre,
          djPersonality,
          tastes,
        ]
          .filter(Boolean)
          .join(" ");

        const discovered = await discoverSongsWithoutGemini(
          seedQuery,
          safeBatch + 4,
          avoidList,
          currentTrack ? [`${currentTrack.artist} - ${currentTrack.title}`] : []
        );
        pickedSongs.push(...discovered);
      }

      if (pickedSongs.length === 0) {
        res.status(404).json({ error: "No se pudo elegir una canción siguiente." });
        return;
      }

      const resolvedBatch = await Promise.all(
        pickedSongs.slice(0, safeBatch + 2).map(async (song) => {
          try {
            const matches = await searchYouTube(`${song.artist} ${song.title} audio`, 2);
            const match = matches.find((m) => !avoidYtSet.has(m.youtubeId)) || matches[0];
            if (!match || avoidYtSet.has(match.youtubeId)) return null;
            avoidYtSet.add(match.youtubeId);
            const fallback = fallbackMusicalMeta(song.title, song.artist);
            return {
              ...match,
              title: song.title || match.title,
              artist: song.artist || match.artist,
              bpm:
                song.bpm && song.bpm >= 55 && song.bpm <= 195
                  ? Math.round(song.bpm)
                  : fallback.bpm,
              musicalKey: song.musicalKey || fallback.musicalKey,
              camelot: song.camelot || fallback.camelot,
            };
          } catch {
            return null;
          }
        })
      );

      const cleanTracks = resolvedBatch.filter((t): t is NonNullable<typeof t> => Boolean(t)).slice(0, safeBatch);
      if (cleanTracks.length === 0) {
        res.status(404).json({ error: "No se encontró audio para la recomendación." });
        return;
      }

      res.json({
        track: cleanTracks[0],
        tracks: cleanTracks,
      });
    } catch (error: any) {
      console.error("[/api/auto-dj/next]", error);
      res.status(500).json({ error: error?.message || "Error al buscar canción automática." });
    }
  });

  // Real Synced / Plain Song Lyrics endpoint (LRCLIB + lyrics.ovh fallback)
  app.get("/api/lyrics", async (req, res) => {
    try {
      const title = String(req.query.title || "").trim();
      const artist = String(req.query.artist || "").trim();
      if (!title) {
        res.status(400).json({ error: "Falta el título de la canción." });
        return;
      }

      const cleanTitle = title.replace(/\([^)]*\)|\[[^\]]*\]/g, "").trim() || title;
      const cleanArtist = artist.replace(/\s*-\s*Topic$/i, "").trim();

      const parseLrc = (lrc: string): Array<{ timeSec: number; text: string }> => {
        const lines: Array<{ timeSec: number; text: string }> = [];
        for (const rawLine of lrc.split("\n")) {
          const m = rawLine.match(/^\[(\d{1,2}):(\d{2}(?:\.\d+)?)\]\s*(.*)$/);
          if (!m) continue;
          const min = parseInt(m[1], 10);
          const sec = parseFloat(m[2]);
          const txt = m[3].trim();
          if (txt) lines.push({ timeSec: min * 60 + sec, text: txt });
        }
        return lines;
      };

      try {
        const lrcUrl = `https://lrclib.net/api/get?artist_name=${encodeURIComponent(
          cleanArtist
        )}&track_name=${encodeURIComponent(cleanTitle)}`;
        const lrRes = await fetch(lrcUrl, { signal: AbortSignal.timeout(5000) });
        if (lrRes.ok) {
          const data: any = await lrRes.json();
          const synced = data.syncedLyrics ? parseLrc(data.syncedLyrics) : [];
          const plain = String(data.plainLyrics || "").trim();
          if (synced.length > 0 || plain) {
            res.json({ syncedLines: synced, plainText: plain, source: "LRCLIB" });
            return;
          }
        }
      } catch {
        // try search
      }

      try {
        const searchUrl = `https://lrclib.net/api/search?q=${encodeURIComponent(
          `${cleanArtist} ${cleanTitle}`
        )}`;
        const srRes = await fetch(searchUrl, { signal: AbortSignal.timeout(5000) });
        if (srRes.ok) {
          const list: any[] = await srRes.json();
          const hit = Array.isArray(list)
            ? list.find((x) => x.syncedLyrics || x.plainLyrics)
            : null;
          if (hit) {
            const synced = hit.syncedLyrics ? parseLrc(hit.syncedLyrics) : [];
            const plain = String(hit.plainLyrics || "").trim();
            res.json({ syncedLines: synced, plainText: plain, source: "LRCLIB" });
            return;
          }
        }
      } catch {
        // try lyrics.ovh
      }

      try {
        const ovhRes = await fetch(
          `https://api.lyrics.ovh/v1/${encodeURIComponent(cleanArtist)}/${encodeURIComponent(cleanTitle)}`,
          { signal: AbortSignal.timeout(5000) }
        );
        if (ovhRes.ok) {
          const ovhData: any = await ovhRes.json();
          if (ovhData?.lyrics) {
            res.json({
              syncedLines: [],
              plainText: String(ovhData.lyrics).trim(),
              source: "Lyrics.ovh",
            });
            return;
          }
        }
      } catch {
        // ignore
      }

      res.json({ syncedLines: [], plainText: "", source: "none" });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || "No se pudo consultar la letra." });
    }
  });

  // ---------- SHARED YTDL SESSION & MULTI-STRATEGY FULL-AUDIO STREAM PROXY ----------
  const audioStreamUrlCache = new Map<
    string,
    {
      url: string | null;
      mimeType: string;
      userAgent?: string;
      ytdlInfo?: any;
      ytdlFormat?: any;
      expiresAt: number;
    }
  >();

  let sharedYtdlInstance: Ytdl | null = null;
  function getSharedYtdl(): Ytdl {
    if (!sharedYtdlInstance) {
      sharedYtdlInstance = new Ytdl({ timeoutMs: 12000 });
    }
    return sharedYtdlInstance;
  }

  function pickPreferredAudioFormat(formats: readonly any[]): any | null {
    const audioOnly = (formats || []).filter(
      (f: any) =>
        (f?.hasAudio && !f?.hasVideo) ||
        (typeof f?.mimeType === "string" && f.mimeType.startsWith("audio/"))
    );
    const withUrls = audioOnly.filter((f: any) => Boolean(f?.url));
    const pool = withUrls.length > 0 ? withUrls : audioOnly;
    if (pool.length === 0) return null;

    // Prefer audio/mp4 (AAC/M4A) so iOS Safari, iPhone PWAs, and Android all decode hardware audio cleanly
    const mp4s = pool
      .filter((f: any) => String(f.mimeType || "").includes("audio/mp4"))
      .sort(
        (a: any, b: any) =>
          (Number(b.audioBitrate || b.bitrate) || 0) -
          (Number(a.audioBitrate || a.bitrate) || 0)
      );
    if (mp4s.length > 0) return mp4s[0];

    const others = pool.sort(
      (a: any, b: any) =>
        (Number(b.audioBitrate || b.bitrate) || 0) -
        (Number(a.audioBitrate || a.bitrate) || 0)
    );
    return others[0] || null;
  }

  async function resolveViaInnerTubeClients(
    youtubeId: string
  ): Promise<{ url: string; mimeType: string; userAgent: string } | null> {
    const clients = [
      {
        name: "IOS",
        version: "20.10.4",
        userAgent:
          "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_1 like Mac OS X)",
        extra: { osName: "iOS", osVersion: "18.3.1.22D72" },
      },
      {
        name: "ANDROID_VR",
        version: "1.60.19",
        userAgent:
          "com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip",
        extra: { androidSdkVersion: 32 },
      },
    ];

    for (const client of clients) {
      try {
        const res = await fetch(
          "https://www.youtube.com/youtubei/v1/player?prettyPrint=false",
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "User-Agent": client.userAgent,
            },
            body: JSON.stringify({
              videoId: youtubeId,
              context: {
                client: {
                  clientName: client.name,
                  clientVersion: client.version,
                  hl: "en",
                  gl: "US",
                  ...client.extra,
                },
              },
            }),
            signal: AbortSignal.timeout(3800),
          }
        );
        if (!res.ok) continue;
        const json: any = await res.json().catch(() => null);
        if (json?.playabilityStatus?.status !== "OK") continue;
        const allFormats = [
          ...(json?.streamingData?.adaptiveFormats || []),
          ...(json?.streamingData?.formats || []),
        ];
        const chosen = pickPreferredAudioFormat(allFormats);
        if (chosen?.url) {
          return {
            url: String(chosen.url),
            mimeType: String(chosen.mimeType || "audio/mp4").split(";")[0] || "audio/mp4",
            userAgent: client.userAgent,
          };
        }
      } catch {
        // try next client
      }
    }
    return null;
  }

  async function resolveDirectYoutubeAudioStream(
    youtubeId: string
  ): Promise<{
    url: string | null;
    mimeType: string;
    userAgent?: string;
    ytdlInfo?: any;
    ytdlFormat?: any;
  } | null> {
    if (!youtubeId) return null;
    const cached = audioStreamUrlCache.get(youtubeId);
    if (cached && Date.now() < cached.expiresAt) {
      return cached.url || cached.ytdlFormat ? cached : null;
    }

    // Strategy 1: Fast direct InnerTube IOS / ANDROID_VR (no player.js needed, native MP4/AAC)
    const innertubeHit = await resolveViaInnerTubeClients(youtubeId);
    if (innertubeHit) {
      const entry = {
        url: innertubeHit.url,
        mimeType: innertubeHit.mimeType,
        userAgent: innertubeHit.userAgent,
        expiresAt: Date.now() + 45 * 60 * 1000,
      };
      audioStreamUrlCache.set(youtubeId, entry);
      return entry;
    }

    // Strategy 2: Persistent shared Ytdl session (also picking audio/mp4 first!)
    try {
      const ytdl = getSharedYtdl();
      const info = await Promise.race([
        ytdl.getInfo(`https://www.youtube.com/watch?v=${youtubeId}`),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error("ytdl timeout")), 7500)),
      ]);
      const fmt =
        pickPreferredAudioFormat(info.formats) ||
        chooseFormat(info.formats, {
          quality: Quality.HighestAudio,
          filter: (f) => Boolean(f.hasAudio && !f.hasVideo),
        });
      if (fmt && (fmt.url || info)) {
        const mimeType = fmt.mimeType?.split(";")[0] || "audio/mp4";
        const entry = {
          url: fmt.url || null,
          mimeType,
          ytdlInfo: info,
          ytdlFormat: fmt,
          expiresAt: Date.now() + 45 * 60 * 1000,
        };
        audioStreamUrlCache.set(youtubeId, entry);
        return entry;
      }
    } catch {
      // Fall through to brief negative cache
    }

    audioStreamUrlCache.set(youtubeId, {
      url: null,
      mimeType: "audio/mp4",
      expiresAt: Date.now() + 30 * 1000,
    });
    return null;
  }

  // Offline audio download endpoint (tries full resolved YouTube MP4/AAC audio first, falls back cleanly to iTunes M4A sample if bot-blocked)
  app.get("/api/offline/download", async (req, res) => {
    try {
      const youtubeId = String(req.query.youtubeId || "").trim();
      const title = String(req.query.title || "").trim();
      const artist = String(req.query.artist || "").trim();

      if (youtubeId) {
        try {
          const resolved = await resolveDirectYoutubeAudioStream(youtubeId);
          if (resolved?.url) {
            const audioRes = await fetch(resolved.url, {
              headers: resolved.userAgent ? { "User-Agent": resolved.userAgent } : undefined,
              signal: AbortSignal.timeout(25000),
            });
            if (audioRes.ok) {
              const buf = Buffer.from(await audioRes.arrayBuffer());
              if (buf.length > 8000) {
                res.setHeader("Content-Type", resolved.mimeType || "audio/mp4");
                res.setHeader("X-Offline-Quality", "full");
                res.send(buf);
                return;
              }
            }
          }
        } catch {
          // Cloud IPs may hit YouTube bot check; gracefully fall back to iTunes audio file
        }
      }

      const query = [artist, title].filter(Boolean).join(" ").trim();
      if (query) {
        const itRes = await fetch(
          `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&entity=song&limit=3`,
          { signal: AbortSignal.timeout(8000) }
        );
        if (itRes.ok) {
          const itJson: any = await itRes.json();
          const hit = (itJson?.results || []).find((r: any) => r.previewUrl);
          if (hit?.previewUrl) {
            const m4aRes = await fetch(hit.previewUrl, { signal: AbortSignal.timeout(15000) });
            if (m4aRes.ok) {
              const buf = Buffer.from(await m4aRes.arrayBuffer());
              res.setHeader("Content-Type", "audio/mp4");
              res.setHeader("X-Offline-Quality", "preview");
              res.send(buf);
              return;
            }
          }
        }
      }

      res.status(404).json({
        error: "No se pudo descargar esta pista automáticamente. Puedes subir tu archivo MP3/WAV local a Guardados Sin Conexión.",
      });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || "Error descargando pista sin conexión." });
    }
  });

  app.get("/api/audio/probe", async (req, res) => {
    const youtubeId = String(req.query.youtubeId || "").trim();
    if (!youtubeId) {
      res.json({ streamable: false });
      return;
    }
    const hit = await resolveDirectYoutubeAudioStream(youtubeId);
    res.json({ streamable: Boolean(hit?.url || hit?.ytdlFormat) });
  });

  app.get("/api/audio/stream", async (req, res) => {
    const youtubeId = String(req.query.youtubeId || "").trim();
    if (!youtubeId) {
      res.status(400).end();
      return;
    }

    const resolved = await resolveDirectYoutubeAudioStream(youtubeId);
    if (!resolved || (!resolved.url && !resolved.ytdlInfo)) {
      res.status(404).end();
      return;
    }

    const defaultUa =
      resolved.userAgent ||
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

    try {
      if (resolved.url) {
        const headers: Record<string, string> = {
          "User-Agent": defaultUa,
        };
        if (req.headers.range) {
          headers.Range = String(req.headers.range);
        }

        const upstream = await fetch(resolved.url, {
          headers,
          signal: AbortSignal.timeout(25000),
        });

        if (upstream.ok || upstream.status === 206) {
          res.status(upstream.status);
          res.setHeader(
            "Content-Type",
            upstream.headers.get("content-type") || resolved.mimeType || "audio/mp4"
          );
          res.setHeader("Accept-Ranges", upstream.headers.get("accept-ranges") || "bytes");
          res.setHeader("Cache-Control", "no-store");
          const contentLen = upstream.headers.get("content-length");
          if (contentLen) res.setHeader("Content-Length", contentLen);
          const contentRange = upstream.headers.get("content-range");
          if (contentRange) res.setHeader("Content-Range", contentRange);

          if (!upstream.body) {
            res.status(404).end();
            return;
          }

          const nodeStream = Readable.fromWeb(upstream.body as any);
          req.on("close", () => {
            nodeStream.destroy();
          });
          nodeStream.on("error", () => {
            if (!res.headersSent) res.status(502);
            res.end();
          });
          nodeStream.pipe(res);
          return;
        }
      }

      // Fallback through ytdl SABR / managed stream if direct URL returned 403 or expired
      if (resolved.ytdlInfo && resolved.ytdlFormat) {
        const ytdlStream = getSharedYtdl().download(resolved.ytdlInfo, {
          format: resolved.ytdlFormat,
        });
        res.status(200);
        res.setHeader("Content-Type", resolved.mimeType || "audio/mp4");
        res.setHeader("Accept-Ranges", "none");
        res.setHeader("Cache-Control", "no-store");
        req.on("close", () => {
          ytdlStream.destroy();
        });
        ytdlStream.on("error", () => {
          if (!res.headersSent) res.status(502);
          res.end();
        });
        ytdlStream.pipe(res);
        return;
      }

      audioStreamUrlCache.delete(youtubeId);
      res.status(404).end();
    } catch {
      audioStreamUrlCache.delete(youtubeId);
      if (!res.headersSent) res.status(404);
      res.end();
    }
  });

  function resolveSfxCue(djConfig: any): string {
    const requested = String(djConfig?.sfxPack || "auto");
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

  // HYBRID VOICE PREVIEW: Alive Gemini acting when tokens available -> automatic seamless dramatic multi-beat country fallback!
  app.post("/api/dj/preview-voice", async (req, res) => {
    try {
      const {
        voiceEngine = "hybrid",
        format = "solo",
        stationName = "Wavly FM",
        djName = "Locutor",
        coHostName = "La Gata",
        voiceName = "Fenrir",
        coHostVoiceName = "Kore",
        accentCountry = "neutral",
        personalityPrompt = "",
        language = "es",
      } = req.body || {};

      const isEn = language === "en";
      const archetype = detectDjArchetype(djName, personalityPrompt);

      const accentHintsMap: Record<string, string> = {
        neutral: "Neutral Spanish accent (español neutro, sin modismos regionales).",
        pr: "Authentic Puerto Rican / Caribbean Spanish urban radio cadence.",
        do: "Warm Dominican Caribbean Spanish cadence.",
        co: "Friendly melodic Colombian Spanish accent.",
        mx: "Natural Mexican Spanish radio cadence.",
        ar: "Warm Rioplatense Argentine Spanish accent.",
        es: "Peninsular Spanish accent from Spain.",
        cl: "Relaxed Chilean Spanish accent.",
      };
      const countryDirective = accentHintsMap[accentCountry] || accentHintsMap.neutral;

      const sampleText = isEn
        ? `Hey everyone, this is ${djName} live on ${stationName}. Turn it up, Creep by Radiohead is coming right up.`
        : archetype === "melancholic"
        ? `Buenas noches... aquí ${djName} en ${stationName}. Hay canciones que entienden lo que uno calla... Vamos con Creep, de Radiohead.`
        : archetype === "urban"
        ? `¡Qué pasa mi gente! Aquí ${djName} en ${stationName}. ¡Sube el bajo que esto arranca con EoO de Bad Bunny!`
        : `Qué tal, aquí ${djName} en ${stationName}. Sube el volumen, vamos con un poco de Radiohead para arrancar esta noche.`;

      const geminiVoice = (v: string) =>
        ["Fenrir", "Kore", "Puck", "Charon", "Zephyr"].includes(v)
          ? v
          : v === "Tomas"
          ? "Puck"
          : v === "Elena"
          ? "Kore"
          : v === "Andrew" || v === "Brian"
          ? "Fenrir"
          : v === "Ava"
          ? "Zephyr"
          : "Fenrir";

      // 1. Try Alive Expressive Gemini Audio when in Hybrid mode AND neutral accent.
      // For specific regional accents (PR / Cocoteo FM, DO, AR, ES, CO, MX, CL), lock onto the
      // country-authentic neural voices below so the regional accent NEVER flips inconsistently!
      const lockCountryNeuralAccent = !isEn && accentCountry !== "neutral";
      if (voiceEngine !== "unlimited" && !lockCountryNeuralAccent) {
        try {
          const betaAi = getBetaAiClient();
          if (betaAi) {
            const pronunciationHint = isEn
              ? "Clean, warm studio broadcast voice."
              : `${countryDirective} Expressive alive human radio host acting. Pronounce English artist names like Radiohead naturally in English.`;

            if (format === "duo") {
              const line1 = isEn
                ? `Welcome to ${stationName}, I'm ${djName} live in the studio!`
                : archetype === "urban"
                ? `¡Wepa mi gente! ¡Aquí ${djName} prendiendo ${stationName}!`
                : `Bienvenidos a ${stationName}, aquí ${djName} acompañándote en esta sesión.`;
              const line2 = isEn
                ? `And I'm ${coHostName}, ready to spin some Radiohead and late night grooves!`
                : archetype === "urban"
                ? `¡Y aquí ${coHostName} al micrófono pa' soltar EoO de Bad Bunny sin piedad!`
                : `Y yo soy ${coHostName}, listos para poner algo de Radiohead y buen sonido esta noche.`;
              const v1 = geminiVoice(voiceName);
              const v2 = geminiVoice(coHostVoiceName) === v1 ? "Zephyr" : geminiVoice(coHostVoiceName);

              const interaction: any = await Promise.race([
                betaAi.interactions.create({
                  model: "gemini-3.8-flash-tts",
                  input: [
                    {
                      type: "text",
                      text: `${djName}: ${line1}`,
                      annotations: [{ type: "speech_metadata", speaker: djName, style: `${pronunciationHint} ${personalityPrompt.slice(0, 120)}` }],
                    },
                    {
                      type: "text",
                      text: `${coHostName}: ${line2}`,
                      annotations: [{ type: "speech_metadata", speaker: coHostName, style: pronunciationHint }],
                    },
                  ],
                  response_format: { type: "audio" },
                  generation_config: {
                    speech_config: {
                      speakers: [
                        { speaker: djName, voice: v1 },
                        { speaker: coHostName, voice: v2 },
                      ],
                    },
                  },
                }),
                new Promise<never>((_, rej) => setTimeout(() => rej(new Error("timeout")), 12000)),
              ]);

              const b64 = interaction?.output_audio?.data;
              if (b64) {
                res.json({
                  audioBase64: b64,
                  mimeType: "audio/wav",
                  audioSegments: [{ audioBase64: b64, mimeType: "audio/wav" }],
                  transcript: `${djName}: ${line1}\n${coHostName}: ${line2}`,
                  engineUsed: "gemini-alive",
                  sfxCue: resolveSfxCue(req.body),
                });
                return;
              }
            } else {
              const interaction: any = await Promise.race([
                betaAi.interactions.create({
                  model: "gemini-3.8-flash-lite-tts",
                  input: [
                    {
                      type: "text",
                      text: sampleText,
                      annotations: [{ type: "speech_metadata", style: `${pronunciationHint} ${personalityPrompt.slice(0, 140)}` }],
                    },
                  ],
                  response_format: { type: "audio" },
                  generation_config: {
                    speech_config: [{ language: isEn ? "en-US" : "es-US", voice: geminiVoice(voiceName) }],
                  },
                }),
                new Promise<never>((_, rej) => setTimeout(() => rej(new Error("timeout")), 12000)),
              ]);
              const b64 = interaction?.output_audio?.data;
              if (b64) {
                res.json({
                  audioBase64: b64,
                  mimeType: "audio/wav",
                  audioSegments: [{ audioBase64: b64, mimeType: "audio/wav" }],
                  transcript: sampleText,
                  engineUsed: "gemini-alive",
                  sfxCue: resolveSfxCue(req.body),
                });
                return;
              }
            }
          }
        } catch (geminiErr: any) {
          console.warn("[Preview Gemini -> Unlimited Neural Fallback]", geminiErr?.message || geminiErr);
        }
      }

      // 2. Dramatic Multi-Beat Country-Specific Unlimited Neural Fallback (zero tokens, zero failure!)
      if (format === "duo") {
        const safeCoVoice = coHostVoiceName === voiceName ? "Zephyr" : coHostVoiceName;
        const line1 = isEn
          ? `Welcome to ${stationName}, I'm ${djName} live in the studio!`
          : archetype === "urban"
          ? `¡Wepa mi gente! ¡Aquí ${djName} prendiendo ${stationName}!`
          : `Bienvenidos a ${stationName}, aquí ${djName} acompañándote en esta sesión.`;
        const line2 = isEn
          ? `And I'm ${coHostName}, ready to spin some Radiohead and late night grooves!`
          : archetype === "urban"
          ? `¡Y aquí ${coHostName} al micrófono pa' soltar EoO de Bad Bunny sin piedad!`
          : `Y yo soy ${coHostName}, listos para poner algo de Radiohead y buen sonido esta noche.`;

        const [segs1, segs2] = await Promise.all([
          synthesizeDramaticNeuralSegments(line1, voiceName, language, personalityPrompt, accentCountry),
          synthesizeDramaticNeuralSegments(line2, safeCoVoice, language, personalityPrompt, accentCountry),
        ]);
        const combined = [...segs1, ...segs2];
        res.json({
          audioBase64: combined[0].audioBase64,
          mimeType: combined[0].mimeType,
          audioSegments: combined,
          transcript: `${djName}: ${line1}\n${coHostName}: ${line2}`,
          engineUsed: "unlimited-neural",
          sfxCue: resolveSfxCue(req.body),
        });
        return;
      }

      const segments = await synthesizeDramaticNeuralSegments(
        sampleText,
        voiceName,
        language,
        personalityPrompt,
        accentCountry
      );

      res.json({
        audioBase64: segments[0].audioBase64,
        mimeType: segments[0].mimeType,
        audioSegments: segments,
        transcript: sampleText,
        engineUsed: "unlimited-neural",
        sfxCue: resolveSfxCue(req.body),
      });
    } catch (error: any) {
      console.error("[/api/dj/preview-voice]", error);
      res.status(500).json({
        error: error?.message || "No se pudo probar la voz en este momento.",
      });
    }
  });

  // HYBRID + INFINITE FM Radio Host (Gemini Alive Acting when quota exists -> zero-error Multi-Beat Neural Fallback when out of tokens!)
  app.post("/api/dj/announce", async (req, res) => {
    try {
      const {
        djConfig,
        nextTrack,
        prevTrack,
        mode = "intro",
        realContext,
      } = req.body || {};

      if (!nextTrack?.title) {
        res.status(400).json({ error: "Falta información de la canción a anunciar." });
        return;
      }

      const voiceEngine = djConfig?.voiceEngine === "unlimited" ? "unlimited" : "hybrid";
      const format = djConfig?.format === "duo" ? "duo" : "solo";
      const stationName = djConfig?.stationName || "Wavly FM";
      const djName = djConfig?.djName || "Locutor";
      const coHostName = djConfig?.coHostName || "La Gata";
      const voiceName = djConfig?.voiceName || "Fenrir";
      const coHostVoiceName = djConfig?.coHostVoiceName || "Zephyr";
      const accentCountry = djConfig?.accentCountry || "neutral";
      const personalityPrompt = djConfig?.personalityPrompt || "";
      const language = djConfig?.language === "en" ? "en" : "es";
      const isEn = language === "en";

      const accentHintsMap: Record<string, string> = {
        neutral: "Neutral Spanish accent (español neutro, sin modismos regionales).",
        pr: "Authentic Puerto Rican / Caribbean Spanish urban radio style.",
        do: "Warm Dominican Caribbean Spanish style.",
        co: "Melodic Colombian Spanish accent.",
        mx: "Natural Mexican Spanish radio style.",
        ar: "Warm Argentine Rioplatense Spanish accent.",
        es: "Peninsular Spanish accent from Spain.",
        cl: "Relaxed Chilean Spanish accent.",
      };
      const countryDirective = accentHintsMap[accentCountry] || accentHintsMap.neutral;

      const geminiVoice = (v: string) =>
        ["Fenrir", "Kore", "Puck", "Charon", "Zephyr"].includes(v)
          ? v
          : v === "Tomas"
          ? "Puck"
          : v === "Elena"
          ? "Kore"
          : v === "Andrew" || v === "Brian"
          ? "Fenrir"
          : v === "Ava"
          ? "Zephyr"
          : "Fenrir";

      // Pull live weather & news from server cache if client hasn't fetched them yet, plus real song trivia!
      let enrichedContext = { ...(realContext || {}) };
      const needServerNews = djConfig?.includeNews !== false && (!Array.isArray(enrichedContext.news) || enrichedContext.news.length === 0);
      const needServerWx = djConfig?.includeWeather !== false && !enrichedContext.weatherText;
      const [serverCtx, songTrivia] = await Promise.all([
        needServerNews || needServerWx
          ? getOrRefreshRadioContext(String(enrichedContext.city || "Madrid"), "música, cultura, actualidad", false).catch(() => null)
          : Promise.resolve(null),
        fetchSongRealTrivia(String(nextTrack.title), String(nextTrack.artist || "")),
      ]);
      if (serverCtx) {
        if (needServerNews && serverCtx.news.length > 0) enrichedContext.news = serverCtx.news;
        if (needServerWx && serverCtx.weatherText) enrichedContext.weatherText = serverCtx.weatherText;
      }

      // 1. Try Gemini Live Script (+ Gemini Alive Audio when neutral accent)
      let generatedTranscriptFromGemini = "";
      let generatedDuoFromGemini: Array<{ speaker: string; text: string }> | null = null;
      const lockCountryNeuralAccent = !isEn && accentCountry !== "neutral";

      if (voiceEngine !== "unlimited") {
        try {
          const ai = getAiClient();
          const betaAi = getBetaAiClient();
          if (ai) {
            const pronunciationDirective = isEn
              ? "Clear, expressive live radio voice acting."
              : `${countryDirective} Expressive alive radio acting matching personality closely. Pronounce English bands and song titles naturally in English.`;

            const memoryParts: string[] = [];
            if (enrichedContext?.listenerName) memoryParts.push(`El oyente se llama "${enrichedContext.listenerName}".`);
            if (enrichedContext?.djMemoryNotes) memoryParts.push(`Memoria del programa: ${enrichedContext.djMemoryNotes}.`);
            if (djConfig?.includeTime !== false && enrichedContext?.localTime) memoryParts.push(`Hora actual real: ${enrichedContext.localTime}.`);
            if (djConfig?.includeWeather !== false && enrichedContext?.weatherText) memoryParts.push(`Clima real: ${enrichedContext.weatherText}.`);
            if (songTrivia?.factEs) memoryParts.push(songTrivia.factEs);
            if (djConfig?.includeNews !== false && Array.isArray(enrichedContext?.news) && enrichedContext.news.length > 0) {
              const pick = enrichedContext.news[Math.floor(Math.random() * enrichedContext.news.length)];
              memoryParts.push(`Noticia real reciente: "${pick.headline}".`);
            }

            const prevInfo = prevTrack
              ? `Acaba de sonar "${prevTrack.title}" de ${prevTrack.artist}.`
              : "Es el arranque de la emisión.";
            const nextInfo = `La canción que va a sonar ahora es "${nextTrack.title}" de ${nextTrack.artist}.`;
            const situationText =
              mode === "welcome"
                ? "BIENVENIDA INICIAL: La música acaba de comenzar. Da la bienvenida con tu estilo único y presenta la primera canción."
                : mode === "manual"
                ? "Intervención espontánea en directo mientras suena la música."
                : "Transición natural antes o al arrancar la siguiente canción.";

            if (format === "duo") {
              const prompt = `Diálogo muy breve de radio en ${isEn ? "inglés" : `español (${countryDirective})`} para "${stationName}" entre "${djName}" y "${coHostName}".
Personalidad: ${personalityPrompt}
Contexto: ${prevInfo} ${nextInfo}
${memoryParts.join(" ")}
Situación: ${situationText}
Reglas: 2 a 3 frases cortas en total, incluye de vez en cuando un dato real del tema, noticia breve o consejo útil para el día, usa modismos auténticos del país indicado si aplica, menciona "${nextTrack.title}" y "${nextTrack.artist}".`;

              const parsed = await generateTextScript(ai, prompt, {
                type: Type.OBJECT,
                properties: {
                  lines: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: { speaker: { type: Type.STRING }, text: { type: Type.STRING } },
                      required: ["speaker", "text"],
                    },
                  },
                },
                required: ["lines"],
              });

              if (Array.isArray(parsed?.lines) && parsed.lines.length >= 2) {
                const duoLines: { speaker: string; text: string }[] = parsed.lines.slice(0, 3).map((l: any, idx: number) => ({
                  speaker: idx % 2 === 0 ? djName : coHostName,
                  text: String(l.text || "").replace(/^[^:]+:\s*/, "").trim(),
                }));
                generatedDuoFromGemini = duoLines;
                generatedTranscriptFromGemini = duoLines
                  .map((l) => `${l.speaker}: ${l.text}`)
                  .join("\n");

                if (betaAi && !lockCountryNeuralAccent) {
                  const v1 = geminiVoice(voiceName);
                  const v2 = geminiVoice(coHostVoiceName) === v1 ? "Zephyr" : geminiVoice(coHostVoiceName);

                  const interaction: any = await Promise.race([
                    betaAi.interactions.create({
                      model: "gemini-3.8-flash-tts",
                      input: duoLines.map((l) => ({
                        type: "text" as const,
                        text: `${l.speaker}: ${l.text}`,
                        annotations: [{ type: "speech_metadata" as const, speaker: l.speaker, style: `${pronunciationDirective} ${personalityPrompt.slice(0, 120)}` }],
                      })),
                      response_format: { type: "audio" },
                      generation_config: {
                        speech_config: {
                          speakers: [
                            { speaker: djName, voice: v1 },
                            { speaker: coHostName, voice: v2 },
                          ],
                        },
                      },
                    }),
                    new Promise<never>((_, rej) => setTimeout(() => rej(new Error("timeout")), 14000)),
                  ]);

                  const b64 = interaction?.output_audio?.data;
                  if (b64) {
                    res.json({
                      transcript: generatedTranscriptFromGemini,
                      audioBase64: b64,
                      mimeType: "audio/wav",
                      audioSegments: [{ audioBase64: b64, mimeType: "audio/wav" }],
                      stationLabel: `${stationName} · ${djName} & ${coHostName}`,
                      engineUsed: "gemini-alive",
                      sfxCue: resolveSfxCue(djConfig),
                    });
                    return;
                  }
                }
              }
            } else {
              const prompt = `Eres "${djName}", locutor en "${stationName}" hablando en ${isEn ? "inglés" : `español (${countryDirective})`}.
Personalidad: ${personalityPrompt}
Contexto: ${prevInfo} ${nextInfo}
${memoryParts.join(" ")}
Situación: ${situationText}
Reglas: solo lo hablado (sin acotaciones), 2 o 3 frases cortas y expresivas, incluye datos reales del tema, noticias o un tip útil para el día cuando encaje, títulos/bandas en inglés en su ortografía original, menciona "${nextTrack.title}" y "${nextTrack.artist}".`;

              const parsed = await generateTextScript(ai, prompt, {
                type: Type.OBJECT,
                properties: { script: { type: Type.STRING } },
                required: ["script"],
              });
              if (parsed?.script) {
                generatedTranscriptFromGemini = String(parsed.script).trim();
                if (betaAi && !lockCountryNeuralAccent) {
                  const interaction: any = await Promise.race([
                    betaAi.interactions.create({
                      model: "gemini-3.8-flash-lite-tts",
                      input: [
                        {
                          type: "text",
                          text: generatedTranscriptFromGemini,
                          annotations: [{ type: "speech_metadata", style: `${pronunciationDirective} ${personalityPrompt.slice(0, 140)}` }],
                        },
                      ],
                      response_format: { type: "audio" },
                      generation_config: {
                        speech_config: [{ language: isEn ? "en-US" : "es-US", voice: geminiVoice(voiceName) }],
                      },
                    }),
                    new Promise<never>((_, rej) => setTimeout(() => rej(new Error("timeout")), 14000)),
                  ]);
                  const b64 = interaction?.output_audio?.data;
                  if (b64) {
                    res.json({
                      transcript: generatedTranscriptFromGemini,
                      audioBase64: b64,
                      mimeType: "audio/wav",
                      audioSegments: [{ audioBase64: b64, mimeType: "audio/wav" }],
                      stationLabel: `${stationName} · ${djName}`,
                      engineUsed: "gemini-alive",
                      sfxCue: resolveSfxCue(djConfig),
                    });
                    return;
                  }
                }
              }
            }
          }
        } catch (geminiErr: any) {
          console.warn("[Announce Gemini -> Unlimited Neural Fallback]", geminiErr?.message || geminiErr);
        }
      }

      // 2. Seamless Zero-Token Natural Neural Synthesis (zero pitch distortion, with real song facts + news + daily tips!)
      const built = buildUnlimitedDjScript({
        djConfig,
        nextTrack: {
          title: String(nextTrack.title),
          artist: String(nextTrack.artist || "Artista"),
        },
        prevTrack: prevTrack?.title
          ? {
              title: String(prevTrack.title),
              artist: String(prevTrack.artist || "Artista"),
            }
          : undefined,
        mode: mode === "welcome" || mode === "manual" ? mode : "intro",
        realContext: enrichedContext,
        songTrivia,
      });

      const finalLines = generatedDuoFromGemini || built.lines;
      const finalTranscript = generatedTranscriptFromGemini || built.transcript;

      if (format === "duo" && finalLines.length >= 2) {
        const safeCoVoice = coHostVoiceName === voiceName ? "Zephyr" : coHostVoiceName;
        const segmentLists = await Promise.all(
          finalLines.map((line, idx) =>
            synthesizeDramaticNeuralSegments(
              line.text,
              idx % 2 === 0 ? voiceName : safeCoVoice,
              language,
              personalityPrompt,
              accentCountry,
              idx < finalLines.length - 1 ? 160 : 0
            )
          )
        );
        const segments = segmentLists.flat();

        res.json({
          transcript: finalTranscript,
          audioBase64: segments[0].audioBase64,
          mimeType: segments[0].mimeType,
          audioSegments: segments,
          stationLabel: `${stationName} · ${djName} & ${coHostName}`,
          engineUsed: "unlimited-neural",
          sfxCue: resolveSfxCue(djConfig),
        });
        return;
      }

      const segments = await synthesizeDramaticNeuralSegments(
        finalTranscript,
        voiceName,
        language,
        personalityPrompt,
        accentCountry
      );

      res.json({
        transcript: finalTranscript,
        audioBase64: segments[0].audioBase64,
        mimeType: segments[0].mimeType,
        audioSegments: segments,
        stationLabel: `${stationName} · ${djName}`,
        engineUsed: "unlimited-neural",
        sfxCue: resolveSfxCue(djConfig),
      });
    } catch (error: any) {
      console.error("[/api/dj/announce]", error);
      res.status(500).json({
        error: error?.message || "No se pudo reproducir la voz del locutor.",
      });
    }
  });

  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true, allowedHosts: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, "dist");
    app.use(express.static(distPath));
    app.get("/{*path}", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  // ==================== REAL-TIME PARTY WEBSOCKET SERVER (/ws/party) ====================
  interface ServerPartyMember {
    id: string;
    name: string;
    isHost: boolean;
    ws: WebSocket;
  }

  interface ServerPartyRoom {
    code: string;
    hostClientId: string;
    members: Map<string, ServerPartyMember>;
    queue: any[];
    currentTrack: any | null;
    isPlaying: boolean;
    positionSec: number;
    updatedAtMs: number;
    djConfig: any | null;
    transitionConfig: any | null;
    allowGuestControl: boolean;
    latestDjBroadcast: any | null;
  }

  const partyRooms = new Map<string, ServerPartyRoom>();
  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: "/ws/party" });

  const makePartyCode = (): string => {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let code = "";
    for (let i = 0; i < 6; i++) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
    return partyRooms.has(code) ? makePartyCode() : code;
  };

  const serializeRoom = (room: ServerPartyRoom) => {
    const elapsed = room.isPlaying ? Math.max(0, (Date.now() - room.updatedAtMs) / 1000) : 0;
    return {
      code: room.code,
      hostClientId: room.hostClientId,
      members: Array.from(room.members.values()).map((m) => ({
        id: m.id,
        name: m.name,
        isHost: m.id === room.hostClientId,
      })),
      queue: room.queue,
      currentTrack: room.currentTrack,
      isPlaying: room.isPlaying,
      positionSec: Number((room.positionSec + elapsed).toFixed(2)),
      updatedAtMs: Date.now(),
      djConfig: room.djConfig,
      transitionConfig: room.transitionConfig,
      allowGuestControl: room.allowGuestControl,
      latestDjBroadcast: room.latestDjBroadcast,
    };
  };

  const sendSafe = (ws: WebSocket, payload: unknown) => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  };

  const broadcastToRoom = (room: ServerPartyRoom, payload: unknown, exceptClientId?: string) => {
    const msg = JSON.stringify(payload);
    for (const member of room.members.values()) {
      if (exceptClientId && member.id === exceptClientId) continue;
      if (member.ws.readyState === WebSocket.OPEN) {
        member.ws.send(msg);
      }
    }
  };

  wss.on("connection", (ws: WebSocket) => {
    const clientId = `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    let activeRoomCode: string | null = null;
    (ws as any).__isAlive = true;
    ws.on("pong", () => {
      (ws as any).__isAlive = true;
    });

    const leaveCurrentRoom = () => {
      if (!activeRoomCode) return;
      const room = partyRooms.get(activeRoomCode);
      activeRoomCode = null;
      if (!room) return;
      room.members.delete(clientId);
      if (room.members.size === 0) {
        partyRooms.delete(room.code);
        return;
      }
      if (room.hostClientId === clientId) {
        const nextHost = room.members.values().next().value;
        if (nextHost) {
          room.hostClientId = nextHost.id;
          nextHost.isHost = true;
        }
      }
      broadcastToRoom(room, {
        type: "party:state",
        senderId: clientId,
        serverNow: Date.now(),
        state: serializeRoom(room),
      });
    };

    ws.on("message", (raw) => {
      let msg: any;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        return;
      }

      if (msg?.type === "party:create") {
        leaveCurrentRoom();
        const code = makePartyCode();
        const memberName = String(msg.name || msg.memberName || "Anfitrión").trim().slice(0, 28) || "Anfitrión";
        const room: ServerPartyRoom = {
          code,
          hostClientId: clientId,
          members: new Map([
            [clientId, { id: clientId, name: memberName, isHost: true, ws }],
          ]),
          queue: Array.isArray(msg.queue) ? msg.queue.slice(0, 250) : [],
          currentTrack: msg.currentTrack || null,
          isPlaying: Boolean(msg.isPlaying),
          positionSec: Math.max(0, Number(msg.positionSec) || 0),
          updatedAtMs: Date.now(),
          djConfig: msg.djConfig || null,
          transitionConfig: msg.transitionConfig || null,
          allowGuestControl: Boolean(msg.allow ?? msg.allowGuestControl),
          latestDjBroadcast: null,
        };
        partyRooms.set(code, room);
        activeRoomCode = code;
        sendSafe(ws, {
          type: "party:created",
          clientId,
          isHost: true,
          serverNow: Date.now(),
          state: serializeRoom(room),
        });
        return;
      }

      if (msg?.type === "party:join") {
        const cleanCode = String(msg.code || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
        const room = partyRooms.get(cleanCode);
        if (!room) {
          sendSafe(ws, {
            type: "party:error",
            message: "No existe ninguna Party activa con ese código.",
          });
          return;
        }
        leaveCurrentRoom();
        const memberName = String(msg.name || msg.memberName || "Invitado").trim().slice(0, 28) || "Invitado";
        room.members.set(clientId, { id: clientId, name: memberName, isHost: false, ws });
        activeRoomCode = cleanCode;
        const snapshot = serializeRoom(room);
        sendSafe(ws, {
          type: "party:joined",
          clientId,
          isHost: false,
          serverNow: Date.now(),
          state: snapshot,
        });
        broadcastToRoom(
          room,
          {
            type: "party:state",
            senderId: clientId,
            serverNow: Date.now(),
            state: snapshot,
          },
          clientId
        );
        return;
      }

      if (msg?.type === "party:leave") {
        leaveCurrentRoom();
        sendSafe(ws, { type: "party:left" });
        return;
      }

      if (!activeRoomCode) return;
      const room = partyRooms.get(activeRoomCode);
      if (!room) return;

      const isHost = room.hostClientId === clientId;

      if (msg?.type === "party:toggle_guest_control") {
        if (!isHost) return;
        room.allowGuestControl = Boolean(msg.allow ?? msg.allowGuestControl);
        broadcastToRoom(room, {
          type: "party:state",
          senderId: clientId,
          serverNow: Date.now(),
          state: serializeRoom(room),
        });
        return;
      }

      if (msg?.type === "party:sync_playback") {
        if (!isHost && !room.allowGuestControl) return;
        if (Array.isArray(msg.queue)) room.queue = msg.queue.slice(0, 250);
        if (msg.currentTrack !== undefined) room.currentTrack = msg.currentTrack;
        if (typeof msg.isPlaying === "boolean") room.isPlaying = msg.isPlaying;
        if (typeof msg.positionSec === "number" && Number.isFinite(msg.positionSec)) {
          room.positionSec = Math.max(0, msg.positionSec);
        }
        room.updatedAtMs = Date.now();
        if (msg.djConfig !== undefined) room.djConfig = msg.djConfig;
        if (msg.transitionConfig !== undefined) room.transitionConfig = msg.transitionConfig;

        broadcastToRoom(
          room,
          {
            type: "party:state",
            senderId: clientId,
            serverNow: Date.now(),
            forceSeek: Boolean(msg.forceSeek),
            state: serializeRoom(room),
          },
          clientId
        );
        return;
      }

      if (msg?.type === "party:heartbeat") {
        if (!isHost) return;
        if (typeof msg.positionSec === "number" && Number.isFinite(msg.positionSec)) {
          room.positionSec = Math.max(0, msg.positionSec);
        }
        if (typeof msg.isPlaying === "boolean") {
          room.isPlaying = msg.isPlaying;
        }
        room.updatedAtMs = Date.now();
        broadcastToRoom(
          room,
          {
            type: "party:state",
            senderId: clientId,
            serverNow: Date.now(),
            state: serializeRoom(room),
          },
          clientId
        );
        return;
      }

      if (msg?.type === "party:dj_broadcast") {
        if (!isHost && !room.allowGuestControl) return;
        const b = msg.broadcast;
        if (!b || !b.transcript) return;
        const normalized = {
          id: String(b.id || `dj-${Date.now()}`),
          transcript: String(b.transcript),
          stationLabel: String(b.stationLabel || "Wavly FM"),
          audioBase64: b.audioBase64,
          audioSegments: Array.isArray(b.audioSegments) ? b.audioSegments : undefined,
          trackTitle: String(b.trackTitle || ""),
          timestamp: Date.now(),
        };
        room.latestDjBroadcast = normalized;
        broadcastToRoom(
          room,
          {
            type: "party:dj_broadcast",
            senderId: clientId,
            broadcast: normalized,
          },
          clientId
        );
      }
    });

    ws.on("close", () => {
      leaveCurrentRoom();
    });
  });

  const pingInterval = setInterval(() => {
    for (const client of wss.clients) {
      if ((client as any).__isAlive === false) {
        client.terminate();
        continue;
      }
      (client as any).__isAlive = false;
      client.ping();
    }
  }, 25000);

  wss.on("close", () => clearInterval(pingInterval));

  server.listen(PORT, "0.0.0.0", () => {
    console.log(`Wavly server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
