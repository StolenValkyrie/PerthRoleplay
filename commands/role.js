const {
  SlashCommandBuilder,
  PermissionFlagsBits,
} = require('discord.js');

const { reply, msgReply } = require('../lib/helpers');

// ==========================================
// FIND MEMBER (prefix command)
// ==========================================

// Accepts a mention or a user ID.
async function findMember(message, input) {
  const mentioned = message.mentions.members?.first();

  if (mentioned) return mentioned;

  const id = String(input || '').replace(/[<@!>]/g, '');

  if (!/^\d{17,20}$/.test(id)) return null;

  return message.guild.members.fetch(id).catch(() => null);
}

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

    const result =
      sub === 'add'
        ? await assignRole(interaction.guild, interaction.member, target, role)
        : await unassignRole(interaction.guild, interaction.member, target, role);

    return reply(interaction, result.message);
  },

  // Prefix: >role add @user Role Name / >role remove @user Role Name
  prefixCommands: {
    async role(message, args) {
      const sub = String(args[0] || '').toLowerCase();

      if (!['add', 'remove'].includes(sub) || args.length < 3) {
        return msgReply(
          message,
          'Usage:\n' +
            '`>role add @user Role Name`\n' +
            '`>role remove @user Role Name`\n' +
            'Example: `>role add @Alex Moderator`'
        );
      }

      const target = await findMember(message, args[1]);

      if (!target) {
        return msgReply(message, `Could not find member **${args[1]}**. Mention them or use their ID.`);
      }

      const roleInput = args.slice(2).join(' ');
      const role = findRole(message.guild, roleInput);

      if (!role) {
        return msgReply(message, `Could not find role **${roleInput}**.`);
      }

      const result =
        sub === 'add'
          ? await assignRole(message.guild, message.member, target, role)
          : await unassignRole(message.guild, message.member, target, role);

      return msgReply(message, result.message);
    },
  },
};