const express = require("express");
const session = require("express-session");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const app = express();
const DASHBOARD_DIR = path.join(__dirname, "dashboard");
app.use(express.static(DASHBOARD_DIR));

const PORT = Number(process.env.WEB_PORT || process.env.PORT || 3000);
const BOT_BRAND = process.env.BOT_NAME || "Bot Dashboard";

const CLIENT_ID = process.env.CLIENT_ID || "";
const CLIENT_SECRET = process.env.CLIENT_SECRET || "";
const CALLBACK_URL = process.env.CALLBACK_URL || `http://localhost:${PORT}/callback`;
const SESSION_SECRET = process.env.SESSION_SECRET || cryptoFallbackSecret();

const VOLUME_DIR = fs.existsSync("/data") ? "/data" : __dirname;
const DATA_FILE = process.env.DATA_FILE || path.join(VOLUME_DIR, "guild-data.json");
const BACKUP_FILE = `${DATA_FILE}.bak`;
const STAFF_GUIDE_FILE = process.env.STAFF_GUIDE_FILE || path.join(VOLUME_DIR, "staff-guide-data.json");
const CSS_PATH = path.join(DASHBOARD_DIR, "dashboard.css");

const DEFAULT_PREFIX = process.env.DEFAULT_PREFIX || "?";
const ADMIN_PERMISSION = BigInt(0x8);
const MANAGE_GUILD_PERMISSION = BigInt(0x20);
const MAX_LINKS_PER_CATEGORY = 5;

const DEFAULT_PURCHASE_LINKS = Object.freeze({
  classes: [],
  ads6h: [],
  ads24h: [],
  extras: []
});

const CORE_BLACKLIST = [
  "ass", "nigga", "nigger", "nga", "idiot", "retard", "faggot", "fagot",
  "porn", "sex", "pussy", "boobs", "penis", "dick", "idgaf",
  "asshole", "cunt", "possay", "sexcam", "bubs", "bitchass", "dumbass"
];

const BLOCKED_LINKS = [
  "discord.gg/",
  "discord.com/invite/",
  "onlyfans.com",
  "pornhub.com",
  "xvideos.com",
  "xnxx.com",
  "xhamster.com",
  "redtube.com"
];

function cryptoFallbackSecret() {
  try {
    return crypto.randomBytes(32).toString("hex");
  } catch {
    return "change-this-session-secret-in-env";
  }
}

function cloneDefaultPurchaseLinks() {
  return {
    classes: [],
    ads6h: [],
    ads24h: [],
    extras: []
  };
}

function writeJsonAtomic(filePath, payload) {
  const serialized = JSON.stringify(payload, null, 2);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, serialized, "utf8");
  fs.renameSync(tmpPath, filePath);

  if (filePath === DATA_FILE) {
    try {
      const bakTmp = `${BACKUP_FILE}.${process.pid}.tmp`;
      fs.writeFileSync(bakTmp, serialized, "utf8");
      fs.renameSync(bakTmp, BACKUP_FILE);
    } catch {
      // Non-fatal backup write failure
    }
  }
}

function readJsonSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, "utf8").trim();
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch (err) {
    console.error(`[web] Failed reading ${filePath}:`, err);
    return fallback;
  }
}

app.disable("x-powered-by");
app.use(express.urlencoded({ extended: true, limit: "128kb" }));
app.use(express.json({ limit: "128kb" }));
app.set("trust proxy", 1);

app.use(
  session({
    secret: SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production" && String(CALLBACK_URL).startsWith("https://"),
      maxAge: 7 * 24 * 60 * 60 * 1000
    }
  })
);

function loadData() {
  const primary = readJsonSafe(DATA_FILE, null);
  if (primary && typeof primary === "object") return primary;
  const backup = readJsonSafe(BACKUP_FILE, {});
  return backup && typeof backup === "object" ? backup : {};
}

function saveData(data) {
  try {
    writeJsonAtomic(DATA_FILE, data);
  } catch (err) {
    console.error("[web] Error saving DATA_FILE:", err);
  }
}

function loadStaffGuide() {
  const fallback = {
    title: "🛡️ Staff Protocols & Escalation",
    color: "#5865F2",
    description:
      "### 📜 Standard Warn Escalation\n" +
      "• **1st Warn:** Logged warning\n" +
      "• **2nd Warn:** Warning + 5m timeout\n" +
      "• **3rd Warn:** Warning + 30m timeout\n" +
      "• **4th Warn:** Warning + 12h timeout\n" +
      "• **5th Warn:** Kick\n" +
      "• **6th Warn:** Ban"
  };
  const parsed = readJsonSafe(STAFF_GUIDE_FILE, fallback);
  return {
    title: typeof parsed?.title === "string" ? parsed.title : fallback.title,
    color: /^#[0-9a-fA-F]{6}$/.test(parsed?.color || "") ? parsed.color : "#5865F2",
    description: typeof parsed?.description === "string" ? parsed.description : fallback.description
  };
}

function fixGuildData(cfg) {
  if (!cfg || typeof cfg !== "object") return;
  if (!cfg.prefix || typeof cfg.prefix !== "string") cfg.prefix = DEFAULT_PREFIX;
  if (!Array.isArray(cfg.words)) cfg.words = [];
  if (!Array.isArray(cfg.blockedLinks)) cfg.blockedLinks = [];
  if (!cfg.customCommands || typeof cfg.customCommands !== "object") cfg.customCommands = {};
  if (!cfg.warnings || typeof cfg.warnings !== "object") cfg.warnings = {};
  if (!cfg.autoResponses || typeof cfg.autoResponses !== "object") cfg.autoResponses = {};
  if (!cfg.moderation || typeof cfg.moderation !== "object") {
    cfg.moderation = {
      bypassRoleId: "",
      logChannelId: "",
      funChannelId: "",
      blockInvites: true,
      blockAllLinks: false
    };
  } else {
    cfg.moderation.bypassRoleId = String(cfg.moderation.bypassRoleId || "").trim();
    cfg.moderation.logChannelId = String(cfg.moderation.logChannelId || "").trim();
    cfg.moderation.funChannelId = String(cfg.moderation.funChannelId || "").trim();
    cfg.moderation.blockInvites = cfg.moderation.blockInvites !== false;
    cfg.moderation.blockAllLinks = Boolean(cfg.moderation.blockAllLinks);
  }
  if (!cfg.purchaseLinks || typeof cfg.purchaseLinks !== "object") {
    cfg.purchaseLinks = cloneDefaultPurchaseLinks();
  }
  for (const key of Object.keys(DEFAULT_PURCHASE_LINKS)) {
    if (!Array.isArray(cfg.purchaseLinks[key])) cfg.purchaseLinks[key] = [];
    cfg.purchaseLinks[key] = cfg.purchaseLinks[key].slice(0, MAX_LINKS_PER_CATEGORY);
  }
}

function getGuildData(guildId) {
  const key = String(guildId);
  const data = loadData();
  if (!data[key] || typeof data[key] !== "object") {
    data[key] = {
      prefix: DEFAULT_PREFIX,
      words: [],
      blockedLinks: [],
      customCommands: {},
      autoResponses: {},
      purchaseLinks: cloneDefaultPurchaseLinks(),
      warnings: {}
    };
    fixGuildData(data[key]);
    saveData(data);
  } else {
    fixGuildData(data[key]);
  }
  return data[key];
}

function updateGuildData(guildId, updater) {
  const key = String(guildId);
  const data = loadData();
  if (!data[key] || typeof data[key] !== "object") {
    data[key] = {
      prefix: DEFAULT_PREFIX,
      words: [],
      blockedLinks: [],
      customCommands: {},
      autoResponses: {},
      purchaseLinks: cloneDefaultPurchaseLinks(),
      warnings: {}
    };
  }
  fixGuildData(data[key]);
  updater(data[key]);
  fixGuildData(data[key]);
  saveData(data);
  return data[key];
}

function escapeHtml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function sanitizeHttpUrl(raw) {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
    return "";
  } catch {
    return "";
  }
}

function sanitizeSnowflake(raw) {
  const cleaned = String(raw || "").trim();
  return /^\d{16,22}$/.test(cleaned) ? cleaned : "";
}

function canManageGuild(guild) {
  try {
    const perms = BigInt(guild.permissions || "0");
    return (
      (perms & ADMIN_PERMISSION) === ADMIN_PERMISSION ||
      (perms & MANAGE_GUILD_PERMISSION) === MANAGE_GUILD_PERMISSION
    );
  } catch {
    return false;
  }
}

function getBotClientSafe() {
  try {
    const botMod = require("./bot");
    return typeof botMod.getClient === "function" ? botMod.getClient() : null;
  } catch {
    return null;
  }
}

function getAllowedGuilds(req) {
  const client = getBotClientSafe();
  const userGuilds = Array.isArray(req.session?.guilds) ? req.session.guilds : [];

  return userGuilds.filter((g) => {
    const botInGuild = client?.guilds?.cache?.has(g.id);
    return Boolean(botInGuild && canManageGuild(g));
  });
}

function requireLogin(req, res, next) {
  if (!req.session?.user) return res.redirect("/login");
  next();
}

function requireGuildAdmin(req, res, next) {
  const allowed = getAllowedGuilds(req);
  const ok = allowed.some((g) => g.id === req.params.guildId);

  if (!ok) {
    return res.status(403).send(
      renderPage({
        req,
        guildId: null,
        tab: "",
        title: "No Access",
        content: `
          <div class="card">
            <h2>❌ No Access</h2>
            <p>You need <b>Manage Server</b> or <b>Administrator</b> permissions in a server where the bot is installed.</p>
            <a class="guild-link" href="/">Back to servers</a>
          </div>
        `
      })
    );
  }
  next();
}

app.get("/health", (_req, res) => {
  res.json({ ok: true, uptime: process.uptime(), dataFile: DATA_FILE });
});

app.get("/dashboard.css", (_req, res) => {
  if (!fs.existsSync(CSS_PATH)) return res.type("text/css").send("");
  res.type("text/css").send(fs.readFileSync(CSS_PATH, "utf8"));
});

// ================= AUTH =================
app.get("/login", (req, res) => {
  if (!CLIENT_ID) {
    return res.status(500).send("CLIENT_ID is not configured.");
  }
  const state = crypto.randomBytes(16).toString("hex");
  req.session.oauthState = state;

  const url =
    "https://discord.com/api/oauth2/authorize" +
    `?client_id=${encodeURIComponent(CLIENT_ID)}` +
    `&redirect_uri=${encodeURIComponent(CALLBACK_URL)}` +
    "&response_type=code" +
    `&scope=${encodeURIComponent("identify guilds")}` +
    `&state=${encodeURIComponent(state)}`;

  res.redirect(url);
});

app.get("/callback", async (req, res) => {
  const { code, state } = req.query;
  if (!code || !state || state !== req.session.oauthState) {
    return res.status(400).send("Invalid or expired OAuth state.");
  }
  delete req.session.oauthState;

  try {
    const tokenRes = await fetch("https://discord.com/api/oauth2/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: CLIENT_ID,
        client_secret: CLIENT_SECRET,
        grant_type: "authorization_code",
        code: String(code),
        redirect_uri: CALLBACK_URL
      })
    });

    const tokenData = await tokenRes.json();
    if (!tokenRes.ok || !tokenData.access_token) {
      console.error("[web] OAuth token error:", tokenData);
      return res.status(500).send("OAuth failed.");
    }

    const [userRes, guildsRes] = await Promise.all([
      fetch("https://discord.com/api/users/@me", {
        headers: { Authorization: `Bearer ${tokenData.access_token}` }
      }),
      fetch("https://discord.com/api/users/@me/guilds", {
        headers: { Authorization: `Bearer ${tokenData.access_token}` }
      })
    ]);

    const user = await userRes.json();
    const guilds = await guildsRes.json();

    req.session.user = user;
    req.session.guilds = Array.isArray(guilds) ? guilds : [];
    res.redirect("/");
  } catch (err) {
    console.error("[web] OAuth callback error:", err);
    res.status(500).send("Login failed.");
  }
});

app.get("/logout", (req, res) => {
  req.session.destroy(() => {
    res.clearCookie("connect.sid");
    res.redirect("/login");
  });
});

// ================= LAYOUT =================
function renderPage({ req, guildId, tab, title, content }) {
  const sidebarBase = guildId ? `/dashboard/${encodeURIComponent(guildId)}` : "#";
  const user = req?.session?.user;

  return `<!DOCTYPE html>
  <html>
    <head>
      <title>${escapeHtml(title)} — ${escapeHtml(BOT_BRAND)}</title>
      <link rel="stylesheet" href="/dashboard.css" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
    </head>
    <body>
      <div class="layout">
        <aside class="sidebar">
          <div class="brand">⚙️ ${escapeHtml(BOT_BRAND)}</div>
          ${
            guildId
              ? `
            <a class="nav ${tab === "words" ? "active" : ""}" href="${sidebarBase}/words">🚫 AutoMod Words</a>
            <a class="nav ${tab === "links" ? "active" : ""}" href="${sidebarBase}/links">🔗 Blocked Links</a>
            <a class="nav ${tab === "moderation" ? "active" : ""}" href="${sidebarBase}/moderation">🛡️ Moderation &amp; Bypass</a>
            <a class="nav ${tab === "prefix" ? "active" : ""}" href="${sidebarBase}/prefix">⚙️ Prefix</a>
            <a class="nav ${tab === "custom" ? "active" : ""}" href="${sidebarBase}/custom">💬 Custom Triggers</a>
            <a class="nav ${tab === "staffguide" ? "active" : ""}" href="${sidebarBase}/staffguide">📋 Staff Guide</a>
            <a class="nav ${tab === "purchase" ? "active" : ""}" href="${sidebarBase}/purchase">🛒 Purchase Links</a>
            <a class="nav ${tab === "info" ? "active" : ""}" href="${sidebarBase}/info">📊 Server Info</a>
          `
              : ""
          }
          <a class="nav" href="/">Servers</a>
          <a class="nav" href="/logout">Logout</a>
        </aside>

        <main class="content">
          <div class="topbar">
            <div class="title">${escapeHtml(title)}</div>
            <div>${user ? `Logged in as <b>${escapeHtml(user.username)}</b>` : ""}</div>
          </div>
          ${content}
        </main>
      </div>
    </body>
  </html>`;
}

function renderGuildSelect(req) {
  const allowedGuilds = getAllowedGuilds(req);

  if (allowedGuilds.length === 0) {
    const inviteUrl = CLIENT_ID
      ? `https://discord.com/api/oauth2/authorize?client_id=${encodeURIComponent(CLIENT_ID)}&permissions=8&scope=bot%20applications.commands`
      : "#";

    return `
      <div class="card">
        <h2>👋 Welcome!</h2>
        <p>No managed servers with <b>${escapeHtml(BOT_BRAND)}</b> were detected for your account.</p>
        <p>Make sure you have <b>Manage Server</b> or <b>Administrator</b> permissions and invite the bot first.</p>
        <br/>
        <a class="guild-link" href="${escapeHtml(inviteUrl)}" target="_blank" rel="noopener noreferrer" style="background:#5865F2;color:#fff;display:inline-block;padding:10px 15px;border-radius:4px;text-decoration:none;">➕ Invite Bot to a Server</a>
      </div>
    `;
  }

  const guildCards = allowedGuilds
    .map((g) => {
      const initials = encodeURIComponent(
        String(g.name || "S")
          .split(/\s+/)
          .map((w) => w[0] || "")
          .join("")
          .slice(0, 3) || "S"
      );
      const iconUrl = g.icon
        ? `https://cdn.discordapp.com/icons/${g.id}/${g.icon}.png`
        : `https://via.placeholder.com/80/2f3136/ffffff?text=${initials}`;

      return `
        <a href="/dashboard/${encodeURIComponent(g.id)}/words" class="guild-card-link" style="text-decoration:none;color:inherit;">
          <div class="card" style="display:flex;align-items:center;gap:15px;margin-bottom:10px;cursor:pointer;">
            <img src="${escapeHtml(iconUrl)}" alt="${escapeHtml(g.name)}" style="width:50px;height:50px;border-radius:50%;object-fit:cover;" />
            <div>
              <h3 style="margin:0;">${escapeHtml(g.name)}</h3>
              <span style="font-size:0.85rem;color:#b9bbbe;">Manage Server Settings</span>
            </div>
          </div>
        </a>
      `;
    })
    .join("");

  return `
    <div class="card">
      <h2>Select a Server</h2>
      <p>Choose a server below to customize AutoMod words, bypass/moderation settings, prefixes, custom triggers, and purchase links.</p>
    </div>
    <div class="guild-list-container">${guildCards}</div>
  `;
}

app.get("/", requireLogin, (req, res) => {
  res.send(
    renderPage({
      req,
      guildId: null,
      tab: "",
      title: "Dashboard",
      content: renderGuildSelect(req)
    })
  );
});

// ================= WORDS =================
app.get("/dashboard/:guildId/words", requireLogin, requireGuildAdmin, (req, res) => {
  const { guildId } = req.params;
  const cfg = getGuildData(guildId);

  const protectedWords = CORE_BLACKLIST.map((w) => `<span class="pill protected">${escapeHtml(w)}</span>`).join("");
  const customWords = cfg.words.map((w) => `<span class="pill">${escapeHtml(w)}</span>`).join("");

  res.send(
    renderPage({
      req,
      guildId,
      tab: "words",
      title: "AutoMod Words",
      content: `
        <div class="card">
          <h2>Protected words</h2>
          <p>These stay active by default. Servers can add extra terms (such as <code>mf</code> or <code>motherfucker</code>) in custom words or via <code>?bl</code>.</p>
          <div class="pill-wrap">${protectedWords}</div>
        </div>
        <div class="card">
          <h2>Custom words</h2>
          <div class="pill-wrap">${customWords || "<div>No custom words yet.</div>"}</div>
        </div>
        <div class="card">
          <h3>Add word</h3>
          <form method="POST" action="/dashboard/${encodeURIComponent(guildId)}/words/add" class="row">
            <input type="text" name="word" placeholder="Enter word" required />
            <button type="submit">Add</button>
          </form>
        </div>
        <div class="card">
          <h3>Remove custom word</h3>
          <form method="POST" action="/dashboard/${encodeURIComponent(guildId)}/words/remove" class="row">
            <input type="text" name="word" placeholder="Enter word" required />
            <button type="submit">Remove</button>
          </form>
        </div>
      `
    })
  );
});

app.post("/dashboard/:guildId/words/add", requireLogin, requireGuildAdmin, (req, res) => {
  const word = String(req.body.word || "").trim().toLowerCase().slice(0, 64);
  if (word && !CORE_BLACKLIST.includes(word)) {
    updateGuildData(req.params.guildId, (cfg) => {
      if (!cfg.words.includes(word)) cfg.words.push(word);
    });
  }
  res.redirect(`/dashboard/${encodeURIComponent(req.params.guildId)}/words`);
});

app.post("/dashboard/:guildId/words/remove", requireLogin, requireGuildAdmin, (req, res) => {
  const word = String(req.body.word || "").trim().toLowerCase();
  if (!CORE_BLACKLIST.includes(word)) {
    updateGuildData(req.params.guildId, (cfg) => {
      cfg.words = cfg.words.filter((w) => w !== word);
    });
  }
  res.redirect(`/dashboard/${encodeURIComponent(req.params.guildId)}/words`);
});

// ================= LINKS =================
app.get("/dashboard/:guildId/links", requireLogin, requireGuildAdmin, (req, res) => {
  const { guildId } = req.params;
  const cfg = getGuildData(guildId);

  const protectedLinks = BLOCKED_LINKS.map((l) => `<span class="pill protected">${escapeHtml(l)}</span>`).join("");
  const customLinks = cfg.blockedLinks.map((l) => `<span class="pill">${escapeHtml(l)}</span>`).join("");

  res.send(
    renderPage({
      req,
      guildId,
      tab: "links",
      title: "Blocked Links",
      content: `
        <div class="card">
          <h2>Protected links</h2>
          <div class="pill-wrap">${protectedLinks}</div>
        </div>
        <div class="card">
          <h2>Custom links</h2>
          <div class="pill-wrap">${customLinks || "<div>No custom links yet.</div>"}</div>
        </div>
        <div class="card">
          <h3>Add link/domain</h3>
          <form method="POST" action="/dashboard/${encodeURIComponent(guildId)}/links/add" class="row">
            <input type="text" name="link" placeholder="example.com" required />
            <button type="submit">Add</button>
          </form>
        </div>
        <div class="card">
          <h3>Remove custom link/domain</h3>
          <form method="POST" action="/dashboard/${encodeURIComponent(guildId)}/links/remove" class="row">
            <input type="text" name="link" placeholder="example.com" required />
            <button type="submit">Remove</button>
          </form>
        </div>
      `
    })
  );
});

app.post("/dashboard/:guildId/links/add", requireLogin, requireGuildAdmin, (req, res) => {
  const link = String(req.body.link || "").trim().toLowerCase().slice(0, 120);
  if (link && !BLOCKED_LINKS.includes(link)) {
    updateGuildData(req.params.guildId, (cfg) => {
      if (!cfg.blockedLinks.includes(link)) cfg.blockedLinks.push(link);
    });
  }
  res.redirect(`/dashboard/${encodeURIComponent(req.params.guildId)}/links`);
});

app.post("/dashboard/:guildId/links/remove", requireLogin, requireGuildAdmin, (req, res) => {
  const link = String(req.body.link || "").trim().toLowerCase();
  if (!BLOCKED_LINKS.includes(link)) {
    updateGuildData(req.params.guildId, (cfg) => {
      cfg.blockedLinks = cfg.blockedLinks.filter((l) => l !== link);
    });
  }
  res.redirect(`/dashboard/${encodeURIComponent(req.params.guildId)}/links`);
});

// ================= MODERATION & BYPASS SETUP =================
app.get("/dashboard/:guildId/moderation", requireLogin, requireGuildAdmin, (req, res) => {
  const { guildId } = req.params;
  const cfg = getGuildData(guildId);
  const mod = cfg.moderation;
  const saved = req.query.saved === "1";

  res.send(
    renderPage({
      req,
      guildId,
      tab: "moderation",
      title: "Moderation & Bypass Setup",
      content: `
        ${saved ? `<div class="card"><p style="color:#4ade80;margin:0;">✅ Moderation &amp; bypass settings saved.</p></div>` : ""}
        <div class="card">
          <h2>🛡️ Staff Bypass &amp; Channels</h2>
          <p>Syncs with your slash/prefix moderation setup so staff/admins can bypass AutoMod and route logs.</p>
          <form method="POST" action="/dashboard/${encodeURIComponent(guildId)}/moderation">
            <div style="margin-bottom:12px;">
              <label style="display:block;margin-bottom:4px;">Bypass Role ID (optional)</label>
              <input type="text" name="bypassRoleId" value="${escapeHtml(mod.bypassRoleId)}" placeholder="123456789012345678" />
            </div>
            <div style="margin-bottom:12px;">
              <label style="display:block;margin-bottom:4px;">Mod Log Channel ID (optional)</label>
              <input type="text" name="logChannelId" value="${escapeHtml(mod.logChannelId)}" placeholder="123456789012345678" />
            </div>
            <div style="margin-bottom:12px;">
              <label style="display:block;margin-bottom:4px;">Fun / Mini-Game Channel ID (optional)</label>
              <input type="text" name="funChannelId" value="${escapeHtml(mod.funChannelId)}" placeholder="123456789012345678" />
            </div>
            <div style="margin-bottom:10px;">
              <label class="check"><input type="checkbox" name="blockInvites" ${mod.blockInvites ? "checked" : ""} /> Block Discord invite links</label>
            </div>
            <div style="margin-bottom:16px;">
              <label class="check"><input type="checkbox" name="blockAllLinks" ${mod.blockAllLinks ? "checked" : ""} /> Block all external links</label>
            </div>
            <button type="submit">Save Moderation Setup</button>
          </form>
        </div>
      `
    })
  );
});

app.post("/dashboard/:guildId/moderation", requireLogin, requireGuildAdmin, (req, res) => {
  const bypassRoleId = sanitizeSnowflake(req.body.bypassRoleId);
  const logChannelId = sanitizeSnowflake(req.body.logChannelId);
  const funChannelId = sanitizeSnowflake(req.body.funChannelId);
  const blockInvites = Boolean(req.body.blockInvites);
  const blockAllLinks = Boolean(req.body.blockAllLinks);

  updateGuildData(req.params.guildId, (cfg) => {
    cfg.moderation = {
      bypassRoleId,
      logChannelId,
      funChannelId,
      blockInvites,
      blockAllLinks
    };
  });

  res.redirect(`/dashboard/${encodeURIComponent(req.params.guildId)}/moderation?saved=1`);
});

// ================= PREFIX =================
app.get("/dashboard/:guildId/prefix", requireLogin, requireGuildAdmin, (req, res) => {
  const { guildId } = req.params;
  const cfg = getGuildData(guildId);

  res.send(
    renderPage({
      req,
      guildId,
      tab: "prefix",
      title: "Prefix",
      content: `
        <div class="card">
          <h2>Current prefix</h2>
          <div class="big-pill">${escapeHtml(cfg.prefix)}</div>
        </div>
        <div class="card">
          <h3>Change prefix</h3>
          <form method="POST" action="/dashboard/${encodeURIComponent(guildId)}/prefix" class="row">
            <input type="text" name="prefix" maxlength="3" placeholder="?" required />
            <button type="submit">Update</button>
          </form>
        </div>
      `
    })
  );
});

app.post("/dashboard/:guildId/prefix", requireLogin, requireGuildAdmin, (req, res) => {
  const prefix = String(req.body.prefix || "").trim();
  if (prefix && prefix.length <= 3) {
    updateGuildData(req.params.guildId, (cfg) => {
      cfg.prefix = prefix;
    });
  }
  res.redirect(`/dashboard/${encodeURIComponent(req.params.guildId)}/prefix`);
});

// ================= CUSTOM COMMANDS & EMBED BUILDER =================
app.get("/dashboard/:guildId/custom", requireLogin, requireGuildAdmin, (req, res) => {
  const { guildId } = req.params;
  const cfg = getGuildData(guildId);

  const commands = Object.entries(cfg.customCommands || {})
    .map(([cmd, entry]) => {
      let displayContent = "";
      if (entry && typeof entry === "object" && Array.isArray(entry.embeds) && entry.embeds.length > 0) {
        const emb = entry.embeds[0] || {};
        const hexColor = emb.color ? `#${Number(emb.color).toString(16).padStart(6, "0")}` : "#5865F2";
        const safeUrl = sanitizeHttpUrl(emb.url);
        displayContent = `
          <div style="border-left:4px solid ${escapeHtml(hexColor)};background:#2f3136;border-radius:4px;padding:10px;margin-top:5px;">
            <b style="color:#fff;">[Embed Trigger]</b><br/>
            ${emb.title ? `<b>Title:</b> ${escapeHtml(emb.title)}<br/>` : ""}
            ${emb.description ? `<b>Description:</b> ${escapeHtml(emb.description)}<br/>` : ""}
            ${safeUrl ? `<b>Link URL:</b> <a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer" style="color:#38bdf8;">${escapeHtml(safeUrl)}</a><br/>` : ""}
          </div>
        `;
      } else {
        const response = typeof entry === "string" ? entry : entry?.response || "No text set";
        displayContent = `<b>Response:</b> ${escapeHtml(response)}<br/>`;
      }
      const allowPings = Boolean(typeof entry === "object" && entry?.allowPings);

      return `
        <div class="warn-box" style="margin-bottom:15px;">
          <b>Trigger:</b> ${escapeHtml(cfg.prefix)}${escapeHtml(cmd)}<br/>
          ${displayContent}
          <span style="font-size:0.85rem;color:#94a3b8;"><b>Pings:</b> ${allowPings ? "Allowed" : "Disabled"}</span>
        </div>
      `;
    })
    .join("");

  res.send(
    renderPage({
      req,
      guildId,
      tab: "custom",
      title: "Custom Commands & Embed Builder",
      content: `
        <div class="card">
          <h2>Current Custom Triggers</h2>
          ${commands || "<div>No custom commands or embeds configured yet.</div>"}
        </div>
        <div class="card">
          <h2>✨ Build an Embed Trigger</h2>
          <form method="POST" action="/dashboard/${encodeURIComponent(guildId)}/custom/add-embed">
            <div class="row"><label style="width:100%;">Trigger Phrase (no prefix)
              <input type="text" name="command" placeholder="rules" required style="width:100%;margin-top:5px;" />
            </label></div><br/>
            <div class="row"><label style="width:100%;">Embed Title
              <input type="text" name="title" placeholder="Server Info" required style="width:100%;margin-top:5px;" />
            </label></div><br/>
            <div class="row"><label style="width:100%;">Link URL (optional http/https)
              <input type="url" name="url" placeholder="https://example.com" style="width:100%;margin-top:5px;" />
            </label></div><br/>
            <div class="row"><label style="width:100%;">Embed Description
              <textarea name="description" rows="4" style="width:100%;margin-top:5px;background:#23272a;color:#fff;border:1px solid #374151;padding:10px;border-radius:4px;"></textarea>
            </label></div><br/>
            <div class="row"><label>Embed Theme Color
              <input type="color" name="color" value="#5865F2" style="display:block;margin-top:5px;height:40px;width:80px;border:none;cursor:pointer;" />
            </label></div><br/>
            <button type="submit" style="background:#2ecc71;color:#fff;padding:10px 20px;border:none;border-radius:4px;cursor:pointer;font-weight:bold;">Save Embed Trigger</button>
          </form>
        </div>
        <div class="card">
          <h3>Plain Text Trigger</h3>
          <form method="POST" action="/dashboard/${encodeURIComponent(guildId)}/custom/add">
            <div class="row"><input type="text" name="command" placeholder="hi" required /></div><br/>
            <div class="row"><input type="text" name="response" placeholder="Hello there!" required /><button type="submit">Add Trigger</button></div><br/>
            <label class="check"><input type="checkbox" name="allowPings" /> Allow pings in response</label>
          </form>
        </div>
        <div class="card">
          <h3>Remove Trigger</h3>
          <form method="POST" action="/dashboard/${encodeURIComponent(guildId)}/custom/remove" class="row">
            <input type="text" name="command" placeholder="hi" required />
            <button type="submit">Remove</button>
          </form>
        </div>
      `
    })
  );
});

app.post("/dashboard/:guildId/custom/add", requireLogin, requireGuildAdmin, (req, res) => {
  const command = String(req.body.command || "").trim().toLowerCase().replace(/^[?!./]+/, "").slice(0, 64);
  const response = String(req.body.response || "").trim().slice(0, 1500);
  if (command && response) {
    updateGuildData(req.params.guildId, (cfg) => {
      cfg.customCommands[command] = { response, allowPings: Boolean(req.body.allowPings) };
    });
  }
  res.redirect(`/dashboard/${encodeURIComponent(req.params.guildId)}/custom`);
});

app.post("/dashboard/:guildId/custom/add-embed", requireLogin, requireGuildAdmin, (req, res) => {
  const command = String(req.body.command || "").trim().toLowerCase().replace(/^[?!./]+/, "").slice(0, 64);
  const title = String(req.body.title || "").trim().slice(0, 256);
  const description = String(req.body.description || "").trim().slice(0, 3500);
  const safeUrl = sanitizeHttpUrl(req.body.url);
  const colorHex = String(req.body.color || "#5865F2").replace("#", "");
  const parsedColor = Number.parseInt(colorHex, 16);

  if (command && (title || description)) {
    updateGuildData(req.params.guildId, (cfg) => {
      cfg.customCommands[command] = {
        embeds: [
          {
            title: title || undefined,
            description: description || undefined,
            url: safeUrl || undefined,
            color: Number.isFinite(parsedColor) ? parsedColor : 0x5865f2
          }
        ],
        allowPings: false
      };
    });
  }
  res.redirect(`/dashboard/${encodeURIComponent(req.params.guildId)}/custom`);
});

app.post("/dashboard/:guildId/custom/remove", requireLogin, requireGuildAdmin, (req, res) => {
  const command = String(req.body.command || "").trim().toLowerCase().replace(/^[?!./]+/, "");
  updateGuildData(req.params.guildId, (cfg) => {
    delete cfg.customCommands[command];
  });
  res.redirect(`/dashboard/${encodeURIComponent(req.params.guildId)}/custom`);
});

// ================= STAFF GUIDE =================
app.get("/dashboard/:guildId/staffguide", requireLogin, requireGuildAdmin, (req, res) => {
  const { guildId } = req.params;
  const guideData = loadStaffGuide();

  res.send(
    renderPage({
      req,
      guildId,
      tab: "staffguide",
      title: "Staff Guidelines Embed",
      content: `
        <div class="card embed-box">
          <h2>🛡️ Edit Staff Guidelines Embed</h2>
          <form method="POST" action="/dashboard/${encodeURIComponent(guildId)}/staffguide/save" class="embed-form">
            <div class="form-group" style="margin-bottom:15px;">
              <label style="display:block;margin-bottom:5px;">Embed Title</label>
              <input type="text" name="title" value="${escapeHtml(guideData.title)}" required style="width:100%;" />
            </div>
            <div class="form-group" style="margin-bottom:15px;">
              <label style="display:block;margin-bottom:5px;">Embed Theme Color</label>
              <input type="color" name="color" value="${escapeHtml(guideData.color)}" style="height:40px;width:80px;border:none;cursor:pointer;" />
            </div>
            <div class="form-group" style="margin-bottom:15px;">
              <label style="display:block;margin-bottom:5px;">Guidelines Description</label>
              <textarea name="description" rows="14" style="width:100%;background:#0b1020;color:#fff;border:1px solid #374151;padding:12px;border-radius:8px;">${escapeHtml(guideData.description)}</textarea>
            </div>
            <button type="submit" style="background:#5865f2;color:#fff;padding:12px 20px;border:none;border-radius:8px;font-weight:bold;cursor:pointer;">💾 Save &amp; Sync Guide</button>
          </form>
          <div class="embed-preview" style="margin-top:25px;border-left:4px solid ${escapeHtml(guideData.color)};background:#2b2d31;border-radius:0 12px 12px 0;padding:16px;">
            <div style="font-size:18px;font-weight:800;color:#fff;margin-bottom:8px;">${escapeHtml(guideData.title)}</div>
            <div style="color:#dbdee1;white-space:pre-wrap;font-size:14px;">${escapeHtml(guideData.description)}</div>
          </div>
        </div>
      `
    })
  );
});

app.post("/dashboard/:guildId/staffguide/save", requireLogin, requireGuildAdmin, (req, res) => {
  const title = String(req.body.title || "").trim().slice(0, 256) || "🛡️ Staff Guidelines";
  const description = String(req.body.description || "").trim().slice(0, 4000);
  const rawColor = String(req.body.color || "#5865F2");
  const color = /^#[0-9a-fA-F]{6}$/.test(rawColor) ? rawColor : "#5865F2";
  saveStaffGuideSafe({ title, description, color });
  res.redirect(`/dashboard/${encodeURIComponent(req.params.guildId)}/staffguide`);
});

function saveStaffGuideSafe(payload) {
  try {
    writeJsonAtomic(STAFF_GUIDE_FILE, payload);
  } catch (err) {
    console.error("[web] Failed to write staff guide:", err);
  }
}

app.get("/api/staffguide", (_req, res) => {
  res.json(loadStaffGuide());
});

// ================= PURCHASE LINKS (ADMIN/STAFF ONLY, MAX 5/CATEGORY) =================
app.get("/dashboard/:guildId/purchase", requireLogin, requireGuildAdmin, (req, res) => {
  const { guildId } = req.params;
  const cfg = getGuildData(guildId);
  const links = cfg.purchaseLinks || cloneDefaultPurchaseLinks();
  const notice = req.query.notice ? `<div class="card"><p style="margin:0;">${escapeHtml(req.query.notice)}</p></div>` : "";

  function renderGroup(key, title) {
    const items = Array.isArray(links[key]) ? links[key] : [];
    const full = items.length >= MAX_LINKS_PER_CATEGORY;
    return `
      <div class="card">
        <h2>${escapeHtml(title)} (${items.length}/${MAX_LINKS_PER_CATEGORY})</h2>
        ${
          items.length
            ? items
                .map((item, index) => {
                  const safeUrl = sanitizeHttpUrl(item.url);
                  return `
                    <div class="warn-box" style="margin-bottom:10px;">
                      <b>${escapeHtml(item.name)}</b><br/>
                      ${safeUrl ? `<a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer" style="color:#38bdf8;">${escapeHtml(safeUrl)}</a>` : `<span>${escapeHtml(item.url)}</span>`}
                      <form method="POST" action="/dashboard/${encodeURIComponent(guildId)}/purchase/remove" style="margin-top:10px;">
                        <input type="hidden" name="group" value="${escapeHtml(key)}" />
                        <input type="hidden" name="index" value="${index}" />
                        <button type="submit" style="background:#ef4444;color:#fff;border:none;padding:5px 10px;border-radius:4px;cursor:pointer;">Remove</button>
                      </form>
                    </div>
                  `;
                })
                .join("")
            : "<p style='color:#64748b;'>No links added.</p>"
        }
        <h3>Add link</h3>
        <form method="POST" action="/dashboard/${encodeURIComponent(guildId)}/purchase/add" class="row">
          <input type="hidden" name="group" value="${escapeHtml(key)}" />
          <input type="text" name="name" placeholder="Name" required ${full ? "disabled" : ""} />
          <input type="url" name="url" placeholder="https://example.com/item" required ${full ? "disabled" : ""} />
          <button type="submit" ${full ? "disabled" : ""}>${full ? "Full (5/5)" : "Add"}</button>
        </form>
      </div>
    `;
  }

  res.send(
    renderPage({
      req,
      guildId,
      tab: "purchase",
      title: "Purchase Links",
      content: `
        ${notice}
        ${renderGroup("classes", "✈️ Classes")}
        ${renderGroup("ads6h", "⏱️ Short Ads")}
        ${renderGroup("ads24h", "🕒 Long Ads")}
        ${renderGroup("extras", "➕ Extras")}
      `
    })
  );
});

app.post("/dashboard/:guildId/purchase/add", requireLogin, requireGuildAdmin, (req, res) => {
  const { guildId } = req.params;
  const group = String(req.body.group || "");
  const name = String(req.body.name || "").trim().slice(0, 120);
  const url = sanitizeHttpUrl(req.body.url);
  let notice = "";

  if (Object.prototype.hasOwnProperty.call(DEFAULT_PURCHASE_LINKS, group) && name && url) {
    updateGuildData(guildId, (cfg) => {
      if (cfg.purchaseLinks[group].length >= MAX_LINKS_PER_CATEGORY) {
        notice = `Max ${MAX_LINKS_PER_CATEGORY} links reached for ${group}.`;
        return;
      }
      cfg.purchaseLinks[group].push({ name, url });
    });
  }
  const suffix = notice ? `?notice=${encodeURIComponent(notice)}` : "";
  res.redirect(`/dashboard/${encodeURIComponent(guildId)}/purchase${suffix}`);
});

app.post("/dashboard/:guildId/purchase/remove", requireLogin, requireGuildAdmin, (req, res) => {
  const group = String(req.body.group || "");
  const index = Number.parseInt(req.body.index, 10);
  if (Object.prototype.hasOwnProperty.call(DEFAULT_PURCHASE_LINKS, group) && Number.isInteger(index) && index >= 0) {
    updateGuildData(req.params.guildId, (cfg) => {
      cfg.purchaseLinks[group].splice(index, 1);
    });
  }
  res.redirect(`/dashboard/${encodeURIComponent(req.params.guildId)}/purchase`);
});

// ================= INFO =================
app.get("/dashboard/:guildId/info", requireLogin, requireGuildAdmin, (req, res) => {
  const { guildId } = req.params;
  const cfg = getGuildData(guildId);
  const client = getBotClientSafe();
  const guild = client?.guilds?.cache?.get(guildId);

  res.send(
    renderPage({
      req,
      guildId,
      tab: "info",
      title: "Server Info",
      content: `
        <div class="card">
          <h2>Server Overview</h2>
          <p><b>Server:</b> ${escapeHtml(guild?.name || guildId)}</p>
          <p><b>Server ID:</b> <code>${escapeHtml(guildId)}</code></p>
          <p><b>Total Members:</b> ${escapeHtml(guild?.memberCount ?? "Unknown")}</p>
          <p><b>Prefix:</b> <code>${escapeHtml(cfg.prefix)}</code></p>
          <p><b>Bypass Role ID:</b> <code>${escapeHtml(cfg.moderation?.bypassRoleId || "None")}</code></p>
          <p><b>Custom Words:</b> ${cfg.words.length}</p>
          <p><b>Blocked Links:</b> ${cfg.blockedLinks.length}</p>
          <p><b>Custom Triggers:</b> ${Object.keys(cfg.customCommands || {}).length}</p>
          <p><b>Auto-Responses:</b> ${Object.keys(cfg.autoResponses || {}).length}</p>
          <p><b>Storage Path:</b> <code>${escapeHtml(DATA_FILE)}</code></p>
        </div>
      `
    })
  );
});

app.get("/api/guild/:guildId/config", requireLogin, requireGuildAdmin, (req, res) => {
  const cfg = getGuildData(req.params.guildId);
  res.json({
    prefix: cfg.prefix,
    moderation: cfg.moderation,
    wordsCount: cfg.words.length,
    blockedLinksCount: cfg.blockedLinks.length,
    customCommandsCount: Object.keys(cfg.customCommands || {}).length,
    autoResponsesCount: Object.keys(cfg.autoResponses || {}).length
  });
});

// Optional embed sender route (routes/sendEmbed.js)
try {
  const sendEmbedRoutePath = path.join(__dirname, "routes", "sendEmbed.js");
  if (fs.existsSync(sendEmbedRoutePath)) {
    app.use(require("./routes/sendEmbed"));
  }
} catch (err) {
  console.error("[web] Failed mounting routes/sendEmbed.js:", err);
}

let serverInstance = null;
function startWeb() {
  if (serverInstance) return serverInstance;
  serverInstance = app.listen(PORT, () => {
    console.log(`[web] Dashboard listening on port ${PORT} (data: ${DATA_FILE})`);
  });
  return serverInstance;
}

module.exports = {
  app,
  startWeb,
  getGuildData,
  updateGuildData,
  loadData,
  saveData,
  loadStaffGuide
};
