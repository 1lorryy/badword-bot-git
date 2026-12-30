const fs = require("fs");
const path = require("path");
const {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  PermissionsBitField,
  MessageFlags
} = require("discord.js");

const VOLUME_DIR = fs.existsSync("/data") ? "/data" : __dirname;
const MSG_FALLBACK_FILE =
  process.env.MSG_DATA_FILE || path.join(VOLUME_DIR, "msg-fallback.json");

const CURRENCY_NAME = process.env.CURRENCY_NAME || "Coins";
const CURRENCY_ICON = process.env.CURRENCY_ICON || "🪙";
const EXCHANGE_RATE = Number(process.env.MSG_EXCHANGE_RATE || 1.5); // 1 coin = 1.5 virtual R$
const MIN_EXCHANGE_RBX = Number(process.env.MSG_MIN_EXCHANGE_RBX || 200);
const MSG_REWARD_COOLDOWN_MS = 15_000;

const rewardCooldowns = new Map();

function loadFallback() {
  try {
    if (!fs.existsSync(MSG_FALLBACK_FILE)) return {};
    const raw = fs.readFileSync(MSG_FALLBACK_FILE, "utf8").trim();
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

let fallbackStore = loadFallback();

function saveFallback() {
  try {
    fs.mkdirSync(path.dirname(MSG_FALLBACK_FILE), { recursive: true });
    const tmp = `${MSG_FALLBACK_FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(fallbackStore, null, 2), "utf8");
    fs.renameSync(tmp, MSG_FALLBACK_FILE);
  } catch (err) {
    console.error("[msg] Failed saving fallback:", err);
  }
}

function getUtcKeys(now = new Date()) {
  const dayKey = now.toISOString().slice(0, 10); // YYYY-MM-DD
  const temp = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const dayNum = temp.getUTCDay() || 7;
  temp.setUTCDate(temp.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(temp.getUTCFullYear(), 0, 1));
  const weekNum = Math.ceil((((temp - yearStart) / 86_400_000) + 1) / 7);
  const weekKey = `${temp.getUTCFullYear()}-W${String(weekNum).padStart(2, "0")}`;
  const monthKey = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
  return { dayKey, weekKey, monthKey };
}

function getGuildStore(guildId, getGuildData) {
  const key = String(guildId || "global_dm");
  let data = typeof getGuildData === "function" ? getGuildData(key) : null;
  if (!data || typeof data !== "object") {
    if (!fallbackStore[key]) fallbackStore[key] = {};
    data = fallbackStore[key];
  }
  if (!Array.isArray(data.countedChannels)) data.countedChannels = [];
  if (!data.messageStats || typeof data.messageStats !== "object") data.messageStats = {};
  if (!data.economy || typeof data.economy !== "object") data.economy = {};
  if (!data.pets || typeof data.pets !== "object") data.pets = {};
  return data;
}

function persistGuildStore(guildId, data, saveData) {
  const key = String(guildId || "global_dm");
  if (typeof saveData === "function") {
    try {
      saveData(key, data);
    } catch (err) {
      console.error("[msg] saveData error:", err);
    }
  }
  fallbackStore[key] = {
    countedChannels: data.countedChannels,
    messageStats: data.messageStats,
    economy: data.economy,
    pets: data.pets
  };
  saveFallback();
}

function normalizeUserStats(rawStats, keys) {
  const s = rawStats && typeof rawStats === "object" ? rawStats : {};
  const daily = s.daily && typeof s.daily === "object" ? s.daily : { count: 0, key: keys.dayKey };
  const weekly = s.weekly && typeof s.weekly === "object" ? s.weekly : { count: 0, key: keys.weekKey };
  const monthly = s.monthly && typeof s.monthly === "object" ? s.monthly : { count: 0, key: keys.monthKey };

  if (daily.key && daily.key !== keys.dayKey) daily.count = 0;
  if (weekly.key && weekly.key !== keys.weekKey) weekly.count = 0;
  if (monthly.key && monthly.key !== keys.monthKey) monthly.count = 0;

  daily.key = keys.dayKey;
  weekly.key = keys.weekKey;
  monthly.key = keys.monthKey;

  return {
    total: Number(s.total) || 0,
    daily,
    weekly,
    monthly
  };
}

/**
 * Call from your messageCreate listener so counts stay continuous across restarts/redeploys.
 */
function trackMessage(message, getGuildData, saveData, rewardPerMsg = 0.5) {
  if (!message?.guild || !message?.author || message.author.bot) return false;
  if (message.content && /^[?!./]/.test(message.content.trim())) return false;

  const data = getGuildStore(message.guild.id, getGuildData);
  const tracked = data.countedChannels;

  // If channels are configured, only count those; if empty, count all channels
  if (Array.isArray(tracked) && tracked.length > 0 && !tracked.includes(message.channel.id)) {
    return false;
  }

  const keys = getUtcKeys(new Date());
  const userId = message.author.id;
  const stats = normalizeUserStats(data.messageStats[userId], keys);

  stats.total += 1;
  stats.daily.count += 1;
  stats.weekly.count += 1;
  stats.monthly.count += 1;
  data.messageStats[userId] = stats;

  const cdKey = `${message.guild.id}:${userId}`;
  const lastReward = rewardCooldowns.get(cdKey) || 0;
  if (rewardPerMsg > 0 && Date.now() - lastReward >= MSG_REWARD_COOLDOWN_MS) {
    rewardCooldowns.set(cdKey, Date.now());
    const eco = data.economy[userId] || { balance: 0, coins: 0, robux: 0 };
    const curBal = Number(eco.balance ?? eco.coins ?? 0) || 0;
    const nextBal = Number((curBal + rewardPerMsg).toFixed(2));
    eco.balance = nextBal;
    eco.coins = nextBal;
    data.economy[userId] = eco;
  }

  persistGuildStore(message.guild.id, data, saveData);
  return true;
}

function getBalance(eco) {
  const val = Number(eco?.balance ?? eco?.coins ?? 0);
  return Number.isFinite(val) ? val : 0;
}

function setBalance(eco, nextVal) {
  const clean = Math.max(0, Number(nextVal.toFixed(2)));
  eco.balance = clean;
  eco.coins = clean;
  return clean;
}

async function execute(message, args = [], prefix = "?", getGuildData, saveData) {
  if (!message?.guild) return;

  const botName = message.client?.user?.username || "Bot";
  const activePrefix = typeof prefix === "string" && prefix ? prefix : "?";
  const data = getGuildStore(message.guild.id, getGuildData);
  const sub = String(args[0] || "").toLowerCase();

  // 1. ADMIN CHANNEL TOGGLE
  if (sub === "channel") {
    if (!message.member?.permissions.has(PermissionsBitField.Flags.Administrator)) {
      return message.reply("❌ You need **Administrator** permissions to configure tracked channels.");
    }

    const action = String(args[1] || "").toLowerCase();
    const targetChannel = message.mentions?.channels?.first() || message.channel;

    if (action === "add") {
      if (data.countedChannels.includes(targetChannel.id)) {
        return message.reply(`❌ <#${targetChannel.id}> is already tracked.`);
      }
      data.countedChannels.push(targetChannel.id);
      persistGuildStore(message.guild.id, data, saveData);
      return message.reply(`✅ Added <#${targetChannel.id}> to tracked message channels.`);
    }

    if (action === "remove") {
      if (!data.countedChannels.includes(targetChannel.id)) {
        return message.reply(`❌ <#${targetChannel.id}> is not in the tracked list.`);
      }
      data.countedChannels = data.countedChannels.filter((id) => id !== targetChannel.id);
      persistGuildStore(message.guild.id, data, saveData);
      return message.reply(`✅ Removed <#${targetChannel.id}> from tracked channels.`);
    }

    if (action === "clear") {
      data.countedChannels = [];
      persistGuildStore(message.guild.id, data, saveData);
      return message.reply("✅ Cleared channel filter — tracking **all** channels in this server.");
    }

    const channelList = data.countedChannels.length
      ? data.countedChannels.map((id) => `<#${id}>`).join(", ")
      : "*All channels (no filter set)*";

    return message.reply(
      `📌 **Tracked Channels:** ${channelList}\n` +
      `Usage: \`${activePrefix}msg channel <add|remove|clear> [#channel]\``
    );
  }

  // 2. ADMIN BALANCE MANAGEMENT
  if (sub === "admin") {
    if (!message.member?.permissions.has(PermissionsBitField.Flags.Administrator)) {
      return message.reply("❌ You need **Administrator** permissions to manage balances.");
    }

    const action = String(args[1] || "").toLowerCase();
    const targetUser = message.mentions?.users?.first();
    const amount = Number.parseFloat(args[3]);

    if (!action || !targetUser || !Number.isFinite(amount)) {
      return message.reply(`❌ Usage: \`${activePrefix}msg admin <add|remove|set> @user <amount>\``);
    }

    const eco = data.economy[targetUser.id] || { balance: 0, coins: 0, robux: 0 };
    const current = getBalance(eco);

    if (action === "add") setBalance(eco, current + amount);
    else if (action === "remove") setBalance(eco, current - amount);
    else if (action === "set") setBalance(eco, amount);
    else return message.reply("❌ Use `add`, `remove`, or `set`.");

    data.economy[targetUser.id] = eco;
    persistGuildStore(message.guild.id, data, saveData);
    return message.reply(
      `✅ Updated ${targetUser}'s balance: \`${getBalance(eco).toFixed(2)} ${CURRENCY_NAME}\``
    );
  }

  // 3. CONVERT CALCULATOR
  if (sub === "convert") {
    const inputAmount = Number.parseFloat(args[1]);
    const eco = data.economy[message.author.id] || { balance: 0, coins: 0, robux: 0 };
    const bal = getBalance(eco);

    if (!Number.isFinite(inputAmount) || inputAmount <= 0) {
      return message.reply(
        `🧮 **${CURRENCY_NAME} ➔ Virtual R$ Calculator**\n` +
        `• Rate: \`1 ${CURRENCY_NAME} = ${EXCHANGE_RATE} R$\`\n` +
        `• Balance: \`${bal.toFixed(2)} ${CURRENCY_NAME}\` ➔ **${(bal * EXCHANGE_RATE).toFixed(1)} R$**\n` +
        `Usage: \`${activePrefix}msg convert <amount>\``
      );
    }

    return message.reply(
      `🧮 \`${inputAmount.toFixed(2)} ${CURRENCY_NAME}\` = **${(inputAmount * EXCHANGE_RATE).toFixed(1)} Virtual R$**`
    );
  }

  // 4. EXCHANGE TRANSACTION
  if (sub === "exchange") {
    const amount = Number.parseFloat(args[1]);
    const eco = data.economy[message.author.id] || { balance: 0, coins: 0, robux: 0 };
    const bal = getBalance(eco);

    if (!Number.isFinite(amount) || amount <= 0) {
      return message.reply(
        `❌ Usage: \`${activePrefix}msg exchange <amount>\` (Rate: \`1 ${CURRENCY_NAME} = ${EXCHANGE_RATE} R$\`)\n` +
        `Balance: \`${bal.toFixed(2)} ${CURRENCY_NAME}\` • Min payout: **${MIN_EXCHANGE_RBX} R$**`
      );
    }

    if (bal < amount) {
      return message.reply(`❌ Insufficient balance: \`${bal.toFixed(2)} ${CURRENCY_NAME}\`.`);
    }

    const robuxEarned = amount * EXCHANGE_RATE;
    if (robuxEarned < MIN_EXCHANGE_RBX) {
      return message.reply(
        `❌ Minimum exchange is **${MIN_EXCHANGE_RBX} R$** (requested \`${robuxEarned.toFixed(1)} R$\`).`
      );
    }

    setBalance(eco, bal - amount);
    eco.robux = Number(((Number(eco.robux) || 0) + robuxEarned).toFixed(1));
    data.economy[message.author.id] = eco;
    persistGuildStore(message.guild.id, data, saveData);

    return message.reply(
      `🎉 Exchanged **${amount.toFixed(2)} ${CURRENCY_NAME}** for **${robuxEarned.toFixed(1)} Virtual R$**!\n` +
      `💎 Virtual R$ Balance: \`${eco.robux.toFixed(1)} R$\``
    );
  }

  // STATS VIEW
  const now = new Date();
  const keys = getUtcKeys(now);
  const nextMidnight = Math.floor(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0) / 1000
  );
  const dayOfWeek = now.getUTCDay();
  const daysUntilMonday = (1 - dayOfWeek + 7) % 7 || 7;
  const nextMonday = Math.floor(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + daysUntilMonday, 0, 0, 0) / 1000
  );
  const nextMonth = Math.floor(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, 0, 0, 0) / 1000);

  const targetUser = message.mentions?.users?.first() || message.author;
  const stats = normalizeUserStats(data.messageStats[targetUser.id], keys);
  const eco = data.economy[targetUser.id] || { balance: 0, coins: 0, robux: 0 };
  const pets = Array.isArray(data.pets[targetUser.id]) ? data.pets[targetUser.id] : [];

  const page1 = new EmbedBuilder()
    .setTitle(`📊 ${targetUser.username} • Messages`)
    .setColor(0x2ecc71)
    .addFields(
      { name: "💬 Total Messages", value: `\`${stats.total.toLocaleString()}\``, inline: false },
      { name: "☀️ Daily (UTC)", value: `\`${stats.daily.count}\`\nResets <t:${nextMidnight}:R>`, inline: true },
      { name: "📆 Weekly (UTC)", value: `\`${stats.weekly.count}\`\nResets <t:${nextMonday}:R>`, inline: true },
      { name: "📅 Monthly (UTC)", value: `\`${stats.monthly.count}\`\nResets <t:${nextMonth}:R>`, inline: true }
    )
    .setFooter({ text: `${botName} • Page 1/2 • Continuous UTC Tracking` });

  const page2 = new EmbedBuilder()
    .setTitle(`📦 ${targetUser.username} • Economy & Exchange`)
    .setColor(0x5865f2)
    .addFields(
      { name: `${CURRENCY_ICON} Balance`, value: `\`${getBalance(eco).toFixed(2)} ${CURRENCY_NAME}\``, inline: true },
      { name: "💎 Virtual R$", value: `\`${(Number(eco.robux) || 0).toFixed(1)} R$\``, inline: true },
      { name: "🎒 Pets", value: `\`${pets.length}\``, inline: true },
      {
        name: "🔄 Commands",
        value: `\`${activePrefix}msg convert <amt>\` • \`${activePrefix}msg exchange <amt>\` (Min: **${MIN_EXCHANGE_RBX} R$**)`,
        inline: false
      }
    )
    .setFooter({ text: `${botName} • Page 2/2 • Economy` });

  const buildRow = (activePage, disabled = false) =>
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId("msg_p1")
        .setLabel("📊 Messages")
        .setStyle(activePage === 0 ? ButtonStyle.Primary : ButtonStyle.Secondary)
        .setDisabled(disabled || activePage === 0),
      new ButtonBuilder()
        .setCustomId("msg_p2")
        .setLabel("📦 Economy")
        .setStyle(activePage === 1 ? ButtonStyle.Primary : ButtonStyle.Secondary)
        .setDisabled(disabled || activePage === 1)
    );

  let currentPage = 0;
  const replyMsg = await message.reply({
    embeds: [page1],
    components: [buildRow(0, false)]
  });

  const collector = replyMsg.createMessageComponentCollector({
    componentType: ComponentType.Button,
    time: 60_000
  });

  collector.on("collect", async (i) => {
    if (i.user.id !== message.author.id) {
      return i.reply({
        content: "❌ Only the command author can switch pages.",
        flags: MessageFlags.Ephemeral
      });
    }
    currentPage = i.customId === "msg_p2" ? 1 : 0;
    await i.update({
      embeds: [currentPage === 0 ? page1 : page2],
      components: [buildRow(currentPage, false)]
    });
  });

  collector.on("end", () => {
    replyMsg.edit({ components: [buildRow(currentPage, true)] }).catch(() => null);
  });

  return replyMsg;
}

module.exports = {
  name: "msg",
  aliases: ["messages", "stats", "mstats"],
  description: "Continuous UTC message tracker with channel filters, economy stats, and exchange.",
  execute,
  trackMessage
};
