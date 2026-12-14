import { test } from "node:test";
import assert from "node:assert/strict";
import { readSyncFile, writeSyncFile, type GithubSyncConfig } from "./github.ts";
import { mergeLibraries, sameSyncLibrary, type SyncLibrary } from "./merge.ts";
import type { Playlist, Track } from "../types.ts";

/**
 * Two devices syncing through an in-memory stand-in for the GitHub Contents API,
 * running the same read → merge → apply → write cycle as sync.ts.
 */

const t = (id: string): Track => ({ id, title: `Song ${id}`, artist: "Artist", duration: 200, thumb: "", art: "", kind: "song" });
const p = (id: string, name: string, tracks: Track[], updatedAt = 1000): Playlist => ({ id, name, createdAt: 500, updatedAt, tracks });

class FakeGitHub {
  file: { content: string; sha: string } | null = null;
  private counter = 0;

  fetch = (async (url: string, init: RequestInit = {}) => {
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if ((init.method ?? "GET") === "GET") {
      // The repository and its branch exist; only the file may be missing.
      if (!url.includes("/contents/")) return json({ name: "musike-library" });
      if (!this.file) return json({ message: "Not Found" }, 404);
      return json({ content: Buffer.from(this.file.content, "utf8").toString("base64"), sha: this.file.sha, encoding: "base64" });
    }
    const body = JSON.parse(String(init.body)) as { content: string; sha?: string };
    if (this.file && body.sha !== this.file.sha) return json({ message: "sha does not match" }, 409);
    if (!this.file && body.sha) return json({ message: "sha does not match" }, 422);
    const sha = `sha-${++this.counter}`;
    this.file = { content: Buffer.from(body.content, "base64").toString("utf8"), sha };
    return json({ content: { sha } });
  }) as typeof fetch;
}

class Device {
  library: SyncLibrary;
  base: SyncLibrary | null = null;
  private github: FakeGitHub;
  private config: GithubSyncConfig;

  constructor(github: FakeGitHub, config: GithubSyncConfig, library: SyncLibrary) {
    this.github = github;
    this.config = config;
    this.library = library;
  }

  async sync() {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const remote = await readSyncFile(this.config, this.github.fetch);
        const { library: merged } = mergeLibraries(this.base, this.library, remote?.library ?? { favorites: [], playlists: [] });
        // Stands in for importLibrary("replace") + reload; cloned because the real base is
        // stored as JSON, so later local edits must not leak into it.
        this.library = structuredClone(merged);
        let sha = remote?.sha ?? null;
        if (!remote || !sameSyncLibrary(merged, remote.library)) {
          sha = await writeSyncFile(this.config, merged, sha, this.github.fetch);
        }
        this.base = structuredClone(merged);
        return;
      } catch (e) {
        if (attempt === 0 && (e as { kind?: string }).kind === "conflict") continue;
        throw e;
      }
    }
  }
}

const configFor = (deviceName: string): GithubSyncConfig => ({
  owner: "mirconegri",
  repo: "musike-library",
  branch: "main",
  path: "library.json",
  token: "test",
  deviceName,
});

test("two devices converge through adds, renames and deletions", async () => {
  const github = new FakeGitHub();
  const phone = new Device(github, configFor("Phone"), { favorites: [t("9")], playlists: [p("aaa", "Focus", [t("1"), t("2")])] });
  const pc = new Device(github, configFor("PC"), { favorites: [], playlists: [p("bbb", "Gym", [t("3")])] });

  await phone.sync(); // creates the file
  await pc.sync(); // first sync: unions Gym with Focus, favorites travel
  assert.equal(pc.library.playlists.length, 2);
  assert.deepEqual(pc.library.favorites.map((x) => x.id), ["9"]);

  await phone.sync(); // phone picks up Gym
  assert.equal(phone.library.playlists.length, 2);

  // PC renames Focus and removes a track; phone adds a favorite meanwhile.
  pc.library.playlists = pc.library.playlists.map((x) => (x.id === "aaa" ? p("aaa", "Deep Focus", [t("1")], 2000) : x));
  phone.library.favorites = [t("7"), ...phone.library.favorites];
  await pc.sync();
  await phone.sync();
  await pc.sync();

  for (const device of [phone, pc]) {
    const focus = device.library.playlists.find((x) => x.id === "aaa")!;
    assert.equal(focus.name, "Deep Focus");
    assert.deepEqual(focus.tracks.map((x) => x.id), ["1"]); // deletion propagated, track 2 stayed gone
    assert.deepEqual(new Set(device.library.favorites.map((x) => x.id)), new Set(["7", "9"]));
  }
  assert.ok(sameSyncLibrary(phone.library, pc.library));
});

test("a device that syncs again with nothing new writes nothing", async () => {
  const github = new FakeGitHub();
  const phone = new Device(github, configFor("Phone"), { favorites: [], playlists: [p("aaa", "Focus", [t("1")])] });
  await phone.sync();
  const shaAfterFirst = github.file?.sha;
  await phone.sync();
  assert.equal(github.file?.sha, shaAfterFirst);
});

test("favorites added on both devices at once converge and stay put", async () => {
  const github = new FakeGitHub();
  const start: SyncLibrary = { favorites: [t("9")], playlists: [] };
  const phone = new Device(github, configFor("Phone"), structuredClone(start));
  const pc = new Device(github, configFor("PC"), structuredClone(start));
  await phone.sync();
  await pc.sync();

  phone.library.favorites = [t("7"), ...phone.library.favorites];
  pc.library.favorites = [t("8"), ...pc.library.favorites];
  await pc.sync();
  await phone.sync();
  await pc.sync();

  assert.ok(sameSyncLibrary(phone.library, pc.library));
  assert.deepEqual(new Set(phone.library.favorites.map((x) => x.id)), new Set(["7", "8", "9"]));

  const sha = github.file?.sha;
  await phone.sync();
  await pc.sync();
  assert.equal(github.file?.sha, sha); // settled: no order-flipping rewrites
});

test("deleting a playlist on one device removes it on the other", async () => {
  const github = new FakeGitHub();
  const start: SyncLibrary = { favorites: [], playlists: [p("aaa", "Focus", [t("1")]), p("bbb", "Gym", [t("2")])] };
  const phone = new Device(github, configFor("Phone"), structuredClone(start));
  const pc = new Device(github, configFor("PC"), structuredClone(start));
  await phone.sync();
  await pc.sync();

  phone.library.playlists = phone.library.playlists.filter((x) => x.id !== "bbb");
  await phone.sync();
  await pc.sync();
  assert.deepEqual(pc.library.playlists.map((x) => x.id), ["aaa"]);
});
