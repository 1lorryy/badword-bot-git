const fs = require("fs");
const path = require("path");
const { PermissionsBitField, EmbedBuilder } = require("discord.js");

const VOLUME_DIR = fs.existsSync("/data") ? "/data" : path.join(__dirname, "..");
const DATA_FILE = path.join(VOLUME_DIR, "moderation-data.json");
const MAX_TIMEOUT_MS = 28 * 24 * 60 * 60 * 1000;
const UNBAN_CHECK_INTERVAL_MS = 60 * 1000;

let tempbanIntervalStarted = false;

function loadData() {
  try {
    if (!fs.existsSync(DATA_FILE)) return {};
    const parsed = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function saveData(data) {
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  const tempFile = `${DATA_FILE}.tmp`;
  fs.writeFileSync(tempFile, JSON.stringify(data, null, 2), "utf8");
  fs.renameSync(tempFile, DATA_FILE);
}

function ensureGuild(data, guildId) {
  if (!data[guildId] || typeof data[guildId] !== "object") {
    data[guildId] = {
      nextCaseId: 1,
      cases: [],
      tempbans: []
    };
  }
  if (!Array.isArray(data[guildId].cases)) data[guildId].cases = [];
  if (!Array.isArray(data[guildId].tempbans)) data[guildId].tempbans = [];
  if (!Number.isInteger(data[guildId].nextCaseId)) data[guildId].nextCaseId = 1;
  return data[guildId];
}

function parseId(input) {
  const clean = String(input || "").replace(/[<@!>]/g, "").trim();
  return /^\d{15,22}$/.test(clean) ? clean : null;
}

function parseDuration(input) {
  if (!input) return null;

  const match = String(input)
    .trim()
    .toLowerCase()
    .match(/^(\d+)(s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days|w|wk|wks|week|weeks)$/);

  if (!match) return null;

  const amount = Number.parseInt(match[1], 10);
  if (!Number.isFinite(amount) || amount <= 0) return null;

  const unit = match[2];

  if (["s", "sec", "secs", "second", "seconds"].includes(unit)) return amount * 1000;
  if (["m", "min", "mins", "minute", "minutes"].includes(unit)) return amount * 60 * 1000;
  if (["h", "hr", "hrs", "hour", "hours"].includes(unit)) return amount * 60 * 60 * 1000;
  if (["d", "day", "days"].includes(unit)) return amount * 24 * 60 * 60 * 1000;
  if (["w", "wk", "wks", "week", "weeks"].includes(unit)) return amount * 7 * 24 * 60 * 60 * 1000;

  return null;
}

async function findMember(message, input) {
  if (message.mentions?.members?.first()) {
    return message.mentions.members.first();
  }
  const id = parseId(input);
  if (!id || !message.guild) return null;
  return await message.guild.members.fetch(id).catch(() => null);
}

async function findUser(client, input) {
  const id = parseId(input);
  if (!id || !client) return null;
  return await client.users.fetch(id).catch(() => null);
}

function addCase(guildId, type, user, moderator, reason, extra = {}) {
  const data = loadData();
  const guild = ensureGuild(data, guildId);

  const newCase = {
    id: guild.nextCaseId++,
    type,
    userId: user.id,
    userTag: user.tag || user.username || user.id,
    moderatorId: moderator ? moderator.id : "system",
    moderatorTag: moderator ? (moderator.tag || moderator.username || moderator.id) : "System",
    reason,
    active: true,
    createdAt: new Date().toISOString(),
    ...extra
  };

  guild.cases.push(newCase);
  saveData(data);

  return newCase;
}

function getUserCases(guildId, userId) {
  const data = loadData();
  const guild = ensureGuild(data, guildId);

  return guild.cases.filter((c) => c.userId === userId);
}

function removeWarnCase(guildId, caseId) {
  const data = loadData();
  const guild = ensureGuild(data, guildId);

  const found = guild.cases.find(
    (c) => c.id === caseId && c.type === "warn" && c.active
  );

  if (!found) return null;

  found.active = false;
  found.removedAt = new Date().toISOString();

  saveData(data);
  return found;
}

function upsertTempban(guildId, entry) {
  const data = loadData();
  const guild = ensureGuild(data, guildId);
  guild.tempbans = guild.tempbans.filter((tb) => tb.userId !== entry.userId);
  guild.tempbans.push(entry);
  saveData(data);
}

function removeTempbanRecord(guildId, userId) {
  const data = loadData();
  const guild = ensureGuild(data, guildId);
  const before = guild.tempbans.length;
  guild.tempbans = guild.tempbans.filter((tb) => tb.userId !== userId);

  for (const c of guild.cases) {
    if (c.userId === userId && c.type === "tempban" && c.active) {
      c.active = false;
      c.unbannedAt = new Date().toISOString();
    }
  }

  if (before !== guild.tempbans.length || guild.cases.length > 0) {
    saveData(data);
  }
}

function getActiveTempbans(guildId) {
  const data = loadData();
  const guild = ensureGuild(data, guildId);
  const now = Date.now();
  return guild.tempbans.filter((tb) => Number(tb.unbanAt) > now);
}

function isManageable(modMember, targetMember) {
  if (!modMember || !targetMember) return false;
  if (targetMember.id === modMember.guild.ownerId) return false;
  if (targetMember.id === modMember.id) return false;
  return modMember.roles.highest.position > targetMember.roles.highest.position;
}

async function sendDM(user, guildName, action, reason) {
  if (!user) return;
  const embed = new EmbedBuilder()
    .setColor("#ED4245")
    .setTitle(`⚠️ Action Notice • ${guildName}`)
    .setDescription(`You have received a **${action}** in **${guildName}**.`)
    .addFields({ name: "📄 Reason", value: reason || "No reason provided" })
    .setTimestamp();

  await user.send({ embeds: [embed] }).catch(() => null);
}

async function processExpiredTempbans(client) {
  if (!client || !client.isReady()) return;

  const data = loadData();
  const now = Date.now();
  let changed = false;

  for (const [guildId, guildData] of Object.entries(data)) {
    if (!guildData || !Array.isArray(guildData.tempbans) || !guildData.tempbans.length) {
      continue;
    }

    const guild = client.guilds.cache.get(guildId) || await client.guilds.fetch(guildId).catch(() => null);
    if (!guild) continue;

    const remaining = [];

    for (const tb of guildData.tempbans) {
      if (Number(tb.unbanAt) > now) {
        remaining.push(tb);
        continue;
      }

      changed = true;
      await guild.members.unban(tb.userId, `Temporary ban expired (${tb.durationText || "timed"})`).catch(() => null);

      if (Array.isArray(guildData.cases)) {
        for (const c of guildData.cases) {
          if (c.userId === tb.userId && c.type === "tempban" && c.active) {
            c.active = false;
            c.unbannedAt = new Date().toISOString();
          }
        }
      }
    }

    if (remaining.length !== guildData.tempbans.length) {
      guildData.tempbans = remaining;
    }
  }

  if (changed) {
    saveData(data);
  }
}

function initTempbanScheduler(client) {
  if (tempbanIntervalStarted) return;
  tempbanIntervalStarted = true;

  processExpiredTempbans(client).catch((err) => {
    console.error("❌ Initial tempban check failed:", err);
  });

  const timer = setInterval(() => {
    processExpiredTempbans(client).catch((err) => {
      console.error("❌ Scheduled tempban check failed:", err);
    });
  }, UNBAN_CHECK_INTERVAL_MS);

  if (typeof timer.unref === "function") {
    timer.unref();
  }
}

async function handleModerationCommand(message, args, command, prefix, canManageGuild, sendTempReply, sendReply) {
  const client = message.client;
  initTempbanScheduler(client);

  // ================= WARN =================
  if (command === "warn") {
    if (!canManageGuild(message)) {
      await sendTempReply(message, "❌ You do not have permission to use this command.");
      return true;
    }

    const member = await findMember(message, args[0]);
    if (!member) {
      await sendTempReply(message, `💡 **Usage:** \`${prefix}warn @user [reason]\``);
      return true;
    }

    if (!isManageable(message.member, member)) {
      await sendTempReply(message, "❌ You cannot warn this user due to role hierarchy.");
      return true;
    }

    const reason = args.slice(1).join(" ") || "No reason provided";
    const modCase = addCase(message.guild.id, "warn", member.user, message.author, reason);

    await sendDM(member.user, message.guild.name, "Warning", reason);

    const warnEmbed = new EmbedBuilder()
      .setColor("#FEE75C")
      .setTitle("⚠️ Member Warned")
      .addFields(
        { name: "👤 Target", value: `${member.user} (\`${member.id}\`)`, inline: true },
        { name: "🛡️ Moderator", value: `${message.author}`, inline: true },
        { name: "📋 Case ID", value: `\`#${modCase.id}\``, inline: true },
        { name: "📄 Reason", value: reason, inline: false }
      )
      .setTimestamp();

    await message.reply({ embeds: [warnEmbed] });
    return true;
  }

  // ================= CASES / WARNINGS =================
  if (command === "warnings" || command === "cases") {
    const member = (await findMember(message, args[0])) || message.member;
    const cases = getUserCases(message.guild.id, member.id).filter((c) => c.active);

    if (!cases.length) {
      await sendReply(message, `✅ **${member.user.tag}** has no active cases.`);
      return true;
    }

    const formattedCases = cases
      .slice(-5)
      .map((c) => {
        const unixTime = Math.floor(new Date(c.createdAt).getTime() / 1000);
        const extraLine = c.unbanAt
          ? `\n└ **Expires:** <t:${Math.floor(Number(c.unbanAt) / 1000)}:R>`
          : "";
        return `• **Case #${c.id}** [${c.type.toUpperCase()}] • <t:${unixTime}:R>\n└ **Reason:** ${c.reason}\n└ **Mod:** ${c.moderatorTag}${extraLine}`;
      })
      .join("\n\n");

    const casesEmbed = new EmbedBuilder()
      .setColor("#5865F2")
      .setAuthor({ name: `${member.user.tag}'s Mod Logs`, iconURL: member.user.displayAvatarURL() })
      .setDescription(formattedCases)
      .setFooter({ text: `Total Active Cases: ${cases.length}` })
      .setTimestamp();

    await message.reply({ embeds: [casesEmbed] });
    return true;
  }

  // ================= UNWARN =================
  if (command === "unwarn") {
    if (!canManageGuild(message)) {
      await sendTempReply(message, "❌ You do not have permission to use this command.");
      return true;
    }

    const caseId = Number.parseInt(args[0], 10);
    if (!Number.isInteger(caseId)) {
      await sendTempReply(message, `💡 **Usage:** \`${prefix}unwarn <caseID>\``);
      return true;
    }

    const removed = removeWarnCase(message.guild.id, caseId);
    if (!removed) {
      await sendTempReply(message, "❌ Could not find an active warn case with that ID.");
      return true;
    }

    await sendReply(message, `✅ Removed warn case \`#${caseId}\` from **${removed.userTag}**.`);
    return true;
  }

  // ================= MUTE / TIMEOUT =================
  if (command === "mute" || command === "timeout") {
    if (!canManageGuild(message)) {
      await sendTempReply(message, "❌ You do not have permission to use this command.");
      return true;
    }

    if (!message.guild.members.me.permissions.has(PermissionsBitField.Flags.ModerateMembers)) {
      await sendTempReply(message, "❌ I need the **Moderate Members** permission.");
      return true;
    }

    const member = await findMember(message, args[0]);
    if (!member) {
      await sendTempReply(message, `💡 **Usage:** \`${prefix}mute @user <time> [reason]\` (e.g. 10m, 2h)`);
      return true;
    }

    if (!isManageable(message.member, member)) {
      await sendTempReply(message, "❌ You cannot mute this user due to role hierarchy.");
      return true;
    }

    const durationText = args[1];
    const durationMs = parseDuration(durationText);
    if (!durationMs) {
      await sendTempReply(message, `💡 **Valid Units:** \`30s\`, \`10m\`, \`2h\`, \`7d\``);
      return true;
    }

    if (durationMs > MAX_TIMEOUT_MS) {
      await sendTempReply(message, "❌ Maximum timeout duration is 28 days.");
      return true;
    }

    const reason = args.slice(2).join(" ") || "No reason provided";
    await sendDM(member.user, message.guild.name, `Mute (${durationText})`, reason);

    const success = await member.timeout(durationMs, reason).catch(() => null);
    if (!success) {
      await sendTempReply(message, "❌ Failed to mute user. Check role hierarchy.");
      return true;
    }

    addCase(message.guild.id, "mute", member.user, message.author, `${durationText} — ${reason}`);

    const muteEmbed = new EmbedBuilder()
      .setColor("#57F287")
      .setTitle("🔇 Member Muted")
      .addFields(
        { name: "👤 Target", value: `${member.user} (\`${member.id}\`)`, inline: true },
        { name: "⏳ Duration", value: `\`${durationText}\``, inline: true },
        { name: "🛡️ Moderator", value: `${message.author}`, inline: true },
        { name: "📄 Reason", value: reason, inline: false }
      )
      .setTimestamp();

    await message.reply({ embeds: [muteEmbed] });
    return true;
  }

  // ================= UNMUTE =================
  if (command === "unmute") {
    if (!canManageGuild(message)) {
      await sendTempReply(message, "❌ You do not have permission.");
      return true;
    }

    const member = await findMember(message, args[0]);
    if (!member) {
      await sendTempReply(message, `💡 **Usage:** \`${prefix}unmute @user\``);
      return true;
    }

    const success = await member.timeout(null).catch(() => null);
    if (!success) {
      await sendTempReply(message, "❌ Could not unmute this user.");
      return true;
    }

    addCase(message.guild.id, "unmute", member.user, message.author, "Timeout removed");
    await sendReply(message, `🔊 Unmuted **${member.user.tag}**.`);
    return true;
  }

  // ================= KICK =================
  if (command === "kick") {
    if (!canManageGuild(message)) {
      await sendTempReply(message, "❌ You do not have permission.");
      return true;
    }

    if (!message.guild.members.me.permissions.has(PermissionsBitField.Flags.KickMembers)) {
      await sendTempReply(message, "❌ I need the **Kick Members** permission.");
      return true;
    }

    const member = await findMember(message, args[0]);
    if (!member) {
      await sendTempReply(message, `💡 **Usage:** \`${prefix}kick @user [reason]\``);
      return true;
    }

    if (!isManageable(message.member, member)) {
      await sendTempReply(message, "❌ You cannot kick this user due to role hierarchy.");
      return true;
    }

    const reason = args.slice(1).join(" ") || "No reason provided";
    await sendDM(member.user, message.guild.name, "Kick", reason);

    const success = await member.kick(reason).catch(() => null);
    if (!success) {
      await sendTempReply(message, "❌ Failed to kick user. Check role hierarchy.");
      return true;
    }

    addCase(message.guild.id, "kick", member.user, message.author, reason);

    const kickEmbed = new EmbedBuilder()
      .setColor("#FFA500")
      .setTitle("👢 Member Kicked")
      .addFields(
        { name: "👤 Target", value: `**${member.user.tag}** (\`${member.id}\`)`, inline: true },
        { name: "🛡️ Moderator", value: `${message.author}`, inline: true },
        { name: "📄 Reason", value: reason, inline: false }
      )
      .setTimestamp();

    await message.reply({ embeds: [kickEmbed] });
    return true;
  }

  // ================= TEMPBAN =================
  if (command === "tempban") {
    if (!canManageGuild(message)) {
      await sendTempReply(message, "❌ You do not have permission.");
      return true;
    }

    if (!message.guild.members.me.permissions.has(PermissionsBitField.Flags.BanMembers)) {
      await sendTempReply(message, "❌ I need the **Ban Members** permission.");
      return true;
    }

    const targetId = parseId(args[0]);
    const member = await findMember(message, args[0]);
    const user = member?.user || (targetId ? await findUser(client, targetId) : null);

    if (!user) {
      await sendTempReply(message, `💡 **Usage:** \`${prefix}tempban @user/ID <time> [reason]\` (e.g. 12h, 3d, 1w)`);
      return true;
    }

    if (member && !isManageable(message.member, member)) {
      await sendTempReply(message, "❌ You cannot tempban this user due to role hierarchy.");
      return true;
    }

    const durationText = args[1];
    const durationMs = parseDuration(durationText);
    if (!durationMs) {
      await sendTempReply(message, `💡 **Valid Units:** \`30s\`, \`10m\`, \`2h\`, \`7d\`, \`1w\``);
      return true;
    }

    const reason = args.slice(2).join(" ") || "No reason provided";
    const unbanAt = Date.now() + durationMs;

    await sendDM(user, message.guild.name, `Temporary Ban (${durationText})`, reason);

    const banned = await message.guild.members.ban(user.id, {
      reason: `[Tempban ${durationText}] ${reason}`
    }).catch(() => null);

    if (!banned) {
      await sendTempReply(message, "❌ Failed to tempban user. Check my permissions and role hierarchy.");
      return true;
    }

    upsertTempban(message.guild.id, {
      userId: user.id,
      userTag: user.tag || user.username || user.id,
      moderatorId: message.author.id,
      moderatorTag: message.author.tag || message.author.username || message.author.id,
      durationText,
      unbanAt,
      reason,
      createdAt: new Date().toISOString()
    });

    const modCase = addCase(
      message.guild.id,
      "tempban",
      user,
      message.author,
      `${durationText} — ${reason}`,
      { unbanAt, durationText }
    );

    const tempbanEmbed = new EmbedBuilder()
      .setColor("#ED4245")
      .setTitle("⏳ Member Temporarily Banned")
      .addFields(
        { name: "👤 Target", value: `**${user.tag || user.username}** (\`${user.id}\`)`, inline: true },
        { name: "⏳ Duration", value: `\`${durationText}\``, inline: true },
        { name: "🛡️ Moderator", value: `${message.author}`, inline: true },
        { name: "🔓 Unbans", value: `<t:${Math.floor(unbanAt / 1000)}:R> (<t:${Math.floor(unbanAt / 1000)}:f>)`, inline: false },
        { name: "📋 Case ID", value: `\`#${modCase.id}\``, inline: true },
        { name: "📄 Reason", value: reason, inline: true }
      )
      .setTimestamp();

    await message.reply({ embeds: [tempbanEmbed] });
    return true;
  }

  // ================= TEMPBANS LIST =================
  if (command === "tempbans") {
    if (!canManageGuild(message)) {
      await sendTempReply(message, "❌ You do not have permission.");
      return true;
    }

    const activeBans = getActiveTempbans(message.guild.id);
    if (!activeBans.length) {
      await sendReply(message, "ℹ️ There are no active temporary bans in this server.");
      return true;
    }

    const listText = activeBans
      .slice(0, 10)
      .map((tb) => {
        const expUnix = Math.floor(Number(tb.unbanAt) / 1000);
        return `• **${tb.userTag}** (\`${tb.userId}\`) — Unbans <t:${expUnix}:R>\n└ **Reason:** ${tb.reason}`;
      })
      .join("\n\n");

    const listEmbed = new EmbedBuilder()
      .setColor("#5865F2")
      .setTitle(`⏳ Active Temp Bans (${activeBans.length})`)
      .setDescription(listText)
      .setTimestamp();

    await message.reply({ embeds: [listEmbed] });
    return true;
  }

  // ================= BAN =================
  if (command === "ban") {
    if (!canManageGuild(message)) {
      await sendTempReply(message, "❌ You do not have permission.");
      return true;
    }

    if (!message.guild.members.me.permissions.has(PermissionsBitField.Flags.BanMembers)) {
      await sendTempReply(message, "❌ I need the **Ban Members** permission.");
      return true;
    }

    const targetId = parseId(args[0]);
    const member = await findMember(message, args[0]);
    const user = member?.user || (targetId ? await findUser(client, targetId) : null);

    if (!user) {
      await sendTempReply(message, `💡 **Usage:** \`${prefix}ban @user/ID [reason]\``);
      return true;
    }

    if (member && !isManageable(message.member, member)) {
      await sendTempReply(message, "❌ You cannot ban this user due to role hierarchy.");
      return true;
    }

    const reason = args.slice(1).join(" ") || "No reason provided";
    if (member) {
      await sendDM(member.user, message.guild.name, "Ban", reason);
    }

    const success = await message.guild.members.ban(user.id, { reason }).catch(() => null);
    if (!success) {
      await sendTempReply(message, "❌ Failed to ban user. Check role hierarchy.");
      return true;
    }

    removeTempbanRecord(message.guild.id, user.id);
    addCase(message.guild.id, "ban", user, message.author, reason);

    const banEmbed = new EmbedBuilder()
      .setColor("#ED4245")
      .setTitle("🔨 Member Banned")
      .addFields(
        { name: "👤 Target", value: `**${user.tag || user.username}** (\`${user.id}\`)`, inline: true },
        { name: "🛡️ Moderator", value: `${message.author}`, inline: true },
        { name: "📄 Reason", value: reason, inline: false }
      )
      .setTimestamp();

    await message.reply({ embeds: [banEmbed] });
    return true;
  }

  // ================= UNBAN =================
  if (command === "unban") {
    if (!canManageGuild(message)) {
      await sendTempReply(message, "❌ You do not have permission.");
      return true;
    }

    const userId = parseId(args[0]);
    if (!userId) {
      await sendTempReply(message, `💡 **Usage:** \`${prefix}unban <userID> [reason]\``);
      return true;
    }

    const reason = args.slice(1).join(" ") || "No reason provided";
    const user = await findUser(client, userId);

    const success = await message.guild.members.unban(userId, reason).catch(() => null);
    if (!success) {
      await sendTempReply(message, "❌ Could not unban this user ID. Make sure the ID is correct and banned.");
      return true;
    }

    removeTempbanRecord(message.guild.id, userId);
    if (user) {
      addCase(message.guild.id, "unban", user, message.author, reason);
    }

    await sendReply(message, `✅ Unbanned user \`${user ? (user.tag || user.username) : userId}\`.`);
    return true;
  }

  return false;
}

module.exports = {
  handleModerationCommand,
  initTempbanScheduler,
  processExpiredTempbans,
  parseDuration,
  getActiveTempbans,
  getUserCases
};
