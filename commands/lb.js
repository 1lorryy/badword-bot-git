const fs = require("fs");
const path = require("path");
const {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType
} = require("discord.js");

const VOLUME_DIR = fs.existsSync("/data") ? "/data" : __dirname;
const CRATES_FALLBACK_FILE =
  process.env.CRATES_DATA_FILE || path.join(VOLUME_DIR, "crates-fallback.json");
const DAILY_FALLBACK_FILE =
  process.env.DAILY_DATA_FILE || path.join(VOLUME_DIR, "daily-fallback.json");

const CURRENCY_NAME = process.env.CURRENCY_NAME || "Coins";
const CURRENCY_ICON = process.env.CURRENCY_ICON || "🪙";
const FUN_ROBUX_PER_COIN = Number(process.env.FUN_ROBUX_PER_COIN || 0.02);
const COINS_PER_FUN_ROBUX = Math.max(1, Math.round(1 / (FUN_ROBUX_PER_COIN || 0.02)));

const TOTAL_INDEX_PETS = 30;
const TOP_LIMIT = 5;
const MEDALS = ["🥇", "🥈", "🥉", "4️⃣", "5️⃣"];
const EPHEMERAL_FLAG = 64;

function readJsonSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return {};
    const raw = fs.readFileSync(filePath, "utf8").trim();
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function formatCoins(amount) {
  const num = Number(amount);
  if (!Number.isFinite(num) || num === 0) return "0";
  return Number.isInteger(num) ? `${num}` : num.toFixed(2);
}

function buildMiniBar(value, maxValue, segments = 8) {
  const safeMax = Number(maxValue) > 0 ? Number(maxValue) : 1;
  const ratio = Math.max(0, Math.min(1, (Number(value) || 0) / safeMax));
  const filled = Math.round(ratio * segments);
  return `${"▰".repeat(filled)}${"▱".repeat(segments - filled)}`;
}

function getRankTag(index) {
  return MEDALS[index] || `**#${index + 1}**`;
}

function countIndexedPets(dexMap, userId, pets) {
  const seen = new Set();
  const dexEntries = Array.isArray(dexMap?.[userId]) ? dexMap[userId] : [];

  for (const entry of dexEntries) {
    if (typeof entry === "string" && entry.trim()) {
      seen.add(entry.trim().toLowerCase());
    } else if (entry && typeof entry === "object") {
      const key = entry.id || String(entry.name || "").trim().toLowerCase();
      if (key) seen.add(key);
    }
  }

  if (Array.isArray(pets)) {
    for (const p of pets) {
      if (!p || typeof p !== "object") continue;
      const key = p.id || String(p.name || "").trim().toLowerCase();
      if (key) seen.add(key);
    }
  }

  return seen.size;
}

function getTotalPetWorth(pets) {
  if (!Array.isArray(pets)) return 0;
  return pets.reduce((sum, p) => {
    const val = Number(p?.value);
    return sum + (Number.isFinite(val) ? val : 0);
  }, 0);
}

function resolvePageFromArgs(args = []) {
  const arg = String(args[0] || "").trim().toLowerCase();
  if (["1", "coins", "coin", "bal", "balance", "wallet"].includes(arg)) return 0;
  if (["2", "rbx", "robux", "fun"].includes(arg)) return 1;
  if (["3", "pets", "worth", "bag"].includes(arg)) return 2;
  if (["4", "index", "dex", "pokedex"].includes(arg)) return 3;
  if (["5", "power", "overall", "top", "all"].includes(arg)) return 4;
  return 0;
}

function loadMergedGuildStore(guildId, getGuildData) {
  const key = String(guildId);
  const guildDataFn =
    typeof getGuildData === "function"
      ? getGuildData
      : typeof global.getGuildData === "function"
        ? global.getGuildData
        : null;

  const base = guildDataFn ? guildDataFn(key) || {} : {};
  const cratesFallback = readJsonSafe(CRATES_FALLBACK_FILE)[key] || {};
  const dailyFallback = readJsonSafe(DAILY_FALLBACK_FILE)[key] || {};

  const ecoMap = {
    ...(dailyFallback.economy || {}),
    ...(cratesFallback.economy || {}),
    ...(base.economy || {})
  };
  const petsMap = {
    ...(cratesFallback.pets || {}),
    ...(base.pets || {})
  };
  const dexMap = {
    ...(cratesFallback.petDex || {}),
    ...(base.petDex || {})
  };
  const dailiesMap = {
    ...(dailyFallback.dailies || {}),
    ...(base.dailies || {})
  };

  return { ecoMap, petsMap, dexMap, dailiesMap };
}

async function resolveUsernamesFast(guild, client, userIds) {
  const nameMap = new Map();
  const missingIds = [];

  for (const id of userIds) {
    const member = guild?.members?.cache?.get(id);
    if (member?.user?.username) {
      nameMap.set(id, member.user.username);
      continue;
    }
    const user = client?.users?.cache?.get(id);
    if (user?.username) {
      nameMap.set(id, user.username);
      continue;
    }
    missingIds.push(id);
  }

  if (missingIds.length > 0 && client?.users?.fetch) {
    const fetchOne = async (id) => {
      try {
        const u = await Promise.race([
          client.users.fetch(id).catch(() => null),
          new Promise((resolve) => setTimeout(() => resolve(null), 800))
        ]);
        if (u?.username) nameMap.set(id, u.username);
      } catch {
        // ignore lookup errors
      }
    };
    await Promise.all(missingIds.slice(0, 15).map(fetchOne));
  }

  for (const id of userIds) {
    if (!nameMap.has(id)) nameMap.set(id, `Player ${id.slice(-4)}`);
  }

  return nameMap;
}

function buildUsersData(store, nameMap, authorId) {
  const { ecoMap, petsMap, dexMap, dailiesMap } = store;
  const allIds = Array.from(
    new Set([
      ...Object.keys(ecoMap),
      ...Object.keys(petsMap),
      ...Object.keys(dexMap),
      authorId
    ])
  );

  return allIds.map((id) => {
    const eco = ecoMap[id] || {};
    const pets = Array.isArray(petsMap[id]) ? petsMap[id] : [];
    const streak = Number(dailiesMap[id]?.streak) || 0;

    const rawBal = Number(eco.balance ?? eco.coins ?? 0);
    const balance = Number.isFinite(rawBal) ? rawBal : 0;
    const totalPetWorth = getTotalPetWorth(pets);
    const indexedPets = countIndexedPets(dexMap, id, pets);
    const funRobux = Number((balance * FUN_ROBUX_PER_COIN).toFixed(2));
    const powerScore = Number(
      (balance + totalPetWorth * 0.5 + indexedPets * 15 + streak * 10).toFixed(2)
    );

    return {
      id,
      username: nameMap.get(id) || `Player ${id.slice(-4)}`,
      balance,
      funRobux,
      totalPetWorth,
      petCount: pets.length,
      indexedPets,
      streak,
      powerScore
    };
  });
}

function getUserRank(sorted, userId) {
  const idx = sorted.findIndex((u) => u.id === userId);
  return idx >= 0 ? `#${idx + 1}` : "Unranked";
}

function buildPages(usersData, prefix, authorId, botName) {
  const donSorted = [...usersData].sort((a, b) => b.balance - a.balance || b.powerScore - a.powerScore);
  const topDon = donSorted[0]?.balance ?? 0;
  const page1 = new EmbedBuilder()
    .setTitle(`🏆 Top 5 • ${CURRENCY_NAME} Wallet`)
    .setColor(0x2ecc71)
    .setDescription(
      donSorted
        .slice(0, TOP_LIMIT)
        .map((u, i) => {
          const bar = buildMiniBar(u.balance, topDon);
          const tag = i === 0 ? "👑" : `-${formatCoins(Math.max(0, topDon - u.balance))}`;
          return `${getRankTag(i)} **${u.username}** • \`${formatCoins(u.balance)} ${CURRENCY_NAME}\`\n${bar} *${tag}*`;
        })
        .join("\n\n") || "*No rankings yet.*"
    )
    .setFooter({ text: `${botName} • Page 1/5 • You: ${getUserRank(donSorted, authorId)} • ${prefix}lb <coins|rbx|pets|index|power>` })
    .setTimestamp();

  const rbxSorted = [...usersData].sort((a, b) => b.funRobux - a.funRobux || b.balance - a.balance);
  const topRbx = rbxSorted[0]?.funRobux ?? 0;
  const page2 = new EmbedBuilder()
    .setTitle("💎 Top 5 • Fun Robux Ref")
    .setColor(0x5865f2)
    .setDescription(
      `*Fun rate: \`${COINS_PER_FUN_ROBUX} ${CURRENCY_NAME} = 1 R$\`*\n\n` +
        (rbxSorted
          .slice(0, TOP_LIMIT)
          .map((u, i) => {
            const bar = buildMiniBar(u.funRobux, topRbx);
            const tag = i === 0 ? "👑" : `-${Math.max(0, topRbx - u.funRobux).toFixed(2)} R$`;
            return `${getRankTag(i)} **${u.username}** • \`${u.funRobux.toFixed(2)} R$\`\n${bar} *${tag}*`;
          })
          .join("\n\n") || "*No rankings yet.*")
    )
    .setFooter({ text: `${botName} • Page 2/5 • You: ${getUserRank(rbxSorted, authorId)}` })
    .setTimestamp();

  const worthSorted = [...usersData].sort((a, b) => b.totalPetWorth - a.totalPetWorth || b.indexedPets - a.indexedPets);
  const topWorth = worthSorted[0]?.totalPetWorth ?? 0;
  const page3 = new EmbedBuilder()
    .setTitle("🐾 Top 5 • Pet Worth")
    .setColor(0xf1c40f)
    .setDescription(
      worthSorted
        .slice(0, TOP_LIMIT)
        .map((u, i) => {
          const bar = buildMiniBar(u.totalPetWorth, topWorth);
          return `${getRankTag(i)} **${u.username}** • \`${formatCoins(u.totalPetWorth)} ${CURRENCY_NAME}\` *(${u.petCount} pets)*\n${bar}`;
        })
        .join("\n\n") || "*No pets ranked yet.*"
    )
    .setFooter({ text: `${botName} • Page 3/5 • You: ${getUserRank(worthSorted, authorId)}` })
    .setTimestamp();

  const indexSorted = [...usersData].sort((a, b) => b.indexedPets - a.indexedPets || b.totalPetWorth - a.totalPetWorth);
  const page4 = new EmbedBuilder()
    .setTitle("📖 Top 5 • Index Mastery")
    .setColor(0x9b59b6)
    .setDescription(
      indexSorted
        .slice(0, TOP_LIMIT)
        .map((u, i) => {
          const pct = Math.min(100, Math.round((u.indexedPets / TOTAL_INDEX_PETS) * 100));
          const bar = buildMiniBar(u.indexedPets, TOTAL_INDEX_PETS);
          return `${getRankTag(i)} **${u.username}** • \`${u.indexedPets}/${TOTAL_INDEX_PETS}\` (**${pct}%**)\n${bar}`;
        })
        .join("\n\n") || "*No discoveries yet.*"
    )
    .setFooter({ text: `${botName} • Page 4/5 • You: ${getUserRank(indexSorted, authorId)}` })
    .setTimestamp();

  const powerSorted = [...usersData].sort((a, b) => b.powerScore - a.powerScore);
  const topPower = powerSorted[0]?.powerScore ?? 0;
  const page5 = new EmbedBuilder()
    .setTitle("⚡ Top 5 • Overall Power")
    .setColor(0xe67e22)
    .setDescription(
      powerSorted
        .slice(0, TOP_LIMIT)
        .map((u, i) => {
          const bar = buildMiniBar(u.powerScore, topPower);
          return `${getRankTag(i)} **${u.username}** • \`${formatCoins(u.powerScore)} PWR\` *(🔥 ${u.streak}d)*\n${bar}`;
        })
        .join("\n\n") || "*No power scores yet.*"
    )
    .setFooter({ text: `${botName} • Page 5/5 • You: ${getUserRank(powerSorted, authorId)}` })
    .setTimestamp();

  return [page1, page2, page3, page4, page5];
}

function getRows(pageIndex, disabled = false) {
  const row1 = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId("lb_p1").setLabel(`${CURRENCY_ICON} ${CURRENCY_NAME}`).setStyle(pageIndex === 0 ? ButtonStyle.Success : ButtonStyle.Secondary).setDisabled(disabled || pageIndex === 0),
    new ButtonBuilder().setCustomId("lb_p2").setLabel("💎 Fun R$").setStyle(pageIndex === 1 ? ButtonStyle.Success : ButtonStyle.Secondary).setDisabled(disabled || pageIndex === 1),
    new ButtonBuilder().setCustomId("lb_p3").setLabel("🐾 Pets").setStyle(pageIndex === 2 ? ButtonStyle.Success : ButtonStyle.Secondary).setDisabled(disabled || pageIndex === 2),
    new ButtonBuilder().setCustomId("lb_p4").setLabel("📖 Index").setStyle(pageIndex === 3 ? ButtonStyle.Success : ButtonStyle.Secondary).setDisabled(disabled || pageIndex === 3)
  );
  const row2 = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId("lb_p5").setLabel("⚡ Power").setStyle(pageIndex === 4 ? ButtonStyle.Success : ButtonStyle.Secondary).setDisabled(disabled || pageIndex === 4),
    new ButtonBuilder().setCustomId("lb_refresh").setLabel("🔄 Refresh").setStyle(ButtonStyle.Primary).setDisabled(disabled)
  );
  return [row1, row2];
}

async function execute(message, args = [], prefix = "?", getGuildData) {
  try {
    if (!message?.guild) {
      return message?.reply?.("❌ Use this command inside a server.");
    }

    const botName = message.client?.user?.username || "Bot";
    const activePrefix = typeof prefix === "string" && prefix ? prefix : "?";
    let currentPage = resolvePageFromArgs(args);

    const renderBoard = async () => {
      const store = loadMergedGuildStore(message.guild.id, getGuildData);
      const ids = Array.from(
        new Set([
          ...Object.keys(store.ecoMap),
          ...Object.keys(store.petsMap),
          ...Object.keys(store.dexMap),
          message.author.id
        ])
      );
      const nameMap = await resolveUsernamesFast(message.guild, message.client, ids);
      const usersData = buildUsersData(store, nameMap, message.author.id);
      return buildPages(usersData, activePrefix, message.author.id, botName);
    };

    let pages = await renderBoard();

    const lbMsg = await message.reply({
      embeds: [pages[currentPage]],
      components: getRows(currentPage, false),
      allowedMentions: { users: [] }
    });

    const collector = lbMsg.createMessageComponentCollector({
      componentType: ComponentType.Button,
      time: 120_000
    });

    collector.on("collect", async (i) => {
      if (i.user.id !== message.author.id) {
        return i.reply({
          content: `❌ Run \`${activePrefix}lb\` to open your own leaderboard controls.`,
          flags: EPHEMERAL_FLAG
        });
      }

      try {
        if (i.customId === "lb_p1") currentPage = 0;
        else if (i.customId === "lb_p2") currentPage = 1;
        else if (i.customId === "lb_p3") currentPage = 2;
        else if (i.customId === "lb_p4") currentPage = 3;
        else if (i.customId === "lb_p5") currentPage = 4;
        else if (i.customId === "lb_refresh") pages = await renderBoard();
        else return;

        await i.update({
          embeds: [pages[currentPage]],
          components: getRows(currentPage, false),
          allowedMentions: { users: [] }
        });
      } catch {
        // ignore interaction update errors
      }
    });

    collector.on("end", () => {
      lbMsg.edit({ components: getRows(currentPage, true) }).catch(() => null);
    });

    return lbMsg;
  } catch (err) {
    console.error("[LB] Command error:", err);
    return message.reply("❌ Could not load the leaderboard right now.").catch(() => null);
  }
}

module.exports = {
  name: "lb",
  aliases: ["leaderboard", "top", "baltop"],
  description: "Multi-page server leaderboard with live refresh and neutral currency.",
  execute
};
