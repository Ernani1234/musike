import { msg } from "./i18n.js";
import { sanitizeTrack, type LibraryStorage } from "./library.js";
import { HttpError, type Track } from "./types.js";

// No Node-only imports here: the Android app runs this same module, with its own storage (like library.ts).

/**
 * What was listened to, for the year in review ("Retrospectiva"). A track counts once it has played for 30 seconds,
 * as Spotify counts a stream; the app reports the seconds actually heard and the local date and hour. Kept per year
 * and summed (no list of every play), so the file stays small, and apart from the library, so loading the library
 * doesn't carry it.
 */

interface TrackTally {
  track: Track;
  plays: number;
  seconds: number;
}

interface YearLog {
  plays: number;
  seconds: number;
  tracks: Record<string, TrackTally>;
  /** Seconds per month (0-11), per hour of the day (0-23) and per day ("MM-DD"). */
  months: number[];
  hours: number[];
  days: Record<string, number>;
  /** First listen counted this year (epoch ms). */
  since: number;
}

interface StatsFile {
  version: 1;
  years: Record<string, YearLog>;
}

/** One listen, as the app reports it: local calendar time, so a server in another time zone files it right. */
export interface Listen {
  track: Track;
  seconds: number;
  year: number;
  month: number;
  day: number;
  hour: number;
}

export interface RecapTrack {
  track: Track;
  plays: number;
  minutes: number;
}

export interface RecapArtist {
  name: string;
  artistId?: string;
  /** Cover of their most played track: there's no artist photo in the log. */
  art: string;
  plays: number;
  minutes: number;
}

/** The year in review, summed up for the page. */
export interface Recap {
  year: number;
  /** Other years with a recap, newest first. */
  years: number[];
  since: number;
  plays: number;
  minutes: number;
  trackCount: number;
  artistCount: number;
  topTracks: RecapTrack[];
  topArtists: RecapArtist[];
  /** Minutes per month (12) and per hour of the day (24). */
  months: number[];
  hours: number[];
  topDay: { month: number; day: number; minutes: number } | null;
  /** Most days in a row with some listening. */
  streak: number;
}

export const MIN_SECONDS = 30;
/** Most played tracks returned (the page shows 5; all of them can be saved as a playlist), and artists. */
const TOP_TRACKS = 50;
const TOP_ARTISTS = 5;

let storage: LibraryStorage | null = null;
let state: StatsFile | null = null;
let writeChain: Promise<void> = Promise.resolve();
let pending: ReturnType<typeof setTimeout> | null = null;

/** Set once at startup, before any request. */
export function useStatsStorage(s: LibraryStorage) {
  storage = s;
  state = null;
}

async function load(): Promise<StatsFile> {
  if (state) return state;
  if (!storage) throw new Error("Stats storage not configured");
  let parsed: StatsFile | null = null;
  try {
    const json = await storage.read();
    parsed = json ? (JSON.parse(json) as StatsFile) : null;
  } catch {
    parsed = null; // unreadable: start over rather than break playback
  }
  state = parsed?.version === 1 && parsed.years && typeof parsed.years === "object" ? parsed : { version: 1, years: {} };
  return state;
}

/** Listens come every few minutes: they're written a few seconds later, several at once. */
function persistSoon() {
  if (pending) return;
  pending = setTimeout(() => {
    pending = null;
    const snapshot = JSON.stringify(state);
    writeChain = writeChain.then(() => storage!.write(snapshot)).catch(() => {});
  }, 5000);
}

const int = (v: unknown, min: number, max: number): number | null =>
  typeof v === "number" && Number.isInteger(v) && v >= min && v <= max ? v : null;

/** Checks a listen sent by the app. */
export function sanitizeListen(input: unknown): Listen {
  const l = (input ?? {}) as Record<string, unknown>;
  const track = sanitizeTrack(l.track);
  const seconds = typeof l.seconds === "number" && Number.isFinite(l.seconds) ? Math.round(l.seconds) : NaN;
  const year = int(l.year, 2000, 2200);
  const month = int(l.month, 1, 12);
  const day = int(l.day, 1, 31);
  const hour = int(l.hour, 0, 23);
  // A single listen longer than 4 hours is a clock gone wrong, not music.
  if (!(seconds >= MIN_SECONDS && seconds <= 4 * 3600) || year === null || month === null || day === null || hour === null) {
    throw new HttpError(400, msg("invalidListen"));
  }
  return { track, seconds, year, month, day, hour };
}

export async function recordListen(l: Listen): Promise<void> {
  const s = await load();
  const key = String(l.year);
  const log = (s.years[key] ??= {
    plays: 0,
    seconds: 0,
    tracks: {},
    months: Array(12).fill(0),
    hours: Array(24).fill(0),
    days: {},
    since: Date.now(),
  });
  log.plays += 1;
  log.seconds += l.seconds;
  const tally = (log.tracks[l.track.id] ??= { track: l.track, plays: 0, seconds: 0 });
  tally.track = l.track; // newest title and cover
  tally.plays += 1;
  tally.seconds += l.seconds;
  log.months[l.month - 1] += l.seconds;
  log.hours[l.hour] += l.seconds;
  const day = `${String(l.month).padStart(2, "0")}-${String(l.day).padStart(2, "0")}`;
  log.days[day] = (log.days[day] ?? 0) + l.seconds;
  persistSoon();
}

/** The main credited artist: "A, B" and "A & B" credit A first; "A feat. B" too. */
function mainArtist(artist: string): string {
  return artist.split(/\s*(?:,|&| feat\.? | ft\.? | x )\s*/i)[0]!.trim();
}

const minutes = (seconds: number) => Math.round(seconds / 60);

/** The longest run of consecutive days with listening in the year. */
function longestStreak(year: number, days: Record<string, number>): number {
  const dates = Object.keys(days)
    .map((d) => Date.UTC(year, Number(d.slice(0, 2)) - 1, Number(d.slice(3, 5))))
    .sort((a, b) => a - b);
  let best = 0;
  let run = 0;
  let prev = -Infinity;
  for (const at of dates) {
    run = at - prev === 86_400_000 ? run + 1 : 1;
    best = Math.max(best, run);
    prev = at;
  }
  return best;
}

/** The year in review, or null when nothing was counted that year. */
export async function recap(year: number): Promise<Recap | null> {
  const s = await load();
  const log = s.years[String(year)];
  const years = Object.keys(s.years)
    .map(Number)
    .filter((y) => s.years[String(y)]!.plays > 0)
    .sort((a, b) => b - a);
  if (!log || !log.plays) return null;

  const tallies = Object.values(log.tracks);
  const topTracks = [...tallies]
    .sort((a, b) => b.seconds - a.seconds || b.plays - a.plays)
    .slice(0, TOP_TRACKS)
    .map((t) => ({ track: t.track, plays: t.plays, minutes: minutes(t.seconds) }));

  const artists = new Map<string, { name: string; artistId?: string; seconds: number; plays: number; best: TrackTally }>();
  for (const t of tallies) {
    const name = mainArtist(t.track.artist);
    if (!name) continue;
    const key = name.toLowerCase();
    const a = artists.get(key) ?? { name, seconds: 0, plays: 0, best: t };
    a.seconds += t.seconds;
    a.plays += t.plays;
    if (t.seconds > a.best.seconds) a.best = t;
    a.artistId ??= t.track.artistId;
    artists.set(key, a);
  }
  const topArtists = [...artists.values()]
    .sort((a, b) => b.seconds - a.seconds)
    .slice(0, TOP_ARTISTS)
    .map((a) => ({ name: a.name, artistId: a.artistId, art: a.best.track.art || a.best.track.thumb, plays: a.plays, minutes: minutes(a.seconds) }));

  const [dayKey, daySeconds] = Object.entries(log.days).sort((a, b) => b[1] - a[1])[0] ?? [];
  return {
    year,
    years,
    since: log.since,
    plays: log.plays,
    minutes: minutes(log.seconds),
    trackCount: tallies.length,
    artistCount: artists.size,
    topTracks,
    topArtists,
    months: log.months.map(minutes),
    hours: log.hours.map(minutes),
    topDay: dayKey ? { month: Number(dayKey.slice(0, 2)), day: Number(dayKey.slice(3, 5)), minutes: minutes(daySeconds!) } : null,
    streak: longestStreak(year, log.days),
  };
}

/** Writes what's waiting now (server shutting down). */
export function flushStats(): Promise<void> {
  if (!pending) return writeChain;
  clearTimeout(pending);
  pending = null;
  const snapshot = JSON.stringify(state);
  writeChain = writeChain.then(() => storage!.write(snapshot)).catch(() => {});
  return writeChain;
}
