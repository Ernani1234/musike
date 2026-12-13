import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeLibraries, sameSyncLibrary, type SyncLibrary } from "./merge.ts";
import type { Playlist, Track } from "../types.ts";

const t = (id: string): Track => ({ id, title: `Song ${id}`, artist: "Artist", duration: 200, thumb: "", art: "", kind: "song" });
const p = (id: string, name: string, tracks: Track[], updatedAt = 1000): Playlist => ({ id, name, createdAt: 500, updatedAt, tracks });
const lib = (playlists: Playlist[], favorites: Track[] = []): SyncLibrary => ({ favorites, playlists });
const trackIds = (playlist: Playlist) => playlist.tracks.map((x) => x.id);

test("first sync unions both libraries and matches same-name playlists", () => {
  const local = lib([p("aaa", "Focus", [t("1"), t("2")]), p("bbb", "Gym", [t("3")])], [t("9")]);
  const remote = lib([p("zzz", "focus", [t("2"), t("4")]), p("yyy", "Chill", [t("5")])], [t("8")]);
  const { library } = mergeLibraries(null, local, remote);
  assert.equal(library.playlists.length, 3);
  const focus = library.playlists.find((x) => x.name.toLocaleLowerCase() === "focus")!;
  assert.deepEqual(new Set(trackIds(focus)), new Set(["1", "2", "4"]));
  assert.equal(focus.id, "zzz"); // the synced copy's id becomes canonical
  assert.deepEqual(new Set(library.favorites.map((x) => x.id)), new Set(["8", "9"]));
});

test("first sync against an empty remote keeps the local library as is", () => {
  const local = lib([p("aaa", "Focus", [t("1")])], [t("2")]);
  const { library } = mergeLibraries(null, local, lib([]));
  assert.ok(sameSyncLibrary(library, local));
});

test("a track deleted on one device stays deleted", () => {
  const base = lib([p("aaa", "Focus", [t("1"), t("2"), t("3")])]);
  const local = lib([p("aaa", "Focus", [t("1"), t("3")], 2000)]);
  const remote = lib([p("aaa", "Focus", [t("1"), t("2"), t("3")])]);
  const { library } = mergeLibraries(base, local, remote);
  assert.deepEqual(trackIds(library.playlists[0]), ["1", "3"]);
});

test("additions from both sides combine, deletions from either side apply", () => {
  const base = lib([p("aaa", "Focus", [t("1"), t("2"), t("3")])]);
  const local = lib([p("aaa", "Focus", [t("1"), t("3"), t("4")], 3000)]); // -2, +4
  const remote = lib([p("aaa", "Focus", [t("1"), t("2"), t("3"), t("5")], 2000)]); // +5
  const { library } = mergeLibraries(base, local, remote);
  assert.deepEqual(new Set(trackIds(library.playlists[0])), new Set(["1", "3", "4", "5"]));
});

test("rename propagates; conflicting renames take the newer edit", () => {
  const base = lib([p("aaa", "Focus", [t("1")])]);
  const local = lib([p("aaa", "Deep Focus", [t("1")], 2000)]);
  const remote = lib([p("aaa", "Focus", [t("1")])]);
  assert.equal(mergeLibraries(base, local, remote).library.playlists[0].name, "Deep Focus");

  const both = lib([p("aaa", "Concentration", [t("1")], 3000)]);
  assert.equal(mergeLibraries(base, local, both).library.playlists[0].name, "Concentration");
});

test("playlist deleted on one side, untouched on the other: stays deleted", () => {
  const base = lib([p("aaa", "Focus", [t("1")]), p("bbb", "Gym", [t("2")])]);
  const local = lib([p("aaa", "Focus", [t("1")])]);
  const remote = lib([p("aaa", "Focus", [t("1")]), p("bbb", "Gym", [t("2")])]);
  const { library, report } = mergeLibraries(base, local, remote);
  assert.deepEqual(library.playlists.map((x) => x.id), ["aaa"]);
  assert.equal(report.playlistsDeleted, 1);
});

test("delete vs edit keeps the edited playlist and reports the conflict", () => {
  const base = lib([p("aaa", "Focus", [t("1")])]);
  const local = lib([]);
  const remote = lib([p("aaa", "Focus", [t("1"), t("2")], 2000)]);
  const { library, report } = mergeLibraries(base, local, remote);
  assert.equal(library.playlists.length, 1);
  assert.deepEqual(trackIds(library.playlists[0]), ["1", "2"]);
  assert.deepEqual(report.conflicts, ["Focus"]);
});

test("favorite removed on one device is removed everywhere", () => {
  const base = lib([], [t("1"), t("2")]);
  const local = lib([], [t("2")]);
  const remote = lib([], [t("1"), t("2")]);
  const { library } = mergeLibraries(base, local, remote);
  assert.deepEqual(library.favorites.map((x) => x.id), ["2"]);
});

test("identical libraries merge to themselves", () => {
  const base = lib([p("aaa", "Focus", [t("1"), t("2")])], [t("3")]);
  const { library, report } = mergeLibraries(base, structuredClone(base), structuredClone(base));
  assert.ok(sameSyncLibrary(library, base));
  assert.equal(report.playlistsMerged, 0);
  assert.equal(report.tracksAdded, 0);
});

test("sameSyncLibrary ignores key order and undefined fields", () => {
  const a = lib([p("aaa", "Focus", [t("1")])]);
  const b = JSON.parse(JSON.stringify(a)) as SyncLibrary;
  assert.ok(sameSyncLibrary(a, b));
  assert.ok(!sameSyncLibrary(a, lib([])));
});
