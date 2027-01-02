const fs = require("fs");
const path = require("path");
const {
  SlashCommandBuilder,
  EmbedBuilder,
  ChannelType,
  PermissionFlagsBits,
  MessageFlags
} = require("discord.js");

const VOLUME_DIR = fs.existsSync("/data") ? "/data" : path.join(__dirname, "..");
const PURCHASE_FILE =
  process.env.PURCHASE_DATA_FILE || path.join(VOLUME_DIR, "purchase-templates.json");
const PURCHASE_BACKUP = `${PURCHASE_FILE}.bak`;

const MAX_LINKS_PER_CATEGORY = 5;

const CATEGORIES = {
  classes: { label: "Classes", emoji: "🎓" },
  ads6h: { label: "6H Ads", emoji: "⏱️" },
  ads24h: { label: "24H Ads", emoji: "🕒" },
  extras: { label: "Extras", emoji: "✨" }
};

const DEFAULT_TEMPLATE = Object.freeze({
  title: "🛒 Purchase & Listings",
  description:
    "Select an option below to view available packages.\n*Staff can update categories and links anytime.*",
  color: "#5865f2",
  footer: "Multi-Server Shop Template",
  channelId: null,
  categories: {
    classes: [],
    ads6h: [],
    ads24h: [],
    extras: []
  }
});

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

let fallbackStore =
  readJsonSafe(PURCHASE_FILE) || readJsonSafe(PURCHASE_BACKUP) || {};

function saveFallbackStore() {
  try {
    const serialized = JSON.stringify(fallbackStore, null, 2);
    fs.mkdirSync(path.dirname(PURCHASE_FILE), { recursive: true });
    const tmp = `${PURCHASE_FILE}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, serialized, "utf8");
    fs.renameSync(tmp, PURCHASE_FILE);

    try {
      const bakTmp = `${PURCHASE_BACKUP}.${process.pid}.tmp`;
      fs.writeFileSync(bakTmp, serialized, "utf8");
      fs.renameSync(bakTmp, PURCHASE_BACKUP);
    } catch {
      // Non-fatal backup error
    }
  } catch (err) {
    console.error("[purchase] Failed saving template store:", err);
  }
}

function normalizeColorHex(raw) {
  const cleaned = String(raw || "").trim();
  if (/^#?[0-9a-fA-F]{6}$/.test(cleaned)) {
    return cleaned.startsWith("#") ? cleaned.toLowerCase() : `#${cleaned.toLowerCase()}`;
  }
  return DEFAULT_TEMPLATE.color;
}

function colorHexToInt(hex) {
  return Number.parseInt(normalizeColorHex(hex).slice(1), 16);
}

function isValidHttpUrl(raw) {
  try {
    const u = new URL(String(raw || "").trim());
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

function normalizeConfig(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const cats = src.categories && typeof src.categories === "object" ? src.categories : {};
  const normalizedCats = {};

  for (const key of Object.keys(CATEGORIES)) {
    const list = Array.isArray(cats[key]) ? cats[key] : [];
    normalizedCats[key] = list
      .filter((item) => item && typeof item.name === "string" && isValidHttpUrl(item.url))
      .slice(0, MAX_LINKS_PER_CATEGORY)
      .map((item) => ({
        name: item.name.trim().slice(0, 80),
        url: item.url.trim()
      }));
  }

  return {
    title: String(src.title || DEFAULT_TEMPLATE.title).trim().slice(0, 256),
    description: String(src.description || DEFAULT_TEMPLATE.description)
      .trim()
      .slice(0, 2048),
    color: normalizeColorHex(src.color),
    footer: String(src.footer || DEFAULT_TEMPLATE.footer).trim().slice(0, 120),
    channelId: src.channelId ? String(src.channelId) : null,
    categories: normalizedCats
  };
}

function getPurchaseConfig(guildId, getGuildData = null) {
  const key = String(guildId);
  let guildData = null;

  if (typeof getGuildData === "function") {
    try {
      guildData = getGuildData(key);
    } catch {
      guildData = null;
    }
  }

  const fromGuild =
    guildData && typeof guildData.purchaseTemplate === "object"
      ? guildData.purchaseTemplate
      : null;
  const fromFallback = fallbackStore[key] || null;

  const merged = normalizeConfig({
    ...DEFAULT_TEMPLATE,
    ...(fromFallback || {}),
    ...(fromGuild || {}),
    categories: {
      ...DEFAULT_TEMPLATE.categories,
      ...(fromFallback?.categories || {}),
      ...(fromGuild?.categories || {})
    }
  });

  if (guildData && typeof guildData === "object") {
    guildData.purchaseTemplate = merged;
  }

  return { guildData, config: merged };
}

function savePurchaseConfig(guildId, guildData, config, saveData = null) {
  const key = String(guildId);
  const clean = normalizeConfig(config);

  fallbackStore[key] = clean;
  saveFallbackStore();

  if (guildData && typeof guildData === "object") {
    guildData.purchaseTemplate = clean;
  }

  if (typeof saveData === "function") {
    try {
      saveData(key, guildData || { purchaseTemplate: clean });
    } catch (err) {
      console.error("[purchase] saveData error:", err);
    }
  }

  return clean;
}

function hasStaffPermission(member, guild, guildData = null) {
  if (!member || !guild) return false;
  if (member.id === guild.ownerId) return true;

  if (
    member.permissions?.has(PermissionFlagsBits.Administrator) ||
    member.permissions?.has(PermissionFlagsBits.ManageGuild) ||
    member.permissions?.has(PermissionFlagsBits.ManageMessages)
  ) {
    return true;
  }

  const staffRoleId = guildData?.staffRoleId || null;
  return Boolean(staffRoleId && member.roles?.cache?.has(staffRoleId));
}

function buildPurchaseEmbed(guild, config, overrides = {}) {
  const clean = normalizeConfig({ ...config, ...overrides });
  const embed = new EmbedBuilder()
    .setColor(colorHexToInt(clean.color))
    .setTitle(clean.title)
    .setDescription(clean.description)
    .setFooter({ text: clean.footer || `${guild?.name || "Server"} • Purchase` })
    .setTimestamp();

  const fields = [];
  for (const [key, meta] of Object.entries(CATEGORIES)) {
    const items = clean.categories[key] || [];
    const value =
      items.length > 0
        ? items.map((item, idx) => `\`${idx + 1}.\` [${item.name}](${item.url})`).join("\n")
        : "*No links configured yet.*";

    fields.push({
      name: `${meta.emoji} ${meta.label} (${items.length}/${MAX_LINKS_PER_CATEGORY})`,
      value,
      inline: false
    });
  }

  embed.addFields(fields);
  return embed;
}

async function sendPurchaseEmbed(guild, channelId, config, overrides = {}) {
  if (!guild) throw new Error("Guild not found.");

  const targetId = channelId || config?.channelId;
  const channel =
    guild.channels.cache.get(targetId) ||
    (targetId ? await guild.channels.fetch(targetId).catch(() => null) : null);

  if (
    !channel ||
    (channel.type !== ChannelType.GuildText && channel.type !== ChannelType.GuildAnnouncement)
  ) {
    throw new Error("Target channel must be a text or announcement channel.");
  }

  const me = guild.members.me || (await guild.members.fetchMe().catch(() => null));
  const perms = channel.permissionsFor(me);
  if (
    !perms?.has(PermissionFlagsBits.SendMessages) ||
    !perms?.has(PermissionFlagsBits.EmbedLinks)
  ) {
    throw new Error("Bot lacks Send Messages or Embed Links permissions in that channel.");
  }

  const embed = buildPurchaseEmbed(guild, config, overrides);
  const sent = await channel.send({ embeds: [embed] });
  return { sent, channel, embed };
}

const data = new SlashCommandBuilder()
  .setName("purchase")
  .setDescription("Manage and post the server purchase template (staff only).")
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .addSubcommand((sub) =>
    sub
      .setName("setup")
      .setDescription("Configure the server purchase template metadata and default channel.")
      .addStringOption((opt) =>
        opt.setName("title").setDescription("Template embed title").setMaxLength(256)
      )
      .addStringOption((opt) =>
        opt
          .setName("description")
          .setDescription("Template description")
          .setMaxLength(2048)
      )
      .addStringOption((opt) =>
        opt.setName("color").setDescription("Hex color (e.g. #5865f2)")
      )
      .addChannelOption((opt) =>
        opt
          .setName("channel")
          .setDescription("Default channel for posting")
          .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
      )
  )
  .addSubcommand((sub) =>
    sub
      .setName("add")
      .setDescription(`Add a link to a category (max ${MAX_LINKS_PER_CATEGORY} per category).`)
      .addStringOption((opt) =>
        opt
          .setName("category")
          .setDescription("Target category")
          .setRequired(true)
          .addChoices(
            { name: "Classes", value: "classes" },
            { name: "6H Ads", value: "ads6h" },
            { name: "24H Ads", value: "ads24h" },
            { name: "Extras", value: "extras" }
          )
      )
      .addStringOption((opt) =>
        opt.setName("name").setDescription("Display label").setRequired(true).setMaxLength(80)
      )
      .addStringOption((opt) =>
        opt.setName("url").setDescription("https:// link").setRequired(true)
      )
  )
  .addSubcommand((sub) =>
    sub
      .setName("remove")
      .setDescription("Remove a link from a category by slot number (1-5).")
      .addStringOption((opt) =>
        opt
          .setName("category")
          .setDescription("Target category")
          .setRequired(true)
          .addChoices(
            { name: "Classes", value: "classes" },
            { name: "6H Ads", value: "ads6h" },
            { name: "24H Ads", value: "ads24h" },
            { name: "Extras", value: "extras" }
          )
      )
      .addIntegerOption((opt) =>
        opt
          .setName("slot")
          .setDescription("Link number (1 to 5)")
          .setRequired(true)
          .setMinValue(1)
          .setMaxValue(MAX_LINKS_PER_CATEGORY)
      )
  )
  .addSubcommand((sub) =>
    sub
      .setName("clear")
      .setDescription("Clear links in one category or reset the entire template.")
      .addStringOption((opt) =>
        opt
          .setName("target")
          .setDescription("Category or template reset")
          .setRequired(true)
          .addChoices(
            { name: "Classes", value: "classes" },
            { name: "6H Ads", value: "ads6h" },
            { name: "24H Ads", value: "ads24h" },
            { name: "Extras", value: "extras" },
            { name: "Reset All Template", value: "all" }
          )
      )
  )
  .addSubcommand((sub) =>
    sub.setName("preview").setDescription("Preview the current purchase template privately.")
  )
  .addSubcommand((sub) =>
    sub
      .setName("send")
      .setDescription("Post the saved purchase embed to a channel.")
      .addChannelOption((opt) =>
        opt
          .setName("channel")
          .setDescription("Override target channel")
          .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
      )
  );

async function executeSlash(interaction, getGuildData = null, saveData = null) {
  if (!interaction?.guild) return;

  const guild = interaction.guild;
  const { guildData, config } = getPurchaseConfig(guild.id, getGuildData);

  if (!hasStaffPermission(interaction.member, guild, guildData)) {
    return interaction.reply({
      content: "❌ Only staff (**Manage Messages**, **Manage Server**, or **Administrator**) can manage purchase templates.",
      flags: MessageFlags.Ephemeral
    });
  }

  const sub = interaction.options.getSubcommand();

  if (sub === "setup") {
    const title = interaction.options.getString("title");
    const description = interaction.options.getString("description");
    const color = interaction.options.getString("color");
    const channel = interaction.options.getChannel("channel");

    if (title) config.title = title.trim();
    if (description) config.description = description.trim();
    if (color) config.color = normalizeColorHex(color);
    if (channel) config.channelId = channel.id;

    const saved = savePurchaseConfig(guild.id, guildData, config, saveData);
    return interaction.reply({
      content: "✅ Updated the server purchase template.",
      embeds: [buildPurchaseEmbed(guild, saved)],
      flags: MessageFlags.Ephemeral
    });
  }

  if (sub === "add") {
    const category = interaction.options.getString("category");
    const name = interaction.options.getString("name").trim();
    const url = interaction.options.getString("url").trim();

    if (!isValidHttpUrl(url)) {
      return interaction.reply({
        content: "❌ URL must start with `https://` or `http://`.",
        flags: MessageFlags.Ephemeral
      });
    }

    const list = config.categories[category] || [];
    if (list.length >= MAX_LINKS_PER_CATEGORY) {
      return interaction.reply({
        content: `❌ **${CATEGORIES[category].label}** already has the max of **${MAX_LINKS_PER_CATEGORY}** links. Remove one first.`,
        flags: MessageFlags.Ephemeral
      });
    }

    list.push({ name, url });
    config.categories[category] = list;
    const saved = savePurchaseConfig(guild.id, guildData, config, saveData);

    return interaction.reply({
      content: `✅ Added **${name}** to **${CATEGORIES[category].label}** (${list.length}/${MAX_LINKS_PER_CATEGORY}).`,
      embeds: [buildPurchaseEmbed(guild, saved)],
      flags: MessageFlags.Ephemeral
    });
  }

  if (sub === "remove") {
    const category = interaction.options.getString("category");
    const slot = interaction.options.getInteger("slot");
    const list = config.categories[category] || [];

    if (slot < 1 || slot > list.length) {
      return interaction.reply({
        content: `❌ No link in slot **${slot}** for **${CATEGORIES[category].label}**.`,
        flags: MessageFlags.Ephemeral
      });
    }

    const [removed] = list.splice(slot - 1, 1);
    config.categories[category] = list;
    const saved = savePurchaseConfig(guild.id, guildData, config, saveData);

    return interaction.reply({
      content: `🗑️ Removed **${removed.name}** from **${CATEGORIES[category].label}**.`,
      embeds: [buildPurchaseEmbed(guild, saved)],
      flags: MessageFlags.Ephemeral
    });
  }

  if (sub === "clear") {
    const target = interaction.options.getString("target");
    let saved;

    if (target === "all") {
      saved = savePurchaseConfig(guild.id, guildData, DEFAULT_TEMPLATE, saveData);
      return interaction.reply({
        content: "♻️ Reset the purchase template to the clean default.",
        flags: MessageFlags.Ephemeral
      });
    }

    config.categories[target] = [];
    saved = savePurchaseConfig(guild.id, guildData, config, saveData);
    return interaction.reply({
      content: `🗑️ Cleared all links in **${CATEGORIES[target].label}**.`,
      embeds: [buildPurchaseEmbed(guild, saved)],
      flags: MessageFlags.Ephemeral
    });
  }

  if (sub === "preview") {
    return interaction.reply({
      embeds: [buildPurchaseEmbed(guild, config)],
      flags: MessageFlags.Ephemeral
    });
  }

  if (sub === "send") {
    const channel = interaction.options.getChannel("channel");
    const targetId = channel?.id || config.channelId;

    if (!targetId) {
      return interaction.reply({
        content: "❌ Pick a channel or set one first with `/purchase setup channel:#channel`.",
        flags: MessageFlags.Ephemeral
      });
    }

    try {
      const { channel: sentChannel } = await sendPurchaseEmbed(guild, targetId, config);
      return interaction.reply({
        content: `✅ Sent purchase embed to ${sentChannel}.`,
        flags: MessageFlags.Ephemeral
      });
    } catch (err) {
      return interaction.reply({
        content: `❌ ${err.message}`,
        flags: MessageFlags.Ephemeral
      });
    }
  }
}

// Prefix fallback: ?purchase preview | ?purchase add <cat> <name> <url> | ?purchase remove <cat> <1-5> | ?purchase send [#channel]
async function execute(message, args = [], prefix = "?", getGuildData = null, saveData = null) {
  if (!message?.guild || message.author?.bot) return;

  const activePrefix = typeof prefix === "string" && prefix ? prefix : "?";
  const guild = message.guild;
  const { guildData, config } = getPurchaseConfig(guild.id, getGuildData);

  if (!hasStaffPermission(message.member, guild, guildData)) {
    return message.reply({
      content: "❌ Only staff can manage or send the purchase template.",
      allowedMentions: { parse: [] }
    });
  }

  const sub = String(args[0] || "preview").toLowerCase();

  if (sub === "preview" || sub === "template") {
    return message.reply({
      embeds: [buildPurchaseEmbed(guild, config)],
      allowedMentions: { parse: [] }
    });
  }

  if (sub === "add") {
    const category = String(args[1] || "").toLowerCase();
    const url = String(args[args.length - 1] || "").trim();
    const name = args.slice(2, -1).join(" ").trim();

    if (!CATEGORIES[category] || !name || !isValidHttpUrl(url)) {
      return message.reply({
        content: `💡 Usage: \`${activePrefix}purchase add <classes|ads6h|ads24h|extras> <name> <https://url>\``,
        allowedMentions: { parse: [] }
      });
    }

    const list = config.categories[category] || [];
    if (list.length >= MAX_LINKS_PER_CATEGORY) {
      return message.reply({
        content: `❌ **${CATEGORIES[category].label}** already has **${MAX_LINKS_PER_CATEGORY}** links.`,
        allowedMentions: { parse: [] }
      });
    }

    list.push({ name, url });
    config.categories[category] = list;
    savePurchaseConfig(guild.id, guildData, config, saveData);

    return message.reply({
      content: `✅ Added **${name}** to **${CATEGORIES[category].label}** (${list.length}/${MAX_LINKS_PER_CATEGORY}).`,
      allowedMentions: { parse: [] }
    });
  }

  if (sub === "remove") {
    const category = String(args[1] || "").toLowerCase();
    const slot = Number.parseInt(args[2], 10);
    const list = config.categories[category] || [];

    if (!CATEGORIES[category] || !Number.isInteger(slot) || slot < 1 || slot > list.length) {
      return message.reply({
        content: `💡 Usage: \`${activePrefix}purchase remove <classes|ads6h|ads24h|extras> <1-5>\``,
        allowedMentions: { parse: [] }
      });
    }

    const [removed] = list.splice(slot - 1, 1);
    config.categories[category] = list;
    savePurchaseConfig(guild.id, guildData, config, saveData);

    return message.reply({
      content: `🗑️ Removed **${removed.name}** from **${CATEGORIES[category].label}**.`,
      allowedMentions: { parse: [] }
    });
  }

  if (sub === "send") {
    const channel = message.mentions?.channels?.first() || message.channel;
    try {
      await sendPurchaseEmbed(guild, channel.id, config);
      return message.reply({
        content: `✅ Sent purchase embed to ${channel}.`,
        allowedMentions: { parse: [] }
      });
    } catch (err) {
      return message.reply({
        content: `❌ ${err.message}`,
        allowedMentions: { parse: [] }
      });
    }
  }

  return message.reply({
    content:
      `Use \`/purchase setup\`, \`/purchase add\`, \`/purchase remove\`, \`/purchase clear\`, \`/purchase preview\`, or \`/purchase send\`, ` +
      `or \`${activePrefix}purchase preview | add | remove | send\`.`,
    allowedMentions: { parse: [] }
  });
}

module.exports = {
  name: "purchase",
  aliases: ["shopconfig", "purchasetemplate"],
  description: "Configure and send a clean, multi-server purchase template with up to 5 links per category.",
  MAX_LINKS_PER_CATEGORY,
  CATEGORIES,
  DEFAULT_TEMPLATE,
  data,
  getPurchaseConfig,
  savePurchaseConfig,
  buildPurchaseEmbed,
  sendPurchaseEmbed,
  executeSlash,
  execute
};
