// commands/bulkclose.js
// >closetickets all [reason]
// >closetickets <general|highrank|directives|internalaffairs|giveaway> [reason]
// >closetickets #ticket #ticket [reason]
// >closetickets cancel
// >ticketlock [time] <reason>   (time such as 30m, 12h, 3d, 2w or 1d12h)
// >ticketunlock
// Every >closetickets needs the approver to press Approve in their DMs.
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } = require('discord.js');
const config = require('../config');
const { SEP, build, notice, payload, editPayload, reply, msgReply } = require('../lib/helpers');
const { types, loadTickets, closeTicket, ctxFromMessage } = require('../lib/tickets');
const desk = require('../lib/desk');
const { refreshPanels } = require('./supportpanel');

const APPROVAL_MS = 30 * 60 * 1000;
const pending = new Map(); // DM message id -> request
let running = false;

// Only the roles in config count. Administrator alone is NOT enough.
const allowed = (member) =>
  member.id === config.ownerId ||
  (config.tickets.bulkCloseRoleIds ?? []).some((id) => member.roles.cache.has(id));

const DENIED = 'Only the High Ranking Team can use this command.';

const USAGE =
  'Usage:\n' +
  '`>closetickets all [reason]`\n' +
  '`>closetickets <type> [reason]` (' + [...Object.keys(types), 'giveaway'].join(', ') + ')\n' +
  '`>closetickets #ticket #ticket [reason]` (channel, channel ID or ticket ID)';

// Open tickets whose channel still exists
const openTickets = (guild) =>
  Object.values(loadTickets()).filter(
    (t) => t.status === 'open' && guild.channels.cache.has(t.channelId)
  );

function select(guild, input) {
  const words = input.split(/\s+/);
  const first = words[0].toLowerCase();
  const open = openTickets(guild);

  if (first === 'all' || first === 'giveaway' || Object.hasOwn(types, first)) {
    return {
      list: first === 'all' ? open : open.filter((t) => t.type === first),
      reason: words.slice(1).join(' '),
    };
  }

  const picked = new Set();
  let i = 0;

  for (; i < words.length; i++) {
    const ref = words[i].replace(/[<#>,]/g, '').toLowerCase();
    const ticket = open.find((t) => t.channelId === ref || t.id.toLowerCase() === ref);

    if (ticket) picked.add(ticket);
    else if (/^<#\d+>,?$|^\d{17,20},?$/.test(words[i])) return { error: `${words[i]} is not an open ticket.` };
    else break; // the rest is the reason
  }

  if (!picked.size) return { error: USAGE };

  return { list: [...picked], reason: words.slice(i).join(' ') };
}

const quiet = { allowedMentions: { parse: [] } };

// DMs the approver. Returns the sent message, or null if the DM could not be delivered.
async function dmApprover(client, content) {
  try {
    const user = await client.users.fetch(config.tickets.approverId);
    return await user.send(content);
  } catch (error) {
    console.error('[bulkclose] Could not DM the approver:', error);
    return null;
  }
}

async function log(client, text) {
  try {
    const channel = await client.channels.fetch(config.tickets.logChannelId);
    await channel.send(payload(notice(text), quiet));
  } catch (error) {
    console.error('[bulkclose] Could not write to the ticket log:', error);
  }
}

// Lock and unlock: log it and DM the approver
async function announce(client, text) {
  await log(client, text);
  const sent = await dmApprover(client, payload(notice(text), quiet));
  return sent ? '' : '\n(I could not DM the approver, but it is logged.)';
}

async function run(message, ids, reason) {
  let done = 0;
  const failed = [];

  // If the command was typed inside a ticket, close that one last
  const ordered = [...ids].sort((a, b) => (a === message.channel.id) - (b === message.channel.id));

  for (const channelId of ordered) {
    const ticket = openTickets(message.guild).find((t) => t.channelId === channelId);
    if (!ticket) continue; // closed by someone else in the meantime

    const channel = message.guild.channels.cache.get(channelId);

    // Make closeTicket act on the TICKET channel, not the one the command was typed in
    const fake = {
      author: message.author,
      member: message.member,
      guild: message.guild,
      client: message.client,
      channel,
      channelId,
      reply: (options) => channel.send(options),
      delete: async () => null,
    };

    try {
      await closeTicket(ctxFromMessage(fake), ticket, reason);
      done++;
    } catch (error) {
      console.error(`[bulkclose] Could not close ${ticket.id}:`, error);
      failed.push(ticket.id);
    }
  }

  return `Processed ${done} ticket(s).` + (failed.length ? ` Failed: ${failed.join(', ')}` : '');
}

const forget = (userId) => {
  for (const [key, job] of pending) {
    if (job.message.author.id === userId) pending.delete(key);
  }
};

async function closeRequest(message, input) {
  if (!allowed(message.member)) return message.say(DENIED);

  if (!input) return message.say(USAGE);

  if (input.toLowerCase() === 'cancel') {
    forget(message.author.id);
    return message.say('Your request has been cancelled.');
  }

  const result = select(message.guild, input);
  // Slash keeps the reason separate, so leftover words there mean a mistyped ticket
  if (message.slashReason !== undefined && !result.error) {
    if (result.reason) return message.say(`I did not recognise: ${result.reason}`);
    result.reason = message.slashReason;
  }
  if (result.error) return message.say(result.error);
  if (!result.list.length) return message.say('There are no open tickets matching that.');

  const reason = (result.reason || 'Bulk close').slice(0, 500);

  // The owner does not need approval
  if (message.author.id === config.ownerId) {
    const ids = result.list.map((t) => t.channelId);

    await message.say(`Closing ${ids.length} ticket(s), saving transcripts...`);
    const outcome = await run(message, ids, reason);
    await log(message.client, `Bulk close by <@${message.author.id}>. Reason: ${reason}. ${outcome}`);

    // The command channel may have been one of the closed tickets
    return message.notify(outcome).catch(() => null);
  }
  const shown = result.list.slice(0, 20).map((t) => `${t.id} (<#${t.channelId}>)`).join(', ');
  const more = result.list.length > 20 ? ` and ${result.list.length - 20} more` : '';

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('bulkclose_approve').setLabel('Approve').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('bulkclose_deny').setLabel('Deny').setStyle(ButtonStyle.Danger)
  );

  const dm = await dmApprover(
    message.client,
    payload(
      build([
        `**Bulk close request** from <@${message.author.id}> in **${message.guild.name}**\n` +
          `Tickets (${result.list.length}): ${shown}${more}\nReason: ${reason}\nExpires in 30 minutes.`,
        SEP,
        row,
      ]),
      quiet
    )
  );

  if (!dm) return message.say('I could not DM the approver, so nothing will be closed.');

  forget(message.author.id); // a newer request replaces the old one
  pending.set(dm.id, {
    message,
    ids: result.list.map((t) => t.channelId),
    reason,
    expires: Date.now() + APPROVAL_MS,
  });

  await log(message.client, `<@${message.author.id}> asked to close ${result.list.length} ticket(s). Reason: ${reason}`);

  return message.say('Sent for approval. Nothing closes until it is approved.');
}

function decide(approved) {
  return async (interaction) => {
    if (interaction.user.id !== config.tickets.approverId) {
      return reply(interaction, 'You cannot approve this.');
    }

    const job = pending.get(interaction.message.id);
    pending.delete(interaction.message.id);

    if (!job || Date.now() > job.expires) {
      return interaction.update(editPayload(notice('This request has expired or was replaced.')));
    }

    await interaction.update(
      editPayload(notice(approved ? `Approved. Closing ${job.ids.length} ticket(s)...` : 'Denied. Nothing was closed.'))
    );

    const { message } = job;
    const who = `<@${message.author.id}>`;

    let outcome = 'Your bulk close request was denied.';

    if (approved) {
      // The requester may have lost the role while waiting
      const member = await message.guild.members.fetch(message.author.id).catch(() => null);

      outcome = member && allowed(member)
        ? await run(message, job.ids, job.reason)
        : 'Not closed: the requester no longer has the High Ranking role.';

      await interaction.followUp(payload(notice(outcome))).catch(() => null);
    }

    await log(message.client, `Bulk close by ${who} ${approved ? 'approved' : 'denied'}. ${outcome}`);

    // The command channel may have been one of the closed tickets
    return message.notify(outcome).catch(() => null);
  };
}

const UNITS = { m: 60e3, h: 3600e3, d: 86400e3, w: 604800e3 };

// "1d12h" -> milliseconds, or null if it is not a time
function parseDuration(text) {
  if (!/^(\d{1,4}[mhdw])+$/i.test(text)) return null;

  return [...text.matchAll(/(\d+)([mhdw])/gi)].reduce(
    (total, [, amount, unit]) => total + Number(amount) * UNITS[unit.toLowerCase()],
    0
  );
}

let timer = null;

// Checks every 30 seconds whether a timed lock has run out
function startTimer(client) {
  if (timer) return;

  timer = setInterval(async () => {
    if (!client.isReady() || !desk.isDue()) return;

    try {
      desk.unlock();
      await refreshPanels(client);
      await announce(client, 'Tickets **unlocked** automatically, the timer ran out.');
    } catch (error) {
      console.error('[bulkclose] Auto unlock failed:', error);
    }
  }, 30 * 1000);
}

async function lockTickets(message, input) {
  if (!allowed(message.member)) return message.say(DENIED);

  let text = String(input ?? '').trim();
  let duration = message.duration;

  // Prefix: the time, if any, is the first word
  if (duration === undefined) {
    const [first = ''] = text.split(/\s+/);

    if (parseDuration(first) !== null) {
      duration = first;
      text = text.slice(first.length).trim();
    }
  }

  const ms = duration ? parseDuration(duration) : null;
  if (duration && !ms) return message.say('Use a time such as `30m`, `12h`, `3d`, `2w` or `1d12h`.');

  const reason = text.slice(0, 500);
  if (!reason) return message.say('You must give a reason: `>ticketlock [time] <reason>`');

  const until = ms ? Date.now() + ms : null;
  desk.lock(reason, until);
  startTimer(message.client);

  const panels = await refreshPanels(message.client);
  const note = await announce(message.client, `Tickets **locked** by <@${message.author.id}>. Reason: ${reason}` +
      (until ? `\nUnlocks <t:${Math.floor(until / 1000)}:f>.` : '\nNo timer.'));

  return message.say(`New tickets are now locked. Panels updated: ${panels}.${note}`);
}

async function unlockTickets(message) {
  if (!allowed(message.member)) return message.say(DENIED);
  if (!desk.isLocked()) return message.say('Tickets are not locked.');

  desk.unlock();
  const panels = await refreshPanels(message.client);
  const note = await announce(message.client, `Tickets **unlocked** by <@${message.author.id}>.`);

  return message.say(`Tickets are open again. Panels updated: ${panels}.${note}`);
}

// ==========================================
// PREFIX AND SLASH ENTRY POINTS
// ==========================================

function fromPrefix(message) {
  const say = (text) => msgReply(message, text);
  const { author, member, guild, client, channel } = message;
  return { author, member, guild, client, channel, say, notify: say };
}

// Runs one of the functions above for a slash command
async function fromSlash(interaction, action, input, extra = {}) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const { user, member, guild, client, channel } = interaction;

  return action(
    {
      author: user,
      member,
      guild,
      client,
      channel,
      say: (text) => interaction.editReply(editPayload(notice(text))),
      // Approval can take longer than a slash reply stays editable, so post in the channel
      notify: (text) =>
        channel.send(payload(notice(`<@${user.id}> ${text}`), { allowedMentions: { users: [user.id] } })),
      ...extra,
    },
    input
  );
}

module.exports = {
  prefixCommands: {
    closetickets: (message, args, rest) => closeRequest(fromPrefix(message), String(rest ?? '').trim()),
    ticketlock: (message, args, rest) => lockTickets(fromPrefix(message), rest),
    ticketunlock: (message) => unlockTickets(fromPrefix(message)),
  },
  buttons: {
    bulkclose_approve: decide(true),
    bulkclose_deny: decide(false),
  },
  fromSlash,
  startTimer,
  closeRequest,
  lockTickets,
  unlockTickets,
};