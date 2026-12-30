const {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  MessageFlags
} = require("discord.js");
const { translate } = require("@vitalets/google-translate-api");

const LANGUAGES = {
  en: { label: "English", flag: "🇬🇧", aliases: ["eng", "english"] },
  lt: { label: "Lithuanian", flag: "🇱🇹", aliases: ["lit", "lithuanian", "lietuviu", "lietuvių"] },
  ru: { label: "Russian", flag: "🇷🇺", aliases: ["rus", "russian"] },
  uk: { label: "Ukrainian", flag: "🇺🇦", aliases: ["ukr", "ua", "ukrainian"] },
  pl: { label: "Polish", flag: "🇵🇱", aliases: ["pol", "polish", "polski"] },
  de: { label: "German", flag: "🇩🇪", aliases: ["ger", "deutsch", "german"] },
  fr: { label: "French", flag: "🇫🇷", aliases: ["fra", "french", "francais", "français"] },
  es: { label: "Spanish", flag: "🇪🇸", aliases: ["spa", "spanish", "espanol", "español"] },
  it: { label: "Italian", flag: "🇮🇹", aliases: ["ita", "italian"] },
  tr: { label: "Turkish", flag: "🇹🇷", aliases: ["tur", "turkish"] },
  ja: { label: "Japanese", flag: "🇯🇵", aliases: ["jp", "jpn", "japanese", "romaji"] },
  ko: { label: "Korean", flag: "🇰🇷", aliases: ["kr", "kor", "korean"] },
  "zh-CN": { label: "Chinese", flag: "🇨🇳", aliases: ["zh", "cn", "chinese", "mandarin"] },
  pt: { label: "Portuguese", flag: "🇵🇹", aliases: ["por", "portuguese"] },
  nl: { label: "Dutch", flag: "🇳🇱", aliases: ["nld", "dutch"] },
  sv: { label: "Swedish", flag: "🇸🇪", aliases: ["swe", "swedish"] },
  no: { label: "Norwegian", flag: "🇳🇴", aliases: ["nor", "norwegian"] },
  ar: { label: "Arabic", flag: "🇸🇦", aliases: ["ara", "arabic"] }
};

function resolveLangCode(raw) {
  if (!raw) return null;
  const cleaned = String(raw).toLowerCase().replace(/[:\->]+$/g, "").trim();
  if (LANGUAGES[cleaned]) return cleaned;
  if (cleaned === "zh") return "zh-CN";

  for (const [code, meta] of Object.entries(LANGUAGES)) {
    if (code.toLowerCase() === cleaned || meta.label.toLowerCase() === cleaned) {
      return code;
    }
    if (meta.aliases.includes(cleaned)) {
      return code;
    }
  }
  return null;
}

function formatLang(code) {
  if (!code) return "Auto";
  const key = code === "zh" ? "zh-CN" : code;
  const meta = LANGUAGES[key];
  return meta ? `${meta.flag} ${meta.label}` : code.toUpperCase();
}

function parseInput(message, args) {
  let tokens = Array.isArray(args) ? [...args] : [];

  // Support natural prefixes: "to lt hello", "into en ...", "-> lt ..."
  if (tokens.length >= 2 && /^(to|into|->|=>)$/i.test(tokens[0])) {
    tokens = tokens.slice(1);
  }

  let targetCode = null;
  let text = "";

  if (tokens.length > 0) {
    const first = tokens[0].replace(/:$/, "");
    const resolved = resolveLangCode(first);
    if (resolved && tokens.length >= 2) {
      targetCode = resolved;
      text = tokens.slice(1).join(" ").trim();
    } else if (resolved && tokens.length === 1 && message.reference?.messageId) {
      targetCode = resolved;
    } else {
      text = tokens.join(" ").trim();
    }
  }

  return { targetCode, text };
}

async function getRepliedText(message) {
  if (!message.reference?.messageId) return "";
  const refMsg = await message.channel.messages.fetch(message.reference.messageId).catch(() => null);
  if (!refMsg) return "";
  const content = (refMsg.content || "").trim();
  if (content) return content;
  const embedDesc = refMsg.embeds?.[0]?.description || "";
  return embedDesc.trim();
}

async function runTranslate(text, targetLang) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);

  try {
    const result = await translate(text, {
      to: targetLang,
      autoCorrect: true,
      fetchOptions: { signal: controller.signal }
    });

    const detectedIso = result?.from?.language?.iso?.toLowerCase() || null;
    const pronunciation =
      result?.pronunciation ||
      result?.raw?.pronunciation ||
      result?.raw?.sentences?.[1]?.src_translit ||
      null;

    return {
      text: String(result?.text || "").trim(),
      detectedIso,
      pronunciation: pronunciation ? String(pronunciation).trim() : null
    };
  } finally {
    clearTimeout(timer);
  }
}

function buildTranslateEmbed(sourceText, result, targetCode, footerPrefix = "Translate") {
  const fromLabel = formatLang(result.detectedIso);
  const toLabel = formatLang(targetCode);

  const lines = [`> ${result.text}`];
  if (
    result.pronunciation &&
    result.pronunciation.toLowerCase() !== result.text.toLowerCase()
  ) {
    lines.push(`*📖 ${result.pronunciation}*`);
  }

  const embed = new EmbedBuilder()
    .setColor(0x22c55e)
    .setAuthor({ name: `${fromLabel}  ➜  ${toLabel}` })
    .setDescription(lines.join("\n"))
    .setFooter({ text: `${footerPrefix} • ${sourceText.length} chars` });

  if (sourceText.length <= 300) {
    embed.addFields({ name: "Original", value: `\`${sourceText}\``, inline: false });
  }

  return embed;
}

async function handleTranslateCommand(message, args = [], prefix = "?") {
  if (!message?.guild || message.author?.bot) return;

  const activePrefix = typeof prefix === "string" && prefix ? prefix : "?";
  let { targetCode, text } = parseInput(message, args);

  if (!text) {
    text = await getRepliedText(message);
  }

  if (!text) {
    const popular = ["en", "lt", "ru", "uk", "pl", "de", "fr", "es", "ja", "ko", "zh-CN"]
      .map((c) => `\`${c}\``)
      .join(" ");

    return message.reply({
      embeds: [
        new EmbedBuilder()
          .setColor(0xf59e0b)
          .setTitle("🌐 Quick Translate")
          .setDescription(
            `• \`${activePrefix}tr labas\` — auto to English (or Lithuanian if English)\n` +
            `• \`${activePrefix}tr lt hello\` — translate to a language\n` +
            `• Reply to a message with \`${activePrefix}tr [lang]\`\n\n` +
            `**Languages:** ${popular}`
          )
      ],
      allowedMentions: { parse: [] }
    });
  }

  if (text.length > 1800) {
    return message.reply({
      content: "❌ Keep text under **1,800 characters** per translation.",
      allowedMentions: { parse: [] }
    });
  }

  await message.channel.sendTyping().catch(() => null);

  try {
    // Smart default when no target language is specified
    if (!targetCode) {
      const probe = await runTranslate(text, "en");
      const isAlreadyEnglish = probe.detectedIso === "en";
      targetCode = isAlreadyEnglish ? "lt" : "en";

      const finalResult = isAlreadyEnglish ? await runTranslate(text, "lt") : probe;
      const embed = buildTranslateEmbed(text, finalResult, targetCode, activePrefix + "tr");

      const quickRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId("tr_alt_lt")
          .setLabel("🇱🇹 Lithuanian")
          .setStyle(targetCode === "lt" ? ButtonStyle.Success : ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId("tr_alt_en")
          .setLabel("🇬🇧 English")
          .setStyle(targetCode === "en" ? ButtonStyle.Success : ButtonStyle.Secondary)
      );

      const sent = await message.reply({
        embeds: [embed],
        components: [quickRow],
        allowedMentions: { parse: [] }
      });

      const collector = sent.createMessageComponentCollector({
        componentType: ComponentType.Button,
        time: 60_000
      });

      collector.on("collect", async (interaction) => {
        if (interaction.user.id !== message.author.id) {
          return interaction.reply({
            content: "❌ Run the command yourself to switch languages.",
            flags: MessageFlags.Ephemeral
          });
        }

        const nextTarget = interaction.customId === "tr_alt_lt" ? "lt" : "en";
        await interaction.deferUpdate().catch(() => null);

        const altResult = await runTranslate(text, nextTarget).catch(() => null);
        if (!altResult?.text) return;

        const nextEmbed = buildTranslateEmbed(text, altResult, nextTarget, activePrefix + "tr");
        const nextRow = new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId("tr_alt_lt")
            .setLabel("🇱🇹 Lithuanian")
            .setStyle(nextTarget === "lt" ? ButtonStyle.Success : ButtonStyle.Secondary),
          new ButtonBuilder()
            .setCustomId("tr_alt_en")
            .setLabel("🇬🇧 English")
            .setStyle(nextTarget === "en" ? ButtonStyle.Success : ButtonStyle.Secondary)
        );

        await sent.edit({ embeds: [nextEmbed], components: [nextRow] }).catch(() => null);
      });

      collector.on("end", () => {
        sent.edit({ components: [] }).catch(() => null);
      });

      return sent;
    }

    const result = await runTranslate(text, targetCode);
    const embed = buildTranslateEmbed(text, result, targetCode, activePrefix + "tr");

    return message.reply({
      embeds: [embed],
      allowedMentions: { parse: [] }
    });
  } catch (err) {
    console.error("[translate] Error:", err);
    const msg =
      err?.name === "AbortError"
        ? "❌ Translation timed out. Try again in a moment."
        : "❌ Translation service failed to respond.";

    return message.reply({
      embeds: [new EmbedBuilder().setColor(0xef4444).setDescription(msg)],
      allowedMentions: { parse: [] }
    });
  }
}

module.exports = {
  name: "translate",
  aliases: ["tr", "tl", "lang"],
  description: "Fast, smart translation with auto-detect, reply support, and quick EN/LT toggles.",
  handleTranslateCommand,
  execute: handleTranslateCommand
};
