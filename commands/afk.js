const fs = require("fs");
const path = require("path");
const { EmbedBuilder, PermissionsBitField } = require("discord.js");

const VOLUME_DIR = fs.existsSync("/data") ? "/data" : __dirname;
const AFK_FALLBACK_FILE = process.env.AFK_DATA_FILE || path.join(VOLUME_DIR, "afk-fallback.json");
const AFK_BACKUP_FILE = `${AFK_FALLBACK_FILE}.bak`;
const AFK_RETURN_GRACE_MS = 10_000;

const globalAfkUsers = new Map();
const serverAfkUsers = new Map();

function formatDuration(ms) {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const min = Math.floor(sec / 60);
  const hr = Math.floor(min / 60);
  const day = Math.floor(hr / 24);

  if (day > 0) return `${day}d ${hr % 24}h`;
  if (hr > 0) return `${hr}h ${min % 60}m`;
  if (min > 0) return `${min}m ${sec % 60}s`;
  return `${sec}s`;
}

function cleanAfkPrefix(str) {
  if (!str) return "";
  return str.replace(/^(\[AFK\]\s*)+/gi, "").trim();
}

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

function loadFallbackStore() {
  const parsed = readJsonSafe(AFK_FALLBACK_FILE) || readJsonSafe(AFK_BACKUP_FILE) || {};
  return {
    global: parsed.global && typeof parsed.global === "object" ? parsed.global : {},
    servers: parsed.servers && typeof parsed.servers === "object" ? parsed.servers : {}
  };
}

let fallbackStore = loadFallbackStore();

function saveFallbackStore() {
  try {
    const serialized = JSON.stringify(fallbackStore, null, 2);
    fs.mkdirSync(path.dirname(AFK_FALLBACK_FILE), { recursive: true });
    const tmpFile = `${AFK_FALLBACK_FILE}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpFile, serialized, "utf8");
    fs.renameSync(tmpFile, AFK_FALLBACK_FILE);

    try {
      const bakTmp = `${AFK_BACKUP_FILE}.${process.pid}.tmp`;
      fs.writeFileSync(bakTmp, serialized, "utf8");
      fs.renameSync(bakTmp, AFK_BACKUP_FILE);
    } catch {
      // Non-fatal backup failure
    }
  } catch (err) {
    console.error("[afk] Failed to save fallback store:", err);
  }
}

function ensureGuildAfk(guildId, getGuildData) {
  if (!guildId || typeof getGuildData !== "function") return null;
  const gData = getGuildData(String(guildId));
  if (!gData || typeof gData !== "object") return null;
  if (!gData.afk || typeof gData.afk !== "object") {
    gData.afk = { global: {}, servers: {} };
  }
  if (!gData.afk.global || typeof gData.afk.global !== "object") gData.afk.global = {};
  if (!gData.afk.servers || typeof gData.afk.servers !== "object") gData.afk.servers = {};
  return gData.afk;
}

function persistAfk(guildId, getGuildData, saveData) {
  if (typeof saveData === "function") {
    try {
      const gData = guildId && typeof getGuildData === "function" ? getGuildData(String(guildId)) : null;
      if (gData) saveData(String(guildId), gData);
      else saveData();
    } catch (err) {
      console.error("[afk] saveData error:", err);
    }
  }
  fallbackStore.global = Object.fromEntries(globalAfkUsers.entries());
  fallbackStore.servers = Object.fromEntries(serverAfkUsers.entries());
  saveFallbackStore();
}

async function restoreNickname(member, oldNickname) {
  if (!member?.guild?.members?.me || !member.manageable) return;
  if (!member.guild.members.me.permissions.has(PermissionsBitField.Flags.ManageNicknames)) return;

  const cleanOriginal = cleanAfkPrefix(oldNickname);
  if (!cleanOriginal || cleanOriginal.toLowerCase() === member.user.username.toLowerCase()) {
    await member.setNickname(null).catch(() => null);
  } else {
    await member.setNickname(cleanOriginal.slice(0, 32)).catch(() => {
      member.setNickname(null).catch(() => null);
    });
  }
}

function getActiveAfk(guildId, userId) {
  const globalEntry = globalAfkUsers.get(userId);
  if (globalEntry) return { entry: globalEntry, scope: "global" };
  const serverKey = `${guildId}:${userId}`;
  const serverEntry = serverAfkUsers.get(serverKey);
  if (serverEntry) return { entry: serverEntry, scope: "server" };
  return null;
}

async function handleAfkCommand(message, args = [], prefix = "?", getGuildData, saveData) {
  if (!message?.guild || message.author?.bot) return;

  const activePrefix = typeof prefix === "string" && prefix ? prefix : "?";
  const sub = String(args[0] || "").toLowerCase();
  const serverKey = `${message.guild.id}:${message.author.id}`;
  const member = message.member;

  if (["off", "clear", "back", "remove"].includes(sub)) {
    const active = getActiveAfk(message.guild.id, message.author.id);
    const existing = active?.entry || null;

    globalAfkUsers.delete(message.author.id);
    serverAfkUsers.delete(serverKey);

    const gAfk = ensureGuildAfk(message.guild.id, getGuildData);
    if (gAfk) {
      delete gAfk.global[message.author.id];
      delete gAfk.servers[serverKey];
    }
    if (existing?.originGuildId) {
      const originAfk = ensureGuildAfk(existing.originGuildId, getGuildData);
      if (originAfk) delete originAfk.global[message.author.id];
    }

    persistAfk(message.guild.id, getGuildData, saveData);
    if (existing && member) {
      await restoreNickname(member, existing.oldNickname);
    }

    return message
      .reply({ content: "✅ Removed your AFK status.", allowedMentions: { parse: [] } })
      .catch(() => null);
  }

  const isGlobal = sub === "global";
  const reasonParts = isGlobal ? args.slice(1) : args;
  const reason = reasonParts.join(" ").trim().slice(0, 200) || "Stepped away";

  const existing = getActiveAfk(message.guild.id, message.author.id)?.entry || null;
  let originalName = existing?.oldNickname;
  if (!originalName && member) {
    originalName = member.nickname ? cleanAfkPrefix(member.nickname) : member.user.username;
  }

  const afkData = {
    reason,
    since: Date.now(),
    pings: Array.isArray(existing?.pings) ? existing.pings : [],
    oldNickname: originalName || message.author.username,
    originGuildId: message.guild.id,
    scope: isGlobal ? "global" : "server"
  };

  const gAfk = ensureGuildAfk(message.guild.id, getGuildData);

  if (isGlobal) {
    serverAfkUsers.delete(serverKey);
    if (gAfk) delete gAfk.servers[serverKey];
    globalAfkUsers.set(message.author.id, afkData);
    if (gAfk) gAfk.global[message.author.id] = afkData;
  } else {
    globalAfkUsers.delete(message.author.id);
    if (gAfk) delete gAfk.global[message.author.id];
    serverAfkUsers.set(serverKey, afkData);
    if (gAfk) gAfk.servers[serverKey] = afkData;
  }

  persistAfk(message.guild.id, getGuildData, saveData);

  if (
    member &&
    message.guild.members.me?.permissions?.has(PermissionsBitField.Flags.ManageNicknames) &&
    member.manageable
  ) {
    const newNick = `[AFK] ${afkData.oldNickname}`.slice(0, 32);
    await member.setNickname(newNick).catch(() => null);
  }

  const botName = message.client?.user?.username || "Bot";

  return message
    .reply({
      embeds: [
        new EmbedBuilder()
          .setColor(0x2b2d31)
          .setAuthor({
            name: `${message.author.username} is now AFK`,
            iconURL: message.author.displayAvatarURL({ size: 256 })
          })
          .setDescription(
            `💤 **Reason:** ${reason}\n` +
            `🌐 **Scope:** \`${isGlobal ? "Global" : "Server Only"}\`\n` +
            `💡 Clear anytime with \`${activePrefix}afk off\` or by sending a message.`
          )
          .setFooter({ text: `${botName} • AFK System` })
          .setTimestamp()
      ],
      allowedMentions: { parse: [] }
    })
    .catch(() => null);
}

async function handleAfkMentionsAndReturn(message, prefix = "?", getGuildData, saveData) {
  if (!message?.guild || message.author?.bot) return false;

  const activePrefix = typeof prefix === "string" && prefix ? prefix : "?";
  const serverKey = `${message.guild.id}:${message.author.id}`;
  const authorAfkState = getActiveAfk(message.guild.id, message.author.id);
  const authorAfk = authorAfkState?.entry || null;

  const lowerContent = String(message.content || "").trim().toLowerCase();
  const isAfkCommand =
    lowerContent === `${activePrefix.toLowerCase()}afk` ||
    lowerContent.startsWith(`${activePrefix.toLowerCase()}afk `);

  // 1. Return handler (with grace period so AFK isn't cleared immediately on set)
  if (authorAfk && !isAfkCommand && Date.now() - Number(authorAfk.since || 0) >= AFK_RETURN_GRACE_MS) {
    globalAfkUsers.delete(message.author.id);
    serverAfkUsers.delete(serverKey);

    if (authorAfk.originGuildId) {
      const originAfk = ensureGuildAfk(authorAfk.originGuildId, getGuildData);
      if (originAfk) delete originAfk.global[message.author.id];
    }

    const currentAfk = ensureGuildAfk(message.guild.id, getGuildData);
    if (currentAfk) {
      delete currentAfk.global[message.author.id];
      delete currentAfk.servers[serverKey];
    }

    persistAfk(message.guild.id, getGuildData, saveData);

    const awayFor = formatDuration(Date.now() - Number(authorAfk.since || Date.now()));
    if (message.member) {
      await restoreNickname(message.member, authorAfk.oldNickname);
    }

    const pings = Array.isArray(authorAfk.pings) ? authorAfk.pings : [];
    const pingList =
      pings.length > 0
        ? pings
            .slice(-6)
            .map((p, i) => {
              const ts = p.time ? ` • <t:${Math.floor(Number(p.time) / 1000)}:R>` : "";
              return `**${i + 1}.** **${p.authorTag}** ➔ [Jump](${p.url})${ts}`;
            })
            .join("\n")
        : "*No pings received while away.*";

    const botName = message.client?.user?.username || "Bot";
    const displayName = cleanAfkPrefix(message.member?.displayName || message.author.username);

    await message
      .reply({
        embeds: [
          new EmbedBuilder()
            .setColor(0x57f287)
            .setAuthor({
              name: `Welcome back, ${displayName}!`,
              iconURL: message.author.displayAvatarURL({ size: 256 })
            })
            .setDescription(`⏱️ **Away:** \`${awayFor}\` • 💬 **Reason:** ${authorAfk.reason}`)
            .addFields({ name: `📬 Missed Mentions (${pings.length})`, value: pingList })
            .setFooter({ text: `${botName} • AFK System` })
            .setTimestamp()
        ],
        allowedMentions: { parse: [] }
      })
      .catch(() => null);

    return true;
  }

  // 2. Mention detector (logs pings + jump links + alerts sender)
  const mentionedUsers = message.mentions?.users;
  if (mentionedUsers && mentionedUsers.size > 0) {
    const notifiedIds = new Set();
    let anyLogged = false;

    for (const user of mentionedUsers.values()) {
      if (!user || user.bot || user.id === message.author.id || notifiedIds.has(user.id)) continue;

      const targetState = getActiveAfk(message.guild.id, user.id);
      if (!targetState) continue;

      notifiedIds.add(user.id);
      const { entry: afkInfo, scope } = targetState;
      const targetKey = `${message.guild.id}:${user.id}`;
      const awayFor = formatDuration(Date.now() - Number(afkInfo.since || Date.now()));

      if (!Array.isArray(afkInfo.pings)) afkInfo.pings = [];
      afkInfo.pings.push({
        authorTag: message.author.username,
        url: message.url,
        time: Date.now()
      });
      if (afkInfo.pings.length > 25) afkInfo.pings.shift();

      if (scope === "global" && afkInfo.originGuildId) {
        const originAfk = ensureGuildAfk(afkInfo.originGuildId, getGuildData);
        if (originAfk) originAfk.global[user.id] = afkInfo;
      }

      const currentAfk = ensureGuildAfk(message.guild.id, getGuildData);
      if (currentAfk) {
        if (scope === "global") currentAfk.global[user.id] = afkInfo;
        else currentAfk.servers[targetKey] = afkInfo;
      }

      anyLogged = true;
      const displayTarget = message.guild.members.cache.get(user.id)?.displayName || user.username;

      await message
        .reply({
          embeds: [
            new EmbedBuilder()
              .setColor(0xfee75c)
              .setDescription(
                `💤 **${displayTarget}** is AFK: **${afkInfo.reason}**\n` +
                `⏱️ Away \`${awayFor}\` • 📬 \`${afkInfo.pings.length}\` ping(s) logged`
              )
          ],
          allowedMentions: { parse: [] }
        })
        .catch(() => null);
    }

    if (anyLogged) {
      persistAfk(message.guild.id, getGuildData, saveData);
    }
  }

  return false;
}

function loadAfks(allGuildsData) {
  globalAfkUsers.clear();
  serverAfkUsers.clear();

  fallbackStore = loadFallbackStore();
  for (const [userId, entry] of Object.entries(fallbackStore.global || {})) {
    if (entry) globalAfkUsers.set(userId, entry);
  }
  for (const [key, entry] of Object.entries(fallbackStore.servers || {})) {
    if (entry) serverAfkUsers.set(key, entry);
  }

  if (allGuildsData && typeof allGuildsData === "object") {
    for (const guildId of Object.keys(allGuildsData)) {
      const afk = allGuildsData[guildId]?.afk;
      if (!afk) continue;

      if (afk.global && typeof afk.global === "object") {
        for (const [userId, entry] of Object.entries(afk.global)) {
          if (entry) globalAfkUsers.set(userId, entry);
        }
      }
      if (afk.servers && typeof afk.servers === "object") {
        for (const [key, entry] of Object.entries(afk.servers)) {
          if (entry) serverAfkUsers.set(key, entry);
        }
      }
    }
  }
}

module.exports = {
  name: "afk",
  aliases: ["away", "brb"],
  description: "AFK status with ping logging, jump links, nickname sync, and restart persistence.",
  execute: handleAfkCommand,
  handleAfkCommand,
  handleAfkMentionsAndReturn,
  loadAfks
};
