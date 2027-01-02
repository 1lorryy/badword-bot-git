const fs = require("fs");
const path = require("path");
const { PermissionsBitField, EmbedBuilder } = require("discord.js");
const { getModerationSetup } = require("../guildConfig");

const VOLUME_DIR = fs.existsSync("/data") ? "/data" : path.join(__dirname, "..");
const DATA_FILE = process.env.MOD_DATA_FILE || path.join(VOLUME_DIR, "moderation-data.json");
const BACKUP_FILE = `${DATA_FILE}.bak`;
const MAX_TIMEOUT_MS = 28 * 24 * 60 * 60 * 1000;
const UNBAN_CHECK_INTERVAL_MS = 60 * 1000;

const scheduledClients = new WeakSet();

function parseJsonSafe(raw) {
  if (!raw || !String(raw).trim()) return null;
  const parsed = JSON.parse(raw);
  return parsed && typeof parsed === "object" ? parsed : null;
}

function loadData() {
  try {
    if (fs.existsSync(DATA_FILE)) {
      const parsed = parseJsonSafe(fs.readFileSync(DATA_FILE, "utf8"));
      if (parsed) return parsed;
    }
  } catch (err) {
    console.error("[mod] Primary data read failed, trying backup:", err.message);
  }

  try {
    if (fs.existsSync(BACKUP_FILE)) {
      const backup = parseJsonSafe(fs.readFileSync(BACKUP_FILE, "utf8"));
      if (backup) {
        saveData(backup);
        return backup;
      }
    }
  } catch (err) {
    console.error("[mod] Backup data read failed:", err.message);
  }

  return {};
}

function saveData(data) {
  const serialized = JSON.stringify(data, null, 2);
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  const tempFile = `${DATA_FILE}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tempFile, serialized, "utf8");
  fs.renameSync(tempFile, DATA_FILE);

  try {
    const bakTemp = `${BACKUP_FILE}.${process.pid}.tmp`;
    fs.writeFileSync(bakTemp, serialized, "utf8");
    fs.renameSync(bakTemp, BACKUP_FILE);
  } catch {
    // Non-fatal backup write failure
  }
}

function ensureGuild(data, guildId) {
  const key = String(guildId);
  if (!data[key] || typeof data[key] !== "object") {
    data[key] = {
      nextCaseId: 1,
      cases: [],
      notes: [],
      tempbans: []
    };
  }
  if (!Array.isArray(data[key].cases)) data[key].cases = [];
  if (!Array.isArray(data[key].notes)) data[key].notes = [];
  if (!Array.isArray(data[key].tempbans)) data[key].tempbans = [];
  if (!Number.isInteger(data[key].nextCaseId) || data[key].nextCaseId < 1) {
    const maxId = data[key].cases.reduce((max, c) => Math.max(max, Number(c?.id) || 0), 0);
    data[key].nextCaseId = maxId + 1;
  }
  return data[key];
}

function getGuildLogChannelId(guildId) {
  const setup = getModerationSetup(guildId);
  return setup.logChannelId || process.env.LOG_CHANNEL_ID || null;
}

function isBypassedBySetup(member, guildId) {
  if (!member || !guildId) return false;
  const { bypassRoleId } = getModerationSetup(guildId);
  return Boolean(bypassRoleId && member.roles?.cache?.has(bypassRoleId));
}

async function sendGuildModLog(client, guildId, embed) {
  const channelId = getGuildLogChannelId(guildId);
  if (!channelId || !client) return;
  const ch = client.channels?.cache?.get(channelId) || (await client.channels.fetch(channelId).catch(() => null));
  if (ch?.isTextBased?.()) {
    await ch.send({ embeds: [embed] }).catch(() => null);
  }
}

function hasModPermission(message, canManageGuild, requiredPerm = null) {
  if (canManageGuild?.(message)) return true;
  const member = message.member;
  if (!member) return false;
  if (member.permissions.has(PermissionsBitField.Flags.Administrator)) return true;
  if (requiredPerm && member.permissions.has(requiredPerm)) return true;
  return false;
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
    .match(
      /^(\d+)(s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days|w|wk|wks|week|weeks)$/
    );

  if (!match) return null;
  const amount = Number.parseInt(match[1], 10);
  if (!Number.isFinite(amount) || amount <= 0) return null;

  const unit = match[2];
  if (["s", "sec", "secs", "second", "seconds"].includes(unit)) return amount * 1000;
  if (["m", "min", "mins", "minute", "minutes"].includes(unit)) return amount * 60_000;
  if (["h", "hr", "hrs", "hour", "hours"].includes(unit)) return amount * 3_600_000;
  if (["d", "day", "days"].includes(unit)) return amount * 86_400_000;
  if (["w", "wk", "wks", "week", "weeks"].includes(unit)) return amount * 604_800_000;
  return null;
}

async function findMember(message, input) {
  if (message.mentions?.members?.first()) return message.mentions.members.first();
  const id = parseId(input);
  if (!id || !message.guild) return null;
  return message.guild.members.cache.get(id) || (await message.guild.members.fetch(id).catch(() => null));
}

async function findUser(client, input) {
  const id = parseId(input);
  if (!id || !client) return null;
  return client.users.cache.get(id) || (await client.users.fetch(id).catch(() => null));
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
    moderatorTag: moderator ? moderator.tag || moderator.username || moderator.id : "System",
    reason: String(reason || "No reason provided").slice(0, 1000),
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

function removeWarnCase(guildId, caseId, moderator = null) {
  const data = loadData();
  const guild = ensureGuild(data, guildId);
  const found = guild.cases.find((c) => c.id === caseId && c.type === "warn" && c.active);
  if (!found) return null;

  found.active = false;
  found.removedAt = new Date().toISOString();
  if (moderator) found.removedBy = moderator.tag || moderator.username || moderator.id;

  saveData(data);
  return found;
}

function archiveUserWarns(guildId, userId, moderator = null) {
  const data = loadData();
  const guild = ensureGuild(data, guildId);
  let count = 0;
  for (const c of guild.cases) {
    if (c.userId === userId && c.type === "warn" && c.active) {
      c.active = false;
      c.removedAt = new Date().toISOString();
      if (moderator) c.removedBy = moderator.tag || moderator.username || moderator.id;
      count++;
    }
  }
  if (count > 0) saveData(data);
  return count;
}

function addUserNote(guildId, user, moderator, noteText) {
  const data = loadData();
  const guild = ensureGuild(data, guildId);
  const entry = {
    id: guild.notes.length + 1,
    userId: user.id,
    userTag: user.tag || user.username || user.id,
    moderatorId: moderator.id,
    moderatorTag: moderator.tag || moderator.username || moderator.id,
    note: String(noteText).slice(0, 500),
    createdAt: new Date().toISOString()
  };
  guild.notes.push(entry);
  saveData(data);
  return entry;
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

  let caseChanged = false;
  for (const c of guild.cases) {
    if (c.userId === userId && c.type === "tempban" && c.active) {
      c.active = false;
      c.unbannedAt = new Date().toISOString();
      caseChanged = true;
    }
  }

  if (before !== guild.tempbans.length || caseChanged) {
    saveData(data);
  }
}

function getActiveTempbans(guildId) {
  const data = loadData();
  const guild = ensureGuild(data, guildId);
  const now = Date.now();
  return guild.tempbans.filter((tb) => Number(tb.unbanAt) > now);
}

function checkHierarchy(message, targetMember, actionLabel) {
  if (!targetMember) return null;
  if (targetMember.id === message.guild.ownerId) {
    return `❌ You cannot ${actionLabel} the server owner.`;
  }
  if (targetMember.id === message.author.id) {
    return `❌ You cannot ${actionLabel} yourself.`;
  }
  if (
    message.guild.ownerId !== message.author.id &&
    message.member.roles.highest.position <= targetMember.roles.highest.position
  ) {
    return `❌ You cannot ${actionLabel} this user due to role hierarchy.`;
  }
  const me = message.guild.members.me;
  if (me && me.roles.highest.position <= targetMember.roles.highest.position) {
    return `❌ Move my bot role above this user to ${actionLabel} them.`;
  }
  return null;
}

async function sendDM(user, guildName, action, reason) {
  if (!user || user.bot) return;
  const embed = new EmbedBuilder()
    .setColor(0xed4245)
    .setTitle(`⚠️ Notice • ${guildName}`)
    .setDescription(`You received a **${action}** in **${guildName}**.`)
    .addFields({ name: "Reason", value: reason || "No reason provided" })
    .setTimestamp();
  await user.send({ embeds: [embed] }).catch(() => null);
}

async function processExpiredTempbans(client) {
  if (!client || !client.isReady()) return;

  const data = loadData();
  const now = Date.now();
  let changed = false;

  for (const [guildId, guildData] of Object.entries(data)) {
    if (!guildData || !Array.isArray(guildData.tempbans) || !guildData.tempbans.length) continue;

    const guild = client.guilds.cache.get(guildId) || (await client.guilds.fetch(guildId).catch(() => null));
    if (!guild) continue;

    const remaining = [];
    for (const tb of guildData.tempbans) {
      if (Number(tb.unbanAt) > now) {
        remaining.push(tb);
        continue;
      }
      changed = true;
      await guild.members.unban(tb.userId, `Tempban expired (${tb.durationText || "timed"})`).catch(() => null);

      if (Array.isArray(guildData.cases)) {
        for (const c of guildData.cases) {
          if (c.userId === tb.userId && c.type === "tempban" && c.active) {
            c.active = false;
            c.unbannedAt = new Date().toISOString();
          }
        }
      }

      await sendGuildModLog(
        client,
        guildId,
        new EmbedBuilder()
          .setColor(0x57f287)
          .setTitle("🔓 Tempban Expired")
          .setDescription(`Automatically unbanned **${tb.userTag}** (\`${tb.userId}\`).`)
          .setTimestamp()
      );
    }

    if (remaining.length !== guildData.tempbans.length) {
      guildData.tempbans = remaining;
    }
  }

  if (changed) saveData(data);
}

function initTempbanScheduler(client) {
  if (!client || scheduledClients.has(client)) return;
  scheduledClients.add(client);

  processExpiredTempbans(client).catch((err) => {
    console.error("[mod] Initial tempban check failed:", err);
  });

  const timer = setInterval(() => {
    processExpiredTempbans(client).catch((err) => {
      console.error("[mod] Scheduled tempban check failed:", err);
    });
  }, UNBAN_CHECK_INTERVAL_MS);

  if (typeof timer.unref === "function") timer.unref();
}

async function handleModerationCommand(message, args, command, prefix, canManageGuild, sendTempReply, sendReply) {
  if (!message?.guild) return false;
  const client = message.client;
  initTempbanScheduler(client);

  const botName = client?.user?.username || "Bot";
  const guildId = message.guild.id;

  // WARN
  if (command === "warn") {
    if (!hasModPermission(message, canManageGuild, PermissionsBitField.Flags.ModerateMembers)) {
      await sendTempReply(message, "❌ You do not have permission to use this command.");
      return true;
    }

    const member = await findMember(message, args[0]);
    if (!member) {
      await sendTempReply(message, `💡 Usage: \`${prefix}warn @user [reason]\``);
      return true;
    }
    if (isBypassedBySetup(member, guildId)) {
      await sendTempReply(message, "❌ That member has the server bypass role.");
      return true;
    }

    const hierErr = checkHierarchy(message, member, "warn");
    if (hierErr) {
      await sendTempReply(message, hierErr);
      return true;
    }

    const reason = args.slice(1).join(" ") || "No reason provided";
    const modCase = addCase(guildId, "warn", member.user, message.author, reason);
    await sendDM(member.user, message.guild.name, "Warning", reason);

    const activeWarns = getUserCases(guildId, member.id).filter((c) => c.type === "warn" && c.active).length;

    const embed = new EmbedBuilder()
      .setColor(0xfee75c)
      .setTitle("⚠️ Member Warned")
      .addFields(
        { name: "Target", value: `${member.user} (\`${member.id}\`)`, inline: true },
        { name: "Moderator", value: `${message.author}`, inline: true },
        { name: "Case ID", value: `\`#${modCase.id}\``, inline: true },
        { name: "Active Warns", value: `\`${activeWarns}\``, inline: true },
        { name: "Reason", value: reason, inline: false }
      )
      .setFooter({ text: `${botName} • Persistent Mod Logs` })
      .setTimestamp();

    await sendGuildModLog(client, guildId, embed);
    await message.reply({ embeds: [embed] });
    return true;
  }

  // NOTE
  if (command === "note") {
    if (!hasModPermission(message, canManageGuild, PermissionsBitField.Flags.ModerateMembers)) {
      await sendTempReply(message, "❌ You do not have permission to use this command.");
      return true;
    }

    const member = (await findMember(message, args[0])) || (await findUser(client, args[0]));
    const noteText = args.slice(1).join(" ").trim();
    if (!member || !noteText) {
      await sendTempReply(message, `💡 Usage: \`${prefix}note @user <text>\``);
      return true;
    }

    const userObj = member.user || member;
    const entry = addUserNote(guildId, userObj, message.author, noteText);
    await sendReply(message, `📝 Saved staff note \`#${entry.id}\` for **${userObj.tag || userObj.username}**.`);
    return true;
  }

  // CASES / WARNINGS / HISTORY
  if (["warnings", "cases", "history"].includes(command)) {
    const showAll = args.some((a) => String(a).toLowerCase() === "all");
    const targetArg = args.find((a) => String(a).toLowerCase() !== "all");
    const member = (await findMember(message, targetArg)) || (await findUser(client, targetArg)) || message.member;
    const targetUser = member.user || member;

    const allCases = getUserCases(guildId, targetUser.id);
    const filtered = showAll ? allCases : allCases.filter((c) => c.active);

    if (!filtered.length) {
      await sendReply(
        message,
        showAll
          ? `✅ **${targetUser.tag || targetUser.username}** has no recorded cases.`
          : `✅ **${targetUser.tag || targetUser.username}** has no active cases. Use \`${prefix}cases @user all\` for history.`
      );
      return true;
    }

    const data = loadData();
    const guildStore = ensureGuild(data, guildId);
    const notes = guildStore.notes.filter((n) => n.userId === targetUser.id).slice(-3);

    const formatted = filtered
      .slice(-8)
      .map((c) => {
        const ts = Math.floor(new Date(c.createdAt).getTime() / 1000);
        const status = c.active ? "ACTIVE" : "ARCHIVED";
        const exp = c.unbanAt ? `\n└ **Expires:** <t:${Math.floor(Number(c.unbanAt) / 1000)}:R>` : "";
        return `• **#${c.id}** \`[${c.type.toUpperCase()} · ${status}]\` <t:${ts}:R>\n└ **Reason:** ${c.reason}\n└ **Mod:** ${c.moderatorTag}${exp}`;
      })
      .join("\n\n");

    const embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setAuthor({ name: `${targetUser.tag || targetUser.username} • Mod Logs`, iconURL: targetUser.displayAvatarURL() })
      .setDescription(formatted)
      .setFooter({ text: `${botName} • Showing ${Math.min(filtered.length, 8)} of ${filtered.length} (${allCases.length} total)` })
      .setTimestamp();

    if (notes.length) {
      embed.addFields({
        name: "📝 Staff Notes",
        value: notes.map((n) => `• \`#${n.id}\` ${n.note} *(${n.moderatorTag})*`).join("\n")
      });
    }

    await message.reply({ embeds: [embed] });
    return true;
  }

  // UNWARN
  if (command === "unwarn") {
    if (!hasModPermission(message, canManageGuild, PermissionsBitField.Flags.ModerateMembers)) {
      await sendTempReply(message, "❌ You do not have permission.");
      return true;
    }
    const caseId = Number.parseInt(args[0], 10);
    if (!Number.isInteger(caseId)) {
      await sendTempReply(message, `💡 Usage: \`${prefix}unwarn <caseID>\``);
      return true;
    }
    const removed = removeWarnCase(guildId, caseId, message.author);
    if (!removed) {
      await sendTempReply(message, "❌ Active warn case not found.");
      return true;
    }
    await sendReply(message, `✅ Archived warn case \`#${caseId}\` for **${removed.userTag}** (kept in history).`);
    return true;
  }

  // CLEARWARNS
  if (command === "clearwarns") {
    if (!hasModPermission(message, canManageGuild, PermissionsBitField.Flags.ModerateMembers)) {
      await sendTempReply(message, "❌ You do not have permission.");
      return true;
    }
    const target = (await findMember(message, args[0])) || (await findUser(client, args[0]));
    if (!target) {
      await sendTempReply(message, `💡 Usage: \`${prefix}clearwarns @user\``);
      return true;
    }
    const userObj = target.user || target;
    const count = archiveUserWarns(guildId, userObj.id, message.author);
    await sendReply(message, `✅ Archived **${count}** active warning(s) for **${userObj.tag || userObj.username}**.`);
    return true;
  }

  // MUTE / TIMEOUT
  if (["mute", "timeout"].includes(command)) {
    if (!hasModPermission(message, canManageGuild, PermissionsBitField.Flags.ModerateMembers)) {
      await sendTempReply(message, "❌ You do not have permission.");
      return true;
    }
    if (!message.guild.members.me.permissions.has(PermissionsBitField.Flags.ModerateMembers)) {
      await sendTempReply(message, "❌ I need **Moderate Members** permission.");
      return true;
    }
    const member = await findMember(message, args[0]);
    if (!member) {
      await sendTempReply(message, `💡 Usage: \`${prefix}mute @user <time> [reason]\``);
      return true;
    }
    if (isBypassedBySetup(member, guildId)) {
      await sendTempReply(message, "❌ That member has the server bypass role.");
      return true;
    }
    const hierErr = checkHierarchy(message, member, "mute");
    if (hierErr) {
      await sendTempReply(message, hierErr);
      return true;
    }
    const durationText = args[1];
    const durationMs = parseDuration(durationText);
    if (!durationMs || durationMs > MAX_TIMEOUT_MS) {
      await sendTempReply(message, "❌ Invalid duration (max 28d, e.g. `10m`, `2h`, `7d`).");
      return true;
    }
    const reason = args.slice(2).join(" ") || "No reason provided";
    await sendDM(member.user, message.guild.name, `Mute (${durationText})`, reason);
    const ok = await member.timeout(durationMs, reason).catch(() => null);
    if (!ok) {
      await sendTempReply(message, "❌ Failed to mute user.");
      return true;
    }
    const modCase = addCase(guildId, "mute", member.user, message.author, `${durationText} — ${reason}`);
    const embed = new EmbedBuilder()
      .setColor(0x57f287)
      .setTitle("🔇 Member Muted")
      .addFields(
        { name: "Target", value: `${member.user} (\`${member.id}\`)`, inline: true },
        { name: "Duration", value: `\`${durationText}\``, inline: true },
        { name: "Case ID", value: `\`#${modCase.id}\``, inline: true },
        { name: "Reason", value: reason, inline: false }
      )
      .setTimestamp();
    await sendGuildModLog(client, guildId, embed);
    await message.reply({ embeds: [embed] });
    return true;
  }

  // UNMUTE
  if (command === "unmute") {
    if (!hasModPermission(message, canManageGuild, PermissionsBitField.Flags.ModerateMembers)) {
      await sendTempReply(message, "❌ You do not have permission.");
      return true;
    }
    const member = await findMember(message, args[0]);
    if (!member) {
      await sendTempReply(message, `💡 Usage: \`${prefix}unmute @user\``);
      return true;
    }
    const ok = await member.timeout(null).catch(() => null);
    if (!ok) {
      await sendTempReply(message, "❌ Failed to unmute user.");
      return true;
    }
    addCase(guildId, "unmute", member.user, message.author, "Timeout removed");
    await sendReply(message, `🔊 Unmuted **${member.user.tag}**.`);
    return true;
  }

  // KICK
  if (command === "kick") {
    if (!hasModPermission(message, canManageGuild, PermissionsBitField.Flags.KickMembers)) {
      await sendTempReply(message, "❌ You do not have permission.");
      return true;
    }
    if (!message.guild.members.me.permissions.has(PermissionsBitField.Flags.KickMembers)) {
      await sendTempReply(message, "❌ I need **Kick Members** permission.");
      return true;
    }
    const member = await findMember(message, args[0]);
    if (!member) {
      await sendTempReply(message, `💡 Usage: \`${prefix}kick @user [reason]\``);
      return true;
    }
    if (isBypassedBySetup(member, guildId)) {
      await sendTempReply(message, "❌ That member has the server bypass role.");
      return true;
    }
    const hierErr = checkHierarchy(message, member, "kick");
    if (hierErr) {
      await sendTempReply(message, hierErr);
      return true;
    }
    const reason = args.slice(1).join(" ") || "No reason provided";
    await sendDM(member.user, message.guild.name, "Kick", reason);
    const ok = await member.kick(reason).catch(() => null);
    if (!ok) {
      await sendTempReply(message, "❌ Failed to kick user.");
      return true;
    }
    const modCase = addCase(guildId, "kick", member.user, message.author, reason);
    const embed = new EmbedBuilder()
      .setColor(0xffa500)
      .setTitle("👢 Member Kicked")
      .addFields(
        { name: "Target", value: `**${member.user.tag}** (\`${member.id}\`)`, inline: true },
        { name: "Case ID", value: `\`#${modCase.id}\``, inline: true },
        { name: "Reason", value: reason, inline: false }
      )
      .setTimestamp();
    await sendGuildModLog(client, guildId, embed);
    await message.reply({ embeds: [embed] });
    return true;
  }

  // TEMPBAN
  if (command === "tempban") {
    if (!hasModPermission(message, canManageGuild, PermissionsBitField.Flags.BanMembers)) {
      await sendTempReply(message, "❌ You do not have permission.");
      return true;
    }
    if (!message.guild.members.me.permissions.has(PermissionsBitField.Flags.BanMembers)) {
      await sendTempReply(message, "❌ I need **Ban Members** permission.");
      return true;
    }
    const targetId = parseId(args[0]);
    const member = await findMember(message, args[0]);
    const user = member?.user || (targetId ? await findUser(client, targetId) : null);
    if (!user) {
      await sendTempReply(message, `💡 Usage: \`${prefix}tempban @user/ID <time> [reason]\``);
      return true;
    }
    if (member) {
      if (isBypassedBySetup(member, guildId)) {
        await sendTempReply(message, "❌ That member has the server bypass role.");
        return true;
      }
      const hierErr = checkHierarchy(message, member, "tempban");
      if (hierErr) {
        await sendTempReply(message, hierErr);
        return true;
      }
    }
    const durationText = args[1];
    const durationMs = parseDuration(durationText);
    if (!durationMs) {
      await sendTempReply(message, "💡 Valid units: `30s`, `10m`, `2h`, `7d`, `1w`.");
      return true;
    }
    const reason = args.slice(2).join(" ") || "No reason provided";
    const unbanAt = Date.now() + durationMs;
    await sendDM(user, message.guild.name, `Temporary Ban (${durationText})`, reason);
    const banned = await message.guild.members.ban(user.id, { reason: `[Tempban ${durationText}] ${reason}` }).catch(() => null);
    if (!banned) {
      await sendTempReply(message, "❌ Failed to tempban user.");
      return true;
    }
    upsertTempban(guildId, {
      userId: user.id,
      userTag: user.tag || user.username || user.id,
      moderatorId: message.author.id,
      moderatorTag: message.author.tag || message.author.username || message.author.id,
      durationText,
      unbanAt,
      reason,
      createdAt: new Date().toISOString()
    });
    const modCase = addCase(guildId, "tempban", user, message.author, `${durationText} — ${reason}`, { unbanAt, durationText });
    const embed = new EmbedBuilder()
      .setColor(0xed4245)
      .setTitle("⏳ Member Temporarily Banned")
      .addFields(
        { name: "Target", value: `**${user.tag || user.username}** (\`${user.id}\`)`, inline: true },
        { name: "Duration", value: `\`${durationText}\``, inline: true },
        { name: "Case ID", value: `\`#${modCase.id}\``, inline: true },
        { name: "Unbans", value: `<t:${Math.floor(unbanAt / 1000)}:R>`, inline: false },
        { name: "Reason", value: reason, inline: false }
      )
      .setTimestamp();
    await sendGuildModLog(client, guildId, embed);
    await message.reply({ embeds: [embed] });
    return true;
  }

  // TEMPBANS LIST
  if (command === "tempbans") {
    if (!hasModPermission(message, canManageGuild, PermissionsBitField.Flags.BanMembers)) {
      await sendTempReply(message, "❌ You do not have permission.");
      return true;
    }
    const activeBans = getActiveTempbans(guildId);
    if (!activeBans.length) {
      await sendReply(message, "ℹ️ No active temporary bans in this server.");
      return true;
    }
    await message.reply({
      embeds: [
        new EmbedBuilder()
          .setColor(0x5865f2)
          .setTitle(`⏳ Active Temp Bans (${activeBans.length})`)
          .setDescription(
            activeBans
              .slice(0, 10)
              .map((tb) => `• **${tb.userTag}** (\`${tb.userId}\`) — <t:${Math.floor(Number(tb.unbanAt) / 1000)}:R>\n└ ${tb.reason}`)
              .join("\n\n")
          )
          .setTimestamp()
      ]
    });
    return true;
  }

  // BAN
  if (command === "ban") {
    if (!hasModPermission(message, canManageGuild, PermissionsBitField.Flags.BanMembers)) {
      await sendTempReply(message, "❌ You do not have permission.");
      return true;
    }
    if (!message.guild.members.me.permissions.has(PermissionsBitField.Flags.BanMembers)) {
      await sendTempReply(message, "❌ I need **Ban Members** permission.");
      return true;
    }
    const targetId = parseId(args[0]);
    const member = await findMember(message, args[0]);
    const user = member?.user || (targetId ? await findUser(client, targetId) : null);
    if (!user) {
      await sendTempReply(message, `💡 Usage: \`${prefix}ban @user/ID [reason]\``);
      return true;
    }
    if (member) {
      if (isBypassedBySetup(member, guildId)) {
        await sendTempReply(message, "❌ That member has the server bypass role.");
        return true;
      }
      const hierErr = checkHierarchy(message, member, "ban");
      if (hierErr) {
        await sendTempReply(message, hierErr);
        return true;
      }
    }
    const reason = args.slice(1).join(" ") || "No reason provided";
    if (member) await sendDM(member.user, message.guild.name, "Ban", reason);
    const ok = await message.guild.members.ban(user.id, { reason }).catch(() => null);
    if (!ok) {
      await sendTempReply(message, "❌ Failed to ban user.");
      return true;
    }
    removeTempbanRecord(guildId, user.id);
    const modCase = addCase(guildId, "ban", user, message.author, reason);
    const embed = new EmbedBuilder()
      .setColor(0xed4245)
      .setTitle("🔨 Member Banned")
      .addFields(
        { name: "Target", value: `**${user.tag || user.username}** (\`${user.id}\`)`, inline: true },
        { name: "Case ID", value: `\`#${modCase.id}\``, inline: true },
        { name: "Reason", value: reason, inline: false }
      )
      .setTimestamp();
    await sendGuildModLog(client, guildId, embed);
    await message.reply({ embeds: [embed] });
    return true;
  }

  // UNBAN
  if (command === "unban") {
    if (!hasModPermission(message, canManageGuild, PermissionsBitField.Flags.BanMembers)) {
      await sendTempReply(message, "❌ You do not have permission.");
      return true;
    }
    const userId = parseId(args[0]);
    if (!userId) {
      await sendTempReply(message, `💡 Usage: \`${prefix}unban <userID> [reason]\``);
      return true;
    }
    const reason = args.slice(1).join(" ") || "No reason provided";
    const user = await findUser(client, userId);
    const ok = await message.guild.members.unban(userId, reason).catch(() => null);
    if (!ok) {
      await sendTempReply(message, "❌ Could not unban that user ID.");
      return true;
    }
    removeTempbanRecord(guildId, userId);
    if (user) addCase(guildId, "unban", user, message.author, reason);
    await sendReply(message, `✅ Unbanned **${user ? user.tag || user.username : userId}**.`);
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
