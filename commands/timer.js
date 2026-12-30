const { EmbedBuilder } = require("discord.js");
const fs = require("fs");
const path = require("path");

const VOLUME_DIR = fs.existsSync("/data") ? "/data" : path.join(__dirname, "..");
const DATA_FILE = process.env.TIMERS_DATA_FILE || path.join(VOLUME_DIR, "timers.json");
const BACKUP_FILE = `${DATA_FILE}.bak`;

const MAX_DURATION_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const MAX_TIMERS_PER_USER = 10;
const POLL_INTERVAL_MS = 2500;

let loopStarted = false;
let loopRunning = false;

function readJsonSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, "utf8").trim();
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function loadTimers() {
  return readJsonSafe(DATA_FILE) || readJsonSafe(BACKUP_FILE) || [];
}

function saveTimers(timers) {
  try {
    const serialized = JSON.stringify(timers, null, 2);
    fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
    const tmp = `${DATA_FILE}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, serialized, "utf8");
    fs.renameSync(tmp, DATA_FILE);

    try {
      const bakTmp = `${BACKUP_FILE}.${process.pid}.tmp`;
      fs.writeFileSync(bakTmp, serialized, "utf8");
      fs.renameSync(bakTmp, BACKUP_FILE);
    } catch {
      // Non-fatal backup write failure
    }
  } catch (error) {
    console.error("[timer] Failed writing timers file:", error);
  }
}

function parseTime(input) {
  if (!input) return null;
  const match = String(input).trim().match(/^(\d+(?:\.\d+)?)(s|sec|m|min|h|hr|d)$/i);
  if (!match) return null;

  const amount = Number.parseFloat(match[1]);
  if (!Number.isFinite(amount) || amount <= 0) return null;

  const unit = match[2].toLowerCase();
  const multipliers = {
    s: 1000,
    sec: 1000,
    m: 60 * 1000,
    min: 60 * 1000,
    h: 60 * 60 * 1000,
    hr: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000
  };

  const ms = Math.round(amount * (multipliers[unit] || 0));
  return ms > 0 && ms <= MAX_DURATION_MS ? ms : null;
}

function formatDuration(ms) {
  const totalSec = Math.max(1, Math.round(ms / 1000));
  const d = Math.floor(totalSec / 86400);
  const h = Math.floor((totalSec % 86400) / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const parts = [];
  if (d) parts.push(`${d}d`);
  if (h) parts.push(`${h}h`);
  if (m) parts.push(`${m}m`);
  if (s && !d) parts.push(`${s}s`);
  return parts.join(" ");
}

function startTimerLoop(client) {
  if (loopStarted) return;
  loopStarted = true;

  const timer = setInterval(async () => {
    if (loopRunning || !client?.isReady?.()) return;
    loopRunning = true;

    try {
      const timers = loadTimers();
      const now = Date.now();
      const remaining = [];
      let changed = false;

      for (const entry of timers) {
        if (!entry || typeof entry.endTime !== "number") {
          changed = true;
          continue;
        }

        if (now < entry.endTime) {
          remaining.push(entry);
          continue;
        }

        changed = true;
        const label = String(entry.timerName || "Timer").slice(0, 120);
        const authorId = entry.authorId;

        try {
          const channel = await client.channels.fetch(entry.channelId).catch(() => null);
          if (channel?.isTextBased?.()) {
            const finishedEmbed = new EmbedBuilder()
              .setColor(0x22c55e)
              .setTitle("⏰ Timer Finished")
              .setDescription(`**${label}** ended <t:${Math.floor(entry.endTime / 1000)}:R>.`)
              .setTimestamp();

            if (entry.messageId) {
              const originalMsg = await channel.messages.fetch(entry.messageId).catch(() => null);
              if (originalMsg?.editable) {
                await originalMsg.edit({ embeds: [finishedEmbed] }).catch(() => null);
              }
            }

            await channel
              .send({
                content: `⏰ <@${authorId}>, **${label}** is up!`,
                allowedMentions: { users: authorId ? [authorId] : [] }
              })
              .catch(() => null);
          }
        } catch (err) {
          console.error("[timer] Failed delivering finished timer:", err);
        }
      }

      if (changed) {
        saveTimers(remaining);
      }
    } finally {
      loopRunning = false;
    }
  }, POLL_INTERVAL_MS);

  if (typeof timer.unref === "function") timer.unref();
}

async function handleTimerCommand(message, args = [], prefix = "?") {
  if (!message?.guild || message.author?.bot) return;

  const activePrefix = typeof prefix === "string" && prefix ? prefix : "?";
  const sub = String(args[0] || "").toLowerCase();

  if (sub === "list") {
    const mine = loadTimers().filter((t) => t.authorId === message.author.id);
    if (!mine.length) {
      return message.reply({
        content: "ℹ️ You have no active timers.",
        allowedMentions: { parse: [] }
      });
    }

    const lines = mine
      .slice(0, 10)
      .map((t, idx) => {
        const ts = Math.floor(t.endTime / 1000);
        return `**${idx + 1}.** \`${t.id}\` • **${t.timerName}** — <t:${ts}:R>`;
      })
      .join("\n");

    const embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle("⏳ Your Active Timers")
      .setDescription(lines)
      .setFooter({ text: `Cancel with ${activePrefix}timer cancel <id|latest>` });

    return message.reply({ embeds: [embed], allowedMentions: { parse: [] } });
  }

  if (sub === "cancel" || sub === "stop") {
    const timers = loadTimers();
    const userIndexes = timers
      .map((t, i) => ({ t, i }))
      .filter(({ t }) => t.authorId === message.author.id);

    if (!userIndexes.length) {
      return message.reply({
        content: "ℹ️ You have no active timers to cancel.",
        allowedMentions: { parse: [] }
      });
    }

    const targetId = String(args[1] || "latest").toLowerCase();
    const chosen =
      targetId === "latest" || targetId === "last"
        ? userIndexes[userIndexes.length - 1]
        : userIndexes.find(({ t }) => String(t.id).toLowerCase() === targetId);

    if (!chosen) {
      return message.reply({
        content: `❌ Timer \`${args[1]}\` not found. Check \`${activePrefix}timer list\`.`,
        allowedMentions: { parse: [] }
      });
    }

    const [removed] = timers.splice(chosen.i, 1);
    saveTimers(timers);

    return message.reply({
      content: `🗑️ Cancelled timer **${removed.timerName}** (\`${removed.id}\`).`,
      allowedMentions: { parse: [] }
    });
  }

  const timeInput = args[0];
  if (!timeInput) {
    return message.reply({
      content:
        `💡 Usage: \`${activePrefix}timer <10s|5m|1h|1d> [name]\`\n` +
        `Manage: \`${activePrefix}timer list\` • \`${activePrefix}timer cancel <id|latest>\``,
      allowedMentions: { parse: [] }
    });
  }

  const duration = parseTime(timeInput);
  if (!duration) {
    return message.reply({
      content: "❌ Invalid duration. Use `10s`, `5m`, `1h`, or `1d` (up to 30 days).",
      allowedMentions: { parse: [] }
    });
  }

  const timers = loadTimers();
  const activeForUser = timers.filter((t) => t.authorId === message.author.id).length;
  if (activeForUser >= MAX_TIMERS_PER_USER) {
    return message.reply({
      content: `❌ You already have **${MAX_TIMERS_PER_USER}** active timers. Cancel one with \`${activePrefix}timer cancel latest\`.`,
      allowedMentions: { parse: [] }
    });
  }

  const timerName = args.slice(1).join(" ").trim().slice(0, 120) || "Timer";
  const now = Date.now();
  const endTime = now + duration;
  const unixSeconds = Math.floor(endTime / 1000);
  const id = `${now.toString(36).slice(-4)}${Math.floor(Math.random() * 90 + 10)}`;

  const embed = new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle(`⏳ ${timerName}`)
    .setDescription(
      `Ends <t:${unixSeconds}:R> (<t:${unixSeconds}:T>)\n` +
      `Duration: \`${formatDuration(duration)}\` • ID: \`${id}\``
    )
    .setFooter({ text: `Set by ${message.author.username}` })
    .setTimestamp(endTime);

  const timerMessage = await message.channel.send({
    embeds: [embed],
    allowedMentions: { parse: [] }
  });

  timers.push({
    id,
    guildId: message.guild.id,
    messageId: timerMessage.id,
    channelId: message.channel.id,
    authorId: message.author.id,
    timerName,
    endTime
  });
  saveTimers(timers);

  return timerMessage;
}

function initTimers(client) {
  startTimerLoop(client);
  console.log(`[timer] Initialized (storage: ${DATA_FILE}).`);
}

module.exports = {
  name: "timer",
  aliases: ["countdown", "remind"],
  description: "Persistent countdown timers across any server.",
  handleTimerCommand,
  execute: handleTimerCommand,
  initTimers
};
