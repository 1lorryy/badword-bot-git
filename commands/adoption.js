const {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  SlashCommandBuilder,
  AttachmentBuilder
} = require("discord.js");
const fs = require("fs");
const path = require("path");

const EPHEMERAL_FLAG = 64;
const VOLUME_DIR = fs.existsSync("/data") ? "/data" : __dirname;
const FALLBACK_FILE = path.join(VOLUME_DIR, "adoption-fallback.json");

function loadFallbackStore() {
  try {
    if (!fs.existsSync(FALLBACK_FILE)) return {};
    const parsed = JSON.parse(fs.readFileSync(FALLBACK_FILE, "utf8"));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

let fallbackStore = loadFallbackStore();

function saveFallbackStore() {
  try {
    fs.mkdirSync(path.dirname(FALLBACK_FILE), { recursive: true });
    const tmp = `${FALLBACK_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(fallbackStore, null, 2), "utf8");
    fs.renameSync(tmp, FALLBACK_FILE);
  } catch (err) {
    console.error("[adoption] Fallback save failed:", err);
  }
}

function getGuildStore(guildId, getGuildData) {
  const key = guildId || "global_dm";
  if (typeof getGuildData === "function") {
    const data = getGuildData(key);
    if (data && typeof data === "object") {
      if (!data.families || typeof data.families !== "object") data.families = {};
      if (!data.marriages || typeof data.marriages !== "object") data.marriages = {};
      return data;
    }
  }
  if (!fallbackStore[key]) {
    fallbackStore[key] = { families: {}, marriages: {} };
  }
  return fallbackStore[key];
}

function persistStore(saveData) {
  if (typeof saveData === "function") {
    saveData();
  }
  saveFallbackStore();
}

function escapeXml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function findSpouseId(marriages, userId) {
  if (!marriages || typeof marriages !== "object") return null;
  for (const entry of Object.values(marriages)) {
    if (!entry) continue;
    if (Array.isArray(entry.partners) && entry.partners.includes(userId)) {
      return entry.partners.find((id) => id !== userId) || null;
    }
    if (entry.user1 === userId && entry.user2) return entry.user2;
    if (entry.user2 === userId && entry.user1) return entry.user1;
    if (entry.spouse === userId && entry.owner) return entry.owner;
  }
  return null;
}

async function resolveLabel(client, guild, userId) {
  if (!userId) return "None";
  const member = guild?.members?.cache?.get(userId) || (await guild?.members?.fetch(userId).catch(() => null));
  if (member) return member.user.username;
  const user = client?.users?.cache?.get(userId) || (await client?.users?.fetch(userId).catch(() => null));
  return user ? user.username : `User ${userId.slice(-4)}`;
}

async function buildFamilyTreeCard(client, guild, centerUser, families, marriages) {
  const centerFam = families[centerUser.id] || { parent: null, children: [] };
  const parentId = centerFam.parent || null;
  const spouseId = findSpouseId(marriages, centerUser.id);
  const childIds = Array.isArray(centerFam.children) ? centerFam.children.slice(0, 6) : [];

  const parentName = parentId ? await resolveLabel(client, guild, parentId) : "No Parent";
  const spouseName = spouseId ? await resolveLabel(client, guild, spouseId) : "Single";
  const childNames = await Promise.all(childIds.map((id) => resolveLabel(client, guild, id)));

  const width = 820;
  const height = childNames.length > 3 ? 500 : 420;

  const drawBox = (x, y, w, h, title, subtitle, accent) => `
    <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="14" fill="#1e1f22" stroke="${accent}" stroke-width="2.5" />
    <text x="${x + w / 2}" y="${y + 28}" text-anchor="middle" fill="#949ba4" font-family="sans-serif" font-size="12" font-weight="700">${escapeXml(title)}</text>
    <text x="${x + w / 2}" y="${y + 54}" text-anchor="middle" fill="#f2f3f5" font-family="sans-serif" font-size="17" font-weight="700">${escapeXml(subtitle.slice(0, 20))}</text>
  `;

  const lines = [];
  const boxes = [];

  // Parent box (top center)
  boxes.push(drawBox(300, 28, 220, 74, "PARENT", parentName, parentId ? "#f0b232" : "#4e5058"));

  // Line Parent -> Center
  lines.push(`<line x1="410" y1="102" x2="410" y2="168" stroke="#5865f2" stroke-width="3" />`);

  // Center box
  boxes.push(drawBox(290, 168, 240, 78, "MEMBER", centerUser.username, "#5865f2"));

  // Spouse box (right) + heart connector
  lines.push(`<line x1="530" y1="207" x2="585" y2="207" stroke="#eb459e" stroke-width="3" stroke-dasharray="6,4" />`);
  boxes.push(drawBox(585, 168, 205, 78, "SPOUSE", spouseId ? `💍 ${spouseName}` : "None", spouseId ? "#eb459e" : "#4e5058"));

  // Children boxes (bottom row(s))
  if (childNames.length > 0) {
    lines.push(`<line x1="410" y1="246" x2="410" y2="292" stroke="#23a55a" stroke-width="3" />`);

    const cols = Math.min(childNames.length, 3);
    const boxW = 220;
    const gap = 24;
    const totalW = cols * boxW + (cols - 1) * gap;
    const startX = Math.floor((width - totalW) / 2);

    if (cols > 1) {
      lines.push(
        `<line x1="${startX + boxW / 2}" y1="292" x2="${startX + totalW - boxW / 2}" y2="292" stroke="#23a55a" stroke-width="3" />`
      );
    }

    childNames.forEach((name, idx) => {
      const col = idx % 3;
      const row = Math.floor(idx / 3);
      const x = startX + col * (boxW + gap);
      const y = 316 + row * 92;
      if (row === 0) {
        lines.push(`<line x1="${x + boxW / 2}" y1="292" x2="${x + boxW / 2}" y2="${y}" stroke="#23a55a" stroke-width="3" />`);
      }
      boxes.push(drawBox(x, y, boxW, 70, `CHILD #${idx + 1}`, name, "#23a55a"));
    });
  } else {
    boxes.push(drawBox(295, 316, 230, 68, "CHILDREN", "No children yet", "#4e5058"));
  }

  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
      <rect width="${width}" height="${height}" rx="20" fill="#111214" />
      <text x="28" y="34" fill="#dbdee1" font-family="sans-serif" font-size="16" font-weight="700">${escapeXml(guild?.name || "Server")} — Family Tree</text>
      ${lines.join("\n")}
      ${boxes.join("\n")}
    </svg>
  `.trim();

  return new AttachmentBuilder(Buffer.from(svg, "utf8"), { name: "family-tree.svg" });
}

module.exports = {
  name: "adopt",
  aliases: ["disown", "family", "children", "parents"],
  description: "Adopt users, view visual family trees, or disown children.",
  data: new SlashCommandBuilder()
    .setName("adopt")
    .setDescription("Adoption & family tree management")
    .addSubcommand((sub) =>
      sub
        .setName("family")
        .setDescription("View family tree with visual card")
        .addUserOption((opt) => opt.setName("user").setDescription("Target user").setRequired(false))
        .addBooleanOption((opt) => opt.setName("private").setDescription("Hide response so only you see it").setRequired(false))
    )
    .addSubcommand((sub) =>
      sub
        .setName("request")
        .setDescription("Adopt a user")
        .addUserOption((opt) => opt.setName("user").setDescription("User to adopt").setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName("disown")
        .setDescription("Disown a child")
        .addUserOption((opt) => opt.setName("user").setDescription("Child to disown").setRequired(true))
    ),

  async execute(message, args, prefix = "?", getGuildData, saveData) {
    const guildId = message.guild ? message.guild.id : "global_dm";
    const data = getGuildStore(guildId, getGuildData);
    const families = data.families;
    const marriages = data.marriages;

    const userId = message.author.id;
    if (!families[userId]) families[userId] = { parent: null, children: [] };

    const firstArg = (args?.[0] || "").toLowerCase();
    const isFamilyView =
      !firstArg ||
      ["family", "tree", "children", "parents"].includes(firstArg) ||
      message.content.toLowerCase().startsWith(`${prefix}family`);

    // VIEW FAMILY TREE + CARD
    if (isFamilyView) {
      const targetUser = message.mentions.users.first() || message.author;
      const targetFam = families[targetUser.id] || { parent: null, children: [] };
      const spouseId = findSpouseId(marriages, targetUser.id);

      const parentText = targetFam.parent ? `<@${targetFam.parent}>` : "*None*";
      const spouseText = spouseId ? `💍 <@${spouseId}>` : "*Single*";
      const childrenText =
        targetFam.children.length > 0 ? targetFam.children.map((c) => `• <@${c}>`).join("\n") : "*No children*";

      const card = await buildFamilyTreeCard(message.client, message.guild, targetUser, families, marriages);

      return message.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(0x5865f2)
            .setAuthor({
              name: `${targetUser.username}'s Family Tree`,
              iconURL: targetUser.displayAvatarURL({ dynamic: true })
            })
            .addFields(
              { name: "👑 Parent", value: parentText, inline: true },
              { name: "💍 Spouse", value: spouseText, inline: true },
              { name: "👶 Children", value: childrenText, inline: false }
            )
            .setImage("attachment://family-tree.svg")
            .setFooter({ text: `${message.client?.user?.username || "Bot"} • Family System` })
        ],
        files: [card]
      });
    }

    // DISOWN
    if (firstArg === "disown") {
      const childTarget = message.mentions.users.first();
      if (!childTarget) {
        return message.reply(`❌ Mention the child to disown! Usage: \`${prefix}adopt disown @user\``);
      }

      if (!families[userId].children.includes(childTarget.id)) {
        return message.reply("❌ That user is not your child!");
      }

      families[userId].children = families[userId].children.filter((id) => id !== childTarget.id);
      if (families[childTarget.id]) families[childTarget.id].parent = null;
      persistStore(saveData);

      return message.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(0xed4245)
            .setDescription(`💥 **${message.author.username}** disowned **${childTarget.username}** from their family.`)
        ]
      });
    }

    // ADOPT REQUEST
    const target = message.mentions.users.first();
    if (!target) {
      return message.reply(`❌ Mention a user to adopt! Usage: \`${prefix}adopt @user\` or \`${prefix}adopt family\``);
    }

    if (target.id === userId) return message.reply("❌ You cannot adopt yourself!");
    if (target.bot) return message.reply("❌ You cannot adopt bots!");

    if (!families[target.id]) families[target.id] = { parent: null, children: [] };
    if (families[target.id].parent) return message.reply(`❌ **${target.username}** already has a parent!`);
    if (families[userId].children.includes(target.id)) return message.reply(`❌ **${target.username}** is already your child!`);
    if (families[target.id].children.includes(userId)) return message.reply("❌ You cannot adopt your own parent!");

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId("accept_adopt").setLabel("Accept 🍼").setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId("decline_adopt").setLabel("Decline ❌").setStyle(ButtonStyle.Danger)
    );

    const adoptMsg = await message.reply({
      content: `<@${target.id}>`,
      embeds: [
        new EmbedBuilder()
          .setColor(0xfee75c)
          .setTitle("🍼 Adoption Request!")
          .setDescription(`**${message.author.username}** wants to adopt **${target.username}** as their child!\nDo you accept?`)
      ],
      components: [row]
    });

    const collector = adoptMsg.createMessageComponentCollector({
      componentType: ComponentType.Button,
      time: 60000
    });

    collector.on("collect", async (i) => {
      if (i.user.id !== target.id) {
        return i.reply({ content: "❌ Only the target user can respond!", flags: EPHEMERAL_FLAG });
      }

      if (i.customId === "accept_adopt") {
        if (!families[userId]) families[userId] = { parent: null, children: [] };
        if (!families[target.id]) families[target.id] = { parent: null, children: [] };

        if (!families[userId].children.includes(target.id)) {
          families[userId].children.push(target.id);
        }
        families[target.id].parent = userId;
        persistStore(saveData);

        await i.update({
          embeds: [
            new EmbedBuilder()
              .setColor(0x57f287)
              .setTitle("🏠 Adoption Complete!")
              .setDescription(`🎉 **${target.username}** is now officially the child of **${message.author.username}**!`)
          ],
          components: []
        });
      } else {
        await i.update({
          embeds: [
            new EmbedBuilder()
              .setColor(0xed4245)
              .setDescription(`❌ **${target.username}** declined the request.`)
          ],
          components: []
        });
      }
      collector.stop();
    });

    collector.on("end", async (_, reason) => {
      if (reason === "time") {
        await adoptMsg.edit({ components: [] }).catch(() => null);
      }
    });
  },

  async handleSlash(interaction, getGuildData, saveData) {
    const sub = interaction.options.getSubcommand();
    const guildId = interaction.guild ? interaction.guild.id : "global_dm";
    const data = getGuildStore(guildId, getGuildData);
    const families = data.families;
    const marriages = data.marriages;

    if (sub === "family") {
      const targetUser = interaction.options.getUser("user") || interaction.user;
      const isPrivate = Boolean(interaction.options.getBoolean("private"));
      const targetFam = families[targetUser.id] || { parent: null, children: [] };
      const spouseId = findSpouseId(marriages, targetUser.id);
      const card = await buildFamilyTreeCard(interaction.client, interaction.guild, targetUser, families, marriages);

      return interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(0x5865f2)
            .setAuthor({
              name: `${targetUser.username}'s Family Tree`,
              iconURL: targetUser.displayAvatarURL({ dynamic: true })
            })
            .addFields(
              { name: "👑 Parent", value: targetFam.parent ? `<@${targetFam.parent}>` : "*None*", inline: true },
              { name: "💍 Spouse", value: spouseId ? `💍 <@${spouseId}>` : "*Single*", inline: true },
              {
                name: "👶 Children",
                value: targetFam.children.length ? targetFam.children.map((c) => `• <@${c}>`).join("\n") : "*No children*",
                inline: false
              }
            )
            .setImage("attachment://family-tree.svg")
        ],
        files: [card],
        flags: isPrivate ? EPHEMERAL_FLAG : undefined
      });
    }

    if (sub === "disown") {
      const child = interaction.options.getUser("user", true);
      const fam = families[interaction.user.id] || { parent: null, children: [] };
      if (!fam.children.includes(child.id)) {
        return interaction.reply({ content: "❌ That user is not your child!", flags: EPHEMERAL_FLAG });
      }
      fam.children = fam.children.filter((id) => id !== child.id);
      if (families[child.id]) families[child.id].parent = null;
      persistStore(saveData);
      return interaction.reply({ content: `💥 Disowned **${child.username}**.` });
    }

    const target = interaction.options.getUser("user", true);
    if (target.id === interaction.user.id) {
      return interaction.reply({ content: "❌ You cannot adopt yourself!", flags: EPHEMERAL_FLAG });
    }
    if (target.bot) {
      return interaction.reply({ content: "❌ You cannot adopt bots!", flags: EPHEMERAL_FLAG });
    }

    const fakeMessage = {
      author: interaction.user,
      guild: interaction.guild,
      client: interaction.client,
      content: `?adopt ${target.id}`,
      mentions: { users: { first: () => target } },
      reply: (payload) => interaction.reply(payload)
    };
    return this.execute(fakeMessage, [target.id], "?", getGuildData, saveData);
  }
};
