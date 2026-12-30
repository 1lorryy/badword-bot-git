const fs = require("fs");
const path = require("path");
const { EmbedBuilder, PermissionFlagsBits } = require("discord.js");

const VOLUME_DIR = fs.existsSync("/data") ? "/data" : path.join(__dirname, "..");
const TZ_DATA_FILE =
  process.env.TZ_DATA_FILE || path.join(VOLUME_DIR, "timezones-fallback.json");
const TZ_BACKUP_FILE = `${TZ_DATA_FILE}.bak`;

const TZ_ALIASES = {
  UTC: "UTC+0",
  GMT: "UTC+0",
  WET: "UTC+0",
  WEST: "UTC+1",
  BST: "Europe/London",
  CET: "UTC+1",
  CEST: "UTC+2",
  EET: "UTC+2",
  EEST: "UTC+3",
  MSK: "UTC+3",
  IST: "UTC+5:30",
  JST: "Asia/Tokyo",
  KST: "Asia/Seoul",
  CST_CN: "Asia/Shanghai",
  AEST: "UTC+10",
  AEDT: "UTC+11",
  EST: "UTC-5",
  EDT: "UTC-4",
  CST: "UTC-6",
  CDT: "UTC-5",
  MST: "UTC-7",
  MDT: "UTC-6",
  PST: "UTC-8",
  PDT: "UTC-7"
};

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

function loadStore() {
  return readJsonSafe(TZ_DATA_FILE) || readJsonSafe(TZ_BACKUP_FILE) || {};
}

let fallbackStore = loadStore();

function saveFallback() {
  try {
    const serialized = JSON.stringify(fallbackStore, null, 2);
    fs.mkdirSync(path.dirname(TZ_DATA_FILE), { recursive: true });
    const tmp = `${TZ_DATA_FILE}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, serialized, "utf8");
    fs.renameSync(tmp, TZ_DATA_FILE);

    try {
      const bakTmp = `${TZ_BACKUP_FILE}.${process.pid}.tmp`;
      fs.writeFileSync(bakTmp, serialized, "utf8");
      fs.renameSync(bakTmp, TZ_BACKUP_FILE);
    } catch {
      // Non-fatal backup write failure
    }
  } catch (err) {
    console.error("[tz] Failed saving fallback:", err);
  }
}

function parseUtcOffsetMinutes(tzStr) {
  const match = String(tzStr || "")
    .trim()
    .match(/^(?:UTC|GMT)?\s*([+-])\s*(\d{1,2})(?::?(\d{2}))?$/i);
  if (!match) return null;

  const sign = match[1] === "-" ? -1 : 1;
  const hours = Number.parseInt(match[2], 10);
  const minutes = match[3] ? Number.parseInt(match[3], 10) : 0;

  if (hours > 14 || minutes >= 60) return null;
  const total = sign * (hours * 60 + minutes);
  if (total < -12 * 60 || total > 14 * 60) return null;

  const label = `UTC${match[1]}${hours}${minutes ? `:${String(minutes).padStart(2, "0")}` : ""}`;
  return { minutes: total, label };
}

function normalizeTimezone(rawInput) {
  if (!rawInput) return null;
  const raw = String(rawInput).trim().replace(/\s+/g, "_");
  const upper = raw.toUpperCase();

  // Check alias map first
  if (TZ_ALIASES[upper]) {
    const mapped = TZ_ALIASES[upper];
    const off = parseUtcOffsetMinutes(mapped);
    return off ? off.label : mapped;
  }

  // Check UTC/GMT offset (e.g. UTC+2, GMT-5, +3, +5:30)
  const offset = parseUtcOffsetMinutes(raw);
  if (offset) return offset.label;

  // Validate IANA timezone (e.g. Europe/Vilnius, America/New_York)
  try {
    const formatted = new Intl.DateTimeFormat("en-US", { timeZone: raw }).resolvedOptions().timeZone;
    return formatted || null;
  } catch {
    return null;
  }
}

function formatTimeInTz(tz, date = new Date()) {
  if (!tz) return null;

  const offset = parseUtcOffsetMinutes(tz);
  if (offset) {
    const shifted = new Date(date.getTime() + offset.minutes * 60_000);
    const pad = (n) => String(n).padStart(2, "0");
    const yyyy = shifted.getUTCFullYear();
    const mm = pad(shifted.getUTCMonth() + 1);
    const dd = pad(shifted.getUTCDate());
    const hh = pad(shifted.getUTCHours());
    const min = pad(shifted.getUTCMinutes());
    return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
  }

  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false
    }).format(date);
  } catch {
    return null;
  }
}

function getUserTimezone(guildId, userId, getGuildData = null) {
  const gKey = String(guildId);
  if (typeof getGuildData === "function") {
    try {
      const gData = getGuildData(gKey);
      if (gData?.timezones?.[userId]) return gData.timezones[userId];
    } catch {
      // Fall through to fallback store
    }
  }
  return fallbackStore[gKey]?.[userId] || null;
}

function setUserTimezone(guildId, userId, tzValue, getGuildData = null, saveData = null) {
  const gKey = String(guildId);
  if (!fallbackStore[gKey] || typeof fallbackStore[gKey] !== "object") {
    fallbackStore[gKey] = {};
  }

  if (tzValue === null) {
    delete fallbackStore[gKey][userId];
  } else {
    fallbackStore[gKey][userId] = tzValue;
  }
  saveFallback();

  if (typeof getGuildData === "function") {
    try {
      const gData = getGuildData(gKey);
      if (gData && typeof gData === "object") {
        if (!gData.timezones || typeof gData.timezones !== "object") {
          gData.timezones = {};
        }
        if (tzValue === null) delete gData.timezones[userId];
        else gData.timezones[userId] = tzValue;

        if (typeof saveData === "function") {
          saveData(gKey, gData);
        }
      }
    } catch (err) {
      console.error("[tz] saveData error:", err);
    }
  }
}

module.exports = {
  name: "tz",
  aliases: ["timezone", "time"],
  description: "Set, clear, or view personal timezones with live local time.",
  normalizeTimezone,
  formatTimeInTz,
  getUserTimezone,

  async execute(message, args = [], thirdArg = null, getGuildData = null, saveData = null) {
    if (!message?.guild || message.author?.bot) return;

    const guild = message.guild;
    const prefix = typeof thirdArg === "string" && thirdArg ? thirdArg : "?";
    const gData = typeof getGuildData === "function" ? getGuildData(guild.id) || {} : {};

    const botCommandsChannelId = gData.botCommandsChannelId || process.env.BOT_COMMANDS_CHANNEL_ID || null;
    const staffRoleId = gData.staffRoleId || null;

    const isStaff =
      message.member?.permissions?.has(PermissionFlagsBits.Administrator) ||
      message.member?.permissions?.has(PermissionFlagsBits.ManageMessages) ||
      (staffRoleId && message.member?.roles?.cache?.has(staffRoleId));

    if (botCommandsChannelId && !isStaff && message.channel.id !== botCommandsChannelId) {
      const warn = await message
        .reply({
          content: `❌ Please use \`${prefix}tz\` in <#${botCommandsChannelId}>.`,
          allowedMentions: { parse: [] }
        })
        .catch(() => null);
      if (warn) setTimeout(() => warn.delete().catch(() => null), 5000);
      return warn;
    }

    const firstArg = String(args[0] || "").trim();
    const mentionedUser = message.mentions?.users?.first();

    // Clear / reset personal timezone
    if (["clear", "reset", "remove", "off"].includes(firstArg.toLowerCase())) {
      setUserTimezone(guild.id, message.author.id, null, getGuildData, saveData);
      return message.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(0x5865f2)
            .setDescription(`🗑️ Cleared the saved timezone for <@${message.author.id}>.`)
        ],
        allowedMentions: { parse: [] }
      });
    }

    // View own timezone (no args) or another user's timezone (?tz @user)
    if (!firstArg || (mentionedUser && args.length === 1)) {
      const targetUser = mentionedUser || message.author;
      const savedTz = getUserTimezone(guild.id, targetUser.id, getGuildData);
      const liveTime = savedTz ? formatTimeInTz(savedTz) : null;

      return message.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(savedTz ? 0x22c55e : 0x2b2d31)
            .setAuthor({
              name: `${targetUser.username} • Timezone`,
              iconURL: targetUser.displayAvatarURL({ size: 128 })
            })
            .setDescription(
              savedTz
                ? `🌐 **Timezone:** \`${savedTz}\`\n🕒 **Local Time:** \`${liveTime || "Unavailable"}\``
                : `🌐 No timezone set yet.\n\nSet yours with:\n\`${prefix}tz <EST | UTC+2 | Europe/Vilnius>\``
            )
            .setFooter({ text: `Clear with ${prefix}tz clear` })
        ],
        allowedMentions: { parse: [] }
      });
    }

    // Validate and save new timezone
    const normalized = normalizeTimezone(args.join(" "));
    if (!normalized) {
      return message.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(0xef4444)
            .setDescription(
              `❌ Couldn't recognize \`${args.join(" ")}\`.\n\n` +
              `**Examples:**\n` +
              `• \`${prefix}tz EET\` or \`${prefix}tz EST\`\n` +
              `• \`${prefix}tz UTC+2\` or \`${prefix}tz -5\`\n` +
              `• \`${prefix}tz Europe/Vilnius\` or \`${prefix}tz America/New_York\``
            )
        ],
        allowedMentions: { parse: [] }
      });
    }

    setUserTimezone(guild.id, message.author.id, normalized, getGuildData, saveData);
    const liveNow = formatTimeInTz(normalized);

    return message.reply({
      embeds: [
        new EmbedBuilder()
          .setColor(0x22c55e)
          .setDescription(
            `✅ Timezone set to \`${normalized}\` for <@${message.author.id}>\n` +
            `🕒 **Your Local Time:** \`${liveNow || "Unavailable"}\``
          )
      ],
      allowedMentions: { parse: [] }
    });
  }
};
