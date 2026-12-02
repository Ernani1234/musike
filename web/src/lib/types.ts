export interface Track {
  id: string;
  title: string;
  artist: string;
  album?: string;
  /** YouTube Music channel of the main artist, when known: opens their artist page. */
  artistId?: string;
  duration: number;
  thumb: string;
  art: string;
  kind: "song" | "video";
}

export interface Playlist {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  tracks: Track[];
}

export interface Library {
  favorites: Track[];
  playlists: Playlist[];
  history: Track[];
}

export interface Genre {
  id: string;
  name: string;
}

export interface GenreArtist {
  id: string;
  name: string;
  /** Cover of one of their releases in the genre. */
  thumb: string;
  art: string;
  /** A few of their songs in the genre. */
  hits: string[];
}

export interface GenrePage {
  id: string;
  name: string;
  /** First page of artists; `api.genreArtists` brings the next ones. */
  artists: GenreArtist[];
  hasMoreArtists: boolean;
  tracks: Track[];
}

/** An album or single as a cover in a list. */
export interface AlbumCard {
  id: string;
  title: string;
  /** Empty on an artist's own page. */
  artist: string;
  year: string;
  thumb: string;
  art: string;
}

/** An artist as a search result. */
export interface ArtistCard {
  id: string;
  name: string;
  /** YouTube Music's own line, already in the app language: "Artist • 1.2M subscribers". */
  info: string;
  thumb: string;
  art: string;
}

export interface ArtistPage {
  id: string;
  name: string;
  description: string;
  banner: string;
  tracks: Track[];
  albums: AlbumCard[];
  singles: AlbumCard[];
}

/** A track heard for 30 seconds or more, with the local date and hour (see server/src/stats.ts). */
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
  art: string;
  plays: number;
  minutes: number;
}

/** The year in review (server/src/stats.ts). */
export interface Recap {
  year: number;
  years: number[];
  since: number;
  plays: number;
  minutes: number;
  trackCount: number;
  artistCount: number;
  topTracks: RecapTrack[];
  topArtists: RecapArtist[];
  months: number[];
  hours: number[];
  topDay: { month: number; day: number; minutes: number } | null;
  streak: number;
}

export interface AlbumPage {
  id: string;
  title: string;
  artist: string;
  artistId: string | null;
  /** YouTube Music's own lines, already in the app language: "Album • 1991", "13 songs • 49 minutes". */
  kind: string;
  info: string;
  thumb: string;
  art: string;
  tracks: Track[];
}
