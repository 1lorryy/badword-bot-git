const fs = require("fs");
const path = require("path");
const {
  Client,
  GatewayIntentBits,
  Partials,
  PermissionsBitField,
  PermissionFlagsBits,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  SlashCommandBuilder,
  REST,
  Routes,
  InteractionContextType,
  ApplicationIntegrationType
} = require("discord.js");

const { initTimers, handleTimerCommand } = require("./commands/timer.js");
const { handleChannelToolsCommand } = require("./commands/channelTools");
const { handleAfkCommand, handleAfkMentionsAndReturn } = require("./commands/afk");
const { handleTranslateCommand } = require("./commands/translate");
const { handleModLogsCommand } = require("./commands/modlogs");
const { generateAiReply } = require("./commands/aiReply");
const { checkBirthdays, handleBirthdayCommand } = require("./commands/birthday");
const { handleVerifyCommand } = require("./commands/verify");
const roleIconCommand = require("./commands/roleicon.js");
const customColorCommand = require("./commands/customcolor.js");
const shopCommand = require("./commands/shop.js");
const arCommand = require("./commands/ar.js");
const marriageCommand = require("./commands/marriage.js");
const adoptionCommand = require("./commands/adoption.js");
const pollCommand = require("./commands/poll.js");
const giveawayCommand = require("./commands/giveaway.js");
const { handleRoleCommand } = require("./commands/role.js");
const cratesCommand = require("./commands/crates.js");
const tradeCommand = require("./commands/trade.js");
const msgCommand = require("./commands/msg.js");
const lbCommand = require("./commands/lb.js");
const commandInfoModule = require("./commands/commandinfo.js");
const otherRolesCommand = require("./commands/otherroles.js");
const reactionRolesCommand = require("./commands/reactionroles.js");
const botCore = require("./botCore.js");
const { handleModerationCommand, initTempbanScheduler } = require("./commands/moderation.js");

const VOLUME_DIR = fs.existsSync("/data") ? "/data" : __dirname;
const DATA_FILE = process.env.DATA_FILE || path.join(VOLUME_DIR, "guild-data.json");
const BACKUP_FILE = `${DATA_FILE}.bak`;

const DEFAULT_PREFIX = process.env.DEFAULT_PREFIX || "?";
const FALLBACK_LOG_CHANNEL_ID = process.env.LOG_CHANNEL_ID || null;
const ADMIN_APPEAL_ROLE_ID = process.env.ADMIN_APPEAL_ROLE_ID || "";

const BYPASS_ROLE_IDS = (process.env.BYPASS_ROLE_IDS || "")
  .split(",")
  .map((id) => id.trim())
  .filter(Boolean);

const BLOCKED_LINKS = [
  "onlyfans.com",
  "pornhub.com",
  "xvideos.com",
  "xnxx.com",
  "xhamster.com",
  "redtube.com"
];

const CORE_BLACKLIST = [
  "ass", "nigga", "nigger", "nga", "idiot", "retard", "faggot", "fagot",
  "porn", "sex", "pussy", "boobs", "penis", "dick", "idgaf",
  "asshole", "cunt", "possay", "sexcam", "bubs", "bitchass", "dumbass"
];

const PROTECTED_BLACKLIST = ["nigga", "nigger", "nga", "retard", "faggot", "fagot", "tard"];
const WARN_EXPIRY_MS = 30 * 24 * 60 * 60 * 1000;

let client = null;

function readJsonSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, "utf8").trim();
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch (err) {
    console.error(`❌ Error reading ${filePath}:`, err);
    return null;
  }
}

function loadData() {
  return readJsonSafe(DATA_FILE) || readJsonSafe(BACKUP_FILE) || {};
}

let store = loadData();

function saveData() {
  try {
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
  } catch (err) {
    console.error("❌ Error writing auto-save to file:", err);
  }
}

function getGuildData(guildId) {
  const key = String(guildId);
  if (!store[key] || typeof store[key] !== "object") {
    store[key] = {
      prefix: DEFAULT_PREFIX,
      words: [],
      blockedLinks: [],
      customCommands: {},
      autoResponses: {},
      warnings: {},
      cooldowns: {},
      modStats: {},
      purchaseLinks: { classes: [], ads6h: [], ads24h: [], extras: [] },
      birthdays: {},
      afkUsers: {},
      channelCounters: {},
      snipeEnabled: true,
      snipes: {},
      tempRoles: [],
      moderation: {
        bypassRoleId: "",
        logChannelId: "",
        funChannelId: "",
        blockInvites: true,
        blockAllLinks: false
      }
    };
    saveData();
  }

  const guild = store[key];
  if (!Array.isArray(guild.words)) guild.words = [];
  if (!Array.isArray(guild.blockedLinks)) guild.blockedLinks = [];
  if (!guild.customCommands || typeof guild.customCommands !== "object") guild.customCommands = {};
  if (!guild.autoResponses || typeof guild.autoResponses !== "object") guild.autoResponses = {};
  if (!guild.warnings || typeof guild.warnings !== "object") guild.warnings = {};
  if (!guild.cooldowns || typeof guild.cooldowns !== "object") guild.cooldowns = {};
  if (!guild.afkUsers || typeof guild.afkUsers !== "object") guild.afkUsers = {};
  if (!guild.channelCounters || typeof guild.channelCounters !== "object") guild.channelCounters = {};
  if (!guild.modStats || typeof guild.modStats !== "object") guild.modStats = {};
  if (!guild.birthdays || typeof guild.birthdays !== "object") guild.birthdays = {};
  if (!Array.isArray(guild.tempRoles)) guild.tempRoles = [];
  if (!guild.prefix) guild.prefix = DEFAULT_PREFIX;
  if (typeof guild.snipeEnabled !== "boolean") guild.snipeEnabled = true;

  if (!guild.moderation || typeof guild.moderation !== "object") {
    guild.moderation = {
      bypassRoleId: "",
      logChannelId: "",
      funChannelId: "",
      blockInvites: true,
      blockAllLinks: false
    };
  } else {
    guild.moderation.bypassRoleId = String(guild.moderation.bypassRoleId || "").trim();
    guild.moderation.logChannelId = String(guild.moderation.logChannelId || "").trim();
    guild.moderation.funChannelId = String(guild.moderation.funChannelId || "").trim();
    guild.moderation.blockInvites = guild.moderation.blockInvites !== false;
    guild.moderation.blockAllLinks = Boolean(guild.moderation.blockAllLinks);
  }

  return guild;
}

function getGuildModConfig(guildId) {
  const g = getGuildData(guildId);
  const core = botCore?.getGuild?.(guildId) || {};
  const mod = g.moderation || {};
  return {
    prefix: core.prefix || g.prefix || DEFAULT_PREFIX,
    bypassRoleId: mod.bypassRoleId || core.inviteBypassRoleId || "",
    logChannelId: mod.logChannelId || core.modLogChannelId || core.logChannelId || FALLBACK_LOG_CHANNEL_ID || null,
    funChannelId: mod.funChannelId || core.funChannelId || core.commandsChannelId || null,
    blockInvites: mod.blockInvites !== false,
    blockAllLinks: Boolean(mod.blockAllLinks)
  };
}

const deleteAfter = (msg, ms = 5000) => msg && setTimeout(() => msg.delete().catch(() => null), ms);

function canManageGuild(message) {
  const m = message.member;
  if (!m) return false;
  if (
    m.permissions.has(PermissionsBitField.Flags.Administrator) ||
    m.permissions.has(PermissionsBitField.Flags.ManageGuild) ||
    m.permissions.has(PermissionsBitField.Flags.ManageChannels)
  ) {
    return true;
  }
  const mod = message.guild ? getGuildModConfig(message.guild.id) : null;
  if (mod?.bypassRoleId && m.roles.cache.has(mod.bypassRoleId)) return true;
  if (typeof botCore?.isGuildStaff === "function" && botCore.isGuildStaff(m)) return true;
  return false;
}

function canBanUsers(message) {
  const m = message.member;
  if (!m) return false;
  return (
    m.permissions.has(PermissionFlagsBits.Administrator) ||
    m.permissions.has(PermissionFlagsBits.BanMembers)
  );
}

function isStaffMember(member, guildId = null) {
  if (!member) return false;
  if (
    member.permissions.has(PermissionsBitField.Flags.Administrator) ||
    member.permissions.has(PermissionsBitField.Flags.ManageGuild) ||
    member.permissions.has(PermissionsBitField.Flags.ManageChannels)
  ) {
    return true;
  }
  const id = guildId || member.guild?.id;
  if (id) {
    const mod = getGuildModConfig(id);
    if (mod.bypassRoleId && member.roles.cache.has(mod.bypassRoleId)) return true;
  }
  return Boolean(typeof botCore?.isGuildStaff === "function" && botCore.isGuildStaff(member));
}

function hasBypassRole(message) {
  if (BYPASS_ROLE_IDS.length && message.member?.roles?.cache?.some((r) => BYPASS_ROLE_IDS.includes(r.id))) {
    return true;
  }
  if (!message.guild) return false;
  const mod = getGuildModConfig(message.guild.id);
  return Boolean(mod.bypassRoleId && message.member?.roles?.cache?.has(mod.bypassRoleId));
}

function canUseFunCommand(message) {
  if (isStaffMember(message.member, message.guild?.id) || canManageGuild(message)) return true;
  const funCh = message.guild ? getGuildModConfig(message.guild.id).funChannelId : null;
  if (!funCh) return true; // Open in any channel if not restricted via /setup
  return message.channel.id === funCh;
}

async function sendModLog(embed, channelId = null, content = undefined, guildId = null) {
  const targetId = channelId || (guildId ? getGuildModConfig(guildId).logChannelId : FALLBACK_LOG_CHANNEL_ID);
  if (!targetId || !client) return;
  if (typeof botCore?.sendModLog === "function") {
    return botCore.sendModLog(embed, targetId, content, guildId);
  }
  const ch = await client.channels.fetch(targetId).catch(() => null);
  if (ch?.isTextBased()) await ch.send({ content, embeds: [embed] }).catch(() => null);
}

function escapeRegex(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function containsBlacklistedWord(content, words) {
  const text = content.toLowerCase();
  for (const word of words) {
    const clean = String(word).toLowerCase().trim();
    if (!clean) continue;
    const letters = clean.split("").map(escapeRegex).join("[\\s._-]*");
    if (new RegExp(`(^|[^a-z0-9])${letters}([^a-z0-9]|$)`, "i").test(text)) return word;
  }
  return BLOCKED_LINKS.find((l) => text.includes(l)) || null;
}

async function sendAutomodLog(message, word) {
  const logId = getGuildModConfig(message.guild.id).logChannelId;
  const embed = new EmbedBuilder()
    .setTitle("🚫 Blacklisted Message Deleted")
    .setColor(0xef4444)
    .addFields(
      { name: "User", value: `${message.author.tag}`, inline: true },
      { name: "Channel", value: `${message.channel}`, inline: true },
      { name: "Matched", value: `\`${word}\``, inline: true },
      { name: "Message", value: message.content.slice(0, 1000), inline: false }
    )
    .setTimestamp();
  await sendModLog(embed, logId, undefined, message.guild.id);
}

function saveSnipe(message) {
  const data = getGuildData(message.guild.id);
  data.snipes[message.channel.id] = data.snipes[message.channel.id] || [];
  data.snipes[message.channel.id].unshift({
    content: message.content || "*No text*",
    authorId: message.author.id,
    createdAt: message.createdTimestamp,
    deletedAt: Date.now()
  });
  const ONE_DAY = 24 * 60 * 60 * 1000;
  data.snipes[message.channel.id] = data.snipes[message.channel.id]
    .filter((s) => Date.now() - s.deletedAt < ONE_DAY)
    .slice(0, 5);
  saveData();
}

const globalContexts = [InteractionContextType.Guild, InteractionContextType.BotDM, InteractionContextType.PrivateChannel];
const globalIntegrationTypes = [ApplicationIntegrationType.GuildInstall, ApplicationIntegrationType.UserInstall];

async function registerSlashCommands() {
  const commands = [
    new SlashCommandBuilder()
      .setName("setup")
      .setDescription("Configure server bypass role, log channel, fun channel, and link filters")
      .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
      .setContexts(InteractionContextType.Guild)
      .setIntegrationTypes(ApplicationIntegrationType.GuildInstall)
      .addRoleOption((o) => o.setName("bypass_role").setDescription("Role allowed to bypass AutoMod & link filters").setRequired(false))
      .addChannelOption((o) => o.setName("log_channel").setDescription("Channel for moderation & automod logs").setRequired(false))
      .addChannelOption((o) => o.setName("fun_channel").setDescription("Channel restricted for fun/mini-game commands").setRequired(false))
      .addBooleanOption((o) => o.setName("block_invites").setDescription("Block Discord invite links").setRequired(false))
      .addBooleanOption((o) => o.setName("block_all_links").setDescription("Block all external links").setRequired(false))
      .addStringOption((o) =>
        o.setName("clear").setDescription("Clear a configured setting").setRequired(false).addChoices(
          { name: "Bypass Role", value: "bypass_role" },
          { name: "Log Channel", value: "log_channel" },
          { name: "Fun Channel", value: "fun_channel" }
        )
      ),
    new SlashCommandBuilder().setName("ping").setDescription("Check latency").setContexts(globalContexts).setIntegrationTypes(globalIntegrationTypes),
    new SlashCommandBuilder().setName("daily").setDescription("Claim your daily reward").setContexts(globalContexts).setIntegrationTypes(globalIntegrationTypes),
    new SlashCommandBuilder().setName("status").setDescription("Check system health").setContexts(globalContexts).setIntegrationTypes(globalIntegrationTypes),
    new SlashCommandBuilder().setName("snipe").setDescription("View deleted messages").setContexts(InteractionContextType.Guild).setIntegrationTypes(ApplicationIntegrationType.GuildInstall),
    new SlashCommandBuilder().setName("shop").setDescription("Browse the ring shop and view item details").setContexts(globalContexts).setIntegrationTypes(globalIntegrationTypes),
    new SlashCommandBuilder()
      .setName("marry")
      .setDescription("Propose to another user with a ring")
      .addUserOption((o) => o.setName("user").setDescription("User to marry").setRequired(true))
      .addStringOption((o) =>
        o.setName("ring").setDescription("Ring type").setRequired(false).addChoices(
          { name: "🪵 Wooden Ring (5 DON)", value: "wood" },
          { name: "🍟 Plastic Onion Ring (150 DON)", value: "onion" },
          { name: "💻 Binary Code Band (Exclusive - Unc)", value: "code" },
          { name: "🚽 Skibidi Ring (10 DON)", value: "skibidi" },
          { name: "✨ Glow-in-the-Dark Ring (50,000 DON)", value: "glow" },
          { name: "🌌 Supernova Diamond Ring (1,000,000 DON)", value: "supernova" }
        )
      )
      .setContexts(globalContexts).setIntegrationTypes(globalIntegrationTypes),
    new SlashCommandBuilder().setName("divorce").setDescription("Divorce your current spouse").setContexts(globalContexts).setIntegrationTypes(globalIntegrationTypes),
    new SlashCommandBuilder().setName("marriages").setDescription("View active marriages").addUserOption((o) => o.setName("user").setDescription("Target user").setRequired(false)).setContexts(globalContexts).setIntegrationTypes(globalIntegrationTypes),
    new SlashCommandBuilder().setName("adopt").setDescription("Adopt or manage family members").addUserOption((o) => o.setName("child").setDescription("User to adopt").setRequired(false)).setContexts(globalContexts).setIntegrationTypes(globalIntegrationTypes),
    new SlashCommandBuilder().setName("ship").setDescription("Calculate compatibility").addUserOption((o) => o.setName("first").setDescription("First user").setRequired(true)).addUserOption((o) => o.setName("second").setDescription("Second user").setRequired(false)).setContexts(globalContexts).setIntegrationTypes(globalIntegrationTypes),
    new SlashCommandBuilder().setName("8ball").setDescription("Ask the magic 8-ball").addStringOption((o) => o.setName("question").setDescription("Question").setRequired(true)).setContexts(globalContexts).setIntegrationTypes(globalIntegrationTypes),
    new SlashCommandBuilder().setName("coinflip").setDescription("Flip a coin").setContexts(globalContexts).setIntegrationTypes(globalIntegrationTypes),
    new SlashCommandBuilder().setName("roll").setDescription("Roll a random number").addIntegerOption((o) => o.setName("max").setDescription("Max").setRequired(false)).setContexts(globalContexts).setIntegrationTypes(globalIntegrationTypes),
    new SlashCommandBuilder()
      .setName("rps")
      .setDescription("Play Rock, Paper, Scissors")
      .addStringOption((o) =>
        o.setName("choice").setDescription("Choice").setRequired(true).addChoices(
          { name: "🪨 Rock", value: "rock" },
          { name: "📄 Paper", value: "paper" },
          { name: "✂️ Scissors", value: "scissors" }
        )
      )
      .setContexts(globalContexts).setIntegrationTypes(globalIntegrationTypes)
  ].map((c) => c.toJSON());

  const rest = new REST({ version: "10" }).setToken(process.env.DISCORD_TOKEN);
  await rest.put(Routes.applicationCommands(client.user.id), { body: commands }).catch((e) => console.error("❌ Slash register failed:", e));
}

async function handleShipCommand(message, args) {
  const mentions = message.mentions.users.first(2);
  const user1 = mentions?.[0] || message.author;
  const user2 = mentions?.[1] || (mentions?.length === 1 ? mentions[0] : null);
  if (!user2 || user1.id === user2.id) return message.reply("❌ Mention someone else to ship! Example: `?ship @user`");

  const pct = Number(((BigInt(user1.id) + BigInt(user2.id))) % 101n);
  const filled = Math.round((pct / 100) * 6);
  const bar = "💖".repeat(filled) + "🖤".repeat(6 - filled);
  const embed = new EmbedBuilder()
    .setColor(pct >= 85 ? 0xff1493 : pct >= 50 ? 0xff69b4 : pct >= 25 ? 0xffa500 : 0x2f3136)
    .setAuthor({ name: "💘 Compatibility Check" })
    .setDescription(`**${user1.username}** × **${user2.username}**\n**${pct}%** \`${bar}\``)
    .setFooter({ text: `Shipped by ${message.author.username}`, iconURL: message.author.displayAvatarURL({ dynamic: true }) });
  return message.channel.send({ embeds: [embed] });
}

function buildHelpPages(prefix, totalCustomCmds) {
  const pageOverview = new EmbedBuilder()
    .setColor(0x2b2d31).setTitle("🛡️ Server Command Center")
    .setDescription(`Prefix: \`${prefix}\` • Use \`/setup\` or the dashboard to configure bypass roles, logs, and filters.`)
    .addFields(
      { name: "🛡️ Moderation & AutoMod", value: "Warnings, mutes, kicks, bans, blacklists, and staff guides.", inline: true },
      { name: "🔒 Advanced Security", value: "Verification settings, member scans, and trust filters.", inline: true },
      { name: "⚙️ Server & Utility", value: "Roles, channel tools, auto-responders, AFK, and analytics.", inline: true },
      { name: "🎮 Fun & Games", value: "Marriage, adoption, polls, ships, mini-games, AI, and personalization.", inline: true }
    ).setFooter({ text: "Page 1/5 • Overview" }).setTimestamp();

  const pageMod = new EmbedBuilder()
    .setColor(0x2b2d31).setTitle("🛡️ Moderation & AutoMod Commands")
    .setDescription(`Staff & moderator commands. Prefix: \`${prefix}\``)
    .addFields(
      {
        name: "🔨 Punishments & Logs",
        value:
          `• \`${prefix}warn @user [reason]\` • \`${prefix}warnings [@user]\` • \`${prefix}unwarn @user [id]\`\n` +
          `• \`${prefix}clearwarns @user\` • \`${prefix}mute @user [time]\` • \`${prefix}unmute @user\`\n` +
          `• \`${prefix}kick @user\` • \`${prefix}ban @user\` • \`${prefix}softban @user\` • \`${prefix}unban [id]\``
      },
      {
        name: "🚫 Chat & Blacklist",
        value: `• \`${prefix}purge [1-100]\` • \`${prefix}bl / ${prefix}unbl\` • \`${prefix}words\` • \`${prefix}modstats\` • \`${prefix}modlogs\` • \`${prefix}staffguide\``
      }
    ).setFooter({ text: "Page 2/5 • Moderation" }).setTimestamp();

  const pageSecurity = new EmbedBuilder()
    .setColor(0x2b2d31).setTitle("🔒 Advanced Verification & Security")
    .setDescription(`Verification & anti-raid controls. Prefix: \`${prefix}\``)
    .addFields({
      name: "🛡️ Verification Controls",
      value: `\`settings\`, \`scan @user\`, \`massscan\`, \`verifiedrole\`, \`unverifiedrole\`, \`trusteddays\`, \`autoban\`, \`autokick\` under \`${prefix}verify\`.`
    }).setFooter({ text: "Page 3/5 • Security" }).setTimestamp();

  const pageUtility = new EmbedBuilder()
    .setColor(0x2b2d31).setTitle("⚙️ Utility, Roles & Tools")
    .setDescription(`Roles, triggers, and utilities. Prefix: \`${prefix}\``)
    .addFields(
      { name: "👤 Roles", value: `\`${prefix}role\`, \`${prefix}temprole\`, \`${prefix}roleicon\`, \`${prefix}reactionroles\` (\`rr\`), \`${prefix}otherroles\`, \`${prefix}setnick\`` },
      { name: "🤖 Autoresponders", value: `\`${prefix}ar add/remove/list\`` },
      { name: "🌐 Tools", value: `\`/setup\`, \`${prefix}afk\`, \`${prefix}translate\`, \`${prefix}timer\`, \`${prefix}birthday\`/\`${prefix}bday\`, \`${prefix}snipe\`/\`${prefix}snipes\`, \`${prefix}slowmode\`, \`${prefix}status\`, \`${prefix}ping\`` }
    ).setFooter({ text: "Page 4/5 • Utility & Tools" }).setTimestamp();
  if (totalCustomCmds > 0) pageUtility.addFields({ name: "💬 Custom Commands", value: `${totalCustomCmds} active` });

  const pageFun = new EmbedBuilder()
    .setColor(0x2b2d31).setTitle("🎮 Fun, Social & Games")
    .setDescription(`Crates, family, games, AI, and customization. Prefix: \`${prefix}\``)
    .addFields(
      { name: "🎰 Arcade & Trading", value: `\`${prefix}crates\`, \`${prefix}pets\`/\`${prefix}inv\`, \`${prefix}index\`, \`${prefix}fuse\`, \`${prefix}gamble\`, \`${prefix}lock\`, \`${prefix}sell\`/\`${prefix}sellall\`, \`${prefix}trade\`, \`${prefix}lb\`, \`${prefix}msg\`` },
      { name: "💍 Family", value: `\`${prefix}marry\`, \`${prefix}divorce\`, \`${prefix}marriages\`, \`${prefix}ship\`, \`${prefix}adopt\`, \`${prefix}disown\`, \`${prefix}family\`` },
      { name: "🎲 Games & AI", value: `\`/giveaway\`, \`${prefix}poll\`, \`${prefix}8ball\`, \`${prefix}coinflip\`, \`${prefix}roll\`, \`${prefix}rps\`, \`${prefix}ai\`, \`${prefix}customcolor\`, \`${prefix}tz\`` }
    ).setFooter({ text: "Page 5/5 • Fun & Games" }).setTimestamp();

  return [pageOverview, pageMod, pageSecurity, pageUtility, pageFun];
}

async function handleCommands(message, getGuildDataFn = getGuildData) {
  const data = getGuildDataFn(message.guild.id);
  const prefix = data.prefix || DEFAULT_PREFIX;
  if (!message.content.startsWith(prefix)) return false;

  const args = message.content.slice(prefix.length).trim().split(/\s+/);
  const command = (args.shift() || "").toLowerCase();
  if (!command) return true;

  const funCommandsList = [
    "ship", "shop", "store", "marketplace", "8ball", "coinflip", "flip", "roll", "rps",
    "marry", "divorce", "marriage", "marriages", "adopt", "disown", "family", "children", "parents",
    "daily", "poll", "vote", "voting", "crates", "crate", "pets", "inventory", "trade",
    "msg", "messages", "sell", "sellpet", "lb", "leaderboard"
  ];
  if (funCommandsList.includes(command) && !canUseFunCommand(message)) {
    const chId = getGuildModConfig(message.guild.id).funChannelId;
    const reply = await message.reply(chId ? `❌ Use fun & mini-game commands in <#${chId}>!` : "❌ Restricted channel.");
    deleteAfter(reply, 5000);
    deleteAfter(message, 5000);
    return true;
  }

  if (["warn", "warnings", "cases", "unwarn", "clearwarns", "resetwarns", "mute", "timeout", "unmute", "kick", "ban", "softban", "tempban", "tempbans", "unban", "setnick", "modstats", "purge", "temprole"].includes(command)) {
    const sendTempReply = async (msg, text) => {
      const r = await msg.reply(text).catch(() => null);
      deleteAfter(r, 6000);
      return r;
    };
    return handleModerationCommand(message, args, command, prefix, canManageGuild, sendTempReply, (m, t) => m.reply(t).catch(() => null));
  }

  if (command === "reactionroles" || command === "rr") return reactionRolesCommand.execute(message, args, prefix);
  if (command === "otherroles") return otherRolesCommand.execute(message, args, prefix);

  if (["crates", "crate", "pets", "inventory", "inv", "sell", "sellpet", "sellall", "sell-all", "fuse", "upgrade", "gamble", "flip", "lock", "unlock", "index", "dex", "pokedex"].includes(command)) {
    return cratesCommand.execute(message, args, prefix, getGuildDataFn, saveData);
  }
  if (command === "trade") return tradeCommand.execute(message, args, prefix, getGuildDataFn, saveData);
  if (command === "msg" || command === "messages") return msgCommand.execute(message, args, prefix, getGuildDataFn, saveData);
  if (command === "lb" || command === "leaderboard") return lbCommand.execute(message, args, prefix, getGuildDataFn, saveData);
  if (command === "shop" || command === "store" || command === "marketplace") return shopCommand.execute(message, args, prefix, getGuildDataFn, saveData);
  if (command === "commandinfo" || command === "cmdinfo" || command === "guide") return commandInfoModule.execute(message, args, prefix, getGuildDataFn, saveData);
  if (command === "poll" || command === "vote" || command === "voting") return pollCommand.execute(message, args, prefix, getGuildDataFn, saveData);
  if (command === "ship") return handleShipCommand(message, args);

  if (command === "daily") {
    const userId = message.author.id;
    data.economy = data.economy || {};
    const u = data.economy[userId] || { balance: 0, coins: 0, lastDaily: 0 };
    const cd = 24 * 60 * 60 * 1000;
    const left = cd - (Date.now() - (u.lastDaily || 0));
    if (left > 0) return message.reply(`⏱️ Try again in **${Math.floor(left / 3600000)}h ${Math.floor((left % 3600000) / 60000)}m**.`);
    const married = Boolean(data.marriages && Object.values(data.marriages).some((m) => m.partners?.includes(userId)));
    const amt = married ? 1.0 : 0.5;
    u.balance += amt;
    u.coins = (u.coins || 0) + amt;
    u.lastDaily = Date.now();
    data.economy[userId] = u;
    saveData();
    return message.reply(`🎁 Claimed **${amt} DON**!${married ? " 💍 Marriage bonus active!" : ""}`);
  }

  if (command === "8ball") {
    const q = args.join(" ");
    if (!q) return message.reply("🔮 Ask a question!");
    const pool = ["🎱 It is certain.", "🎱 Yes.", "🎱 Ask again later.", "🎱 Don't count on it.", "🎱 No."];
    return message.reply(`🔮 **${q}**\n${pool[Math.floor(Math.random() * pool.length)]}`);
  }
  if (command === "coinflip") return message.reply(`🪙 **${Math.random() < 0.5 ? "Heads!" : "Tails!"}**`);
  if (command === "roll") {
    const max = Math.max(1, parseInt(args[0], 10) || 100);
    return message.reply(`🎲 Rolled **${Math.floor(Math.random() * max) + 1}** (1-${max})`);
  }
  if (command === "rps") {
    const c = args[0]?.toLowerCase();
    if (!["rock", "paper", "scissors"].includes(c)) return message.reply("✂️ Choose `rock`, `paper`, or `scissors`.");
    const b = ["rock", "paper", "scissors"][Math.floor(Math.random() * 3)];
    return message.reply(`🎮 You: **${c}**, Bot: **${b}**.`);
  }

  if (["marry", "divorce", "marriage", "marriages"].includes(command)) return marriageCommand.execute(message, [command, ...args], prefix, getGuildDataFn, saveData);
  if (["adopt", "disown", "family", "children", "parents"].includes(command)) return adoptionCommand.execute(message, [command, ...args], prefix, getGuildDataFn, saveData);
  if (command === "ar" || command === "autoresponder" || command === "autoresp") return arCommand.execute(message, args, prefix, getGuildDataFn, saveData);

  if (data.customCommands?.[command]) {
    const custom = data.customCommands[command];
    if (typeof custom === "object" && custom.ai) {
      const ai = await generateAiReply(message, message.content).catch(() => null);
      return message.channel.send(ai || "AI unavailable.");
    }
    if (typeof custom === "object" && custom.embeds?.length) return message.channel.send({ embeds: custom.embeds });
    return message.channel.send({ content: typeof custom === "string" ? custom : custom.response || "No response set.", allowedMentions: { parse: [] } });
  }

  if (command === "roleicon") return roleIconCommand.execute(message, args);
  if (command === "bday" || command === "birthday") {
    const funCh = getGuildModConfig(message.guild.id).funChannelId;
    if (funCh && message.channel.id !== funCh && !canManageGuild(message)) {
      const r = await message.reply(`❌ Use birthday commands in <#${funCh}>!`);
      deleteAfter(r, 5000);
      deleteAfter(message, 5000);
      return true;
    }
    return handleBirthdayCommand(message, args, prefix, getGuildDataFn, saveData);
  }
  if (command === "tz" || command === "timezone") return require("./commands/tz.js").execute(message, args, client, getGuildDataFn, saveData);
  if (command === "timer") return handleTimerCommand(message, args);
  if (command === "slowmode") return handleChannelToolsCommand(message, args, prefix, command, canManageGuild);
  if (command === "afk") return handleAfkCommand(message, args, prefix, getGuildDataFn, saveData);
  if (command === "modlogs") return handleModLogsCommand(message, args, prefix, getGuildDataFn);
  if (command === "verify") return handleVerifyCommand(message, args, prefix, getGuildDataFn, saveData);
  if (command === "translate") return handleTranslateCommand(message, args);
  if (command === "role") return handleRoleCommand(message, args);
  if (command === "customcolor" || command === "color") return customColorCommand.execute(message);
  if (command === "staffguide" || command === "staffguidedit") return require("./commands/staffguide.js").execute(message, args);

  if (command === "ping") {
    const m = await message.reply("🏓 Pinging...").catch(() => null);
    return m ? m.edit(`🏓 Pong! \`${m.createdTimestamp - message.createdTimestamp}ms\` | API \`${Math.round(client.ws.ping)}ms\``).catch(() => null) : true;
  }
  if (command === "prefix") return message.reply(`Current prefix: \`${prefix}\``);
  if (command === "setprefix") {
    if (!canBanUsers(message)) return message.reply("❌ Admin+ only.");
    const np = args[0];
    if (!np || np.length > 3) return message.reply(`Usage: \`${prefix}setprefix ?\``);
    data.prefix = np;
    saveData();
    return message.reply(`✅ Prefix updated to \`${np}\``);
  }

  if (command === "bl" || command === "blacklist") {
    if (!canManageGuild(message)) return message.reply("❌ No permission.");
    const w = args.join(" ").trim().toLowerCase();
    if (!w) return message.reply(`Usage: \`${prefix}bl word\``);
    if (!data.words.includes(w)) { data.words.push(w); saveData(); }
    return message.reply(`🚫 Added \`${w}\` to blacklist.`);
  }
  if (command === "unbl" || command === "unblacklist") {
    if (!canManageGuild(message)) return message.reply("❌ No permission.");
    const w = args.join(" ").trim().toLowerCase();
    if (CORE_BLACKLIST.includes(w)) return message.reply("❌ Protected word.");
    data.words = data.words.filter((x) => x !== w);
    saveData();
    return message.reply(`✅ Removed \`${w}\`.`);
  }
  if (command === "words") {
    const all = [...new Set([...CORE_BLACKLIST, ...data.words])];
    return message.reply(all.map((w) => `\`${w}\``).join(", ").slice(0, 1950) || "None");
  }

  if (command === "snipe" || command === "snipes") {
    if (!data.snipeEnabled) return message.reply("❌ Snipe is disabled.");
    const list = data.snipes?.[message.channel.id] || [];
    if (!list.length) return message.reply("ℹ️ No deleted messages here.");
    if (command === "snipes") {
      return message.reply({ embeds: [new EmbedBuilder().setTitle(`📌 Snipes in #${message.channel.name}`).setColor(0x5865f2).setDescription(list.map((s, i) => `**${i + 1}.** <@${s.authorId}> • <t:${Math.floor(s.deletedAt / 1000)}:R>\n└ ${s.content}`).join("\n\n"))] });
    }
    const s = list[(parseInt(args[0], 10) || 1) - 1] || list[0];
    return message.reply({ embeds: [new EmbedBuilder().setTitle(`📌 Sniped in #${message.channel.name}`).setColor(0x5865f2).addFields({ name: "Author", value: `<@${s.authorId}>`, inline: true }, { name: "Content", value: s.content.slice(0, 1024) })] });
  }

  if (command === "help") {
    if (!canManageGuild(message)) {
      const r = await message.reply("❌ Staff only.");
      deleteAfter(r, 5000);
      deleteAfter(message, 5000);
      return true;
    }
    const pages = buildHelpPages(prefix, Object.keys(data.customCommands || {}).length);
    let page = 0;
    const row = (p) => new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId("help_home").setLabel("🏠 Overview").setStyle(ButtonStyle.Secondary).setDisabled(p === 0),
      new ButtonBuilder().setCustomId("help_mod").setLabel("🛡️ Moderation").setStyle(ButtonStyle.Danger).setDisabled(p === 1),
      new ButtonBuilder().setCustomId("help_security").setLabel("🔒 Security").setStyle(ButtonStyle.Primary).setDisabled(p === 2),
      new ButtonBuilder().setCustomId("help_utility").setLabel("⚙️ Utility").setStyle(ButtonStyle.Success).setDisabled(p === 3),
      new ButtonBuilder().setCustomId("help_fun").setLabel("🎮 Fun & Games").setStyle(ButtonStyle.Primary).setDisabled(p === 4)
    );
    const helpMsg = await message.reply({ embeds: [pages[0]], components: [row(0)] });
    const collector = helpMsg.createMessageComponentCollector({ filter: (i) => i.user.id === message.author.id, time: 90000 });
    collector.on("collect", (i) => {
      page = { help_home: 0, help_mod: 1, help_security: 2, help_utility: 3, help_fun: 4 }[i.customId] ?? 0;
      i.update({ embeds: [pages[page]], components: [row(page)] }).catch(() => null);
    });
    collector.on("end", () => helpMsg.edit({ components: [new ActionRowBuilder().addComponents(row(page).components.map((b) => ButtonBuilder.from(b).setDisabled(true)))] }).catch(() => null));
    return true;
  }

  return false;
}

async function processExpiredTempRoles(discordClient) {
  const now = Date.now();
  for (const [guildId, guildData] of Object.entries(store)) {
    if (!guildData.tempRoles?.length) continue;
    const kept = [];
    let changed = false;
    for (const r of guildData.tempRoles) {
      if (now < r.expiry) { kept.push(r); continue; }
      changed = true;
      const guild = await discordClient.guilds.fetch(guildId).catch(() => null);
      const member = guild && await guild.members.fetch(r.userId).catch(() => null);
      const role = guild && await guild.roles.fetch(r.roleId).catch(() => null);
      if (member && role && member.roles.cache.has(role.id)) await member.roles.remove(role, "Temp role expired").catch(() => null);
    }
    if (changed) { guildData.tempRoles = kept; saveData(); }
  }
}

async function processExpiredWarnings() {
  const now = Date.now();
  let changed = false;
  for (const [guildId, guildData] of Object.entries(store)) {
    if (!guildData.warnings) continue;
    for (const [userId, warns] of Object.entries(guildData.warnings)) {
      if (!Array.isArray(warns) || !warns.length) continue;
      const latest = warns.reduce((m, w) => Math.max(m, w?.date ? new Date(w.date).getTime() : 0), 0);
      if (latest && now - latest >= WARN_EXPIRY_MS) {
        guildData.warnings[userId] = [];
        changed = true;
        await sendModLog(new EmbedBuilder().setTitle("⏳ Warnings Expired").setColor(0x3b82f6).setDescription(`Cleared **${warns.length}** warnings for <@${userId}>.`).setTimestamp(), getGuildModConfig(guildId).logChannelId, undefined, guildId);
      }
    }
  }
  if (changed) saveData();
}

async function startBot() {
  client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.GuildMembers, GatewayIntentBits.MessageContent, GatewayIntentBits.DirectMessages],
    partials: [Partials.Channel]
  });

  botCore.setClient?.(client);
  client.on("guildCreate", (g) => { botCore.resetGuild?.(g.id); getGuildData(g.id); });
  client.on("messageDelete", (m) => { if (m?.guild && !m.author?.bot) saveSnipe(m); });

  client.once("clientReady", async () => {
    console.log(`✅ Logged in as ${client.user.tag}!`);
    await registerSlashCommands();
    initTempbanScheduler(client);
    initTimers(client);
    await processExpiredTempRoles(client);
    await processExpiredWarnings();
    await checkBirthdays(client, getGuildData, saveData).catch(console.error);
    setInterval(() => processExpiredTempRoles(client), 60000).unref?.();
    setInterval(() => processExpiredWarnings(), 3600000).unref?.();
    setInterval(() => checkBirthdays(client, getGuildData, saveData).catch(console.error), 3600000).unref?.();
  });

  client.on("interactionCreate", async (interaction) => {
    try {
      const guildId = interaction.guild?.id || null;
      const data = guildId ? getGuildData(guildId) : {};
      const modCfg = guildId ? getGuildModConfig(guildId) : { prefix: DEFAULT_PREFIX };
      const prefix = modCfg.prefix;

      if (interaction.isStringSelectMenu() && interaction.customId === "cmdinfo_select") {
        const cat = interaction.values[0];
        return interaction.update({ embeds: [commandInfoModule.getEmbedForCategory(cat, data, prefix)], components: commandInfoModule.getComponents(cat) }).catch(() => null);
      }
      if (interaction.isButton() && interaction.customId === "cmdinfo_reset") {
        return interaction.update({ embeds: [commandInfoModule.getEmbedForCategory("main", data, prefix)], components: commandInfoModule.getComponents("main") }).catch(() => null);
      }
      if (interaction.isButton() && interaction.customId.startsWith("cmdinfo_edit_")) {
        const cat = interaction.customId.replace("cmdinfo_edit_", "");
        if (cat === "main") return interaction.reply({ content: "⚠️ Select a category first.", ephemeral: true }).catch(() => null);
        const modal = new ModalBuilder().setCustomId(`cmdinfo_modal_${cat}`).setTitle(`Add to ${cat.toUpperCase()}`);
        modal.addComponents(
          new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("cmd_name").setLabel("Command").setStyle(TextInputStyle.Short).setRequired(true)),
          new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("cmd_desc").setLabel("Description").setStyle(TextInputStyle.Short).setRequired(true))
        );
        return interaction.showModal(modal).catch(() => null);
      }
      if (interaction.isModalSubmit() && interaction.customId.startsWith("cmdinfo_modal_") && guildId) {
        const cat = interaction.customId.replace("cmdinfo_modal_", "");
        await interaction.deferUpdate().catch(() => null);
        data.guideCommands = data.guideCommands || { mod: [], security: [], utility: [], auto: [], fun: [] };
        data.guideCommands[cat] = data.guideCommands[cat] || [];
        data.guideCommands[cat].push({ cmd: interaction.fields.getTextInputValue("cmd_name").replace(/^\?/, "").trim(), desc: interaction.fields.getTextInputValue("cmd_desc").trim() });
        saveData();
        return interaction.editReply({ embeds: [commandInfoModule.getEmbedForCategory(cat, data, prefix)], components: commandInfoModule.getComponents(cat) }).catch(() => null);
      }

      if (interaction.isModalSubmit() && interaction.customId.startsWith("modal_edit_warn_") && guildId) {
        const [, , , uid, wid] = interaction.customId.split("_");
        const w = getGuildData(guildId).warnings?.[uid]?.find((x) => String(x.id) === String(wid));
        if (!w) return interaction.reply({ content: "❌ Warning not found.", ephemeral: true });
        w.reason = interaction.fields.getTextInputValue("newReasonInput").trim() || "No reason";
        saveData();
        return interaction.reply({ content: `✅ Updated warning \`${wid}\`.`, ephemeral: true });
      }

      if (interaction.isButton() && interaction.customId === "open_appeal_modal") {
        const modal = new ModalBuilder().setCustomId("ban_appeal_modal_submit").setTitle("Formal Server Ban Appeal");
        modal.addComponents(
          new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("q1").setLabel("1. What happened?").setStyle(TextInputStyle.Paragraph).setRequired(true)),
          new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("q2").setLabel("2. Do you acknowledge the rule?").setStyle(TextInputStyle.Paragraph).setRequired(true)),
          new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("q3").setLabel("3. What will change?").setStyle(TextInputStyle.Paragraph).setRequired(true))
        );
        return interaction.showModal(modal);
      }
      if (interaction.isModalSubmit() && interaction.customId === "ban_appeal_modal_submit") {
        await interaction.reply({ content: "✅ Appeal submitted.", ephemeral: true });
        const embed = new EmbedBuilder().setTitle("📥 Ban Appeal").setColor(0x3b82f6).addFields(
          { name: "User", value: `${interaction.user.tag} (\`${interaction.user.id}\`)` },
          { name: "1", value: interaction.fields.getTextInputValue("q1").slice(0, 1000) },
          { name: "2", value: interaction.fields.getTextInputValue("q2").slice(0, 1000) },
          { name: "3", value: interaction.fields.getTextInputValue("q3").slice(0, 1000) }
        ).setTimestamp();
        return sendModLog(embed, guildId ? getGuildModConfig(guildId).logChannelId : FALLBACK_LOG_CHANNEL_ID, ADMIN_APPEAL_ROLE_ID ? `<@&${ADMIN_APPEAL_ROLE_ID}>` : undefined, guildId);
      }

      if (!interaction.isChatInputCommand()) return;

      if (interaction.commandName === "setup") {
        if (!interaction.guild) return interaction.reply({ content: "❌ Run `/setup` inside a server.", ephemeral: true });
        if (!interaction.member?.permissions?.has(PermissionFlagsBits.Administrator)) {
          return interaction.reply({ content: "❌ Only Administrators can run `/setup`.", ephemeral: true });
        }
        const g = getGuildData(interaction.guild.id);
        const bypassRole = interaction.options.getRole("bypass_role");
        const logChannel = interaction.options.getChannel("log_channel");
        const funChannel = interaction.options.getChannel("fun_channel");
        const blockInvites = interaction.options.getBoolean("block_invites");
        const blockAllLinks = interaction.options.getBoolean("block_all_links");
        const clearField = interaction.options.getString("clear");

        if (clearField === "bypass_role") g.moderation.bypassRoleId = "";
        if (clearField === "log_channel") g.moderation.logChannelId = "";
        if (clearField === "fun_channel") g.moderation.funChannelId = "";
        if (bypassRole) g.moderation.bypassRoleId = bypassRole.id;
        if (logChannel) g.moderation.logChannelId = logChannel.id;
        if (funChannel) g.moderation.funChannelId = funChannel.id;
        if (typeof blockInvites === "boolean") g.moderation.blockInvites = blockInvites;
        if (typeof blockAllLinks === "boolean") g.moderation.blockAllLinks = blockAllLinks;
        saveData();

        const embed = new EmbedBuilder()
          .setTitle("🛡️ Server Setup Updated")
          .setColor(0x5865f2)
          .addFields(
            { name: "Bypass Role", value: g.moderation.bypassRoleId ? `<@&${g.moderation.bypassRoleId}>` : "Not set", inline: true },
            { name: "Log Channel", value: g.moderation.logChannelId ? `<#${g.moderation.logChannelId}>` : "Not set", inline: true },
            { name: "Fun Channel", value: g.moderation.funChannelId ? `<#${g.moderation.funChannelId}>` : "Any channel", inline: true },
            { name: "Block Invites", value: g.moderation.blockInvites ? "Yes" : "No", inline: true },
            { name: "Block All Links", value: g.moderation.blockAllLinks ? "Yes" : "No", inline: true }
          )
          .setTimestamp();
        return interaction.reply({ embeds: [embed], ephemeral: true });
      }

      if (await botCore.handleCoreSlash(interaction)) return;
      if (interaction.commandName === "giveaway") return giveawayCommand.execute(interaction, getGuildData, saveData);
      if (interaction.commandName === "shop") return shopCommand.execute({ author: interaction.user, member: interaction.member, guild: interaction.guild, channel: interaction.channel, reply: (p) => interaction.reply(p) }, [], prefix, getGuildData, saveData, interaction);
      if (interaction.commandName === "8ball") return interaction.reply(`🔮 **${interaction.options.getString("question")}**\n🎱 Yes.`);
      if (interaction.commandName === "coinflip") return interaction.reply(`🪙 **${Math.random() < 0.5 ? "Heads!" : "Tails!"}**`);
      if (interaction.commandName === "roll") return interaction.reply(`🎲 **${Math.floor(Math.random() * Math.max(1, interaction.options.getInteger("max") || 100)) + 1}**`);
      if (interaction.commandName === "rps") return interaction.reply(`✂️ You picked **${interaction.options.getString("choice")}**.`);
      if (interaction.commandName === "ship") {
        const u1 = interaction.options.getUser("first") || interaction.user;
        const u2 = interaction.options.getUser("second");
        if (!u2 || u1.id === u2.id) return interaction.reply({ content: "❌ Pick two different users.", ephemeral: true });
        return interaction.reply(`💘 **${u1.username}** × **${u2.username}** — **${Number((BigInt(u1.id) + BigInt(u2.id)) % 101n)}%**`);
      }
      if (interaction.commandName === "daily") {
        const g = getGuildData(guildId || interaction.user.id);
        g.economy = g.economy || {};
        const u = g.economy[interaction.user.id] || { balance: 0, lastDaily: 0 };
        if (Date.now() - (u.lastDaily || 0) < 86400000) return interaction.reply({ content: "⏳ Already claimed today.", ephemeral: true });
        u.balance += 1; u.lastDaily = Date.now(); g.economy[interaction.user.id] = u; saveData();
        return interaction.reply(`🎉 Claimed **1 DON**! Balance: **${u.balance}**.`);
      }
      if (["marry", "divorce", "marriages", "adopt"].includes(interaction.commandName)) {
        await interaction.deferReply({ ephemeral: true }).catch(() => null);
        const target = interaction.options.getUser("user") || interaction.options.getUser("child");
        const ring = interaction.options.getString?.("ring");
        const fake = {
          content: `${prefix}${interaction.commandName} ${[target?.id, ring].filter(Boolean).join(" ")}`.trim(),
          author: interaction.user, member: interaction.member, guild: interaction.guild, channel: interaction.channel,
          mentions: { members: { first: () => (target ? interaction.guild?.members?.cache?.get(target.id) : null) }, users: { first: () => target || null } },
          reply: (p) => interaction.editReply(typeof p === "string" ? { content: p } : p),
          delete: async () => null
        };
        return handleCommands(fake);
      }
    } catch (err) {
      console.error("interactionCreate error:", err);
    }
  });

  client.on("messageCreate", async (message) => {
    try {
      if (message.author.bot || !message.content) return;

      if (!message.guild) {
        await message.channel.sendTyping().catch(() => null);
        const fetched = await message.channel.messages.fetch({ limit: 30 }).catch(() => null);
        const history = fetched ? Array.from(fetched.values()).reverse().map((m) => ({ role: m.author.id === client.user.id ? "assistant" : "user", content: `${m.author.username}: ${m.content}` })) : [];
        const reply = await generateAiReply(message, message.content, history, 0).catch(() => null);
        if (reply) await message.reply({ content: reply, allowedMentions: { parse: [], repliedUser: true } }).catch(() => null);
        return;
      }

      const data = getGuildData(message.guild.id);
      const modCfg = getGuildModConfig(message.guild.id);
      const prefix = modCfg.prefix;

      data.economy = data.economy || {};
      const econ = data.economy[message.author.id] || { balance: 0, coins: 0, lastDaily: 0, lastMessagePointTime: 0 };
      if (Date.now() - (econ.lastMessagePointTime || 0) > 45000 && message.content.trim().length > 3) {
        econ.lastMessagePointTime = Date.now();
        econ.balance += 0.25; econ.coins += 0.25;
        data.economy[message.author.id] = econ;
        saveData();
      }

      if (typeof botCore.processAfkMessage === "function") await botCore.processAfkMessage(message);
      if (await handleAfkMentionsAndReturn(message, prefix, getGuildData, saveData)) return;

      const protectedHit = containsBlacklistedWord(message.content, PROTECTED_BLACKLIST);
      if (protectedHit) { await message.delete().catch(() => null); await sendAutomodLog(message, protectedHit); return; }

      const isInvite = /(https?:\/\/)?(www\.)?(discord\.gg|discord\.com\/invite)\/\S+/i.test(message.content);
      const isExternalLink = /https?:\/\/\S+/i.test(message.content);
      if (!message.content.startsWith(prefix) && !hasBypassRole(message)) {
        const word = containsBlacklistedWord(message.content, [...CORE_BLACKLIST, ...data.words, ...data.blockedLinks]);
        if (word || (modCfg.blockInvites && isInvite) || (modCfg.blockAllLinks && isExternalLink)) {
          await message.delete().catch(() => null);
          await sendAutomodLog(message, word || (isInvite ? "discord_invite" : "blocked_link"));
          return;
        }
      }

      if (data.autoResponses) {
        const lower = message.content.toLowerCase();
        for (const [trigger, ar] of Object.entries(data.autoResponses)) {
          if (lower.includes(trigger)) {
            const payload = {};
            if (ar.text) payload.content = ar.text;
            if (ar.image) payload.embeds = [new EmbedBuilder().setColor(0xff69b4).setImage(ar.image)];
            if (payload.content || payload.embeds) await message.channel.send(payload).catch(() => null);
            break;
          }
        }
      }

      if (Array.isArray(data.countedChannels) && data.countedChannels.includes(message.channel.id)) {
        data.messageStats = data.messageStats || {};
        const d = new Date();
        const dateStr = d.toISOString().slice(0, 10);
        const monthStr = d.toISOString().slice(0, 7);
        const s = data.messageStats[message.author.id] || { total: 0, daily: { date: dateStr, count: 0 }, monthly: { month: monthStr, count: 0 } };
        if (s.daily.date !== dateStr) s.daily = { date: dateStr, count: 0 };
        if (s.monthly.month !== monthStr) s.monthly = { month: monthStr, count: 0 };
        s.total++; s.daily.count++; s.monthly.count++;
        data.messageStats[message.author.id] = s;
        saveData();
      }

      data.channelCounters[message.channel.id] = data.channelCounters[message.channel.id] || 0;
      data.currentPersonaIndex = data.currentPersonaIndex || 0;
      const lower = message.content.toLowerCase();
      const isAiCmd = lower.startsWith(`${prefix.toLowerCase()}ai`);
      const isMentioned = message.mentions.has(client.user.id) && !message.mentions.everyone;
      const isReplyToBot = Boolean(message.reference?.messageId && (await message.channel.messages.fetch(message.reference.messageId).catch(() => null))?.author?.id === client.user.id);

      if (!isAiCmd && !isReplyToBot && !message.content.startsWith(prefix)) {
        data.channelCounters[message.channel.id]++;
        if (data.channelCounters[message.channel.id] >= 50) {
          data.channelCounters[message.channel.id] = 0;
          data.currentPersonaIndex++;
          saveData();
        }
      }

      if (await handleCommands(message, getGuildData)) return;
      if (!isAiCmd && !isReplyToBot && !isMentioned) return;

      const prompt = isAiCmd ? message.content.slice(`${prefix}ai`.length).trim() : message.content.replace(new RegExp(`<@!?${client.user.id}>`, "g"), "").trim();
      if (!prompt) return;

      await message.channel.sendTyping().catch(() => null);
      const fetched = await message.channel.messages.fetch({ limit: 30 }).catch(() => null);
      const history = fetched ? Array.from(fetched.values()).reverse().map((m) => ({ role: m.author.id === client.user.id ? "assistant" : "user", content: `${m.author.username}: ${m.content}` })) : [];
      const reply = await generateAiReply(message, prompt, history, data.currentPersonaIndex).catch(() => null);
      if (reply) await message.reply({ content: reply, allowedMentions: { parse: [], repliedUser: true } }).catch(() => null);
    } catch (err) {
      console.error("messageCreate error:", err);
    }
  });

  await client.login(process.env.DISCORD_TOKEN);
}

module.exports = { startBot, getClient: () => client };
