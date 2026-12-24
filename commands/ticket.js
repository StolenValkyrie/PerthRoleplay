const { SlashCommandBuilder } = require('discord.js');

const {
  reply,
  msgReply,
} = require('../lib/helpers');

const {
  loadTickets,
  findByChannel,
  canManage,
  closeTicket,
  ctxFromMessage,
} = require('../lib/tickets');

const targets = require('../lib/targets');
const config = require('../config');

// >ticket reply uses the same code as >ticketreply
const supportPanel = require('./supportpanel');

const MEMBER_PERMS = {
  ViewChannel: true,
  SendMessages: true,
  ReadMessageHistory: true,
  AttachFiles: true,
};

// ==========================================
// RENAME HELPERS
// ==========================================

// Discord allows 2 channel renames per 10 minutes per channel.
const RENAME_LIMIT = 2;
const RENAME_WINDOW_MS = 10 * 60 * 1000;

// channelId -> [timestamps of recent renames]
const recentRenames = new Map();

// Returns how many seconds to wait before the next rename (0 = free to rename).
function renameCooldown(channelId) {
  const now = Date.now();
  const recent = (recentRenames.get(channelId) ?? []).filter(
    (time) => now - time < RENAME_WINDOW_MS
  );

  recentRenames.set(channelId, recent);

  if (recent.length < RENAME_LIMIT) return 0;

  return Math.ceil((recent[0] + RENAME_WINDOW_MS - now) / 1000);
}

function recordRename(channelId) {
  const recent = recentRenames.get(channelId) ?? [];

  recent.push(Date.now());
  recentRenames.set(channelId, recent);
}

// Turns "My New Name!" into "my-new-name" (Discord channel name rules).
function cleanChannelName(input) {
  return String(input ?? '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9\-_]/g, '')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100);
}

// Shared by slash and prefix. Returns the message to send back.
async function renameTicketChannel(channel, rawName) {
  const name = cleanChannelName(rawName);

  if (!name) {
    return 'That name is not valid. Use letters, numbers, dashes or underscores.';
  }

  if (name === channel.name) {
    return `This ticket is already named \`${name}\`.`;
  }

  const wait = renameCooldown(channel.id);

  if (wait > 0) {
    const minutes = Math.floor(wait / 60);
    const seconds = wait % 60;
    const time = minutes > 0 ? `${minutes}m ${seconds}s` : `${seconds}s`;

    return `Discord only allows 2 renames per 10 minutes on a channel. Try again in ${time}.`;
  }

  try {
    await channel.setName(name);
  } catch (error) {
    console.error('Ticket rename failed:', error);

    return 'I could not rename this ticket. Check that I have the Manage Channels permission.';
  }

  recordRename(channel.id);

  return `Ticket renamed to \`${name}\`.`;
}

// ==========================================
// TICKET PERMISSION CHECK
// ==========================================

function hasTicketPermission(member, ticket, subcommand, userId) {
  const staff = userId === config.ownerId || canManage(member, ticket);

  // The opener can only close their own ticket.
  return staff || (subcommand === 'close' && ticket.openerId === userId);
}

// ==========================================
// COMMAND
// ==========================================

module.exports = {
  data: new SlashCommandBuilder()
    .setName('ticket')
    .setDescription('Manage the ticket you are in')

    .addSubcommand((subcommand) =>
      subcommand
        .setName('add')
        .setDescription('Add a member to this ticket')
        .addUserOption((option) =>
          option.setName('user').setDescription('Member to add').setRequired(true)
        )
    )

    .addSubcommand((subcommand) =>
      subcommand
        .setName('remove')
        .setDescription('Remove a member from this ticket')
        .addUserOption((option) =>
          option.setName('user').setDescription('Member to remove').setRequired(true)
        )
    )

    .addSubcommand((subcommand) =>
      subcommand
        .setName('rename')
        .setDescription('Rename this ticket')
        .addStringOption((option) =>
          option
            .setName('name')
            .setDescription('New ticket name')
            .setRequired(true)
            .setMaxLength(100)
        )
    )

    .addSubcommand((subcommand) =>
      subcommand
        .setName('close')
        .setDescription('Close this ticket')
        .addStringOption((option) =>
          option
            .setName('reason')
            .setDescription('Reason for closing')
            .setMaxLength(500)
        )
    ),

  // ========================================
  // SLASH COMMAND
  // ========================================

  async execute(interaction) {
    const ticket = findByChannel(loadTickets(), interaction.channelId);

    if (!ticket) {
      return reply(interaction, 'Use this command inside an open ticket.');
    }

    const sub = interaction.options.getSubcommand();

    if (!hasTicketPermission(interaction.member, ticket, sub, interaction.user.id)) {
      return reply(interaction, 'You do not have permission to do that.');
    }

    // CLOSE
    if (sub === 'close') {
      const reason = interaction.options.getString('reason') ?? '';

      await reply(interaction, 'Saving the transcript and closing this ticket...');

      return closeTicket(interaction, ticket, reason);
    }

    // RENAME (can be used as many times as you like)
    if (sub === 'rename') {
      const result = await renameTicketChannel(
        interaction.channel,
        interaction.options.getString('name')
      );

      return reply(interaction, result, { ephemeral: false });
    }

    const user = interaction.options.getUser('user');

    // ADD
    if (sub === 'add') {
      await interaction.channel.permissionOverwrites.edit(user.id, MEMBER_PERMS);

      return reply(interaction, `Added <@${user.id}> to this ticket.`, { ephemeral: false });
    }

    // REMOVE
    if (user.id === ticket.openerId) {
      return reply(interaction, 'You cannot remove the person who opened the ticket.');
    }

    await interaction.channel.permissionOverwrites.delete(user.id);

    return reply(interaction, `Removed <@${user.id}> from this ticket.`, { ephemeral: false });
  },

  // ========================================
  // PREFIX COMMAND: >ticket add|remove|rename|close|reply
  // ========================================

  prefixCommands: {
    async ticket(message, args, rest) {
      // >ticket reply <ticket channel id or name> <text> <yes|no> works from any channel
      if (args[0]?.toLowerCase() === 'reply') {
        const replyRest = rest.slice('reply'.length).trim();

        return supportPanel.prefixCommands.ticketreply(
          message,
          replyRest ? replyRest.split(/\s+/) : [],
          replyRest
        );
      }

      const ticket = findByChannel(loadTickets(), message.channel.id);

      if (!ticket) {
        return msgReply(
          message,
          'Use this command inside an open ticket. (`>ticket reply` works from any channel.)'
        );
      }

      const sub = args[0]?.toLowerCase();

      if (!sub || !['add', 'remove', 'rename', 'close'].includes(sub)) {
        return msgReply(
          message,
          'Ticket commands:\n' +
            '`>ticket add <member>`\n' +
            '`>ticket remove <member>`\n' +
            '`>ticket rename <new name>`\n' +
            '`>ticket close [reason]`\n' +
            '`>ticket reply <ticket channel id or name> <text> <yes|no>`\n' +
            'Partial usernames work for add and remove.'
        );
      }

      if (!hasTicketPermission(message.member, ticket, sub, message.author.id)) {
        return msgReply(message, 'You do not have permission to do that.');
      }

      // CLOSE
      if (sub === 'close') {
        const reason = rest.slice('close'.length).trim();

        await msgReply(message, 'Saving the transcript and closing this ticket...');

        return closeTicket(ctxFromMessage(message), ticket, reason);
      }

      // RENAME (can be used as many times as you like)
      if (sub === 'rename') {
        const newName = rest.slice('rename'.length).trim();

        if (!newName) {
          return msgReply(message, 'Usage: `>ticket rename <new name>`');
        }

        return msgReply(message, await renameTicketChannel(message.channel, newName));
      }

      // ADD / REMOVE (partial usernames work)
      const { query } = targets.splitTarget(rest.slice(sub.length));

      if (!query) {
        return msgReply(
          message,
          `Usage: \`>ticket ${sub} <member>\`\nPartial usernames work. You can also use a mention or an ID.`
        );
      }

      return targets.withTarget(
        message,
        query,
        { partial: true, allowOutsider: sub === 'remove' },
        async (target, ctx) => {
          if (sub === 'add') {
            await message.channel.permissionOverwrites.edit(target.id, MEMBER_PERMS);

            return ctx.reply(`Added <@${target.id}> to this ticket.`);
          }

          if (target.id === ticket.openerId) {
            return ctx.reply('You cannot remove the person who opened the ticket.');
          }

          await message.channel.permissionOverwrites.delete(target.id);

          return ctx.reply(`Removed <@${target.id}> from this ticket.`);
        }
      );
    },
  },
};