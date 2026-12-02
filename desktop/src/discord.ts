import { randomUUID } from "node:crypto";
import { connect, type Socket } from "node:net";
import path from "node:path";

/**
 * "Listening to Musike" on the person's Discord profile, through the Discord app's local IPC socket (the protocol
 * discord-rpc libraries speak: an 8-byte header, opcode and length, then JSON). Nothing goes over the network from
 * here, and when Discord isn't running this quietly does nothing, trying again now and then.
 */

/** What is playing, as the web app reports it. */
export interface Presence {
  title: string;
  artist: string;
  album?: string;
  /** Cover URL (https): Discord shows it through its own image proxy. */
  art?: string;
  /** Epoch ms when the track would have started, and when it ends, for the elapsed/remaining bar. */
  startedAt: number;
  endsAt?: number;
  /** "Listen on YouTube" button. */
  url: string;
  buttonLabel: string;
}

const enum Op {
  Handshake = 0,
  Frame = 1,
  Close = 2,
  Ping = 3,
  Pong = 4,
}

const RETRY_MS = 20_000;

/** Every place a Discord client (stable, PTB, Canary, Flatpak, Snap) may have opened its socket. */
function socketPaths(): string[] {
  const ids = Array.from({ length: 10 }, (_, i) => i);
  if (process.platform === "win32") return ids.map((i) => `\\\\?\\pipe\\discord-ipc-${i}`);
  const base = process.env.XDG_RUNTIME_DIR || process.env.TMPDIR || process.env.TMP || process.env.TEMP || "/tmp";
  const dirs = [base, path.join(base, "app", "com.discordapp.Discord"), path.join(base, "snap.discord")];
  return dirs.flatMap((dir) => ids.map((i) => path.join(dir, `discord-ipc-${i}`)));
}

/** Discord rejects texts shorter than 2 or longer than 128 characters. */
const fit = (s: string) => {
  const t = s.trim();
  return (t.length < 2 ? `${t}  `.slice(0, 2) : t).slice(0, 128);
};

export class DiscordPresence {
  #socket: Socket | null = null;
  #ready = false;
  #connecting = false;
  #wanted: Presence | null = null;
  #retry: NodeJS.Timeout | null = null;
  #buffer = Buffer.alloc(0);
  #enabled = true;

  constructor(private readonly clientId: string) {}

  /** Shows `presence`, or clears it with null. Connects to Discord when needed. */
  set(presence: Presence | null) {
    this.#wanted = presence;
    if (!this.#enabled) return;
    if (this.#ready) this.#send();
    else if (presence) void this.#connect();
  }

  /** Turned off in Settings: clears the status and drops the connection. */
  setEnabled(on: boolean) {
    this.#enabled = on;
    if (on) {
      if (this.#wanted) void this.#connect();
      return;
    }
    if (this.#ready) this.#write(Op.Frame, { cmd: "SET_ACTIVITY", args: { pid: process.pid }, nonce: randomUUID() });
    this.destroy();
  }

  destroy() {
    if (this.#retry) clearTimeout(this.#retry);
    this.#retry = null;
    this.#ready = false;
    this.#socket?.destroy();
    this.#socket = null;
  }

  async #connect() {
    if (this.#connecting || this.#socket || !this.clientId) return;
    this.#connecting = true;
    try {
      for (const p of socketPaths()) {
        const socket = await new Promise<Socket | null>((resolve) => {
          const s = connect(p);
          s.once("connect", () => resolve(s));
          s.once("error", () => resolve(null));
        });
        if (!socket) continue;
        this.#attach(socket);
        return;
      }
      this.#later();
    } finally {
      this.#connecting = false;
    }
  }

  #attach(socket: Socket) {
    this.#socket = socket;
    this.#buffer = Buffer.alloc(0);
    socket.on("data", (chunk: Buffer) => this.#read(chunk));
    socket.on("close", () => {
      this.#socket = null;
      this.#ready = false;
      this.#later();
    });
    socket.on("error", () => socket.destroy());
    this.#write(Op.Handshake, { v: 1, client_id: this.clientId });
  }

  /** Tries again in a while, as long as something is playing (Discord may be opened later). */
  #later() {
    if (this.#retry || !this.#enabled) return;
    this.#retry = setTimeout(() => {
      this.#retry = null;
      if (this.#wanted && this.#enabled) void this.#connect();
    }, RETRY_MS);
    this.#retry.unref();
  }

  #read(chunk: Buffer) {
    this.#buffer = Buffer.concat([this.#buffer, chunk]);
    while (this.#buffer.length >= 8) {
      const op = this.#buffer.readUInt32LE(0);
      const length = this.#buffer.readUInt32LE(4);
      if (this.#buffer.length < 8 + length) return;
      const body = this.#buffer.subarray(8, 8 + length).toString("utf8");
      this.#buffer = this.#buffer.subarray(8 + length);
      let message: { evt?: string; cmd?: string } = {};
      try {
        message = JSON.parse(body);
      } catch {
        /* ignore a malformed frame */
      }
      if (op === Op.Ping) this.#write(Op.Pong, message);
      else if (op === Op.Close) this.#socket?.destroy();
      else if (op === Op.Frame && message.cmd === "DISPATCH" && message.evt === "READY") {
        this.#ready = true;
        this.#send();
      }
    }
  }

  #send() {
    const p = this.#wanted;
    const activity = p && {
      type: 2, // "Listening to"
      details: fit(p.title),
      state: fit(p.artist || p.album || "YouTube"),
      timestamps: { start: Math.round(p.startedAt), ...(p.endsAt ? { end: Math.round(p.endsAt) } : {}) },
      assets: {
        ...(p.art?.startsWith("https://") ? { large_image: p.art } : {}),
        large_text: fit(p.album || p.title),
      },
      buttons: [{ label: p.buttonLabel.slice(0, 32), url: p.url }],
    };
    this.#write(Op.Frame, { cmd: "SET_ACTIVITY", args: { pid: process.pid, ...(activity ? { activity } : {}) }, nonce: randomUUID() });
  }

  #write(op: Op, payload: unknown) {
    if (!this.#socket) return;
    const json = Buffer.from(JSON.stringify(payload), "utf8");
    const header = Buffer.alloc(8);
    header.writeUInt32LE(op, 0);
    header.writeUInt32LE(json.length, 4);
    this.#socket.write(Buffer.concat([header, json]));
  }
}
