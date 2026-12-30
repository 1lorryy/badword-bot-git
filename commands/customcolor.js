const fs = require("fs");
const path = require("path");
const {
  EmbedBuilder,
  PermissionFlagsBits,
  ActionRowBuilder,
  StringSelectMenuBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType
} = require("discord.js");

const EPHEMERAL_FLAG = 64;
const VOLUME_DIR = fs.existsSync("/data") ? "/data" : __dirname;
const COLOR_STORE_FILE = process.env.COLOR_DATA_FILE || path.join(VOLUME_DIR, "role-colors-fallback.json");

const PALETTES = {
  pastel: {
    label: "🌸 Pastel",
    colors: [
      { name: "Sakura Pink", hex: "#F4A6C1" },
      { name: "Lavender Mist", hex: "#C3B1E1" },
      { name: "Mint Cream", hex: "#A8E6CF" },
      { name: "Peach Sorbet", hex: "#FFB69E" },
      { name: "Sky Cotton", hex: "#A7D8F5" },
      { name: "Buttercream", hex: "#F7E396" }
    ]
  },
  neon: {
    label: "⚡ Neon & Rave",
    colors: [
      { name: "Electric Cyan", hex: "#00F5D4" },
      { name: "Hot Magenta", hex: "#FF2A85" },
      { name: "Acid Lime", hex: "#B8FF2C" },
      { name: "Ultraviolet", hex: "#9B5DE5" },
      { name: "Laser Orange", hex: "#FF6B00" },
      { name: "Plasma Blue", hex: "#00BBF9" }
    ]
  },
  dark: {
    label: "🌑 Dark & Moody",
    colors: [
      { name: "Obsidian", hex: "#1F2328" },
      { name: "Blood Wine", hex: "#6E1D2B" },
      { name: "Deep Slate", hex: "#334155" },
      { name: "Midnight Plum", hex: "#3B1E54" },
      { name: "Pine Shadow", hex: "#1B4332" },
      { name: "Bronze Ash", hex: "#5C4033" }
    ]
  },
  sunset: {
    label: "🌅 Sunset & Gold",
    colors: [
      { name: "Solar Gold", hex: "#F59E0B" },
      { name: "Coral Flame", hex: "#F97316" },
      { name: "Crimson Rose", hex: "#E11D48" },
      { name: "Orchid Dusk", hex: "#C026D3" },
      { name: "Amber Glow", hex: "#FBBF24" }
    ]
  },
  ice: {
    label: "❄️ Frost & Ocean",
    colors: [
      { name: "Glacier", hex: "#7DD3FC" },
      { name: "Arctic Blue", hex: "#38BDF8" },
      { name: "Cobalt", hex: "#2563EB" },
      { name: "Seafoam", hex: "#2DD4BF" },
      { name: "Periwinkle", hex: "#818CF8" }
    ]
  }
};

const NAMED_COLORS = {
  red: "#EF4444",
  crimson: "#DC2626",
  pink: "#EC4899",
  hotpink: "#FF69B4",
  purple: "#A855F7",
  violet: "#8B5CF6",
  blurple: "#5865F2",
  blue: "#3B82F6",
  cyan: "#06B6D4",
  teal: "#14B8A6",
  green: "#22C55E",
  mint: "#6EE7B7",
  yellow: "#EAB308",
  gold: "#F59E0B",
  orange: "#F97316",
  white: "#F8FAFC",
  gray: "#94A3B8",
  grey: "#94A3B8",
  black: "#111827"
};

function loadColorStore() {
  try {
    if (!fs.existsSync(COLOR_STORE_FILE)) return {};
    const raw = fs.readFileSync(COLOR_STORE_FILE, "utf8").trim();
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function saveColorStore(store) {
  try {
    fs.mkdirSync(path.dirname(COLOR_STORE_FILE), { recursive: true });
    const tmp = `${COLOR_STORE_FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(store, null, 2), "utf8");
    fs.renameSync(tmp, COLOR_STORE_FILE);
  } catch (err) {
    console.error("[customcolor] Failed saving store:", err);
  }
}

function recordGuildColor(guildId, roleId, hex) {
  const store = loadColorStore();
  if (!store[guildId]) store[guildId] = { recent: [], roles: {} };
  store[guildId].roles[roleId] = { hex, updatedAt: Date.now() };
  store[guildId].recent = [hex, ...store[guildId].recent.filter((c) => c !== hex)].slice(0, 8);
  saveColorStore(store);
  return store[guildId].recent;
}

function getGuildRecentColors(guildId) {
  const store = loadColorStore();
  return Array.isArray(store[guildId]?.recent) ? store[guildId].recent : [];
}

function parseColorInput(input) {
  if (!input) return null;
  const raw = String(input).trim().toLowerCase();

  if (["reset", "clear", "default", "none"].includes(raw)) {
    return { hex: null, label: "Default (Cleared)" };
  }

  if (["random", "rand", "rng"].includes(raw)) {
    const all = Object.values(PALETTES).flatMap((p) => p.colors);
    const pick = all[Math.floor(Math.random() * all.length)];
    return { hex: pick.hex, label: `${pick.name} (Random)` };
  }

  if (PALETTES[raw]) {
    const pick = PALETTES[raw].colors[0];
    return { hex: pick.hex, label: `${pick.name} (${PALETTES[raw].label})` };
  }

  const compactNamed = raw.replace(/[\s_-]+/g, "");
  if (NAMED_COLORS[compactNamed]) {
    return { hex: NAMED_COLORS[compactNamed], label: input.trim() };
  }

  // rgb(r, g, b) or r,g,b
  const rgbMatch = raw.match(/^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*[\d.]+)?\s*\)$/)
    || raw.match(/^(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})$/);
  if (rgbMatch) {
    const vals = rgbMatch.slice(1, 4).map((n) => Number.parseInt(n, 10));
    if (vals.every((v) => v >= 0 && v <= 255)) {
      const hex = `#${vals.map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase()}`;
      return { hex, label: `RGB(${vals.join(", ")})` };
    }
    return null;
  }

  // #RGB or #RRGGBB
  const hexClean = raw.replace(/^#/, "");
  if (/^[0-9a-f]{3}$/i.test(hexClean)) {
    const expanded = hexClean.split("").map((ch) => ch + ch).join("").toUpperCase();
    return { hex: `#${expanded}`, label: `#${expanded}` };
  }
  if (/^[0-9a-f]{6}$/i.test(hexClean)) {
    const upper = hexClean.toUpperCase();
    return { hex: `#${upper}`, label: `#${upper}` };
  }

  return null;
}

function resolveRole(message, rawArg) {
  if (message.mentions?.roles?.size > 0) {
    return message.mentions.roles.first();
  }
  if (!rawArg) return null;
  const idMatch = String(rawArg).match(/^<@&(\d+)>$/);
  const roleId = idMatch ? idMatch[1] : String(rawArg).trim();
  if (/^\d{15,22}$/.test(roleId)) {
    return message.guild.roles.cache.get(roleId) || null;
  }
  const lower = String(rawArg).trim().toLowerCase();
  return message.guild.roles.cache.find((r) => r.name.toLowerCase() === lower) || null;
}

function validateRoleEditable(message, role) {
  if (!role || role.id === message.guild.id) {
    return "❌ You can't recolor `@everyone`. Pick a specific role.";
  }
  const me = message.guild.members.me;
  if (!me?.permissions.has(PermissionFlagsBits.ManageRoles)) {
    return "❌ I need **Manage Roles** permission.";
  }
  if (role.position >= me.roles.highest.position) {
    return `❌ Move my bot role above ${role} in Server Settings so I can edit it.`;
  }
  if (
    message.guild.ownerId !== message.author.id &&
    role.position >= message.member.roles.highest.position
  ) {
    return `❌ ${role} is equal to or higher than your highest role.`;
  }
  return null;
}

function deleteLater(msg, ms = 6000) {
  if (!msg) return;
  setTimeout(() => msg.delete().catch(() => null), ms);
}

function buildPaletteRows(selectedPaletteKey = "pastel", disabled = false) {
  const paletteOptions = Object.entries(PALETTES).map(([key, pal]) => ({
    label: pal.label,
    value: `pal_${key}`,
    default: key === selectedPaletteKey
  }));

  const currentPalette = PALETTES[selectedPaletteKey] || PALETTES.pastel;
  const colorOptions = currentPalette.colors.map((c) => ({
    label: `${c.name} (${c.hex})`,
    value: `hex_${c.hex}`
  }));

  const paletteMenu = new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId("cc_palette_select")
      .setPlaceholder("Choose a color palette...")
      .addOptions(paletteOptions)
      .setDisabled(disabled)
  );

  const colorMenu = new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId("cc_color_select")
      .setPlaceholder(`Pick a color from ${currentPalette.label}...`)
      .addOptions(colorOptions)
      .setDisabled(disabled)
  );

  const buttonRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId("cc_random")
      .setLabel("🎲 Random")
      .setStyle(ButtonStyle.Primary)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId("cc_reset")
      .setLabel("↩️ Reset")
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled)
  );

  return [paletteMenu, colorMenu, buttonRow];
}

function buildResultEmbed(message, role, hex, label, recentColors) {
  const botName = message.client?.user?.username || "Bot";
  const embedColor = hex || "#5865F2";
  const swatchLine = recentColors.length
    ? `\n**Recent in this server:** ${recentColors.map((c) => `\`${c}\``).join(" · ")}`
    : "";

  return new EmbedBuilder()
    .setColor(embedColor)
    .setTitle("🎨 Role Color Updated")
    .setDescription(
      `Role: ${role}\n` +
      `Color: **${hex ? `${hex} (${label})` : "Default / Cleared"}**` +
      swatchLine
    )
    .addFields({
      name: "Quick Picker Reference",
      value: "[Coolors](https://coolors.co) · [ColorHexa](https://www.colorhexa.com) · [HTML Color Codes](https://htmlcolorcodes.com)",
      inline: false
    })
    .setFooter({ text: `${botName} • Role Color Studio` })
    .setTimestamp();
}

module.exports = {
  name: "customcolor",
  aliases: ["rolecolor", "color", "palette"],
  description: "Fast role color studio with palettes, dropdowns, hex/RGB/names, and quick presets.",
  async execute(message, args = [], prefix = "?") {
    if (!message?.guild || !message.member) return;

    if (!message.member.permissions.has(PermissionFlagsBits.ManageRoles)) {
      const m = await message.reply("❌ You need **Manage Roles** permission to change role colors.").catch(() => null);
      deleteLater(m, 5000);
      return m;
    }

    const role = resolveRole(message, args[0]);
    if (!role) {
      const recent = getGuildRecentColors(message.guild.id);
      const embed = new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle("🎨 Role Color Studio")
        .setDescription(
          `Change any role's color without opening Server Settings.\n\n` +
          `**Fast Commands:**\n` +
          `• \`${prefix}customcolor @role\` — Open interactive palette picker\n` +
          `• \`${prefix}customcolor @role #FF69B4\` — Hex, \`rgb(r,g,b)\`, or color name\n` +
          `• \`${prefix}customcolor @role random\` — Instant palette roll\n` +
          `• \`${prefix}customcolor @role reset\` — Clear custom color\n\n` +
          `**External Pickers:** [Coolors](https://coolors.co) · [ColorHexa](https://www.colorhexa.com)` +
          (recent.length ? `\n**Recent Server Swatches:** ${recent.map((c) => `\`${c}\``).join(" · ")}` : "")
        )
        .setFooter({ text: `${message.client?.user?.username || "Bot"} • Role Color Studio` });
      return message.reply({ embeds: [embed] });
    }

    const permError = validateRoleEditable(message, role);
    if (permError) {
      const m = await message.reply(permError).catch(() => null);
      deleteLater(m, 6000);
      return m;
    }

    // Direct color argument provided -> apply immediately
    if (args.length >= 2) {
      const rawColorArg = args.slice(1).join(" ");
      const parsed = parseColorInput(rawColorArg);
      if (!parsed) {
        const m = await message
          .reply("❌ Invalid color. Use `#RRGGBB`, `rgb(r,g,b)`, a color name (`pastel pink`, `mint`, `gold`), `random`, or `reset`.")
          .catch(() => null);
        deleteLater(m, 6000);
        return m;
      }

      try {
        await role.setColor(parsed.hex, `Color updated by ${message.author.tag}`);
        const recent = parsed.hex
          ? recordGuildColor(message.guild.id, role.id, parsed.hex)
          : getGuildRecentColors(message.guild.id);
        return message.reply({
          embeds: [buildResultEmbed(message, role, parsed.hex, parsed.label, recent)]
        });
      } catch (err) {
        console.error("[customcolor] setColor error:", err);
        const m = await message.reply("❌ Failed to update role color. Check role hierarchy and permissions.").catch(() => null);
        deleteLater(m, 6000);
        return m;
      }
    }

    // Interactive Palette Studio when no color arg is given
    let currentPaletteKey = "pastel";
    const recent = getGuildRecentColors(message.guild.id);

    const studioEmbed = new EmbedBuilder()
      .setColor(role.hexColor || "#5865F2")
      .setTitle(`🎨 Color Studio — ${role.name}`)
      .setDescription(
        `Target: ${role} (Current: \`${role.hexColor || "Default"}\`)\n` +
        `Pick a palette below or hit **Random** / **Reset**.\n` +
        `Need a custom hex fast? [Coolors](https://coolors.co) · [ColorHexa](https://www.colorhexa.com)` +
        (recent.length ? `\n**Recent:** ${recent.map((c) => `\`${c}\``).join(" · ")}` : "")
      )
      .setFooter({ text: `${message.client?.user?.username || "Bot"} • Studio expires in 2m` });

    const studioMsg = await message.reply({
      embeds: [studioEmbed],
      components: buildPaletteRows(currentPaletteKey, false)
    });

    const collector = studioMsg.createMessageComponentCollector({
      time: 120_000
    });

    collector.on("collect", async (interaction) => {
      if (interaction.user.id !== message.author.id) {
        return interaction.reply({
          content: `❌ Only ${message.author} can use this color picker.`,
          flags: EPHEMERAL_FLAG
        });
      }

      const recheck = validateRoleEditable(message, role);
      if (recheck) {
        return interaction.reply({ content: recheck, flags: EPHEMERAL_FLAG });
      }

      if (interaction.isStringSelectMenu() && interaction.customId === "cc_palette_select") {
        currentPaletteKey = interaction.values[0].replace(/^pal_/, "");
        return interaction.update({
          embeds: [studioEmbed],
          components: buildPaletteRows(currentPaletteKey, false)
        });
      }

      let nextHex = null;
      let nextLabel = "Default (Cleared)";

      if (interaction.isStringSelectMenu() && interaction.customId === "cc_color_select") {
        nextHex = interaction.values[0].replace(/^hex_/, "");
        const pal = PALETTES[currentPaletteKey];
        const found = pal?.colors.find((c) => c.hex.toUpperCase() === nextHex.toUpperCase());
        nextLabel = found ? found.name : nextHex;
      } else if (interaction.isButton() && interaction.customId === "cc_random") {
        const parsed = parseColorInput("random");
        nextHex = parsed.hex;
        nextLabel = parsed.label;
      } else if (interaction.isButton() && interaction.customId === "cc_reset") {
        nextHex = null;
        nextLabel = "Default (Cleared)";
      } else {
        return;
      }

      try {
        await role.setColor(nextHex, `Color studio update by ${message.author.tag}`);
        const updatedRecent = nextHex
          ? recordGuildColor(message.guild.id, role.id, nextHex)
          : getGuildRecentColors(message.guild.id);

        return interaction.update({
          embeds: [buildResultEmbed(message, role, nextHex, nextLabel, updatedRecent)],
          components: buildPaletteRows(currentPaletteKey, false)
        });
      } catch (err) {
        console.error("[customcolor] collector setColor error:", err);
        return interaction.reply({
          content: "❌ Failed to update role color. Check my role position.",
          flags: EPHEMERAL_FLAG
        });
      }
    });

    collector.on("end", () => {
      studioMsg.edit({ components: buildPaletteRows(currentPaletteKey, true) }).catch(() => null);
    });

    return studioMsg;
  }
};
