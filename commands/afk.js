const fs = require("fs");
const path = require("path");
const { EmbedBuilder, PermissionsBitField } = require("discord.js");

const VOLUME_DIR = fs.existsSync("/data") ? "/data" : __dirname;
const AFK_FALLBACK_FILE = process.env.AFK_DATA_FILE || path.join(VOLUME_DIR, "afk-fallback.json");
const AFK_RETURN_GRACE_MS = 10_000; // Prevents instant accidental clear right after setting AFK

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

function loadFallbackStore() {
  try {
    if (!fs.existsSync(AFK_FALLBACK_FILE)) {
      return { global: {}, servers: {} };
    }
    const raw = fs.readFileSync(AFK_FALLBACK_FILE, "utf8");
    const parsed = raw.trim() ? JSON.parse(raw) : {};
    return {
      global: parsed.global && typeof parsed.global === "object" ? parsed.global : {},
      servers: parsed.servers && typeof parsed.servers === "object" ? parsed.servers : {}
    };
  } catch (err) {
    console.error("[afk] Failed to load fallback store:", err);
    return { global: {}, servers: {} };
  }
}

let fallbackStore = loadFallbackStore();

function saveFallbackStore() {
  try {
    fs.mkdirSync(path.dirname(AFK_FALLBACK_FILE), { recursive: true });
    const tmpFile = `${AFK_FALLBACK_FILE}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(fallbackStore, null, 2), "utf8");
    fs.renameSync(tmpFile, AFK_FALLBACK_FILE);
  } catch (err) {
    console.error("[afk] Failed to save fallback store:", err);
  }
}

function ensureGuildAfk(guildId, getGuildData) {
  if (!guildId || typeof getGuildData !== "function") return null;
  const gData = getGuildData(guildId);
  if (!gData || typeof gData !== "object") return null;
  if (!gData.afk || typeof gData.afk !== "object") {
    gData.afk = { global: {}, servers: {} };
  }
  if (!gData.afk.global || typeof gData.afk.global !== "object") gData.afk.global = {};
  if (!gData.afk.servers || typeof gData.afk.servers !== "object") gData.afk.servers = {};
  return gData.afk;
}

function persistAfk(saveData) {
  if (typeof saveData === "function") {
    try {
      saveData();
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

async function handleAfkCommand(message, args = [], prefix = "?", getGuildData, saveData) {
  if (!message.guild || message.author.bot) return;

  const sub = (args[0] || "").toLowerCase();
  const serverKey = `${message.guild.id}:${message.author.id}`;
  const member = message.member;

  // Allow explicit clear/off
  if (["off", "clear", "back", "remove"].includes(sub)) {
    const existingGlobal = globalAfkUsers.get(message.author.id);
    const existingServer = serverAfkUsers.get(serverKey);
    const existing = existingGlobal || existingServer;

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

    persistAfk(saveData);
    if (existing && member) {
      await restoreNickname(member, existing.oldNickname);
    }
    return message.reply({ content: "✅ Removed your AFK status.", allowedMentions: { parse: [] } }).catch(() => null);
  }

  const isGlobal = sub === "global";
  const reasonParts = isGlobal ? args.slice(1) : args;
  const reason = reasonParts.join(" ").trim().slice(0, 200) || "Stepped away";

  const existingGlobal = globalAfkUsers.get(message.author.id);
  const existingServer = serverAfkUsers.get(serverKey);
  const existingAfk = existingGlobal || existingServer;

  let originalName = existingAfk?.oldNickname;
  if (!originalName && member) {
    originalName = member.nickname ? cleanAfkPrefix(member.nickname) : member.user.username;
  }

  const afkData = {
    reason,
    since: Date.now(),
    pings: Array.isArray(existingAfk?.pings) ? existingAfk.pings : [],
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

  persistAfk(saveData);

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
            name: `${message.author.username} went AFK`,
            iconURL: message.author.displayAvatarURL({ dynamic: true })
          })
          .setDescription(
            `💤 **Reason:** ${reason}\n` +
            `🌐 **Scope:** ${isGlobal ? "`Global`" : "`Server Only`"}\n` +
            `💡 *Tip: Use \`${prefix}afk off\` to clear manually.*`
          )
          .setFooter({ text: `${botName} • AFK System` })
          .setTimestamp()
      ],
      allowedMentions: { parse: [] }
    })
    .catch(() => null);
}

async function handleAfkMentionsAndReturn(message, prefix = "?", getGuildData, saveData) {
  if (!message.guild || message.author.bot) return false;

  const serverKey = `${message.guild.id}:${message.author.id}`;
  const globalAfk = globalAfkUsers.get(message.author.id);
  const serverAfk = serverAfkUsers.get(serverKey);
  const authorAfk = globalAfk || serverAfk;

  const lowerContent = message.content.trim().toLowerCase();
  const isAfkCommand =
    lowerContent === `${prefix.toLowerCase()}afk` ||
    lowerContent.startsWith(`${prefix.toLowerCase()}afk `);

  // 1. Return handler (with grace period so AFK stays active if they just set it)
  if (authorAfk && !isAfkCommand && Date.now() - authorAfk.since >= AFK_RETURN_GRACE_MS) {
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

    persistAfk(saveData);

    const awayFor = formatDuration(Date.now() - authorAfk.since);
    if (message.member) {
      await restoreNickname(message.member, authorAfk.oldNickname);
    }

    let pingList = "*No pings received while away.*";
    if (Array.isArray(authorAfk.pings) && authorAfk.pings.length > 0) {
      pingList = authorAfk.pings
        .slice(-5)
        .map((p, i) => `**${i + 1}.** **${p.authorTag}** ➔ [Jump to Message](${p.url})`)
        .join("\n");
    }

    const botName = message.client?.user?.username || "Bot";
    const displayName = cleanAfkPrefix(message.member?.displayName || message.author.username);

    await message
      .reply({
        embeds: [
          new EmbedBuilder()
            .setColor(0x57f287)
            .setAuthor({
              name: `Welcome back, ${displayName}!`,
              iconURL: message.author.displayAvatarURL({ dynamic: true })
            })
            .setDescription(`⏱️ **Away for:** \`${awayFor}\` | 💬 **Reason:** ${authorAfk.reason}`)
            .addFields({ name: "📬 Missed Mentions", value: pingList })
            .setFooter({ text: `${botName} • AFK System` })
            .setTimestamp()
        ],
        allowedMentions: { parse: [] }
      })
      .catch(() => null);

    return false;
  }

  // 2. Mention detector (keeps AFK active for pinged users)
  if (message.mentions?.users?.size) {
    let anyLogged = false;

    for (const user of message.mentions.users.values()) {
      if (user.id === message.author.id) continue;

      const targetKey = `${message.guild.id}:${user.id}`;
      const isGlobalTarget = globalAfkUsers.has(user.id);
      const afkInfo = isGlobalTarget ? globalAfkUsers.get(user.id) : serverAfkUsers.get(targetKey);
      if (!afkInfo) continue;

      const awayFor = formatDuration(Date.now() - afkInfo.since);
      if (!Array.isArray(afkInfo.pings)) afkInfo.pings = [];
      afkInfo.pings.push({
        authorTag: message.author.username,
        url: message.url,
        time: Date.now()
      });
      if (afkInfo.pings.length > 20) afkInfo.pings.shift();

      if (isGlobalTarget && afkInfo.originGuildId) {
        const originAfk = ensureGuildAfk(afkInfo.originGuildId, getGuildData);
        if (originAfk) originAfk.global[user.id] = afkInfo;
      }

      const currentAfk = ensureGuildAfk(message.guild.id, getGuildData);
      if (currentAfk) {
        if (isGlobalTarget) currentAfk.global[user.id] = afkInfo;
        else currentAfk.servers[targetKey] = afkInfo;
      }

      anyLogged = true;

      await message
        .reply({
          embeds: [
            new EmbedBuilder()
              .setColor(0xfee75c)
              .setDescription(
                `🌙 **${user.username}** is currently AFK: **${afkInfo.reason}** (\`${awayFor}\` ago)`
              )
          ],
          allowedMentions: { parse: [] }
        })
        .catch(() => null);
    }

    if (anyLogged) persistAfk(saveData);
  }

  return false;
}

function loadAfks(allGuildsData) {
  globalAfkUsers.clear();
  serverAfkUsers.clear();

  // Seed from fallback file first so restarts never lose AFKs
  fallbackStore = loadFallbackStore();
  for (const [userId, entry] of Object.entries(fallbackStore.global || {})) {
    if (entry) globalAfkUsers.set(userId, entry);
  }
  for (const [key, entry] of Object.entries(fallbackStore.servers || {})) {
    if (entry) serverAfkUsers.set(key, entry);
  }

  // Merge guild-data.json on top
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
  handleAfkCommand,
  handleAfkMentionsAndReturn,
  loadAfks
};
