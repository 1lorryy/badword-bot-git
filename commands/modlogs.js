const {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  MessageFlags
} = require("discord.js");
const fs = require("fs");
const path = require("path");

const VOLUME_DIR = fs.existsSync("/data") ? "/data" : path.join(__dirname, "..");
const CASE_ARRAYS = ["cases", "actions", "modlogs", "history", "mutes", "bans", "kicks"];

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

function getCandidateFiles() {
  const modFile = process.env.MOD_DATA_FILE || path.join(VOLUME_DIR, "moderation-data.json");
  const candidates = [
    modFile,
    `${modFile}.bak`,
    path.join(VOLUME_DIR, "data.json"),
    path.join(__dirname, "..", "moderation-data.json"),
    path.join(__dirname, "..", "data.json")
  ];
  return Array.from(new Set(candidates));
}

function extractGuildBucket(obj, guildId, targetBucket) {
  if (!obj || typeof obj !== "object") return;

  if (obj.warnings && typeof obj.warnings === "object") {
    for (const [uId, list] of Object.entries(obj.warnings)) {
      if (Array.isArray(list)) {
        targetBucket.warnings[uId] = (targetBucket.warnings[uId] || []).concat(list);
      }
    }
  }

  if (obj.modStats && typeof obj.modStats === "object") {
    for (const [uId, stats] of Object.entries(obj.modStats)) {
      if (!stats || typeof stats !== "object") continue;
      const cur = targetBucket.modStats[uId] || { warns: 0, mutes: 0, kicks: 0, bans: 0 };
      targetBucket.modStats[uId] = {
        warns: Math.max(cur.warns || 0, Number(stats.warns) || 0),
        mutes: Math.max(cur.mutes || 0, Number(stats.mutes) || 0),
        kicks: Math.max(cur.kicks || 0, Number(stats.kicks) || 0),
        bans: Math.max(cur.bans || 0, Number(stats.bans) || 0)
      };
    }
  }

  for (const key of CASE_ARRAYS) {
    if (Array.isArray(obj[key])) {
      targetBucket.cases.push(...obj[key]);
    }
  }
}

function loadGuildModData(guildId, getGuildData) {
  const key = String(guildId);
  const bucket = { warnings: {}, cases: [], modStats: {} };

  for (const filePath of getCandidateFiles()) {
    const raw = readJsonSafe(filePath);
    if (!raw) continue;

    // Guild-keyed store (e.g. moderation-data.json)
    if (raw[key] && typeof raw[key] === "object") {
      extractGuildBucket(raw[key], key, bucket);
    } else if (!raw.guilds && !Object.keys(raw).some((k) => /^\d{15,22}$/.test(k))) {
      // Single-guild legacy file fallback
      extractGuildBucket(raw, key, bucket);
    }
  }

  if (typeof getGuildData === "function") {
    try {
      const runtimeData = getGuildData(key);
      if (runtimeData && typeof runtimeData === "object") {
        extractGuildBucket(runtimeData, key, bucket);
      }
    } catch {
      // Ignore runtime store read errors
    }
  }

  return bucket;
}

function getModId(item) {
  return String(
    item?.mod ||
    item?.moderatorId ||
    item?.moderator ||
    item?.executorId ||
    item?.executor ||
    item?.staffId ||
    item?.staff ||
    item?.authorId ||
    item?.author ||
    ""
  );
}

function getTargetId(item) {
  return String(item?.userId || item?.targetId || item?.user || item?.target || "");
}

function normalizeDate(item) {
  return item?.createdAt || item?.date || item?.timestamp || null;
}

async function findMember(message, args = []) {
  if (!args.length) return message.member;

  const mention = message.mentions?.members?.first();
  if (mention) return mention;

  const input = args
    .filter((a) => !["all", "received", "issued"].includes(String(a).toLowerCase()))
    .join(" ")
    .trim();

  if (!input) return message.member;

  const cleanId = input.replace(/[<@!>]/g, "");
  if (/^\d{15,22}$/.test(cleanId)) {
    const cached = message.guild.members.cache.get(cleanId);
    if (cached) return cached;
    const fetched = await message.guild.members.fetch(cleanId).catch(() => null);
    if (fetched) return fetched;
  }

  const search = input.toLowerCase();
  return (
    message.guild.members.cache.find(
      (m) =>
        m.user.username.toLowerCase() === search ||
        m.displayName.toLowerCase() === search ||
        String(m.user.tag || "").toLowerCase() === search
    ) || null
  );
}

function resolveInitialFilter(args = []) {
  const lowered = args.map((a) => String(a).toLowerCase());
  if (lowered.includes("received")) return "RECEIVED";
  if (lowered.includes("issued")) return "ISSUED";
  return "ALL";
}

function buildRecords(guildData, targetId) {
  const records = [];
  const seen = new Set();

  const pushRecord = (rec) => {
    const key = `${rec.kind}|${rec.id}|${rec.type}|${rec.targetId || targetId}|${rec.date || ""}|${rec.reason}`;
    if (seen.has(key)) return;
    seen.add(key);
    records.push(rec);
  };

  // Received warnings
  const userWarns = Array.isArray(guildData.warnings?.[targetId]) ? guildData.warnings[targetId] : [];
  for (const w of userWarns) {
    pushRecord({
      kind: "RECEIVED",
      id: w?.id ?? "N/A",
      type: String(w?.type || "WARN").toUpperCase(),
      active: w?.active !== false,
      reason: w?.reason || "No reason provided",
      mod: getModId(w) || "Unknown",
      date: normalizeDate(w)
    });
  }

  // Received cases
  for (const c of guildData.cases || []) {
    if (getTargetId(c) === targetId) {
      pushRecord({
        kind: "RECEIVED",
        id: c?.id ?? "N/A",
        type: String(c?.type || "ACTION").toUpperCase(),
        active: c?.active !== false,
        reason: c?.reason || "No reason provided",
        mod: getModId(c) || "Unknown",
        date: normalizeDate(c)
      });
    }
  }

  // Issued warnings
  for (const [uId, list] of Object.entries(guildData.warnings || {})) {
    if (!Array.isArray(list)) continue;
    for (const w of list) {
      if (getModId(w) === targetId) {
        pushRecord({
          kind: "ISSUED",
          id: w?.id ?? "N/A",
          type: String(w?.type || "WARN").toUpperCase(),
          active: w?.active !== false,
          targetId: uId,
          reason: w?.reason || "No reason provided",
          date: normalizeDate(w)
        });
      }
    }
  }

  // Issued cases
  for (const c of guildData.cases || []) {
    if (getModId(c) === targetId) {
      pushRecord({
        kind: "ISSUED",
        id: c?.id ?? "N/A",
        type: String(c?.type || "ACTION").toUpperCase(),
        active: c?.active !== false,
        targetId: getTargetId(c),
        reason: c?.reason || "No reason provided",
        date: normalizeDate(c)
      });
    }
  }

  records.sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));
  return records;
}

async function handleModLogsCommand(message, args = [], prefix = "?", getGuildData) {
  if (!message?.guild) return;

  const botName = message.client?.user?.username || "Bot";
  const activePrefix = typeof prefix === "string" && prefix ? prefix : "?";
  const target = await findMember(message, args);

  if (!target) {
    return message.reply(`💡 Usage: \`${activePrefix}modlogs [@user / ID / username] [all|received|issued]\``);
  }

  const guildData = loadGuildModData(message.guild.id, getGuildData);
  const stats = guildData.modStats?.[target.id] || { warns: 0, mutes: 0, kicks: 0, bans: 0 };
  const statsTotal =
    (Number(stats.warns) || 0) +
    (Number(stats.mutes) || 0) +
    (Number(stats.kicks) || 0) +
    (Number(stats.bans) || 0);

  const allRecords = buildRecords(guildData, target.id);
  const receivedCount = allRecords.filter((r) => r.kind === "RECEIVED").length;
  const issuedLoggedCount = allRecords.filter((r) => r.kind === "ISSUED").length;
  const issuedDisplay = Math.max(issuedLoggedCount, statsTotal);

  if (allRecords.length === 0 && issuedDisplay === 0) {
    const cleanEmbed = new EmbedBuilder()
      .setColor(0x57f287)
      .setTitle(`🛡️ Modlogs • ${target.user.tag}`)
      .setDescription("✅ Clean record — no infractions received or actions logged.")
      .setThumbnail(target.user.displayAvatarURL({ size: 256 }))
      .setFooter({ text: `${botName} • ID: ${target.id}` })
      .setTimestamp();

    return message.reply({ embeds: [cleanEmbed] });
  }

  let filterMode = resolveInitialFilter(args);
  let currentPage = 0;
  const ITEMS_PER_PAGE = 4;

  const getFiltered = () => {
    if (filterMode === "RECEIVED") return allRecords.filter((r) => r.kind === "RECEIVED");
    if (filterMode === "ISSUED") return allRecords.filter((r) => r.kind === "ISSUED");
    return allRecords;
  };

  const buildEmbed = () => {
    const list = getFiltered();
    const totalPages = Math.max(1, Math.ceil(list.length / ITEMS_PER_PAGE));
    currentPage = Math.min(currentPage, totalPages - 1);

    const slice = list.slice(currentPage * ITEMS_PER_PAGE, currentPage * ITEMS_PER_PAGE + ITEMS_PER_PAGE);
    const formatted = slice.length
      ? slice
          .map((item) => {
            const ts = item.date ? Math.floor(new Date(item.date).getTime() / 1000) : null;
            const timeStr = ts ? `<t:${ts}:R>` : "Unknown";
            const status = item.active ? "" : " · *archived*";
            if (item.kind === "RECEIVED") {
              return `📥 **#${item.id}** \`[${item.type}${status}]\` • ${timeStr}\n└ **Reason:** ${item.reason}\n└ **Mod:** <@${item.mod}>`;
            }
            return `🛠️ **#${item.id}** \`[${item.type}${status}]\` • ${timeStr}\n└ **Target:** <@${item.targetId}>\n└ **Reason:** ${item.reason}`;
          })
          .join("\n\n")
      : "_No detailed case entries for this filter._";

    const breakdown =
      statsTotal > 0
        ? `\n└ **Stats:** \`${stats.warns || 0}\` Warns · \`${stats.mutes || 0}\` Mutes · \`${stats.kicks || 0}\` Kicks · \`${stats.bans || 0}\` Bans`
        : "";

    return {
      totalPages,
      embed: new EmbedBuilder()
        .setColor(0x5865f2)
        .setAuthor({ name: `${target.user.tag} • Modlogs (${filterMode})`, iconURL: target.user.displayAvatarURL() })
        .setThumbnail(target.user.displayAvatarURL({ size: 256 }))
        .setDescription(
          `**Received:** \`${receivedCount}\` · **Issued:** \`${issuedDisplay}\`${breakdown}\n\n${formatted}`
        )
        .setFooter({ text: `${botName} • Page ${currentPage + 1}/${totalPages} • ID: ${target.id}` })
        .setTimestamp()
    };
  };

  const buildRows = (totalPages, disabled = false) => {
    const navRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId("ml_prev")
        .setLabel("◀ Prev")
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled || currentPage === 0),
      new ButtonBuilder()
        .setCustomId("ml_next")
        .setLabel("Next ▶")
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled || currentPage >= totalPages - 1)
    );

    const filterRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId("ml_all")
        .setLabel("All")
        .setStyle(filterMode === "ALL" ? ButtonStyle.Primary : ButtonStyle.Secondary)
        .setDisabled(disabled || filterMode === "ALL"),
      new ButtonBuilder()
        .setCustomId("ml_rec")
        .setLabel("Received")
        .setStyle(filterMode === "RECEIVED" ? ButtonStyle.Primary : ButtonStyle.Secondary)
        .setDisabled(disabled || filterMode === "RECEIVED"),
      new ButtonBuilder()
        .setCustomId("ml_iss")
        .setLabel("Issued")
        .setStyle(filterMode === "ISSUED" ? ButtonStyle.Primary : ButtonStyle.Secondary)
        .setDisabled(disabled || filterMode === "ISSUED")
    );

    return [navRow, filterRow];
  };

  const initial = buildEmbed();
  const replyMsg = await message.reply({
    embeds: [initial.embed],
    components: buildRows(initial.totalPages, false)
  });

  const collector = replyMsg.createMessageComponentCollector({
    componentType: ComponentType.Button,
    time: 120_000
  });

  collector.on("collect", async (interaction) => {
    if (interaction.user.id !== message.author.id) {
      return interaction.reply({
        content: "❌ Only the command author can use these controls.",
        flags: MessageFlags.Ephemeral
      });
    }

    if (interaction.customId === "ml_prev") currentPage = Math.max(0, currentPage - 1);
    else if (interaction.customId === "ml_next") currentPage++;
    else if (interaction.customId === "ml_all") {
      filterMode = "ALL";
      currentPage = 0;
    } else if (interaction.customId === "ml_rec") {
      filterMode = "RECEIVED";
      currentPage = 0;
    } else if (interaction.customId === "ml_iss") {
      filterMode = "ISSUED";
      currentPage = 0;
    }

    const next = buildEmbed();
    await interaction.update({
      embeds: [next.embed],
      components: buildRows(next.totalPages, false)
    });
  });

  collector.on("end", () => {
    const endState = buildEmbed();
    replyMsg.edit({ components: buildRows(endState.totalPages, true) }).catch(() => null);
  });

  return replyMsg;
}

module.exports = {
  name: "modlogs",
  aliases: ["logs", "history", "infractions"],
  description: "Guild-scoped moderation history viewer with filter buttons and fallback persistence.",
  handleModLogsCommand,
  execute: handleModLogsCommand
};
