import { spawn } from "node:child_process";

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class McpClient {
  constructor(bin, basePath, timeoutMs = 20000) {
    this.proc = spawn(bin, ["--no-warmup", basePath], {
      stdio: ["pipe", "pipe", "pipe"],
      env: process.env,
    });
    this.timeoutMs = timeoutMs;
    this.nextId = 1;
    this.pending = new Map();
    this.buffer = Buffer.alloc(0);

    this.proc.stdout.on("data", (chunk) => this.onData(chunk));
    this.proc.on("exit", (code, signal) => {
      for (const [, pending] of this.pending) {
        clearTimeout(pending.timer);
        pending.reject(new Error(`mcp exited code=${code} signal=${signal}`));
      }
      this.pending.clear();
    });
  }

  onData(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    let nl;
    while ((nl = this.buffer.indexOf("\n")) !== -1) {
      const line = this.buffer.slice(0, nl).toString("utf8").trim();
      this.buffer = this.buffer.slice(nl + 1);
      if (!line) continue;

      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        continue;
      }

      if (msg.id !== undefined && this.pending.has(msg.id)) {
        const pending = this.pending.get(msg.id);
        clearTimeout(pending.timer);
        this.pending.delete(msg.id);
        if (msg.error) pending.reject(new Error(JSON.stringify(msg.error)));
        else pending.resolve(msg.result);
      }
    }
  }

  request(method, params) {
    const id = this.nextId++;
    const payload = { jsonrpc: "2.0", id, method, params };

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`timeout waiting for ${method}`));
      }, this.timeoutMs);

      this.pending.set(id, { resolve, reject, timer });
      this.proc.stdin.write(`${JSON.stringify(payload)}\n`);
    });
  }

  notify(method, params) {
    this.proc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`);
  }

  async init() {
    await this.request("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "fff-grep-repro", version: "0.1.0" },
    });
    this.notify("notifications/initialized", {});
    await this.request("tools/list", {});
  }

  async callTool(name, args) {
    return this.request("tools/call", { name, arguments: args });
  }

  async waitUntilIndexed(probeQuery = "TODO", scanWaitMs = 30000) {
    const start = Date.now();
    while (Date.now() - start < scanWaitMs) {
      const probe = await this.callTool("find_files", { query: probeQuery, maxResults: 1 });
      const text = probe?.content?.[0]?.text || "";
      if (!text.includes("(0 indexed)")) return;
      await sleep(80);
    }
    throw new Error(`scan timeout after ${scanWaitMs}ms`);
  }

  close() {
    if (!this.proc.killed) this.proc.kill("SIGTERM");
  }
}

export function parseGrepText(text) {
  const lines = String(text || "").split("\n");
  let currentFile = "";
  let cursor = "";
  const matches = [];

  for (const raw of lines) {
    const line = raw.replace(/\r$/, "");
    if (!line) continue;

    if (line.startsWith("cursor: ")) {
      cursor = line.slice("cursor: ".length).trim();
      continue;
    }

    if (/^\d+\/\d+ matches shown$/.test(line)) continue;
    if (line === "0 matches.") continue;
    if (line.startsWith("→ Read ")) continue;
    if (line.startsWith("! ")) continue;

    const match = line.match(/^\s*(\d+):\s?(.*)$/);
    if (match && currentFile) {
      matches.push({
        file: currentFile,
        line: Number(match[1]),
        text: match[2],
      });
      continue;
    }

    if (!line.startsWith(" ")) {
      currentFile = line.trim();
    }
  }

  return { matches, cursor };
}
