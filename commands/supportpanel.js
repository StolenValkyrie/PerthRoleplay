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

const ai = require('../lib/ai');
const desk = require('../lib/desk');

const isOwner = (id) => id === config.ownerId;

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
    if (desk.isLocked() && !isOwner(interaction.user.id)) return reply(interaction, desk.lockMessage());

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
      } else if (t.openerId === interaction.user.id && t.type !== 'giveaway' && !isOwner(interaction.user.id)) {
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
    // Catches forms that were already open when tickets got locked
    if (desk.isLocked() && !isOwner(interaction.user.id)) return reply(interaction, desk.lockMessage());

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

    // No ping line and no separators on the opened panel
    const text =
      `# ${type.label} Assistance\n` +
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
          separators: false,
        }),
      ],
      flags: V2,
      allowedMentions: { parse: [] },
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

    const created = await interaction.editReply(
      editPayload(notice(`Your ticket has been created: ${channel}`))
    );

    if (ai.isOptedOut(user.id)) {
      // Opted out of the AI: mark the ticket and ping staff straight away instead.
      // The panel stays the normal one and the transcript is still saved when it closes.
      const fresh = loadTickets();

      if (fresh[id]) {
        fresh[id].aiOptOut = true;
        saveTickets(fresh);
      }

      const pings = type.roleIds.map((roleId) => `<@&${roleId}>`).join(' ');

      await channel.send(
        payload(
          notice(
            `${pings ? `${pings} ` : ''}<@${user.id}> has opted out of AI responses and needs a staff member.`
          ),
          { allowedMentions: { roles: type.roleIds } }
        )
      );
    } else if (!config.ai.paused && ai.isEnabled(key)) {
      // The AI answers in its own message under the panel. It runs in the background
      // so the opener gets their ticket link straight away.
      ai.postResponse(channel, id).catch((error) =>
        console.error('[ai] Could not post the first response:', error)
      );
    }

    return created;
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

  if (ticket.claimedBy !== member.id && !isAdmin(member) && !isOwner(member.id)) {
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

    const staff = isOwner(interaction.user.id) || canManage(interaction.member, ticket);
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
  if (!isOwner(message.author.id) && !canManage(message.member, ticket)) {
    return msgReply(message, 'You do not have permission to do that.');
  }

  return msgReply(message, claimAction(ticket, tickets, message.author.id).text);
}

async function pUnclaim(message) {
  const { tickets, ticket } = ticketHere(message);

  if (!ticket) return msgReply(message, 'This is not an active ticket.');
  if (!isOwner(message.author.id) && !canManage(message.member, ticket)) {
    return msgReply(message, 'You do not have permission to do that.');
  }

  return msgReply(message, unclaimAction(ticket, tickets, message.member).text);
}

// >close [reason]  (staff or the person who opened the ticket)
async function pClose(message, args, rest) {
  const { ticket } = ticketHere(message);

  if (!ticket) return msgReply(message, 'This is not an active ticket.');

  const allowed =
    isOwner(message.author.id) || canManage(message.member, ticket) || ticket.openerId === message.author.id;

  if (!allowed) return msgReply(message, 'You do not have permission to do that.');

  await msgReply(message, 'Saving the transcript and closing this ticket...');

  return closeTicket(ctxFromMessage(message), ticket, rest);
}

// >rename <new name>
async function pRename(message, args, rest) {
  const { ticket } = ticketHere(message);

  if (!ticket) return msgReply(message, 'This is not an active ticket.');
  if (!isOwner(message.author.id) && !canManage(message.member, ticket)) {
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

// >ticketreply <ticket channel id or name> <text> <container yes or no>
async function pTicketReply(message, args, rest) {
  const usage =
    'Usage: `>ticketreply <ticket channel id or name> <text> <yes|no>`\n' +
    'The last value is whether the reply is sent as a container.';

  const match = rest.match(/^(\S+)\s+([\s\S]+?)\s+(yes|no)$/i);
  if (!match) return msgReply(message, usage);

  const [, ref, text, asContainer] = match;

  const ticket = resolveTicket(message.guild, loadTickets(), ref);

  if (!ticket) {
    return msgReply(message, `I could not find an open ticket matching \`${ref}\`.`);
  }

  if (!isOwner(message.author.id) && !canManage(message.member, ticket)) {
    return msgReply(message, 'You do not have permission to reply in that ticket.');
  }

  const channel = message.guild.channels.cache.get(ticket.channelId);

  if (!channel) {
    return msgReply(message, 'That ticket channel no longer exists.');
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

  // Used inside the ticket itself: just remove the command so the reply stands on its own
  if (channel.id === message.channel.id) {
    return message.delete().catch(() => null);
  }

  return msgReply(message, `Reply sent to ${channel}.`);
}

// Ticket buttons are greyed out while tickets are locked
function panelComponents() {
  const row = new ActionRowBuilder().addComponents(
    Object.entries(types).map(([key, t]) =>
      new ButtonBuilder()
        .setCustomId(`ticket_open_${key}`)
        .setLabel(t.label)
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(desk.isLocked())
    )
  );

  const optRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('ticket_ai_optout').setLabel('Opt Out of AI').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId('ticket_ai_optin').setLabel('Opt Back In').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('ticket_disclaimers').setLabel('Disclaimers').setStyle(ButtonStyle.Secondary)
  );

  return [
      card({
        top: config.banners.support,
        text: '# Support\n> Use the support tickets below to get help from our staff team!',
        rows: [row],
      }),
      card({
        text: config.ai.paused
          ? '### AI Assistance\nThe AI assistant is paused for now.'
          : config.tickets.optOutText || DEFAULT_OPT_OUT_TEXT,
        rows: [optRow],
        footer: false,
      }),
    ];
}

// Looks for panels sent before they were being saved (last 50 messages of each channel)
async function findOldPanels(client) {
  const found = [];

  for (const guild of client.guilds.cache.values()) {
    for (const channel of guild.channels.cache.values()) {
      if (!channel.isTextBased?.() || !channel.messages) continue;

      // Channels the bot cannot read are skipped
      const messages = await channel.messages.fetch({ limit: 50 }).catch(() => null);

      for (const msg of messages?.values() ?? []) {
        if (msg.author.id !== client.user.id) continue;
        if (!JSON.stringify(msg.components).includes('ticket_open_')) continue;

        found.push({ channelId: channel.id, messageId: msg.id });
      }
    }
  }

  const known = new Set(desk.panels().map((p) => p.messageId));
  desk.setPanels([...desk.panels(), ...found.filter((p) => !known.has(p.messageId))]);
  desk.setScanned();
}

// Redraws every saved panel. Returns how many were updated.
async function refreshPanels(client) {
  if (!desk.scanned()) await findOldPanels(client);

  const keep = [];
  let updated = 0;

  for (const panel of desk.panels()) {
    try {
      const channel = await client.channels.fetch(panel.channelId);
      const msg = await channel.messages.fetch(panel.messageId);
      await msg.edit({ components: panelComponents(), flags: V2 });
      updated++;
      keep.push(panel);
    } catch (error) {
      // 10003 = channel deleted, 10008 = message deleted: forget those
      if (error.code !== 10003 && error.code !== 10008) {
        console.error('[tickets] Could not update a support panel:', error);
        keep.push(panel);
      }
    }
  }

  desk.setPanels(keep);
  return updated;
}

// >supportpanel
async function pSupportPanel(message) {
  if (!isOwner(message.author.id) && !isAdmin(message.member)) {
    return msgReply(message, 'You need Administrator permission to use this command.');
  }

  const sent = await message.channel.send({ components: panelComponents(), flags: V2 });

  // Remember this panel so lock and unlock can update it
  desk.setPanels([...desk.panels(), { channelId: sent.channelId, messageId: sent.id }]);

  return msgReply(message, 'Support panel sent.');
}

// ==========================================
// AI OPT-OUT AND DISCLAIMERS (buttons on the support panel)
// ==========================================

const DEFAULT_OPT_OUT_TEXT =
  '### AI Assistance\n' +
  'Tickets get a first reply from an AI assistant. Prefer staff? Opt out below and staff will be pinged as soon as you open a ticket.';

const DEFAULT_DISCLAIMER =
  '# Ticket Disclaimers\n' +
  'By opening a ticket you agree that:\n' +
  '- Ticket events are logged and tickets can be looked up by staff.\n' +
  '- Everything said in the ticket is saved as a transcript when it closes.\n' +
  '- An AI assistant may give the first reply. It can be wrong and is not staff.\n' +
  '- Spam pinging staff can lead to closure.';

const optOut = (interaction) => {
  ai.setOptOut(interaction.user.id, true);

  return reply(
    interaction,
    'You have opted out of AI responses. Tickets you open will have a normal panel and staff will be pinged straight away. ' +
      'Ticket logging and saved transcripts still apply. You can opt back in at any time.'
  );
};

const optIn = (interaction) => {
  ai.setOptOut(interaction.user.id, false);

  return reply(interaction, 'You have opted back in. Tickets you open will get an AI first reply again.');
};

const disclaimers = (interaction) =>
  reply(interaction, config.tickets.disclaimerText || DEFAULT_DISCLAIMER);

// ==========================================
// EXPORTS
// ==========================================

const buttons = {
  ticket_claim: claim,
  ticket_unclaim: unclaim,
  ticket_close: closeButton,
  ticket_rename: renameButton,
  ticket_ai_optout: optOut,
  ticket_ai_optin: optIn,
  ticket_disclaimers: disclaimers,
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
  refreshPanels,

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