const fs = require("fs");
const path = require("path");
const {
  EmbedBuilder,
  ActionRowBuilder,
  StringSelectMenuBuilder,
  ButtonBuilder,
  ButtonStyle,
  SlashCommandBuilder,
  MessageFlags
} = require("discord.js");

const VOLUME_DIR = fs.existsSync("/data") ? "/data" : path.join(__dirname, "..");
const SHOP_FALLBACK_FILE =
  process.env.SHOP_DATA_FILE || path.join(VOLUME_DIR, "shop-fallback.json");

const CURRENCY_NAME = process.env.CURRENCY_NAME || "Coins";
const CURRENCY_ICON = process.env.CURRENCY_ICON || "🪙";

const RINGS = [
  {
    key: "wood",
    emoji: "🪵",
    name: "Wooden Ring",
    price: 5,
    rarity: "Starter",
    desc: "A handmade wooden band — simple and classic.",
    img: "https://cdn-icons-png.flaticon.com/512/3504/3504381.png"
  },
  {
    key: "onion",
    emoji: "🍟",
    name: "Onion Ring",
    price: 150,
    rarity: "Fun",
    desc: "Crispy, golden, and surprisingly durable.",
    img: "https://cdn-icons-png.flaticon.com/512/2553/2553691.png"
  },
  {
    key: "silver",
    emoji: "🥈",
    name: "Silver Band",
    price: 1500,
    rarity: "Uncommon",
    desc: "Polished sterling silver for a clean everyday look.",
    img: "https://cdn-icons-png.flaticon.com/512/3504/3504381.png"
  },
  {
    key: "code",
    emoji: "💻",
    name: "Binary Code Band",
    price: 5000,
    rarity: "Rare",
    desc: "Engraved with subtle glowing binary lines.",
    img: "https://cdn-icons-png.flaticon.com/512/2103/2103633.png"
  },
  {
    key: "glow",
    emoji: "✨",
    name: "Glow Ring",
    price: 50000,
    rarity: "Epic",
    desc: "Shines brightly during late-night sessions.",
    img: "https://cdn-icons-png.flaticon.com/512/2904/2904838.png"
  },
  {
    key: "supernova",
    emoji: "🌌",
    name: "Supernova Diamond",
    price: 1000000,
    rarity: "Legendary",
    desc: "A rare cosmic gemstone for the ultimate proposal.",
    img: "https://cdn-icons-png.flaticon.com/512/1086/1086741.png"
  }
];

function readJsonSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, "utf8").trim();
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

let fallbackStore = readJsonSafe(SHOP_FALLBACK_FILE) || {};

function saveFallback() {
  try {
    fs.mkdirSync(path.dirname(SHOP_FALLBACK_FILE), { recursive: true });
    const tmp = `${SHOP_FALLBACK_FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(fallbackStore, null, 2), "utf8");
    fs.renameSync(tmp, SHOP_FALLBACK_FILE);
  } catch (err) {
    console.error("[shop] Fallback save failed:", err);
  }
}

function getAccount(guildId, userId, getGuildData) {
  const gKey = String(guildId || "global_dm");
  const data = typeof getGuildData === "function" ? getGuildData(gKey) : null;
  const store = data && typeof data === "object" ? data : (fallbackStore[gKey] ||= { economy: {} });
  if (!store.economy || typeof store.economy !== "object") store.economy = {};

  const acc = store.economy[userId] || { coins: 0, balance: 0, inventory: [] };
  const bal = Number(acc.balance ?? acc.coins ?? 0) || 0;
  acc.coins = bal;
  acc.balance = bal;
  if (!Array.isArray(acc.inventory)) acc.inventory = [];
  store.economy[userId] = acc;

  return { store, acc };
}

function persistAccount(guildId, store, saveData) {
  const gKey = String(guildId || "global_dm");
  if (typeof saveData === "function") {
    try {
      saveData(gKey, store);
    } catch (err) {
      console.error("[shop] saveData error:", err);
    }
  }
  fallbackStore[gKey] = { economy: store.economy };
  saveFallback();
}

module.exports = {
  name: "shop",
  aliases: ["store", "ringshop", "boutique"],
  description: "Browse and buy marriage rings in a compact paginated boutique.",
  data: new SlashCommandBuilder()
    .setName("shop")
    .setDescription("Browse marriage rings and buy them with your balance"),

  async execute(message, args = [], prefix = "?", getGuildData, saveData, interaction = null) {
    const isSlash = Boolean(interaction);
    const ctx = isSlash ? interaction : message;
    const guild = ctx.guild;
    const user = isSlash ? interaction.user : message.author;
    const botName = ctx.client?.user?.username || "Bot";
    const activePrefix = typeof prefix === "string" && prefix ? prefix : "?";
    const gKey = guild ? guild.id : "global_dm";

    const buildOverview = () => {
      const { acc } = getAccount(gKey, user.id, getGuildData);
      const lines = RINGS.map((r, i) => {
        const owned = acc.inventory.includes(r.key) ? " ✅" : "";
        return `**${i + 1}.** ${r.emoji} **${r.name}** — \`${r.price.toLocaleString()} ${CURRENCY_NAME}\`${owned}`;
      });

      return new EmbedBuilder()
        .setColor(0xff69b4)
        .setTitle(`💍 ${guild ? guild.name : botName} • Ring Boutique`)
        .setDescription(
          `${lines.join("\n")}\n\n` +
          `Use the menu or buttons below to inspect a ring and buy it.`
        )
        .addFields(
          { name: `${CURRENCY_ICON} Balance`, value: `\`${acc.coins.toLocaleString()} ${CURRENCY_NAME}\``, inline: true },
          { name: "💡 Propose", value: `\`${activePrefix}marry propose @user <ring>\``, inline: true }
        )
        .setThumbnail(RINGS[0].img)
        .setFooter({ text: `${botName} • Overview • ${RINGS.length} rings` });
    };

    const buildRingPage = (idx) => {
      const { acc } = getAccount(gKey, user.id, getGuildData);
      const ring = RINGS[idx];
      const owned = acc.inventory.includes(ring.key);

      return new EmbedBuilder()
        .setColor(owned ? 0x57f287 : 0xff69b4)
        .setTitle(`${ring.emoji} ${ring.name} (${ring.rarity})`)
        .setDescription(
          `${ring.desc}\n\n` +
          `**Price:** \`${ring.price.toLocaleString()} ${CURRENCY_NAME}\`\n` +
          `**Status:** ${owned ? "✅ Owned" : "🛒 Available"}\n` +
          `**Propose:** \`${activePrefix}marry propose @user ${ring.key}\``
        )
        .addFields({
          name: `${CURRENCY_ICON} Your Balance`,
          value: `\`${acc.coins.toLocaleString()} ${CURRENCY_NAME}\``,
          inline: true
        })
        .setThumbnail(ring.img)
        .setFooter({ text: `${botName} • Page ${idx + 1}/${RINGS.length}` });
    };

    const buildComponents = (pageIdx, disabled = false) => {
      const select = new StringSelectMenuBuilder()
        .setCustomId("shop_select")
        .setPlaceholder("Jump to a ring page...")
        .setDisabled(disabled)
        .addOptions(
          RINGS.map((r, i) => ({
            label: `${i + 1}. ${r.name}`,
            description: `${r.price.toLocaleString()} ${CURRENCY_NAME} • ${r.rarity}`,
            value: String(i),
            emoji: r.emoji,
            default: pageIdx === i
          }))
        );

      const rows = [new ActionRowBuilder().addComponents(select)];

      if (pageIdx === -1) {
        rows.push(
          new ActionRowBuilder().addComponents(
            new ButtonBuilder()
              .setCustomId("shop_first")
              .setLabel("Browse Rings ▶")
              .setStyle(ButtonStyle.Primary)
              .setDisabled(disabled)
          )
        );
      } else {
        const { acc } = getAccount(gKey, user.id, getGuildData);
        const ring = RINGS[pageIdx];
        const owned = acc.inventory.includes(ring.key);

        rows.push(
          new ActionRowBuilder().addComponents(
            new ButtonBuilder()
              .setCustomId("shop_prev")
              .setLabel("◀")
              .setStyle(ButtonStyle.Secondary)
              .setDisabled(disabled || pageIdx <= 0),
            new ButtonBuilder()
              .setCustomId("shop_home")
              .setLabel("Overview")
              .setStyle(ButtonStyle.Secondary)
              .setDisabled(disabled),
            new ButtonBuilder()
              .setCustomId("shop_next")
              .setLabel("▶")
              .setStyle(ButtonStyle.Secondary)
              .setDisabled(disabled || pageIdx >= RINGS.length - 1),
            new ButtonBuilder()
              .setCustomId(`shop_buy_${ring.key}`)
              .setLabel(owned ? "Owned ✅" : `Buy (${ring.price.toLocaleString()})`)
              .setStyle(owned ? ButtonStyle.Secondary : ButtonStyle.Success)
              .setDisabled(disabled || owned)
          )
        );
      }

      return rows;
    };

    let pageIdx = -1; // -1 = overview, 0..RINGS.length-1 = ring page
    const payload = { embeds: [buildOverview()], components: buildComponents(-1, false) };
    const sentMsg = isSlash
      ? await interaction.reply({ ...payload, fetchReply: true })
      : await message.reply(payload);

    const collector = sentMsg.createMessageComponentCollector({ time: 120_000 });

    collector.on("collect", async (i) => {
      if (i.user.id !== user.id) {
        return i.reply({
          content: "❌ This shop menu belongs to someone else.",
          flags: MessageFlags.Ephemeral
        });
      }

      if (i.isStringSelectMenu()) {
        pageIdx = Number.parseInt(i.values[0], 10);
        return i.update({
          embeds: [buildRingPage(pageIdx)],
          components: buildComponents(pageIdx, false)
        });
      }

      if (i.isButton()) {
        if (i.customId === "shop_first") pageIdx = 0;
        else if (i.customId === "shop_home") pageIdx = -1;
        else if (i.customId === "shop_prev") pageIdx = Math.max(0, pageIdx - 1);
        else if (i.customId === "shop_next") pageIdx = Math.min(RINGS.length - 1, pageIdx + 1);
        else if (i.customId.startsWith("shop_buy_")) {
          const key = i.customId.replace("shop_buy_", "");
          const ring = RINGS.find((r) => r.key === key);
          if (!ring) {
            return i.reply({ content: "❌ Ring not found.", flags: MessageFlags.Ephemeral });
          }

          const { store, acc } = getAccount(gKey, user.id, getGuildData);
          if (acc.inventory.includes(ring.key)) {
            return i.reply({ content: `✅ You already own **${ring.name}**.`, flags: MessageFlags.Ephemeral });
          }
          if (acc.coins < ring.price) {
            return i.reply({
              content: `❌ You need \`${ring.price.toLocaleString()} ${CURRENCY_NAME}\` (you have \`${acc.coins.toLocaleString()}\`).`,
              flags: MessageFlags.Ephemeral
            });
          }

          const nextBal = Number((acc.coins - ring.price).toFixed(2));
          acc.coins = nextBal;
          acc.balance = nextBal;
          acc.inventory.push(ring.key);
          persistAccount(gKey, store, saveData);

          await i.update({
            embeds: [buildRingPage(pageIdx)],
            components: buildComponents(pageIdx, false)
          });
          return i.followUp({
            content: `✅ Purchased **${ring.emoji} ${ring.name}**! Use \`${activePrefix}marry propose @user ${ring.key}\`.`,
            flags: MessageFlags.Ephemeral
          });
        }

        return i.update({
          embeds: [pageIdx === -1 ? buildOverview() : buildRingPage(pageIdx)],
          components: buildComponents(pageIdx, false)
        });
      }
    });

    collector.on("end", () => {
      sentMsg.edit({ components: buildComponents(pageIdx, true) }).catch(() => null);
    });

    return sentMsg;
  }
};
