/**
 * The parts of a music video that aren't the song (a spoken intro, a skit, a long outro), from SponsorBlock's
 * community database (https://sponsor.ajay.app). Asked by the first 4 characters of the video ID's SHA-256, so
 * SponsorBlock never learns which video plays; the answer covers every video with that prefix.
 */

const API = "https://sponsor.ajay.app/api/skipSegments";
const CATEGORIES = encodeURIComponent(JSON.stringify(["music_offtopic"]));

export interface Segment {
  start: number;
  end: number;
}

interface RawSegment {
  segment?: [number, number];
  actionType?: string;
}

const cache = new Map<string, Promise<Segment[]>>();
const CACHE_MAX = 500;

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function fetchSegments(id: string): Promise<Segment[]> {
  let raw: RawSegment[];
  // Web Crypto only exists on secure pages (https, localhost, the apps); a server opened over plain http on the
  // network asks by the video ID instead.
  if (globalThis.crypto?.subtle) {
    const prefix = (await sha256Hex(id)).slice(0, 4);
    const res = await fetch(`${API}/${prefix}?categories=${CATEGORIES}`, { signal: AbortSignal.timeout(6000) });
    if (res.status === 404) return [];
    if (!res.ok) throw new Error(`SponsorBlock ${res.status}`);
    const videos = (await res.json()) as { videoID?: string; segments?: RawSegment[] }[];
    raw = videos.find((v) => v.videoID === id)?.segments ?? [];
  } else {
    const res = await fetch(`${API}?videoID=${encodeURIComponent(id)}&categories=${CATEGORIES}`, { signal: AbortSignal.timeout(6000) });
    if (res.status === 404) return [];
    if (!res.ok) throw new Error(`SponsorBlock ${res.status}`);
    raw = (await res.json()) as RawSegment[];
  }
  return raw
    .filter((s) => (!s.actionType || s.actionType === "skip") && Array.isArray(s.segment))
    .map((s) => ({ start: Number(s.segment![0]), end: Number(s.segment![1]) }))
    .filter((s) => Number.isFinite(s.start) && Number.isFinite(s.end) && s.end - s.start >= 1)
    .sort((a, b) => a.start - b.start);
}

/** The video's non-music segments, in order; empty when none are known or SponsorBlock can't be reached. */
export function offTopicSegments(id: string): Promise<Segment[]> {
  const known = cache.get(id);
  if (known) return known;
  const job = fetchSegments(id).catch(() => {
    cache.delete(id); // offline or down: ask again next time
    return [] as Segment[];
  });
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
  cache.set(id, job);
  return job;
}
