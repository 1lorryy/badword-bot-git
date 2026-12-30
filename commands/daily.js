const fs = require("fs");
const path = require("path");
const { EmbedBuilder, MessageFlags } = require("discord.js");

const VOLUME_DIR = fs.existsSync("/data") ? "/data" : __dirname;
const DAILY_FALLBACK_FILE =
  process.env.DAILY_DATA_FILE || path.join(VOLUME_DIR, "daily-fallback.json");

const CURRENCY_NAME = process.env.CURRENCY_NAME || "Coins";
const CURRENCY_ICON = process.env.CURRENCY_ICON || "🪙";
const COOLDOWN_MS = 24 * 60 * 60 * 1000;
const STREAK_EXPIRY_MS = COOLDOWN_MS * 2; // 48h window to preserve streak

const RING_TIERS = [
  { min: 30, name: "Crown Ring", icon: "👑", mult: 1.5 },
  { min: 21, name: "Diamond Ring", icon: "💎", mult: 1.35 },
  { min: 14, name: "Gold Ring", icon: "🥇", mult: 1.25 },
  { min: 7, name: "Silver Ring", icon: "🥈", mult: 1.15 },
  { min: 3, name: "Bronze Ring", icon: "🥉", mult: 1.08 },
  { min: 0, name: "Starter Ring", icon: "⚪", mult: 1.0 }
];

function loadFallbackStore() {
  try {
    if (!fs.existsSync(DAILY_FALLBACK_FILE)) return {};
    const raw = fs.readFileSync(DAILY_FALLBACK_FILE, "utf8").trim();
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

let fallbackStore = loadFallbackStore();

function saveFallbackStore() {
  try {
    fs.mkdirSync(path.dirname(DAILY_FALLBACK_FILE), { recursive: true });
    const tmp = `${DAILY_FALLBACK_FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(fallbackStore, null, 2), "utf8");
    fs.renameSync(tmp, DAILY_FALLBACK_FILE);
  } catch (err) {
    console.error("[daily] Failed saving fallback store:", err);
  }
}

function getRingTier(streak) {
  return RING_TIERS.find((t) => streak >= t.min) || RING_TIERS[RING_TIERS.length - 1];
}

function buildRingProgress(streak) {
  const inCycle = streak % 7;
  const filled = streak > 0 && inCycle === 0 ? 7 : inCycle;
  const slots = Array.from({ length: 7 }, (_, i) => (i < filled ? "💠" : "▫️")).join("");
  return `${slots} \`${filled}/7\``;
}

function getStore(guildId, getGuildData) {
  const key = String(guildId || "global_dm");
  let data = typeof getGuildData === "function" ? getGuildData(key) : null;
  if (!data || typeof data !== "object") {
    if (!fallbackStore[key]) fallbackStore[key] = {};
    data = fallbackStore[key];
  }
  if (!data.economy || typeof data.economy !== "object") data.economy = {};
  if (!data.dailies || typeof data.dailies !== "object") data.dailies = {};
  return data;
}

function persistStore(guildId, data, saveData) {
  if (typeof saveData === "function") {
    try {
      saveData();
    } catch (err) {
      console.error("[daily] saveData error:", err);
    }
  }
  fallbackStore[String(guildId || "global_dm")] = {
    economy: data.economy,
    dailies: data.dailies
  };
  saveFallbackStore();
}

module.exports = {
  name: "daily",
  aliases: ["claim", "ring"],
  description: `Claim your daily ${CURRENCY_NAME} reward with streak rings and milestones.`,
  data: {
    name: "daily",
    description: `Claim your daily ${CURRENCY_NAME} reward`
  },

  async execute(message, args = [], prefix = "?", getGuildData, saveData, interaction = null) {
    const isSlash = Boolean(interaction);
    const guild = isSlash ? interaction.guild : message?.guild;
    const user = isSlash ? interaction.user : message?.author;
    if (!user) return;

    const guildId = guild ? guild.id : "global_dm";
    const userId = user.id;
    const botName = (isSlash ? interaction.client : message?.client)?.user?.username || "Bot";

    const data = getStore(guildId, getGuildData);
    if (!data.economy[userId] || typeof data.economy[userId] !== "object") {
      data.economy[userId] = { balance: 0, coins: 0, lastDaily: 0, gachaPity: 0 };
    }

    const userDaily = data.dailies[userId] || { streak: 0, lastClaim: 0, bestStreak: 0 };
    const now = Date.now();
    const elapsed = now - (Number(userDaily.lastClaim) || 0);

    // Cooldown check
    if (userDaily.lastClaim > 0 && elapsed < COOLDOWN_MS) {
      const remaining = COOLDOWN
