const { PermissionFlagsBits } = require("discord.js");

let JimpLib = null;
try {
  const loaded = require("jimp");
  JimpLib = loaded?.Jimp || loaded;
} catch {
  JimpLib = null;
}

const MAX_ICON_BYTES = 256 * 1024; // Discord role icon limit (256 KB)
const FETCH_TIMEOUT_MS = 10_000;

function extractRoleId(input) {
  if (!input) return null;
  const match = String(input).trim().match(/^<?@?&?(\d{15,22})>?$/);
  return match ? match[1] : null;
}

async function resolveRole(message, args) {
  const mentioned = message.mentions?.roles?.first();
  if (mentioned) return mentioned;

  const first = args[0];
  if (!first) return null;

  const id = extractRoleId(first);
  if (id) {
    return (
      message.guild.roles.cache.get(id) ||
      (await message.guild.roles.fetch(id).catch(() => null))
    );
  }

  const lower = String(first).toLowerCase();
  return message.guild.roles.cache.find((r) => r.name.toLowerCase() === lower) || null;
}

async function fetchBufferWithTimeout(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} while downloading media`);
    }
    const contentLength = Number(res.headers.get("content-length") || 0);
    if (contentLength > MAX_ICON_BYTES * 8) {
      throw new Error("Remote file is too large to process");
    }
    const arr = await res.arrayBuffer();
    return Buffer.from(arr);
  } finally {
    clearTimeout(timer);
  }
}

async function resizeWithJimp(inputBuffer) {
  if (!JimpLib) return null;

  if (typeof JimpLib.read === "function") {
    const img = await JimpLib.read(inputBuffer);
    if (typeof img.cover === "function") img.cover(128, 128);
    else if (typeof img.resize === "function") img.resize(128, 128);

    if (typeof img.getBufferAsync === "function") {
      const mime = JimpLib.MIME_PNG || "image/png";
      return img.getBufferAsync(mime);
    }
    if (typeof img.getBuffer === "function") {
      return img.getBuffer("image/png");
    }
  }

  return null;
}

function resolveIconSource(message, args) {
  const secondArg = String(args[1] || "").trim();

  if (["clear", "remove", "reset", "none"].includes(secondArg.toLowerCase())) {
    return { mode: "clear" };
  }

  const attachment = message.attachments?.first();
  if (attachment?.url) {
    const isGif =
      /\.gif(\?|$)/i.test(attachment.name || "") ||
      /\.gif(\?|$)/i.test(attachment.url || "") ||
      attachment.contentType === "image/gif";
    return { mode: "url", url: attachment.url, preferGif: isGif };
  }

  if (!secondArg) return null;

  const emojiMatch = secondArg.match(/^<a?:[\w~]+:(\d{15,22})>$/);
  if (emojiMatch) {
    const emojiId = emojiMatch[1];
    return {
      mode: "url",
      url: `https://cdn.discordapp.com/emojis/${emojiId}.png?size=128`,
      preferGif: false
    };
  }

  try {
    const parsed = new URL(secondArg);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      const isGif = /\.gif(\?|$)/i.test(parsed.pathname);
      return { mode: "url", url: parsed.toString(), preferGif: isGif };
    }
  } catch {
    return null;
  }

  return null;
}

module.exports = {
  name: "roleicon",
  aliases: ["ricon", "setroleicon"],
  description: "Set or clear a custom role icon from an upload, URL, or custom emoji.",

  async execute(message, args = [], prefix = "?") {
    if (!message?.guild || message.author?.bot) return;

    const activePrefix = typeof prefix === "string" && prefix ? prefix : "?";
    const guild = message.guild;
    const executor = message.member;

    if (!executor?.permissions?.has(PermissionFlagsBits.ManageRoles)) {
      return message.reply({
        content: "❌ You need **Manage Roles** to use this command.",
        allowedMentions: { parse: [] }
      });
    }

    const botMember = guild.members.me || (await guild.members.fetchMe().catch(() => null));
    if (!botMember?.permissions?.has(PermissionFlagsBits.ManageRoles)) {
      return message.reply({
        content: "❌ I need **Manage Roles** in this server to edit role icons.",
        allowedMentions: { parse: [] }
      });
    }

    const role = await resolveRole(message, args);
    if (!role) {
      return message.reply({
        content:
          `💡 Usage: \`${activePrefix}roleicon <@role|ID> <upload|URL|emoji|clear>\``,
        allowedMentions: { parse: [] }
      });
    }

    if (role.id === guild.id) {
      return message.reply({
        content: "❌ You cannot set an icon on `@everyone`.",
        allowedMentions: { parse: [] }
      });
    }

    if (role.position >= botMember.roles.highest.position) {
      return message.reply({
        content: `❌ **${role.name}** is above or equal to my highest role.`,
        allowedMentions: { parse: [] }
      });
    }

    const source = resolveIconSource(message, args);
    if (!source) {
      return message.reply({
        content:
          `❌ Provide an image/GIF attachment, an image URL, a custom emoji, or \`clear\`.\n` +
          `Example: \`${activePrefix}roleicon @VIP :sparkles:\``,
        allowedMentions: { parse: [] }
      });
    }

    const auditReason = `Role icon updated by ${message.author.tag} (${message.author.id})`;

    if (source.mode === "clear") {
      try {
        await role.setIcon(null, auditReason);
        return message.reply({
          content: `✅ Cleared the icon for **${role.name}**.`,
          allowedMentions: { parse: [] }
        });
      } catch (err) {
        return message.reply({
          content: `❌ Could not clear the icon for **${role.name}**: ${err.message}`,
          allowedMentions: { parse: [] }
        });
      }
    }

    const statusMsg = await message.reply({
      content: "🔄 Processing role icon...",
      allowedMentions: { parse: [] }
    });

    try {
      const rawBuffer = await fetchBufferWithTimeout(source.url);
      let iconPayload = rawBuffer;

      if (!source.preferGif) {
        const resized = await resizeWithJimp(rawBuffer).catch(() => null);
        if (resized && resized.length > 0) {
          iconPayload = resized;
        }
      }

      if (iconPayload.length > MAX_ICON_BYTES) {
        return statusMsg.edit({
          content: `❌ Image is **${(iconPayload.length / 1024).toFixed(1)} KB**, which exceeds Discord's **256 KB** role icon limit.`,
          allowedMentions: { parse: [] }
        });
      }

      await role.setIcon(iconPayload, auditReason);
      return statusMsg.edit({
        content: `✅ Updated the icon for **${role.name}**.`,
        allowedMentions: { parse: [] }
      });
    } catch (err) {
      console.error("[roleicon] Error:", err);

      let reason = "Could not process or apply that role icon.";
      if (err?.code === 50013) {
        reason = `**${role.name}** is positioned above or equal to my highest role.`;
      } else if (err?.code === 50001) {
        reason = "This server doesn't have custom role icons unlocked yet (Boost Level 2 / feature required).";
      } else if (err?.code === 50035 || /256|size|format/i.test(err?.message || "")) {
        reason = "Discord rejected the file (must be under **256 KB** and PNG/JPG/GIF).";
      } else if (err?.name === "AbortError") {
        reason = "Timed out while downloading the image.";
      }

      return statusMsg.edit({
        content: `❌ **Failed to set icon:** ${reason}`,
        allowedMentions: { parse: [] }
      });
    }
  }
};
