const { SlashCommandBuilder } = require('discord.js');

const { reply, msgReply } = require('../lib/helpers');

const {
  loadTickets,
  canLookup,
  typeLabel,
} = require('../lib/tickets');

// ==========================================
// FIND TICKET
// ==========================================

function findTicket(id) {
  const tickets = loadTickets();
  const lookupId = String(id || '').trim().toUpperCase();

  return (
    Object.values(tickets).find(
      (ticket) => String(ticket.id).toUpperCase() === lookupId
    ) || null
  );
}

// ==========================================
// FORMAT TICKET
// ==========================================

function formatTicket(ticket) {
  const status = ticket.status === 'open' ? '🟢 Open' : '🔴 Closed';

  const channel =
    ticket.status === 'open' ? `<#${ticket.channelId}>` : 'Channel closed';

  const openedAt = ticket.openedAt ? `<t:${ticket.openedAt}:F>` : 'Unknown';
  const closedAt = ticket.closedAt ? `<t:${ticket.closedAt}:F>` : 'Not closed';

  return [
    `# Ticket Lookup: ${ticket.id}`,
    '',
    `**Type:** ${typeLabel(ticket)}`,
    `**Status:** ${status}`,
    `**Channel:** ${channel}`,
    `**Opener:** <@${ticket.openerId}>`,
    `**Opener Username:** ${ticket.openerName || 'Unknown'}`,
    `**Opened:** ${openedAt}`,
    `**Claimed By:** ${ticket.claimedBy ? `<@${ticket.claimedBy}>` : 'Nobody'}`,
    `**Closed By:** ${ticket.closedBy ? `<@${ticket.closedBy}>` : 'N/A'}`,
    `**Closed At:** ${closedAt}`,
    `**Close Reason:** ${ticket.closeReason || 'N/A'}`,
    `**Transcript Saved:** ${ticket.transcriptSaved ? 'Yes' : 'No'}`,
    '',
    `**Opening Reason:** ${ticket.reason || 'Not provided'}`,
  ].join('\n');
}

// ==========================================
// COMMAND
// ==========================================

async function lookupPrefix(message, args) {
  if (!canLookup(message.member)) {
    return msgReply(message, 'You do not have permission to use this command.');
  }

  const id = args[0];

  if (!id) {
    return msgReply(message, 'Usage: `>ticketlookup GEN-12345`');
  }

  const ticket = findTicket(id);

  if (!ticket) {
    return msgReply(message, `No ticket was found with ID \`${id}\`.`);
  }

  return msgReply(message, formatTicket(ticket));
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('ticket_lookup')
    .setDescription('Look up a ticket using its ID')
    .addStringOption((option) =>
      option
        .setName('id')
        .setDescription('Ticket ID, e.g. GEN-12345')
        .setRequired(true)
    ),

  // Slash: /ticket_lookup
  async execute(interaction) {
    if (!canLookup(interaction.member)) {
      return reply(interaction, 'You do not have permission to use this command.');
    }

    const id = interaction.options.getString('id').trim();
    const ticket = findTicket(id);

    if (!ticket) {
      return reply(interaction, `No ticket was found with ID \`${id}\`.`);
    }

    return reply(interaction, formatTicket(ticket));
  },

  // Prefix: >ticketlookup GEN-12345  (also >ticket-lookup)
  prefixCommands: {
    ticketlookup: lookupPrefix,
    'ticket-lookup': lookupPrefix,
  },
};