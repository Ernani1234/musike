/** Every page's address, in one place. */
export const paths = {
  home: "/",
  search: "/search",
  searchList: "/search/list",
  genre: (id: string) => `/search/genre/${encodeURIComponent(id)}`,
  artist: (id: string) => `/search/artist/${id}`,
  album: (id: string) => `/search/album/${id}`,
  youtubePlaylist: (id: string) => `/search/youtube-playlist/${id}`,
  lyrics: "/lyrics",
  library: "/library",
  recap: "/recap",
  favorites: "/favorites",
  history: "/history",
  playlist: (id: string) => `/playlist/${id}`,
};

/** How deep a page sits: sections are 0, collections 1, detail pages 2. Page transitions read this. */
export function routeDepth(pathname: string): number {
  if (/^\/(favorites|history|playlist\/[^/]+|recap|lyrics)$/.test(pathname)) return 1;
  if (/^\/search\/(genre|artist|album|youtube-playlist)\//.test(pathname)) return 2;
  if (pathname === paths.searchList) return 1;
  return 0;
}

/** Hash that opens the full-screen Now Playing sheet on phones (so Back closes it). */
export const NOW_PLAYING_HASH = "now-playing";

// Musike 1.1 and earlier used Portuguese addresses; bookmarks and installed shortcuts may still point there.
const LEGACY_PATHS: [string, string][] = [
  ["/buscar/lista", paths.searchList],
  ["/buscar/genero/", "/search/genre/"],
  ["/buscar/artista/", "/search/artist/"],
  ["/buscar", paths.search],
  ["/biblioteca", paths.library],
  ["/favoritas", paths.favorites],
  ["/historico", paths.history],
];

/** The current address for an old one, or null when it is already current. */
export function legacyRedirect(pathname: string, search: string, hash: string): string | null {
  let path = pathname;
  for (const [from, to] of LEGACY_PATHS) {
    if (pathname === from || pathname.startsWith(from.endsWith("/") ? from : `${from}/`)) {
      path = to + pathname.slice(from.length);
      break;
    }
  }
  let query = search;
  const params = new URLSearchParams(search);
  if (params.has("tipo") || params.has("ver")) {
    if (params.get("tipo") === "videos") params.set("type", "videos");
    if (params.get("ver") === "musicas") params.set("view", "songs");
    params.delete("tipo");
    params.delete("ver");
    query = params.toString() ? `?${params}` : "";
  }
  const fragment = hash === "#tocando" ? `#${NOW_PLAYING_HASH}` : hash;
  const next = path + query + fragment;
  return next === pathname + search + hash ? null : next;
}
