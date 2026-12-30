const { EmbedBuilder, PermissionFlagsBits } = require("discord.js");

const ENV_COMMANDS_CHANNEL_ID = process.env.BOT_COMMANDS_CHANNEL_ID || "";
const ENV_STAFF_ROLE_ID = process.env.STAFF_ROLE_ID || "";

function deleteLater(msg, ms = 5000) {
  if (!msg) return;
  setTimeout(() => msg.delete().catch(() => null), ms);
}

function resolveStaffRoleId(guildData) {
  return guildData?.staffRoleId || guildData?.moderation?.staffRoleId || ENV_STAFF_ROLE_ID || "";
}

function resolveCommandsChannelId(guildData) {
  return (
    guildData?.botCommandsChannelId ||
    guildData?.channels?.botCommands ||
    ENV_COMMANDS_CHANNEL_ID ||
    ""
  );
}

function formatTimezoneOffset(tzValue) {
  if (!tzValue) return null;
  const raw = String(tzValue).trim();
  const match = raw.match(/^UTC([+-]\d{1,2}(?::\d{2})?)$/i);
  if (!match) return raw;
  try {
    const parts = match[1].split(":");
    const hours = Number.parseInt(parts[0], 10);
    const mins = parts[1] ? Number.parseInt(parts[1], 10) : 0;
    const sign = hours >= 0 ? -1 : 1;
    const offsetMin = sign * (Math.abs(hours) * 60 + mins);
    const localDate = new Date(Date.now() - offsetMin * 60_000);
    const hh = String(localDate.getUTCHours()).padStart(2, "0");
    const mm = String(localDate.getUTCMinutes()).padStart(2, "0");
    return `${raw.toUpperCase()} (~${hh}:${mm})`;
  } catch {
    return raw;
  }
}

async function getMemberRoster(guild) {
  try {
    const fetched = await guild.members.fetch({ time: 10_000 });
    if (fetched && fetched.size > 0) return fetched;
  } catch {
    // Fallback to cache on large servers or transient gateway limits
  }
  return guild.members.cache;
}

module.exports = {
  name: "joininfo",
  aliases: ["ji", "joinpos", "memberinfo"],
  description: "Real server join placement, boost status, timestamps, and role summary.",

  async execute(message, args = [], prefixOrClient = "?", getGuildData = null) {
    if (!message?.guild || !message.member) return;

    const guild = message.guild;
    const guildData = typeof getGuildData === "function" ? getGuildData(guild.id) || {} : {};
    const staffRoleId = resolveStaffRoleId(guildData);
    const commandsChannelId = resolveCommandsChannelId(guildData);

    const isStaff =
      (staffRoleId && message.member.roles.cache.has(staffRoleId)) ||
      message.member.permissions.has(PermissionFlagsBits.Administrator) ||
      message.member.permissions.has(PermissionFlagsBits.ManageGuild) ||
      message.member.permissions.has(PermissionFlagsBits.ManageMessages);

    if (!isStaff && commandsChannelId && message.channel.id !== commandsChannelId) {
      const m = await message
        .reply(`❌ Use \`${prefixOrClient === "?" || typeof prefixOrClient !== "string" ? "?" : prefixOrClient}joininfo\` in <#${commandsChannelId}>.`)
        .catch(() => null);
      deleteLater(m, 5000);
      return m;
    }

    const loadingMsg = await message.reply("⚡ *Checking real join placement...*").catch(() => null);

    // Resolve target member (mention -> ID/tag -> self)
    let targetMember = message.mentions?.members?.first() || null;
    if (!targetMember && args[0]) {
      const cleanId = String(args
