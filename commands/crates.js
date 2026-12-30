const fs = require("fs");
const path = require("path");
const {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  PermissionsBitField
} = require("discord.js");

let botCore = null;
try {
  botCore = require("../botCore.js");
} catch {
  botCore = null;
}

const EPHEMERAL_FLAG = 64;
const VOLUME_DIR = fs.existsSync("/data") ? "/data" : __dirname;
const CRATES_FALLBACK_FILE =
  process.env.CRATES_DATA_FILE || path.join(VOLUME_DIR, "crates-fallback.json");

// Neutral, configurable currency & fun Robux reference (50 Coins = 1 R$ fun ref)
const CURRENCY_NAME = process.env.CURRENCY_NAME || "Coins";
const CURRENCY_ICON = process.env.CURRENCY_ICON || "🪙";
const FUN_ROBUX_PER_COIN = Number(process.env.FUN_ROBUX_PER_COIN || 0.02);
const COINS_PER_FUN_ROBUX = Math.round(1 / FUN_ROBUX_PER_COIN);

const INDEX_PER_PAGE = 15;
const PITY_THRESHOLD = 15; // Guaranteed Rare+ (Basic) or Epic+ (higher) on 15th dry pull

const CRATE_TYPES = {
  basic: {
    name: "🪵 Basic Crate",
    cost: 5,
    color: 0x8b5a2b,
    tagline: "Entry grind • Commons & Rares"
  },
  epic: {
    name: "✨ Epic Crate",
    cost: 22,
    color: 0x9b59b6,
    tagline: "Mid tier • Tough Epic chase"
  },
  mythic: {
    name: "🌌 Mythic Crate",
    cost: 80,
    color: 0xf1c40f,
    tagline: "High tier • Mythics & Epics"
  },
  legendary: {
    name: "⚡ Legendary Crate",
    cost: 260,
    color: 0xe67e22,
    tagline: "Brutal odds • High-value drops"
  },
  godly: {
    name: "👑 Godly Crate",
    cost: 700,
    color: 0xe74c3c,
    tagline: "Apex chase • Ultra-rare Godlies"
  }
};

const PET_POOL = [
  // Basic Tier
  { id: "slime", name: "Slime", rarity: "Common", emoji: "🟢", tier: "basic", weight: 90, value: 0.5 },
  { id: "bunny", name: "Bunny", rarity: "Common", emoji: "🐰", tier: "basic", weight: 75, value: 1 },
  { id: "cat", name: "Cat", rarity: "Common", emoji: "🐱", tier: "basic", weight: 70, value: 1.5 },
  { id: "dog", name: "Dog", rarity: "Common", emoji: "🐶", tier: "basic", weight: 70, value: 1.5 },
  { id: "hamster", name: "Hamster", rarity: "Common", emoji: "🐹", tier: "basic", weight: 60, value: 2 },
  { id: "fox", name: "Fox", rarity: "Rare", emoji: "🦊", tier: "basic", weight: 22, value: 4 },
  { id: "panda", name: "Panda", rarity: "Rare", emoji: "🐼", tier: "basic", weight: 16, value: 5.5 },
  { id: "snow_owl", name: "Snow Owl", rarity: "Rare", emoji: "🦉", tier: "basic", weight: 11, value: 7.5 },
  { id: "hedgehog", name: "Hedgehog", rarity: "Rare", emoji: "🦔", tier: "basic", weight: 8, value: 9 },

  // Epic Tier
  { id: "frost_wolf", name: "Frost Wolf", rarity: "Epic", emoji: "🐺", tier: "epic", weight: 45, value: 13 },
  { id: "phoenix", name: "Phoenix", rarity: "Epic", emoji: "🔥", tier: "epic", weight: 35, value: 18 },
  { id: "griffin", name: "Griffin", rarity: "Epic", emoji: "🦅", tier: "epic", weight: 28, value: 23 },
  { id: "thunder_eagle", name: "Thunder Eagle", rarity: "Epic", emoji: "⚡", tier: "epic", weight: 19, value: 32 },
  { id: "demon_bat", name: "Demon Bat", rarity: "Epic", emoji: "🦇", tier: "epic", weight: 13, value: 42 },
  { id: "venom_viper", name: "Venom Viper", rarity: "Epic", emoji: "🐍", tier: "epic", weight: 9, value: 52 },

  // Mythic Tier
  { id: "unicorn", name: "Unicorn", rarity: "Mythic", emoji: "🦄", tier: "mythic", weight: 30, value: 65 },
  { id: "shadow_dragon", name: "Shadow Dragon", rarity: "Mythic", emoji: "🐉", tier: "mythic", weight: 22, value: 85 },
  { id: "golden_tiger", name: "Golden Tiger", rarity: "Mythic", emoji: "🐅", tier: "mythic", weight: 13, value: 135 },
  { id: "cyber_mecha_titan", name: "Cyber Mecha Titan", rarity: "Mythic", emoji: "🤖", tier: "mythic", weight: 8, value: 195 },
  { id: "cosmic_nebula_beast", name: "Cosmic Nebula Beast", rarity: "Mythic", emoji: "🌌", tier: "mythic", weight: 4.5, value: 290 },
  { id: "starlight_lynx", name: "Starlight Lynx", rarity: "Mythic", emoji: "🐈‍⬛", tier: "mythic", weight: 2.5, value: 375 },

  // Legendary Tier
  { id: "crystal_phoenix", name: "Crystal Phoenix", rarity: "Legendary", emoji: "💎", tier: "legendary", weight: 24, value: 490 },
  { id: "celestial_kitsune", name: "Celestial Kitsune", rarity: "Legendary", emoji: "🦊", tier: "legendary", weight: 14, value: 720 },
  { id: "void_overlord", name: "Void Overlord", rarity: "Legendary", emoji: "🕳️", tier: "legendary", weight: 8, value: 1050 },
  { id: "astral_titan", name: "Astral Titan", rarity: "Legendary", emoji: "✨", tier: "legendary", weight: 4, value: 1500 },
  { id: "chrono_wyvern", name: "Chrono Wyvern", rarity: "Legendary", emoji: "🐲", tier: "legendary", weight: 1.8, value: 2100 },

  // Godly Tier
  { id: "infinite_godly_dominus", name: "Infinite Godly Dominus", rarity: "Godly", emoji: "👑", tier: "godly", weight: 10, value: 3000 },
  { id: "eternal_galaxy_dragon", name: "Eternal Galaxy Dragon", rarity: "Godly", emoji: "🪐", tier: "godly", weight: 4.5, value: 4800 },
  { id: "supreme_celestial_apex", name: "Supreme Celestial Apex", rarity: "Godly", emoji: "🌟", tier: "godly", weight: 1.2, value: 7500 }
];

const TIER_ORDER = ["basic", "epic", "mythic", "legendary", "godly"];
const RARITY_ORDER = ["Common", "Rare", "Epic", "Mythic", "Legendary", "Godly"];

const MUTATIONS = [
  { name: "Rainbow", tag: "🌈 RAINBOW", mult: 5.0, chance: 0.0025 },
  { name: "Golden", tag: "🌟 GOLDEN", mult: 3.0, chance: 0.01 },
  { name: "Shadow", tag: "🌑 SHADOW", mult: 2.2, chance: 0.03 },
  { name: "Shiny", tag: "✨ SHINY", mult: 1.6, chance: 0.08 }
];

const RARITY_BADGE = {
  Common: "⬜ Common",
  Rare: "🟦 Rare",
  Epic: "🟪 Epic",
  Mythic: "🟨 Mythic",
  Legendary: "🟧 Legendary",
  Godly: "🟥✨ GODLY"
};

const EVENT_PRESETS = {
  luck: { label: "🍀 2x Luck Event", luckMult: 2, mutationMult: 1, discount: 0, sellMult: 1 },
  mutation: { label: "🌈 2x Mutation Event", luckMult: 1, mutationMult: 2, discount: 0, sellMult: 1 },
  sale: { label: "💸 30% Off Crates", luckMult: 1, mutationMult: 1, discount: 0.3, sellMult: 1 },
  boom: { label: "💰 1.5x Sell Boom", luckMult: 1, mutationMult: 1, discount: 0, sellMult: 1.5 }
};

function loadFallbackStore() {
  try {
    if (!fs.existsSync(CRATES_FALLBACK_FILE)) return {};
    const raw = fs.readFileSync(CRATES_FALLBACK_FILE, "utf8").trim();
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

let fallbackStore = loadFallbackStore();

function saveFallbackStore() {
  try {
    fs.mkdirSync(path.dirname(CRATES_FALLBACK_FILE), { recursive: true });
    const tmp = `${CRATES_FALLBACK_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(fallbackStore, null, 2), "utf8");
    fs.renameSync(tmp, CRATES_FALLBACK_FILE);
  } catch (err) {
    console.error("[crates] Failed to save fallback store:", err);
  }
}

function getStore(guildId, getGuildData) {
  const key = String(guildId || "global_dm");
  let data = typeof getGuildData === "function" ? getGuildData(key) : null;
  if (!data || typeof data !== "object") {
    if (!fallbackStore[key]) fallbackStore[key] = {};
    data = fallbackStore[key];
  }
  if (!data.economy || typeof data.economy !== "object") data.economy = {};
  if (!data.pets || typeof data.pets !== "object") data.pets = {};
  if (!data.petDex || typeof data.petDex !== "object") data.petDex = {};
  if (!data.gachaEvents || typeof data.gachaEvents !== "object") data.gachaEvents = {};
  return data;
}

function persistStore(guildId, data, saveData) {
  if (typeof saveData === "function") {
    try {
      saveData();
    } catch (err) {
      console.error("[crates] saveData error:", err);
    }
  }
  if (guildId) {
    fallbackStore[String(guildId)] = {
      economy: data.economy,
      pets: data.pets,
      petDex: data.petDex,
      gachaEvents: data.gachaEvents
    };
    saveFallbackStore();
  }
}

function getActiveEvent(data) {
  const ev = data?.gachaEvents?.active;
  if (!ev || !ev.endsAt || Date.now() > ev.endsAt) return null;
  return ev;
}

function canManageEvents(message) {
  if (!message?.member || !message.guild) return false;
  const ownerId = botCore?.BOT_OWNER_ID || process.env.BOT_OWNER_ID || "";
  if (ownerId && message.author.id === ownerId) return true;
  if (typeof botCore?.isGuildStaff === "function" && botCore.isGuildStaff(message.member)) return true;
  return message.member.permissions.has(PermissionsBitField.Flags.ManageGuild);
}

function formatPct(pct) {
  return pct >= 10 ? `${pct.toFixed(1)}%` : `${pct.toFixed(2)}%`;
}

function formatCoins(amount) {
  const num = Number(amount) || 0;
  return Number.isInteger(num) ? `${num}` : num.toFixed(2);
}

function toFunRobux(coinAmount) {
  return ((Number(coinAmount) || 0) * FUN_ROBUX_PER_COIN).toFixed(2);
}

function getCrateCost(crateType, activeEvent) {
  const base = CRATE_TYPES[crateType]?.cost || 5;
  if (!activeEvent?.discount) return base;
  return Math.max(1, Math.round(base * (1 - activeEvent.discount)));
}

function buildPityBar(pity) {
  const clamped = Math.min(Math.max(0, Number(pity) || 0), PITY_THRESHOLD);
  const blocks = 10;
  const filled = Math.round((clamped / PITY_THRESHOLD) * blocks);
  return `${"█".repeat(filled)}${"░".repeat(blocks - filled)} \`${clamped}/${PITY_THRESHOLD}\``;
}

function getPetDisplayName(pet) {
  return pet.mutation ? `[${pet.mutation}] ${pet.name}` : pet.name;
}

function getPetIndexMap() {
  const map = new Map();
  PET_POOL.forEach((pet, i) => {
    map.set(pet.id || pet.name.toLowerCase(), { index: i + 1, pet });
  });
  return map;
}

function getOwnedCounts(userPets = []) {
  const counts = new Map();
  for (const p of userPets) {
    if (!p) continue;
    const key = p.id || String(p.name || "").toLowerCase();
    if (key) counts.set(key, (counts.get(key) || 0) + 1);
  }
  return counts;
}

function ensureAndSyncDex(data, userId) {
  if (!data.petDex || typeof data.petDex !== "object") data.petDex = {};
  if (!Array.isArray(data.petDex[userId])) data.petDex[userId] = [];

  const dexSet = new Set(data.petDex[userId]);
  let changed = false;
  const currentPets = Array.isArray(data.pets?.[userId]) ? data.pets[userId] : [];
  for (const p of currentPets) {
    if (!p) continue;
    const key = p.id || String(p.name || "").toLowerCase();
    if (key && !dexSet.has(key)) {
      dexSet.add(key);
      changed = true;
    }
  }
  if (changed) data.petDex[userId] = Array.from(dexSet);
  return { dexSet, changed };
}

function markPetIndexed(data, userId, pet) {
  const { dexSet } = ensureAndSyncDex(data, userId);
  const key = pet?.id || String(pet?.name || "").toLowerCase();
  if (!key) return false;
  const isNew = !dexSet.has(key);
  if (isNew) {
    dexSet.add(key);
    data.petDex[userId] = Array.from(dexSet);
  }
  return isNew;
}

function rollMutation(basePet, mutationMult = 1) {
  const roll = Math.random();
  let cumulative = 0;
  for (const m of MUTATIONS) {
    cumulative += m.chance * mutationMult;
    if (roll < cumulative) {
      return {
        ...basePet,
        mutation: m.name,
        mutationTag: m.tag,
        value: Number((basePet.value * m.mult).toFixed(2))
      };
    }
  }
  return { ...basePet, mutation: null, mutationTag: null };
}

function getCandidatePool(crateType, forcePity = false, luckMult = 1) {
  let pool;
  if (crateType === "basic") {
    pool = PET_POOL.filter((p) => p.tier === "basic").map((p) => ({
      ...p,
      effectiveWeight: p.rarity === "Rare" ? p.weight * 0.45 * luckMult : p.weight * 1.25
    }));
  } else if (crateType === "epic") {
    pool = PET_POOL.filter((p) => p.tier === "basic" || p.tier === "epic").map((p) => ({
      ...p,
      effectiveWeight: p.tier === "epic" ? p.weight * 0.65 * luckMult : p.weight * 1.35
    }));
  } else if (crateType === "mythic") {
    pool = PET_POOL.filter((p) => ["basic", "epic", "mythic"].includes(p.tier)).map((p) => {
      if (p.tier === "mythic") return { ...p, effectiveWeight: p.weight * 0.55 * luckMult };
      if (p.tier === "epic") return { ...p, effectiveWeight: p.weight * 1.1 };
      return { ...p, effectiveWeight: p.weight * 0.5 };
    });
  } else if (crateType === "legendary") {
    pool = PET_POOL.filter((p) => ["epic", "mythic", "legendary"].includes(p.tier)).map((p) => {
      if (p.tier === "legendary") return { ...p, effectiveWeight: p.weight * 0.5 * luckMult };
      if (p.tier === "mythic") return { ...p, effectiveWeight: p.weight * 0.9 };
      return { ...p, effectiveWeight: p.weight * 0.85 };
    });
  } else {
    pool = PET_POOL.filter((p) => ["mythic", "legendary", "godly"].includes(p.tier)).map((p) => {
      if (p.tier === "godly") return { ...p, effectiveWeight: p.weight * 0.45 * luckMult };
      if (p.tier === "legendary") return { ...p, effectiveWeight: p.weight * 0.85 };
      return { ...p, effectiveWeight: p.weight * 1.1 };
    });
  }

  if (forcePity) {
    const filtered =
      crateType === "basic"
        ? pool.filter((p) => p.rarity !== "Common")
        : pool.filter((p) => ["Epic", "Mythic", "Legendary", "Godly"].includes(p.rarity));
    if (filtered.length > 0) return filtered;
  }

  return pool;
}

function getCrateOddsCompact(crateType, activeEvent = null) {
  const pool = getCandidatePool(crateType, false, activeEvent?.luckMult || 1);
  const totalWeight = pool.reduce((sum, p) => sum + p.effectiveWeight, 0) || 1;
  const rarityWeights = new Map();
  for (const p of pool) {
    rarityWeights.set(p.rarity, (rarityWeights.get(p.rarity) || 0) + p.effectiveWeight);
  }
  return RARITY_ORDER.filter((r) => (rarityWeights.get(r) || 0) > 0)
    .map((r) => {
      const pct = (rarityWeights.get(r) / totalWeight) * 100;
      const shortLabel = RARITY_BADGE[r].replace(/^[^\s]+\s/, "");
      return `${shortLabel} **${formatPct(pct)}**`;
    })
    .join(" · ");
}

function rollPetWithOdds(crateType, pityCount = 0, activeEvent = null) {
  const triggeredPity = pityCount + 1 >= PITY_THRESHOLD;
  const luckMult = activeEvent?.luckMult || 1;
  const mutationMult = activeEvent?.mutationMult || 1;
  const candidates = getCandidatePool(crateType, triggeredPity, luckMult);
  const totalWeight = candidates.reduce((sum, p) => sum + p.effectiveWeight, 0);
  let r = Math.random() * totalWeight;
  let chosen = candidates[0];

  for (const pet of candidates) {
    if (r < pet.effectiveWeight) {
      chosen = pet;
      break;
    }
    r -= pet.effectiveWeight;
  }

  const rarityWeight = candidates
    .filter((p) => p.rarity === chosen.rarity)
    .reduce((sum, p) => sum + p.effectiveWeight, 0);

  const rarityPct = formatPct((rarityWeight / totalWeight) * 100);
  const petPct = formatPct((chosen.effectiveWeight / totalWeight) * 100);
  const { effectiveWeight, ...cleanPet } = chosen;
  const mutatedPet = rollMutation(cleanPet, mutationMult);

  return { pet: mutatedPet, rarityPct, petPct, triggeredPity };
}

function findFusionCandidate(userPets = []) {
  const groups = new Map();
  userPets.forEach((pet, index) => {
    if (!pet || pet.locked || pet.tier === "godly") return;
    const key = pet.id || pet.name.toLowerCase();
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ pet, index });
  });

  let bestGroup = null;
  for (const entries of groups.values()) {
    if (entries.length >= 3) {
      entries.sort((a, b) => (Number(a.pet.value) || 0) - (Number(b.pet.value) || 0));
      if (!bestGroup || (Number(entries[0].pet.value) || 0) < (Number(bestGroup[0].pet.value) || 0)) {
        bestGroup = entries;
      }
    }
  }
  return bestGroup ? bestGroup.slice(0, 3) : null;
}

function executeFusion(userPets, mutationMult = 1) {
  const trio = findFusionCandidate(userPets);
  if (!trio) return null;

  const basePet = trio[0].pet;
  const idx = TIER_ORDER.indexOf(basePet.tier);
  const nextTier = TIER_ORDER[Math.min(TIER_ORDER.length - 1, Math.max(0, idx + 1))];
  const nextPool = PET_POOL.filter((p) => p.tier === nextTier);
  const baseReward = nextPool[Math.floor(Math.random() * nextPool.length)] || PET_POOL[0];

  let fusedPet = { ...baseReward, mutation: null, mutationTag: null };
  if (Math.random() < 0.2 * mutationMult) {
    fusedPet = rollMutation(baseReward, mutationMult);
    if (!fusedPet.mutation) {
      fusedPet = {
        ...baseReward,
        mutation: "Shiny",
        mutationTag: "✨ SHINY",
        value: Number((baseReward.value * 1.6).toFixed(2))
      };
    }
  }

  for (const i of trio.map((t) => t.index).sort((a, b) => b - a)) {
    userPets.splice(i, 1);
  }
  userPets.push(fusedPet);
  return { consumedName: `${basePet.emoji} ${basePet.name}`, fusedPet };
}

function getTotalIndexPages() {
  return Math.max(1, Math.ceil(PET_POOL.length / INDEX_PER_PAGE));
}

function buildIndexRow(page, totalPages) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId("dex_prev_page").setLabel("◀️ Prev").setStyle(ButtonStyle.Secondary).setDisabled(page <= 1),
    new ButtonBuilder().setCustomId("dex_next_page").setLabel("Next ▶️").setStyle(ButtonStyle.Secondary).setDisabled(page >= totalPages)
  );
}

function buildIndexEmbed(user, data, userId, page = 1) {
  const totalPages = getTotalIndexPages();
  const safePage = Math.min(Math.max(1, page), totalPages);
  const start = (safePage - 1) * INDEX_PER_PAGE;
  const slice = PET_POOL.slice(start, start + INDEX_PER_PAGE);

  const userPets = Array.isArray(data.pets?.[userId]) ? data.pets[userId] : [];
  const { dexSet } = ensureAndSyncDex(data, userId);
  const ownedCounts = getOwnedCounts(userPets);

  let indexedCount = 0;
  for (const pet of PET_POOL) {
    if (dexSet.has(pet.id || pet.name.toLowerCase())) indexedCount++;
  }
  const pct = Math.round((indexedCount / PET_POOL.length) * 100);

  const lines = slice.map((pet, idx) => {
    const num = String(start + idx + 1).padStart(2, "0");
    const key = pet.id || pet.name.toLowerCase();
    const owned = ownedCounts.get(key) || 0;
    const isIndexed = dexSet.has(key);
    const status = owned > 0 ? `✅ **Indexed** *(x${owned})*` : isIndexed ? "📘 **Indexed** *(sold/fused)*" : "❓ *Not indexed*";
    return `\`#${num}\` ${pet.emoji} **${pet.name}** (\`${pet.rarity}\`) • ${formatCoins(pet.value)} ${CURRENCY_NAME} • ${status}`;
  });

  return {
    page: safePage,
    totalPages,
    embed: new EmbedBuilder()
      .setTitle(`📖 ${user.username}'s Pet Index`)
      .setColor(0x9b59b6)
      .setDescription(
        `**${indexedCount}/${PET_POOL.length}** (**${pct}%**) • *Permanent discoveries*\n` +
        `Fun rate: \`${COINS_PER_FUN_ROBUX} ${CURRENCY_NAME} = 1 R$\`\n\n` +
        lines.join("\n")
      )
      .setFooter({ text: `Page ${safePage}/${totalPages}` })
      .setTimestamp()
  };
}

function buildCrateHubEmbed(prefix, balance, pity, dexCount, activeEvent, botName) {
  const eventBanner = activeEvent
    ? `\n🎉 **LIVE EVENT:** ${activeEvent.label} (ends <t:${Math.floor(activeEvent.endsAt / 1000)}:R>)`
    : "";

  return new EmbedBuilder()
    .setTitle("🎰 Gacha Arcade")
    .setColor(0x5865f2)
    .setDescription(
      `${CURRENCY_ICON} **Wallet:** \`${formatCoins(balance)} ${CURRENCY_NAME}\` *(~${toFunRobux(balance)} R$ fun)* • 📖 **Dex:** \`${dexCount}/${PET_POOL.length}\`\n` +
      `🎯 **Pity:** ${buildPityBar(pity)}${eventBanner}`
    )
    .addFields(
      { name: `🪵 Basic • ${getCrateCost("basic", activeEvent)} ${CURRENCY_NAME}`, value: CRATE_TYPES.basic.tagline, inline: true },
      { name: `✨ Epic • ${getCrateCost("epic", activeEvent)} ${CURRENCY_NAME}`, value: CRATE_TYPES.epic.tagline, inline: true },
      { name: `🌌 Mythic • ${getCrateCost("mythic", activeEvent)} ${CURRENCY_NAME}`, value: CRATE_TYPES.mythic.tagline, inline: true },
      { name: `⚡ Legendary • ${getCrateCost("legendary", activeEvent)} ${CURRENCY_NAME}`, value: CRATE_TYPES.legendary.tagline, inline: true },
      { name: `👑 Godly • ${getCrateCost("godly", activeEvent)} ${CURRENCY_NAME}`, value: CRATE_TYPES.godly.tagline, inline: true },
      { name: "🧭 Commands", value: `\`${prefix}pets\` \`${prefix}fuse\` \`${prefix}lock\` \`${prefix}sellall\``, inline: true }
    )
    .setFooter({ text: `${botName} • Tap 'Odds & Pets' for crate % • Page 1/2` });
}

function buildInfoPageEmbed(prefix, activeEvent, botName) {
  const oddsBlock = Object.entries(CRATE_TYPES)
    .map(([k, c]) => `• **${c.name}** *(${getCrateCost(k, activeEvent)} ${CURRENCY_NAME})* → ${getCrateOddsCompact(k, activeEvent)}`)
    .join("\n");

  return new EmbedBuilder()
    .setTitle("📖 Crate Odds, Mutations & Events")
    .setColor(0x9b59b6)
    .setDescription(
      `**Crate Rarity Chances**\n${oddsBlock}\n\n` +
      `**Mutations**\n✨ Shiny \`8%\` (**1.6x**) · 🌑 Shadow \`3%\` (**2.2x**) · 🌟 Golden \`1%\` (**3x**) · 🌈 Rainbow \`0.25%\` (**5x**)`
    )
    .addFields({
      name: "⚙️ How It Works",
      value:
        `• **Pity (\`${PITY_THRESHOLD}\`):** Guarantees Rare+ (Basic) or Epic+ (higher crates).\n` +
        `• **Fuse (\`${prefix}fuse\`):** Merge 3 unlocked dupes into 1 higher-tier pet.\n` +
        `• **Events (\`${prefix}crates event <luck|mutation|sale|boom|off> [minutes]\`):** Staff can launch timed boosts.`
    })
    .setFooter({ text: `${botName} • Fun rate: ${COINS_PER_FUN_ROBUX} ${CURRENCY_NAME} = 1 R$ • Page 2/2` });
}

function buildShopComponents(page = 1, activeEvent = null, disabled = false) {
  const row1 = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId("open_crate_basic").setLabel(`🪵 Basic (${getCrateCost("basic", activeEvent)})`).setStyle(ButtonStyle.Secondary).setDisabled(disabled),
    new ButtonBuilder().setCustomId("open_crate_epic").setLabel(`✨ Epic (${getCrateCost("epic", activeEvent)})`).setStyle(ButtonStyle.Primary).setDisabled(disabled),
    new ButtonBuilder().setCustomId("open_crate_mythic").setLabel(`🌌 Mythic (${getCrateCost("mythic", activeEvent)})`).setStyle(ButtonStyle.Success).setDisabled(disabled)
  );
  const row2 = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId("open_crate_legendary").setLabel(`⚡ Legendary (${getCrateCost("legendary", activeEvent)})`).setStyle(ButtonStyle.Primary).setDisabled(disabled),
    new ButtonBuilder().setCustomId("open_crate_godly").setLabel(`👑 Godly (${getCrateCost("godly", activeEvent)})`).setStyle(ButtonStyle.Danger).setDisabled(disabled),
    new ButtonBuilder().setCustomId("gacha_toggle_page").setLabel(page === 2 ? "🎰 Crates" : "📖 Odds & Pets").setStyle(page === 2 ? ButtonStyle.Success : ButtonStyle.Secondary).setDisabled(disabled)
  );
  const row3 = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId("gacha_quick_fuse").setLabel("⚗️ Fuse 3").setStyle(ButtonStyle.Secondary).setDisabled(disabled),
    new ButtonBuilder().setCustomId("gacha_quick_flip").setLabel("🎲 Flip (10)").setStyle(ButtonStyle.Secondary).setDisabled(disabled),
    new ButtonBuilder().setCustomId("gacha_sell_unlocked").setLabel("💸 Sell All").setStyle(ButtonStyle.Danger).setDisabled(disabled)
  );
  return [row1, row2, row3];
}

async function execute(message, args = [], prefix = "?", getGuildData, saveData) {
  if (!message.guild) return;

  const guildId = message.guild.id;
  const data = getStore(guildId, getGuildData);
  const userId = message.author.id;
  const botName = message.client?.user?.username || "Bot";

  if (!data.economy[userId]) {
    data.economy[userId] = { balance: 0, coins: 0, lastDaily: 0, gachaPity: 0 };
  }
  if (typeof data.economy[userId].gachaPity !== "number") data.economy[userId].gachaPity = 0;

  const { changed: dexSynced } = ensureAndSyncDex(data, userId);
  if (dexSynced) persistStore(guildId, data, saveData);

  const invokedCmd = message.content.startsWith(prefix)
    ? message.content.slice(prefix.length).trim().split(/\s+/)[0]?.toLowerCase()
    : "";
  const firstArg = (args[0] || "").toLowerCase();
  const secondArg = (args[1] || "").toLowerCase();

  // EVENT ADMIN SUBCOMMAND (?crates event <luck|mutation|sale|boom|off> [minutes])
  if (firstArg === "event" || invokedCmd === "gachaevent") {
    if (!canManageEvents(message)) {
      return message.reply("❌ You need **Manage Guild** or a Staff role to control gacha events.");
    }
    const mode = firstArg === "event" ? secondArg : firstArg;
    if (["off", "stop", "clear"].includes(mode)) {
      delete data.gachaEvents.active;
      persistStore(guildId, data, saveData);
      return message.reply("🛑 Stopped the active gacha event.");
    }
    const preset = EVENT_PRESETS[mode];
    if (!preset) {
      return message.reply(`❌ Usage: \`${prefix}crates event <luck|mutation|sale|boom|off> [minutes]\``);
    }
    const minutes = Math.min(Math.max(Number.parseInt(args[2], 10) || 30, 1), 1440);
    data.gachaEvents.active = {
      ...preset,
      key: mode,
      endsAt: Date.now() + minutes * 60_000
    };
    persistStore(guildId, data, saveData);
    return message.reply(`🎉 Started **${preset.label}** for **${minutes} minutes**!`);
  }

  // INDEX (?index)
  if (["index", "dex", "pokedex"].includes(invokedCmd) || ["index", "dex", "pokedex"].includes(firstArg)) {
    const pageArg = ["index", "dex", "pokedex"].includes(firstArg) ? Number.parseInt(args[1], 10) : Number.parseInt(firstArg, 10);
    let { page: currentPage, totalPages, embed } = buildIndexEmbed(message.author, data, userId, Number.isNaN(pageArg) ? 1 : pageArg);
    const indexMsg = await message.reply({ embeds: [embed], components: [buildIndexRow(currentPage, totalPages)] });

    const dexCollector = indexMsg.createMessageComponentCollector({
      componentType: ComponentType.Button,
      filter: (i) => i.user.id === userId,
      time: 120_000
    });

    dexCollector.on("collect", async (i) => {
      if (i.customId === "dex_prev_page") currentPage = Math.max(1, currentPage - 1);
      else if (i.customId === "dex_next_page") currentPage = Math.min(totalPages, currentPage + 1);
      else return;
      const built = buildIndexEmbed(message.author, getStore(guildId, getGuildData), userId, currentPage);
      currentPage = built.page;
      totalPages = built.totalPages;
      await i.update({ embeds: [built.embed], components: [buildIndexRow(currentPage, totalPages)] });
    });

    dexCollector.on("end", () => indexMsg.edit({ components: [] }).catch(() => null));
    return indexMsg;
  }

  // LOCK / UNLOCK
  if (["lock", "unlock"].includes(invokedCmd) || ["lock", "unlock"].includes(firstArg)) {
    const numArg = ["lock", "unlock"].includes(firstArg) ? args[1] : args[0];
    const petIndex = Number.parseInt(numArg, 10) - 1;
    const userPets = data.pets[userId] || [];
    if (Number.isNaN(petIndex) || petIndex < 0 || petIndex >= userPets.length) {
      return message.reply(`❌ Usage: \`${prefix}lock [pet number]\``);
    }
    const target = userPets[petIndex];
    target.locked = invokedCmd === "unlock" || firstArg === "unlock" ? false : !target.locked;
    persistStore(guildId, data, saveData);
    return message.reply(target.locked ? `🔒 Locked ${target.emoji} **${getPetDisplayName(target)}**.` : `🔓 Unlocked ${target.emoji} **${getPetDisplayName(target)}**.`);
  }

  // FUSE
  if (["fuse", "upgrade"].includes(invokedCmd) || ["fuse", "upgrade"].includes(firstArg)) {
    const activeEvent = getActiveEvent(data);
    const userPets = data.pets[userId] || [];
    const result = executeFusion(userPets, activeEvent?.mutationMult || 1);
    if (!result) return message.reply("⚗️ Need **3 unlocked duplicate pets** (below Godly) to fuse.");
    const isNew = markPetIndexed(data, userId, result.fusedPet);
    persistStore(guildId, data, saveData);
    return message.reply(
      `⚗️ Fused **3x ${result.consumedName}** → ${result.fusedPet.emoji} **${getPetDisplayName(result.fusedPet)}** (\`${result.fusedPet.rarity}\`) • **${formatCoins(result.fusedPet.value)} ${CURRENCY_NAME}**` +
      (isNew ? "\n📖 **NEW INDEX ENTRY!**" : "")
    );
  }

  // GAMBLE / FLIP
  if (["gamble", "flip"].includes(invokedCmd) || ["gamble", "flip"].includes(firstArg)) {
    const amtArg = ["gamble", "flip"].includes(firstArg) ? args[1] : args[0];
    const currentBal = Number(data.economy[userId].balance) || 0;
    const bet = amtArg === "all" ? Math.min(currentBal, 500) : Number(amtArg);
    if (!Number.isFinite(bet) || bet < 1 || bet > 500) {
      return message.reply(`🎲 Usage: \`${prefix}gamble [1 - 500]\` (45% chance to 2x)`);
    }
    if (currentBal < bet) return message.reply(`❌ You only have **${formatCoins(currentBal)} ${CURRENCY_NAME}**.`);
    const won = Math.random() < 0.45;
    data.economy[userId].balance = Number((won ? currentBal + bet : currentBal - bet).toFixed(2));
    persistStore(guildId, data, saveData);
    return message.reply(
      won
        ? `🎲 **HEADS — WON +${formatCoins(bet)} ${CURRENCY_NAME}!** • Balance: \`${formatCoins(data.economy[userId].balance)} ${CURRENCY_NAME}\``
        : `💀 **TAILS — LOST -${formatCoins(bet)} ${CURRENCY_NAME}.** • Balance: \`${formatCoins(data.economy[userId].balance)} ${CURRENCY_NAME}\``
    );
  }

  // SELL ALL
  if (["sellall", "sell-all", "sellpetsall"].includes(invokedCmd) || ["sellall", "sell-all"].includes(firstArg)) {
    const activeEvent = getActiveEvent(data);
    const sellMult = activeEvent?.sellMult || 1;
    const userPets = Array.isArray(data.pets[userId]) ? data.pets[userId] : [];
    const toSell = userPets.filter((p) => !p?.locked);
    const kept = userPets.filter((p) => p?.locked);
    if (!toSell.length) return message.reply(userPets.length ? "🔒 All pets are locked." : "🎒 No pets to sell.");
    const earned = Number((toSell.reduce((s, p) => s + (Number(p?.value) || 0.5), 0) * sellMult).toFixed(2));
    data.pets[userId] = kept;
    data.economy[userId].balance = Number(((Number(data.economy[userId].balance) || 0) + earned).toFixed(2));
    persistStore(guildId, data, saveData);
    return message.reply(
      `💸 Sold **${toSell.length}** pet(s) for **+${formatCoins(earned)} ${CURRENCY_NAME}** *(~${toFunRobux(earned)} R$ fun)*` +
      (kept.length ? ` • 🔒 Kept **${kept.length}**` : "") +
      `\n${CURRENCY_ICON} Balance: \`${formatCoins(data.economy[userId].balance)} ${CURRENCY_NAME}\``
    );
  }

  // SELL SINGLE
  if (["sell", "sellpet"].includes(invokedCmd) || ["sell", "sellpet"].includes(firstArg)) {
    const activeEvent = getActiveEvent(data);
    const sellMult = activeEvent?.sellMult || 1;
    const indexArg = ["sell", "sellpet"].includes(firstArg) ? args[1] : args[0];
    const petIndex = Number.parseInt(indexArg, 10) - 1;
    const userPets = data.pets[userId] || [];
    if (Number.isNaN(petIndex) || petIndex < 0 || petIndex >= userPets.length) {
      return message.reply(`❌ Usage: \`${prefix}sell [pet number]\``);
    }
    const [sold] = userPets.splice(petIndex, 1);
    const earned = Number(((Number(sold.value) || 0.5) * sellMult).toFixed(2));
    data.economy[userId].balance = Number(((Number(data.economy[userId].balance) || 0) + earned).toFixed(2));
    persistStore(guildId, data, saveData);
    return message.reply(`💰 Sold ${sold.emoji} **${getPetDisplayName(sold)}** for **+${formatCoins(earned)} ${CURRENCY_NAME}**.`);
  }

  // INVENTORY (?pets)
  if (["pets", "inventory", "inv"].includes(invokedCmd) || ["pets", "inventory", "inv"].includes(firstArg)) {
    const userPets = data.pets[userId] || [];
    if (!userPets.length) return message.reply(`🎒 Empty bag — use \`${prefix}crates\` to pull pets.`);
    const indexMap = getPetIndexMap();
    const lines = userPets.slice(0, 15).map((p, idx) => {
      const dexEntry = indexMap.get(p.id || p.name.toLowerCase());
      const tag = dexEntry ? `#${String(dexEntry.index).padStart(2, "0")}` : "#??";
      return `**#${idx + 1}** \`${tag}\` ${p.locked ? "🔒 " : ""}${p.emoji} **${getPetDisplayName(p)}** (\`${p.rarity}\`) • ${formatCoins(p.value)} ${CURRENCY_NAME}`;
    });
    const totalWorth = userPets.reduce((s, p) => s + (Number(p?.value) || 0), 0);
    return message.reply({
      embeds: [
        new EmbedBuilder()
          .setTitle(`🎒 ${message.author.username}'s Pets`)
          .setColor(0x5865f2)
          .setDescription(lines.join("\n"))
          .setFooter({ text: `${userPets.length} pets • Worth ${formatCoins(totalWorth)} ${CURRENCY_NAME}` })
          .setTimestamp()
      ]
    });
  }

  // GACHA ARCADE HUB (?crates)
  let currentPage = ["info", "help", "odds"].includes(firstArg) ? 2 : 1;
  const activeEvent = getActiveEvent(data);
  const { dexSet } = ensureAndSyncDex(data, userId);

  const hubEmbed =
    currentPage === 2
      ? buildInfoPageEmbed(prefix, activeEvent, botName)
      : buildCrateHubEmbed(prefix, data.economy[userId].balance, data.economy[userId].gachaPity, dexSet.size, activeEvent, botName);

  const hubMsg = await message.reply({
    embeds: [hubEmbed],
    components: buildShopComponents(currentPage, activeEvent)
  });

  const collector = hubMsg.createMessageComponentCollector({
    componentType: ComponentType.Button,
    time: 180_000
  });

  collector.on("collect", async (i) => {
    if (i.user.id !== userId) {
      return i.reply({ content: `❌ Run \`${prefix}crates\` to open your own arcade.`, flags: EPHEMERAL_FLAG });
    }

    const freshData = getStore(guildId, getGuildData);
    if (!freshData.economy[userId]) {
      freshData.economy[userId] = { balance: 0, coins: 0, lastDaily: 0, gachaPity: 0 };
    }
    if (!Array.isArray(freshData.pets[userId])) freshData.pets[userId] = [];
    const liveEvent = getActiveEvent(freshData);

    // Toggle Page 1 / 2
    if (i.customId === "gacha_toggle_page") {
      currentPage = currentPage === 1 ? 2 : 1;
      const { dexSet: ds } = ensureAndSyncDex(freshData, userId);
      const nextEmbed =
        currentPage === 2
          ? buildInfoPageEmbed(prefix, liveEvent, botName)
          : buildCrateHubEmbed(prefix, freshData.economy[userId].balance, freshData.economy[userId].gachaPity, ds.size, liveEvent, botName);
      return i.update({ embeds: [nextEmbed], components: buildShopComponents(currentPage, liveEvent) });
    }

    // Quick Fuse
    if (i.customId === "gacha_quick_fuse") {
      const res = executeFusion(freshData.pets[userId], liveEvent?.mutationMult || 1);
      if (!res) return i.reply({ content: "⚗️ Need 3 unlocked duplicate pets to fuse.", flags: EPHEMERAL_FLAG });
      markPetIndexed(freshData, userId, res.fusedPet);
      persistStore(guildId, freshData, saveData);
      return i.reply({
        content: `⚗️ Fused **3x ${res.consumedName}** → ${res.fusedPet.emoji} **${getPetDisplayName(res.fusedPet)}** (\`${res.fusedPet.rarity}\`) • **${formatCoins(res.fusedPet.value)} ${CURRENCY_NAME}**`,
        flags: EPHEMERAL_FLAG
      });
    }

    // Quick Flip (10)
    if (i.customId === "gacha_quick_flip") {
      const bal = Number(freshData.economy[userId].balance) || 0;
      if (bal < 10) return i.reply({ content: `❌ Need at least **10 ${CURRENCY_NAME}** to flip.`, flags: EPHEMERAL_FLAG });
      const won = Math.random() < 0.45;
      freshData.economy[userId].balance = Number((won ? bal + 10 : bal - 10).toFixed(2));
      persistStore(guildId, freshData, saveData);
      return i.reply({
        content: won
          ? `🎲 **HEADS — +10 ${CURRENCY_NAME}!** Balance: \`${formatCoins(freshData.economy[userId].balance)}\``
          : `💀 **TAILS — -10 ${CURRENCY_NAME}.** Balance: \`${formatCoins(freshData.economy[userId].balance)}\``,
        flags: EPHEMERAL_FLAG
      });
    }

    // Quick Sell All
    if (i.customId === "gacha_sell_unlocked") {
      const sellMult = liveEvent?.sellMult || 1;
      const toSell = freshData.pets[userId].filter((p) => !p?.locked);
      const kept = freshData.pets[userId].filter((p) => p?.locked);
      if (!toSell.length) return i.reply({ content: "🎒 No unlocked pets to sell.", flags: EPHEMERAL_FLAG });
      const earned = Number((toSell.reduce((s, p) => s + (Number(p?.value) || 0.5), 0) * sellMult).toFixed(2));
      freshData.pets[userId] = kept;
      freshData.economy[userId].balance = Number(((Number(freshData.economy[userId].balance) || 0) + earned).toFixed(2));
      persistStore(guildId, freshData, saveData);
      return i.reply({
        content: `💸 Sold **${toSell.length}** pet(s) for **+${formatCoins(earned)} ${CURRENCY_NAME}**! Balance: \`${formatCoins(freshData.economy[userId].balance)}\``,
        flags: EPHEMERAL_FLAG
      });
    }

    // Open Crate
    if (i.customId.startsWith("open_crate_")) {
      const crateType = i.customId.replace("open_crate_", "");
      const crate = CRATE_TYPES[crateType];
      if (!crate) return;

      const cost = getCrateCost(crateType, liveEvent);
      const bal = Number(freshData.economy[userId].balance) || 0;
      if (bal < cost) {
        return i.reply({ content: `❌ Need **${cost} ${CURRENCY_NAME}** for ${crate.name} (you have \`${formatCoins(bal)}\`).`, flags: EPHEMERAL_FLAG });
      }

      const currentPity = Number(freshData.economy[userId].gachaPity) || 0;
      const { pet, rarityPct, petPct, triggeredPity } = rollPetWithOdds(crateType, currentPity, liveEvent);

      freshData.economy[userId].balance = Number((bal - cost).toFixed(2));
      freshData.economy[userId].gachaPity = triggeredPity || ["Epic", "Mythic", "Legendary", "Godly"].includes(pet.rarity) ? 0 : currentPity + 1;
      freshData.pets[userId].push(pet);
      const isNew = markPetIndexed(freshData, userId, pet);
      persistStore(guildId, freshData, saveData);

      const pullEmbed = new EmbedBuilder()
        .setTitle(`${crate.name} Opened!`)
        .setColor(crate.color)
        .setDescription(
          `${pet.emoji} **${getPetDisplayName(pet)}** — ${RARITY_BADGE[pet.rarity] || pet.rarity}\n` +
          `💰 Value: **${formatCoins(pet.value)} ${CURRENCY_NAME}** *(~${toFunRobux(pet.value)} R$ fun)*\n` +
          `📊 Odds: Rarity \`${rarityPct}\` • Pet \`${petPct}\`` +
          (triggeredPity ? "\n🎯 **PITY HIT!**" : "") +
          (isNew ? "\n📖 **NEW INDEX ENTRY!**" : "")
        )
        .addFields(
          { name: "Wallet", value: `\`${formatCoins(freshData.economy[userId].balance)} ${CURRENCY_NAME}\``, inline: true },
          { name: "Pity", value: buildPityBar(freshData.economy[userId].gachaPity), inline: true }
        )
        .setFooter({ text: `${botName} • Gacha Arcade` });

      return i.update({ embeds: [pullEmbed], components: buildShopComponents(1, liveEvent) });
    }
  });

  collector.on("end", () => {
    hubMsg.edit({ components: buildShopComponents(currentPage, activeEvent, true) }).catch(() => null);
  });

  return hubMsg;
}

module.exports = {
  name: "crates",
  aliases: ["crate", "gacha", "pets", "pet", "inv", "inventory", "sell", "sellall", "index", "dex", "fuse", "lock", "unlock", "gamble", "flip", "gachaevent"],
  description: "Advanced gacha crates, pets, mutations, fusion, index, and timed server events.",
  execute
};
