const fs = require("fs");
const path = require("path");

const VOLUME_DIR = fs.existsSync("/data") ? "/data" : __dirname;
const DATA_FILE = process.env.DATA_FILE || path.join(VOLUME_DIR, "guild-data.json");
const BACKUP_FILE = `${DATA_FILE}.bak`;
const DEFAULT_PREFIX = process.env.DEFAULT_PREFIX || "?";

const DEFAULT_MODERATION = Object.freeze({
  bypassRoleId: "",
  logChannelId: "",
  funChannelId: "",
  blockInvites: true,
  blockAllLinks: false
});

function readJsonSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, "utf8").trim();
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

let store = readJsonSafe(DATA_FILE) || readJsonSafe(BACKUP_FILE) || {};

function loadStore() {
  const fresh = readJsonSafe(DATA_FILE) || readJsonSafe(BACKUP_FILE);
  if (fresh) store = fresh;
  return store;
}

function saveStore() {
  const serialized = JSON.stringify(store, null, 2);
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  const tmp = `${DATA_FILE}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, serialized, "utf8");
  fs.renameSync(tmp, DATA_FILE);

  try {
    const bakTmp = `${BACKUP_FILE}.${process.pid}.tmp`;
    fs.writeFileSync(bakTmp, serialized, "utf8");
    fs.renameSync(bakTmp, BACKUP_FILE);
  } catch {
    // Non-fatal backup error
  }
}

function normalizeModeration(mod) {
  const src = mod && typeof mod === "object" ? mod : {};
  return {
    bypassRoleId: String(src.bypassRoleId || "").trim(),
    logChannelId: String(src.logChannelId || "").trim(),
    funChannelId: String(src.funChannelId || "").trim(),
    blockInvites: src.blockInvites !== false,
    blockAllLinks: Boolean(src.blockAllLinks)
  };
}

function getGuildStore(guildId, { reload = true } = {}) {
  if (!guildId) {
    return { prefix: DEFAULT_PREFIX, moderation: { ...DEFAULT_MODERATION } };
  }
  if (reload) loadStore();

  const key = String(guildId);
  if (!store[key] || typeof store[key] !== "object") {
    store[key] = {
      prefix: DEFAULT_PREFIX,
      moderation: { ...DEFAULT_MODERATION }
    };
    saveStore();
  }

  const g = store[key];
  if (!g.prefix) g.prefix = DEFAULT_PREFIX;
  g.moderation = normalizeModeration(g.moderation);
  return g;
}

function getModerationSetup(guildId) {
  return getGuildStore(guildId, { reload: true }).moderation;
}

function updateModerationSetup(guildId, patch = {}) {
  if (!guildId) return { ...DEFAULT_MODERATION };
  loadStore();
  const g = getGuildStore(guildId, { reload: false });
  const next = { ...g.moderation };

  if (patch.bypassRoleId !== undefined) next.bypassRoleId = String(patch.bypassRoleId || "").trim();
  if (patch.logChannelId !== undefined) next.logChannelId = String(patch.logChannelId || "").trim();
  if (patch.funChannelId !== undefined) next.funChannelId = String(patch.funChannelId || "").trim();
  if (patch.blockInvites !== undefined) next.blockInvites = Boolean(patch.blockInvites);
  if (patch.blockAllLinks !== undefined) next.blockAllLinks = Boolean(patch.blockAllLinks);

  g.moderation = normalizeModeration(next);
  saveStore();
  return g.moderation;
}

module.exports = {
  loadStore,
  saveStore,
  getGuildStore,
  getModerationSetup,
  updateModerationSetup
};
