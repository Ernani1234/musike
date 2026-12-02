import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, ipcMain, Menu, nativeImage, screen, shell } from "electron";
import type { RunningServer } from "../../server/src/app.js";
import { backupLibraryOnUpdate } from "./backup.js";
import { DiscordPresence, type Presence } from "./discord.js";

// No top-level await in this file: Electron only fires "ready" after the entry module finishes
// evaluating, so awaiting it at the top level would hang forever.

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = 4280; // fixed so the web origin (and its saved settings) stays the same between launches
const isMac = process.platform === "darwin";

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

// Everything the user owns lives in their profile, so updates and reinstalls keep it.
const userData = app.getPath("userData");
process.env.MUSIKE_DATA_DIR = path.join(userData, "data");
process.env.MUSIKE_CACHE_DIR = path.join(userData, "cache");
process.env.MUSIKE_BIN_DIR = path.join(userData, "bin");
process.env.MUSIKE_WEB_DIST = app.isPackaged ? path.join(process.resourcesPath, "web") : path.resolve(here, "..", "..", "web", "dist");

// A copy of the library from before each update, in userData/backups (the installer makes one too).
backupLibraryOnUpdate(userData, app.getVersion());

// The server reads its config when first imported, so load it only after the env above is set.
const loadServer = async () => ({
  ...(await import("../../server/src/app.js")),
  ...(await import("../../server/src/bootstrap.js")),
  ...(await import("../../server/src/tools.js")),
  ...(await import("../../server/src/i18n.js")),
  HttpError: (await import("../../server/src/types.js")).HttpError,
});

const THEME = {
  dark: { color: "#0B0C0F", symbolColor: "#ECEEF2" },
  light: { color: "#E9EBEF", symbolColor: "#12141A" },
};
const TITLEBAR_HEIGHT = 40;

interface WindowState {
  width: number;
  height: number;
  x?: number;
  y?: number;
  maximized?: boolean;
}

const stateFile = path.join(userData, "window.json");

// The language picked in the web app, kept here so the splash screen (shown before the web app loads) uses it too.
type Lang = string;
const settingsFile = path.join(userData, "settings.json");
// Any language the web app has a file for; the splash falls back to English for the ones it has no texts for.
const isLang = (v: unknown): v is Lang => typeof v === "string" && /^[a-z]{2,3}(-[A-Z]{2})?$/.test(v);

function readLang(): Lang {
  try {
    const { lang } = JSON.parse(readFileSync(settingsFile, "utf8")) as { lang?: unknown };
    if (isLang(lang)) return lang;
  } catch {
    // first launch
  }
  return "en";
}

let lang = readLang();

function readWindowState(): WindowState {
  try {
    const s = JSON.parse(readFileSync(stateFile, "utf8")) as WindowState;
    // Ignore a position that is no longer on any screen (monitor unplugged).
    const onScreen = screen
      .getAllDisplays()
      .some(({ workArea: a }) => s.x !== undefined && s.y !== undefined && s.x >= a.x - 50 && s.y >= a.y - 50 && s.x < a.x + a.width && s.y < a.y + a.height);
    return onScreen ? s : { width: s.width, height: s.height, maximized: s.maximized };
  } catch {
    return { width: 1280, height: 820 };
  }
}

function saveWindowState(win: BrowserWindow) {
  try {
    writeFileSync(stateFile, JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() }));
  } catch {
    /* not critical */
  }
}

// ── Windows taskbar thumbnail preview controls ──────────────────────────

interface MediaState {
  hasTrack: boolean;
  playing: boolean;
  favorite: boolean;
  labels: { favorite: string; previous: string; play: string; next: string };
}

let currentMedia: MediaState | null = null;
let thumbarReady = false;

function setThumbarButtons(win: BrowserWindow, state: MediaState) {
  const icon = (name: string) => nativeImage.createFromPath(path.join(here, `thumbar-${name}.png`));
  const flags: Electron.ThumbarButton["flags"] = state.hasTrack ? [] : ["disabled"];
  const buttons: Electron.ThumbarButton[] = [
    {
      icon: icon(state.favorite ? "favorite" : "add"),
      tooltip: state.labels.favorite,
      flags,
      click: () => win.webContents.send("musike:media-action", "favorite"),
    },
    {
      icon: icon("previous"),
      tooltip: state.labels.previous,
      flags,
      click: () => win.webContents.send("musike:media-action", "previous"),
    },
    {
      icon: icon(state.playing ? "pause" : "play"),
      tooltip: state.labels.play,
      flags,
      click: () => win.webContents.send("musike:media-action", "toggle"),
    },
    {
      icon: icon("next"),
      tooltip: state.labels.next,
      flags,
      click: () => win.webContents.send("musike:media-action", "next"),
    },
  ];
  win.setThumbarButtons(buttons);
}

function createSplash(): BrowserWindow {
  const splash = new BrowserWindow({
    width: 420,
    height: 300,
    frame: false,
    resizable: false,
    center: true,
    show: false,
    icon: path.join(here, "icon.png"),
    backgroundColor: THEME.dark.color,
    webPreferences: { preload: path.join(here, "preload.cjs"), sandbox: true, contextIsolation: true },
  });
  void splash.loadFile(path.join(here, "splash.html"), { query: { lang } });
  splash.once("ready-to-show", () => splash.show());
  return splash;
}

function createMainWindow(url: string): BrowserWindow {
  thumbarReady = false;
  currentMedia = null;
  const state = readWindowState();
  const win = new BrowserWindow({
    ...state,
    minWidth: 380,
    minHeight: 560,
    show: false,
    title: "Musike",
    icon: path.join(here, "icon.png"),
    backgroundColor: THEME.dark.color,
    // Our own title bar (drawn by the web app) with the native window buttons on top of it:
    // macOS traffic lights on the left, centred in the bar; Windows and Linux controls on the right.
    titleBarStyle: "hidden",
    ...(isMac
      ? { trafficLightPosition: { x: 14, y: (TITLEBAR_HEIGHT - 14) / 2 } }
      : { titleBarOverlay: { ...THEME.dark, height: TITLEBAR_HEIGHT } }),
    webPreferences: {
      preload: path.join(here, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      spellcheck: false,
      autoplayPolicy: "no-user-gesture-required",
    },
  });

  win.once("ready-to-show", () => {
    if (state.maximized) win.maximize();
    win.show();
    // Windows needs time to create the taskbar button after the window is shown.
    // Registering the toolbar while the window is hidden can leave it invisible.
    if (process.platform === "win32") {
      setTimeout(() => {
        if (win.isDestroyed()) return;
        thumbarReady = true;
        if (currentMedia) setThumbarButtons(win, currentMedia);
      }, 500);
    }
  });
  win.on("close", () => saveWindowState(win));

  // Links to YouTube etc. open in the user's browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url: target }) => {
    if (/^https?:\/\//.test(target)) void shell.openExternal(target);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event, target) => {
    if (!target.startsWith(url)) {
      event.preventDefault();
      if (/^https?:\/\//.test(target)) void shell.openExternal(target);
    }
  });

  void win.loadURL(url);
  return win;
}

let mainWindow: BrowserWindow | null = null;
let server: RunningServer | null = null;

async function launch() {
  const splash = createSplash();
  const s = await loadServer();
  // Show progress while yt-dlp and Deno download on the first launch.
  const report = setInterval(() => {
    splash.webContents.executeJavaScript(`window.update(${JSON.stringify(s.downloads(lang))})`).catch(() => {});
  }, 250);

  try {
    await s.refreshTools();
    await s.ensureEssentials();
    server ??= await s.startServer({ port: PORT, host: "127.0.0.1", portFallback: true });
    // FFmpeg is only needed for HD and some videos: fetch it in the background.
    s.ensureComponent("ffmpeg").catch(() => {});
  } catch (err) {
    clearInterval(report);
    const message = JSON.stringify(err instanceof s.HttpError ? s.tr(lang, err.text) : (err as Error).message);
    await splash.webContents.executeJavaScript(`window.fail(${message})`).catch(() => {});
    return;
  }

  clearInterval(report);
  mainWindow = createMainWindow(`http://127.0.0.1:${server.port}`);
  mainWindow.once("ready-to-show", () => splash.destroy());
}

ipcMain.on("musike:theme", (event, theme: "dark" | "light") => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const colors = THEME[theme] ?? THEME.dark;
  if (!isMac) win?.setTitleBarOverlay({ ...colors, height: TITLEBAR_HEIGHT });
  win?.setBackgroundColor(colors.color);
});

ipcMain.on("musike:lang", (_event, next: unknown) => {
  if (!isLang(next) || next === lang) return;
  lang = next;
  try {
    writeFileSync(settingsFile, JSON.stringify({ lang }));
  } catch {
    /* not critical: the splash falls back to English */
  }
});

ipcMain.on("musike:retry", (event) => {
  const failed = BrowserWindow.fromWebContents(event.sender);
  // Open the new splash before closing the old one, or "window-all-closed" would quit the app.
  void launch();
  failed?.destroy();
});

// ── Windows taskbar thumbnail preview controls ──────────────────────────

ipcMain.on("musike:media", (event, media: MediaState) => {
  if (event.sender !== mainWindow?.webContents) return;
  currentMedia = media;
  if (mainWindow && process.platform === "win32" && thumbarReady) {
    setThumbarButtons(mainWindow, media);
  }
});

// ── Discord: "Listening to" on the person's profile ─────────────────────

/**
 * The Musike application on Discord's developer portal (discord.com/developers/applications): its name is what
 * Discord shows ("Listening to Musike"). An Application ID is public (it ships in the app).
 */
const DISCORD_CLIENT_ID = process.env.MUSIKE_DISCORD_CLIENT_ID || "1577816510989078709";
const discord = new DiscordPresence(DISCORD_CLIENT_ID);

const isText = (v: unknown, max = 300): v is string => typeof v === "string" && v.length <= max;
const isTime = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;

/** The web app's report, checked: only what Discord shows, and only links to YouTube. */
function readPresence(v: unknown): Presence | null {
  if (!v || typeof v !== "object") return null;
  const p = v as Record<string, unknown>;
  if (!isText(p.title) || !p.title.trim() || !isText(p.artist) || !isText(p.buttonLabel, 60) || !isTime(p.startedAt)) return null;
  if (!isText(p.url) || !/^https:\/\/(www\.|music\.)?youtube\.com\/watch\?v=[\w-]{11}$/.test(p.url)) return null;
  return {
    title: p.title,
    artist: p.artist,
    album: isText(p.album) ? p.album : undefined,
    art: isText(p.art, 1000) && p.art.startsWith("https://") ? p.art : undefined,
    startedAt: p.startedAt,
    endsAt: isTime(p.endsAt) ? p.endsAt : undefined,
    url: p.url,
    buttonLabel: p.buttonLabel,
  };
}

ipcMain.on("musike:presence", (event, presence: unknown) => {
  if (event.sender !== mainWindow?.webContents) return;
  discord.set(readPresence(presence));
});

ipcMain.on("musike:presence-enabled", (event, on: unknown) => {
  if (event.sender !== mainWindow?.webContents) return;
  discord.setEnabled(on === true);
});

app.on("second-instance", () => {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
});

app.on("window-all-closed", () => app.quit());
app.on("before-quit", () => {
  discord.destroy();
  void server?.close();
});

void app.whenReady().then(() => {
  // macOS needs an app menu: without the Edit menu, Cmd+C/V/A don't reach text fields, and Cmd+Q has no home.
  Menu.setApplicationMenu(
    isMac ? Menu.buildFromTemplate([{ role: "appMenu" }, { role: "editMenu" }, { role: "windowMenu" }]) : null,
  );
  return launch();
});
