const { initTimers, handleTimerCommand } = require("./commands/timer.js");
const { handleChannelToolsCommand } = require("./commands/channelTools");
const { handlePurchaseCommand, handlePurchEditCommand } = require("./commands/buy");
const { handleAfkCommand, handleAfkMentionsAndReturn } = require("./commands/afk");
const { handleTranslateCommand } = require("./commands/translate");
const { handleAuctionCommand } = require("./commands/auction");
const { handleModLogsCommand } = require("./commands/modlogs");
const { generateAiReply } = require("./commands/aiReply");
const { checkBirthdays, handleBirthdayCommand } = require("./commands/birthday");
const { handleVerifyCommand } = require("./commands/verify");
const {
  handleModerationCommand,
  initTempbanScheduler
} = require("./commands/moderation.js");
const roleIconCommand = require("./commands/roleicon.js");
const roleCreateCommand = require("./commands/rolecreate.js");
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
const commandInfoCommand = require("./commands/commandinfo.js");
const otherRolesCommand = require("./commands/otherroles.js");
const reactionRolesCommand = require("./commands/reactionroles.js");
const botCore = require("./botCore.js");

const fs = require("fs");
const path = require("path");

const {
  Client,
  GatewayIntentBits,
  Partials,
  PermissionsBitField,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  SlashCommandBuilder,
  REST,
  Routes,
  InteractionContextType,
  ApplicationIntegrationType
} = require("discord.js");

const VOLUME_DIR = fs.existsSync("/data") ? "/data" : __dirname;
const DATA_FILE = process.env.DATA_FILE || path.join(VOLUME_DIR, "guild-data.json");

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
  "ass",
  "nigga",
  "nigger",
  "nga",
  "retard",
  "bitchass",
  "faggot",
  "fagot",
  "porn",
  "sex",
  "pussy",
  "boobs",
  "penis",
  "dick",
  "idgaf",
  "motherfuck",
  "motherfucker",
  "mf",
  "asshole",
  "cunt",
  "possay",
  "sexcam",
  "bubs"
];

const PROTECTED_BLACKLIST = [
  "nigga",
  "nigger",
  "nga",
  "retard",
  "faggot",
  "fagot",
  "tard"
];

let client;

function loadData() {
  try {
    if (!fs.existsSync(DATA_FILE)) return {};
    const parsed = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (err) {
    console.error("❌ Error reading data file:", err);
    return {};
  }
}

let store = loadData();

function saveData() {
  try {
    fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
    const tmpFile = `${DATA_FILE}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(store, null, 2), "utf8");
    fs.renameSync(tmpFile, DATA_FILE);
  } catch (err) {
    console.error("❌ Error writing auto-save to file:", err);
  }
}

function getGuildData(guildId) {
  if (!guildId) return {};
  if (!store[guildId]) {
    store[guildId] = {
      prefix: DEFAULT_PREFIX,
      words: [],
      blockedLinks: [],
      customCommands: {},
      warnings: {},
      cooldowns: {},
      modStats: {},
      purchaseLinks: {
        classes: [],
        ads6h: [],
        ads24h: [],
        extras: []
      },
      birthdays: {},
      afkUsers: {},
      channelCounters: {},
      snipeEnabled: true,
      snipes: {},
      tempRoles: []
    };
    saveData();
  }

  const guild = store[guildId];
  if (!Array.isArray(guild.words)) guild.words = [];
  if (!Array.isArray(guild.blockedLinks)) guild.blockedLinks = [];
  if (!guild.customCommands || typeof guild.customCommands !== "object") guild.customCommands = {};
  if (!guild.warnings || typeof guild.warnings !== "object") guild.warnings = {};
  if (!guild.cooldowns || typeof guild.cooldowns !== "object") guild.cooldowns = {};
  if (!guild.afkUsers || typeof guild.afkUsers !== "object") guild.afkUsers = {};
  if (!guild.channelCounters || typeof guild.channelCounters !== "object") guild.channelCounters = {};
  if (!guild.purchaseLinks || typeof guild.purchaseLinks !== "object") {
    guild.purchaseLinks = { classes: [], ads6h: [], ads24h: [], extras: [] };
  }
  for (const key of ["classes", "ads6h", "ads24h", "extras"]) {
    if (!Array.isArray(guild.purchaseLinks[key])) guild.purchaseLinks[key] = [];
  }
  if (!guild.modStats || typeof guild.modStats !== "object") guild.modStats = {};
  if (!guild.birthdays || typeof guild.birthdays !== "object") guild.birthdays = {};
  if (!guild.verification || typeof guild.verification !== "object") {
    guild.verification = {
      verifiedRole: null,
      unverifiedRole: null,
      trustedDays: 7,
      autoban: false,
      autokick: false,
      flagSuspiciousNames: true
    };
  }
  if (!Array.isArray(guild.tempRoles)) guild.tempRoles = [];
  if (!guild.prefix) guild.prefix = DEFAULT_PREFIX;

  return guild;
}

async function deleteAfter(msg, ms = 5000) {
  if (!msg) return;
  setTimeout(() => msg.delete().catch(() => null), ms);
}

function resolveLogChannelId(guildId) {
  const cfg = botCore?.getGuild?.(guildId);
  return cfg?.modLogChannelId || cfg?.logChannelId || FALLBACK_LOG_CHANNEL_ID || null;
}

function getFunChannelId(guildId) {
  const cfg = botCore?.getGuild?.(guildId);
  return cfg?.funChannelId || cfg?.commandsChannelId || null;
}

function canManageGuild(message) {
  if (!message.member) return false;
  return (
    botCore.isGuildStaff(message.member) ||
    message.member.permissions.has(PermissionsBitField.Flags.ManageChannels)
  );
}

function canBanUsers(message) {
  if (!message.member) return false;
  return (
    message.member.id === botCore.BOT_OWNER_ID ||
    message.member.permissions.has(PermissionsBitField.Flags.Administrator) ||
    message.member.permissions.has(PermissionsBitField.Flags.BanMembers)
  );
}

function isStaffMember(member) {
  if (!member) return false;
  return botCore.isGuildStaff(member);
}

function hasBypassRole(message) {
  if (!BYPASS_ROLE_IDS.length) return false;
  return Boolean(message.member?.roles?.cache?.some((role) => BYPASS_ROLE_IDS.includes(role.id)));
}

function canUseFunCommand(message) {
  if (!message.guild) return true;
  if (isStaffMember(message.member) || canManageGuild(message)) return true;
  const funCh = getFunChannelId(message.guild.id);
  if (!funCh) return true; // Works in any channel unless configured via /setup funchannel
  return message.channel.id === funCh;
}

async function findTargetMember(message, args) {
  const mention = message.mentions?.members?.first();
  if (mention) return mention;

  const rawInput = Array.isArray(args) ? args[0] : args;
  if (!rawInput || !message.guild) return null;

  const clean = String(rawInput).replace(/[<@!>]/g, "").trim();
  if (!clean) return null;

  const byId = await message.guild.members.fetch(clean).catch(() => null);
  if (byId) return byId;

  const search = clean.toLowerCase();
  return (
    message.guild.members.cache.find(
      (m) =>
        m.user.username.toLowerCase() === search ||
        m.displayName.toLowerCase() === search ||
        m.user.tag.toLowerCase() === search ||
        m.user.username.toLowerCase().includes(search) ||
        m.displayName.toLowerCase().includes(search)
    ) || null
  );
}

function parseDuration(input) {
  if (!input) return null;
  const match = String(input)
    .trim()
    .toLowerCase()
    .match(/^(\d+)(s|sec|m|min|h|hr|d|day|days|w|wk|week|weeks)$/);

  if (!match) return null;
  const amount = Number.parseInt(match[1], 10);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const unit = match[2];

  if (["s", "sec"].includes(unit)) return amount * 1000;
  if (["m", "min"].includes(unit)) return amount * 60 * 1000;
  if (["h", "hr"].includes(unit)) return amount * 60 * 60 * 1000;
  if (["d", "day", "days"].includes(unit)) return amount * 24 * 60 * 60 * 1000;
  if (["w", "wk", "week", "weeks"].includes(unit)) return amount * 7 * 24 * 60 * 60 * 1000;

  return null;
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
    const regex = new RegExp(`(^|[^a-z0-9])${letters}([^a-z0-9]|$)`, "i");
    if (regex.test(text)) return word;
  }

  const link = BLOCKED_LINKS.find((l) => text.includes(l));
  return link || null;
}

async function sendAutomodLog(message, word) {
  const logChannelId = resolveLogChannelId(message.guild?.id);
  if (!logChannelId) return;

  const log = await message.guild.channels.fetch(logChannelId).catch(() => null);
  if (!log || !log.isTextBased()) return;

  const embed = new EmbedBuilder()
    .setTitle("🚫 Blacklisted Message Deleted")
    .setColor(0xef4444)
    .addFields(
      { name: "User", value: `${message.author.tag}`, inline: true },
      { name: "Channel", value: `${message.channel}`, inline: true },
      { name: "Matched", value: `\`${word}\``, inline: true },
      { name: "Message", value: message.content.slice(0, 1000) || "*Empty*", inline: false }
    )
    .setTimestamp();

  await log.send({ embeds: [embed] }).catch(() => null);
}

async function sendModLog(embed, targetChannelId = null, content = undefined, guildId = null) {
  const channelId = targetChannelId || resolveLogChannelId(guildId);
  if (!channelId) return;

  const log = await client.channels.fetch(channelId).catch(() => null);
  if (!log || !log.isTextBased()) return;

  await log.send({ content, embeds: [embed] }).catch(() => null);
}

const globalContexts = [
  InteractionContextType.Guild,
  InteractionContextType.BotDM,
  InteractionContextType.PrivateChannel
];

const globalIntegrationTypes = [
  ApplicationIntegrationType.GuildInstall,
  ApplicationIntegrationType.UserInstall
];

async function registerSlashCommands() {
  const extraCommands = [
    new SlashCommandBuilder()
      .setName("ping")
      .setDescription("Check latency")
      .setContexts(globalContexts)
      .setIntegrationTypes(globalIntegrationTypes),

    new SlashCommandBuilder()
      .setName("daily")
      .setDescription("Claim your daily reward")
      .setContexts(globalContexts)
      .setIntegrationTypes(globalIntegrationTypes),

    new SlashCommandBuilder()
      .setName("status")
      .setDescription("Check system health")
      .setContexts(globalContexts)
      .setIntegrationTypes(globalIntegrationTypes),

    new SlashCommandBuilder()
      .setName("snipe")
      .setDescription("View deleted messages")
      .setContexts(InteractionContextType.Guild)
      .setIntegrationTypes(ApplicationIntegrationType.GuildInstall),

    new SlashCommandBuilder()
      .setName("shop")
      .setDescription("Browse the shop and view item details")
      .setContexts(globalContexts)
      .setIntegrationTypes(globalIntegrationTypes),

    new SlashCommandBuilder()
      .setName("marry")
      .setDescription("Propose to another user with a ring")
      .addUserOption((opt) => opt.setName("user").setDescription("User to marry").setRequired(true))
      .addStringOption((opt) =>
        opt
          .setName("ring")
          .setDescription("Ring type to offer")
          .setRequired(false)
          .addChoices(
            { name: "🪵 Wooden Ring", value: "wood" },
            { name: "🍟 Onion Ring", value: "onion" },
            { name: "💻 Code Band", value: "code" },
            { name: "🚽 Meme Ring", value: "skibidi" },
            { name: "✨ Glow Ring", value: "glow" },
            { name: "🌌 Supernova Ring", value: "supernova" }
          )
      )
      .setContexts(globalContexts)
      .setIntegrationTypes(globalIntegrationTypes),

    new SlashCommandBuilder()
      .setName("divorce")
      .setDescription("Divorce your current spouse")
      .setContexts(globalContexts)
      .setIntegrationTypes(globalIntegrationTypes),

    new SlashCommandBuilder()
      .setName("marriages")
      .setDescription("View active marriages")
      .addUserOption((opt) => opt.setName("user").setDescription("Target user").setRequired(false))
      .setContexts(globalContexts)
      .setIntegrationTypes(globalIntegrationTypes),

    new SlashCommandBuilder()
      .setName("adopt")
      .setDescription("Adopt or manage family members")
      .addUserOption((opt) => opt.setName("child").setDescription("User to adopt").setRequired(false))
      .setContexts(globalContexts)
      .setIntegrationTypes(globalIntegrationTypes),

    new SlashCommandBuilder()
      .setName("ship")
      .setDescription("Calculate compatibility between two users")
      .addUserOption((opt) => opt.setName("first").setDescription("First user").setRequired(true))
      .addUserOption((opt) => opt.setName("second").setDescription("Second user").setRequired(false))
      .setContexts(globalContexts)
      .setIntegrationTypes(globalIntegrationTypes),

    new SlashCommandBuilder()
      .setName("8ball")
      .setDescription("Ask the magic 8-ball a question")
      .addStringOption((opt) => opt.setName("question").setDescription("Your question").setRequired(true))
      .setContexts(globalContexts)
      .setIntegrationTypes(globalIntegrationTypes),

    new SlashCommandBuilder()
      .setName("coinflip")
      .setDescription("Flip a coin (Heads or Tails)")
      .setContexts(globalContexts)
      .setIntegrationTypes(globalIntegrationTypes),

    new SlashCommandBuilder()
      .setName("roll")
      .setDescription("Roll a random number (1-100 or custom max)")
      .addIntegerOption((opt) => opt.setName("max").setDescription("Maximum number").setRequired(false))
      .setContexts(globalContexts)
      .setIntegrationTypes(globalIntegrationTypes),

    new SlashCommandBuilder()
      .setName("rps")
      .setDescription("Play Rock, Paper, Scissors")
      .addStringOption((opt) =>
        opt
          .setName("choice")
          .setDescription("Your choice")
          .setRequired(true)
          .addChoices(
            { name: "🪨 Rock", value: "rock" },
            { name: "📄 Paper", value: "paper" },
            { name: "✂️ Scissors", value: "scissors" }
          )
      )
      .setContexts(globalContexts)
      .setIntegrationTypes(globalIntegrationTypes),

    new SlashCommandBuilder()
      .setName("giveaway")
      .setDescription("Host or manage a server giveaway")
      .setContexts(InteractionContextType.Guild)
      .setIntegrationTypes(ApplicationIntegrationType.GuildInstall)
  ];

  const mergedMap = new Map();
  for (const cmd of [...botCore.coreSlashCommands, ...extraCommands]) {
    mergedMap.set(cmd.name, cmd.toJSON());
  }
  const commands = Array.from(mergedMap.values());

  const rest = new REST({ version: "10" }).setToken(process.env.DISCORD_TOKEN);

  try {
    console.log("🔄 Registering slash commands...");
    await rest.put(Routes.applicationCommands(client.user.id), { body: commands });
    console.log(`✅ Registered ${commands.length} slash commands.`);
  } catch (error) {
    console.error("❌ Failed to register slash commands:", error);
  }
}

function saveSnipe(message) {
  const data = getGuildData(message.guild.id);
  if (!data.snipeEnabled) return;
  if (!data.snipes) data.snipes = {};
  if (!data.snipes[message.channel.id]) data.snipes[message.channel.id] = [];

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

async function handleShipCommand(message, args, prefix) {
  let user1;
  let user2;
  const mentions = message.mentions.users.first(2);

  if (mentions && mentions.length >= 2) {
    [user1, user2] = mentions;
  } else if (mentions && mentions.length === 1) {
    user1 = message.author;
    user2 = mentions[0];
  } else if (args.length >= 2) {
    const m1 = await findTargetMember(message, [args[0]]);
    const m2 = await findTargetMember(message, [args[1]]);
    user1 = m1 ? m1.user : message.author;
    user2 = m2 ? m2.user : null;
  } else if (args.length === 1) {
    const m1 = await findTargetMember(message, [args[0]]);
    user1 = message.author;
    user2 = m1 ? m1.user : null;
  }

  if (!user1 || !user2) {
    return message.reply(`❌ Mention someone to ship! Example: \`${prefix}ship @user\``);
  }

  if (user1.id === user2.id) {
    return message.reply("❌ You can't ship someone with themselves!");
  }

  const id1 = BigInt(user1.id);
  const id2 = BigInt(user2.id);
  const combinedIds = id1 > id2 ? id1 + id2 : id2 + id1;
  const percentage = Number(combinedIds % 101n);

  const totalBlocks = 6;
  const filled = Math.round((percentage / 100) * totalBlocks);
  const bar = "💖".repeat(filled) + "🖤".repeat(totalBlocks - filled);

  let comment = "👀 **Cute combo!** There's definitely a spark here.";
  let color = 0xff69b4;
  if (percentage >= 85) {
    comment = "✨ **Soulmates!** Get married already! 💍";
    color = 0xff1493;
  } else if (percentage < 25) {
    comment = "💀 **Low Chemistry.** Better stick to friendship!";
    color = 0x2f3136;
  }

  const shipEmbed = new EmbedBuilder()
    .setColor(color)
    .setAuthor({ name: "💘 Compatibility Check" })
    .setDescription(
      `**${user1.username}**  ×  **${user2.username}**\n` +
      `**${percentage}%** \`${bar}\`\n\n` +
      `${comment}`
    )
    .setFooter({
      text: `Shipped by ${message.author.username}`,
      iconURL: message.author.displayAvatarURL({ dynamic: true })
    });

  return message.channel.send({ embeds: [shipEmbed] });
}

async function handleCommands(message, getGuildDataFn) {
  if (await botCore.handleCorePrefix(message, client)) return true;

  const data = getGuildDataFn(message.guild.id);
  const coreCfg = botCore.getGuild(message.guild.id);
  const prefix = coreCfg?.prefix || data.prefix || DEFAULT_PREFIX;
  if (!message.content.startsWith(prefix)) return false;

  const args = message.content.slice(prefix.length).trim().split(/\s+/);
  const command = (args.shift() || "").toLowerCase();
  if (!command) return true;

  const funCommandsList = [
    "ship", "shop", "store", "marketplace", "8ball", "coinflip", "flip",
    "roll", "rps", "marry", "divorce", "marriage", "marriages",
    "adopt", "disown", "family", "children", "parents", "daily",
    "poll", "vote", "voting",
    "crates", "crate", "pets", "inventory", "trade", "msg", "messages",
    "sell", "sellpet", "lb", "leaderboard"
  ];

  if (funCommandsList.includes(command) && !canUseFunCommand(message)) {
    const funCh = getFunChannelId(message.guild.id);
    const reply = await message.reply(`❌ You can only use fun and mini-game commands inside <#${funCh}>!`);
    deleteAfter(reply, 5000);
    deleteAfter(message, 5000);
    return true;
  }

  // Delegate all core moderation (including restart-safe tempban) to commands/moderation.js
  if (["warn", "warnings", "cases", "unwarn", "mute", "timeout", "unmute", "kick", "ban", "tempban", "tempbans", "unban"].includes(command)) {
    const sendTempReply = async (msg, text) => {
      const r = await msg.reply(text).catch(() => null);
      deleteAfter(r, 6000);
      return r;
    };
    const sendReply = (msg, text) => msg.reply(text).catch(() => null);
    return handleModerationCommand(message, args, command, prefix, canManageGuild, sendTempReply, sendReply);
  }

  if (command === "reactionroles" || command === "rr") {
    return reactionRolesCommand.execute(message, args, prefix);
  }

  if ([
    "crates", "crate", "pets", "inventory", "inv", "sell", "sellpet",
    "sellall", "sell-all", "fuse", "upgrade", "gamble", "lock", "unlock",
    "index", "dex", "pokedex"
  ].includes(command)) {
    return cratesCommand.execute(message, args, prefix, getGuildDataFn, saveData);
  }

  if (command === "trade") {
    return tradeCommand.execute(message, args, prefix, getGuildDataFn, saveData);
  }

  if (command === "msg" || command === "messages") {
    return msgCommand.execute(message, args, prefix, getGuildDataFn, saveData);
  }

  if (command === "daily") {
    const userId = message.author.id;
    if (!data.economy) data.economy = {};
    if (!data.economy[userId]) {
      data.economy[userId] = { balance: 0, coins: 0, lastDaily: 0 };
    }

    const userData = data.economy[userId];
    const cooldownTime = 24 * 60 * 60 * 1000;
    const now = Date.now();
    const timeLeft = cooldownTime - (now - (userData.lastDaily || 0));

    if (timeLeft > 0) {
      const hours = Math.floor(timeLeft / (1000 * 60 * 60));
      const minutes = Math.floor((timeLeft % (1000 * 60 * 60)) / (1000 * 60));
      return message.reply(`⏱️ You have already claimed your daily reward! Come back in **${hours}h ${minutes}m**.`);
    }

    let isMarried = false;
    let ringType = "None";
    let rewardAmount = 0.5;

    if (data.marriages) {
      for (const marriage of Object.values(data.marriages)) {
        if (marriage.partners && marriage.partners.includes(userId)) {
          isMarried = true;
          ringType = marriage.ring || "Standard Ring";
          rewardAmount = 1.0;
          break;
        }
      }
    }

    userData.balance = (userData.balance || 0) + rewardAmount;
    userData.coins = (userData.coins || 0) + rewardAmount;
    userData.lastDaily = now;
    saveData();

    const embed = new EmbedBuilder()
      .setTitle("🎁 Daily Reward Claimed!")
      .setDescription(
        `You successfully collected your daily reward of **${rewardAmount} DON**!${
          isMarried ? `\n💍 *Marriage Bonus Active* (Ring: **${ringType}**) ✨` : ""
        }`
      )
      .setColor(0x57f287)
      .setTimestamp();

    return message.reply({ embeds: [embed] });
  }

  if (command === "shop" || command === "store" || command === "marketplace") {
    if (shopCommand && typeof shopCommand.execute === "function") {
      return shopCommand.execute(message, args, prefix, getGuildDataFn, saveData);
    }
  }

  if (command === "commandinfo" || command === "cmdinfo" || command === "guide") {
    return commandInfoCommand.execute(message, args, prefix, getGuildDataFn, saveData);
  }

  if (command === "lb" || command === "leaderboard") {
    return lbCommand.execute(message, args, prefix, getGuildDataFn, saveData);
  }

  if (command === "poll" || command === "vote" || command === "voting") {
    if (pollCommand && typeof pollCommand.execute === "function") {
      return pollCommand.execute(message, args, prefix, getGuildDataFn, saveData);
    }
  }

  if (command === "ship") {
    return handleShipCommand(message, args, prefix);
  }

  if (command === "8ball") {
    const question = args.join(" ");
    if (!question) return message.reply(`🔮 Please ask a question! Example: \`${prefix}8ball Will today go well?\``);
    const answers = [
      "🎱 It is certain.", "🎱 It is decidedly so.", "🎱 Without a doubt.",
      "🎱 Yes - definitely.", "🎱 Most likely.", "🎱 Outlook good.",
      "🎱 Reply hazy, try again.", "🎱 Ask again later.", "🎱 Don't count on it.",
      "🎱 My reply is no.", "🎱 Very doubtful."
    ];
    return message.reply(`🔮 **Question:** ${question}\n${answers[Math.floor(Math.random() * answers.length)]}`);
  }

  if (command === "coinflip" || command === "flip") {
    const result = Math.random() < 0.5 ? "🪙 Heads!" : "🪙 Tails!";
    return message.reply(`The coin landed on **${result}**`);
  }

  if (command === "roll") {
    let max = Number.parseInt(args[0], 10) || 100;
    if (max < 1) max = 100;
    const rolled = Math.floor(Math.random() * max) + 1;
    return message.reply(`🎲 You rolled a **${rolled}** (1-${max})`);
  }

  if (command === "rps") {
    const choices = ["rock", "paper", "scissors"];
    const userChoice = args[0]?.toLowerCase();
    if (!choices.includes(userChoice)) {
      return message.reply(`✂️ Please choose: \`rock\`, \`paper\`, or \`scissors\`. Example: \`${prefix}rps rock\``);
    }
    const botChoice = choices[Math.floor(Math.random() * choices.length)];
    const outcome =
      userChoice === botChoice
        ? "It's a tie! 🤝"
        : (userChoice === "rock" && botChoice === "scissors") ||
          (userChoice === "paper" && botChoice === "rock") ||
          (userChoice === "scissors" && botChoice === "paper")
        ? "You win! 🎉"
        : "I win! 😈";

    return message.reply(`🎮 You chose **${userChoice}**, I chose **${botChoice}**. ${outcome}`);
  }

  if (["marry", "divorce", "marriage", "marriages"].includes(command) && typeof marriageCommand?.execute === "function") {
    return marriageCommand.execute(message, [command, ...args], prefix, getGuildDataFn, saveData);
  }

  if (["adopt", "disown", "family", "children", "parents"].includes(command) && typeof adoptionCommand?.execute === "function") {
    return adoptionCommand.execute(message, [command, ...args], prefix, getGuildDataFn, saveData);
  }

  if (data.customCommands?.[command]) {
    const custom = data.customCommands[command];
    if (typeof custom === "object" && custom.ai === true) {
      const aiReply = await generateAiReply(message, message.content).catch(() => null);
      if (!aiReply) return message.reply("AI unavailable.");
      return message.channel.send(aiReply);
    }
    if (typeof custom === "object" && custom.embeds?.length > 0) {
      return message.channel.send({ embeds: custom.embeds });
    }
    if (typeof custom === "object" && custom.type === "embed") {
      const embed = new EmbedBuilder()
        .setTitle(custom.title || "Embed")
        .setDescription(custom.description || "")
        .setColor(custom.color ? Number.parseInt(custom.color.replace("#", ""), 16) : 0x5865f2);
      if (custom.url) embed.setURL(custom.url);
      return message.channel.send({ embeds: [embed] });
    }
    const response = typeof custom === "string" ? custom : custom.response || "No response set.";
    return message.channel.send({
      content: response,
      allowedMentions: custom.allowPings ? { parse: ["users", "roles"] } : { parse: [] }
    });
  }

  if (command === "roleicon") return roleIconCommand.execute(message, args);
  if (command === "rolecreate") return roleCreateCommand.execute(message, args);
  if (command === "otherroles") return otherRolesCommand.execute(message, args, prefix);

  if (command === "bday" || command === "birthday") {
    const funCh = getFunChannelId(message.guild.id);
    if (funCh && message.channel.id !== funCh && !canManageGuild(message)) {
      const reply = await message.reply(`❌ You can only use birthday commands inside <#${funCh}>!`);
      deleteAfter(reply, 5000);
      deleteAfter(message, 5000);
      return true;
    }
    return handleBirthdayCommand(message, args, prefix, getGuildDataFn, saveData);
  }

  if (command === "tz" || command === "timezone") {
    const tzCmd = require("./commands/tz.js");
    return tzCmd.execute(message, args, client, getGuildDataFn, saveData);
  }

  if (command === "timer") return handleTimerCommand(message, args);
  if (command === "slowmode") return handleChannelToolsCommand(message, args, prefix, command, canManageGuild);
  if (command === "purchase" || command === "buy") return handlePurchaseCommand(message);
  if (command === "purchedit" || command === "editpurch") return handlePurchEditCommand(message, args);
  if (command === "afk") return handleAfkCommand(message, args, prefix, getGuildDataFn, saveData);
  if (command === "auction") return handleAuctionCommand(message, args, prefix);
  if (command === "bid") return handleAuctionCommand(message, ["bid", ...args], prefix);
  if (command === "modlogs") return handleModLogsCommand(message, args, prefix, getGuildDataFn);
  if (command === "verify") return handleVerifyCommand(message, args, prefix, getGuildDataFn, saveData);
  if (command === "translate") return handleTranslateCommand(message, args);
  if (command === "prefix") return message.reply(`Current prefix: \`${prefix}\``);

  if (command === "setprefix") {
    if (!canManageGuild(message)) return message.reply("❌ Only staff/admins can change prefix.");
    const newPrefix = args[0];
    if (!newPrefix || newPrefix.length > 5) return message.reply(`Usage: \`${prefix}setprefix ?\``);
    data.prefix = newPrefix;
    botCore.updateGuild(message.guild.id, { prefix: newPrefix });
    saveData();
    return message.reply(`✅ Prefix updated to \`${newPrefix}\``);
  }

  if (command === "staffguide" || command === "staffguidedit") {
    const staffGuideCmd = require("./commands/staffguide.js");
    return staffGuideCmd.execute(message, args);
  }

  if (command === "customcolor" || command === "color") {
    return customColorCommand.execute(message);
  }

  if (command === "ping") {
    const msg = await message.reply("🏓 Pinging...").catch(() => null);
    if (!msg) return true;
    const latency = msg.createdTimestamp - message.createdTimestamp;
    const api = Math.round(client.ws.ping);
    return msg.edit(`🏓 Pong!\n📨 Message: \`${latency}ms\`\n🌐 API: \`${api}ms\``).catch(() => null);
  }

  if (command === "role") return handleRoleCommand(message, args);

  if (command === "snipe") {
    if (args[0]?.toLowerCase() === "on" || args[0]?.toLowerCase() === "off") {
      if (!canManageGuild(message)) return message.reply("❌ No permission.");
      data.snipeEnabled = args[0].toLowerCase() === "on";
      saveData();
      return message.reply(`✅ Snipe logging ${data.snipeEnabled ? "enabled" : "disabled"}.`);
    }
    if (!data.snipeEnabled) return message.reply("❌ Snipe is currently disabled.");
    const list = data.snipes?.[message.channel.id] || [];
    if (!list.length) return message.reply(`ℹ️ No deleted messages logged in <#${message.channel.id}>.`);
    const idx = Math.max(1, Number.parseInt(args[0], 10) || 1);
    const snipe = list[idx - 1];
    if (!snipe) return message.reply(`⚠️ Only ${list.length} deleted message(s) stored here.`);

    return message.reply({
      embeds: [
        new EmbedBuilder()
          .setTitle(`📌 Sniped Message #${idx} in #${message.channel.name}`)
          .setColor(0x5865f2)
          .addFields(
            { name: "Author", value: `<@${snipe.authorId}>`, inline: true },
            { name: "Deleted", value: `<t:${Math.floor(snipe.deletedAt / 1000)}:R>`, inline: true },
            { name: "Message Content", value: snipe.content.slice(0, 1024) }
          )
      ]
    });
  }

  return false;
}

async function processExpiredTempRoles(clientInstance) {
  const now = Date.now();
  for (const guildId in store) {
    const guildData = store[guildId];
    if (!Array.isArray(guildData?.tempRoles) || !guildData.tempRoles.length) continue;

    const remaining = [];
    let changed = false;

    for (const record of guildData.tempRoles) {
      if (now >= record.expiry) {
        changed = true;
        try {
          const guild = await clientInstance.guilds.fetch(guildId).catch(() => null);
          if (!guild) continue;
          const member = await guild.members.fetch(record.userId).catch(() => null);
          const role = await guild.roles.fetch(record.roleId).catch(() => null);
          if (member && role && member.roles.cache.has(role.id)) {
            await member.roles.remove(role, "Temporary role duration expired.");
          }
        } catch (err) {
          console.error("[TEMPROLE ERROR]:", err);
        }
      } else {
        remaining.push(record);
      }
    }

    if (changed) {
      store[guildId].tempRoles = remaining;
      saveData();
    }
  }
}

const WARN_EXPIRY_MS = 30 * 24 * 60 * 60 * 1000;

async function processExpiredWarnings(clientInstance) {
  const now = Date.now();
  for (const guildId in store) {
    const guildData = store[guildId];
    if (!guildData?.warnings || typeof guildData.warnings !== "object") continue;

    let changed = false;
    for (const [userId, userWarns] of Object.entries(guildData.warnings)) {
      if (!Array.isArray(userWarns) || !userWarns.length) continue;

      const latestTimestamp = userWarns.reduce((maxTs, w) => {
        const parsed = w?.date ? new Date(w.date).getTime() : 0;
        return Number.isFinite(parsed) && parsed > maxTs ? parsed : maxTs;
      }, 0);

      if (latestTimestamp && now - latestTimestamp >= WARN_EXPIRY_MS) {
        const clearedCount = userWarns.length;
        guildData.warnings[userId] = [];
        changed = true;

        const embed = new EmbedBuilder()
          .setTitle("⏳ Warnings Expired & Cleared")
          .setColor(0x3b82f6)
          .setDescription(`Cleared **${clearedCount}** warning(s) for <@${userId}> after **30 days**.`)
          .setTimestamp();

        await sendModLog(embed, null, undefined, guildId);
      }
    }

    if (changed) saveData();
  }
}

async function startBot() {
  client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.GuildMembers,
      GatewayIntentBits.MessageContent,
      GatewayIntentBits.DirectMessages
    ],
    partials: [Partials.Channel]
  });

  client.on("guildCreate", (guild) => {
    botCore.resetGuild(guild.id);
    getGuildData(guild.id);
    console.log(`✨ Initialized clean config for server: ${guild.name} (${guild.id})`);
  });

  client.on("messageDelete", (message) => {
    if (message?.guild && !message.author?.bot) saveSnipe(message);
  });

  client.once("clientReady", async () => {
    console.log(`✅ Logged in as ${client.user.tag}!`);
    await registerSlashCommands();

    initTempbanScheduler(client);

    processExpiredTempRoles(client);
    const tempRoleTimer = setInterval(() => processExpiredTempRoles(client), 60 * 1000);
    if (typeof tempRoleTimer.unref === "function") tempRoleTimer.unref();

    processExpiredWarnings(client).catch(console.error);
    const warnExpiryTimer = setInterval(() => processExpiredWarnings(client).catch(console.error), 60 * 60 * 1000);
    if (typeof warnExpiryTimer.unref === "function") warnExpiryTimer.unref();

    try {
      const { loadAfks } = require("./commands/afk.js");
      if (typeof loadAfks === "function") loadAfks(store || {});
    } catch (err) {
      console.error("Failed to load AFK memory layers:", err);
    }

    initTimers(client);
    const bdayTimer = setInterval(() => {
      checkBirthdays(client, getGuildData, saveData).catch(console.error);
    }, 60 * 60 * 1000);
    if (typeof bdayTimer.unref === "function") bdayTimer.unref();
    checkBirthdays(client, getGuildData, saveData).catch(console.error);
  });

  client.on("interactionCreate", async (interaction) => {
    try {
      const guildId = interaction.guild?.id || null;
      const data = guildId ? getGuildData(guildId) : {};
      const coreCfg = guildId ? botCore.getGuild(guildId) : null;
      const currentPrefix = coreCfg?.prefix || data.prefix || DEFAULT_PREFIX;

      if (interaction.isStringSelectMenu() && interaction.customId === "cmdinfo_select") {
        const selectedCategory = interaction.values[0];
        const embed = commandInfoCommand.getEmbedForCategory(selectedCategory, data, currentPrefix);
        const components = commandInfoCommand.getComponents(selectedCategory);
        await interaction.update({ embeds: [embed], components }).catch(() => null);
        return;
      }

      if (interaction.isButton() && interaction.customId === "cmdinfo_reset") {
        const embed = commandInfoCommand.getEmbedForCategory("main", data, currentPrefix);
        const components = commandInfoCommand.getComponents("main");
        await interaction.update({ embeds: [embed], components }).catch(() => null);
        return;
      }

      if (interaction.isButton() && interaction.customId === "open_appeal_modal") {
        const modal = new ModalBuilder()
          .setCustomId("ban_appeal_modal_submit")
          .setTitle("Formal Server Ban Appeal");

        const q1 = new TextInputBuilder()
          .setCustomId("appeal_reason_why")
          .setLabel("1. Describe the events leading up to your ban.")
          .setStyle(TextInputStyle.Paragraph)
          .setRequired(true);

        const q2 = new TextInputBuilder()
          .setCustomId("appeal_accountability")
          .setLabel("2. Do you acknowledge your rule violation?")
          .setStyle(TextInputStyle.Paragraph)
          .setRequired(true);

        const q3 = new TextInputBuilder()
          .setCustomId("appeal_future_plan")
          .setLabel("3. What will you do differently if unbanned?")
          .setStyle(TextInputStyle.Paragraph)
          .setRequired(true);

        modal.addComponents(
          new ActionRowBuilder().addComponents(q1),
          new ActionRowBuilder().addComponents(q2),
          new ActionRowBuilder().addComponents(q3)
        );
        return await interaction.showModal(modal);
      }

      if (interaction.isModalSubmit() && interaction.customId === "ban_appeal_modal_submit") {
        const answerEvents = interaction.fields.getTextInputValue("appeal_reason_why");
        const answerAccountability = interaction.fields.getTextInputValue("appeal_accountability");
        const answerPlan = interaction.fields.getTextInputValue("appeal_future_plan");

        await interaction.reply({
          content: "✅ Your formal ban appeal has been submitted successfully to the staff team for review!",
          flags: 64
        });

        const staffChannelId = resolveLogChannelId(guildId);
        if (staffChannelId) {
          const staffChannel = await interaction.client.channels.fetch(staffChannelId).catch(() => null);
          if (staffChannel && staffChannel.isTextBased()) {
            const appealReviewEmbed = new EmbedBuilder()
              .setTitle("📥 Formal Ban Appeal Received")
              .setColor(0x3b82f6)
              .addFields(
                { name: "👤 Appellant User", value: `${interaction.user.tag} (\`${interaction.user.id}\`)`, inline: false },
                { name: "📜 1. Incident Description", value: answerEvents.slice(0, 1000), inline: false },
                { name: "🧠 2. Accountability & Reflection", value: answerAccountability.slice(0, 1000), inline: false },
                { name: "🤝 3. Plan for Future Conduct", value: answerPlan.slice(0, 1000), inline: false }
              )
              .setTimestamp();
            await staffChannel.send({ embeds: [appealReviewEmbed] }).catch(() => null);
          }
        }
        return;
      }

      if (interaction.isChatInputCommand()) {
        if (await botCore.handleCoreSlash(interaction)) return;

        const funSlashCommands = ["8ball", "coinflip", "roll", "rps", "ship", "shop", "marry", "divorce", "marriages", "adopt", "daily"];
        const restrictedCh = getFunChannelId(guildId);
        if (funSlashCommands.includes(interaction.commandName) && restrictedCh && interaction.guild) {
          const isStaff = isStaffMember(interaction.member);
          if (!isStaff && interaction.channelId !== restrictedCh) {
            return await interaction.reply({
              content: `❌ You can only use fun commands inside <#${restrictedCh}>!`,
              flags: 64
            });
          }
        }

        if (interaction.commandName === "giveaway") {
          return giveawayCommand.execute(interaction, getGuildData, saveData);
        }

        if (interaction.commandName === "8ball") {
          const q = interaction.options.getString("question");
          const answers = [
            "🎱 It is certain.", "🎱 Without a doubt.", "🎱 Yes - definitely.",
            "🎱 Most likely.", "🎱 Reply hazy, try again.", "🎱 Ask again later.",
            "🎱 Don't count on it.", "🎱 My reply is no.", "🎱 Very doubtful."
          ];
          return await interaction.reply({ content: `🔮 **Question:** ${q}\n${answers[Math.floor(Math.random() * answers.length)]}` });
        }

        if (interaction.commandName === "coinflip") {
          return await interaction.reply({ content: `The coin landed on **${Math.random() < 0.5 ? "🪙 Heads!" : "🪙 Tails!"}**` });
        }

        if (interaction.commandName === "roll") {
          const max = Math.max(1, interaction.options.getInteger("max") || 100);
          return await interaction.reply({ content: `🎲 You rolled a **${Math.floor(Math.random() * max) + 1}** (1-${max})` });
        }

        if (interaction.commandName === "rps") {
          const userChoice = interaction.options.getString("choice");
          const choices = ["rock", "paper", "scissors"];
          const botChoice = choices[Math.floor(Math.random() * choices.length)];
          const outcome =
            userChoice === botChoice
              ? "It's a tie! 🤝"
              : (userChoice === "rock" && botChoice === "scissors") ||
                (userChoice === "paper" && botChoice === "rock") ||
                (userChoice === "scissors" && botChoice === "paper")
              ? "You win! 🎉"
              : "I win! 😈";
          return await interaction.reply({ content: `🎮 You chose **${userChoice}**, I chose **${botChoice}**. ${outcome}` });
        }

        if (interaction.commandName === "ship") {
          const user1 = interaction.options.getUser("first") || interaction.user;
          const user2 = interaction.options.getUser("second");
          if (!user2) return await interaction.reply({ content: "❌ Select a second user to ship!", flags: 64 });
          if (user1.id === user2.id) return await interaction.reply({ content: "❌ You can't ship someone with themselves!", flags: 64 });

          const id1 = BigInt(user1.id);
          const id2 = BigInt(user2.id);
          const percentage = Number(((id1 > id2 ? id1 + id2 : id2 + id1)) % 101n);
          const filled = Math.round((percentage / 100) * 6);
          const bar = "💖".repeat(filled) + "🖤".repeat(6 - filled);

          return await interaction.reply({
            embeds: [
              new EmbedBuilder()
                .setColor(0xff69b4)
                .setAuthor({ name: "💘 Compatibility Check" })
                .setDescription(`**${user1.username}** × **${user2.username}**\n**${percentage}%** \`${bar}\``)
            ]
          });
        }

        if (interaction.commandName === "daily") {
          const gData = getGuildData(guildId || interaction.user.id);
          if (!gData.economy) gData.economy = {};
          if (!gData.economy[interaction.user.id]) gData.economy[interaction.user.id] = { balance: 0, lastDaily: 0 };

          const userData = gData.economy[interaction.user.id];
          const cooldownTime = 24 * 60 * 60 * 1000;
          const now = Date.now();
          if (now - (userData.lastDaily || 0) < cooldownTime) {
            const left = cooldownTime - (now - userData.lastDaily);
            const h = Math.floor(left / 3600000);
            const m = Math.floor((left % 3600000) / 60000);
            return await interaction.reply({ content: `⏳ Already claimed! Come back in **${h}h ${m}m**.`, flags: 64 });
          }

          userData.balance = (userData.balance || 0) + 1;
          userData.lastDaily = now;
          saveData();
          return await interaction.reply({ content: `🎉 Claimed **1 DON**! Balance: **${userData.balance} DON**.` });
        }

        if (interaction.commandName === "shop" && typeof shopCommand?.execute === "function") {
          const fakeMessage = {
            author: interaction.user,
            member: interaction.member,
            guild: interaction.guild,
            channel: interaction.channel,
            reply: (payload) => interaction.reply(payload)
          };
          return shopCommand.execute(fakeMessage, [], currentPrefix, getGuildData, saveData, interaction);
        }

        if (["marry", "divorce", "marriages", "adopt"].includes(interaction.commandName)) {
          await interaction.deferReply({ flags: 64 }).catch(() => null);
          const targetUser =
            interaction.options.getUser("user") ||
            interaction.options.getUser("child") ||
            interaction.options.getUser("target") ||
            interaction.options.getUser("spouse");

          const cmdArgs = [];
          if (targetUser) cmdArgs.push(targetUser.id);
          const ringOpt = interaction.options.getString?.("ring");
          if (interaction.commandName === "marry" && ringOpt) cmdArgs.push(ringOpt);

          const fakeMessage = {
            content: `${currentPrefix}${interaction.commandName} ${cmdArgs.join(" ")}`.trim(),
            author: interaction.user,
            member: interaction.member,
            guild: interaction.guild,
            channel: interaction.channel,
            mentions: {
              members: { first: () => (targetUser ? interaction.guild?.members?.cache?.get(targetUser.id) : null) },
              users: { first: () => targetUser || null }
            },
            reply: async (payload) => {
              const body = typeof payload === "string" ? { content: payload } : payload;
              if (interaction.deferred || interaction.replied) return interaction.editReply(body);
              return interaction.reply({ ...body, flags: 64 });
            },
            delete: async () => null
          };

          return await handleCommands(fakeMessage, getGuildData);
        }
      }
    } catch (err) {
      console.error("Error handling interactionCreate event:", err);
    }
  });

  client.on("messageCreate", async (message) => {
    try {
      if (message.author.bot || !message.content) return;

      if (!message.guild) {
        await message.channel.sendTyping().catch(() => null);
        let dmHistory = [];
        try {
          const fetchedMsgs = await message.channel.messages.fetch({ limit: 50 });
          dmHistory = Array.from(fetchedMsgs.values())
            .reverse()
            .map((m) => ({
              role: m.author.id === client.user.id ? "assistant" : "user",
              content: `${m.author.username}: ${m.content}`
            }));
        } catch (err) {
          console.error("Failed to fetch DM history:", err);
        }

        const aiReply = await generateAiReply(message, message.content, dmHistory, 0).catch(() => null);
        if (aiReply) {
          return message.reply({
            content: aiReply,
            allowedMentions: { parse: [], repliedUser: true }
          });
        }
        return;
      }

      const data = getGuildData(message.guild.id);
      const coreCfg = botCore.getGuild(message.guild.id);
      const prefix = coreCfg?.prefix || data.prefix || DEFAULT_PREFIX;

      if (!data.economy) data.economy = {};
      const userId = message.author.id;
      if (!data.economy[userId]) {
        data.economy[userId] = { balance: 0, coins: 0, lastDaily: 0, lastMessagePointTime: 0 };
      }

      const userData = data.economy[userId];
      const now = Date.now();
      if (now - (userData.lastMessagePointTime || 0) > 45000 && message.content.trim().length > 3) {
        userData.lastMessagePointTime = now;
        userData.balance = (userData.balance || 0) + 0.25;
        userData.coins = (userData.coins || 0) + 0.25;
        saveData();
      }

      if (typeof botCore.processAfkMessage === "function") {
        await botCore.processAfkMessage(message);
      }
      if (typeof handleAfkMentionsAndReturn === "function") {
        const userReturned = await handleAfkMentionsAndReturn(message, prefix, getGuildData, saveData);
        if (userReturned) return;
      }

      const inviteBypassRoleId = coreCfg?.inviteBypassRoleId || process.env.INVITE_BYPASS_ROLE_ID || "";
      const hasBypassDiscordInvite = inviteBypassRoleId
        ? Boolean(message.member?.roles?.cache?.has(inviteBypassRoleId))
        : false;
      const discordInviteRegex = /(https?:\/\/)?(www\.)?(discord\.gg|discord\.com\/invite)\/\S+/i;
      const allowDiscordInvite = hasBypassDiscordInvite && discordInviteRegex.test(message.content);

      const protectedWord = containsBlacklistedWord(message.content, PROTECTED_BLACKLIST);
      if (protectedWord) {
        await message.delete().catch(() => null);
        await sendAutomodLog(message, protectedWord);
        return;
      }

      if (!message.content.startsWith(prefix) && !hasBypassRole(message) && !allowDiscordInvite) {
        const word = containsBlacklistedWord(message.content, [
          ...CORE_BLACKLIST,
          ...(data.words || []),
          ...(data.blockedLinks || [])
        ]);
        if (word) {
          await message.delete().catch(() => null);
          await sendAutomodLog(message, word);
          return;
        }
      }

      if (data.autoResponses && typeof data.autoResponses === "object") {
        const contentLower = message.content.toLowerCase();
        for (const [trigger, arData] of Object.entries(data.autoResponses)) {
          if (contentLower.includes(trigger)) {
            const payload = {};
            if (arData.text) payload.content = arData.text;
            if (arData.image) payload.embeds = [new EmbedBuilder().setColor(0xff69b4).setImage(arData.image)];
            if (payload.content || payload.embeds) {
              await message.channel.send(payload).catch(() => null);
            }
            break;
          }
        }
      }

      if (Array.isArray(data.countedChannels) && data.countedChannels.includes(message.channel.id)) {
        if (!data.messageStats) data.messageStats = {};
        const uid = message.author.id;
        const nowDate = new Date();
        const utcYear = nowDate.getUTCFullYear();
        const utcMonth = nowDate.getUTCMonth();
        const utcDate = nowDate.getUTCDate();
        const dateStr = `${utcYear}-${String(utcMonth + 1).padStart(2, "0")}-${String(utcDate).padStart(2, "0")}`;
        const monthStr = `${utcYear}-${String(utcMonth + 1).padStart(2, "0")}`;

        const d = new Date(Date.UTC(utcYear, utcMonth, utcDate));
        const day = d.getUTCDay();
        const diff = d.getUTCDate() - day + (day === 0 ? -6 : 1);
        const weekStr = new Date(d.setUTCDate(diff)).toISOString().split("T")[0];

        if (!data.messageStats[uid]) {
          data.messageStats[uid] = {
            total: 0,
            daily: { date: dateStr, count: 0 },
            weekly: { week: weekStr, count: 0 },
            monthly: { month: monthStr, count: 0 }
          };
        }

        const stats = data.messageStats[uid];
        if (stats.daily.date !== dateStr) { stats.daily.date = dateStr; stats.daily.count = 0; }
        if (stats.weekly.week !== weekStr) { stats.weekly.week = weekStr; stats.weekly.count = 0; }
        if (stats.monthly.month !== monthStr) { stats.monthly.month = monthStr; stats.monthly.count = 0; }

        stats.total++;
        stats.daily.count++;
        stats.weekly.count++;
        stats.monthly.count++;
        saveData();
      }

      const wasCommand = await handleCommands(message, getGuildData);
      if (wasCommand) return;

      const lowerContent = message.content.toLowerCase();
      const isAiCommand = lowerContent.startsWith(`${prefix.toLowerCase()}ai`);
      const isBotMentioned = message.mentions.has(client.user.id) && !message.mentions.everyone;
      let isReplyToBot = false;
      if (message.reference?.messageId) {
        const repliedMsg =
          message.channel.messages.cache.get(message.reference.messageId) ||
          (await message.channel.messages.fetch(message.reference.messageId).catch(() => null));
        if (repliedMsg && repliedMsg.author.id === client.user.id) isReplyToBot = true;
      }

      if (!isAiCommand && !isReplyToBot && !isBotMentioned) return;

      let triggerText = message.content;
      if (isAiCommand) {
        triggerText = message.content.slice(`${prefix}ai`.length).trim();
        if (!triggerText) return message.reply(`Usage: \`${prefix}ai [your question]\``);
      } else if (isBotMentioned) {
        triggerText = message.content.replace(new RegExp(`<@!?${client.user.id}>`, "g"), "").trim();
        if (!triggerText) return message.reply("Hey! How can I help you today?");
      }

      await message.channel.sendTyping().catch(() => null);
      let channelHistory = [];
      try {
        const fetchedMsgs = await message.channel.messages.fetch({ limit: 50 });
        channelHistory = Array.from(fetchedMsgs.values())
          .reverse()
          .map((m) => ({
            role: m.author.id === client.user.id ? "assistant" : "user",
            content: `${m.author.username}: ${m.content}`
          }));
      } catch (err) {
        console.error("Failed to fetch channel history:", err);
      }

      const aiReply = await generateAiReply(message, triggerText, channelHistory, 0).catch((err) => {
        console.error("AI reply error:", err);
        return null;
      });

      if (aiReply) {
        return await message.reply({
          content: aiReply,
          allowedMentions: { parse: [], repliedUser: true }
        });
      }
    } catch (err) {
      console.error("Error running inside messageCreate pipeline:", err);
    }
  });

  await client.login(process.env.DISCORD_TOKEN);
}

module.exports = { startBot };
