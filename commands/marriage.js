const fs = require("fs");
const path = require("path");
const {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  SlashCommandBuilder,
  MessageFlags
} = require("discord.js");

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
const VOLUME_DIR = fs.existsSync("/data") ? "/data" : __dirname;
const MARRY_FALLBACK_FILE =
  process.env.MARRY_DATA_FILE || path.join(VOLUME_DIR, "marry-fallback.json");
const CODE_RING_OWNER_ID = process.env.CODE_RING_OWNER_ID || "";

const RINGS = {
  wood: { name: "🪵 Wooden Ring", price: 5, img: "https://cdn-icons-png.flaticon.com/512/3504/3504381.png" },
  onion: { name: "🍟 Onion Ring", price: 150, img: "https://cdn-icons-png.flaticon.com/512/2553/2553691.png" },
  code: { name: "💻 Binary Code Band", price: 5000, img: "https://cdn-icons-png.flaticon.com/512/2103/2103633.png", exclusiveEnv: true },
  skibidi: { name: "🌀 Glitch Ring", price: 10, img: "https://cdn-icons-png.flaticon.com/512/2553/2553691.png" },
  glow: { name: "✨ Glow-in-the-Dark Ring", price: 50000, img: "https://cdn-icons-png.flaticon.com/512/2904/2904838.png" },
  supernova: { name: "🌌 Supernova Diamond Ring", price: 1000000, img: "https://cdn-icons-png.flaticon.com/512/1086/1086741.png" }
};

function loadFallback() {
  try {
    if (!fs.existsSync(MARRY_FALLBACK_FILE)) return {};
    const raw = fs.readFileSync(MARRY_FALLBACK_FILE, "utf8").trim();
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

let fallbackStore = loadFallback();

function saveFallback() {
  try {
    fs.mkdirSync(path.dirname(MARRY_FALLBACK_FILE), { recursive: true });
    const tmp = `${MARRY_FALLBACK_FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(fallbackStore, null, 2), "utf8");
    fs.renameSync(tmp, MARRY_FALLBACK_FILE);
  } catch (err) {
    console.error("[marry] Failed saving fallback:", err);
  }
}

function getGuildStore(guildId, getGuildData) {
  const key = String(guildId || "global_dm");
  let data = typeof getGuildData === "function" ? getGuildData(key) : null;
  if (!data || typeof data !== "object") {
    if (!fallbackStore[key]) fallbackStore[key] = {};
    data = fallbackStore[key];
  }
  if (!data.marriages || typeof data.marriages !== "object") data.marriages = {};
  if (!data.marriageCooldowns || typeof data.marriageCooldowns !== "object") data.marriageCooldowns = {};
  if (!data.adoptions || typeof data.adoptions !== "object") data.adoptions = {};
  if (!data.economy || typeof data.economy !== "object") data.economy = {};
  return data;
}

function persistGuildStore(guildId, data, saveData) {
  const key = String(guildId || "global_dm");
  if (typeof saveData === "function") {
    try {
      saveData(key, data);
    } catch (err) {
      console.error("[marry] saveData error:", err);
    }
  }
  fallbackStore[key] = {
    marriages: data.marriages,
    marriageCooldowns: data.marriageCooldowns,
    adoptions: data.adoptions,
    economy: data.economy
  };
  saveFallback();
}

function formatDuration(ms) {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const min = Math.floor(sec / 60);
  const hr = Math.floor(min / 60);
  const day = Math.floor(hr / 24);
  if (day > 0) return `${day}d ${hr % 24}h`;
  if (hr > 0) return `${hr}h ${min % 60}m`;
  return `${min}m ${sec % 60}s`;
}

function resolveLabel(guild, userId, fallbackTag = null) {
  if (fallbackTag) return fallbackTag;
  const member = guild?.members?.cache?.get(userId);
  if (member?.user?.username) return member.user.username;
  return `User ${String(userId).slice(-4)}`;
}

function buildFamilyTreeBlock(data, guild, targetUser) {
  const marriages = data.marriages || {};
  const adoptions = data.adoptions || {};
  const targetId = targetUser.id;

  const marriage = marriages[targetId] || null;
  const spouseId = marriage?.partnerId || null;
  const spouseLabel = spouseId ? resolveLabel(guild, spouseId, marriage.partnerTag) : null;

  // Parents: users whose adoptions list includes targetId
  const parentIds = Object.entries(adoptions)
    .filter(([, kids]) => Array.isArray(kids) && kids.includes(targetId))
    .map(([parentId]) => parentId);

  // Children: union of targetId's adopted kids and spouse's adopted kids
  const childIdSet = new Set();
  const ownKids = Array.isArray(adoptions[targetId]) ? adoptions[targetId] : [];
  ownKids.forEach((id) => childIdSet.add(id));
  if (spouseId && Array.isArray(adoptions[spouseId])) {
    adoptions[spouseId].forEach((id) => childIdSet.add(id));
  }
  const childIds = Array.from(childIdSet);

  const lines = [];
  if (parentIds.length > 0) {
    lines.push(`Parents: ${parentIds.map((id) => `<@${id}>`).join(" & ")}`);
  }

  const coupleLine = spouseId
    ? `💍 **${targetUser.username}** ❤️ **${spouseLabel}**`
    : `👤 **${targetUser.username}** *(Single)*`;
  lines.push(coupleLine);

  if (childIds.length > 0) {
    childIds.forEach((kidId, idx) => {
      const branch = idx === childIds.length - 1 ? "└─" : "├─";
      const kidMarriage = marriages[kidId];
      const kidSpouse = kidMarriage?.partnerId ? ` 💍 <@${kidMarriage.partnerId}>` : "";
      lines.push(`${branch} 👶 <@${kidId}>${kidSpouse}`);
    });
  } else {
    lines.push("└─ *No adopted children yet*");
  }

  return lines.join("\n");
}

function canUseExclusiveRing(ringKey, userId) {
  const ring = RINGS[ringKey];
  if (!ring?.exclusiveEnv) return true;
  if (!CODE_RING_OWNER_ID) return true;
  return userId === CODE_RING_OWNER_ID;
}

module.exports = {
  name: "marry",
  aliases: ["marriage", "married", "divorce", "spouse", "familytree"],
  description: "Marry another user, check status, view the full family tree, or divorce.",
  data: new SlashCommandBuilder()
    .setName("marry")
    .setDescription("Marriage & family tree management system")
    .addSubcommand((sub) =>
      sub
        .setName("status")
        .setDescription("Check marriage status and family tree")
        .addUserOption((opt) => opt.setName("user").setDescription("Target user").setRequired(false))
    )
    .addSubcommand((sub) =>
      sub
        .setName("tree")
        .setDescription("View the full marriage & adoption family tree")
        .addUserOption((opt) => opt.setName("user").setDescription("Target user").setRequired(false))
    )
    .addSubcommand((sub) =>
      sub
        .setName("propose")
        .setDescription("Propose to another user with a ring from your inventory")
        .addUserOption((opt) => opt.setName("user").setDescription("User to marry").setRequired(true))
        .addStringOption((opt) =>
          opt
            .setName("ring")
            .setDescription("Ring type from your inventory")
            .setRequired(false)
            .addChoices(
              { name: "🪵 Wooden Ring", value: "wood" },
              { name: "🍟 Onion Ring", value: "onion" },
              { name: "💻 Binary Code Band", value: "code" },
              { name: "🌀 Glitch Ring", value: "skibidi" },
              { name: "✨ Glow-in-the-Dark Ring", value: "glow" },
              { name: "🌌 Supernova Diamond Ring", value: "supernova" }
            )
        )
    )
    .addSubcommand((sub) =>
      sub.setName("divorce").setDescription("Divorce your current partner (30-day cooldown applies)")
    ),

  async execute(message, args = [], prefix = "?", getGuildData, saveData, interaction = null) {
    const isSlash = Boolean(interaction);
    const guild = isSlash ? interaction.guild : message?.guild;
    const user = isSlash ? interaction.user : message?.author;
    const client = isSlash ? interaction.client : message?.client;
    if (!user) return;

    const guildId = guild ? guild.id : "global_dm";
    const botName = client?.user?.username || "Bot";
    const activePrefix = typeof prefix === "string" && prefix ? prefix : "?";

    const invokedCmd = !isSlash && message?.content?.startsWith(activePrefix)
      ? message.content.slice(activePrefix.length).trim().split(/\s+/)[0]?.toLowerCase()
      : "";

    let sub = isSlash ? interaction.options.getSubcommand() : null;
    if (!isSlash) {
      if (invokedCmd === "divorce") sub = "divorce";
      else if (invokedCmd === "familytree") sub = "tree";
      else if (args[0]) {
        const first = String(args[0]).toLowerCase();
        if (["status", "tree", "propose", "divorce"].includes(first)) sub = first;
        else if (message.mentions?.users?.size > 0 || /^\d{15,22}$/.test(first.replace(/<@!?(\d+)>/, "$1"))) {
          sub = "propose";
        }
      }
    }
    if (!sub) sub = "status";

    const data = getGuildStore(guildId, getGuildData);
    const userId = user.id;
    if (!data.economy[userId] || typeof data.economy[userId] !== "object") {
      data.economy[userId] = { balance: 0, coins: 0, inventory: [] };
    }
    if (!Array.isArray(data.economy[userId].inventory)) {
      data.economy[userId].inventory = [];
    }

    const userMarriage = data.marriages[userId] || null;

    // TREE VIEW
    if (sub === "tree") {
      const targetUser = isSlash
        ? interaction.options.getUser("user") || user
        : message.mentions?.users?.first() || user;

      const treeEmbed = new EmbedBuilder()
        .setColor(data.marriages[targetUser.id] ? 0xff69b4 : 0x5865f2)
        .setTitle(`🌳 ${targetUser.username}'s Family Tree`)
        .setDescription(buildFamilyTreeBlock(data, guild, targetUser))
        .setFooter({ text: `${botName} • Marriage & Adoption Tree` })
        .setTimestamp();

      const payload = { embeds: [treeEmbed] };
      return isSlash ? interaction.reply(payload) : message.reply(payload);
    }

    // STATUS VIEW
    if (sub === "status") {
      const targetUser = isSlash
        ? interaction.options.getUser("user") || user
        : message.mentions?.users?.first() || user;

      const targetMarriage = data.marriages[targetUser.id] || null;
      const ring = targetMarriage ? RINGS[targetMarriage.ring] || RINGS.wood : null;

      const statusEmbed = new EmbedBuilder()
        .setColor(targetMarriage ? 0xff69b4 : 0x2b2d31)
        .setAuthor({
          name: "Marriage Status",
          iconURL: targetUser.displayAvatarURL({ size: 256 })
        })
        .setDescription(
          targetMarriage
            ? `💍 **${targetUser.username}** is married to **${targetMarriage.partnerTag}**.`
            : `💔 **${targetUser.username}** is currently single.`
        )
        .addFields({
          name: "🌳 Family Tree",
          value: buildFamilyTreeBlock(data, guild, targetUser),
          inline: false
        })
        .setFooter({ text: `${botName} • Marriage System` })
        .setTimestamp();

      if (targetMarriage && ring) {
        statusEmbed.setThumbnail(ring.img);
        statusEmbed.addFields(
          { name: "💍 Ring", value: ring.name, inline: true },
          { name: "⏳ Together", value: `\`${formatDuration(Date.now() - targetMarriage.since)}\``, inline: true },
          { name: "📅 Since", value: `<t:${Math.floor(targetMarriage.since / 1000)}:D>`, inline: true }
        );
      }

      const payload = { embeds: [statusEmbed] };
      return isSlash ? interaction.reply(payload) : message.reply(payload);
    }

    // DIVORCE
    if (sub === "divorce") {
      if (!userMarriage) {
        const text = "❌ You are not married to anyone.";
        return isSlash ? interaction.reply({ content: text, flags: MessageFlags.Ephemeral }) : message.reply(text);
      }

      const elapsed = Date.now() - (Number(userMarriage.since) || 0);
      if (elapsed < THIRTY_DAYS_MS) {
        const remaining = formatDuration(THIRTY_DAYS_MS - elapsed);
        const text = `⏳ You must be married for at least **30 days** before divorcing. Remaining: \`${remaining}\`.`;
        return isSlash ? interaction.reply({ content: text, flags: MessageFlags.Ephemeral }) : message.reply(text);
      }

      const partnerId = userMarriage.partnerId;
      delete data.marriages[userId];
      if (partnerId) delete data.marriages[partnerId];

      const cooldownUntil = Date.now() + THIRTY_DAYS_MS;
      data.marriageCooldowns[userId] = cooldownUntil;
      if (partnerId) data.marriageCooldowns[partnerId] = cooldownUntil;
      persistGuildStore(guildId, data, saveData);

      const embed = new EmbedBuilder()
        .setColor(0xed4245)
        .setTitle("💔 Marriage Ended")
        .setDescription(
          `**${user.username}** and **${userMarriage.partnerTag}** have divorced.\n*30-day cooldown applied to both users.*`
        )
        .setFooter({ text: `${botName} • Marriage System` });

      return isSlash ? interaction.reply({ embeds: [embed] }) : message.reply({ embeds: [embed] });
    }

    // PROPOSE
    let target = isSlash ? interaction.options.getUser("user") : message.mentions?.users?.first() || null;

    if (!isSlash && !target && args.length > 0) {
      const candidate = args[String(args[0]).toLowerCase() === "propose" ? 1 : 0];
      const cleanedId = String(candidate || "").replace(/<@!?(\d+)>/, "$1");
      if (/^\d{15,22}$/.test(cleanedId) && client?.users?.fetch) {
        target = await client.users.fetch(cleanedId).catch(() => null);
      }
    }

    if (!target) {
      const text = `❌ Mention a user to propose to. Usage: \`${activePrefix}marry propose @user [ring]\``;
      return isSlash ? interaction.reply({ content: text, flags: MessageFlags.Ephemeral }) : message.reply(text);
    }

    if (target.id === userId) {
      const text = "❌ You cannot marry yourself.";
      return isSlash ? interaction.reply({ content: text, flags: MessageFlags.Ephemeral }) : message.reply(text);
    }
    if (target.bot) {
      const text = "❌ You cannot marry bots.";
      return isSlash ? interaction.reply({ content: text, flags: MessageFlags.Ephemeral }) : message.reply(text);
    }
    if (userMarriage) {
      const text = "❌ You are already married.";
      return isSlash ? interaction.reply({ content: text, flags: MessageFlags.Ephemeral }) : message.reply(text);
    }
    if (data.marriages[target.id]) {
      const text = `❌ **${target.username}** is already married.`;
      return isSlash ? interaction.reply({ content: text, flags: MessageFlags.Ephemeral }) : message.reply(text);
    }
    if (data.marriageCooldowns[userId] && Date.now() < data.marriageCooldowns[userId]) {
      const text = `⏳ Post-divorce cooldown remaining: \`${formatDuration(data.marriageCooldowns[userId] - Date.now())}\`.`;
      return isSlash ? interaction.reply({ content: text, flags: MessageFlags.Ephemeral }) : message.reply(text);
    }

    const inventory = data.economy[userId].inventory;
    let chosenRingKey = isSlash
      ? interaction.options.getString("ring")
      : args.find((a) => RINGS[String(a).toLowerCase()])?.toLowerCase() || null;

    if (!chosenRingKey) {
      const priority = ["supernova", "glow", "code", "onion", "skibidi", "wood"];
      chosenRingKey =
        priority.find((r) => inventory.includes(r) && canUseExclusiveRing(r, userId)) || "wood";
    }

    const ring = RINGS[chosenRingKey] || RINGS.wood;

    if (!canUseExclusiveRing(chosenRingKey, userId)) {
      const text = `❌ The **${ring.name}** is restricted to <@${CODE_RING_OWNER_ID}>.`;
      return isSlash ? interaction.reply({ content: text, flags: MessageFlags.Ephemeral }) : message.reply(text);
    }

    if (!inventory.includes(chosenRingKey)) {
      const text = `❌ You don't own **${ring.name}** in your inventory.`;
      return isSlash ? interaction.reply({ content: text, flags: MessageFlags.Ephemeral }) : message.reply(text);
    }

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId("accept_marry").setLabel("Accept 💍").setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId("decline_marry").setLabel("Decline ❌").setStyle(ButtonStyle.Danger)
    );

    const proposalEmbed = new EmbedBuilder()
      .setColor(0xff69b4)
      .setTitle("💍 Marriage Proposal")
      .setDescription(
        `**${user.username}** proposed to **${target.username}**!\n\n` +
        `**Ring:** ${ring.name}`
      )
      .setThumbnail(ring.img)
      .setFooter({ text: `${botName} • Respond within 60s` });

    const proposalMsg = isSlash
      ? await interaction.reply({ content: `<@${target.id}>`, embeds: [proposalEmbed], components: [row], fetchReply: true })
      : await message.reply({ content: `<@${target.id}>`, embeds: [proposalEmbed], components: [row] });

    const collector = proposalMsg.createMessageComponentCollector({
      componentType: ComponentType.Button,
      time: 60_000
    });

    let resolved = false;

    collector.on("collect", async (i) => {
      if (i.user.id !== target.id) {
        return i.reply({ content: "❌ Only the proposed user can respond.", flags: MessageFlags.Ephemeral });
      }
      resolved = true;

      const freshData = getGuildStore(guildId, getGuildData);
      const freshInv = Array.isArray(freshData.economy?.[userId]?.inventory)
        ? freshData.economy[userId].inventory
        : [];

      if (i.customId === "accept_marry") {
        const ringIdx = freshInv.indexOf(chosenRingKey);
        if (ringIdx !== -1) freshInv.splice(ringIdx, 1);
        if (!freshData.economy[userId]) freshData.economy[userId] = { balance: 0, coins: 0, inventory: [] };
        freshData.economy[userId].inventory = freshInv;

        const now = Date.now();
        freshData.marriages[userId] = {
          partnerId: target.id,
          partnerTag: target.username,
          since: now,
          ring: chosenRingKey
        };
        freshData.marriages[target.id] = {
          partnerId: userId,
          partnerTag: user.username,
          since: now,
          ring: chosenRingKey
        };
        persistGuildStore(guildId, freshData, saveData);

        await i.update({
          content: null,
          embeds: [
            new EmbedBuilder()
              .setColor(0x57f287)
              .setTitle("🎉 Just Married!")
              .setDescription(
                `💖 **${user.username}** & **${target.username}** exchanged **${ring.name}**!\n\n` +
                `🌳 **Family Tree:**\n${buildFamilyTreeBlock(freshData, guild, user)}`
              )
              .setThumbnail(ring.img)
          ],
          components: []
        });
      } else {
        await i.update({
          content: null,
          embeds: [
            new EmbedBuilder()
              .setColor(0xed4245)
              .setDescription(`💔 **${target.username}** declined the proposal.`)
          ],
          components: []
        });
      }
      collector.stop();
    });

    collector.on("end", () => {
      if (!resolved) {
        proposalMsg.edit({ components: [] }).catch(() => null);
      }
    });

    return proposalMsg;
  }
};
