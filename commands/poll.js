const fs = require("fs");
const path = require("path");
const {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  PermissionsBitField
} = require("discord.js");

const VOLUME_DIR = fs.existsSync("/data") ? "/data" : path.join(__dirname, "..");
const POLLS_FALLBACK_FILE =
  process.env.POLLS_DATA_FILE || path.join(VOLUME_DIR, "polls-fallback.json");
const POLLS_BACKUP_FILE = `${POLLS_FALLBACK_FILE}.bak`;

const MIN_DURATION_MS = 60 * 1000;
const MAX_DURATION_MS = 30 * 24 * 60 * 60 * 1000;
const DEFAULT_DURATION_MS = 24 * 60 * 60 * 1000;
const NUMBER_EMOJIS = ["1️⃣", "2️⃣", "3️⃣", "4️⃣", "5️⃣", "6️⃣", "7️⃣", "8️⃣", "9️⃣", "🔟"];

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
  return readJsonSafe(POLLS_FALLBACK_FILE) || readJsonSafe(POLLS_BACKUP_FILE) || {};
}

let fallbackStore = loadFallbackStore();

function saveFallbackStore() {
  try {
    const serialized = JSON.stringify(fallbackStore, null, 2);
    fs.mkdirSync(path.dirname(POLLS_FALLBACK_FILE), { recursive: true });
    const tmp = `${POLLS_FALLBACK_FILE}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, serialized, "utf8");
    fs.renameSync(tmp, POLLS_FALLBACK_FILE);

    try {
      const bakTmp = `${POLLS_BACKUP_FILE}.${process.pid}.tmp`;
      fs.writeFileSync(bakTmp, serialized, "utf8");
      fs.renameSync(bakTmp, POLLS_BACKUP_FILE);
    } catch {
      // Non-fatal backup failure
    }
  } catch (err) {
    console.error("[poll] Failed saving fallback store:", err);
  }
}

function getGuildPollsStore(guildId, getGuildData) {
  const key = String(guildId);
  let data = null;
  if (typeof getGuildData === "function") {
    try {
      data = getGuildData(key);
    } catch {
      data = null;
    }
  }
  if (!data || typeof data !== "object") {
    if (!fallbackStore[key]) fallbackStore[key] = { polls: {} };
    data = fallbackStore[key];
  }
  if (!data.polls || typeof data.polls !== "object") data.polls = {};

  // Merge any newer fallback polls if guild store was freshly re-initialized
  const fbPolls = fallbackStore[key]?.polls;
  if (fbPolls && typeof fbPolls === "object") {
    for (const [pollId, fbPoll] of Object.entries(fbPolls)) {
      if (!data.polls[pollId]) {
        data.polls[pollId] = fbPoll;
      } else {
        const curVotes = Object.keys(data.polls[pollId].votes || {}).length;
        const fbVotes = Object.keys(fbPoll.votes || {}).length;
        if (fbVotes > curVotes) data.polls[pollId] = fbPoll;
      }
    }
  }

  return data;
}

function persistGuildPollsStore(guildId, data, saveData) {
  const key = String(guildId);
  if (typeof saveData === "function") {
    try {
      saveData(key, data);
    } catch (err) {
      console.error("[poll] saveData error:", err);
    }
  }
  fallbackStore[key] = {
    ...(fallbackStore[key] || {}),
    polls: data.polls
  };
  saveFallbackStore();
}

function parseDurationMs(argsText) {
  const match = argsText.match(/--(?:time|t)\s+(\d+)([mhd])/i);
  if (!match) return DEFAULT_DURATION_MS;
  const value = Number.parseInt(match[1], 10);
  if (!Number.isFinite(value) || value <= 0) return DEFAULT_DURATION_MS;
  const unit = match[2].toLowerCase();
  const mult = unit === "m" ? 60_000 : unit === "h" ? 3_600_000 : 86_400_000;
  return Math.max(MIN_DURATION_MS, Math.min(MAX_DURATION_MS, value * mult));
}

function parsePollArgs(argsText) {
  const isMulti = /(?:^|\s)(?:--multi|-m)(?=\s|$)/.test(argsText);
  const durationMs = parseDurationMs(argsText);

  const cleaned = argsText
    .replace(/(?:^|\s)(?:--multi|-m)(?=\s|$)/g, " ")
    .replace(/--(?:time|t)\s+\d+[mhd]/gi, " ")
    .trim();

  let question = "";
  let options = [];

  const quoted = [...cleaned.matchAll(/"([^"]+)"/g)].map((m) => m[1].trim()).filter(Boolean);
  if (quoted.length >= 3) {
    question = quoted[0];
    options = quoted.slice(1);
  } else {
    const qIdx = cleaned.indexOf("?");
    if (qIdx !== -1) {
      question = cleaned.slice(0, qIdx + 1).trim();
      const rest = cleaned.slice(qIdx + 1).trim();
      if (rest.includes(",")) {
        options = rest
          .split(",")
          .map((o) => o.trim())
          .filter(Boolean);
      }
    }
  }

  return { isMulti, durationMs, question, options };
}

function buildPollEmbed(pollId, poll, botName = "Bot") {
  const votes = poll.votes && typeof poll.votes === "object" ? poll.votes : {};
  const voterIds = Object.keys(votes);
  const totalVoters = voterIds.length;
  const counts = new Array(poll.options.length).fill(0);
  let totalBallots = 0;

  for (const userVotes of Object.values(votes)) {
    if (!Array.isArray(userVotes)) continue;
    for (const idx of userVotes) {
      if (Number.isInteger(idx) && idx >= 0 && idx < counts.length) {
        counts[idx]++;
        totalBallots++;
      }
    }
  }

  const isExpired = Date.now() >= Number(poll.expiresAt || 0);
  const maxCount = Math.max(...counts, 0);

  let desc = `**${poll.question}**\n\n`;
  if (totalVoters === 0) {
    desc += "*No votes yet — tap a button below to vote.*\n\n";
  }

  poll.options.forEach((opt, idx) => {
    const count = counts[idx];
    const pct = totalBallots > 0 ? Math.round((count / totalBallots) * 100) : 0;
    const filled = Math.max(0, Math.min(10, Math.round((pct / 100) * 10)));
    const bar = "🟩".repeat(filled) + "⬛".repeat(10 - filled);
    const crown = isExpired && maxCount > 0 && count === maxCount ? " 🏆" : "";

    desc += `${NUMBER_EMOJIS[idx] || `\`${idx + 1}.\``} **${opt}**${crown}\n`;
    desc += `${bar} \`${count} (${pct}%)\`\n\n`;
  });

  if (isExpired) {
    desc += "🔒 **Poll closed.**";
  } else {
    desc += `⏳ **Closes:** <t:${Math.floor(Number(poll.expiresAt) / 1000)}:R>`;
  }

  return new EmbedBuilder()
    .setColor(isExpired ? 0xed4245 : 0x5865f2)
    .setTitle(`📊 Poll ${isExpired ? "• Closed" : "• Live"}`)
    .setDescription(desc)
    .addFields(
      { name: "Mode", value: poll.isMulti ? "🔀 Multi-choice" : "📌 Single-choice", inline: true },
      { name: "Voters", value: `\`${totalVoters}\``, inline: true }
    )
    .setFooter({ text: `${botName} • ID: ${pollId} • By ${poll.authorTag || "Member"}` })
    .setTimestamp();
}

function buildPollComponents(pollId, poll) {
  const isExpired = Date.now() >= Number(poll.expiresAt || 0);
  const rows = [];
  let row = new ActionRowBuilder();

  poll.options.forEach((opt, idx) => {
    if (row.components.length === 5) {
      rows.push(row);
      row = new ActionRowBuilder();
    }
    const label = opt.length > 24 ? `${opt.slice(0, 21)}...` : opt;
    row.addComponents(
      new ButtonBuilder()
        .setCustomId(`poll_${pollId}_${idx}`)
        .setLabel(`${idx + 1}. ${label}`)
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(isExpired)
    );
  });

  if (row.components.length > 0) rows.push(row);
  return rows;
}

/**
 * Wire this into your client `interactionCreate` listener so votes work across restarts/redeploys.
 */
async function handlePollButton(interaction, getGuildData, saveData) {
  if (!interaction?.isButton?.() || !interaction.guildId) return false;
  const match = String(interaction.customId || "").match(/^poll_(\d+)_(\d+)$/);
  if (!match) return false;

  const pollId = match[1];
  const optionIdx = Number.parseInt(match[2], 10);

  const data = getGuildPollsStore(interaction.guildId, getGuildData);
  const poll = data.polls?.[pollId];
  if (!poll || !Array.isArray(poll.options) || !poll.options[optionIdx]) {
    await interaction.reply({ content: "❌ This poll is no longer available.", flags: MessageFlags.Ephemeral }).catch(() => null);
    return true;
  }

  const isExpired = Date.now() >= Number(poll.expiresAt || 0);
  if (isExpired) {
    await interaction.update({
      embeds: [buildPollEmbed(pollId, poll, interaction.client?.user?.username || "Bot")],
      components: buildPollComponents(pollId, poll)
    }).catch(() => null);
    return true;
  }

  if (!poll.votes || typeof poll.votes !== "object") poll.votes = {};
  const userId = interaction.user.id;
  const current = Array.isArray(poll.votes[userId]) ? [...poll.votes[userId]] : [];

  let feedback = "";
  if (poll.isMulti) {
    const pos = current.indexOf(optionIdx);
    if (pos !== -1) {
      current.splice(pos, 1);
      feedback = `Removed vote for **${poll.options[optionIdx]}**.`;
    } else {
      current.push(optionIdx);
      feedback = `Added vote for **${poll.options[optionIdx]}**.`;
    }
    if (current.length === 0) delete poll.votes[userId];
    else poll.votes[userId] = current;
  } else {
    if (current.length === 1 && current[0] === optionIdx) {
      delete poll.votes[userId];
      feedback = `Removed your vote for **${poll.options[optionIdx]}**.`;
    } else {
      poll.votes[userId] = [optionIdx];
      feedback = `Voted for **${poll.options[optionIdx]}**.`;
    }
  }

  persistGuildPollsStore(interaction.guildId, data, saveData);

  await interaction.update({
    embeds: [buildPollEmbed(pollId, poll, interaction.client?.user?.username || "Bot")],
    components: buildPollComponents(pollId, poll)
  }).catch(() => null);

  await interaction.followUp({ content: `✅ ${feedback}`, flags: MessageFlags.Ephemeral }).catch(() => null);
  return true;
}

module.exports = {
  name: "poll",
  aliases: ["vote", "voting"],
  description: "Persistent interactive poll with custom expiration across restarts and redeploys.",
  handlePollButton,

  async execute(message, args = [], prefix = "?", getGuildData, saveData) {
    if (!message?.guild) return;

    const botName = message.client?.user?.username || "Bot";
    const activePrefix = typeof prefix === "string" && prefix ? prefix : "?";
    const { isMulti, durationMs, question, options } = parsePollArgs(args.join(" "));

    if (!question || options.length < 2) {
      const usageEmbed = new EmbedBuilder()
        .setColor(0x2b2d31)
        .setTitle("📊 Poll Usage")
        .setDescription(
          `\`${activePrefix}poll Favorite game? Valorant, Roblox, Minecraft --time 12h\`\n` +
          `\`${activePrefix}poll "Question?" "Opt 1" "Opt 2" --multi --time 2d\`\n\n` +
          `Flags: \`--multi\` / \`-m\` • \`--time\` / \`-t\` (\`1m\`–\`30d\`, default \`24h\`)`
        )
        .setFooter({ text: `${botName} • Persistent Polls` });

      const reply = await message.reply({ embeds: [usageEmbed] });
      setTimeout(() => reply.delete().catch(() => null), 20_000);
      return reply;
    }

    if (options.length > 10) {
      return message.reply("❌ Maximum of **10** options per poll.");
    }

    const canDelete = message.channel
      ?.permissionsFor?.(message.guild.members.me)
      ?.has(PermissionsBitField.Flags.ManageMessages);
    if (canDelete) await message.delete().catch(() => null);

    const pollId = `${Date.now()}`;
    const now = Date.now();
    const data = getGuildPollsStore(message.guild.id, getGuildData);

    data.polls[pollId] = {
      channelId: message.channel.id,
      authorId: message.author.id,
      authorTag: message.author.tag || message.author.username,
      question,
      options,
      votes: {},
      isMulti,
      createdAt: now,
      expiresAt: now + durationMs
    };

    const poll = data.polls[pollId];
    const sent = await message.channel.send({
      embeds: [buildPollEmbed(pollId, poll, botName)],
      components: buildPollComponents(pollId, poll),
      allowedMentions: { parse: [] }
    });

    poll.messageId = sent.id;
    persistGuildPollsStore(message.guild.id, data, saveData);
    return sent;
  }
};
