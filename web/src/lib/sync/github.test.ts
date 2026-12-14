import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeBase64, encodeBase64, readSyncFile, SyncError, writeSyncFile, type GithubSyncConfig } from "./github.ts";

const config: GithubSyncConfig = {
  owner: "mirconegri",
  repo: "musike-library",
  branch: "main",
  path: "library.json",
  token: "test-token",
  deviceName: "Test phone",
};

const library = {
  favorites: [{ id: "abc12345678", title: "Café del Mar", artist: "Energy 52", duration: 200, thumb: "", art: "", kind: "song" as const }],
  playlists: [],
};

function fakeFetch(handler: (url: string, init: RequestInit) => Response): typeof fetch {
  return (async (url: string | URL | Request, init?: RequestInit) => handler(String(url), init ?? {})) as typeof fetch;
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

test("base64 round-trips non-ASCII text", () => {
  assert.equal(decodeBase64(encodeBase64("Café del Mar — 🎵")), "Café del Mar — 🎵");
});

test("reads and parses the sync file, sending the token", async () => {
  const file = { format: "musike-sync", version: 1, updatedAt: "2026-12-13T00:00:00Z", device: "PC", library };
  let seenAuth = "";
  const fetchFn = fakeFetch((_url, init) => {
    seenAuth = (init.headers as Record<string, string>).authorization;
    return json({ content: encodeBase64(JSON.stringify(file)), sha: "abc123", encoding: "base64" });
  });
  const result = await readSyncFile(config, fetchFn);
  assert.equal(seenAuth, "Bearer test-token");
  assert.equal(result?.sha, "abc123");
  assert.equal(result?.library.favorites[0].title, "Café del Mar");
});

test("a missing file reads as null (first sync)", async () => {
  const fetchFn = fakeFetch((url) =>
    url.includes("/contents/") ? json({ message: "Not Found" }, 404) : json({ name: "musike-library" }),
  );
  assert.equal(await readSyncFile(config, fetchFn), null);
});

test("a repository the token can't see is reported as repoAccess", async () => {
  const fetchFn = fakeFetch(() => json({ message: "Not Found" }, 404));
  await assert.rejects(readSyncFile(config, fetchFn), (e: unknown) => e instanceof SyncError && e.kind === "repoAccess");
});

test("a missing branch is reported as branchMissing", async () => {
  const fetchFn = fakeFetch((url) =>
    url.includes("/branches/") || url.includes("/contents/")
      ? json({ message: "Not Found" }, 404)
      : json({ name: "musike-library" }),
  );
  await assert.rejects(readSyncFile(config, fetchFn), (e: unknown) => e instanceof SyncError && e.kind === "branchMissing");
});

test("a file that isn't a Musike library is rejected", async () => {
  const fetchFn = fakeFetch(() => json({ content: encodeBase64('{"hello": true}'), sha: "x" }));
  await assert.rejects(readSyncFile(config, fetchFn), (e: unknown) => e instanceof SyncError && e.kind === "invalid");
});

test("write sends the previous sha and returns the new one", async () => {
  let sent: Record<string, unknown> = {};
  const fetchFn = fakeFetch((_url, init) => {
    sent = JSON.parse(String(init.body)) as Record<string, unknown>;
    return json({ content: { sha: "new-sha" } });
  });
  const sha = await writeSyncFile(config, library, "old-sha", fetchFn);
  assert.equal(sha, "new-sha");
  assert.equal(sent.sha, "old-sha");
  assert.equal(sent.branch, "main");
  const written = JSON.parse(decodeBase64(String(sent.content))) as { format: string; device: string };
  assert.equal(written.format, "musike-sync");
  assert.equal(written.device, "Test phone");
});

test("a sha conflict is reported as a conflict, a bad token as auth", async () => {
  const conflict = fakeFetch(() => json({ message: "sha does not match" }, 409));
  await assert.rejects(writeSyncFile(config, library, "old", conflict), (e: unknown) => e instanceof SyncError && e.kind === "conflict");

  const badToken = fakeFetch(() => json({ message: "Bad credentials" }, 401));
  await assert.rejects(readSyncFile(config, badToken), (e: unknown) => e instanceof SyncError && e.kind === "auth");
});

test("network failure is reported as a network error", async () => {
  const down = fakeFetch(() => {
    throw new TypeError("fetch failed");
  });
  await assert.rejects(readSyncFile(config, down), (e: unknown) => e instanceof SyncError && e.kind === "network");
});
