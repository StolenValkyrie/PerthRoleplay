const {
  ActionRowBuilder,
  ComponentType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
} = require('discord.js');

const { reply, msgReply } = require('../lib/helpers');

const MAX_OPTIONS = 25; // Discord's limit for a dropdown

// ==========================================
// FIND MEMBERS (prefix command)
// ==========================================

// Accepts a mention, a user ID, or the start of a username / nickname.
// Always returns an array: empty = no match, one = found, several = needs choosing.
async function findMembers(guild, input) {
  const value = String(input || '').trim();

  if (!value) return [];

  // Mention or ID
  const id = value.replace(/[<@!>]/g, '');

  if (/^\d{17,20}$/.test(id)) {
    const member = await guild.members.fetch(id).catch(() => null);
    return member ? [member] : [];
  }

  // Name search: usernames and nicknames that start with what was typed
  const query = value.replace(/^@/, '');

  const results = await guild.members
    .search({ query, limit: MAX_OPTIONS })
    .catch((error) => {
      console.error('[ROLE SEARCH ERROR]', error);
      return null;
    });

  if (!results?.size) return [];

  const members = [...results.values()];

  // If exactly one member matches the typed name fully, use them
  // even when other members start with the same text
  const lower = query.toLowerCase();

  const exact = members.filter(
    (m) =>
      m.user.username.toLowerCase() === lower ||
      m.displayName.toLowerCase() === lower
  );

  return exact.length === 1 ? exact : members;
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

const applyRole = (sub, guild, executor, target, role) =>
  sub === 'add'
    ? assignRole(guild, executor, target, role)
    : unassignRole(guild, executor, target, role);

// ==========================================
// DROPDOWN (when a name matches several members)
// ==========================================

async function chooseMember(message, members, sub, role) {
  const select = new StringSelectMenuBuilder()
    .setCustomId(`role_pick_${message.id}`)
    .setPlaceholder('Select a member')
    .addOptions(
      members.map((m) => ({
        label: m.displayName.slice(0, 100),
        description: `@${m.user.username} (${m.id})`.slice(0, 100),
        value: m.id,
      }))
    );

  const action =
    sub === 'add' ? `add **${role.name}** to` : `remove **${role.name}** from`;

  const prompt = await message.reply({
    content: `Multiple members match. Select who to ${action}:`,
    components: [new ActionRowBuilder().addComponents(select)],
    allowedMentions: { parse: [], repliedUser: false },
  });

  const collector = prompt.createMessageComponentCollector({
    componentType: ComponentType.StringSelect,
    time: 60_000,
    max: 1,
    // Only the person who ran the command can use the menu
    filter: async (interaction) => {
      if (interaction.user.id === message.author.id) return true;

      await interaction
        .reply({ content: 'This menu is not for you.', flags: MessageFlags.Ephemeral })
        .catch(() => {});

      return false;
    },
  });

  collector.on('collect', async (interaction) => {
    const target = await message.guild.members
      .fetch(interaction.values[0])
      .catch(() => null);

    if (!target) {
      return interaction.update({
        content: 'That member is no longer in the server.',
        components: [],
      });
    }

    const result = await applyRole(sub, message.guild, message.member, target, role);

    return interaction.update({
      content: result.message,
      components: [],
      allowedMentions: { parse: [] },
    });
  });

  collector.on('end', (collected, reason) => {
    if (reason === 'time') {
      prompt
        .edit({ content: 'Selection timed out.', components: [] })
        .catch(() => {});
    }
  });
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

    const result = await applyRole(sub, interaction.guild, interaction.member, target, role);

    return reply(interaction, result.message);
  },

  // Prefix: >role add <member> Role Name / >role remove <member> Role Name
  prefixCommands: {
    async role(message, args) {
      const sub = String(args[0] || '').toLowerCase();

      if (!['add', 'remove'].includes(sub) || args.length < 3) {
        return msgReply(
          message,
          'Usage:\n' +
            '`>role add <member> Role Name`\n' +
            '`>role remove <member> Role Name`\n' +
            'The member can be a mention, an ID, or the start of their username.\n' +
            'Example: `>role add habib Moderator`'
        );
      }

      const roleInput = args.slice(2).join(' ');
      const role = findRole(message.guild, roleInput);

      if (!role) {
        return msgReply(message, `Could not find role **${roleInput}**.`);
      }

      // Check permissions first so nobody picks from a menu that would fail anyway
      const permission = canManageRole(message.guild, message.member, role);

      if (!permission.allowed) {
        return msgReply(message, permission.reason);
      }

      const matches = await findMembers(message.guild, args[1]);

      if (!matches.length) {
        return msgReply(
          message,
          `Could not find a member matching **${args[1]}**. Try a mention, an ID, or the start of their username.`
        );
      }

      if (matches.length === 1) {
        const result = await applyRole(sub, message.guild, message.member, matches[0], role);

        return msgReply(message, result.message);
      }

      return chooseMember(message, matches, sub, role);
    },
  },
};