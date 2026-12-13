import type { Playlist, Track } from "../types";

/** The part of the library that syncs between devices. History stays on each device. */
export interface SyncLibrary {
  favorites: Track[];
  playlists: Playlist[];
}

export interface MergeReport {
  playlistsAdded: number;
  playlistsDeleted: number;
  playlistsMerged: number;
  tracksAdded: number;
  tracksRemoved: number;
  favoritesAdded: number;
  favoritesRemoved: number;
  /** Playlists deleted on one device but edited on the other, kept instead of deleted. */
  conflicts: string[];
}

const ids = (tracks: Track[]) => new Set(tracks.map((t) => t.id));
const byId = (tracks: Track[]) => new Map(tracks.map((t) => [t.id, t]));
const sameTracks = (a: Track[], b: Track[]) => a.length === b.length && a.every((t, i) => t.id === b[i].id);
const playlistChanged = (p: Playlist, base: Playlist) => p.name !== base.name || !sameTracks(p.tracks, base.tracks);

/**
 * Set-merge of two track lists against their common ancestor: a track survives when both
 * sides still have it or either side added it since the ancestor. A track the ancestor had
 * and one side removed is gone, which is how deletions travel between devices.
 */
function mergeTracks(base: Track[], local: Track[], remote: Track[], preferLocalOrder: boolean): Track[] {
  const baseIds = ids(base);
  const localIds = ids(local);
  const remoteIds = ids(remote);
  const keep = new Set<string>();
  for (const id of localIds) if (remoteIds.has(id) || !baseIds.has(id)) keep.add(id);
  for (const id of remoteIds) if (!baseIds.has(id)) keep.add(id);

  const localById = byId(local);
  const remoteById = byId(remote);
  const first = preferLocalOrder ? local : remote;
  const second = preferLocalOrder ? remote : local;
  const out: Track[] = [];
  const placed = new Set<string>();
  for (const list of [first, second]) {
    for (const t of list) {
      if (keep.has(t.id) && !placed.has(t.id)) {
        out.push(localById.get(t.id) ?? remoteById.get(t.id)!);
        placed.add(t.id);
      }
    }
  }
  return out;
}

/**
 * Favorites are newest-first. The merged order must be the same on every device or syncs
 * would rewrite the file forever, each side flipping the order back: additions since the
 * ancestor go first (by id, the only order both sides agree on), then the survivors in the
 * synced copy's order.
 */
function mergeFavorites(base: Track[], local: Track[], remote: Track[]): Track[] {
  const baseIds = ids(base);
  const localIds = ids(local);
  const remoteIds = ids(remote);
  const keep = new Set<string>();
  for (const id of localIds) if (remoteIds.has(id) || !baseIds.has(id)) keep.add(id);
  for (const id of remoteIds) if (!baseIds.has(id)) keep.add(id);

  const localById = byId(local);
  const remoteById = byId(remote);
  const track = (id: string) => localById.get(id) ?? remoteById.get(id)!;
  const additions = [...keep].filter((id) => !baseIds.has(id)).sort();
  const survivors = remote.filter((t) => keep.has(t.id) && baseIds.has(t.id)).map((t) => t.id);
  return [...additions, ...survivors].map(track);
}

function mergePlaylist(base: Playlist | undefined, local: Playlist, remote: Playlist): Playlist {
  let name: string;
  if (local.name === remote.name) name = local.name;
  else if (base && remote.name === base.name) name = local.name;
  else if (base && local.name === base.name) name = remote.name;
  else name = local.updatedAt >= remote.updatedAt ? local.name : remote.name;

  return {
    // The synced copy's id wins when the two sides created the "same" playlist independently.
    id: remote.id,
    name,
    createdAt: Math.min(local.createdAt, remote.createdAt),
    updatedAt: Math.max(local.updatedAt, remote.updatedAt),
    tracks: mergeTracks(base?.tracks ?? [], local.tracks, remote.tracks, local.updatedAt >= remote.updatedAt),
  };
}

/**
 * Three-way merge of two libraries against the last synced one (`base`, null on a device's
 * first sync). Comparing each side with the ancestor tells additions from deletions, so
 * removals and renames propagate; the backup import's union merge cannot do that.
 * A playlist deleted on one side and edited on the other is kept: losing music is worse
 * than keeping a playlist one device tried to delete.
 */
export function mergeLibraries(
  base: SyncLibrary | null,
  local: SyncLibrary,
  remote: SyncLibrary,
): { library: SyncLibrary; report: MergeReport } {
  const report: MergeReport = {
    playlistsAdded: 0,
    playlistsDeleted: 0,
    playlistsMerged: 0,
    tracksAdded: 0,
    tracksRemoved: 0,
    favoritesAdded: 0,
    favoritesRemoved: 0,
    conflicts: [],
  };
  const basePlaylists = new Map((base?.playlists ?? []).map((p) => [p.id, p]));
  const localPlaylists = new Map(local.playlists.map((p) => [p.id, p]));
  const remotePlaylists = new Map(remote.playlists.map((p) => [p.id, p]));

  const entries: Playlist[] = [];
  const handledLocal = new Set<string>();

  for (const remoteP of remote.playlists) {
    const baseP = basePlaylists.get(remoteP.id);
    // Match by id first. A playlist this device created independently under the same name
    // (typical on the first sync) matches by name instead of duplicating.
    let localP = localPlaylists.get(remoteP.id);
    if (!localP) {
      localP = local.playlists.find(
        (p) =>
          !handledLocal.has(p.id) &&
          !basePlaylists.has(p.id) &&
          p.name.toLocaleLowerCase() === remoteP.name.toLocaleLowerCase(),
      );
    }
    if (localP) handledLocal.add(localP.id);

    if (!localP) {
      if (baseP && !playlistChanged(remoteP, baseP)) {
        report.playlistsDeleted++; // deleted here, untouched there: the deletion stands
        continue;
      }
      if (baseP) report.conflicts.push(remoteP.name);
      entries.push(remoteP);
      report.playlistsAdded++;
      continue;
    }

    const merged = mergePlaylist(baseP, localP, remoteP);
    const mergedIds = ids(merged.tracks);
    report.tracksAdded += merged.tracks.filter((t) => !ids(localP.tracks).has(t.id)).length;
    report.tracksRemoved += localP.tracks.filter((t) => !mergedIds.has(t.id)).length;
    if (merged.name !== localP.name || !sameTracks(merged.tracks, localP.tracks)) report.playlistsMerged++;
    entries.push(merged);
  }

  for (const localP of local.playlists) {
    if (handledLocal.has(localP.id) || remotePlaylists.has(localP.id)) continue;
    const baseP = basePlaylists.get(localP.id);
    if (baseP && !playlistChanged(localP, baseP)) {
      report.playlistsDeleted++; // deleted on the other device, untouched here
      continue;
    }
    if (baseP) report.conflicts.push(localP.name);
    entries.push(localP);
    report.playlistsAdded++;
  }

  const favorites = mergeFavorites(base?.favorites ?? [], local.favorites, remote.favorites);
  const favoriteIds = ids(favorites);
  report.favoritesAdded = favorites.filter((t) => !ids(local.favorites).has(t.id)).length;
  report.favoritesRemoved = local.favorites.filter((t) => !favoriteIds.has(t.id)).length;

  // Newest first, the order new playlists appear in the app. A fixed order on every device
  // keeps syncs from rewriting the file just to flip the sidebar back and forth.
  entries.sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? -1 : 1));
  return { library: { favorites, playlists: entries }, report };
}

/** Structural equality for sync libraries, insensitive to key order. */
export function sameSyncLibrary(a: SyncLibrary, b: SyncLibrary): boolean {
  return canonical(a) === canonical(b);
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([x], [y]) => (x < y ? -1 : 1));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}
