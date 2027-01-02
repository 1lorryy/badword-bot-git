const express = require("express");
const router = express.Router();
const { ChannelType, PermissionFlagsBits } = require("discord.js");
const { getClient } = require("../bot");
const {
  MAX_LINKS_PER_CATEGORY,
  CATEGORIES,
  DEFAULT_TEMPLATE,
  getPurchaseConfig,
  savePurchaseConfig,
  sendPurchaseEmbed
} = require("../commands/purchase");

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function isValidHttpUrl(raw) {
  try {
    const u = new URL(String(raw || "").trim());
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

function normalizeColorHex(raw) {
  const cleaned = String(raw || "").trim();
  if (/^#?[0-9a-fA-F]{6}$/.test(cleaned)) {
    return cleaned.startsWith("#") ? cleaned.toLowerCase() : `#${cleaned.toLowerCase()}`;
  }
  return DEFAULT_TEMPLATE.color;
}

function getGuildSafe(guildId) {
  const client = typeof getClient === "function" ? getClient() : null;
  if (!client) return { client: null, guild: null };
  return {
    client,
    guild: client.guilds?.cache?.get(String(guildId)) || null
  };
}

// GET /dashboard/:guildId/purchase
router.get("/dashboard/:guildId/purchase", (req, res) => {
  const { guildId } = req.params;
  const { guild } = getGuildSafe(guildId);
  const { config } = getPurchaseConfig(guildId);

  const channelOptions = guild
    ? guild.channels.cache
        .filter(
          (c) =>
            c.type === ChannelType.GuildText ||
            c.type === ChannelType.GuildAnnouncement
        )
        .map((c) => {
          const selected = config.channelId === c.id ? "selected" : "";
          return `<option value="${escapeHtml(c.id)}" ${selected}>#${escapeHtml(c.name)}</option>`;
        })
        .join("")
    : "";

  const categoryOptions = Object.entries(CATEGORIES)
    .map(
      ([key, meta]) =>
        `<option value="${escapeHtml(key)}">${escapeHtml(meta.emoji)} ${escapeHtml(meta.label)} (${(config.categories[key] || []).length}/${MAX_LINKS_PER_CATEGORY})</option>`
    )
    .join("");

  const rows = Object.entries(CATEGORIES)
    .flatMap(([cat, meta]) => {
      const items = config.categories[cat] || [];
      if (items.length === 0) return [];
      return items.map(
        (item, idx) => `
          <tr>
            <td>${escapeHtml(meta.emoji)} ${escapeHtml(meta.label)}</td>
            <td>#${idx + 1}</td>
            <td>${escapeHtml(item.name)}</td>
            <td><a href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(item.url)}</a></td>
            <td>
              <form action="/dashboard/${escapeHtml(guildId)}/purchase/delete/${escapeHtml(cat)}/${idx}" method="POST" style="display:inline;">
                <button type="submit" class="btn-danger">Remove</button>
              </form>
            </td>
          </tr>`
      );
    })
    .join("");

  const statusNotice = req.query.status
    ? `<div class="notice">${escapeHtml(req.query.status)}</div>`
    : "";
  const errorNotice = req.query.error
    ? `<div class="notice error">${escapeHtml(req.query.error)}</div>`
    : "";

  res.send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Purchase Template &amp; Embed Sender</title>
  <style>
    * { box-sizing: border-box; }
    body { background:#1e1f22; color:#f2f3f5; font-family:system-ui,-apple-system,sans-serif; padding:24px; max-width:960px; margin:0 auto; }
    h1 { margin-top:0; }
    .card { background:#2b2d31; padding:18px; border-radius:10px; margin-bottom:20px; border:1px solid #3f4147; }
    label { display:block; font-size:13px; color:#b5bac1; margin-bottom:4px; }
    input, textarea, select { width:100%; padding:9px 10px; border-radius:6px; border:1px solid #3f4147; background:#1e1f22; color:#fff; margin-bottom:12px; }
    input[type="color"] { width:64px; height:38px; padding:2px; cursor:pointer; }
    .row { display:flex; gap:12px; align-items:flex-end; flex-wrap:wrap; }
    .row > div { flex:1; min-width:160px; }
    button { background:#5865f2; color:#fff; border:none; padding:9px 14px; border-radius:6px; cursor:pointer; font-weight:600; }
    button:hover { background:#4752c4; }
    .btn-danger { background:#da373c; padding:6px 10px; font-size:12px; }
    .btn-danger:hover { background:#a12828; }
    .btn-secondary { background:#4e5058; }
    table { width:100%; border-collapse:collapse; margin-top:12px; font-size:14px; }
    th, td { border:1px solid #3f4147; padding:8px; text-align:left; word-break:break-word; }
    th { background:#232428; }
    a { color:#00a8fc; }
    .notice { background:#23a55a22; border:1px solid #23a55a; color:#b5f0c8; padding:10px 12px; border-radius:6px; margin-bottom:16px; }
    .notice.error { background:#da373c22; border:1px solid #da373c; color:#ffb4b6; }
  </style>
</head>
<body>
  <h1>🛒 Purchase Template &amp; Embed Sender</h1>
  <p style="color:#b5bac1;">Server: <strong>${escapeHtml(guild?.name || guildId)}</strong> • Up to <strong>${MAX_LINKS_PER_CATEGORY}</strong> links per category</p>
  ${!guild ? `<div class="notice error">Bot cache does not currently contain server <code>${escapeHtml(guildId)}</code>.</div>` : ""}
  ${statusNotice}
  ${errorNotice}

  <div class="card">
    <h3>1. Send Embed to Discord</h3>
    <form action="/send-embed" method="POST">
      <input type="hidden" name="guildId" value="${escapeHtml(guildId)}" />
      <label for="send-channel">Target Channel</label>
      <select id="send-channel" name="channelId" required>
        ${channelOptions || `<option value="">No text channels available</option>`}
      </select>
      <label for="send-title">Title (optional override)</label>
      <input id="send-title" name="title" value="${escapeHtml(config.title)}" maxlength="256" required />
      <label for="send-desc">Description (optional override)</label>
      <textarea id="send-desc" name="description" rows="3" maxlength="2048">${escapeHtml(config.description)}</textarea>
      <div class="row">
        <div style="flex:0 0 auto;">
          <label for="send-color">Color</label>
          <input id="send-color" name="color" type="color" value="${escapeHtml(config.color)}" />
        </div>
        <div style="flex:0 0 auto; margin-bottom:12px;">
          <button type="submit">Send Embed</button>
        </div>
      </div>
    </form>
  </div>

  <div class="card">
    <h3>2. Save Template Metadata</h3>
    <form action="/dashboard/${escapeHtml(guildId)}/purchase/update-meta" method="POST">
      <label for="meta-title">Default Title</label>
      <input id="meta-title" name="title" value="${escapeHtml(config.title)}" maxlength="256" required />
      <label for="meta-desc">Default Description</label>
      <textarea id="meta-desc" name="description" rows="3" maxlength="2048">${escapeHtml(config.description)}</textarea>
      <div class="row">
        <div>
          <label for="meta-footer">Footer</label>
          <input id="meta-footer" name="footer" value="${escapeHtml(config.footer)}" maxlength="120" />
        </div>
        <div>
          <label for="meta-channel">Default Channel</label>
          <select id="meta-channel" name="channelId">
            <option value="">None</option>
            ${channelOptions}
          </select>
        </div>
        <div style="flex:0 0 auto;">
          <label for="meta-color">Color</label>
          <input id="meta-color" name="color" type="color" value="${escapeHtml(config.color)}" />
        </div>
      </div>
      <div class="row">
        <div style="flex:0 0 auto;">
          <button type="submit">Save Template</button>
        </div>
        <div style="flex:0 0 auto;">
          <button type="submit" formaction="/dashboard/${escapeHtml(guildId)}/purchase/reset" class="btn-secondary">Reset to Default</button>
        </div>
      </div>
    </form>
  </div>

  <div class="card">
    <h3>3. Category Links (Max ${MAX_LINKS_PER_CATEGORY} Each)</h3>
    <form action="/dashboard/${escapeHtml(guildId)}/purchase/add-item" method="POST">
      <div class="row">
        <div>
          <label for="add-cat">Category</label>
          <select id="add-cat" name="category" required>${categoryOptions}</select>
        </div>
        <div>
          <label for="add-name">Link Label</label>
          <input id="add-name" name="name" placeholder="e.g. Starter Package" maxlength="80" required />
        </div>
        <div>
          <label for="add-url">URL</label>
          <input id="add-url" name="url" type="url" placeholder="https://..." required />
        </div>
        <div style="flex:0 0 auto; margin-bottom:12px;">
          <button type="submit">Add Link</button>
        </div>
      </div>
    </form>

    <table>
      <thead>
        <tr>
          <th>Category</th>
          <th>Slot</th>
          <th>Label</th>
          <th>URL</th>
          <th>Action</th>
        </tr>
      </thead>
      <tbody>
        ${rows || `<tr><td colspan="5" style="color:#b5bac1;">No links added yet. Staff can add them here or with <code>/purchase add</code>.</td></tr>`}
      </tbody>
    </table>
  </div>
</body>
</html>`);
});

// POST /dashboard/:guildId/purchase/update-meta
router.post("/dashboard/:guildId/purchase/update-meta", (req, res) => {
  const { guildId } = req.params;
  const { guildData, config } = getPurchaseConfig(guildId);

  const title = String(req.body?.title || "").trim().slice(0, 256);
  const description = String(req.body?.description || "").trim().slice(0, 2048);
  const footer = String(req.body?.footer || "").trim().slice(0, 120);
  const channelId = String(req.body?.channelId || "").trim() || null;

  if (title) config.title = title;
  if (description) config.description = description;
  if (footer) config.footer = footer;
  config.color = normalizeColorHex(req.body?.color);
  config.channelId = channelId;

  savePurchaseConfig(guildId, guildData, config);
  return res.redirect(
    `/dashboard/${encodeURIComponent(guildId)}/purchase?status=${encodeURIComponent("Template saved.")}`
  );
});

// POST /dashboard/:guildId/purchase/reset
router.post("/dashboard/:guildId/purchase/reset", (req, res) => {
  const { guildId } = req.params;
  const { guildData } = getPurchaseConfig(guildId);
  savePurchaseConfig(guildId, guildData, DEFAULT_TEMPLATE);
  return res.redirect(
    `/dashboard/${encodeURIComponent(guildId)}/purchase?status=${encodeURIComponent("Template reset to default.")}`
  );
});

// POST /dashboard/:guildId/purchase/add-item
router.post("/dashboard/:guildId/purchase/add-item", (req, res) => {
  const { guildId } = req.params;
  const category = String(req.body?.category || "").trim();
  const name = String(req.body?.name || "").trim().slice(0, 80);
  const url = String(req.body?.url || "").trim();

  if (!CATEGORIES[category] || !name || !isValidHttpUrl(url)) {
    return res.redirect(
      `/dashboard/${encodeURIComponent(guildId)}/purchase?error=${encodeURIComponent("Provide a valid category, label, and https:// URL.")}`
    );
  }

  const { guildData, config } = getPurchaseConfig(guildId);
  const list = config.categories[category] || [];

  if (list.length >= MAX_LINKS_PER_CATEGORY) {
    return res.redirect(
      `/dashboard/${encodeURIComponent(guildId)}/purchase?error=${encodeURIComponent(`${CATEGORIES[category].label} already has ${MAX_LINKS_PER_CATEGORY} links.`)}`
    );
  }

  list.push({ name, url });
  config.categories[category] = list;
  savePurchaseConfig(guildId, guildData, config);

  return res.redirect(
    `/dashboard/${encodeURIComponent(guildId)}/purchase?status=${encodeURIComponent(`Added ${name} to ${CATEGORIES[category].label}.`)}`
  );
});

// POST /dashboard/:guildId/purchase/delete/:category/:index
router.post("/dashboard/:guildId/purchase/delete/:category/:index", (req, res) => {
  const { guildId, category, index } = req.params;
  const idx = Number.parseInt(index, 10);

  if (!CATEGORIES[category] || !Number.isInteger(idx) || idx < 0) {
    return res.redirect(
      `/dashboard/${encodeURIComponent(guildId)}/purchase?error=${encodeURIComponent("Invalid item reference.")}`
    );
  }

  const { guildData, config } = getPurchaseConfig(guildId);
  const list = config.categories[category] || [];

  if (idx < list.length) {
    list.splice(idx, 1);
    config.categories[category] = list;
    savePurchaseConfig(guildId, guildData, config);
  }

  return res.redirect(
    `/dashboard/${encodeURIComponent(guildId)}/purchase?status=${encodeURIComponent("Link removed.")}`
  );
});

// POST /send-embed
router.post("/send-embed", async (req, res) => {
  const guildId = String(req.body?.guildId || "").trim();
  const channelId = String(req.body?.channelId || "").trim();

  try {
    const { client, guild } = getGuildSafe(guildId);
    if (!client?.isReady?.()) {
      return res.status(503).send("Discord client is not ready.");
    }

    const resolvedGuild =
      guild || (await client.guilds.fetch(guildId).catch(() => null));
    if (!resolvedGuild) {
      return res.redirect(
        `/dashboard/${encodeURIComponent(guildId)}/purchase?error=${encodeURIComponent("Server not found.")}`
      );
    }

    const channel =
      resolvedGuild.channels.cache.get(channelId) ||
      (await resolvedGuild.channels.fetch(channelId).catch(() => null));
    if (
      !channel ||
      (channel.type !== ChannelType.GuildText &&
        channel.type !== ChannelType.GuildAnnouncement)
    ) {
      return res.redirect(
        `/dashboard/${encodeURIComponent(guildId)}/purchase?error=${encodeURIComponent("Target channel must be a text or announcement channel.")}`
      );
    }

    const me =
      resolvedGuild.members.me ||
      (await resolvedGuild.members.fetchMe().catch(() => null));
    const perms = channel.permissionsFor(me);
    if (
      !perms?.has(PermissionFlagsBits.SendMessages) ||
      !perms?.has(PermissionFlagsBits.EmbedLinks)
    ) {
      return res.redirect(
        `/dashboard/${encodeURIComponent(guildId)}/purchase?error=${encodeURIComponent("Bot lacks Send Messages or Embed Links in that channel.")}`
      );
    }

    const { config } = getPurchaseConfig(guildId);
    await sendPurchaseEmbed(resolvedGuild, channelId, config, {
      title: String(req.body?.title || config.title).trim().slice(0, 256),
      description: String(req.body?.description || config.description)
        .trim()
        .slice(0, 2048),
      color: normalizeColorHex(req.body?.color || config.color)
    });

    return res.redirect(
      `/dashboard/${encodeURIComponent(guildId)}/purchase?status=${encodeURIComponent(`Embed sent to #${channel.name}.`)}`
    );
  } catch (err) {
    console.error("[purchase] /send-embed failed:", err);
    return res.redirect(
      `/dashboard/${encodeURIComponent(guildId)}/purchase?error=${encodeURIComponent(err.message || "Failed to send embed.")}`
    );
  }
});

module.exports = router;
