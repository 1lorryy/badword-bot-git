const os = require("os");
const {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  MessageFlags
} = require("discord.js");

function formatUptime(totalSeconds) {
  const sec = Math.max(0, Math.floor(totalSeconds));
  const days = Math.floor(sec / 86400);
  const hours = Math.floor((sec % 86400) / 3600);
  const minutes = Math.floor((sec % 3600) / 60);
  const seconds = sec % 60;

  const parts = [];
  if (days) parts.push(`${days}d`);
  if (hours) parts.push(`${hours}h`);
  if (minutes) parts.push(`${minutes}m`);
  parts.push(`${seconds}s`);
  return parts.join(" ");
}

function buildStatusEmbed(client, guild, page = 1) {
  const botName = client?.user?.username || "Bot";
  const ping = Number.isFinite(client?.ws?.ping) && client.ws.ping >= 0
    ? `${Math.round(client.ws.ping)}ms`
    : "N/A";

  const mem = process.memoryUsage();
  const rssMb = (mem.rss / 1024 / 1024).toFixed(1);
  const heapMb = (mem.heapUsed / 1024 / 1024).toFixed(1);
  const guildCount = client?.guilds?.cache?.size ?? 0;
  const cachedUsers = client?.guilds?.cache
    ? [...client.guilds.cache.values()].reduce((sum, g) => sum + (g.memberCount || 0), 0)
    : 0;

  if (page === 2) {
    return new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle(`${botName} • Host & Runtime`)
      .addFields(
        { name: "Platform", value: `\`${process.platform} (${os.arch()})\``, inline: true },
        { name: "Node.js", value: `\`${process.version}\``, inline: true },
        { name: "CPU Cores", value: `\`${os.cpus().length}\``, inline: true },
        { name: "Memory (RSS)", value: `\`${rssMb} MB\``, inline: true },
        { name: "Heap Used", value: `\`${heapMb} MB\``, inline: true },
        { name: "Storage Dir", value: `\`${require("fs").existsSync("/data") ? "/data" : "local"}\``, inline: true }
      )
      .setFooter({ text: "Page 2 of 2" })
      .setTimestamp();
  }

  const embed = new EmbedBuilder()
    .setColor(0x22c55e)
    .setTitle(`${botName} • Live Status`)
    .addFields(
      { name: "Gateway Ping", value: `\`${ping}\``, inline: true },
      { name: "Uptime", value: `\`${formatUptime(process.uptime())}\``, inline: true },
      { name: "Servers", value: `\`${guildCount}\``, inline: true },
      { name: "Total Members", value: `\`${cachedUsers.toLocaleString()}\``, inline: true },
      { name: "Memory (RSS)", value: `\`${rssMb} MB\``, inline: true },
      { name: "Channels", value: `\`${client?.channels?.cache?.size ?? 0}\``, inline: true }
    )
    .setFooter({ text: "Page 1 of 2" })
    .setTimestamp();

  if (guild) {
    embed.addFields({
      name: "Current Server",
      value: `**${guild.name}** (\`${guild.memberCount || guild.members?.cache?.size || 0}\` members)`,
      inline: false
    });
  }

  return embed;
}

function buildNavRow(page, disabled = false) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId("status_page_1")
      .setLabel("Overview")
      .setStyle(page === 1 ? ButtonStyle.Primary : ButtonStyle.Secondary)
      .setDisabled(disabled || page === 1),
    new ButtonBuilder()
      .setCustomId("status_page_2")
      .setLabel("Host")
      .setStyle(page === 2 ? ButtonStyle.Primary : ButtonStyle.Secondary)
      .setDisabled(disabled || page === 2)
  );
}

function resolveClient(message, thirdArg) {
  if (message?.client?.user) return message.client;
  if (thirdArg?.user) return thirdArg;
  return null;
}

async function execute(message, args = [], thirdArg = null) {
  if (!message || message.author?.bot) return;

  const client = resolveClient(message, thirdArg);
  if (!client) {
    return message.reply({
      content: "❌ Client reference is unavailable for status checks.",
      allowedMentions: { parse: [] }
    });
  }

  const startTime = Date.now();
  const initialPage = String(args?.[0] || "").toLowerCase() === "host" ? 2 : 1;
  const embed = buildStatusEmbed(client, message.guild, initialPage);
  const apiLatency = Math.max(0, Date.now() - startTime);
  embed.spliceFields(0, 1, {
    name: "Ping / API",
    value: `\`${Number.isFinite(client.ws?.ping) && client.ws.ping >= 0 ? `${Math.round(client.ws.ping)}ms` : "N/A"} / ${apiLatency}ms\``,
    inline: true
  });

  const sent = await message.reply({
    embeds: [embed],
    components: [buildNavRow(initialPage, false)],
    allowedMentions: { parse: [] }
  });

  const collector = sent.createMessageComponentCollector({
    componentType: ComponentType.Button,
    time: 60_000
  });

  let currentPage = initialPage;

  collector.on("collect", async (interaction) => {
    if (interaction.user.id !== message.author.id) {
      return interaction.reply({
        content: "❌ Only the person who ran this command can switch pages.",
        flags: MessageFlags.Ephemeral
      });
    }

    currentPage = interaction.customId === "status_page_2" ? 2 : 1;
    await interaction.update({
      embeds: [buildStatusEmbed(client, message.guild, currentPage)],
      components: [buildNavRow(currentPage, false)]
    }).catch(() => null);
  });

  collector.on("end", () => {
    sent.edit({ components: [buildNavRow(currentPage, true)] }).catch(() => null);
  });

  return sent;
}

async function runInteraction(interaction) {
  if (!interaction?.isChatInputCommand?.()) return;
  const page = interaction.options?.getString("view") === "host" ? 2 : 1;
  const embed = buildStatusEmbed(interaction.client, interaction.guild, page);

  await interaction.reply({
    embeds: [embed],
    components: [buildNavRow(page, false)]
  });
}

module.exports = {
  name: "status",
  aliases: ["ping", "stats", "botinfo", "uptime"],
  category: "Utility",
  description: "Shows live bot latency, uptime, server counts, and host metrics.",
  usage: "status [host]",
  execute,
  runInteraction
};
