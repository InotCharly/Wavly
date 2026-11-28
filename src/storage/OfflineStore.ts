import type { OfflineTrackRecord, Track } from "../types";

const DB_NAME = "frecuencia99_offline_db";
const DB_VERSION = 2;
const STORE_NAME = "tracks";
const SFX_STORE_NAME = "sfx";

interface StoredEntry extends OfflineTrackRecord {
  blob: Blob;
}

export interface StoredSfxEntry {
  id: string;
  name: string;
  mimeType: string;
  blob: Blob;
  createdAt: number;
}

const objectUrlCache = new Map<string, string>();
const sfxUrlCache = new Map<string, string>();

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(SFX_STORE_NAME)) {
        db.createObjectStore(SFX_STORE_NAME, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("No se pudo abrir la base sin conexión."));
  });
}

export function getOfflineStorageId(track: Pick<Track, "id" | "youtubeId" | "title" | "artist">): string {
  if (track.youtubeId) return `yt-${track.youtubeId}`;
  return `loc-${track.title.toLowerCase().trim()}::${track.artist.toLowerCase().trim()}`;
}

export async function saveOfflineAudioBlob(
  track: Track,
  blob: Blob,
  mimeType: string,
  isPreviewOnly: boolean
): Promise<OfflineTrackRecord> {
  const db = await openDb();
  const storageId = getOfflineStorageId(track);
  const record: StoredEntry = {
    id: storageId,
    track: {
      ...track,
      id: storageId,
    },
    blob,
    mimeType: mimeType || blob.type || "audio/mp4",
    sizeBytes: blob.size,
    isPreviewOnly,
    savedAt: Date.now(),
  };

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error("Error guardando audio sin conexión."));
  });

  // Update cached object URL cleanly
  const prevUrl = objectUrlCache.get(storageId);
  if (prevUrl) {
    URL.revokeObjectURL(prevUrl);
  }
  objectUrlCache.set(storageId, URL.createObjectURL(blob));

  return {
    id: record.id,
    track: record.track,
    mimeType: record.mimeType,
    sizeBytes: record.sizeBytes,
    isPreviewOnly: record.isPreviewOnly,
    savedAt: record.savedAt,
  };
}

export async function listOfflineTracks(): Promise<OfflineTrackRecord[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const req = tx.objectStore(STORE_NAME).getAll();
    req.onsuccess = () => {
      const items = ((req.result as StoredEntry[]) || []).map((entry) => ({
        id: entry.id,
        track: entry.track,
        mimeType: entry.mimeType,
        sizeBytes: entry.sizeBytes,
        isPreviewOnly: entry.isPreviewOnly,
        savedAt: entry.savedAt,
      }));
      items.sort((a, b) => b.savedAt - a.savedAt);
      resolve(items);
    };
    req.onerror = () => reject(req.error || new Error("Error leyendo descargas sin conexión."));
  });
}

export async function getOfflinePlayableTrack(
  trackOrId: Track | string
): Promise<Track | null> {
  const db = await openDb();
  const storageId =
    typeof trackOrId === "string" ? trackOrId : getOfflineStorageId(trackOrId);

  const entry = await new Promise<StoredEntry | undefined>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const req = tx.objectStore(STORE_NAME).get(storageId);
    req.onsuccess = () => resolve(req.result as StoredEntry | undefined);
    req.onerror = () => reject(req.error);
  });

  if (!entry) return null;

  let url = objectUrlCache.get(storageId);
  if (!url) {
    url = URL.createObjectURL(entry.blob);
    objectUrlCache.set(storageId, url);
  }

  return {
    ...entry.track,
    url,
    youtubeId: undefined, // Force HTMLAudioElement local Blob playback even without internet!
    source: entry.track.source,
  };
}

export async function getFullOfflinePlayableTrack(
  track: Track
): Promise<Track | null> {
  const db = await openDb();
  const storageId = getOfflineStorageId(track);
  const entry = await new Promise<StoredEntry | undefined>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const req = tx.objectStore(STORE_NAME).get(storageId);
    req.onsuccess = () => resolve(req.result as StoredEntry | undefined);
    req.onerror = () => reject(req.error);
  });
  if (!entry || entry.isPreviewOnly) return null;

  let url = objectUrlCache.get(storageId);
  if (!url) {
    url = URL.createObjectURL(entry.blob);
    objectUrlCache.set(storageId, url);
  }

  return {
    ...entry.track,
    id: track.id,
    url,
    youtubeId: undefined,
    source: entry.track.source,
  };
}

export async function deleteOfflineTrack(storageId: string): Promise<void> {
  const db = await openDb();
  const prevUrl = objectUrlCache.get(storageId);
  if (prevUrl) {
    URL.revokeObjectURL(prevUrl);
    objectUrlCache.delete(storageId);
  }

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).delete(storageId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// ==================== CUSTOM DJ SOUND EFFECTS & JINGLES ====================

export async function saveCustomSfxFile(file: File): Promise<{ id: string; name: string }> {
  const db = await openDb();
  const id = `sfx-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const entry: StoredSfxEntry = {
    id,
    name: file.name.replace(/\.[^/.]+$/, "") || "Sonido personalizado",
    mimeType: file.type || "audio/mpeg",
    blob: file,
    createdAt: Date.now(),
  };

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(SFX_STORE_NAME, "readwrite");
    tx.objectStore(SFX_STORE_NAME).put(entry);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error("Error guardando sonido de cabina."));
  });

  sfxUrlCache.set(id, URL.createObjectURL(file));
  return { id, name: entry.name };
}

export async function getCustomSfxArrayBuffer(sfxId: string): Promise<ArrayBuffer | null> {
  if (!sfxId) return null;
  const db = await openDb();
  const entry = await new Promise<StoredSfxEntry | undefined>((resolve, reject) => {
    const tx = db.transaction(SFX_STORE_NAME, "readonly");
    const req = tx.objectStore(SFX_STORE_NAME).get(sfxId);
    req.onsuccess = () => resolve(req.result as StoredSfxEntry | undefined);
    req.onerror = () => reject(req.error);
  });
  if (!entry?.blob) return null;
  return entry.blob.arrayBuffer();
}

export async function getCustomSfxObjectUrl(sfxId: string): Promise<string | null> {
  if (!sfxId) return null;
  const cached = sfxUrlCache.get(sfxId);
  if (cached) return cached;
  const db = await openDb();
  const entry = await new Promise<StoredSfxEntry | undefined>((resolve, reject) => {
    const tx = db.transaction(SFX_STORE_NAME, "readonly");
    const req = tx.objectStore(SFX_STORE_NAME).get(sfxId);
    req.onsuccess = () => resolve(req.result as StoredSfxEntry | undefined);
    req.onerror = () => reject(req.error);
  });
  if (!entry?.blob) return null;
  const url = URL.createObjectURL(entry.blob);
  sfxUrlCache.set(sfxId, url);
  return url;
}

export async function deleteCustomSfx(sfxId: string): Promise<void> {
  const prev = sfxUrlCache.get(sfxId);
  if (prev) {
    URL.revokeObjectURL(prev);
    sfxUrlCache.delete(sfxId);
  }
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(SFX_STORE_NAME, "readwrite");
    tx.objectStore(SFX_STORE_NAME).delete(sfxId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
