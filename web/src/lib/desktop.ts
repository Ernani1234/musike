/** Bridge exposed by the Electron preload script when Musike runs as the desktop app. */
type MediaAction = "toggle" | "next" | "previous" | "favorite";

interface DesktopBridge {
  platform: string;
  setTheme: (theme: "dark" | "light") => void;
  /** Missing in desktop builds older than 1.2. */
  setLanguage?: (lang: string) => void;
  updateMediaControls?: (state: { hasTrack: boolean; playing: boolean; favorite: boolean; labels: { favorite: string; previous: string; play: string; next: string } }) => void;
  onMediaAction?: (fn: (action: MediaAction) => void) => () => void;
  /** Discord's "Listening to" (desktop 1.6 and later). */
  setPresence?: (presence: DesktopPresence | null) => void;
  setPresenceEnabled?: (on: boolean) => void;
}

/** What plays, for Discord. See desktop/src/discord.ts. */
export interface DesktopPresence {
  title: string;
  artist: string;
  album?: string;
  art?: string;
  startedAt: number;
  endsAt?: number;
  url: string;
  buttonLabel: string;
}

export const desktop = (window as Window & { musikeDesktop?: DesktopBridge }).musikeDesktop;

if (desktop) {
  document.documentElement.dataset.desktop = "true";
  // Match the native window buttons to the theme picked before this script ran.
  desktop.setTheme(document.documentElement.dataset.theme === "light" ? "light" : "dark");
}
