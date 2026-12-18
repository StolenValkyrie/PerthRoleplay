const { AttachmentBuilder, SlashCommandBuilder } = require('discord.js');

const { SEP, build, payload, reply, msgReply } = require('../lib/helpers');

const {
  loadTickets,
  canLookup,
  typeLabel,
  aiStatus,
  loadTranscript,
  transcriptText,
  transcriptHtml,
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

  const ai = aiStatus(ticket);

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
    ai ? `**AI Assistant:** ${ai}` : null,
    ticket.aiResolved && ticket.aiConfirmedBy
      ? `**AI Resolution Confirmed By:** <@${ticket.aiConfirmedBy}>`
      : null,
    `**Transcript Saved:** ${ticket.transcriptSaved ? 'Yes' : 'No'}`,
    '',
    `**Opening Reason:** ${ticket.reason || 'Not provided'}`,
  ]
    .filter((line) => line !== null)
    .join('\n');
}

// ==========================================
// LOOKUP MESSAGE (details + transcript files)
// ==========================================

// The details container, with the transcript attached as a text file and an HTML file
// when one was saved. Transcripts are saved when a ticket is closed.
function buildLookup(ticket) {
  const parts = [formatTicket(ticket)];
  const files = [];

  const data = ticket.transcriptSaved ? loadTranscript(ticket.id) : null;

  if (data) {
    const txt = `transcript-${ticket.id}.txt`;
    const html = `transcript-${ticket.id}.html`;

    files.push(
      new AttachmentBuilder(Buffer.from(transcriptText(ticket, data), 'utf8'), { name: txt }),
      new AttachmentBuilder(Buffer.from(transcriptHtml(ticket, data), 'utf8'), { name: html })
    );

    parts.push(SEP, { file: `attachment://${txt}` }, { file: `attachment://${html}` });
  }

  return { container: build(parts), files };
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

  const { container, files } = buildLookup(ticket);

  return message.reply({ ...payload(container), files });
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

    const { container, files } = buildLookup(ticket);

    return interaction.reply({ ...payload(container, { ephemeral: true }), files });
  },

  // Prefix: >ticketlookup GEN-12345  (also >ticket-lookup)
  prefixCommands: {
    ticketlookup: lookupPrefix,
    'ticket-lookup': lookupPrefix,
  },
};