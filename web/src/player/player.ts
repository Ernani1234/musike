import { create } from "zustand";
import { getT, useT } from "../i18n";
import { api, capabilities, explainStreamError, streamSource, systemMedia, type ApiError, type ErrorCode } from "../lib/api";
import { createAudio } from "../lib/audio";
import { desktop, type DesktopPresence } from "../lib/desktop";
import { shuffled } from "../lib/format";
import { offTopicSegments, type Segment } from "../lib/sponsorblock";
import type { Track } from "../lib/types";
import { useLibrary } from "../stores/library";
import { openSettings } from "../stores/system";
import { toast } from "../stores/ui";

export type Repeat = "off" | "all" | "one";
/** A code translated where it is shown (so switching languages updates it), or a server error already in the right language. */
export type StatusNote = "findingClip" | "preparingHd" | "loadingVideo" | "fetchingRadio" | { error: string };
export type Status = "idle" | "loading" | "playing" | "paused" | "error";
type Kind = "audio" | "video";

/** Pause when this runs out: after a number of minutes, or at the end of the track that is playing. */
export type SleepTimer = { kind: "minutes"; minutes: number; endsAt: number } | { kind: "track" };
type Quality = "sd" | "hd";

interface PlayerState {
  queue: Track[];
  /** Queue order before shuffle was turned on, restored when it is turned off. */
  original: Track[] | null;
  index: number;
  status: Status;
  /** What playback is busy with (or why it failed), shown instead of the artist. See `useStatusText`. */
  statusText: StatusNote | null;
  /** Which media element is driving playback right now. */
  mediaKind: Kind;
  /** Set when Video mode is on but the current song has no music video on YouTube. */
  videoNote: "noClip" | null;
  /** Intrinsic width/height of the current video, so vertical videos get a vertical stage. */
  videoAspect: number;
  position: number;
  duration: number;
  buffered: number;
  volume: number;
  muted: boolean;
  shuffle: boolean;
  repeat: Repeat;
  preferVideo: boolean;
  quality: Quality;
  autoRadio: boolean;
  /** Turn tracks YouTube measured as loud down to the level of the rest, as YouTube does. */
  normalize: boolean;
  /** Skip the parts of music videos that aren't the song (SponsorBlock's "non-music" segments). */
  skipNonMusic: boolean;
  /** Desktop app: show what plays on the person's Discord profile ("Listening to"). */
  discord: boolean;
  /** Deliberately not persisted: a timer set one night shouldn't silence the app the next day. */
  sleepTimer: SleepTimer | null;

  playList: (tracks: Track[], start?: number) => void;
  playTrack: (track: Track) => void;
  playNext: (track: Track) => void;
  addToQueue: (track: Track) => void;
  removeAt: (i: number) => void;
  jumpTo: (i: number) => void;
  clearUpcoming: () => void;
  startRadio: (track: Track) => Promise<void>;
  toggle: () => void;
  next: () => void;
  prev: () => void;
  seek: (seconds: number) => void;
  setVolume: (v: number) => void;
  toggleMute: () => void;
  toggleShuffle: () => void;
  cycleRepeat: () => void;
  setPreferVideo: (on: boolean) => void;
  setQuality: (q: Quality) => void;
  setAutoRadio: (on: boolean) => void;
  setNormalize: (on: boolean) => void;
  setSkipNonMusic: (on: boolean) => void;
  setDiscord: (on: boolean) => void;
  /** Minutes, "track" (stop at the end of the current track), or null to turn it off. */
  setSleepTimer: (choice: number | "track" | null) => void;
}

// Media elements live outside React so playback survives any re-render or route change.
// On iOS this is the native player behind the same API (see lib/audio.ts).
const audio = createAudio();

export const videoEl = document.createElement("video");
videoEl.playsInline = true;
videoEl.preload = "auto";
videoEl.setAttribute("playsinline", "");
videoEl.className = "block h-full w-full object-contain bg-black";

const mediaFor = (k: Kind): HTMLMediaElement => (k === "video" ? videoEl : audio);

let loaded: { id: string; kind: Kind; quality: Quality } | null = null;
let pendingSeek = 0;
let token = 0;
let recordedToken = -1;

/**
 * The playing video's non-music segments (SponsorBlock), and which of them were already skipped: each one is
 * skipped once, so going back into one on purpose plays it.
 */
let segments: Segment[] = [];
const skippedSegments = new Set<Segment>();

/**
 * Year in review: the seconds of the playing track actually heard (seeks and stalls don't count). Reported when
 * the track is left or ends, if it reaches 30 seconds. The song is what counts, also when its music video plays.
 */
let heard: { track: Track | null; seconds: number; last: number } = { track: null, seconds: 0, last: -1 };

function reportListen() {
  const { track, seconds } = heard;
  heard = { track: null, seconds: 0, last: -1 };
  if (!track || seconds < 30) return;
  const now = new Date();
  api
    .recordListen({
      track,
      seconds: Math.round(seconds),
      year: now.getFullYear(),
      month: now.getMonth() + 1,
      day: now.getDate(),
      hour: now.getHours(),
    })
    .catch(() => {});
}

/** Volume normalization: the playing track's volume factor (1 = as it comes), and each factor looked up so far. */
let gain = 1;
const gains = new Map<string, number>();
/** Never quieter than this, whatever YouTube says. */
const GAIN_FLOOR = 0.3;

/**
 * YouTube's loudness for a track (dB above its reference) as a volume factor. Like YouTube's own player, it only
 * turns loud tracks down: a media element can't play louder than its volume 1.
 */
const gainFromDb = (db: number | null) => (db !== null && db > 0 ? Math.max(GAIN_FLOOR, 10 ** (-db / 20)) : 1);

function loadGain(id: string): Promise<number> {
  const known = gains.get(id);
  if (known !== undefined) return Promise.resolve(known);
  return api.loudness(id).then(
    (db) => {
      const g = gainFromDb(db);
      gains.set(id, g);
      return g;
    },
    () => 1, // unknown this time: played as it comes, asked again next time
  );
}

/** The volume the media elements get: the person's choice, times the track's factor when normalizing. */
function applyVolume() {
  const s = usePlayer.getState();
  audio.volume = videoEl.volume = s.normalize ? s.volume * gain : s.volume;
}

const STORAGE_KEY = "musike:player";

interface Saved {
  queue: Track[];
  original: Track[] | null;
  index: number;
  position: number;
  volume: number;
  muted: boolean;
  shuffle: boolean;
  repeat: Repeat;
  preferVideo: boolean;
  quality: Quality;
  autoRadio: boolean;
  normalize: boolean;
  skipNonMusic: boolean;
  discord: boolean;
}

function readSaved(): Partial<Saved> {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") as Partial<Saved>;
  } catch {
    return {};
  }
}

const saved = readSaved();

/**
 * Songs from YouTube Music are "art tracks": audio with a still cover. In Video mode we play the
 * song's music video instead. Song id → video id, or null when YouTube has no clip for it.
 */
const clipFor = new Map<string, string | null>();
const clipLookups = new Map<string, Promise<string | null>>();

function lookupClip(track: Track): Promise<string | null> {
  if (track.kind === "video") return Promise.resolve(track.id);
  if (clipFor.has(track.id)) return Promise.resolve(clipFor.get(track.id)!);
  let lookup = clipLookups.get(track.id);
  if (!lookup) {
    lookup = api
      .videoFor(track)
      .then(
        (v) => {
          const id = v?.id ?? null;
          clipFor.set(track.id, id);
          return id;
        },
        () => null, // network hiccup: don't remember it, try again next time
      )
      .finally(() => clipLookups.delete(track.id));
    clipLookups.set(track.id, lookup);
  }
  return lookup;
}

const needsClipLookup = (track: Track, preferVideo: boolean) =>
  preferVideo && track.kind === "song" && !clipFor.has(track.id);

export const usePlayer = create<PlayerState>((set, get) => {
  const kindFor = (track: Track): Kind =>
    capabilities.video && get().preferVideo && (track.kind === "video" || !!clipFor.get(track.id)) ? "video" : "audio";
  /** The YouTube id to stream: the song itself, or its music video in Video mode. */
  const mediaIdFor = (track: Track, kind: Kind) =>
    kind === "video" && track.kind !== "video" ? clipFor.get(track.id)! : track.id;
  const noteFor = (track: Track) =>
    get().preferVideo && track.kind === "song" && clipFor.get(track.id) === null ? ("noClip" as const) : null;
  const activeMedia = (): HTMLMediaElement | null => (loaded ? mediaFor(loaded.kind) : null);

  function play(media: HTMLMediaElement) {
    media.play().catch((err: DOMException) => {
      if (err.name === "AbortError") return; // src changed mid-start
      if (err.name === "NotAllowedError") set({ status: "paused" }); // autoplay blocked
    });
  }

  function load(index: number, opts: { autoplay?: boolean; startAt?: number } = {}) {
    const s = get();
    const track = s.queue[index];
    if (!track) return;

    // Video mode on a song: find its music video first, then load whichever fits.
    if (needsClipLookup(track, s.preferVideo)) {
      const mine = ++token;
      set({
        index,
        status: "loading",
        statusText: "findingClip",
        videoNote: null,
        position: opts.startAt ?? 0,
        duration: track.duration,
        buffered: 0,
      });
      activeMedia()?.pause();
      setMetadata(track);
      void lookupClip(track).then(() => mine === token && load(index, opts));
      return;
    }

    const kind = kindFor(track);
    const media = mediaFor(kind);
    const other = mediaFor(kind === "video" ? "audio" : "video");
    other.pause();
    if (other.getAttribute("src")) {
      other.removeAttribute("src");
      other.load();
    }

    token++;
    loaded = { id: track.id, kind, quality: s.quality };
    pendingSeek = opts.startAt ?? 0;
    const autoplay = opts.autoplay !== false;
    set({
      index,
      mediaKind: kind,
      status: autoplay ? "loading" : "paused",
      // Video may need a server-side download first (HD, or videos without a combined SD stream).
      statusText: kind === "video" ? (s.quality === "hd" ? "preparingHd" : "loadingVideo") : null,
      videoNote: noteFor(track),
      position: pendingSeek,
      duration: track.duration,
      buffered: 0,
    });
    // A loud track is turned down from its first second when its factor is known (looked up with the
    // previous track); otherwise as soon as it arrives.
    const mediaId = mediaIdFor(track, kind);
    const loadToken = token;
    gain = gains.get(mediaId) ?? 1;
    applyVolume();
    media.muted = s.muted;
    if (!gains.has(mediaId)) {
      void loadGain(mediaId).then((g) => {
        if (loadToken !== token) return;
        gain = g;
        applyVolume();
      });
    }
    segments = [];
    skippedSegments.clear();
    // Loading the same track again (quality change, a retry) keeps counting it as the same listen.
    if (heard.track?.id !== track.id) {
      reportListen();
      heard.track = track;
    }
    heard.last = -1;
    if (s.skipNonMusic) {
      void offTopicSegments(mediaId).then((list) => {
        if (loadToken === token) segments = list;
      });
    }
    const start = (src: string) => {
      media.src = src;
      if (autoplay) play(media);
    };
    // The server's proxy URL is known right away; on Android the stream is first resolved on the phone.
    const source = streamSource(mediaIdFor(track, kind), kind, s.quality);
    if (typeof source === "string") start(source);
    else {
      const mine = token;
      source.then(
        (src) => mine === token && start(src),
        (err: ApiError) => mine === token && report(err.message, err.code),
      );
    }
    setMetadata(track);
  }

  async function continueWithRadio() {
    const s = get();
    const last = s.queue[s.index];
    if (!last) return;
    const mine = ++token;
    set({ status: "loading", statusText: "fetchingRadio" });
    try {
      const known = new Set(get().queue.map((t) => t.id));
      const more = (await api.radio(last.id)).filter((t) => !known.has(t.id)).slice(0, 25);
      if (mine !== token) return;
      if (!more.length) throw new Error("empty");
      set((st) => ({
        queue: [...st.queue, ...more],
        original: st.original ? [...st.original, ...more] : null,
      }));
      toast(getT().player.radioContinuing(last.title));
      load(get().index + 1);
    } catch {
      if (mine !== token) return;
      set({ status: "paused", statusText: null, position: 0 });
    }
  }

  /** Warms up the next track (and, in Video mode, finds and resolves its clip) so it starts quickly. */
  function warmUpcoming() {
    const s = get();
    const upcoming = s.queue[s.index + 1];
    if (!upcoming) return;
    if (s.preferVideo) void lookupClip(upcoming).then((id) => api.prepare(id ?? upcoming.id).catch(() => {}));
    else api.prepare(upcoming.id).catch(() => {});
    void loadGain(upcoming.id);
  }

  function onStarted() {
    const s = get();
    const track = s.queue[s.index];
    if (!track || recordedToken === token) return;
    recordedToken = token;
    useLibrary.getState().recordPlay(track);
    warmUpcoming();
  }

  /** Pauses where the sleep timer asks, says so once, and clears itself. */
  function sleepOut(atTrackEnd = false) {
    if (atTrackEnd) {
      // The track is over: don't let the pause event be filtered out (media.ended) or the UI look mid-song.
      set({ sleepTimer: null, status: "paused", position: 0, statusText: null });
    } else {
      activeMedia()?.pause();
      set({ sleepTimer: null });
    }
    toast(getT().sleep.ended);
  }

  function onEnded() {
    const s = get();
    // Every time through counts, also when one track repeats.
    const finished = heard.track;
    reportListen();
    heard.track = finished;
    // "End of track" wins over queue, repeat and autoplay radio: the user asked to stop here.
    if (s.sleepTimer?.kind === "track") return sleepOut(true);
    if (s.repeat === "one") {
      const media = activeMedia();
      if (media) {
        media.currentTime = 0;
        play(media);
      }
      return;
    }
    if (s.index < s.queue.length - 1) return load(s.index + 1);
    if (s.repeat === "all" && s.queue.length) return load(0);
    if (s.autoRadio) return void continueWithRadio();
    set({ status: "paused", position: 0 });
  }

  /** Shows why a track can't play, then moves on (unless every track would fail the same way). */
  function report(message: string, code?: ErrorCode) {
    const mine = token;
    set({ status: "error", statusText: { error: message } });
    const track = get().queue[get().index];
    // Tool problems hit every track: offer the fix instead of skipping through the whole queue.
    const toolProblem = code === "tool_missing" || code === "maybe_outdated";
    const t = getT();
    toast(
      t.player.cantPlay(track?.title ?? t.player.aTrack, message),
      "error",
      toolProblem ? { label: code === "tool_missing" ? t.common.install : t.common.update, run: openSettings } : undefined,
    );
    if (code !== "tool_missing" && get().index < get().queue.length - 1) {
      setTimeout(() => mine === token && get().next(), 2500);
    }
  }

  // A stream URL that expired mid-song gets one fresh try from the same spot before giving up.
  let retriedIndex = -1;

  function onError(media: HTMLMediaElement) {
    const mine = token;
    const url = media.currentSrc || media.src;
    if (capabilities.retryOnError && retriedIndex !== get().index) {
      const at = media.currentTime || get().position;
      retriedIndex = get().index;
      void explainStreamError(url).then(() => {
        if (mine === token) load(get().index, { startAt: at, autoplay: true });
      });
      return;
    }
    set({ status: "error" });
    console.error("stream error", media.error?.code, media.error?.message, url.split("?")[0], url.match(/[?&]itag=(\d+)/)?.[1]);
    explainStreamError(url).then(({ message, code }) => {
      if (mine === token) report(message, code);
    });
  }

  /** Jumps over a non-music segment when playback enters one (see `segments`). */
  function skipNonMusic(media: HTMLMediaElement) {
    if (!segments.length || !get().skipNonMusic) return;
    const at = media.currentTime;
    const segment = segments.find((s) => at >= s.start && at < s.end - 0.5 && !skippedSegments.has(s));
    if (!segment) return;
    const first = skippedSegments.size === 0;
    skippedSegments.add(segment);
    // A segment that runs to the end (a long outro) ends the track.
    const end = Number.isFinite(media.duration) ? Math.min(segment.end, media.duration) : segment.end;
    media.currentTime = end;
    set({ position: end });
    if (first) toast(getT().player.skippedNonMusic);
  }

  function wire(media: HTMLMediaElement) {
    const isActive = () => activeMedia() === media;
    media.addEventListener("loadedmetadata", () => {
      if (!isActive()) return;
      if (pendingSeek > 0) {
        media.currentTime = pendingSeek;
        pendingSeek = 0;
      }
      if (Number.isFinite(media.duration)) set({ duration: media.duration });
      if (media === videoEl && videoEl.videoWidth && videoEl.videoHeight) {
        set({ videoAspect: videoEl.videoWidth / videoEl.videoHeight });
      }
      syncPositionState();
    });
    media.addEventListener("durationchange", () => {
      if (isActive() && Number.isFinite(media.duration)) set({ duration: media.duration });
    });
    media.addEventListener("playing", () => {
      if (!isActive()) return;
      set({ status: "playing", statusText: null });
      onStarted();
      syncPlaybackState();
    });
    media.addEventListener("pause", () => {
      if (!isActive() || media.ended || get().status === "loading" || get().status === "error") return;
      set({ status: "paused" });
      syncPlaybackState();
    });
    media.addEventListener("waiting", () => {
      if (isActive() && !media.paused) set({ status: "loading" });
    });
    media.addEventListener("timeupdate", () => {
      if (!isActive() || pendingSeek > 0) return;
      if (Math.abs(media.currentTime - get().position) >= 0.2) set({ position: media.currentTime });
      if (get().status === "playing") {
        const at = media.currentTime;
        const step = at - heard.last;
        if (heard.last >= 0 && step > 0 && step < 2) heard.seconds += step;
        heard.last = at;
      }
      skipNonMusic(media);
      syncSystemMedia(); // throttled on the other side
    });
    media.addEventListener("progress", () => {
      if (!isActive() || !media.buffered.length) return;
      set({ buffered: media.buffered.end(media.buffered.length - 1) });
    });
    media.addEventListener("seeked", () => isActive() && syncPositionState());
    media.addEventListener("ended", () => isActive() && onEnded());
    media.addEventListener("error", () => isActive() && media.getAttribute("src") && onError(media));
  }
  wire(audio);
  wire(videoEl);

  const reloadIfKindChanged = () => {
    const s = get();
    const track = s.queue[s.index];
    if (!track) return;
    set({ videoNote: noteFor(track) });
    if (!loaded || loaded.id !== track.id) return;
    const wasPlaying = s.status === "playing" || s.status === "loading";
    if (needsClipLookup(track, s.preferVideo)) return load(s.index, { startAt: s.position, autoplay: wasPlaying });
    const kind = kindFor(track);
    if (loaded.kind === kind && (kind === "audio" || loaded.quality === s.quality)) return;
    load(s.index, { startAt: s.position, autoplay: wasPlaying });
  };

  // The countdown runs on wall-clock time (timers are throttled in a hidden tab, the clock is not).
  setInterval(() => {
    const timer = get().sleepTimer;
    if (timer?.kind === "minutes" && Date.now() >= timer.endsAt) sleepOut();
  }, 1000);

  return {
    queue: saved.queue ?? [],
    original: saved.original ?? null,
    index: saved.index ?? 0,
    status: saved.queue?.length ? "paused" : "idle",
    statusText: null,
    mediaKind: "audio",
    videoNote: null,
    videoAspect: 16 / 9,
    position: saved.position ?? 0,
    duration: saved.queue?.[saved.index ?? 0]?.duration ?? 0,
    buffered: 0,
    volume: saved.volume ?? 0.9,
    muted: saved.muted ?? false,
    shuffle: saved.shuffle ?? false,
    repeat: saved.repeat ?? "off",
    // Builds without video (Android) always play audio, whatever a backup or an old session says.
    preferVideo: capabilities.video && (saved.preferVideo ?? false),
    quality: saved.quality ?? "sd",
    autoRadio: saved.autoRadio ?? true,
    normalize: saved.normalize ?? true,
    skipNonMusic: saved.skipNonMusic ?? true,
    discord: saved.discord ?? true,
    sleepTimer: null,

    playList: (tracks, start = 0) => {
      if (!tracks.length) return;
      const first = tracks[start] ?? tracks[0];
      if (get().shuffle) {
        const rest = tracks.filter((_, i) => i !== start);
        set({ queue: [first, ...shuffled(rest)], original: tracks.slice() });
        load(0);
      } else {
        set({ queue: tracks.slice(), original: null });
        load(start);
      }
    },

    playTrack: (track) => {
      const s = get();
      const at = s.queue.findIndex((t) => t.id === track.id);
      if (at >= 0) return load(at);
      if (!s.queue.length) return get().playList([track]);
      const insert = s.index + 1;
      set({
        queue: [...s.queue.slice(0, insert), track, ...s.queue.slice(insert)],
        original: s.original ? [...s.original, track] : null,
      });
      load(insert);
    },

    playNext: (track) => {
      const s = get();
      if (!s.queue.length) return get().playList([track]);
      const insert = s.index + 1;
      set({
        queue: [...s.queue.slice(0, insert), track, ...s.queue.slice(insert)],
        original: s.original ? [...s.original, track] : null,
      });
      toast(getT().player.playsNext(track.title));
    },

    addToQueue: (track) => {
      const s = get();
      if (!s.queue.length) return get().playList([track]);
      set({ queue: [...s.queue, track], original: s.original ? [...s.original, track] : null });
      toast(getT().player.addedToQueue(track.title));
    },

    removeAt: (i) => {
      const s = get();
      if (i < 0 || i >= s.queue.length) return;
      const removed = s.queue[i];
      const queue = s.queue.filter((_, j) => j !== i);
      const original = s.original?.filter((t) => t !== removed) ?? null;
      if (i < s.index) return set({ queue, original, index: s.index - 1 });
      if (i > s.index) return set({ queue, original });
      // Removing the current track: move on to whatever takes its place.
      set({ queue, original });
      if (queue[i]) load(i, { autoplay: s.status === "playing" });
      else {
        activeMedia()?.pause();
        loaded = null;
        set({ index: Math.max(0, queue.length - 1), status: queue.length ? "paused" : "idle", position: 0 });
      }
    },

    jumpTo: (i) => load(i),

    clearUpcoming: () => {
      const s = get();
      const keep = s.queue.slice(0, s.index + 1);
      set({ queue: keep, original: s.original ? keep.slice() : null });
    },

    startRadio: async (track) => {
      toast(getT().player.startingRadio(track.title));
      try {
        const related = (await api.radio(track.id)).filter((t) => t.id !== track.id);
        const s = get();
        const current = s.queue[s.index];
        // Radio from the track that is on: it keeps going, uninterrupted, and the radio follows it.
        if (current?.id === track.id && s.status !== "idle" && s.status !== "error") {
          set({
            queue: [current, ...(s.shuffle ? shuffled(related) : related)],
            original: s.shuffle ? [current, ...related] : null,
            index: 0,
          });
          warmUpcoming();
          return;
        }
        get().playList([track, ...related], 0);
      } catch (e) {
        toast((e as Error).message, "error");
      }
    },

    toggle: () => {
      const s = get();
      const track = s.queue[s.index];
      if (!track) return;
      if (s.status === "loading") {
        token++; // Ignore pending stream, clip and radio results.
        loaded = null;
        pendingSeek = 0;
        for (const media of [audio, videoEl]) {
          media.pause();
          media.removeAttribute("src");
          media.load(); // Abort the media request immediately.
        }
        set({ status: "paused", statusText: null, buffered: 0 });
        syncPlaybackState();
        return;
      }
      const kind = kindFor(track);
      const stale =
        !loaded ||
        loaded.id !== track.id ||
        loaded.kind !== kind ||
        (kind === "video" && loaded.quality !== s.quality) ||
        needsClipLookup(track, s.preferVideo);
      if (stale || s.status === "error") return load(s.index, { startAt: s.position });
      const media = mediaFor(kind);
      if (media.paused) play(media);
      else media.pause();
    },

    next: () => {
      const s = get();
      if (s.index < s.queue.length - 1) return load(s.index + 1);
      if (s.repeat === "all" && s.queue.length) return load(0);
      if (s.autoRadio) void continueWithRadio();
    },

    prev: () => {
      const s = get();
      if (s.position > 3 || s.index === 0) return get().seek(0);
      load(s.index - 1);
    },

    seek: (seconds) => {
      const t = Math.max(0, Math.min(seconds, get().duration || seconds));
      set({ position: t });
      const media = activeMedia();
      const track = get().queue[get().index];
      if (!media || !track || loaded?.id !== track.id || media.readyState === 0) {
        pendingSeek = t;
        return;
      }
      media.currentTime = t;
    },

    setVolume: (v) => {
      const volume = Math.max(0, Math.min(1, v));
      const muted = volume === 0 ? true : false;
      audio.muted = videoEl.muted = muted;
      set({ volume, muted });
      applyVolume();
    },

    toggleMute: () => {
      const muted = !get().muted;
      audio.muted = videoEl.muted = muted;
      if (!muted && get().volume === 0) get().setVolume(0.6);
      else set({ muted });
    },

    toggleShuffle: () => {
      const s = get();
      const current = s.queue[s.index];
      if (!s.shuffle) {
        const rest = s.queue.filter((_, i) => i !== s.index);
        set({ shuffle: true, original: s.queue, queue: current ? [current, ...shuffled(rest)] : shuffled(rest), index: 0 });
        return;
      }
      const present = new Set(s.queue);
      const base = (s.original ?? s.queue).filter((t) => present.has(t));
      const extra = s.queue.filter((t) => !base.includes(t));
      const queue = [...base, ...extra];
      set({ shuffle: false, original: null, queue, index: Math.max(0, current ? queue.indexOf(current) : 0) });
    },

    cycleRepeat: () => {
      const order: Repeat[] = ["off", "all", "one"];
      set({ repeat: order[(order.indexOf(get().repeat) + 1) % order.length] });
    },

    setPreferVideo: (on) => {
      if (on && !capabilities.video) return;
      set({ preferVideo: on });
      reloadIfKindChanged();
    },

    setQuality: (quality) => {
      set({ quality });
      reloadIfKindChanged();
    },

    setAutoRadio: (autoRadio) => set({ autoRadio }),

    setNormalize: (normalize) => {
      set({ normalize });
      applyVolume();
    },

    setSkipNonMusic: (skipNonMusic) => set({ skipNonMusic }),

    setDiscord: (discord) => {
      set({ discord });
      desktop?.setPresenceEnabled?.(discord);
    },

    setSleepTimer: (choice) => {
      if (choice === null) return set({ sleepTimer: null });
      if (choice === "track") return set({ sleepTimer: { kind: "track" } });
      const minutes = Math.max(1, Math.min(600, Math.round(choice)));
      set({ sleepTimer: { kind: "minutes", minutes, endsAt: Date.now() + minutes * 60_000 } });
    },
  };
});

applyVolume();
audio.muted = videoEl.muted = usePlayer.getState().muted;

export const selectCurrent = (s: PlayerState): Track | null => s.queue[s.index] ?? null;

/** Whether the track can be shown as video (art tracks are audio with a still image). */

// Persistence: resume the same queue and position after a reload.

function persist() {
  const s = usePlayer.getState();
  const data: Saved = {
    queue: s.queue.slice(0, 500),
    original: s.original?.slice(0, 500) ?? null,
    index: s.index,
    position: s.position,
    volume: s.volume,
    muted: s.muted,
    shuffle: s.shuffle,
    repeat: s.repeat,
    preferVideo: s.preferVideo,
    quality: s.quality,
    autoRadio: s.autoRadio,
    normalize: s.normalize,
    skipNonMusic: s.skipNonMusic,
    discord: s.discord,
  };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    /* storage full or blocked */
  }
}
setInterval(persist, 4000);
addEventListener("pagehide", persist);
addEventListener("pagehide", reportListen);
document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && persist());

// Media Session: lock-screen, headset and notification controls.

function setMetadata(track: Track) {
  systemMedia?.setTrack({ title: track.title, artist: track.artist, album: track.album ?? "", artwork: track.art || track.thumb });
  if (!("mediaSession" in navigator)) return;
  navigator.mediaSession.metadata = new MediaMetadata({
    title: track.title,
    artist: track.artist,
    album: track.album ?? "",
    artwork:
      track.kind === "video"
        ? [
            { src: track.art, sizes: "1280x720", type: "image/jpeg" },
            { src: track.thumb, sizes: "320x180", type: "image/jpeg" },
          ]
        : [{ src: track.art, sizes: "544x544", type: "image/jpeg" }],
  });
}

/** The phone's notification and lock screen. A track that is loading is about to play, so it counts as playing:
 *  reporting a pause between tracks would let Android stop the app in the background. */
function syncSystemMedia() {
  if (!systemMedia) return;
  const { status, position, duration, shuffle } = usePlayer.getState();
  systemMedia.setState({ playing: status === "playing" || status === "loading", position, duration, shuffle });
}

function syncPlaybackState() {
  syncSystemMedia();
  if (!("mediaSession" in navigator)) return;
  navigator.mediaSession.playbackState = usePlayer.getState().status === "playing" ? "playing" : "paused";
  syncPositionState();
}

function syncPositionState() {
  syncSystemMedia();
  const { duration, position } = usePlayer.getState();
  if (!("mediaSession" in navigator) || !navigator.mediaSession.setPositionState) return;
  if (!Number.isFinite(duration) || duration <= 0) return;
  try {
    navigator.mediaSession.setPositionState({ duration, position: Math.min(position, duration), playbackRate: 1 });
  } catch {
    /* some browsers reject transient states */
  }
}

if (systemMedia) {
  const p = () => usePlayer.getState();
  systemMedia.onAction((action, position, trackId) => {
    if (action === "play" && p().status !== "playing") p().toggle();
    else if (action === "pause" && p().status === "playing") p().toggle();
    else if (action === "next") p().next();
    else if (action === "previous") p().prev();
    else if (action === "shuffle") p().toggleShuffle();
    else if (action === "shufflePlaylist" && trackId) {
      const playlist = useLibrary.getState().playlists.find((item) => item.id === trackId);
      if (playlist?.tracks.length) p().playList(shuffled(playlist.tracks), 0);
    }
    else if (action === "seek" && position != null) p().seek(position);
    else if (action === "playTrack" && trackId) {
      const library = useLibrary.getState();
      const track = [...library.favorites, ...library.history, ...library.playlists.flatMap((playlist) => playlist.tracks)].find(
        (item) => item.id === trackId,
      );
      console.info("[MusikePlayback] playTrack action", { trackId, found: !!track, libraryLoaded: library.status });
      if (track) p().playTrack(track);
    }
  });
  usePlayer.subscribe((state, previous) => {
    if (state.shuffle !== previous.shuffle) syncSystemMedia();
  });
}

if ("mediaSession" in navigator) {
  const ms = navigator.mediaSession;
  const p = () => usePlayer.getState();
  const handlers: [MediaSessionAction, MediaSessionActionHandler][] = [
    ["play", () => p().status !== "playing" && p().toggle()],
    ["pause", () => p().status === "playing" && p().toggle()],
    ["previoustrack", () => p().prev()],
    ["nexttrack", () => p().next()],
    ["seekto", (d) => d.seekTime != null && p().seek(d.seekTime)],
    ["seekbackward", (d) => p().seek(p().position - (d.seekOffset ?? 10))],
    ["seekforward", (d) => p().seek(p().position + (d.seekOffset ?? 10))],
  ];
  for (const [action, handler] of handlers) {
    try {
      ms.setActionHandler(action, handler);
    } catch {
      /* action not supported */
    }
  }
  const restored = selectCurrent(usePlayer.getState());
  if (restored) setMetadata(restored);
}

// Discord's "Listening to" in the desktop app: sent when the track, play/pause or the position (a seek) changes.
if (desktop?.setPresence) {
  const bridge = desktop;
  bridge.setPresenceEnabled?.(usePlayer.getState().discord);
  let last: { id: string; startedAt: number } | null = null;
  usePlayer.subscribe((s) => {
    const track = s.queue[s.index];
    if (!s.discord || s.status !== "playing" || !track) {
      if (last) bridge.setPresence?.(null);
      last = null;
      return;
    }
    const startedAt = Date.now() - s.position * 1000;
    if (last && last.id === track.id && Math.abs(last.startedAt - startedAt) < 3000) return;
    last = { id: track.id, startedAt };
    const presence: DesktopPresence = {
      title: track.title,
      artist: track.artist,
      album: track.album,
      art: track.art || track.thumb,
      startedAt,
      endsAt: s.duration > 0 ? startedAt + s.duration * 1000 : undefined,
      url: `https://www.youtube.com/watch?v=${track.id}`,
      buttonLabel: getT().player.listenOnYoutube,
    };
    bridge.setPresence?.(presence);
  });
}

if (desktop?.platform === "win32" && desktop.updateMediaControls) {
  let lastState = "";
  const syncThumbar = () => {
    const player = usePlayer.getState();
    const track = player.queue[player.index];
    const favorite = !!track && useLibrary.getState().isFavorite(track.id);
    const playing = player.status === "playing" || player.status === "loading";
    const t = getT();
    const state = {
      hasTrack: !!track,
      playing,
      favorite,
      labels: {
        favorite: favorite ? t.common.removeFromFavorites : t.common.addToFavorites,
        previous: t.player.previous,
        play: playing ? t.common.pause : t.common.play,
        next: t.player.next,
      },
    };
    const serialized = JSON.stringify(state);
    if (serialized !== lastState) {
      lastState = serialized;
      desktop?.updateMediaControls?.(state);
    }
  };
  usePlayer.subscribe(syncThumbar);
  useLibrary.subscribe(syncThumbar);
  desktop.onMediaAction?.((action) => {
    const player = usePlayer.getState();
    const track = player.queue[player.index];
    if (action === "favorite" && track) void useLibrary.getState().toggleFavorite(track);
    else if (action === "toggle") player.toggle();
    else if (action === "next") player.next();
    else if (action === "previous") player.prev();
  });
  syncThumbar();
}

/** The player's status line in the current language, or null when there is nothing to say. */
export function useStatusText(): string | null {
  const note = usePlayer((s) => s.statusText);
  const t = useT();
  if (note === null) return null;
  return typeof note === "string" ? t.player.status[note] : note.error;
}
