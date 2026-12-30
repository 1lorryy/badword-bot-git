const fs = require("fs");
const path = require("path");
const { EmbedBuilder, PermissionsBitField, StickerFormatType } = require("discord.js");

let botCore = null;
try {
  botCore = require("../botCore.js");
} catch {
  botCore = null;
}

const VOLUME_DIR = fs.existsSync("/data") ? "/data" : __dirname;
const AR_FALLBACK_FILE = process.env.AR_DATA_FILE || path.join(VOLUME_DIR, "autoresponses-fallback.json");
const VALID_MODES = ["contains", "exact", "startswith", "regex"];

function loadFallbackStore() {
  try {
    if (!fs.existsSync(AR_FALLBACK_FILE)) return {};
    const raw = fs.readFileSync(AR_FALLBACK_FILE, "utf8");
    const parsed = raw.trim() ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (err) {
    console.error("[ar] Failed to load fallback store:", err);
    return {};
  }
}

let fallbackStore = loadFallbackStore();

function saveFallbackStore() {
  try {
    fs.mkdirSync(path.dirname(AR_FALLBACK_FILE), { recursive: true });
    const tmp = `${AR_FALLBACK_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(fallbackStore, null, 2), "utf8");
    fs.renameSync(tmp, AR_FALLBACK_FILE);
  } catch (err) {
    console.error("[ar] Failed to save fallback store:", err);
  }
}

function getGuildArStore(guildId, getGuildData) {
  const key = guildId || "global_dm";
  if (typeof getGuildData === "function") {
    const gData = getGuildData(key);
    if (gData && typeof gData === "object") {
      if (!gData.autoResponses || typeof gData.autoResponses !== "object") {
        gData.autoResponses = {};
      }
      return gData.autoResponses;
    }
  }
  if (!fallbackStore[key] || typeof fallbackStore[key] !== "object") {
    fallbackStore[key] = {};
  }
  return fallbackStore[key];
}

function persistGuildAr(guildId, data, saveData) {
  if (guildId) {
    fallbackStore[guildId] = data;
    saveFallbackStore();
  }
  if (typeof saveData === "function") {
    try {
      if (saveData.length >= 2) {
        saveData(guildId, { autoResponses: data });
      } else {
        saveData();
      }
    } catch (err) {
      console.error("[ar] saveData failed:", err);
    }
  }
}

function canManageAr(message) {
  if (!message?.member || !message.guild) return false;
  const ownerId = botCore?.BOT_OWNER_ID || process.env.BOT_OWNER_ID || "";
  if (ownerId && message.author.id === ownerId) return true;
  if (typeof botCore?.isGuildStaff === "function" && botCore.isGuildStaff(message.member)) {
    return true;
  }
  return message.member.permissions.has(PermissionsBitField.Flags.ManageGuild);
}

function extractStickerUrl(sticker) {
  if (!sticker) return null;
  if (sticker.url) return sticker.url;
  if (!sticker.id) return null;
  if (sticker.format === StickerFormatType.Lottie) {
    return `https://cdn.discordapp.com/stickers/${sticker.id}.json`;
  }
  const ext = sticker.format === StickerFormatType.APNG || sticker.format === StickerFormatType.GIF ? "png" : "png";
  return `https://media.discordapp.net/stickers/${sticker.id}.${ext}?size=320`;
}

function extractMediaFromMessage(message) {
  const attachment = message.attachments?.first();
  if (attachment?.url) {
    return {
      url: attachment.url,
      type: attachment.contentType?.startsWith("video/") ? "video" : "image"
    };
  }

  const sticker = message.stickers?.first();
  const stickerUrl = extractStickerUrl(sticker);
  if (stickerUrl) {
    return { url: stickerUrl, type: "sticker" };
  }

  return { url: null, type: null };
}

function parseTriggerAndResponse(queryParts, fallbackText = "") {
  const fullText = (queryParts || []).join(" ").trim();
  let trigger = "";
  let responseText = "";

  if (fullText.startsWith('"')) {
    const endQuote = fullText.indexOf('"', 1);
    if (endQuote !== -1) {
      trigger = fullText.slice(1, endQuote).trim();
      responseText = fullText.slice(endQuote + 1).trim();
    }
  }

  if (!trigger && queryParts.length > 0) {
    trigger = queryParts[0].trim();
    responseText = queryParts.slice(1).join(" ").trim();
  }

  if (!responseText && fallbackText) {
    responseText = fallbackText.trim();
  }

  return { trigger, responseText };
}

function convertCustomEmojisToUrls(text) {
  return String(text || "").replace(/<a?:([a-zA-Z0-9_]+):(\d+)>/g, (match, _name, id) => {
    const isAnimated = match.startsWith("<a:");
    return `https://cdn.discordapp.com/emojis/${id}.${isAnimated ? "gif" : "png"}?v=1`;
  });
}

function parseFlagsFromText(text) {
  const flags = {
    mode: "contains",
    cooldownSec: 0,
    reply: true,
    caseSensitive: false,
    emojiUrls: false,
    cleanedText: String(text || "")
  };

  flags.cleanedText = flags.cleanedText
    .replace(/--mode=(exact|contains|startswith|regex)/gi, (_m, val) => {
      flags.mode = val.toLowerCase();
      return "";
    })
    .replace(/--cooldown=(\d{1,5})/gi, (_m, val) => {
      flags.cooldownSec = Number.parseInt(val, 10) || 0;
      return "";
    })
    .replace(/--noreply\b/gi, () => {
      flags.reply = false;
      return "";
    })
    .replace(/--case\b/gi, () => {
      flags.caseSensitive = true;
      return "";
    })
    .replace(/--emojipng\b/gi, () => {
      flags.emojiUrls = true;
      return "";
    })
    .replace(/\s{2,}/g, " ")
    .trim();

  return flags;
}

function formatVariables(text, message) {
  return String(text || "")
    .replace(/\{user\}/gi, `<@${message.author.id}>`)
    .replace(/\{username\}/gi, message.author.username)
    .replace(/\{server\}/gi, message.guild?.name || "DM")
    .replace(/\{channel\}/gi, `<#${message.channel.id}>`);
}

function normalizeEntry(raw) {
  if (typeof raw === "string") {
    return {
      text: raw,
      image: null,
      mediaType: null,
      mode: "contains",
      cooldownSec: 0,
      reply: true,
      caseSensitive: false,
      authorTag: "Unknown",
      createdAt: Date.now()
    };
  }
  return {
    text: raw?.text || "",
    image: raw?.image || null,
    mediaType: raw?.mediaType || (raw?.image ? "image" : null),
    mode: VALID_MODES.includes(raw?.mode) ? raw.mode : "contains",
    cooldownSec: Number(raw?.cooldownSec) || 0,
    reply: raw?.reply !== false,
    caseSensitive: Boolean(raw?.caseSensitive),
    authorTag: raw?.authorTag || "Unknown",
    createdAt: raw?.createdAt || Date.now()
  };
}

const cooldownTracker = new Map();

function matchAutoResponse(message, autoResponses = {}) {
  if (!message?.guild || message.author?.bot || !message.content) return null;
  const rawContent = message.content;

  for (const [triggerKey, rawEntry] of Object.entries(autoResponses)) {
    const entry = normalizeEntry(rawEntry);
    const haystack = entry.caseSensitive ? rawContent : rawContent.toLowerCase();
    const needle = entry.caseSensitive ? triggerKey : triggerKey.toLowerCase();

    let matched = false;
    if (entry.mode === "exact") {
      matched = haystack.trim() === needle;
    } else if (entry.mode === "startswith") {
      matched = haystack.startsWith(needle);
    } else if (entry.mode === "regex") {
      try {
        const rx = new RegExp(triggerKey, entry.caseSensitive ? "" : "i");
        matched = rx.test(rawContent);
      } catch {
        matched = false;
      }
    } else {
      matched = haystack.includes(needle);
    }

    if (!matched) continue;

    if (entry.cooldownSec > 0) {
      const cdKey = `${message.guild.id}:${triggerKey}`;
      const lastUsed = cooldownTracker.get(cdKey) || 0;
      if (Date.now() - lastUsed < entry.cooldownSec * 1000) continue;
      cooldownTracker.set(cdKey, Date.now());
    }

    const formattedText = entry.text ? formatVariables(entry.text, message) : "";
    const payload = { allowedMentions: { parse: [] } };
    if (formattedText) payload.content = formattedText;
    if (entry.image) {
      payload.embeds = [new EmbedBuilder().setColor(0xff69b4).setImage(entry.image)];
    }

    return { trigger: triggerKey, entry, payload };
  }

  return null;
}

module.exports = {
  name: "ar",
  aliases: ["autoresponder", "autoresp"],
  description: "Manage advanced auto-responses with text, emojis, GIFs, files, stickers, regex, and cooldowns.",
  matchAutoResponse,

  async execute(message, args = [], prefix = "?", getGuildData, saveData) {
    if (!message.guild) return;

    if (!canManageAr(message)) {
      const err = await message.reply("❌ You need **Manage Guild** (or Staff role) to configure auto-responses.");
      setTimeout(() => err.delete().catch(() => null), 5000);
      return;
    }

    const guildId = message.guild.id;
    const arStore = getGuildArStore(guildId, getGuildData);
    const sub = (args[0] || "").toLowerCase();
    const botName = message.client?.user?.username || "Bot";

    // ADD / EDIT
    if (sub === "add" || sub === "edit") {
      const queryParts = args.slice(1);
      let media = extractMediaFromMessage(message);

      if (!media.url && message.reference?.messageId) {
        const refMsg = await message.channel.messages.fetch(message.reference.messageId).catch(() => null);
        if (refMsg) media = extractMediaFromMessage(refMsg);
      }

      const { trigger: rawTrigger, responseText: rawResponse } = parseTriggerAndResponse(queryParts);
      const parsed = parseFlagsFromText(rawResponse);
      let responseText = parsed.cleanedText;

      if (parsed.emojiUrls && responseText) {
        responseText = convertCustomEmojisToUrls(responseText);
      }

      const triggerKey = parsed.caseSensitive ? rawTrigger.trim() : rawTrigger.trim().toLowerCase();

      if (!triggerKey) {
        const usage = await message.reply(
          `💡 **Usage:** \`${prefix}ar add "trigger" response\`\n` +
          `Flags: \`--mode=exact|contains|startswith|regex\` \`--cooldown=15\` \`--noreply\` \`--case\` \`--emojipng\`\n` +
          `Variables: \`{user}\` \`{username}\` \`{server}\` \`{channel}\``
        );
        setTimeout(() => usage.delete().catch(() => null), 10000);
        return;
      }

      const existing = arStore[triggerKey] ? normalizeEntry(arStore[triggerKey]) : null;
      const finalText = responseText || (sub === "edit" && existing ? existing.text : "");
      const finalMedia = media.url || (sub === "edit" && existing ? existing.image : null);
      const finalMediaType = media.type || (sub === "edit" && existing ? existing.mediaType : null);

      if (!finalText && !finalMedia) {
        return message.reply("❌ Provide response text, attach an image/GIF, reply to a media message, or send a sticker.");
      }

      arStore[triggerKey] = {
        text: finalText,
        image: finalMedia,
        mediaType: finalMediaType,
        mode: parsed.mode,
        cooldownSec: parsed.cooldownSec,
        reply: parsed.reply,
        caseSensitive: parsed.caseSensitive,
        authorTag: message.author.tag,
        createdAt: existing?.createdAt || Date.now()
      };

      persistGuildAr(guildId, arStore, saveData);

      const embed = new EmbedBuilder()
        .setColor(0x57f287)
        .setTitle(sub === "edit" ? "✏️ Auto-response Updated!" : "✅ Auto-response Created!")
        .addFields(
          { name: "Trigger", value: `\`${triggerKey}\``, inline: true },
          { name: "Mode", value: `\`${parsed.mode}\``, inline: true },
          { name: "Cooldown", value: `\`${parsed.cooldownSec}s\``, inline: true },
          { name: "Response", value: finalText ? finalText.slice(0, 1000) : "*[Media / Sticker only]*", inline: false }
        )
        .setFooter({ text: `${botName} • Autoresponder` });

      if (finalMedia && finalMediaType !== "video") {
        embed.setImage(finalMedia);
      }

      return message.reply({ embeds: [embed], allowedMentions: { parse: [] } });
    }

    // REMOVE
    if (sub === "remove" || sub === "delete") {
      const rawKey = args.slice(1).join(" ").trim();
      const lowerKey = rawKey.toLowerCase();
      const foundKey = Object.keys(arStore).find(
        (k) => k === rawKey || k.toLowerCase() === lowerKey
      );

      if (!foundKey) {
        return message.reply(`❌ Auto-response not found for trigger: \`${rawKey || "none"}\``);
      }

      delete arStore[foundKey];
      persistGuildAr(guildId, arStore, saveData);
      return message.reply(`✅ Deleted auto-response for trigger: \`${foundKey}\``);
    }

    // INFO
    if (sub === "info") {
      const rawKey = args.slice(1).join(" ").trim();
      const foundKey = Object.keys(arStore).find(
        (k) => k === rawKey || k.toLowerCase() === rawKey.toLowerCase()
      );
      if (!foundKey) return message.reply("❌ Trigger not found.");

      const entry = normalizeEntry(arStore[foundKey]);
      return message.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(0x5865f2)
            .setTitle(`ℹ️ Auto-response: ${foundKey}`)
            .addFields(
              { name: "Mode", value: `\`${entry.mode}\``, inline: true },
              { name: "Cooldown", value: `\`${entry.cooldownSec}s\``, inline: true },
              { name: "Reply Mode", value: entry.reply ? "Reply" : "Channel", inline: true },
              { name: "Text", value: entry.text || "*None*", inline: false },
              { name: "Media", value: entry.image || "*None*", inline: false }
            )
        ]
      });
    }

    // CLEAR
    if (sub === "clear") {
      for (const key of Object.keys(arStore)) delete arStore[key];
      persistGuildAr(guildId, arStore, saveData);
      return message.reply("🗑️ Cleared all auto-responses for this server.");
    }

    // LIST
    if (sub === "list") {
      const entries = Object.entries(arStore);
      if (entries.length === 0) {
        return message.reply("📋 There are no active auto-responses in this server.");
      }

      const lines = entries.slice(0, 25).map(([key, raw]) => {
        const e = normalizeEntry(raw);
        const mediaTag = e.mediaType ? ` [${e.mediaType}]` : "";
        const cdTag = e.cooldownSec ? ` (${e.cooldownSec}s)` : "";
        return `• \`${key}\` — \`${e.mode}\`${mediaTag}${cdTag}`;
      });

      return message.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(0xff69b4)
            .setTitle(`📋 ${message.guild.name} Auto-Responses`)
            .setDescription(lines.join("\n"))
            .setFooter({ text: `Total: ${entries.length} • ${botName}` })
        ]
      });
    }

    // HELP
    return message.reply({
      embeds: [
        new EmbedBuilder()
          .setColor(0x2b2d31)
          .setTitle("🤖 Autoresponder System")
          .setDescription(
            `• \`${prefix}ar add "trigger" [response]\`\n` +
            `• \`${prefix}ar edit "trigger" [response]\`\n` +
            `• \`${prefix}ar remove <trigger>\`\n` +
            `• \`${prefix}ar info <trigger>\`\n` +
            `• \`${prefix}ar list\`\n` +
            `• \`${prefix}ar clear\``
          )
          .setFooter({ text: `${botName} • Stickers, GIFs, files, regex & cooldowns supported` })
      ]
    });
  }
};
