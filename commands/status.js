const {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  PermissionFlagsBits,
  MessageFlags
} = require("discord.js");

function formatUptime(ms) {
  const totalSeconds = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return `${days}d ${hours}h ${minutes}m ${seconds}s`;
}

module.exports = {
  name: "status",
  aliases: ["ping", "stats", "botinfo"],
  description: "Displays live bot performance, server stats, and your member profile.",

  async execute(message, args = [], thirdArg = null, getGuildData = null) {
    if (!message?.guild || message.author?.bot) return;

    const client =
      thirdArg && typeof thirdArg === "object" && thirdArg.user
        ? thirdArg
        : message.client;
    const prefix = typeof thirdArg === "string" && thirdArg ? thirdArg : "?";
    const guild = message.guild;
    const botName = client?.user?.username || "Bot";

    const gData =
      typeof getGuildData === "function" ? getGuildData(guild.id) || {} : {};

    const botCommandsChannelId = gData.botCommandsChannelId || process.env.BOT_COMMANDS_CHANNEL_ID || null;
    const staffRoleId = gData.staffRoleId || null;

    const isStaff =
      message.member?.permissions?.has(PermissionFlagsBits.Administrator) ||
      message.member?.permissions?.has(PermissionFlagsBits.ManageMessages) ||
      (staffRoleId && message.member?.roles?.cache?.has(staffRoleId));

    if (
      botCommandsChannelId &&
      !isStaff &&
      message.channel.id !== botCommandsChannelId
    ) {
      const warn = await message
        .reply({
          content: `❌ Please use \`${prefix}status\` in <#${botCommandsChannelId}>.`,
          allowedMentions: { parse: [] }
        })
        .catch(() => null);
      if (warn) setTimeout(() => warn.delete().catch(() => null), 5000);
      return warn;
    }

    const uptimeString = formatUptime(client?.uptime);
    const memoryUsed = (process.memoryUsage().heapUsed / 1024 / 1024).toFixed(1);
    const rssUsed = (process.memoryUsage().rss / 1024 / 1024).toFixed(1);
    const ping = Math.round(client?.ws?.ping ?? -1);
    const guildCount = client?.guilds?.cache?.size || 1;

    const totalMembers = guild.memberCount || guild.members.cache.size;
    const boostLevel = guild.premiumTier ? `Level ${guild.premiumTier}` : "Level 0";
    const boostCount = guild.premiumSubscriptionCount || 0;
    const roleCount = guild.roles.cache.size;
    const channelCount = guild.channels.cache.size;

    // Safely compute join rank without blocking/failing on huge guilds
    let joinRankText = "Unavailable";
    try {
      let memberCollection = guild.members.cache;
      if (totalMembers <= 2000 && memberCollection.size < totalMembers) {
        memberCollection = await guild.members.fetch({ time: 5000 }).catch(() => guild.members.cache);
      }
      const sorted = [...memberCollection.values()]
        .filter((m) => m.joinedTimestamp)
        .sort((a, b) => a.joinedTimestamp - b.joinedTimestamp);
      const pos = sorted.findIndex((m) => m.id === message.author.id) + 1;
      if (pos > 0) joinRankText = `**#${pos}** of ${sorted.length}`;
    } catch {
      joinRankText = "Unavailable";
    }

    const joinedTs = message.member?.joinedTimestamp
      ? Math.floor(message.member.joinedTimestamp / 1000)
      : null;
    const createdTs = Math.floor(message.author.createdTimestamp / 1000);
    const aiModel = process.env.OPENAI_MODEL || "Disabled";

    const page1Embed = new EmbedBuilder()
      .setColor(0x8b5cf6)
      .setTitle(`⚡ ${botName} • System Status`)
      .setThumbnail(client?.user?.displayAvatarURL({ size: 256 }) || null)
      .addFields(
        {
          name: "🖥️ Core Metrics",
          value:
            `• **API Ping:** \`${ping >= 0 ? `${ping}ms` : "N/A"}\`\n` +
            `• **Uptime:** \`${uptimeString}\`\n` +
            `• **RAM (Heap / RSS):** \`${memoryUsed} MB / ${rssUsed} MB\`\n` +
            `• **Node.js:** \`${process.version}\``,
          inline: true
        },
        {
          name: "🌐 Bot Network",
          value:
            `• **Servers:** \`${guildCount}\`\n` +
            `• **AI Model:** \`${aiModel}\`\n` +
            `• **Storage:** \`Persistent /data\``,
          inline: true
        }
      )
      .setFooter({ text: `Page 1/2 • ${botName}` })
      .setTimestamp();

    const page2Embed = new EmbedBuilder()
      .setColor(0xec4899)
      .setTitle(`🏰 ${guild.name} • Server & Profile`)
      .setThumbnail(message.author.displayAvatarURL({ size: 256 }))
      .addFields(
        {
          name: "📊 Server Stats",
          value:
            `• **Members:** \`${totalMembers.toLocaleString()}\`\n` +
            `• **Boosts:** \`${boostCount}\` (${boostLevel})\n` +
            `• **Channels / Roles:** \`${channelCount}\` / \`${roleCount}\``,
          inline: true
        },
        {
          name: "👤 Your Profile",
          value:
            `• **Join Rank:** ${joinRankText}\n` +
            `• **Joined:** ${joinedTs ? `<t:${joinedTs}:R>` : "Unknown"}\n` +
            `• **Account Created:** <t:${createdTs}:D> (<t:${createdTs}:R>)`,
          inline: true
        }
      )
      .setFooter({ text: `Page 2/2 • ${guild.name}` })
      .setTimestamp();

    const getRow = (page, disabled = false) =>
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId("status_prev")
          .setLabel("◀ System")
          .setStyle(ButtonStyle.Primary)
          .setDisabled(disabled || page === 1),
        new ButtonBuilder()
          .setCustomId("status_next")
          .setLabel("Server & Profile ▶")
          .setStyle(ButtonStyle.Primary)
          .setDisabled(disabled || page === 2)
      );

    let currentPage = 1;
    const response = await message.reply({
      embeds: [page1Embed],
      components: [getRow(1, false)],
      allowedMentions: { parse: [] }
    });

    const collector = response.createMessageComponentCollector({
      componentType: ComponentType.Button,
      time: 60_000
    });

    collector.on("collect", async (interaction) => {
      if (interaction.user.id !== message.author.id) {
        return interaction.reply({
          content: `❌ Run \`${prefix}status\` yourself to switch pages.`,
          flags: MessageFlags.Ephemeral
        });
      }

      if (interaction.customId === "status_prev") currentPage = 1;
      if (interaction.customId === "status_next") currentPage = 2;

      return interaction.update({
        embeds: [currentPage === 1 ? page1Embed : page2Embed],
        components: [getRow(currentPage, false)]
      });
    });

    collector.on("end", () => {
      response.edit({ components: [getRow(currentPage, true)] }).catch(() => null);
    });

    return response;
  }
};
