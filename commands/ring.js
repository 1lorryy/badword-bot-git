const fs = require("fs");
const path = require("path");
const { SlashCommandBuilder, EmbedBuilder, MessageFlags } = require("discord.js");

const VOLUME_DIR = fs.existsSync("/data") ? "/data" : path.join(__dirname, "..");
const DAILY_FALLBACK_FILE =
  process.env.DAILY_DATA_FILE || path.join(VOLUME_DIR, "daily-fallback.json");
const DAILY_BACKUP_FILE = `${DAILY_FALLBACK_FILE}.bak`;

const CURRENCY_NAME = process.env.CURRENCY_NAME || "Coins";
const CURRENCY_ICON = process.env.CURRENCY_ICON || "🪙";
const BASE_REWARD = Number(process.env.DAILY_REWARD || 100);
const STREAK_BONUS = Number(process.env.DAILY_STREAK_BONUS || 25);
const MAX_STREAK = 7;
const COOLDOWN_MS = 24 * 60 * 60 * 1000;
const STREAK_RESET_MS = 48 * 60 * 60 * 1000;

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

function loadFallback() {
  return readJsonSafe(DAILY_FALLBACK_FILE) || readJsonSafe(DAILY_BACKUP_FILE) || {};
}

let fallbackStore = loadFallback();

function saveFallback() {
  try {
    const serialized = JSON.stringify(fallbackStore, null, 2);
    fs.mkdirSync(path.dirname(DAILY_FALLBACK_FILE), { recursive: true });
    const tmp = `${DAILY_FALLBACK_FILE}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, serialized, "utf8");
    fs.renameSync(tmp, DAILY_FALLBACK_FILE);

    try {
      const bakTmp = `${DAILY_BACKUP_FILE}.${process.pid}.tmp`;
      fs.writeFileSync(bakTmp, serialized, "utf8");
      fs.renameSync(bakTmp, DAILY_BACKUP_FILE);
    } catch {
      // Non-fatal backup failure
    }
  } catch (err) {
    console.error("[daily] Failed saving fallback:", err);
  }
}

function getGuildEconomy(guildId, getGuildData) {
  const key = String(guildId || "global_dm");
  let data = null;

  if (typeof getGuildData === "function") {
    try {
      data = getGuildData(key);
    } catch {
      data = null;
    }
  }

  if (!data || typeof data !== "object") {
    if (!fallbackStore[key]) fallbackStore[key] = { economy: {}, balances: {} };
    data = fallbackStore[key];
  }

  if (!data.economy || typeof data.economy !== "object") data.economy = {};
  if (!data.balances || typeof data.balances !== "object") data.balances = {};

  return data;
}

function persistGuildEconomy(guildId, data, saveData) {
  const key = String(guildId || "global_dm");

  if (typeof saveData === "function") {
    try {
      saveData(key, data);
    } catch (err) {
      console.error("[daily] saveData error:", err);
    }
  }

  fallbackStore[key] = {
    economy: data.economy,
    balances: data.balances
  };
  saveFallback();
}

function buildStreakBar(streak) {
  const clamped = Math.max(0, Math.min(MAX_STREAK, streak));
  return "🟩".repeat(clamped) + "⬛".repeat(MAX_STREAK - clamped);
}

module.exports = {
  name: "daily",
  aliases: ["claim", "ring"],
  description: "Claim your daily reward and build a streak bonus.",
  data: new SlashCommandBuilder()
    .setName("daily")
    .setDescription("Claim your daily reward and track your streak!"),

  async execute(messageOrInteraction, args, prefix, getGuildData, saveData, isSlash = false) {
    const guild = messageOrInteraction.guild;
    if (!guild) return;

    const user = isSlash ? messageOrInteraction.user : messageOrInteraction.author;
    const botName = messageOrInteraction.client?.user?.username || "Bot";
    const data = getGuildEconomy(guild.id, getGuildData);

    const fbEco = fallbackStore[guild.id]?.economy?.[user.id] || {};
    const fbBal = fallbackStore[guild.id]?.balances?.[user.id] || {};
    const eco = data.economy[user.id] || {};
    const legacyBal = data.balances[user.id] || {};

    const lastDaily = Math.max(
      Number(eco.lastDaily) || 0,
      Number(legacyBal.lastDaily) || 0,
      Number(fbEco.lastDaily) || 0,
      Number(fbBal.lastDaily) || 0
    );

    const currentBalance = Math.max(
      Number(eco.balance ?? eco.coins ?? 0) || 0,
      Number(legacyBal.don ?? legacyBal.balance ?? 0) || 0,
      Number(fbEco.balance ?? 0) || 0
    );

    let streak = Math.max(
      Number(eco.dailyStreak) || 0,
      Number(legacyBal.streak) || 0,
      Number(fbEco.dailyStreak) || 0
    );

    const now = Date.now();
    const nextClaimAt = lastDaily + COOLDOWN_MS;
    const timeLeft = nextClaimAt - now;

    if (timeLeft > 0) {
      const nextUnix = Math.floor(nextClaimAt / 1000);
      const cooldownEmbed = new EmbedBuilder()
        .setColor(0xfee75c)
        .setAuthor({
          name: `${user.username} • Daily Cooldown`,
          iconURL: user.displayAvatarURL({ size: 128 })
        })
        .setDescription(
          `⏳ Already claimed!\n` +
          `Next claim: <t:${nextUnix}:R> (<t:${nextUnix}:t>)`
        )
        .addFields(
          { name: "Streak", value: `${buildStreakBar(streak)} \`${streak}/${MAX_STREAK}\``, inline: false },
          { name: `${CURRENCY_ICON} Balance`, value: `\`${currentBalance.toFixed(2)} ${CURRENCY_NAME}\``, inline: true }
        )
        .setFooter({ text: botName });

      if (isSlash) {
        return messageOrInteraction.reply({
          embeds: [cooldownEmbed],
          flags: MessageFlags.Ephemeral
        });
      }
      return messageOrInteraction.reply({ embeds: [cooldownEmbed] });
    }

    // Streak continues if claimed within 48h, otherwise resets to 1
    if (lastDaily > 0 && now - lastDaily <= STREAK_RESET_MS) {
      streak = streak >= MAX_STREAK ? 1 : streak + 1;
    } else {
      streak = 1;
    }

    const bonus = (streak - 1) * STREAK_BONUS;
    const totalEarned = BASE_REWARD + bonus;
    const newBalance = Number((currentBalance + totalEarned).toFixed(2));
    const nextResetUnix = Math.floor((now + COOLDOWN_MS) / 1000);

    // Sync both modern economy and legacy balances stores
    data.economy[user.id] = {
      ...eco,
      balance: newBalance,
      coins: newBalance,
      lastDaily: now,
      dailyStreak: streak
    };
    data.balances[user.id] = {
      ...legacyBal,
      don: newBalance,
      balance: newBalance,
      lastDaily: now,
      streak
    };

    persistGuildEconomy(guild.id, data, saveData);

    const embed = new EmbedBuilder()
      .setColor(0x22c55e)
      .setAuthor({
        name: `${user.username} • Daily Claimed`,
        iconURL: user.displayAvatarURL({ size: 128 })
      })
      .setThumbnail(user.displayAvatarURL({ size: 256 }))
      .setDescription(
        `+${CURRENCY_ICON} **${totalEarned} ${CURRENCY_NAME}**` +
        (bonus > 0 ? ` (\`${BASE_REWARD}\` + \`${bonus}\` streak bonus)` : "")
      )
      .addFields(
        { name: `${CURRENCY_ICON} Balance`, value: `\`${newBalance.toFixed(2)} ${CURRENCY_NAME}\``, inline: true },
        { name: "⏰ Next Claim", value: `<t:${nextResetUnix}:R>`, inline: true },
        { name: `🔥 Streak (${streak}/${MAX_STREAK})`, value: buildStreakBar(streak), inline: false }
      )
      .setFooter({ text: `${botName} • Come back daily for +${STREAK_BONUS} bonus/day` })
      .setTimestamp();

    return messageOrInteraction.reply({ embeds: [embed] });
  }
};
