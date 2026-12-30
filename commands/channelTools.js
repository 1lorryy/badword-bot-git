const {
  PermissionsBitField,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType
} = require("discord.js");

const DELETE_AFTER_MS = 5000;
const MAX_SLOWMODE_SECONDS = 21600; // 6 hours

// ===== TIME PARSER (supports "10", "10s", "5m", "1h30m", "off") =====
function parseTime(input) {
  if (!input) return null;
  const raw = String(input).toLowerCase().trim();

  if (["off", "0", "none", "reset", "disable"].includes(raw)) return 0;

  // Plain number = seconds
  if (/^\d+$/.test(raw)) {
    return Number.parseInt(raw, 10);
  }

  // Compound format like 1h30m15s
  const regex = /(\d+)\s*(h|hr|hrs|hour|hours|m|min|mins|minute|minutes|s|sec|secs|second|seconds)/g;
  let match;
  let total = 0;
  let matchedAny = false;

  while ((match = regex.exec(raw)) !== null) {
    matchedAny = true;
    const value = Number.parseInt(match[1], 10);
    const unit = match[2];

    if (unit.startsWith("h")) total += value * 3600;
    else if (unit.startsWith("m")) total += value * 60;
    else total += value;
  }

  return matchedAny ? total : null;
}

function formatDuration(seconds) {
  if (!seconds || seconds <= 0) return "Off";
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const parts = [];
  if (h) parts.push(`${h}h`);
  if (m) parts.push(`${m}m`);
  if (s) parts.push(`${s}s`);
  return parts.join(" ");
}

// ===== CHANNEL FINDER =====
function resolveChannelAndArgs(message, args) {
  const mentioned = message.mentions?.channels?.first();
  if (mentioned && args[0]?.includes(mentioned.id)) {
    return { channel: mentioned, restArgs: args.slice(1) };
  }

  const possibleId = args[0]?.replace(/[<#>]/g, "");
  if (possibleId && /^\d{15,22}$/.test(possibleId)) {
    const byId = message.guild.channels.cache.get(possibleId);
    if (byId) return { channel: byId, restArgs: args.slice(1) };
  }

  return { channel: message.channel, restArgs: args };
}

// ===== AUTO-DELETE =====
async function deleteLater(msg, ms = DELETE_AFTER_MS) {
  if (!msg) return;
  setTimeout(() => {
    msg.delete().catch(() => null);
  }, ms);
}

// ===== EMBED SENDER =====
async function sendStatusEmbed(message, color, text, { ephemeralMs = DELETE_AFTER_MS } = {}) {
  const botName = message.client?.user?.username || "Bot";
  const sent = await message.channel
    .send({
      embeds: [
        new EmbedBuilder()
          .setColor(color)
          .setDescription(text)
          .setFooter({ text: `${botName} • Channel Tools` })
      ]
    })
    .catch(() => null);

  if (ephemeralMs > 0) await deleteLater(sent, ephemeralMs);
  return sent;
}

function hasChannelManagePerm(member, message, canManageGuild) {
  if (typeof canManageGuild === "function") {
    return Boolean(canManageGuild(message));
  }
  return (
    member?.permissions?.has(PermissionsBitField.Flags.ManageChannels) ||
    member?.permissions?.has(PermissionsBitField.Flags.ManageGuild)
  );
}

// ===== MAIN HANDLER =====
async function handleChannelToolsCommand(message, args = [], prefix = "?", command = "", canManageGuild) {
  if (!message?.guild || !message.member) return false;

  const cmd = String(command || "").toLowerCase();
  const supported = ["slowmode", "sm", "lock", "unlock", "hide", "unhide", "rename", "topic", "nuke"];
  if (!supported.includes(cmd)) return false;

  if (!hasChannelManagePerm(message.member, message, canManageGuild)) {
    message.delete().catch(() => null);
    const reply = await message.channel.send("❌ You don't have permission to manage channels.").catch(() => null);
    await deleteLater(reply);
    return true;
  }

  const { channel, restArgs } = resolveChannelAndArgs(message, args);

  const me = message.guild.members.me;
  const botPerms = channel.permissionsFor(me);
  if (!botPerms?.has(PermissionsBitField.Flags.ManageChannels)) {
    message.delete().catch(() => null);
    const reply = await message.channel
      .send(`❌ I need **Manage Channels** permission in ${channel}.`)
      .catch(() => null);
    await deleteLater(reply);
    return true;
  }

  // Delete trigger command for cleaner channels (except nuke which shows confirmation)
  if (cmd !== "nuke") {
    message.delete().catch(() => null);
  }

  // ================= SLOWMODE =================
  if (cmd === "slowmode" || cmd === "sm") {
    const timeArg = restArgs[0];

    if (!timeArg) {
      const current = channel.rateLimitPerUser || 0;
      await sendStatusEmbed(
        message,
        0x5865f2,
        `🐢 Current slowmode in ${channel}: \`${formatDuration(current)}\`\nUsage: \`${prefix}slowmode [#channel] <time|off>\` (e.g. \`10s\`, \`1m30s\`, \`2h\`)`,
        { ephemeralMs: 8000 }
      );
      return true;
    }

    const seconds = parseTime(timeArg);
    if (seconds === null || seconds < 0 || seconds > MAX_SLOWMODE_SECONDS) {
      await sendStatusEmbed(
        message,
        0xed4245,
        `❌ Invalid duration. Use \`off\`, \`10s\`, \`5m\`, \`1h30m\`, etc. (Max: **6h**).`
      );
      return true;
    }

    if (typeof channel.setRateLimitPerUser !== "function") {
      await sendStatusEmbed(message, 0xed4245, `❌ Slowmode isn't supported in ${channel}.`);
      return true;
    }

    await channel.setRateLimitPerUser(seconds, `Changed by ${message.author.tag}`).catch(() => null);

    if (seconds === 0) {
      await sendStatusEmbed(message, 0x22c55e, `✅ Slowmode disabled in ${channel}.`);
    } else {
      await sendStatusEmbed(
        message,
        0x5865f2,
        `🐢 Slowmode set to \`${formatDuration(seconds)}\` in ${channel}.`
      );
    }
    return true;
  }

  // ================= LOCK / UNLOCK =================
  if (cmd === "lock" || cmd === "unlock") {
    const isLock = cmd === "lock";
    const reason = restArgs.join(" ").trim() || (isLock ? "No reason provided." : "Channel unlocked.");
    const everyoneId = message.guild.roles.everyone.id;

    if (!channel.permissionOverwrites?.edit) {
      await sendStatusEmbed(message, 0xed4245, `❌ Cannot edit permissions in ${channel}.`);
      return true;
    }

    await channel.permissionOverwrites
      .edit(everyoneId, { SendMessages: isLock ? false : null }, { reason: `${cmd} by ${message.author.tag}` })
      .catch(() => null);

    await sendStatusEmbed(
      message,
      isLock ? 0xed4245 : 0x22c55e,
      isLock
        ? `🔒 Locked ${channel}\n**Reason:** ${reason}`
        : `🔓 Unlocked ${channel}\n**Reason:** ${reason}`,
      { ephemeralMs: 0 }
    );
    return true;
  }

  // ================= HIDE / UNHIDE =================
  if (cmd === "hide" || cmd === "unhide") {
    const isHide = cmd === "hide";
    const everyoneId = message.guild.roles.everyone.id;

    await channel.permissionOverwrites
      .edit(everyoneId, { ViewChannel: isHide ? false : null }, { reason: `${cmd} by ${message.author.tag}` })
      .catch(() => null);

    await sendStatusEmbed(
      message,
      isHide ? 0xf59e0b : 0x22c55e,
      isHide ? `🙈 ${channel} is now hidden from @everyone.` : `👁️ ${channel} is now visible to @everyone.`
    );
    return true;
  }

  // ================= RENAME =================
  if (cmd === "rename") {
    const newName = restArgs.join("-").trim().toLowerCase().slice(0, 100);
    if (!newName) {
      await sendStatusEmbed(message, 0xed4245, `Usage: \`${prefix}rename [#channel] <new-name>\``);
      return true;
    }

    await channel.setName(newName, `Renamed by ${message.author.tag}`).catch(() => null);
    await sendStatusEmbed(message, 0x22c55e, `✏️ Renamed channel to **${newName}**.`);
    return true;
  }

  // ================= TOPIC =================
  if (cmd === "topic") {
    if (typeof channel.setTopic !== "function") {
      await sendStatusEmbed(message, 0xed4245, `❌ Topics aren't supported in ${channel}.`);
      return true;
    }

    const topicText = restArgs.join(" ").trim();
    const clear = ["off", "clear", "none", "reset"].includes(topicText.toLowerCase());
    await channel.setTopic(clear ? null : topicText.slice(0, 1024), `Updated by ${message.author.tag}`).catch(() => null);

    await sendStatusEmbed(
      message,
      0x5865f2,
      clear ? `🧹 Cleared topic in ${channel}.` : `📝 Updated topic in ${channel}.`
    );
    return true;
  }

  // ================= NUKE (WITH CONFIRMATION) =================
  if (cmd === "nuke") {
    if (typeof channel.clone !== "function") {
      await sendStatusEmbed(message, 0xed4245, `❌ ${channel} cannot be nuked.`);
      return true;
    }

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId("nuke_confirm").setLabel("Confirm Nuke").setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId("nuke_cancel").setLabel("Cancel").setStyle(ButtonStyle.Secondary)
    );

    const prompt = await message.reply({
      embeds: [
        new EmbedBuilder()
          .setColor(0xed4245)
          .setTitle("⚠️ Confirm Channel Nuke")
          .setDescription(`This will **clone** ${channel} and **delete** the original channel with all its messages.`)
      ],
      components: [row]
    });

    const collector = prompt.createMessageComponentCollector({
      componentType: ComponentType.Button,
      filter: (i) => i.user.id === message.author.id,
      time: 20000
    });

    collector.on("collect", async (i) => {
      if (i.customId === "nuke_cancel") {
        await i.update({ content: "❌ Nuke cancelled.", embeds: [], components: [] });
        return collector.stop();
      }

      const position = channel.position;
      const cloned = await channel.clone({ reason: `Nuked by ${message.author.tag}` }).catch(() => null);
      if (!cloned) {
        await i.update({ content: "❌ Failed to clone channel.", embeds: [], components: [] });
        return collector.stop();
      }

      await cloned.setPosition(position).catch(() => null);
      await channel.delete(`Nuked by ${message.author.tag}`).catch(() => null);

      await cloned
        .send({
          embeds: [
            new EmbedBuilder()
              .setColor(0x57f287)
              .setDescription(`💥 Channel nuked by **${message.author.tag}**.`)
          ]
        })
        .catch(() => null);

      collector.stop();
    });

    collector.on("end", (_, reason) => {
      if (reason === "time") {
        prompt.edit({ components: [] }).catch(() => null);
      }
    });

    return true;
  }

  return false;
}

module.exports = {
  handleChannelToolsCommand,
  parseTime,
  formatDuration
};
