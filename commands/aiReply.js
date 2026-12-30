const OpenAI = require("openai");

const client = process.env.OPENAI_API_KEY
  ? new OpenAI({ apiKey: process.env.OPENAI_API_KEY })
  : null;

const STRICT_SLURS = [
  "nigger",
  "nigga",
  "faggot",
  "fagot",
  "retard",
  "cunt"
];

const WORD_BOUNDARY_SLURS = [
  "nga",
  "fag"
];

const NSFW_PATTERNS = [
  /\b(nsfw|porn|hentai|erotica|onlyfans|camgirl|sex\s*chat|cybersex)\b/i,
  /\b(blowjob|handjob|creampie|gangbang|deepthroat|cumshot)\b/i,
  /\b(explicit\s*(sex|rp|roleplay)|write\s*(smut|lemon|erotica))\b/i
];

function normalizeText(text) {
  const clean = String(text || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .toLowerCase();

  const leetMap = {
    "4": "a", "@": "a",
    "3": "e",
    "1": "i", "!": "i", "|": "i",
    "0": "o",
    "5": "s", "$": "s",
    "7": "t", "+": "t",
    "v": "u"
  };

  return clean
    .split("")
    .map((ch) => leetMap[ch] || ch)
    .join("");
}

function containsSlur(text) {
  if (!text || typeof text !== "string") return false;

  const deLeeted = normalizeText(text);

  const words = deLeeted.split(/[^a-z0-9]+/).filter(Boolean);
  for (const word of words) {
    if (WORD_BOUNDARY_SLURS.includes(word) || STRICT_SLURS.includes(word)) {
      return true;
    }
  }

  const collapsedSpacedLetters = deLeeted.replace(/\b([a-z0-9])\s+(?=[a-z0-9]\b)/g, "$1");
  const collapsedWords = collapsedSpacedLetters.split(/[^a-z0-9]+/).filter(Boolean);
  for (const word of collapsedWords) {
    if (WORD_BOUNDARY_SLURS.includes(word) || STRICT_SLURS.includes(word)) {
      return true;
    }
  }

  const alphaOnly = deLeeted.replace(/[^a-z]/g, "");
  const reversedAlphaOnly = alphaOnly.split("").reverse().join("");

  for (const slur of STRICT_SLURS) {
    if (alphaOnly.includes(slur) || reversedAlphaOnly.includes(slur)) {
      return true;
    }
  }

  return false;
}

function isNsfwRequest(text) {
  if (!text || typeof text !== "string") return false;
  const normalized = normalizeText(text);
  return NSFW_PATTERNS.some((rx) => rx.test(text) || rx.test(normalized));
}

function cleanDiscordReply(text) {
  return String(text || "")
    .replace(/\s*\(\[[^\]]+\]\(https?:\/\/[^)]+\)\)/g, "")
    .replace(/\s*\[[^\]]+\]\(https?:\/\/[^)]+\)/g, "")
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/(\n+|\s+)Highlights:[\s\S]*$/i, "")
    .replace(/^\s*[-*•]|\d+\.\s+/gm, "")
    .replace(/\n+/g, " ")
    .trim();
}

function buildInputHistory(history, maxMessages = 30) {
  if (!Array.isArray(history)) return [];

  return history
    .slice(-maxMessages)
    .filter((msg) => msg && typeof msg.content === "string" && msg.content.trim().length > 0)
    .map((msg) => ({
      role: msg.role === "assistant" ? "assistant" : "user",
      content: msg.content.trim().slice(0, 600)
    }));
}

async function generateAiReply(message, trigger, history = [], personaIndex = 0) {
  if (!client || !process.env.OPENAI_API_KEY) return null;

  const userPrompt = String(trigger || message?.content || "").trim();
  if (!userPrompt) return null;

  if (containsSlur(userPrompt)) {
    return "Keep it clean, no slurs.";
  }

  if (isNsfwRequest(userPrompt)) {
    return "Can't do NSFW or sexual stuff here, keep it SFW.";
  }

  const currentDate = new Date().toUTCString();
  const username = message?.author?.username || "User";
  const serverName = message?.guild?.name || "Direct Message";
  const botName = message?.client?.user?.username || process.env.BOT_NAME || "Assistant";

  const moods = [
    "Chill, direct, natural Discord chat.",
    "Sharp, concise, lightly dry.",
    "Friendly, quick, no fluff.",
    "Minimalist and straight to the point."
  ];
  const currentMood = moods[Math.abs(Number(personaIndex) || 0) % moods.length];

  const instructions = `You are ${botName}, answering questions directly in ${serverName}.

CONTEXT:
- Current Date & Time (UTC): ${currentDate}
- Vibe: ${currentMood}

STRICT RULES:
- Strictly SFW: refuse sexual/NSFW content, explicit roleplay, slurs, hate speech, self-harm, or dangerous instructions.
- Answer ONLY the question or message directly. Do not roleplay as a regent, lore character, or mention owners/creators/server lore unless explicitly asked.
- MAX 1 to 3 short sentences. No essays, no bullet points, no numbered lists, no headers, no "Highlights:", and no URLs/links.
- Start with a direct answer (e.g. "Yeah," or "No,") for yes/no questions. Avoid robotic disclaimers or stiff intros.
- Use web_search only when needed for real-world facts, current news, games, sports, or live events; skip it for simple chat.`;

  try {
    const input = [
      ...buildInputHistory(history, 30),
      {
        role: "user",
        content: `${username}: ${userPrompt}`
      }
    ];

    const response = await client.responses.create({
      model: process.env.OPENAI_MODEL || "gpt-4o",
      instructions,
      input,
      tools: [
        {
          type: "web_search",
          search_context_size: "low"
        }
      ],
      temperature: 0.7,
      max_output_tokens: 120
    });

    let reply = response?.output_text?.trim();
    if (!reply) return null;

    reply = cleanDiscordReply(reply);
    if (!reply) return null;

    if (containsSlur(reply)) {
      return "Keep it clean, no slurs.";
    }

    if (isNsfwRequest(reply)) {
      return "Can't do NSFW or sexual stuff here, keep it SFW.";
    }

    return reply;
  } catch (error) {
    console.error("AI Generation Error:", error);
    return null;
  }
}

module.exports = {
  generateAiReply,
  containsSlur,
  isNsfwRequest
};
