const { PermissionFlagsBits } = require("discord.js");

const SNOWFLAKE_RE = /^<?[@&!]?(\d{15,22})>?$/;

function extractSnowflake(input) {
  if (!input) return null;
  const match = String(input).trim().match(SNOWFLAKE_RE);
  return match ? match[1] : null;
}

async function resolveMember(message, rawToken) {
  if (!rawToken) return message.mentions?.members?.first() || null;

  const mentioned = message.mentions?.members?.first();
  if (mentioned && extractSnowflake(rawToken) === mentioned.id) {
    return mentioned;
  }

  const id = extractSnowflake(rawToken);
  if (id) {
    return (
      message.guild.members.cache.get(id) ||
      (await message.guild.members.fetch(id).catch(() => null))
    );
  }

  if (mentioned) return mentioned;

  const query = String(rawToken).toLowerCase();
  return (
    message.guild.members.cache.find(
      (m) =>
        m.user.username.toLowerCase() === query ||
        m.displayName.toLowerCase() === query ||
        String(m.user.tag || "").toLowerCase() === query
    ) || null
  );
}

async function resolveRole(message, tokens) {
  const mentioned = message.mentions?.roles?.first();
  if (mentioned) return mentioned;

  const query = tokens.join(" ").trim();
  if (!query) return null;

  const id = extractSnowflake(query);
  if (id) {
    return (
      message.guild.roles.cache.get(id) ||
      (await message.guild.roles.fetch(id).catch(() => null))
    );
  }

  const lower = query.toLowerCase();
  return (
    message.guild.roles.cache.find((r) => r.name.toLowerCase() === lower) ||
    message.guild.roles.cache.find((r) => r.name.toLowerCase().includes(lower)) ||
    null
  );
}

async function handleRoleCommand(message, args = [], prefix = "?") {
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
      content: "❌ I need **Manage Roles** in this server to modify roles.",
      allowedMentions: { parse: [] }
    });
  }

  let mode = "toggle";
  let restArgs = Array.isArray(args) ? [...args] : [];
  const firstLower = String(restArgs[0] || "").toLowerCase();

  if (["add", "give", "+"].includes(firstLower)) {
    mode = "add";
    restArgs = restArgs.slice(1);
  } else if (["remove", "rm", "take", "-"].includes(firstLower)) {
    mode = "remove";
    restArgs = restArgs.slice(1);
  }

  const targetMember = await resolveMember(message, restArgs[0]);
  const roleTokens = targetMember ? restArgs.slice(1) : restArgs;
  const roleToModify = await resolveRole(message, roleTokens);

  if (!targetMember || !roleToModify) {
    return message.reply({
      content:
        `💡 Usage: \`${activePrefix}role [add|remove] <@user|ID> <@role|ID|Name>\``,
      allowedMentions: { parse: [] }
    });
  }

  if (roleToModify.id === guild.id) {
    return message.reply({
      content: "❌ You cannot modify `@everyone`.",
      allowedMentions: { parse: [] }
    });
  }

  if (roleToModify.managed) {
    return message.reply({
      content: `❌ **${roleToModify.name}** is managed by an integration and can't be assigned manually.`,
      allowedMentions: { parse: [] }
    });
  }

  if (roleToModify.position >= botMember.roles.highest.position) {
    return message.reply({
      content: `❌ **${roleToModify.name}** is above or equal to my highest role.`,
      allowedMentions: { parse: [] }
    });
  }

  if (
    executor.id !== guild.ownerId &&
    roleToModify.position >= executor.roles.highest.position
  ) {
    return message.reply({
      content: `❌ **${roleToModify.name}** is above or equal to your highest role.`,
      allowedMentions: { parse: [] }
    });
  }

  const hasRole = targetMember.roles.cache.has(roleToModify.id);
  const action =
    mode === "add" ? "add" : mode === "remove" ? "remove" : hasRole ? "remove" : "add";
  const reason = `Role ${action} by ${message.author.tag} (${message.author.id})`;

  try {
    if (action === "remove") {
      if (!hasRole) {
        return message.reply({
          content: `ℹ️ **${targetMember.user.username}** doesn't have **${roleToModify.name}**.`,
          allowedMentions: { parse: [] }
        });
      }
      await targetMember.roles.remove(roleToModify, reason);
      return message.reply({
        content: `➖ Removed **${roleToModify.name}** from **${targetMember.user.username}**.`,
        allowedMentions: { parse: [] }
      });
    }

    if (hasRole) {
      return message.reply({
        content: `ℹ️ **${targetMember.user.username}** already has **${roleToModify.name}**.`,
        allowedMentions: { parse: [] }
      });
    }

    await targetMember.roles.add(roleToModify, reason);
    return message.reply({
      content: `➕ Added **${roleToModify.name}** to **${targetMember.user.username}**.`,
      allowedMentions: { parse: [] }
    });
  } catch (error) {
    console.error("[role] Failed modifying role:", error);
    return message.reply({
      content: "❌ Couldn't update that role — check role hierarchy and permissions.",
      allowedMentions: { parse: [] }
    });
  }
}

module.exports = {
  name: "role",
  aliases: ["r", "giverole", "removerole"],
  description: "Add, remove, or toggle a member's role with hierarchy guards.",
  handleRoleCommand,
  execute: handleRoleCommand
};
