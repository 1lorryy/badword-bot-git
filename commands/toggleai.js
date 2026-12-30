const fs = require("fs");
const path = require("path");
const { PermissionFlagsBits, EmbedBuilder } = require("discord.js");

const VOLUME_DIR = fs.existsSync("/data") ? "/data" : path.join(__dirname, "..");
const AI_SETTINGS_FILE =
  process.env.AI_SETTINGS_FILE || path.join(VOLUME_DIR, "ai-settings.json");
const AI_SETTINGS_BACKUP = `${AI_SETTINGS_FILE}.bak`;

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
  return readJsonSafe(AI_SETTINGS_FILE) || readJsonSafe(AI_SETTINGS_BACKUP) || {};
}

let store = loadStore();

function saveStore() {
  try {
    const serialized = JSON.stringify(store, null, 2);
    fs.mkdirSync(path.dirname(AI_SETTINGS_FILE), { recursive: true });
    const tmp = `${AI_SETTINGS_FILE}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, serialized, "utf8");
    fs.renameSync(tmp, AI_SETTINGS_FILE);

    try {
      const bakTmp = `${AI_SETTINGS_BACKUP}.${process.pid}.tmp`;
      fs.writeFileSync(bakTmp, serialized, "utf8");
      fs.renameSync(bakTmp, AI_SETTINGS_BACKUP);
    } catch {
      // Non-fatal backup write failure
    }
  } catch (err) {
    console.error("[toggleai] Failed saving store:", err);
  }
}

/**
 * Use this inside your AI reply handler:
 * if (!isAiEnabled(message.guild.id, getGuildData)) return;
 */
function isAiEnabled(guildId, getGuildData = null) {
  const key = String(guildId);

  if (typeof getGuildData === "function") {
    try {
      const gData = getGuildData(key);
      if (gData && typeof gData.aiEnabled === "boolean") {
        return gData.aiEnabled;
      }
    } catch {
      // Fall back to local store
    }
  }

  if (typeof store[key]?.aiEnabled === "boolean") {
    return store[key].aiEnabled;
  }

  // Default to enabled on new servers
  return true;
}

function setAiEnabled(guildId, enabled, getGuildData = null, saveData = null) {
  const key = String(guildId);
  const value = Boolean(enabled);

  store[key] = {
    ...(store[key] && typeof store[key] === "object" ? store[key] : {}),
    aiEnabled: value,
    updatedAt: Date.now()
  };
  saveStore();

  if (typeof getGuildData === "function") {
    try {
      const gData = getGuildData(key);
      if (gData && typeof gData === "object") {
        gData.aiEnabled = value;
        if (typeof saveData === "function") {
          saveData(key, gData);
        }
      }
    } catch (err) {
      console.error("[toggleai] saveData error:", err);
    }
  }

  return value;
}

function hasStaffPermission(member, guild, gData = null) {
  if (!member || !guild) return false;
  if (member.id === guild.ownerId) return true;

  if (
    member.permissions?.has(PermissionFlagsBits.Administrator) ||
    member.permissions?.has(PermissionFlagsBits.ManageGuild) ||
    member.permissions?.has(PermissionFlagsBits.ManageMessages)
  ) {
    return true;
  }

  const staffRoleId = gData?.staffRoleId || null;
  if (staffRoleId && member.roles?.cache?.has(staffRoleId)) {
    return true;
  }

  return false;
}

module.exports = {
  name: "toggleai",
  aliases: ["aitoggle", "ai", "aireply"],
  category: "Config",
  description: "Turns AI replies on or off for the server (staff only).",
  usage: "toggleai [on|off|status]",
  isAiEnabled,
  setAiEnabled,

  execute(message, args = [], prefix = "?", getGuildData = null, saveData = null) {
    if (!message?.guild || message.author?.bot) return;

    const activePrefix = typeof prefix === "string" && prefix ? prefix : "?";
    const guild = message.guild;
    const gData =
      typeof getGuildData === "function" ? getGuildData(guild.id) || {} : {};

    if (!hasStaffPermission(message.member, guild, gData)) {
      return message.reply({
        content: "❌ Only staff (**Manage Messages**, **Manage Server**, or **Administrator**) can toggle AI replies.",
        allowedMentions: { parse: [] }
      });
    }

    const current = isAiEnabled(guild.id, getGuildData);
    const sub = String(args[0] || "").toLowerCase();

    if (sub === "status") {
      const embed = new EmbedBuilder()
        .setColor(current ? 0x22c55e : 0xef4444)
        .setTitle("🤖 AI Reply Status")
        .setDescription(
          `AI replies in **${guild.name}** are currently **${current ? "ENABLED ✅" : "DISABLED ❌"}**.`
        )
        .setFooter({ text: `Use ${activePrefix}toggleai on | off` });
      return message.reply({ embeds: [embed], allowedMentions: { parse: [] } });
    }

    let nextState;
    if (["on", "enable", "enabled", "true"].includes(sub)) {
      nextState = true;
    } else if (["off", "disable", "disabled", "false"].includes(sub)) {
      nextState = false;
    } else {
      nextState = !current;
    }

    setAiEnabled(guild.id, nextState, getGuildData, saveData);

    const statusText = nextState ? "ENABLED ✅" : "DISABLED ❌";
    const embed = new EmbedBuilder()
      .setColor(nextState ? 0x22c55e : 0xef4444)
      .setTitle("🤖 AI Replies Updated")
      .setDescription(`AI replies are now **${statusText}** in **${guild.name}**.`)
      .setFooter({ text: `Changed by ${message.author.username}` })
      .setTimestamp();

    return message.reply({ embeds: [embed], allowedMentions: { parse: [] } });
  }
};
