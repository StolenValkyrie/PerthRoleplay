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

// >ticket reply uses the same code as >ticketreply
const supportPanel = require('./supportpanel');

const MEMBER_PERMS = {
  ViewChannel: true,
  SendMessages: true,
  ReadMessageHistory: true,
  AttachFiles: true,
};

// ==========================================
// TICKET PERMISSION CHECK
// ==========================================

function hasTicketPermission(member, ticket, subcommand, userId) {
  const staff = canManage(member, ticket);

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
  // PREFIX COMMAND: >ticket add|remove|close|reply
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

      if (!sub || !['add', 'remove', 'close'].includes(sub)) {
        return msgReply(
          message,
          'Ticket commands:\n' +
            '`>ticket add <member>`\n' +
            '`>ticket remove <member>`\n' +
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