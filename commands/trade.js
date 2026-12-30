const fs = require("fs");
const path = require("path");
const {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  MessageFlags
} = require("discord.js");

const VOLUME_DIR = fs.existsSync("/data") ? "/data" : path.join(__dirname, "..");
const CRATES_FALLBACK_FILE =
  process.env.CRATES_DATA_FILE || path.join(VOLUME_DIR, "crates-fallback.json");
const CRATES_BACKUP_FILE = `${CRATES_FALLBACK_FILE}.bak`;
const CURRENCY_NAME = process.env.CURRENCY_NAME || "Coins";

function readJsonSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, "utf8").trim();
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function loadCratesFallback() {
  return readJsonSafe(CRATES_FALLBACK_FILE) || readJsonSafe(CRATES_BACKUP_FILE) || {};
}

function saveCratesFallback(store) {
  try {
    const serialized = JSON.stringify(store, null, 2);
    fs.mkdirSync(path.dirname(CRATES_FALLBACK_FILE), { recursive: true });
    const tmp = `${CRATES_FALLBACK_FILE}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, serialized, "utf8");
    fs.renameSync(tmp, CRATES_FALLBACK_FILE);

    try {
      const bakTmp = `${CRATES_BACKUP_FILE}.${process.pid}.tmp`;
      fs.writeFileSync(bakTmp, serialized, "utf8");
      fs.renameSync(bakTmp, CRATES_BACKUP_FILE);
    } catch {
      // Non-fatal backup write failure
    }
  } catch (err) {
    console.error("[trade] Failed saving fallback:", err);
  }
}

function getGuildPetsStore(guildId, getGuildData) {
  const key = String(guildId);
  const data = typeof getGuildData === "function" ? getGuildData(key) : null;
  if (data && typeof data === "object") {
    if (!data.pets || typeof data.pets !== "object") data.pets = {};
    return { data, isFallback: false };
  }

  const fb = loadCratesFallback();
  if (!fb[key] || typeof fb[key] !== "object") fb[key] = { pets: {} };
  if (!fb[key].pets || typeof fb[key].pets !== "object") fb[key].pets = {};
  return { data: fb[key], fbRoot: fb, isFallback: true };
}

function persistPetsStore(guildId, storeObj, saveData) {
  const key = String(guildId);
  if (!storeObj.isFallback && typeof saveData === "function") {
    try {
      saveData(key, storeObj.data);
    } catch (err) {
      console.error("[trade] saveData error:", err);
    }
  }

  const fb = storeObj.fbRoot || loadCratesFallback();
  fb[key] = {
    ...(fb[key] && typeof fb[key] === "object" ? fb[key] : {}),
    pets: storeObj.data.pets
  };
  saveCratesFallback(fb);
}

function formatPetLabel(pet) {
  if (!pet) return "*None selected*";
  const emoji = pet.emoji ? `${pet.emoji} ` : "";
  const val = Number(pet.value) || 0;
  return `${emoji}**${pet.name}** (\`${pet.rarity || "Common"}\` • \`${val.toLocaleString()} ${CURRENCY_NAME}\`)`;
}

async function execute(message, args = [], prefix = "?", getGuildData = null, saveData = null) {
  if (!message?.guild || message.author?.bot) return;

  const activePrefix = typeof prefix === "string" && prefix ? prefix : "?";
  const guildId = message.guild.id;
  const targetUser = message.mentions?.users?.first();

  if (!targetUser || targetUser.bot || targetUser.id === message.author.id) {
    return message.reply({
      content: `💡 Usage: \`${activePrefix}trade @user\` (you can't trade yourself or bots).`,
      allowedMentions: { parse: [] }
    });
  }

  const store = getGuildPetsStore(guildId, getGuildData);
  const senderId = message.author.id;
  const receiverId = targetUser.id;

  const senderPets = Array.isArray(store.data.pets[senderId]) ? store.data.pets[senderId] : [];
  const receiverPets = Array.isArray(store.data.pets[receiverId]) ? store.data.pets[receiverId] : [];

  if (senderPets.length === 0) {
    return message.reply({
      content: `❌ You don't have any pets to trade yet. Open crates with \`${activePrefix}crates\` first!`,
      allowedMentions: { parse: [] }
    });
  }

  if (receiverPets.length === 0) {
    return message.reply({
      content: `❌ **${targetUser.username}** doesn't have any pets to trade yet.`,
      allowedMentions: { parse: [] }
    });
  }

  const requestEmbed = new EmbedBuilder()
    .setTitle("🤝 Pet Trade Request")
    .setColor(0x5865f2)
    .setDescription(
      `<@${receiverId}>, <@${senderId}> wants to trade pets with you!\n` +
      `Click **Accept** to open a secure two-way swap.`
    )
    .setFooter({ text: "Expires in 30 seconds" })
    .setTimestamp();

  const requestRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId("trade_accept").setLabel("Accept Trade").setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId("trade_decline").setLabel("Decline").setStyle(ButtonStyle.Danger)
  );

  const requestMsg = await message.channel.send({
    content: `<@${receiverId}>`,
    embeds: [requestEmbed],
    components: [requestRow],
    allowedMentions: { users: [receiverId] }
  });

  const requestCollector = requestMsg.createMessageComponentCollector({ time: 30_000 });

  requestCollector.on("collect", async (interaction) => {
    if (interaction.user.id !== receiverId) {
      return interaction.reply({
        content: "❌ Only the invited user can accept or decline this trade.",
        flags: MessageFlags.Ephemeral
      });
    }

    if (interaction.customId === "trade_decline") {
      requestCollector.stop("declined");
      return interaction.update({
        content: "❌ Trade request declined.",
        embeds: [],
        components: []
      });
    }

    if (interaction.customId !== "trade_accept") return;
    requestCollector.stop("accepted");

    let selectedSenderIdx = null;
    let selectedReceiverIdx = null;
    let senderConfirmed = false;
    let receiverConfirmed = false;

    const buildTradeEmbed = () => {
      const sPet = selectedSenderIdx !== null ? senderPets[selectedSenderIdx] : null;
      const rPet = selectedReceiverIdx !== null ? receiverPets[selectedReceiverIdx] : null;

      return new EmbedBuilder()
        .setTitle("🔄 Active Pet Trade Session")
        .setColor(senderConfirmed && receiverConfirmed ? 0x57f287 : 0x5865f2)
        .setDescription("Both traders must select a pet **and** click **Confirm** to complete the swap.")
        .addFields(
          {
            name: `${message.author.username} ${senderConfirmed ? "✅" : "⏳"}`,
            value: formatPetLabel(sPet),
            inline: false
          },
          {
            name: `${targetUser.username} ${receiverConfirmed ? "✅" : "⏳"}`,
            value: formatPetLabel(rPet),
            inline: false
          }
        )
        .setFooter({ text: "Changing a selection resets both confirmations • 60s timeout" })
        .setTimestamp();
    };

    const buildTradeComponents = (disabled = false) => {
      const senderMenu = new StringSelectMenuBuilder()
        .setCustomId("trade_sender_select")
        .setPlaceholder(`${message.author.username}: Pick a pet...`)
        .setDisabled(disabled)
        .addOptions(
          senderPets.slice(0, 25).map((p, idx) => ({
            label: `${p.name} (${p.rarity || "Common"})`.slice(0, 100),
            description: `Value: ${(Number(p.value) || 0).toLocaleString()} ${CURRENCY_NAME}`.slice(0, 100),
            value: String(idx),
            default: selectedSenderIdx === idx
          }))
        );

      const receiverMenu = new StringSelectMenuBuilder()
        .setCustomId("trade_receiver_select")
        .setPlaceholder(`${targetUser.username}: Pick a pet...`)
        .setDisabled(disabled)
        .addOptions(
          receiverPets.slice(0, 25).map((p, idx) => ({
            label: `${p.name} (${p.rarity || "Common"})`.slice(0, 100),
            description: `Value: ${(Number(p.value) || 0).toLocaleString()} ${CURRENCY_NAME}`.slice(0, 100),
            value: String(idx),
            default: selectedReceiverIdx === idx
          }))
        );

      const bothSelected = selectedSenderIdx !== null && selectedReceiverIdx !== null;
      const confirmBtn = new ButtonBuilder()
        .setCustomId("trade_confirm")
        .setLabel("Confirm Swap")
        .setStyle(ButtonStyle.Success)
        .setDisabled(disabled || !bothSelected);

      const cancelBtn = new ButtonBuilder()
        .setCustomId("trade_cancel")
        .setLabel("Cancel")
        .setStyle(ButtonStyle.Danger)
        .setDisabled(disabled);

      return [
        new ActionRowBuilder().addComponents(senderMenu),
        new ActionRowBuilder().addComponents(receiverMenu),
        new ActionRowBuilder().addComponents(confirmBtn, cancelBtn)
      ];
    };

    await interaction.update({
      content: null,
      embeds: [buildTradeEmbed()],
      components: buildTradeComponents(false)
    });

    const tradeCollector = requestMsg.createMessageComponentCollector({ time: 60_000 });

    tradeCollector.on("collect", async (i) => {
      if (i.user.id !== senderId && i.user.id !== receiverId) {
        return i.reply({
          content: "❌ You are not part of this trade.",
          flags: MessageFlags.Ephemeral
        });
      }

      if (i.customId === "trade_cancel") {
        tradeCollector.stop("cancelled");
        return i.update({
          content: `❌ Trade cancelled by **${i.user.username}**.`,
          embeds: [],
          components: []
        });
      }

      if (i.customId === "trade_sender_select") {
        if (i.user.id !== senderId) {
          return i.reply({ content: "❌ That dropdown is for the other trader.", flags: MessageFlags.Ephemeral });
        }
        selectedSenderIdx = Number.parseInt(i.values[0], 10);
        senderConfirmed = false;
        receiverConfirmed = false;
        return i.update({ embeds: [buildTradeEmbed()], components: buildTradeComponents(false) });
      }

      if (i.customId === "trade_receiver_select") {
        if (i.user.id !== receiverId) {
          return i.reply({ content: "❌ That dropdown is for the other trader.", flags: MessageFlags.Ephemeral });
        }
        selectedReceiverIdx = Number.parseInt(i.values[0], 10);
        senderConfirmed = false;
        receiverConfirmed = false;
        return i.update({ embeds: [buildTradeEmbed()], components: buildTradeComponents(false) });
      }

      if (i.customId === "trade_confirm") {
        if (selectedSenderIdx === null || selectedReceiverIdx === null) {
          return i.reply({ content: "❌ Both users must pick a pet first.", flags: MessageFlags.Ephemeral });
        }

        if (i.user.id === senderId) senderConfirmed = true;
        if (i.user.id === receiverId) receiverConfirmed = true;

        if (!senderConfirmed || !receiverConfirmed) {
          return i.update({ embeds: [buildTradeEmbed()], components: buildTradeComponents(false) });
        }

        // Re-fetch live inventory to prevent dupes or stale indexes
        const liveStore = getGuildPetsStore(guildId, getGuildData);
        const liveSenderPets = liveStore.data.pets[senderId];
        const liveReceiverPets = liveStore.data.pets[receiverId];

        if (
          !Array.isArray(liveSenderPets) ||
          !Array.isArray(liveReceiverPets) ||
          !liveSenderPets[selectedSenderIdx] ||
          !liveReceiverPets[selectedReceiverIdx]
        ) {
          tradeCollector.stop("invalid");
          return i.update({
            content: "❌ Trade aborted — one of the selected pets is no longer available.",
            embeds: [],
            components: []
          });
        }

        const [sPet] = liveSenderPets.splice(selectedSenderIdx, 1);
        const [rPet] = liveReceiverPets.splice(selectedReceiverIdx, 1);
        liveSenderPets.push(rPet);
        liveReceiverPets.push(sPet);

        persistPetsStore(guildId, liveStore, saveData);

        const successEmbed = new EmbedBuilder()
          .setTitle("🎉 Trade Completed!")
          .setColor(0x57f287)
          .setDescription(
            `• <@${senderId}> received ${formatPetLabel(rPet)}\n` +
            `• <@${receiverId}> received ${formatPetLabel(sPet)}`
          )
          .setTimestamp();

        tradeCollector.stop("completed");
        return i.update({ embeds: [successEmbed], components: [] });
      }
    });

    tradeCollector.on("end", (_, reason) => {
      if (reason === "time") {
        requestMsg
          .edit({
            content: "⌛ Trade session expired.",
            components: buildTradeComponents(true)
          })
          .catch(() => null);
      }
    });
  });

  requestCollector.on("end", (_, reason) => {
    if (reason === "time") {
      requestMsg
        .edit({ content: "⌛ Trade request expired.", embeds: [], components: [] })
        .catch(() => null);
    }
  });

  return requestMsg;
}

module.exports = {
  name: "trade",
  aliases: ["pettrade", "swap"],
  description: "Safely trade pets from crates with another member (two-way confirmation).",
  execute
};
