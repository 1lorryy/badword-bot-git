const fs = require("fs");
const path = require("path");
const {
  PermissionsBitField,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType
} = require("discord.js");

let botCore = null;
try {
  botCore = require("../botCore.js");
} catch {
  botCore = null;
}

const VOLUME_DIR = fs.existsSync("/data") ? "/data" : __dirname;
const BDAY_FALLBACK_FILE =
  process.env.BDAY_DATA_FILE || path.join(VOLUME_DIR, "birthdays-fallback.json");

const ENV_BIRTHDAY_ROLE_ID = process.env.BIRTHDAY_ROLE_ID || null;
const ENV_BDAY_ANNOUNCE_CHANNEL_ID = process.env.BDAY_ANNOUNCE_CHANNEL_ID || null;
const ENV_ALLOWED_CHANNELS = (process.env.BDAY_ALLOWED_CHANNELS || "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const COOLDOWN_MS = 14 * 24 * 60 * 60 * 1000; // 2 weeks
const REMINDER_UTC_HOUR = Number.parseInt(process.env.BDAY_REMINDER_HOUR || "14", 10);

const BDAY_WISHES = [
  "Wishing you an amazing day filled with good vibes and great energy! 🎈✨",
  "Hope your special day brings you all the happiness and cake you can handle! 🍰🎉",
  "Happy birthday! Wishing you a fantastic year ahead full of wins! 🥳🎁",
  "Time to celebrate! Hope you have an absolute banger of a birthday today! 🚀🎂"
];

const REMINDER_WISHES = [
  "Friendly reminder that <@uid> is still celebrating their birthday today! Drop some love below! 💬✨",
  "Just passing by to say it's still <@uid>'s special day! Keep the birthday energy going! 🎂🎉",
  "Don't forget to wish <@uid> a happy birthday before the day wraps up! 🥳🎈"
];

function loadFallbackStore() {
  try {
    if (!fs.existsSync(BDAY_FALLBACK_FILE)) return {};
    const raw = fs.readFileSync(BDAY_FALLBACK_FILE, "utf8");
    const parsed = raw.trim() ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (err) {
    console.error("[birthday] Failed to load fallback store:", err);
    return {};
  }
}

let fallbackStore = loadFallbackStore();

function saveFallbackStore() {
  try {
    fs.mkdirSync(path.dirname(BDAY_FALLBACK_FILE), { recursive: true });
    const tmp = `${BDAY_FALLBACK_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(fallbackStore, null, 2), "utf8");
    fs.renameSync(tmp, BDAY_FALLBACK_FILE);
  } catch (err) {
    console.error("[birthday] Failed to save fallback store:", err);
  }
}

function getGuildStore(guildId, getGuildData) {
  const key = String(guildId);
  let gData = null;

  if (typeof getGuildData === "function") {
    gData = getGuildData(key);
  }

  if (!gData || typeof gData !== "object") {
    if (!fallbackStore[key]) fallbackStore[key] = { birthdays: {}, birthdayConfig: {} };
    gData = fallbackStore[key];
  }

  if (!gData.birthdays || typeof gData.birthdays !== "object") gData.birthdays = {};
  if (!gData.birthdayConfig || typeof gData.birthdayConfig !== "object") {
    gData.birthdayConfig = {
      channelId: ENV_BDAY_ANNOUNCE_CHANNEL_ID,
      roleId: ENV_BIRTHDAY_ROLE_ID,
      allowedChannelIds: [...ENV_ALLOWED_CHANNELS]
    };
  }

  // Merge any fallback birthdays if guildData is empty after a restart
  const fbGuild = fallbackStore[key];
  if (fbGuild?.birthdays && typeof fbGuild.birthdays === "object") {
    for (const [uid, entry] of Object.entries(fbGuild.birthdays)) {
      if (!gData.birthdays[uid] && entry) {
        gData.birthdays[uid] = { ...entry };
      } else if (gData.birthdays[uid] && entry) {
        gData.birthdays[uid].lastWishedYear = Math.max(
          gData.birthdays[uid].lastWishedYear || 0,
          entry.lastWishedYear || 0
        );
        gData.birthdays[uid].lastRemindedYear = Math.max(
          gData.birthdays[uid].lastRemindedYear || 0,
          entry.lastRemindedYear || 0
        );
      }
    }
  }

  return gData;
}

function persistGuildBirthdays(guildId, gData, saveData) {
  const key = String(guildId);
  fallbackStore[key] = {
    birthdays: gData.birthdays || {},
    birthdayConfig: gData.birthdayConfig || {}
  };
  saveFallbackStore();

  if (typeof saveData === "function") {
    try {
      if (saveData.length >= 2) {
        saveData(key, gData);
      } else {
        saveData();
      }
    } catch (err) {
      console.error("[birthday] saveData error:", err);
    }
  }
}

function isValidMonthDay(month, day) {
  if (!Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const daysInMonth = new Date(Date.UTC(2024, month, 0)).getUTCDate(); // leap-safe
  return day <= daysInMonth;
}

function canManageBday(message) {
  if (!message?.member || !message.guild) return false;
  const ownerId = botCore?.BOT_OWNER_ID || process.env.BOT_OWNER_ID || "";
  if (ownerId && message.author.id === ownerId) return true;
  if (typeof botCore?.isGuildStaff === "function" && botCore.isGuildStaff(message.member)) {
    return true;
  }
  return message.member.permissions.has(PermissionsBitField.Flags.ManageGuild);
}

function resolveBirthdayChannelId(guild, gData) {
  const coreCfg = botCore?.getGuild?.(guild.id);
  return (
    gData?.birthdayConfig?.channelId ||
    coreCfg?.birthdayChannelId ||
    coreCfg?.welcomeChannelId ||
    ENV_BDAY_ANNOUNCE_CHANNEL_ID ||
    null
  );
}

function resolveBirthdayRoleId(guild, gData) {
  const coreCfg = botCore?.getGuild?.(guild.id);
  return (
    gData?.birthdayConfig?.roleId ||
    coreCfg?.birthdayRoleId ||
    ENV_BIRTHDAY_ROLE_ID ||
    null
  );
}

function resolveAllowedChannels(guild, gData) {
  const cfgList = gData?.birthdayConfig?.allowedChannelIds;
  if (Array.isArray(cfgList) && cfgList.length > 0) return cfgList;
  const coreCfg = botCore?.getGuild?.(guild.id);
  if (coreCfg?.funChannelId) return [coreCfg.funChannelId];
  return ENV_ALLOWED_CHANNELS;
}

async function sendBirthdayWish(guild, uid, entry, gData, saveData, { isReminder = false } = {}) {
  const now = new Date();
  const currentYear = now.getUTCFullYear();
  const month = now.getUTCMonth() + 1;
  const day = now.getUTCDate();
  const hour = now.getUTCHours();
  const footerStamp = `utc: ${String(month).padStart(2, "0")}/${String(day).padStart(2, "0")}/${currentYear} ${String(hour).padStart(2, "0")}:00`;

  const channelId = resolveBirthdayChannelId(guild, gData);
  const channel = channelId ? await guild.channels.fetch(channelId).catch(() => null) : null;
  const roleId = resolveBirthdayRoleId(guild, gData);
  const role = roleId ? guild.roles.cache.get(roleId) || (await guild.roles.fetch(roleId).catch(() => null)) : null;
  const member = await guild.members.fetch(uid).catch(() => null);

  let modified = false;

  if (!isReminder) {
    if (entry.lastWishedYear !== currentYear) {
      if (channel && channel.isTextBased()) {
        const wish = BDAY_WISHES[Math.floor(Math.random() * BDAY_WISHES.length)];
        const embed = new EmbedBuilder()
          .setTitle("🎉 Happy Birthday! 🎂")
          .setColor(0xff69b4)
          .setDescription(`Wishing a very happy birthday to <@${uid}>! ${wish}`)
          .setFooter({ text: `${guild.client?.user?.username || "Bot"} • ${footerStamp}` })
          .setTimestamp();

        await channel.send({ content: `🎂 <@${uid}>`, embeds: [embed] }).catch(() => null);
      }
      entry.lastWishedYear = currentYear;
      modified = true;
    }

    if (role && member && !member.roles.cache.has(role.id)) {
      await member.roles.add(role, "Birthday role").catch(() => null);
    }
  } else {
    if (entry.lastRemindedYear !== currentYear) {
      if (channel && channel.isTextBased()) {
        const tpl = REMINDER_WISHES[Math.floor(Math.random() * REMINDER_WISHES.length)];
        const text = tpl.replace(/<@uid>/g, `<@${uid}>`);
        const embed = new EmbedBuilder()
          .setTitle("⏰ Birthday Reminder! 🎈")
          .setColor(0xffb6c1)
          .setDescription(text)
          .setFooter({ text: `${guild.client?.user?.username || "Bot"} • ${footerStamp}` })
          .setTimestamp();

        await channel.send({ embeds: [embed] }).catch(() => null);
      }
      entry.lastRemindedYear = currentYear;
      modified = true;
    }
  }

  if (modified) {
    gData.birthdays[uid] = entry;
    persistGuildBirthdays(guild.id, gData, saveData);
  }
}

async function handleBirthdayCommand(message, args = [], prefix = "?", getGuildData, saveData) {
  if (!message.guild) return;

  const gData = getGuildStore(message.guild.id, getGuildData);
  const sub = (args[0] || "").toLowerCase();

  // Admin config commands always allowed for staff
  if (sub === "channel") {
    if (!canManageBday(message)) {
      return message.reply("❌ You need **Manage Guild** or a Staff role to set the birthday channel.");
    }
    const ch = message.mentions.channels.first() || message.guild.channels.cache.get(args[1]) || message.channel;
    gData.birthdayConfig.channelId = ch.id;
    persistGuildBirthdays(message.guild.id, gData, saveData);
    return message.reply(`✅ Birthday announcement channel set to ${ch}.`);
  }

  if (sub === "role") {
    if (!canManageBday(message)) {
      return message.reply("❌ You need **Manage Guild** or a Staff role to set the birthday role.");
    }
    const role = message.mentions.roles.first() || message.guild.roles.cache.get(args[1]);
    if (!role) return message.reply(`❌ Usage: \`${prefix}bday role @Role\``);
    gData.birthdayConfig.roleId = role.id;
    persistGuildBirthdays(message.guild.id, gData, saveData);
    return message.reply(`✅ Birthday role set to ${role}.`);
  }

  if (sub === "check" || sub === "test") {
    if (!canManageBday(message)) {
      return message.reply("❌ You need **Manage Guild** or a Staff role to run a birthday check.");
    }
    await checkBirthdays(message.client, getGuildData, saveData);
    return message.reply("✅ Ran birthday check across servers.");
  }

  // Optional channel restriction if explicitly configured
  const allowedChannels = resolveAllowedChannels(message.guild, gData);
  if (allowedChannels.length > 0 && !allowedChannels.includes(message.channel.id) && !canManageBday(message)) {
    const notice = await message.reply(
      `❌ Use birthday commands in ${allowedChannels.map((id) => `<#${id}>`).join(", ")}.`
    );
    setTimeout(() => {
      notice.delete().catch(() => null);
      message.delete().catch(() => null);
    }, 5000);
    return;
  }

  if (sub === "set") {
    const rawRest = args.slice(1).join(" ");
    const matches = rawRest.match(/\d+/g);
    if (!matches || matches.length < 2) {
      return message.reply(`❌ Use: \`${prefix}bday set MM DD\` (e.g., \`${prefix}bday set 12 25\`)`);
    }

    const m = Number.parseInt(matches[0], 10);
    const d = Number.parseInt(matches[1], 10);

    if (!isValidMonthDay(m, d)) {
      return message.reply(`❌ Invalid date! Use \`${prefix}bday set MM DD\` (valid calendar month/day).`);
    }

    const existing = gData.birthdays[message.author.id];
    if (
      existing?.lastUpdated &&
      Date.now() - existing.lastUpdated < COOLDOWN_MS &&
      !canManageBday(message)
    ) {
      const remainingDays = Math.ceil((COOLDOWN_MS - (Date.now() - existing.lastUpdated)) / 86400000);
      return message.reply(
        `❌ 2-week cooldown active! You can change your birthday again in **${remainingDays}** day(s).`
      );
    }

    const now = new Date();
    const isTodayUtc = now.getUTCMonth() + 1 === m && now.getUTCDate() === d;
    const currentYear = now.getUTCFullYear();

    const nextEntry = {
      day: d,
      month: m,
      lastUpdated: Date.now(),
      lastWishedYear: existing?.month === m && existing?.day === d ? existing.lastWishedYear || 0 : 0,
      lastRemindedYear: existing?.month === m && existing?.day === d ? existing.lastRemindedYear || 0 : 0
    };

    gData.birthdays[message.author.id] = nextEntry;
    persistGuildBirthdays(message.guild.id, gData, saveData);

    await message.reply(
      `✅ Birthday set to **${String(m).padStart(2, "0")}/${String(d).padStart(2, "0")}**!`
    );

    if (isTodayUtc && nextEntry.lastWishedYear !== currentYear) {
      await sendBirthdayWish(message.guild, message.author.id, nextEntry, gData, saveData, {
        isReminder: false
      });
    }
    return;
  }

  if (sub === "remove" || sub === "clear" || sub === "delete") {
    if (!gData.birthdays[message.author.id]) {
      return message.reply("❌ You don't have a birthday registered.");
    }
    delete gData.birthdays[message.author.id];
    persistGuildBirthdays(message.guild.id, gData, saveData);
    return message.reply("🗑️ Removed your birthday.");
  }

  if (sub === "closest" || sub === "list") {
    const entries = Object.entries(gData.birthdays || {});
    if (!entries.length) {
      return message.reply(`❌ No birthdays registered yet. Use \`${prefix}bday set MM DD\`.`);
    }

    const now = new Date();
    const todayMidnight = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

    const list = entries
      .map(([uid, b]) => {
        let tgt = new Date(Date.UTC(now.getUTCFullYear(), b.month - 1, b.day));
        if (tgt < todayMidnight) tgt = new Date(Date.UTC(now.getUTCFullYear() + 1, b.month - 1, b.day));
        const diffDays = Math.max(0, Math.round((tgt.getTime() - todayMidnight.getTime()) / 86400000));
        return { uid, day: b.day, month: b.month, diffDays };
      })
      .sort((a, b) => a.diffDays - b.diffDays);

    const perPage = 10;
    const totalPages = Math.ceil(list.length / perPage);
    let page = 0;

    const buildEmbed = (p) => {
      const start = p * perPage;
      const slice = list.slice(start, start + perPage);
      const lines = slice.map((item, idx) => {
        const num = start + idx + 1;
        const mm = String(item.month).padStart(2, "0");
        const dd = String(item.day).padStart(2, "0");
        const tag = item.diffDays === 0 ? "🎉 **TODAY!**" : `In **${item.diffDays}**d`;
        return `**${num}.** <@${item.uid}> • **${mm}/${dd}** (${tag})`;
      });

      return new EmbedBuilder()
        .setTitle(`🎂 ${message.guild.name} — Upcoming Birthdays`)
        .setColor(0x5865f2)
        .setDescription(`${lines.join("\n")}\n\n🔹 Set yours with \`${prefix}bday set MM DD\``)
        .setFooter({
          text: `Page ${p + 1}/${totalPages} • Total: ${list.length} • Type a page # to jump`
        })
        .setTimestamp();
    };

    const buildRow = (p, disabled = false) =>
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId("bday_prev")
          .setLabel("⬅️ Prev")
          .setStyle(ButtonStyle.Primary)
          .setDisabled(disabled || p === 0),
        new ButtonBuilder()
          .setCustomId("bday_next")
          .setLabel("Next ➡️")
          .setStyle(ButtonStyle.Primary)
          .setDisabled(disabled || p >= totalPages - 1)
      );

    const msg = await message.reply({
      embeds: [buildEmbed(page)],
      components: totalPages > 1 ? [buildRow(page)] : []
    });

    if (totalPages > 1) {
      const btnCollector = msg.createMessageComponentCollector({
        componentType: ComponentType.Button,
        filter: (i) => i.user.id === message.author.id,
        time: 90000
      });

      const txtCollector = message.channel.createMessageCollector({
        filter: (m) => m.author.id === message.author.id && /^\d+$/.test(m.content.trim()),
        time: 90000
      });

      btnCollector.on("collect", async (i) => {
        if (i.customId === "bday_prev") page = Math.max(0, page - 1);
        if (i.customId === "bday_next") page = Math.min(totalPages - 1, page + 1);
        await i.update({ embeds: [buildEmbed(page)], components: [buildRow(page)] }).catch(() => null);
      });

      txtCollector.on("collect", async (m) => {
        const targetPage = Number.parseInt(m.content.trim(), 10);
        if (targetPage >= 1 && targetPage <= totalPages) {
          page = targetPage - 1;
          await msg.edit({ embeds: [buildEmbed(page)], components: [buildRow(page)] }).catch(() => null);
          m.delete().catch(() => null);
        }
      });

      btnCollector.on("end", () => {
        txtCollector.stop();
        msg.edit({ components: [buildRow(page, true)] }).catch(() => null);
      });
    }
    return;
  }

  const targetId =
    message.mentions.users.first()?.id ||
    args[0]?.replace(/[<@!>]/g, "") ||
    message.author.id;

  const entry = gData.birthdays?.[targetId];
  if (!entry) {
    return message.reply(
      targetId === message.author.id
        ? `❌ You haven't set your birthday yet! Use \`${prefix}bday set MM DD\``
        : "❌ No birthday found for that user."
    );
  }

  return message.reply(
    `🎂 ${targetId === message.author.id ? "Your" : `<@${targetId}>'s`} birthday is **${String(entry.month).padStart(2, "0")}/${String(entry.day).padStart(2, "0")}**.`
  );
}

async function checkBirthdays(client, getGuildData, saveData) {
  try {
    const now = new Date();
    const day = now.getUTCDate();
    const month = now.getUTCMonth() + 1;
    const hour = now.getUTCHours();
    const year = now.getUTCFullYear();

    for (const guild of client.guilds.cache.values()) {
      const gData = getGuildStore(guild.id, getGuildData);
      const birthdays = gData.birthdays || {};
      const roleId = resolveBirthdayRoleId(guild, gData);
      const role = roleId
        ? guild.roles.cache.get(roleId) || (await guild.roles.fetch(roleId).catch(() => null))
        : null;

      for (const [uid, rawEntry] of Object.entries(birthdays)) {
        if (!rawEntry) continue;
        const entry = { ...rawEntry };
        const isToday = entry.day === day && entry.month === month;
        const member = await guild.members.fetch(uid).catch(() => null);

        if (isToday) {
          if (entry.lastWishedYear !== year) {
            await sendBirthdayWish(guild, uid, entry, gData, saveData, { isReminder: false });
          }
          if (hour >= REMINDER_UTC_HOUR && entry.lastRemindedYear !== year) {
            await sendBirthdayWish(guild, uid, entry, gData, saveData, { isReminder: true });
          }
        } else if (role && member && member.roles.cache.has(role.id)) {
          await member.roles.remove(role, "Birthday ended").catch(() => null);
        }
      }
    }
  } catch (err) {
    console.error("[birthday] Error checking birthdays:", err);
  }
}

module.exports = {
  handleBirthdayCommand,
  checkBirthdays
};
