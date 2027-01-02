const fs = require("fs");
const path = require("path");

const VOLUME_DIR = fs.existsSync("/data") ? "/data" : __dirname;
const DATA_FILE = process.env.DATA_FILE || path.join(VOLUME_DIR, "guild-data.json");
const BACKUP_FILE = `${DATA_FILE}.bak`;
const DEFAULT_PREFIX = process.env.DEFAULT_PREFIX || "?";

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
  store = readJsonSafe(DATA_FILE) || readJsonSafe(BACKUP_FILE) || store || {};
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

function getGuildStore(guildId) {
  const key = String(guildId);
  if (!store[key] || typeof store[key] !== "object") {
    store[key] = {
      prefix: DEFAULT_PREFIX,
      moderation: {
        bypassRoleId: "",
        logChannelId: "",
        funChannelId: "",
        blockInvites: true,
        blockAllLinks: false
      }
    };
    saveStore();
  }

  const g = store[key];
  if (!g.moderation || typeof g.moderation !== "object") {
    g.moderation = {
      bypassRoleId: "",
      logChannelId: "",
      funChannelId: "",
      blockInvites: true,
      blockAllLinks: false
    };
  } else {
    g.moderation.bypassRoleId = String(g.moderation.bypassRoleId || "").trim();
    g.moderation.logChannelId = String(g.moderation.logChannelId || "").trim();
    g.moderation.funChannelId = String(g.moderation.funChannelId || "").trim();
    g.moderation.blockInvites = g.moderation.blockInvites !== false;
    g.moderation.blockAllLinks = Boolean(g.moderation.blockAllLinks);
  }
  return g;
}

function getModerationSetup(guildId) {
  return getGuildStore(guildId).moderation;
}

function updateModerationSetup(guildId, patch) {
  const g = getGuildStore(guildId);
  g.moderation = {
    ...g.moderation,
    ...patch,
    bypassRoleId: patch.bypassRoleId !== undefined ? String(patch.bypassRoleId || "").trim() : g.moderation.bypassRoleId,
    logChannelId: patch.logChannelId !== undefined ? String(patch.logChannelId || "").trim() : g.moderation.logChannelId,
    funChannelId: patch.funChannelId !== undefined ? String(patch.funChannelId || "").trim() : g.moderation.funChannelId,
    blockInvites: patch.blockInvites !== undefined ? Boolean(patch.blockInvites) : g.moderation.blockInvites,
    blockAllLinks: patch.blockAllLinks !== undefined ? Boolean(patch.blockAllLinks) : g.moderation.blockAllLinks
  };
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
