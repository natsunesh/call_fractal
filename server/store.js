import fs from "node:fs";
import path from "node:path";
import { atomicWrite, safeText } from "./util.js";

const MAX_MESSAGES = 500;
const DONE_TTL = 7 * 24 * 60 * 60 * 1000;
const DONE_MAX = 3000;
const IMPORTANCE = new Set(["normal", "important", "urgent"]);

export function sanitizeMessage(raw) {
  if (!raw || typeof raw !== "object") return null;
  const id = typeof raw.id === "string" ? raw.id.slice(0, 64) : "";
  const text = safeText(raw.text, 500);
  if (!id || !text) return null;
  return {
    id,
    text,
    from: safeText(raw.from, 40) || "Гость",
    fromIp: safeText(raw.fromIp, 60),
    importance: IMPORTANCE.has(raw.importance) ? raw.importance : "normal",
    createdAt: Number(raw.createdAt) || Date.now(),
    receivedAt: Number(raw.receivedAt) || Date.now(),
    source: raw.source === "peer" ? "peer" : "lan",
  };
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

export class MessageStore {
  constructor(dataDir, logger) {
    this.logger = logger;
    this.messagesFile = path.join(dataDir, "messages.json");
    this.doneFile = path.join(dataDir, "done.json");
    const rawMessages = readJson(this.messagesFile, []);
    this.messages = Array.isArray(rawMessages)
      ? rawMessages.map(sanitizeMessage).filter(Boolean).slice(-MAX_MESSAGES)
      : [];
    const rawDone = readJson(this.doneFile, {});
    this.done = new Map(
      Object.entries(rawDone && typeof rawDone === "object" ? rawDone : {})
        .filter(([, timestamp]) => Number.isFinite(Number(timestamp)))
        .map(([id, timestamp]) => [id, Number(timestamp)]),
    );
    this.pruneDone();
    this.#sort();
  }

  #sort() {
    this.messages.sort((a, b) => a.createdAt - b.createdAt || a.receivedAt - b.receivedAt);
  }

  #saveMessages() {
    atomicWrite(this.messagesFile, JSON.stringify(this.messages, null, 2));
  }

  #saveDone() {
    atomicWrite(this.doneFile, JSON.stringify(Object.fromEntries(this.done), null, 2));
  }

  has(id) {
    return this.messages.some((message) => message.id === id);
  }

  add(message) {
    const clean = sanitizeMessage(message);
    if (!clean) return false;
    if (this.done.has(clean.id) || this.has(clean.id)) return false;
    this.messages.push(clean);
    this.#sort();
    if (this.messages.length > MAX_MESSAGES) {
      const dropped = this.messages.length - MAX_MESSAGES;
      this.messages.splice(0, dropped);
      this.logger?.warn(`messages: переполнение, удалено старых: ${dropped}`);
    }
    this.#saveMessages();
    return true;
  }

  list() {
    return [...this.messages].sort(
      (a, b) => b.createdAt - a.createdAt || b.receivedAt - a.receivedAt,
    );
  }

  doneOne(id) {
    if (typeof id !== "string" || !id) return false;
    const index = this.messages.findIndex((message) => message.id === id);
    const existed = index >= 0;
    if (existed) this.messages.splice(index, 1);
    this.done.set(id, Date.now());
    this.#saveMessages();
    this.#saveDone();
    return existed;
  }

  doneMany(ids) {
    let changed = 0;
    for (const id of Array.isArray(ids) ? ids : []) {
      if (typeof id !== "string" || !id) continue;
      if (this.doneOne(id)) changed += 1;
      else this.done.set(id, Date.now());
    }
    if (changed > 0) this.#saveDone();
    return changed;
  }

  clearAll() {
    const ids = this.messages.map((message) => message.id);
    for (const id of ids) this.done.set(id, Date.now());
    this.messages = [];
    this.#saveMessages();
    this.#saveDone();
    return ids;
  }

  pruneDone() {
    const now = Date.now();
    for (const [id, timestamp] of this.done) {
      if (now - timestamp > DONE_TTL) this.done.delete(id);
    }
    if (this.done.size > DONE_MAX) {
      const newest = [...this.done.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, DONE_MAX);
      this.done = new Map(newest);
    }
  }

  recentDoneIds() {
    this.pruneDone();
    return [...this.done.keys()];
  }

  merge(messages, doneIds) {
    let added = 0;
    let removed = 0;

    for (const id of Array.isArray(doneIds) ? doneIds : []) {
      if (typeof id !== "string" || !id || this.done.has(id)) continue;
      this.done.set(id, Date.now());
      const index = this.messages.findIndex((message) => message.id === id);
      if (index >= 0) {
        this.messages.splice(index, 1);
        removed += 1;
      }
    }

    for (const raw of Array.isArray(messages) ? messages : []) {
      const clean = sanitizeMessage(raw);
      if (!clean || this.done.has(clean.id) || this.has(clean.id)) continue;
      this.messages.push(clean);
      added += 1;
    }

    if (added > 0) {
      this.#sort();
      if (this.messages.length > MAX_MESSAGES) {
        this.messages.splice(0, this.messages.length - MAX_MESSAGES);
      }
    }
    if (added > 0 || removed > 0) {
      this.#saveMessages();
      this.#saveDone();
    }
    return { added, removed };
  }
}
