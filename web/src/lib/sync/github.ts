import type { SyncLibrary } from "./merge";

/** Where the synced library lives on GitHub, and the token that may read and write it. */
export interface GithubSyncConfig {
  owner: string;
  repo: string;
  branch: string;
  path: string;
  token: string;
  deviceName: string;
}

export type SyncErrorKind =
  | "auth"
  | "notFound"
  | "repoAccess"
  | "branchMissing"
  | "conflict"
  | "rateLimit"
  | "network"
  | "invalid"
  | "http";

/** A sync failure the settings UI can explain; `kind` picks the message. */
export class SyncError extends Error {
  kind: SyncErrorKind;
  status: number | null;

  constructor(kind: SyncErrorKind, message: string, status: number | null = null) {
    super(message);
    this.kind = kind;
    this.status = status;
  }
}

/** The file stored in the repository: the synced library plus where it came from. */
interface SyncFile {
  format: "musike-sync";
  version: 1;
  updatedAt: string;
  device: string;
  library: SyncLibrary;
}

type FetchFn = typeof fetch;

const contentsUrl = (c: GithubSyncConfig) =>
  `https://api.github.com/repos/${encodeURIComponent(c.owner)}/${encodeURIComponent(c.repo)}/contents/${c.path
    .split("/")
    .map(encodeURIComponent)
    .join("/")}`;

const headers = (c: GithubSyncConfig) => ({
  authorization: `Bearer ${c.token}`,
  accept: "application/vnd.github+json",
  "x-github-api-version": "2022-11-28",
});

async function githubFetch(fetchFn: FetchFn, url: string, init: RequestInit): Promise<Response> {
  let res: Response;
  try {
    res = await fetchFn(url, init);
  } catch {
    throw new SyncError("network", "Couldn't reach GitHub");
  }
  if (res.ok) return res;
  const body = (await res.json().catch(() => ({}))) as { message?: string };
  const message = body.message ?? `GitHub answered ${res.status}`;
  if (res.status === 401) throw new SyncError("auth", message, res.status);
  if (res.status === 403 && res.headers.get("x-ratelimit-remaining") === "0") throw new SyncError("rateLimit", message, res.status);
  if (res.status === 403) throw new SyncError("auth", message, res.status);
  if (res.status === 409 || res.status === 422) throw new SyncError("conflict", message, res.status);
  if (res.status === 404) throw new SyncError("notFound", message, res.status);
  throw new SyncError("http", message, res.status);
}

export function encodeBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

export function decodeBase64(base64: string): string {
  const binary = atob(base64.replace(/\s/g, ""));
  const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function parseSyncLibrary(text: string): SyncLibrary {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new SyncError("invalid", "The sync file isn't readable JSON");
  }
  const file = data as Partial<SyncFile> & Partial<SyncLibrary>;
  // Accept the wrapped sync file and a plain library JSON put there by hand.
  const library = file.format === "musike-sync" ? file.library : file;
  if (!library || !Array.isArray(library.favorites) || !Array.isArray(library.playlists)) {
    throw new SyncError("invalid", "The sync file doesn't hold a Musike library");
  }
  return { favorites: library.favorites, playlists: library.playlists };
}

/**
 * A 404 from the contents API covers three different problems: the file isn't
 * there yet, the branch isn't there, or the token can't see the repository at
 * all (GitHub hides private repositories from tokens without access to them).
 * Asking about the repository and the branch tells them apart.
 */
async function probeRepoAccess(config: GithubSyncConfig, fetchFn: FetchFn): Promise<void> {
  const repoUrl = `https://api.github.com/repos/${encodeURIComponent(config.owner)}/${encodeURIComponent(config.repo)}`;
  try {
    await githubFetch(fetchFn, repoUrl, { headers: headers(config) });
  } catch (e) {
    if (e instanceof SyncError && e.kind === "notFound") {
      throw new SyncError("repoAccess", "GitHub can't see this repository with this token", 404);
    }
    throw e;
  }
  try {
    await githubFetch(fetchFn, `${repoUrl}/branches/${encodeURIComponent(config.branch)}`, { headers: headers(config) });
  } catch (e) {
    if (e instanceof SyncError && e.kind === "notFound") {
      throw new SyncError("branchMissing", "The branch doesn't exist in this repository", 404);
    }
    throw e;
  }
}

/** Reads the synced library; null when the file doesn't exist yet (first sync). */
export async function readSyncFile(
  config: GithubSyncConfig,
  fetchFn: FetchFn = fetch,
): Promise<{ library: SyncLibrary; sha: string } | null> {
  let res: Response;
  try {
    res = await githubFetch(fetchFn, `${contentsUrl(config)}?ref=${encodeURIComponent(config.branch)}`, {
      headers: headers(config),
    });
  } catch (e) {
    // The file may simply not exist yet; the probe separates that from a
    // repository or branch this token can't reach.
    if (e instanceof SyncError && e.kind === "notFound") {
      await probeRepoAccess(config, fetchFn);
      return null;
    }
    throw e;
  }
  const body = (await res.json()) as { content?: string; sha?: string; encoding?: string };
  if (typeof body.content !== "string" || typeof body.sha !== "string") {
    throw new SyncError("invalid", "GitHub didn't return the sync file's contents");
  }
  return { library: parseSyncLibrary(decodeBase64(body.content)), sha: body.sha };
}

/** Writes the synced library as one commit; returns the new file sha. */
export async function writeSyncFile(
  config: GithubSyncConfig,
  library: SyncLibrary,
  sha: string | null,
  fetchFn: FetchFn = fetch,
): Promise<string> {
  const file: SyncFile = {
    format: "musike-sync",
    version: 1,
    updatedAt: new Date().toISOString(),
    device: config.deviceName,
    library,
  };
  let res: Response;
  try {
    res = await githubFetch(fetchFn, contentsUrl(config), {
      method: "PUT",
      headers: { ...headers(config), "content-type": "application/json" },
      body: JSON.stringify({
        message: `Sync Musike library from ${config.deviceName || "a device"}`,
        content: encodeBase64(JSON.stringify(file, null, 2)),
        branch: config.branch,
        ...(sha ? { sha } : {}),
      }),
    });
  } catch (e) {
    if (e instanceof SyncError && e.kind === "notFound") await probeRepoAccess(config, fetchFn);
    throw e;
  }
  const body = (await res.json()) as { content?: { sha?: string } };
  if (typeof body.content?.sha !== "string") throw new SyncError("http", "GitHub didn't confirm the sync file");
  return body.content.sha;
}
