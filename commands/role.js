const {
  PermissionFlagsBits,
  SlashCommandBuilder,
} = require('discord.js');

const { reply, msgReply } = require('../lib/helpers');
const targets = require('../lib/targets');

// ==========================================
// FIND ROLE (prefix command)
// ==========================================

function findRole(guild, input) {
  const value = String(input || '').trim();

  if (!value) return null;

  // Role mention
  const mention = value.match(/^<@&(\d+)>$/);
  const id = mention ? mention[1] : value;

  if (/^\d{17,20}$/.test(id)) {
    return guild.roles.cache.get(id) || null;
  }

  // Exact role name
  return (
    guild.roles.cache.find((role) => role.name.toLowerCase() === value.toLowerCase()) ||
    null
  );
}

// ==========================================
// PERMISSION CHECK
// ==========================================

function canManageRole(guild, executor, role) {
  const botMember = guild.members.me;

  if (!executor.permissions.has(PermissionFlagsBits.ManageRoles)) {
    return { allowed: false, reason: 'You need the **Manage Roles** permission.' };
  }

  if (!botMember.permissions.has(PermissionFlagsBits.ManageRoles)) {
    return { allowed: false, reason: 'I need the **Manage Roles** permission.' };
  }

  if (role.id === guild.id || role.managed) {
    return { allowed: false, reason: 'That role cannot be managed.' };
  }

  // Bot role hierarchy
  if (role.position >= botMember.roles.highest.position) {
    return { allowed: false, reason: 'That role is above or equal to my highest role.' };
  }

  // Executor role hierarchy (server owner is exempt)
  if (
    executor.id !== guild.ownerId &&
    role.position >= executor.roles.highest.position
  ) {
    return {
      allowed: false,
      reason: 'You cannot manage a role equal to or higher than your highest role.',
    };
  }

  return { allowed: true };
}

// ==========================================
// ADD ROLE
// ==========================================

async function assignRole(guild, executor, target, role) {
  const permission = canManageRole(guild, executor, role);

  if (!permission.allowed) {
    return { success: false, message: permission.reason };
  }

  if (target.roles.cache.has(role.id)) {
    return { success: false, message: `${target} already has the **${role.name}** role.` };
  }

  try {
    await target.roles.add(role, `Role added by ${executor.user.tag}`);

    return { success: true, message: `Successfully added **${role.name}** to ${target}.` };
  } catch (error) {
    console.error('[ROLE ADD ERROR]', error);

    return {
      success: false,
      message: 'I could not add that role. Check my permissions and role hierarchy.',
    };
  }
}

// ==========================================
// REMOVE ROLE
// ==========================================

async function unassignRole(guild, executor, target, role) {
  const permission = canManageRole(guild, executor, role);

  if (!permission.allowed) {
    return { success: false, message: permission.reason };
  }

  if (!target.roles.cache.has(role.id)) {
    return { success: false, message: `${target} doesn't have the **${role.name}** role.` };
  }

  try {
    await target.roles.remove(role, `Role removed by ${executor.user.tag}`);

    return { success: true, message: `Successfully removed **${role.name}** from ${target}.` };
  } catch (error) {
    console.error('[ROLE REMOVE ERROR]', error);

    return {
      success: false,
      message: 'I could not remove that role. Check my permissions and role hierarchy.',
    };
  }
}

const applyRole = (sub, guild, executor, target, role) =>
  sub === 'add'
    ? assignRole(guild, executor, target, role)
    : unassignRole(guild, executor, target, role);

// ==========================================
// COMMAND
// ==========================================

module.exports = {
  data: new SlashCommandBuilder()
    .setName('role')
    .setDescription('Add or remove a role from a member')
    .addSubcommand((sub) =>
      sub
        .setName('add')
        .setDescription('Add a role to a member')
        .addUserOption((option) =>
          option
            .setName('user')
            .setDescription('The member receiving the role')
            .setRequired(true)
        )
        .addRoleOption((option) =>
          option
            .setName('role')
            .setDescription('The role to add')
            .setRequired(true)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('remove')
        .setDescription('Remove a role from a member')
        .addUserOption((option) =>
          option
            .setName('user')
            .setDescription('The member losing the role')
            .setRequired(true)
        )
        .addRoleOption((option) =>
          option
            .setName('role')
            .setDescription('The role to remove')
            .setRequired(true)
        )
    ),

  // Slash: /role add, /role remove
  async execute(interaction) {
    const sub = interaction.options.getSubcommand();
    const target = interaction.options.getMember('user');
    const role = interaction.options.getRole('role');

    if (!target) {
      return reply(interaction, 'Could not find that server member.');
    }

    const result = await applyRole(sub, interaction.guild, interaction.member, target, role);

    return reply(interaction, result.message);
  },

  // Prefix: >role add <member> Role Name / >role remove <member> Role Name
  // The member can be a mention, an ID, or part of their username (a dropdown appears
  // when several members match). For a name with spaces use quotes: >role add "John Smith" Moderator
  prefixCommands: {
    async role(message, args, rest) {
      const sub = String(args[0] || '').toLowerCase();

      const { query, remainder: roleInput } = targets.splitTarget(rest.slice(sub.length));

      if (!['add', 'remove'].includes(sub) || !query || !roleInput) {
        return msgReply(
          message,
          'Usage:\n' +
            '`>role add <member> Role Name`\n' +
            '`>role remove <member> Role Name`\n' +
            'The member can be a mention, an ID, or part of their username.\n' +
            'Example: `>role add habib Moderator`'
        );
      }

      const role = findRole(message.guild, roleInput);

      if (!role) {
        return msgReply(message, `Could not find role **${roleInput}**.`);
      }

      // Check permissions first so nobody picks from a menu that would fail anyway
      const permission = canManageRole(message.guild, message.member, role);

      if (!permission.allowed) {
        return msgReply(message, permission.reason);
      }

      return targets.withTarget(message, query, { partial: true }, async (target, ctx) => {
        const result = await applyRole(sub, message.guild, message.member, target, role);

        return ctx.reply(result.message);
      });
    },
  },
};