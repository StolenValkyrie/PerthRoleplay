const config = require('../config');

const {
  build,
  isAdmin,
  isStaff,
  loadStore,
  saveStore,
  truncate,
  V2,
} = require('./helpers');

const types = config.tickets.types;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ==========================================
// TICKET ID PREFIXES
// ==========================================

const PREFIXES = {
  general: 'GEN',
  highrank: 'HR',
  directives: 'DIR',
  internalaffairs: 'IA',
};

const prefixFor = (key) => PREFIXES[key] ?? key.slice(0, 3).toUpperCase();

// ==========================================
// STORAGE
// ==========================================

const loadTickets = () => loadStore('tickets');

const saveTickets = (tickets) => saveStore('tickets', tickets);

const findByChannel = (tickets, channelId) =>
  Object.values(tickets).find(
    (ticket) => ticket.status === 'open' && ticket.channelId === channelId
  );

// Giveaway claim tickets are not a support type, so they carry their own label and roles on the record
const typeLabel = (ticket) => types[ticket.type]?.label ?? ticket.typeLabel ?? ticket.type;

const staffRolesFor = (ticket) => {
  const roleIds = ticket.roleIds ?? types[ticket.type]?.roleIds;
  return Array.isArray(roleIds) ? roleIds : [];
};

// What the AI assistant did in a ticket, or null when it was not used
function aiStatus(ticket) {
  if (ticket.aiOptOut) return 'Opted out (staff pinged instead)';
  if (!ticket.ai?.text) return null;
  if (ticket.aiResolved) return 'Resolved this ticket';
  if (ticket.ai.escalated) return 'Escalated to staff';
  return 'Responded';
}

// Lets prefix commands use closeTicket() the same way interactions do
const ctxFromMessage = (message) => ({
  channel: message.channel,
  user: message.author,
  client: message.client,
});

// ==========================================
// PERMISSIONS
// ==========================================

const canManage = (member, ticket) =>
  isAdmin(member) || staffRolesFor(ticket).some((id) => member.roles.cache.has(id));

const canLookup = (member) =>
  isAdmin(member) ||
  isStaff(member) ||
  Object.values(types).some((type) =>
    (Array.isArray(type.roleIds) ? type.roleIds : []).some((id) =>
      member.roles.cache.has(id)
    )
  );

// ==========================================
// TRANSCRIPTS
// ==========================================

const MAX_MESSAGES = 1500;

function collectText(components = [], output = []) {
  for (const component of components) {
    if (typeof component.content === 'string') {
      output.push(component.content);
    }

    if (component.components) {
      collectText(component.components, output);
    }
  }

  return output;
}

const messageText = (message) =>
  message.cleanContent || collectText(message.components).join('\n');

async function saveTranscript(channel, ticketId) {
  try {
    const collected = [];
    let before;

    while (collected.length < MAX_MESSAGES) {
      const batch = await channel.messages.fetch({ limit: 100, before });

      if (!batch.size) break;

      collected.push(...batch.values());

      before = batch.last().id;

      if (batch.size < 100) break;
    }

    const messages = collected.reverse().map((message) => ({
      authorId: message.author.id,
      author: message.author.username,
      bot: message.author.bot,
      timestamp: message.createdTimestamp,
      content: messageText(message),
      attachments: [...message.attachments.values()].map((attachment) => ({
        name: attachment.name,
        url: attachment.url,
      })),
    }));

    saveStore(`transcripts/${ticketId}`, {
      id: ticketId,
      savedAt: Date.now(),
      messages,
    });

    console.log(`[tickets] Transcript saved for ${ticketId}`);

    return true;
  } catch (error) {
    console.error('[tickets] Transcript save failed:', error);
    return false;
  }
}

function loadTranscript(ticketId) {
  const data = loadStore(`transcripts/${ticketId}`);
  return data?.messages ? data : null;
}

// ==========================================
// TRANSCRIPT PAGES
// ==========================================

function transcriptPages(data) {
  const pages = [];
  let current = '';

  for (const message of data.messages) {
    let entry =
      `**${message.author}** <t:${Math.floor(message.timestamp / 1000)}:t>\n` +
      `${truncate(message.content || '*(no text)*', 600)}`;

    if (message.attachments?.length) {
      entry += `\nAttachments: ${message.attachments
        .map((attachment) => attachment.name)
        .join(', ')}`;
    }

    entry += '\n\n';

    if (current.length + entry.length > 3000) {
      if (current) pages.push(current);
      current = '';
    }

    current += entry;
  }

  if (current || !pages.length) {
    pages.push(current || '*This transcript is empty.*');
  }

  return pages;
}

// ==========================================
// TRANSCRIPT TEXT
// ==========================================

const stamp = (ms) => `${new Date(ms).toISOString().replace('T', ' ').slice(0, 19)} UTC`;

function transcriptText(ticket, data) {
  const lines = [
    `Transcript ${ticket.id}`,
    `${typeLabel(ticket)} ticket opened by ${ticket.openerName} (${ticket.openerId})`,
    `Opened: ${stamp(ticket.openedAt * 1000)}`,
    ticket.closedAt ? `Closed: ${stamp(ticket.closedAt * 1000)} by ${ticket.closedBy}` : null,
    ticket.closeReason ? `Close reason: ${ticket.closeReason}` : null,
    aiStatus(ticket) ? `AI assistant: ${aiStatus(ticket)}` : null,
    ticket.aiResolved ? `Resolved by AI, confirmed by: ${ticket.aiConfirmedBy}` : null,
    `Opening reason: ${ticket.reason || 'Not provided'}`,
    `Messages: ${data.messages.length}`,
    '='.repeat(60),
    '',
  ];

  for (const message of data.messages) {
    lines.push(`[${stamp(message.timestamp)}] ${message.author}${message.bot ? ' [BOT]' : ''} (${message.authorId})`);
    lines.push(message.content || '(no text)');

    for (const attachment of message.attachments ?? []) {
      lines.push(`Attachment: ${attachment.name} - ${attachment.url}`);
    }

    lines.push('');
  }

  return lines.filter((line) => line !== null).join('\n');
}

// ==========================================
// TRANSCRIPT HTML
// ==========================================

const esc = (value) =>
  String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

function transcriptHtml(ticket, data) {
  const rows = data.messages
    .map((message) => {
      const time = new Date(message.timestamp).toUTCString();

      const files = (message.attachments || [])
        .map(
          (attachment) =>
            `<div class="file"><a href="${esc(attachment.url)}">${esc(attachment.name)}</a></div>`
        )
        .join('');

      return `
<div class="msg">
    <span class="author${message.bot ? ' bot' : ''}">${esc(message.author)}</span>
    <span class="time">${time}</span>
    <div class="text">${esc(message.content || '')}</div>
    ${files}
</div>`;
    })
    .join('\n');

  const ai = aiStatus(ticket);

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Transcript ${esc(ticket.id)}</title>
<style>
body{background:#1e1f22;color:#dbdee1;font-family:system-ui,sans-serif;max-width:900px;margin:0 auto;padding:24px}
h1{font-size:20px;margin:0 0 4px}
.meta{color:#949ba4;margin-bottom:20px;font-size:14px}
.msg{padding:8px 0;border-bottom:1px solid #2b2d31}
.author{font-weight:600;color:#fff}
.author.bot{color:#5865f2}
.time{color:#949ba4;font-size:12px;margin-left:6px}
.text{white-space:pre-wrap;margin-top:2px}
.file a{color:#00a8fc}
</style>
</head>
<body>
<h1>Transcript ${esc(ticket.id)}</h1>
<div class="meta">
${esc(typeLabel(ticket))} ticket opened by ${esc(ticket.openerName)}
on ${new Date(ticket.openedAt * 1000).toUTCString()}
${ai ? `<br>AI assistant: ${esc(ai)}` : ''}
</div>
${rows}
</body>
</html>`;
}

// ==========================================
// TICKET LOG
// ==========================================

const GAP = '\u2003\u2003';

// Text, small separator, footer
function buildLog(ticket) {
  const lines = [
    `**Lookup ID:** ${ticket.id}${GAP}**Opener:** <@${ticket.openerId}>`,
    `**Date Opened:** <t:${ticket.openedAt}:f>${GAP}**Closed By:** ${ticket.closedBy ? `<@${ticket.closedBy}>` : 'Unknown'}`,
    `**Reason for Closure:** ${ticket.closeReason || 'N/A'}${GAP}**Transcript Saved:** ${ticket.transcriptSaved ? 'Y' : 'N'}`,
  ];

  // Extra line when the AI assistant was used in the ticket
  const ai = aiStatus(ticket);

  if (ai) {
    lines.push(
      `**AI Assistant:** ${ai}` +
        (ticket.aiResolved && ticket.aiConfirmedBy
          ? `${GAP}**Confirmed By:** <@${ticket.aiConfirmedBy}>`
          : '')
    );
  }

  return build([lines.join('\n')]);
}

async function sendLog(client, ticket) {
  const channelId = config.tickets.logChannelId;

  if (!channelId) {
    console.warn('[tickets] No log channel configured.');
    return false;
  }

  try {
    const channel = await client.channels.fetch(channelId);

    if (!channel || !channel.isTextBased() || !channel.send) {
      console.error('[tickets] Log channel not found or cannot receive messages.');
      return false;
    }

    await channel.send({
      components: [buildLog(ticket)],
      flags: V2,
      allowedMentions: { parse: [] },
    });

    console.log(`[tickets] Log sent for ${ticket.id}`);

    return true;
  } catch (error) {
    console.error('[tickets] Could not send ticket log:', error);
    return false;
  }
}

// ==========================================
// CLOSE TICKET
// ==========================================

// ctx can be an interaction or ctxFromMessage(message): it needs channel, user and client.
// extra: optional fields saved on the ticket record (used for "resolved by AI").
async function closeTicket(ctx, ticket, reason, extra = {}) {
  const channel = ctx.channel;

  if (!channel) {
    throw new Error('[tickets] Ticket channel not found.');
  }

  const transcriptSaved = await saveTranscript(channel, ticket.id);

  const tickets = loadTickets();
  const record = tickets[ticket.id];

  if (!record) {
    throw new Error(`[tickets] Ticket record ${ticket.id} was not found.`);
  }

  Object.assign(record, {
    status: 'closed',
    closedBy: ctx.user.id,
    closedAt: Math.floor(Date.now() / 1000),
    closeReason: reason || null,
    transcriptSaved,
    ...extra,
  });

  saveTickets(tickets);

  // Try to send the log before deleting the ticket channel.
  await sendLog(ctx.client, record);

  await sleep(3000);

  await channel.delete(
    `Ticket ${ticket.id} closed by ${ctx.user.tag || ctx.user.username}`
  );

  console.log(`[tickets] Ticket ${ticket.id} closed.`);
}

// ==========================================
// EXPORTS
// ==========================================

module.exports = {
  types,
  prefixFor,
  loadTickets,
  saveTickets,
  findByChannel,
  typeLabel,
  aiStatus,
  canManage,
  canLookup,
  ctxFromMessage,
  loadTranscript,
  transcriptPages,
  transcriptText,
  transcriptHtml,
  closeTicket,
  sendLog,
};