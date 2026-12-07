const OpenAI = require("openai");

const client = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY
});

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

function normalizeText(text) {
  const clean = text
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

// Strip markdown links, bullet lists, and search metadata footers
function cleanDiscordReply(text) {
  return text
    .replace(/\s*\(\[[^\]]+\]\(https?:\/\/[^)]+\)\)/g, "")
    .replace(/\s*\[[^\]]+\]\(https?:\/\/[^)]+\)/g, "")
    .replace(/(\n+|\s+)Highlights:[\s\S]*$/i, "")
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
      content: msg.content.trim()
    }));
}

async function generateAiReply(message, trigger, history = [], personaIndex = 0) {
  if (!process.env.OPENAI_API_KEY) return null;

  const userPrompt = (trigger || message.content || "").trim();
  if (!userPrompt) return null;

  if (containsSlur(userPrompt)) {
    return "nah bro keep it clean, no need for that";
  }

  const currentDate = new Date().toUTCString();
  const username = message?.author?.username || "User";

  const moods = [
    "Chill, witty, laid-back gamer.",
    "Slightly sarcastic, sharp, peak Discord regular.",
    "Hyped, expressive, uses natural internet slang.",
    "Deadpan, brief, minimalist."
  ];
  const currentMood = moods[personaIndex % moods.length];

  const instructions = `You are a real-feeling Discord user hanging out in **DonQuixotes Lounge**.

LIVE CONTEXT:
- Current Date & Time (UTC): ${currentDate}
- Server Name: DonQuixotes Lounge | Owner: Don | Bot Creator: Lorry
- Current Vibe: ${currentMood}

STRICT LENGTH & FORMAT RULES (CRITICAL):
- **MAX 1 TO 3 SHORT SENTENCES TOTAL.** Never write paragraphs, essays, or walls of text.
- **NO bullet points, NO numbered lists, NO headers, NO "Highlights:", NO links/URLs.**
- **Answer the exact question directly first.** If someone asks a yes/no question (e.g. "is BLACKPINK disbanded?"), start with "nah" or "yeah" and give a 1-sentence summary of why.
- Never use cringe intros like "Hey fam, so here's the scoop:" or "As of December 7, 2026...". Just talk like a normal person in Discord chat.
- Use web_search ONLY when someone asks about real-world facts, news, music/gaming/sports, or live events. Skip search for casual banter ("wyd", "sup", jokes).`;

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
      temperature: 0.8,
      max_output_tokens: 110
    });

    let reply = response.output_text?.trim();
    if (!reply) return null;

    reply = cleanDiscordReply(reply);

    if (containsSlur(reply)) {
      return "nah bro keep it clean, no need for that";
    }

    return reply;
  } catch (error) {
    console.error("AI Generation Error:", error);
    return null;
  }
}

module.exports = {
  generateAiReply,
  containsSlur
};
