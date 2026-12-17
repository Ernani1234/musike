import { Innertube } from "youtubei.js";
import type { Lang } from "./i18n.js";
import { text, withClient } from "./search.js";

/**
 * A track's audio asked straight from YouTube's API, without yt-dlp. The Android app plays it this way, and the
 * server falls back to it when yt-dlp fails (YouTube's bot check on some connections, an outdated yt-dlp).
 *
 * YouTube only serves the first megabyte of a stream to most clients unless the request carries a proof-of-origin
 * token. A few clients don't need one; VISIONOS (the Apple Vision Pro app) is the one yt-dlp itself relies on, and
 * its URLs need no deciphering either. When YouTube changes that, the list of clients can be updated remotely
 * (mobile/streaming.json in the repository) without shipping a new version.
 */

export const DEFAULT_CLIENTS = ["VISIONOS"];
const REMOTE_CONFIG = "https://raw.githubusercontent.com/Ernani1234/musike/main/mobile/streaming.json";

export interface DirectAudio {
  url: string;
  mime: string;
  title: string;
  duration: number;
  /** When the URL stops working (ms). */
  expiresAt: number;
}

export const validClients = (v: unknown): string[] | null =>
  Array.isArray(v) && v.length > 0 && v.every((c) => typeof c === "string" && /^[A-Z_]{2,30}$/.test(c)) ? (v as string[]) : null;

/**
 * The client list published in the repository, or null when it can't be read. `clients` is the list for the server
 * and Android; a platform can have its own (`ios`).
 */
export async function fetchRemoteClients(key: "clients" | "ios" = "clients"): Promise<string[] | null> {
  try {
    const res = await fetch(REMOTE_CONFIG, { signal: AbortSignal.timeout(6000) });
    return validClients(((await res.json()) as Record<string, unknown>)[key]);
  } catch {
    return null; // offline or no config: keep what we have
  }
}

const PRODUCER_CLIENT = "IOS_PRODUCER";
let producerSession: Promise<Innertube> | null = null;

/** A session that identifies as yt-dlp's IOS_PRODUCER client; kept apart from the shared session. */
function producer(): Promise<Innertube> {
  producerSession ??= Innertube.create({ retrieve_player: false, fetch: (input, init) => fetch(input, init) }).then((yt) => {
    Object.assign(yt.session.context.client, {
      clientName: PRODUCER_CLIENT,
      clientVersion: "0.147.945",
      deviceMake: "Apple",
      deviceModel: "iPhone16,2",
      osName: "iPhone",
      osVersion: "18.3.2.22D82",
      userAgent: "com.google.ios.youtubeproducer/0.147.945 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)",
    });
    return yt;
  });
  return producerSession;
}

/** Tries each client in turn. Throws with YouTube's reason (or an empty message) when none of them has audio. */
export async function directAudio(id: string, clients: string[], lang?: Lang): Promise<DirectAudio> {
  let reason = "";
  for (const client of clients) {
    try {
      const info: any =
        client === PRODUCER_CLIENT
          ? await (await producer()).getBasicInfo(id)
          : await withClient((yt) => yt.getBasicInfo(id, { client: client as never }), lang);
      const status = info.playability_status;
      if (client === PRODUCER_CLIENT) console.warn(`IOS_PRODUCER ${id} playability ${status?.status} ${text(status?.reason)}`);
      if (status?.status && status.status !== "OK") {
        reason = text(status.reason) || reason;
        continue;
      }
      const formats: any[] = [...(info.streaming_data?.adaptive_formats ?? []), ...(info.streaming_data?.formats ?? [])].filter(
        (f) => f.has_audio && !f.has_video && typeof f.url === "string",
      );
      // AAC (m4a) first: it plays everywhere. Highest bitrate within the same kind.
      const best = formats.sort(
        (a, b) => Number(b.mime_type?.startsWith("audio/mp4")) - Number(a.mime_type?.startsWith("audio/mp4")) || (b.bitrate ?? 0) - (a.bitrate ?? 0),
      )[0];
      if (!best) continue;
      const expire = Number(new URL(best.url).searchParams.get("expire")) * 1000;
      return {
        url: best.url,
        mime: best.mime_type?.startsWith("audio/webm") ? "audio/webm" : "audio/mp4",
        title: info.basic_info?.title ?? "",
        duration: info.basic_info?.duration ?? 0,
        expiresAt: expire || Date.now() + 3 * 3600_000,
      };
    } catch (e) {
      if (client === PRODUCER_CLIENT) console.warn(`IOS_PRODUCER ${id} threw ${(e as Error).message}`);
      reason = (e as Error).message || reason;
    }
  }
  throw new Error(reason);
}

const loudnessMemo = new Map<string, Promise<number | null>>();
const LOUDNESS_MEMO_MAX = 2000;

/**
 * How loud YouTube measured a track's audio, in dB above its reference level (positive: louder than it). YouTube's
 * own player turns those tracks down so one song isn't much louder than the next; Musike does the same with it.
 * Null when YouTube doesn't say. Remembered, since it never changes.
 */
export function loudnessOf(id: string, clients: string[] = DEFAULT_CLIENTS): Promise<number | null> {
  const known = loudnessMemo.get(id);
  if (known) return known;
  const job = (async () => {
    for (const client of clients) {
      try {
        const info: any = await withClient((yt) => yt.getBasicInfo(id, { client: client as never }));
        const formats: any[] = info.streaming_data?.adaptive_formats ?? [];
        const db = formats.find((f) => f.has_audio && !f.has_video && typeof f.loudness_db === "number")?.loudness_db;
        if (typeof db === "number" && Number.isFinite(db)) return Math.round(db * 100) / 100;
      } catch {
        // try the next client
      }
    }
    return null;
  })();
  if (loudnessMemo.size >= LOUDNESS_MEMO_MAX) loudnessMemo.delete(loudnessMemo.keys().next().value!);
  loudnessMemo.set(id, job);
  // A failure isn't remembered: the next track change asks again.
  job.then((db) => db === null && loudnessMemo.delete(id)).catch(() => loudnessMemo.delete(id));
  return job;
}
