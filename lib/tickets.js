const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  ModalBuilder,
  PermissionFlagsBits,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');

const config = require('../config');

const {
  V2,
  card,
  notice,
  payload,
  editPayload,
  reply,
  msgReply,
  isAdmin,
  isStaff,
  randomId,
  when,
} = require('../lib/helpers');

const {
  types,
  prefixFor,
  loadTickets,
  saveTickets,
  findByChannel,
  canManage,
  closeTicket,
  ctxFromMessage,
} = require('../lib/tickets');

const cleanName = (s) =>
  s.toLowerCase().replace(/[^a-z0-9-_]/g, '').slice(0, 25) || 'ticket';

const textInput = (id, label, style, { required = true, max = 500 } = {}) =>
  new ActionRowBuilder().addComponents(
    new TextInputBuilder()
      .setCustomId(id)
      .setLabel(label)
      .setStyle(style)
      .setMaxLength(max)
      .setRequired(required)
  );

// ==========================================
// OPENING A TICKET
// ==========================================

function openModal(key) {
  return async (interaction) => {
    // One open ticket per person
    const tickets = loadTickets();
    let changed = false;

    for (const t of Object.values(tickets)) {
      if (t.status !== 'open') continue;

      if (!interaction.guild.channels.cache.has(t.channelId)) {
        // channel was deleted by hand, so close the record quietly
        Object.assign(t, {
          status: 'closed',
          closedBy: interaction.client.user.id,
          closedAt: Math.floor(Date.now() / 1000),
          closeReason: 'Channel deleted',
          transcriptSaved: false,
        });
        changed = true;
      } else if (t.openerId === interaction.user.id) {
        if (changed) saveTickets(tickets);
        return reply(interaction, `You already have an open ticket: <#${t.channelId}>`);
      }
    }

    if (changed) saveTickets(tickets);

    const modal = new ModalBuilder()
      .setCustomId(`ticket_modal_${key}`)
      .setTitle(`${types[key].label} Support`)
      .addComponents(
        textInput('reason', 'Why are you opening this ticket?', TextInputStyle.Paragraph)
      );

    return interaction.showModal(modal);
  };
}

function ticketButtons() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('ticket_claim').setLabel('Claim').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('ticket_unclaim').setLabel('Unclaim').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('ticket_close').setLabel('Close').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId('ticket_rename').setLabel('Rename').setStyle(ButtonStyle.Secondary)
  );
}

function createTicket(key) {
  return async (interaction) => {
    await interaction.reply(payload(notice('Creating your ticket...'), { ephemeral: true }));

    const type = types[key];
    const reason = interaction.fields.getTextInputValue('reason');
    const user = interaction.user;
    const guild = interaction.guild;

    if (!type.roleIds.length) {
      console.warn(`[tickets] No roleIds set for "${key}" in config.js, only admins can see it.`);
    }

    const memberPerms = [
      PermissionFlagsBits.ViewChannel,
      PermissionFlagsBits.SendMessages,
      PermissionFlagsBits.ReadMessageHistory,
      PermissionFlagsBits.AttachFiles,
    ];

    const tickets = loadTickets();
    const id = randomId(prefixFor(key), tickets);

    const channel = await guild.channels.create({
      name: `${key}-${cleanName(user.username)}`,
      type: ChannelType.GuildText,
      parent: config.tickets.categoryId || undefined,
      topic: `${type.label} ticket ${id} for ${user.tag} (${user.id})`,
      permissionOverwrites: [
        { id: guild.id, deny: [PermissionFlagsBits.ViewChannel] },
        { id: user.id, allow: memberPerms },
        {
          id: interaction.client.user.id,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory,
            PermissionFlagsBits.ManageChannels,
          ],
        },
        ...type.roleIds.map((roleId) => ({ id: roleId, allow: memberPerms })),
      ],
    });

    const nowMs = Date.now();
    const now = Math.floor(nowMs / 1000);

    const staffPings = type.roleIds.map((r) => `<@&${r}>`).join(' ');

    const text =
      `# ${type.label} Assistance\n` +
      `<@${user.id}>${staffPings ? ` | ${staffPings}` : ''}\n\n` +
      `This is a ${type.label} assistance ticket. Staff will respond when available, and when appropriate. ` +
      'Spam pinging will lead to closure of your ticket. Staff are only to be pinged after 48 hours of no response.\n\n' +
      `Opened at: ${when(nowMs)}\n\n` +
      `You opened this ticket because:\n${reason}`;

    await channel.send({
      components: [
        card({
          top: config.banners.ticket,
          text,
          rows: [ticketButtons()],
        }),
      ],
      flags: V2,
      allowedMentions: { users: [user.id], roles: type.roleIds },
    });

    tickets[id] = {
      id,
      type: key,
      channelId: channel.id,
      openerId: user.id,
      openerName: user.username,
      reason,
      openedAt: now,
      status: 'open',
      claimedBy: null,
      closedBy: null,
      closedAt: null,
      closeReason: null,
      transcriptSaved: false,
    };

    saveTickets(tickets);

    return interaction.editReply(
      editPayload(notice(`Your ticket has been created: ${channel}`))
    );
  };
}

// ==========================================
// TICKET ACTIONS (shared by buttons and prefix commands)
// ==========================================

function claimAction(ticket, tickets, userId) {
  if (ticket.claimedBy) {
    return { ok: false, text: `This ticket is already claimed by <@${ticket.claimedBy}>.` };
  }

  ticket.claimedBy = userId;
  saveTickets(tickets);

  return { ok: true, text: `<@${userId}> has claimed this ticket.` };
}

function unclaimAction(ticket, tickets, member) {
  if (!ticket.claimedBy) {
    return { ok: false, text: 'This ticket is not claimed.' };
  }

  if (ticket.claimedBy !== member.id && !isAdmin(member)) {
    return { ok: false, text: 'Only the person who claimed this ticket can unclaim it.' };
  }

  ticket.claimedBy = null;
  saveTickets(tickets);

  return { ok: true, text: `<@${member.id}> has unclaimed this ticket.` };
}

async function renameAction(channel, input) {
  const name = cleanName(input.replace(/\s+/g, '-'));
  await channel.setName(name);
  return `Ticket renamed to **${name}**.`;
}

// ==========================================
// MANAGING A TICKET (buttons)
// ==========================================

function withTicket(handler, { staffOnly = true } = {}) {
  return async (interaction) => {
    const tickets = loadTickets();
    const ticket = findByChannel(tickets, interaction.channelId);

    if (!ticket) return reply(interaction, 'This is not an active ticket.');

    const staff = canManage(interaction.member, ticket);
    const opener = ticket.openerId === interaction.user.id;

    if (staffOnly ? !staff : !(staff || opener)) {
      return reply(interaction, 'You do not have permission to do that.');
    }

    return handler(interaction, ticket, tickets);
  };
}

const claim = withTicket(async (interaction, ticket, tickets) => {
  const result = claimAction(ticket, tickets, interaction.user.id);

  return result.ok
    ? reply(interaction, result.text, { ephemeral: false })
    : reply(interaction, result.text);
});

const unclaim = withTicket(async (interaction, ticket, tickets) => {
  const result = unclaimAction(ticket, tickets, interaction.member);

  return result.ok
    ? reply(interaction, result.text, { ephemeral: false })
    : reply(interaction, result.text);
});

// Close asks for an optional reason first (the person who opened the ticket can close it too)
const closeButton = withTicket(
  async (interaction) => {
    const modal = new ModalBuilder()
      .setCustomId('ticket_close_modal')
      .setTitle('Close ticket')
      .addComponents(
        textInput('reason', 'Reason for closure (optional)', TextInputStyle.Paragraph, {
          required: false,
        })
      );

    return interaction.showModal(modal);
  },
  { staffOnly: false }
);

const closeModal = withTicket(
  async (interaction, ticket) => {
    const reason = interaction.fields.getTextInputValue('reason').trim();

    await reply(interaction, 'Saving the transcript and closing this ticket...', {
      ephemeral: false,
    });

    return closeTicket(interaction, ticket, reason);
  },
  { staffOnly: false }
);

const renameButton = withTicket(async (interaction) => {
  const modal = new ModalBuilder()
    .setCustomId('ticket_rename_modal')
    .setTitle('Rename ticket')
    .addComponents(textInput('name', 'New channel name', TextInputStyle.Short, { max: 50 }));

  return interaction.showModal(modal);
});

const renameModal = withTicket(async (interaction) => {
  const text = await renameAction(
    interaction.channel,
    interaction.fields.getTextInputValue('name')
  );

  return reply(interaction, text);
});

// ==========================================
// PREFIX COMMANDS (>claim, >unclaim, >close, >rename, >ticketreply)
// ==========================================

// Finds the open ticket for the channel the command was used in
function ticketHere(message) {
  const tickets = loadTickets();
  return { tickets, ticket: findByChannel(tickets, message.channel.id) };
}

async function pClaim(message) {
  const { tickets, ticket } = ticketHere(message);

  if (!ticket) return msgReply(message, 'This is not an active ticket.');
  if (!canManage(message.member, ticket)) {
    return msgReply(message, 'You do not have permission to do that.');
  }

  return msgReply(message, claimAction(ticket, tickets, message.author.id).text);
}

async function pUnclaim(message) {
  const { tickets, ticket } = ticketHere(message);

  if (!ticket) return msgReply(message, 'This is not an active ticket.');
  if (!canManage(message.member, ticket)) {
    return msgReply(message, 'You do not have permission to do that.');
  }

  return msgReply(message, unclaimAction(ticket, tickets, message.member).text);
}

// >close [reason]  (staff or the person who opened the ticket)
async function pClose(message, args, rest) {
  const { ticket } = ticketHere(message);

  if (!ticket) return msgReply(message, 'This is not an active ticket.');

  const allowed =
    canManage(message.member, ticket) || ticket.openerId === message.author.id;

  if (!allowed) return msgReply(message, 'You do not have permission to do that.');

  await msgReply(message, 'Saving the transcript and closing this ticket...');

  return closeTicket(ctxFromMessage(message), ticket, rest);
}

// >rename <new name>
async function pRename(message, args, rest) {
  const { ticket } = ticketHere(message);

  if (!ticket) return msgReply(message, 'This is not an active ticket.');
  if (!canManage(message.member, ticket)) {
    return msgReply(message, 'You do not have permission to do that.');
  }
  if (!rest) return msgReply(message, 'Usage: `>rename <new name>`');

  return msgReply(message, await renameAction(message.channel, rest));
}

// Finds an open ticket by channel id, channel mention, channel name or ticket ID (e.g. GEN-7K2QX9)
function resolveTicket(guild, tickets, ref) {
  const clean = ref.replace(/[<#>]/g, '');
  const lower = clean.toLowerCase();

  return (
    Object.values(tickets).find(
      (t) =>
        t.status === 'open' &&
        (t.channelId === clean ||
          t.id.toLowerCase() === lower ||
          guild.channels.cache.get(t.channelId)?.name === lower)
    ) ?? null
  );
}

// Finds any text channel by mention, channel ID or exact name
function resolveChannel(guild, ref) {
  const clean = ref.replace(/[<#>]/g, '');

  if (/^\d{17,20}$/.test(clean)) {
    return guild.channels.cache.get(clean) ?? null;
  }

  return (
    guild.channels.cache.find(
      (c) => c.isTextBased() && c.name === clean.toLowerCase()
    ) ?? null
  );
}

// >ticketreply <ticket ID, or any channel id/name> <text> <yes|no>
async function pTicketReply(message, args, rest) {
  const usage =
    'Usage: `>ticketreply <ticket ID or channel> <text> <yes|no>`\n' +
    'The last value is whether the reply is sent as a container.';

  const match = rest.match(/^(\S+)\s+([\s\S]+?)\s+(yes|no)$/i);
  if (!match) return msgReply(message, usage);

  const [, ref, text, asContainer] = match;

  const ticket = resolveTicket(message.guild, loadTickets(), ref);
  let channel;

  if (ticket) {
    if (!canManage(message.member, ticket)) {
      return msgReply(message, 'You do not have permission to reply in that ticket.');
    }

    channel = message.guild.channels.cache.get(ticket.channelId);

    if (!channel) {
      return msgReply(message, 'That ticket channel no longer exists.');
    }
  } else {
    // Not a ticket: any text channel, for staff and admins only
    if (!isAdmin(message.member) && !isStaff(message.member)) {
      return msgReply(message, `I could not find an open ticket matching \`${ref}\`.`);
    }

    channel = resolveChannel(message.guild, ref);

    if (!channel || !channel.isTextBased()) {
      return msgReply(message, `I could not find a ticket or text channel matching \`${ref}\`.`);
    }
  }

  const botPerms = channel.permissionsFor(message.guild.members.me);

  if (!botPerms?.has('ViewChannel') || !botPerms.has('SendMessages')) {
    return msgReply(message, `I cannot send messages in ${channel}.`);
  }

  if (asContainer.toLowerCase() === 'yes') {
    await channel.send(
      payload(notice(text), { allowedMentions: { parse: ['users'] } })
    );
  } else {
    await channel.send({
      content: text,
      allowedMentions: { parse: ['users'] },
    });
  }

  // Used inside the target channel itself: just remove the command so the reply stands alone
  if (channel.id === message.channel.id) {
    return message.delete().catch(() => null);
  }

  return msgReply(message, `Reply sent to ${channel}.`);
}

// >supportpanel
async function pSupportPanel(message) {
  if (!isAdmin(message.member)) {
    return msgReply(message, 'You need Administrator permission to use this command.');
  }

  const row = new ActionRowBuilder().addComponents(
    Object.entries(types).map(([key, t]) =>
      new ButtonBuilder()
        .setCustomId(`ticket_open_${key}`)
        .setLabel(t.label)
        .setStyle(ButtonStyle.Secondary)
    )
  );

  await message.channel.send({
    components: [
      card({
        top: config.banners.support,
        text: '# Support\n> Use the support tickets below to get help from our staff team!',
        rows: [row],
      }),
    ],
    flags: V2,
  });

  return msgReply(message, 'Support panel sent.');
}

// ==========================================
// EXPORTS
// ==========================================

const buttons = {
  ticket_claim: claim,
  ticket_unclaim: unclaim,
  ticket_close: closeButton,
  ticket_rename: renameButton,
};

const modals = {
  ticket_close_modal: closeModal,
  ticket_rename_modal: renameModal,
};

for (const key of Object.keys(types)) {
  buttons[`ticket_open_${key}`] = openModal(key);
  modals[`ticket_modal_${key}`] = createTicket(key);
}

module.exports = {
  prefixCommands: {
    supportpanel: pSupportPanel,
    claim: pClaim,
    unclaim: pUnclaim,
    close: pClose,
    rename: pRename,
    ticketreply: pTicketReply,
  },

  buttons,
  modals,
};