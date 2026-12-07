const OpenAI = require("openai");

const client = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY
});

// 1. Slurs that are distinct enough to match inside obfuscated strings
const STRICT_SLURS = [
  "nigger",
  "nigga",
  "faggot",
  "fagot",
  "retard",
  "cunt"
];

// 2. Short/ambiguous slurs that MUST only match as standalone words (prevents false positives like "so[ng a]gain")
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

  // Check standalone words (catches "nga", "fag", and spaced-out "n g a" / "f a g")
  const words = deLeeted.split(/[^a-z0-9]+/).filter(Boolean);
  for (const word of words) {
    if (WORD_BOUNDARY_SLURS.includes(word) || STRICT_SLURS.includes(word)) {
      return true;
    }
  }

  // Catch spaced-out single letters like "n i g g a" or "n g a"
  const collapsedSpacedLetters = deLeeted.replace(/\b([a-z0-9])\s+(?=[a-z0-9]\b)/g, "$1");
  const collapsedWords = collapsedSpacedLetters.split(/[^a-z0-9]+/).filter(Boolean);
  for (const word of collapsedWords) {
    if (WORD_BOUNDARY_SLURS.includes(word) || STRICT_SLURS.includes(word)) {
      return true;
    }
  }

  // Check strict slurs even when mashed into symbols/reversed (e.g. "r.e.t.a.r.d")
  const alphaOnly = deLeeted.replace(/[^a-z]/g, "");
  const reversedAlphaOnly = alphaOnly.split("").reverse().join("");

  for (const slur of STRICT_SLURS) {
    if (alphaOnly.includes(slur) || reversedAlphaOnly.includes(slur)) {
      return true;
    }
  }

  return false;
}

// Strip markdown citations like ([source.com](https://...)) so replies look like real Discord chat
function cleanWebCitations(text) {
  return text
    .replace(/\s*\(\[[^\]]+\]\(https?:\/\/[^)]+\)\)/g, "")
    .replace(/\s*\[[^\]]+\]\(https?:\/\/[^)]+\)/g, "")
    .trim();
}

// Safely format conversation history for Responses API
function buildInputHistory(history, maxMessages = 50) {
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

  // Input slur check (won't false-positive on "straykids" or normal words anymore)
  if (containsSlur(userPrompt)) {
    return "nah bro keep it clean, no need for that";
  }

  const currentDate = new Date().toUTCString();
  const username = message?.author?.username || "User";

  const moods = [
    "Chill, witty, laid-back gamer who actually knows what's going on.",
    "Slightly sarcastic, sharp, peak Discord regular — funny but helpful when someone actually asks something.",
    "Hyped, expressive, uses natural internet slang without overdoing it.",
    "Deadpan, cool, concise, effortlessly funny."
  ];
  const currentMood = moods[personaIndex % moods.length];

  const instructions = `You are a real-feeling, sharp AI homie hanging out in the **DonQuixotes Lounge** Discord server.

LIVE CONTEXT:
- Current Date & Time (UTC): ${currentDate}
- Server Name: DonQuixotes Lounge
- Server Owner: Don
- Bot Creator & Developer: Lorry

HOW TO HANDLE MESSAGES (CRITICAL):
1. **Real Questions, News, Music/Gaming/Sports, Fact Checks:**
   - If someone asks about a band/group (e.g. Stray Kids), celebrity, game update, drama, release date, live score, weather, or any real-world fact, **use web_search** to get the actual up-to-date answer!
   - Answer accurately and directly in your natural Discord voice. Don't dodge valid questions or assume innocent typos ("starykids") are bad words.
2. **Casual Chat & Banter ("wyd", "sup", jokes, vibes):**
   - Do NOT use web_search. Just reply naturally like a friend in VC/chat (e.g., "chilling, u?", "just lurking ngl", "surviving 💀").
   - Keep casual banter super short (1–2 sentences). For real factual questions, give a clear, helpful 1–3 sentence answer so they actually get the info they asked for.
3. **Human Style Rules:**
   - CURRENT VIBE: ${currentMood}
   - Never sound like customer support or an AI assistant ("How can I help you today?", "As an AI...", "According to my search...").
   - Never drop raw URLs or markdown links unless the user specifically asks for a link.
   - Use lowercase, slang, or emotes (:D, 💀, 😭, ngl, fr, idk) naturally and sparingly—don't force them into every single word.`;

  try {
    const input = [
      ...buildInputHistory(history, 50),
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
          search_context_size: "medium"
        }
      ],
      temperature: 0.85,
      max_output_tokens: 300
    });

    let reply = response.output_text?.trim();
    if (!reply) return null;

    reply = cleanWebCitations(reply);

    // Output safety check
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
