const fs = require("fs");
const path = require("path");
const {
  EmbedBuilder,
  PermissionFlagsBits,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  MessageFlags
} = require("discord.js");

const VOLUME_DIR = fs.existsSync("/data") ? "/data" : path.join(__dirname, "..");
const VERIFY_FALLBACK_FILE =
  process.env.VERIFY_DATA_FILE || path.join(VOLUME_DIR, "verification-fallback.json");
const VERIFY_BACKUP_FILE = `${VERIFY_FALLBACK_FILE}.bak`;

const DEFAULT_CONFIG = Object.freeze({
  verifiedRole: null,
  unverifiedRole: null,
  panelChannelId: null,
  trustedDays: 7,
  autokick: false,
  autoban: false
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
  readJsonSafe(VERIFY_FALLBACK_FILE) || readJsonSafe(VERIFY_BACKUP_FILE) || {};

function saveFallback() {
  try {
    const serialized = JSON.stringify(fallbackStore, null, 2);
    fs.mkdirSync(path.dirname(VERIFY_FALLBACK_FILE), { recursive: true });
    const tmp = `${VERIFY_FALLBACK_FILE}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, serialized, "utf8");
    fs.renameSync(tmp, VERIFY_FALLBACK_FILE);

    try {
      const bakTmp = `${VERIFY_BACKUP_FILE}.${process.pid}.tmp`;
      fs.writeFileSync(bakTmp, serialized, "utf8");
      fs.renameSync(bakTmp, VERIFY_BACKUP_FILE);
    } catch {
      // Non-fatal backup failure
    }
  } catch (err) {
    console.error("[verify] Fallback save failed:", err);
  }
}

function getGuildVerifyConfig(guildId, getGuildData) {
  const key = String(guildId);
  let guildData = null;

  if (typeof getGuildData === "function") {
    try {
      guildData = getGuildData(key);
    } catch {
      guildData = null;
    }
  }

  const fb = fallbackStore[key] && typeof fallbackStore[key] === "object" ? fallbackStore[key] : {};
  const rt =
    guildData && typeof guildData.verification === "object" ? guildData.verification : {};

  const merged = {
    ...DEFAULT_CONFIG,
    ...fb,
    ...rt
  };

  if (guildData && typeof guildData === "object") {
    guildData.verification = merged;
  }

  return { guildData, config: merged };
}

function persistVerifyConfig(guildId, guildData, config, saveData) {
  const key = String(guildId);
  const clean = {
    verifiedRole: config.verifiedRole || null,
    unverifiedRole: config.unverifiedRole || null,
    panelChannelId: config.panelChannelId || null,
    trustedDays: Number.isFinite(Number(config.trustedDays))
      ? Math.max(0, Number(config.trustedDays))
      : 7,
    autokick: Boolean(config.autokick),
    autoban: Boolean(config.autoban)
  };

  fallbackStore[key] = clean;
  saveFallback();

  if (guildData && typeof guildData === "object") {
    guildData.verification = clean;
  }

  if (typeof saveData === "function") {
    try {
      saveData(key, guildData || { verification: clean });
    } catch (err) {
      console.error("[verify] saveData error:", err);
    }
  }
}

function extractRoleId(input, message) {
  const mentioned = message.mentions?.roles?.first();
  if (mentioned) return mentioned.id;
  const clean = String(input || "").replace(/[<@&>]/g, "").trim();
  return /^\d{15,22}$/.test(clean) ? clean : null;
}

function extractUserId(input, message) {
  const mentioned = message.mentions?.users?.first();
  if (mentioned) return mentioned.id;
  const clean = String(input || "").replace(/[<@!>]/g, "").trim();
  return /^\d{15,22}$/.test(clean) ? clean : null;
}

/**
 * Multi-Factor Diagnostics Engine
 */
function runScanDiagnostics(member, config = DEFAULT_CONFIG) {
  const accountAgeDays =
    (Date.now() - member.user.createdTimestamp) / (1000 * 60 * 60 * 24);
  const hasAvatar = member.user.avatar !== null;

  let riskScore = 0;
  const reasons = [];

  const trustedDays = Number.isFinite(Number(config?.trustedDays))
    ? Number(config.trustedDays)
    : 7;

  if (accountAgeDays < trustedDays) {
    riskScore += 50;
    reasons.push(`${Math.floor(accountAgeDays)}d old (< ${trustedDays}d)`);
  } else if (accountAgeDays < 30) {
    riskScore += 20;
    reasons.push("Under 30d old");
  }

  if (!hasAvatar) {
    riskScore += 25;
    reasons.push("Default avatar");
  }

  const username = member.user.username || "";
  const hasRandomGibberish =
    /^[a-z0-9]{8,14}$/i.test(username) && !/[aeiou]/i.test(username);
  const consecutiveNumbers = /\d{5,}/.test(username);

  if (hasRandomGibberish || consecutiveNumbers) {
    riskScore += 25;
    reasons.push("Suspicious username pattern");
  }

  return {
    riskScore: Math.min(riskScore, 100),
    accountAgeDays: Math.floor(accountAgeDays),
    hasAvatar,
    reasons
  };
}

/**
 * Optional button handler for ?verify panel
 */
async function handleVerifyButton(interaction, getGuildData, saveData) {
  if (!interaction?.isButton?.() || interaction.customId !== "verify_member_btn") {
    return false;
  }

  if (!interaction.guild) return true;

  const { guildData, config } = getGuildVerifyConfig(interaction.guild.id, getGuildData);
  if (!config.verifiedRole) {
    await interaction
      .reply({
        content: "❌ Verification is not configured yet in this server.",
        flags: MessageFlags.Ephemeral
      })
      .catch(() => null);
    return true;
  }

  const botMember =
    interaction.guild.members.me ||
    (await interaction.guild.members.fetchMe().catch(() => null));

  if (!botMember?.permissions?.has(PermissionFlagsBits.ManageRoles)) {
    await interaction
      .reply({
        content: "❌ I need **Manage Roles** to verify members.",
        flags: MessageFlags.Ephemeral
      })
      .catch(() => null);
    return true;
  }

  const verifiedRole =
    interaction.guild.roles.cache.get(config.verifiedRole) ||
    (await interaction.guild.roles.fetch(config.verifiedRole).catch(() => null));

  if (!verifiedRole) {
    await interaction
      .reply({
        content: "❌ The configured verified role no longer exists.",
        flags: MessageFlags.Ephemeral
      })
      .catch(() => null);
    return true;
  }

  if (botMember.roles.highest.position <= verifiedRole.position) {
    await interaction
      .reply({
        content: `❌ Move my bot role above **${verifiedRole.name}** to assign it.`,
        flags: MessageFlags.Ephemeral
      })
      .catch(() => null);
    return true;
  }

  const member =
    interaction.member && "roles" in interaction.member
      ? interaction.member
      : await interaction.guild.members.fetch(interaction.user.id).catch(() => null);

  if (!member) {
    await interaction
      .reply({
        content: "❌ Could not load your member profile.",
        flags: MessageFlags.Ephemeral
      })
      .catch(() => null);
    return true;
  }

  try {
    if (!member.roles.cache.has(verifiedRole.id)) {
      await member.roles.add(verifiedRole, "Member verification panel");
    }

    if (config.unverifiedRole && member.roles.cache.has(config.unverifiedRole)) {
      await member.roles.remove(config.unverifiedRole, "Member verified").catch(() => null);
    }

    persistVerifyConfig(interaction.guild.id, guildData, config, saveData);

    await interaction
      .reply({
        content: `✅ You are now verified with **${verifiedRole.name}**.`,
        flags: MessageFlags.Ephemeral
      })
      .catch(() => null);
  } catch (err) {
    console.error("[verify] Button role assignment failed:", err);
    await interaction
      .reply({
        content: "❌ Failed to assign the verified role. Check role hierarchy.",
        flags: MessageFlags.Ephemeral
      })
      .catch(() => null);
  }

  return true;
}

async function handleVerifyCommand(message, args = [], prefix = "?", getGuildData, saveData) {
  if (!message?.guild || message.author?.bot) return;

  const activePrefix = typeof prefix === "string" && prefix ? prefix : "?";
  const guild = message.guild;
  const botName = message.client?.user?.username || "Bot";

  if (!message.member?.permissions?.has(PermissionFlagsBits.ManageGuild)) {
    return message.reply({
      content: "❌ You need **Manage Server** to configure verification.",
      allowedMentions: { parse: [] }
    });
  }

  const { guildData, config } = getGuildVerifyConfig(guild.id, getGuildData);
  const subCommand = String(args[0] || "settings").toLowerCase();

  // 1. Role & threshold configuration
  if (subCommand === "verifiedrole") {
    const roleId = extractRoleId(args[1], message);
    const role = roleId
      ? guild.roles.cache.get(roleId) || (await guild.roles.fetch(roleId).catch(() => null))
      : null;
    if (!role) {
      return message.reply({
        content: `💡 Usage: \`${activePrefix}verify verifiedrole @role\``,
        allowedMentions: { parse: [] }
      });
    }
    config.verifiedRole = role.id;
    persistVerifyConfig(guild.id, guildData, config, saveData);
    return message.reply({
      content: `✅ Verified role set to **${role.name}**.`,
      allowedMentions: { parse: [] }
    });
  }

  if (subCommand === "unverifiedrole") {
    const roleId = extractRoleId(args[1], message);
    const role = roleId
      ? guild.roles.cache.get(roleId) || (await guild.roles.fetch(roleId).catch(() => null))
      : null;
    if (!role) {
      return message.reply({
        content: `💡 Usage: \`${activePrefix}verify unverifiedrole @role\``,
        allowedMentions: { parse: [] }
      });
    }
    config.unverifiedRole = role.id;
    persistVerifyConfig(guild.id, guildData, config, saveData);
    return message.reply({
      content: `✅ Unverified role set to **${role.name}**.`,
      allowedMentions: { parse: [] }
    });
  }

  if (subCommand === "trusteddays") {
    const days = Number.parseInt(args[1], 10);
    if (!Number.isFinite(days) || days < 0 || days > 3650) {
      return message.reply({
        content: `💡 Usage: \`${activePrefix}verify trusteddays <0-3650>\``,
        allowedMentions: { parse: [] }
      });
    }
    config.trustedDays = days;
    persistVerifyConfig(guild.id, guildData, config, saveData);
    return message.reply({
      content: `✅ Minimum trusted account age set to **${days}** days.`,
      allowedMentions: { parse: [] }
    });
  }

  if (subCommand === "autokick") {
    config.autokick = !config.autokick;
    if (config.autokick) config.autoban = false;
    persistVerifyConfig(guild.id, guildData, config, saveData);
    return message.reply({
      content: `🛡️ Auto-kick for untrusted accounts: **${config.autokick ? "ENABLED" : "DISABLED"}**.`,
      allowedMentions: { parse: [] }
    });
  }

  if (subCommand === "autoban") {
    config.autoban = !config.autoban;
    if (config.autoban) config.autokick = false;
    persistVerifyConfig(guild.id, guildData, config, saveData);
    return message.reply({
      content: `🔨 Auto-ban for untrusted accounts: **${config.autoban ? "ENABLED" : "DISABLED"}**.`,
      allowedMentions: { parse: [] }
    });
  }

  // 2. Post interactive verification panel
  if (subCommand === "panel") {
    const targetChannel = message.mentions?.channels?.first() || message.channel;
    config.panelChannelId = targetChannel.id;
    persistVerifyConfig(guild.id, guildData, config, saveData);

    const panelEmbed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle(`🛡️ ${guild.name} • Verification`)
      .setDescription(
        "Click **Verify** below to claim your member role and unlock the server."
      )
      .setFooter({ text: `${botName} • Verification` });

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId("verify_member_btn")
        .setLabel("Verify")
        .setEmoji("✅")
        .setStyle(ButtonStyle.Success)
    );

    const sent = await targetChannel.send({
      embeds: [panelEmbed],
      components: [row],
      allowedMentions: { parse: [] }
    });

    return message.reply({
      content: `✅ Posted verification panel in ${targetChannel}.`,
      allowedMentions: { parse: [] }
    });
  }

  // 3. Single-user diagnostic scan
  if (subCommand === "scan") {
    const targetId = extractUserId(args[1], message);
    if (!targetId) {
      return message.reply({
        content: `💡 Usage: \`${activePrefix}verify scan @user\``,
        allowedMentions: { parse: [] }
      });
    }

    const member =
      guild.members.cache.get(targetId) ||
      (await guild.members.fetch(targetId).catch(() => null));
    if (!member) {
      return message.reply({
        content: "❌ Member not found in this server.",
        allowedMentions: { parse: [] }
      });
    }

    const evaluation = runScanDiagnostics(member, config);
    const embed = new EmbedBuilder()
      .setTitle(`🔍 Diagnostic: ${member.user.username}`)
      .setColor(evaluation.riskScore >= 40 ? 0xef4444 : 0x22c55e)
      .addFields(
        {
          name: "Account Created",
          value: `<t:${Math.floor(member.user.createdTimestamp / 1000)}:F>`,
          inline: false
        },
        {
          name: "Risk Score",
          value: `**${evaluation.riskScore}%** — ${evaluation.reasons.join(", ") || "No flags"}`,
          inline: false
        }
      )
      .setFooter({ text: botName });

    return message.reply({ embeds: [embed], allowedMentions: { parse: [] } });
  }

  // 4. Paginated server mass scan
  if (subCommand === "massscan") {
    const progressEmbed = new EmbedBuilder()
      .setTitle("🔄 Security Directory Scan")
      .setColor(0x3498db)
      .setDescription("Fetching server members...")
      .setTimestamp();

    const statusMessage = await message.reply({
      embeds: [progressEmbed],
      allowedMentions: { parse: [] }
    });

    await guild.members.fetch({ time: 10_000 }).catch(() => null);
    const members = [...guild.members.cache.values()];
    const totalMembers = members.length;

    const flaggedAlts = [];
    let botCount = 0;

    for (let i = 0; i < totalMembers; i++) {
      const member = members[i];
      if (member.user.bot) {
        botCount++;
        continue;
      }

      const diagnostics = runScanDiagnostics(member, config);
      if (diagnostics.riskScore >= 40) {
        flaggedAlts.push({
          mention: `<@${member.id}>`,
          tag: member.user.username,
          score: diagnostics.riskScore,
          reason: diagnostics.reasons.join(", ")
        });
      }

      if ((i + 1) % 60 === 0 || i + 1 === totalMembers) {
        progressEmbed.setDescription(
          `Audited **${i + 1}/${totalMembers}** members • Flagged **${flaggedAlts.length}**`
        );
        await statusMessage.edit({ embeds: [progressEmbed] }).catch(() => null);
      }
    }

    flaggedAlts.sort((a, b) => b.score - a.score);

    if (flaggedAlts.length === 0) {
      const cleanEmbed = new EmbedBuilder()
        .setTitle("🛡️ Security Audit Report")
        .setColor(0x22c55e)
        .setDescription(`✅ Clean sweep across **${totalMembers - botCount}** members.`);
      return statusMessage.edit({ embeds: [cleanEmbed] }).catch(() => null);
    }

    const itemsPerPage = 10;
    const totalPages = Math.ceil(flaggedAlts.length / itemsPerPage);
    let currentPage = 1;

    const generatePageEmbed = (page) => {
      const start = (page - 1) * itemsPerPage;
      const pageItems = flaggedAlts.slice(start, start + itemsPerPage);
      const rows = pageItems
        .map((item) => `\`[${item.score}%]\` ${item.mention} (\`${item.tag}\`) — *${item.reason}*`)
        .join("\n");

      return new EmbedBuilder()
        .setTitle("🚨 Security Audit Report")
        .setColor(0xef4444)
        .setDescription(
          `Audited **${totalMembers - botCount}** members • Flagged **${flaggedAlts.length}**\n\n${rows}`
        )
        .setFooter({ text: `${botName} • Page ${page}/${totalPages}` })
        .setTimestamp();
    };

    const getRow = (page, disabled = false) =>
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId("verify_prev_page")
          .setLabel("◀ Prev")
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(disabled || page === 1),
        new ButtonBuilder()
          .setCustomId("verify_next_page")
          .setLabel("Next ▶")
          .setStyle(ButtonStyle.Primary)
          .setDisabled(disabled || page === totalPages)
      );

    await statusMessage.edit({
      embeds: [generatePageEmbed(currentPage)],
      components: [getRow(currentPage, false)],
      allowedMentions: { parse: [] }
    });

    const collector = statusMessage.createMessageComponentCollector({
      componentType: ComponentType.Button,
      time: 300_000
    });

    collector.on("collect", async (interaction) => {
      if (interaction.user.id !== message.author.id) {
        return interaction.reply({
          content: "❌ Only the command author can paginate this report.",
          flags: MessageFlags.Ephemeral
        });
      }

      if (interaction.customId === "verify_prev_page") currentPage = Math.max(1, currentPage - 1);
      if (interaction.customId === "verify_next_page") {
        currentPage = Math.min(totalPages, currentPage + 1);
      }

      return interaction.update({
        embeds: [generatePageEmbed(currentPage)],
        components: [getRow(currentPage, false)]
      });
    });

    collector.on("end", () => {
      statusMessage.edit({ components: [getRow(currentPage, true)] }).catch(() => null);
    });
    return statusMessage;
  }

  // 5. Settings & manual overview
  const embed = new EmbedBuilder()
    .setTitle("🛡️ Verification Configuration")
    .setColor(0x5865f2)
    .setDescription(
      `• **Verified Role:** ${config.verifiedRole ? `<@&${config.verifiedRole}>` : "Not set"}\n` +
      `• **Unverified Role:** ${config.unverifiedRole ? `<@&${config.unverifiedRole}>` : "Not set"}\n` +
      `• **Panel Channel:** ${config.panelChannelId ? `<#${config.panelChannelId}>` : "Not set"}\n` +
      `• **Trusted Age:** \`${config.trustedDays}d\`\n` +
      `• **Auto-Kick:** ${config.autokick ? "Enabled" : "Disabled"}\n` +
      `• **Auto-Ban:** ${config.autoban ? "Enabled" : "Disabled"}\n\n` +
      `**Commands:**\n` +
      `\`${activePrefix}verify verifiedrole @role\` • \`unverifiedrole @role\`\n` +
      `\`${activePrefix}verify trusteddays <days>\` • \`panel [#channel]\`\n` +
      `\`${activePrefix}verify autokick\` • \`autoban\`\n` +
      `\`${activePrefix}verify scan @user\` • \`massscan\``
    )
    .setFooter({ text: botName })
    .setTimestamp();

  return message.reply({ embeds: [embed], allowedMentions: { parse: [] } });
}

module.exports = {
  name: "verify",
  aliases: ["verification", "antiraid"],
  description: "Multi-server verification panel, risk diagnostics, and paginated mass scan.",
  handleVerifyCommand,
  handleVerifyButton,
  runScanDiagnostics
};
