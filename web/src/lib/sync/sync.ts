import { create } from "zustand";
import { api } from "../api";
import { useLibrary } from "../../stores/library";
import { readSyncFile, SyncError, writeSyncFile, type GithubSyncConfig, type SyncErrorKind } from "./github";
import { mergeLibraries, sameSyncLibrary, type MergeReport, type SyncLibrary } from "./merge";

/**
 * Keeps playlists and favorites in step between devices through a private GitHub repository.
 * Each device stores the last synced library (the merge ancestor) and the file's sha locally;
 * the token never leaves the device except to api.github.com.
 */

export interface SyncSettings extends GithubSyncConfig {
  enabled: boolean;
}

const CONFIG_KEY = "musike:sync:config";
const BASE_KEY = "musike:sync:base";
const STATUS_KEY = "musike:sync:status";
const DEBOUNCE_MS = 4000;
const REFRESH_MS = 30_000;

const emptyLibrary = (): SyncLibrary => ({ favorites: [], playlists: [] });

function defaultDeviceName(): string {
  const ua = navigator.userAgent;
  if (/Android/i.test(ua)) return "Android phone";
  if (/iPhone|iPad/i.test(ua)) return "iPhone";
  if (/Windows/i.test(ua)) return "Windows PC";
  if (/Macintosh/i.test(ua)) return "Mac";
  if (/Linux/i.test(ua)) return "Linux PC";
  return "This device";
}

const defaults: SyncSettings = {
  enabled: false,
  owner: "",
  repo: "musike-library",
  branch: "main",
  path: "library.json",
  token: "",
  deviceName: defaultDeviceName(),
};

function readJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* private mode: sync still works, it just forgets between sessions */
  }
}

/** Pasted values often carry a stray space; GitHub treats "musike-library " as another repository. */
const trimmed = (s: SyncSettings): SyncSettings => ({
  ...s,
  owner: s.owner.trim(),
  repo: s.repo.trim(),
  branch: s.branch.trim(),
  path: s.path.trim(),
  token: s.token.trim(),
  deviceName: s.deviceName.trim(),
});

export function loadSyncSettings(): SyncSettings {
  return trimmed({ ...defaults, ...readJson<Partial<SyncSettings>>(CONFIG_KEY) });
}

export function saveSyncSettings(settings: SyncSettings) {
  const clean = trimmed(settings);
  writeJson(CONFIG_KEY, clean);
  useSync.setState({ settings: clean });
}

interface StoredBase {
  library: SyncLibrary;
  sha: string;
}

const loadBase = () => readJson<StoredBase>(BASE_KEY);
const saveBase = (library: SyncLibrary, sha: string) => writeJson(BASE_KEY, { library, sha } satisfies StoredBase);

export type SyncStatus = "off" | "idle" | "syncing" | "ok" | "error";

interface SyncState {
  settings: SyncSettings;
  status: SyncStatus;
  lastSyncAt: number | null;
  /** What the last sync changed locally; null when everything was already in step. */
  lastReport: MergeReport | null;
  errorKind: SyncErrorKind | null;
}

const savedStatus = readJson<{ lastSyncAt: number | null }>(STATUS_KEY);

export const useSync = create<SyncState>(() => ({
  settings: loadSyncSettings(),
  status: loadSyncSettings().enabled ? "idle" : "off",
  lastSyncAt: savedStatus?.lastSyncAt ?? null,
  lastReport: null,
  errorKind: null,
}));

const configured = (s: SyncSettings) => s.enabled && !!s.owner.trim() && !!s.repo.trim() && !!s.token.trim();

let running: Promise<void> | null = null;
let applying = false;
let timer: ReturnType<typeof setTimeout> | null = null;
let started = false;

async function applyLocally(merged: SyncLibrary, history: Awaited<ReturnType<typeof api.library>>["history"]) {
  applying = true;
  try {
    await api.importLibrary(
      {
        format: "musike-backup",
        version: 1,
        exportedAt: new Date().toISOString(),
        app: `Musike ${__APP_VERSION__}`,
        library: { favorites: merged.favorites, playlists: merged.playlists, history },
      },
      "replace",
    );
    await useLibrary.getState().load();
  } finally {
    applying = false;
  }
}

async function runSync(): Promise<void> {
  const settings = loadSyncSettings();
  if (!configured(settings)) {
    // Enabled but incomplete: the settings section explains what is missing.
    useSync.setState({ status: settings.enabled ? "idle" : "off", errorKind: null });
    return;
  }
  useSync.setState({ status: "syncing", errorKind: null });

  // One retry: if another device wrote between our read and write, merge against its version.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const remote = await readSyncFile(settings);
      const localFull = await api.library();
      const local: SyncLibrary = { favorites: localFull.favorites, playlists: localFull.playlists };
      const base = loadBase();
      const { library: merged, report } = mergeLibraries(base?.library ?? null, local, remote?.library ?? emptyLibrary());

      if (!sameSyncLibrary(merged, local)) await applyLocally(merged, localFull.history);

      let sha = remote?.sha ?? null;
      if (!remote || !sameSyncLibrary(merged, remote.library)) {
        sha = await writeSyncFile(settings, merged, sha);
      }
      saveBase(merged, sha!);

      const changed =
        report.playlistsAdded + report.playlistsDeleted + report.playlistsMerged + report.favoritesAdded + report.favoritesRemoved > 0;
      const lastSyncAt = Date.now();
      writeJson(STATUS_KEY, { lastSyncAt });
      useSync.setState({ status: "ok", lastSyncAt, lastReport: changed ? report : null, errorKind: null });
      return;
    } catch (e) {
      if (e instanceof SyncError && e.kind === "conflict" && attempt === 0) continue;
      const kind = e instanceof SyncError ? e.kind : "http";
      useSync.setState({ status: "error", errorKind: kind });
      return;
    }
  }
}

/** Syncs now (or joins the sync already running). Safe to call from anywhere. */
export function syncNow(): Promise<void> {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  running ??= runSync().finally(() => {
    running = null;
  });
  return running;
}

function scheduleSync() {
  if (!configured(loadSyncSettings())) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void syncNow(), DEBOUNCE_MS);
}

/**
 * Starts automatic sync: once now, a few seconds after every library change, when the app
 * comes back to the foreground, and when the connection returns. Call after the first load.
 */
export function startSync() {
  if (started) return;
  started = true;

  useLibrary.subscribe((state, prev) => {
    if (applying || state.status !== "ready") return;
    if (state.favorites !== prev.favorites || state.playlists !== prev.playlists) scheduleSync();
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    const { lastSyncAt } = useSync.getState();
    if (!lastSyncAt || Date.now() - lastSyncAt > REFRESH_MS) void syncNow();
  });
  window.addEventListener("online", () => void syncNow());

  void syncNow();
}
