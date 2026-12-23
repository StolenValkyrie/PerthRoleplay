const fs = require('fs');
const path = require('path');
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  PermissionFlagsBits,
  SectionBuilder,
  SlashCommandBuilder,
  TextDisplayBuilder,
} = require('discord.js');

const config = require('../config');
const { isAdmin, reply, msgReply, randomId } = require('../lib/helpers');
const { loadTickets, saveTickets, findByChannel } = require('../lib/tickets');

const V2 = MessageFlags.IsComponentsV2;
const cfg = config.giveaway ?? {};

const MAX_WINNERS = 25;
const MAX_DURATION = 10 * 365 * 86_400_000; // 10 years
const MAX_PRIZE_LENGTH = 200;

// ==========================================
// STORAGE (data/giveaways.json)
// ==========================================

const FILE = path.join(__dirname, '..', 'data', 'giveaways.json');
let db = null;

function load() {
  if (db) return db;
  try {
    db = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch {
    db = {};
  }
  return db;
}

function save() {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(db, null, 2));
}

// ==========================================
// HELPERS
// ==========================================

const UNITS = { s: 1e3, m: 6e4, h: 36e5, d: 864e5, w: 6048e5, mo: 2592e6, y: 31536e6 };

// Accepts things like 5s, 90m, 2h, 1d12h, 2w, 3mo, 1y, 1h30m (1 second up to 10 years)
function parseDuration(text) {
  const clean = String(text ?? '').toLowerCase().replace(/\s+/g, '');
  if (!clean) return null;

  const re = /(\d+)(mo|y|w|d|h|m|s)/g;
  let total = 0;
  let matched = '';
  let m;

  while ((m = re.exec(clean))) {
    total += Number(m[1]) * UNITS[m[2]];
    matched += m[0];
  }

  if (!matched || matched !== clean) return null;
  if (total < 1000 || total > MAX_DURATION) return null;
  return total;
}

function fmtDuration(ms) {
  const units = [
    ['year', UNITS.y],
    ['month', UNITS.mo],
    ['week', UNITS.w],
    ['day', UNITS.d],
    ['hour', UNITS.h],
    ['minute', UNITS.m],
    ['second', UNITS.s],
  ];

  const parts = [];

  for (const [name, size] of units) {
    const q = Math.floor(ms / size);
    if (q) {
      parts.push(`${q} ${name}${q > 1 ? 's' : ''}`);
      ms -= q * size;
    }
  }

  return parts.join(' ') || '0 seconds';
}

const idsIn = (text) => [...String(text ?? '').matchAll(/\d{15,22}/g)].map((m) => m[0]);

function isManager(member) {
  if (!member) return false;
  if (isAdmin(member)) return true;
  const roles = [...(cfg.managerRoleIds ?? []), ...(config.staffRoleIds ?? [])];
  return roles.some((id) => member.roles.cache.has(id));
}

function staffRoles() {
  const ids = cfg.claimRoleIds?.length
    ? cfg.claimRoleIds
    : config.tickets?.types?.general?.roleIds ?? [];
  return ids.filter(Boolean);
}

function gallery(url) {
  return new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(url));
}

// One container: banner, text, button, footer. No separators.
function box(text, row) {
  const c = new ContainerBuilder();

  if (config.banners?.giveaway) c.addMediaGalleryComponents(gallery(config.banners.giveaway));

  c.addTextDisplayComponents(new TextDisplayBuilder().setContent(text));

  if (row) c.addActionRowComponents(row);

  if (config.footerImage) c.addMediaGalleryComponents(gallery(config.footerImage));

  return c;
}

const link = (g) => `https://discord.com/channels/${g.guildId}/${g.channelId}/${g.id}`;

// ==========================================
// REQUIREMENTS
// ==========================================

function requirementLines(g) {
  const r = g.requirements ?? {};
  const lines = [];

  for (const id of r.roleIds ?? []) lines.push(`Must have <@&${id}>`);
  for (const id of r.blockedRoleIds ?? []) lines.push(`Must not have <@&${id}>`);
  if (r.minAccountAge) lines.push(`Discord account at least ${fmtDuration(r.minAccountAge)} old`);
  if (r.minServerAge) lines.push(`In the server for at least ${fmtDuration(r.minServerAge)}`);
  if (r.note) lines.push(r.note);

  return lines;
}

function bonusLines(g) {
  return (g.requirements?.bonus ?? []).map((b) => `<@&${b.roleId}>: +${b.entries} extra ${b.entries === 1 ? 'entry' : 'entries'}`);
}

// Returns a list of reasons the member can't enter (empty = they can)
function checkRequirements(member, g) {
  const r = g.requirements ?? {};
  const failed = [];

  for (const id of r.roleIds ?? []) {
    if (!member.roles.cache.has(id)) failed.push(`You need the <@&${id}> role.`);
  }

  for (const id of r.blockedRoleIds ?? []) {
    if (member.roles.cache.has(id)) failed.push(`You cannot enter while you have the <@&${id}> role.`);
  }

  if (r.minAccountAge && Date.now() - member.user.createdTimestamp < r.minAccountAge) {
    failed.push(`Your Discord account must be at least ${fmtDuration(r.minAccountAge)} old.`);
  }

  if (r.minServerAge && Date.now() - (member.joinedTimestamp ?? Date.now()) < r.minServerAge) {
    failed.push(`You must be in the server for at least ${fmtDuration(r.minServerAge)}.`);
  }

  return failed;
}

function entryWeight(member, g) {
  let weight = 1;

  for (const b of g.requirements?.bonus ?? []) {
    if (member.roles.cache.has(b.roleId)) weight += b.entries;
  }

  return weight;
}

// ==========================================
// VIEWS
// ==========================================

function activeView(g) {
  const ts = Math.floor(g.endsAt / 1000);

  const lines = [
    `# Giveaway: ${g.prize}`,
    `-# Prize: ${g.prize}`,
    `-# Hosted by: <@${g.hostId}>`,
    '',
    'Press the button below to enter!',
    '',
    `**Winners:** ${g.winners}`,
    `**Ends:** <t:${ts}:R> (<t:${ts}:f>)`,
  ];

  const req = requirementLines(g);
  if (req.length) lines.push('', '**Requirements**', ...req.map((l) => `- ${l}`));

  const bonus = bonusLines(g);
  if (bonus.length) lines.push('', '**Bonus Entries**', ...bonus.map((l) => `- ${l}`));

  const button = new ButtonBuilder()
    .setCustomId(`giveaway_enter:${g.id}`)
    .setLabel(`Enter (${g.entries.length})`)
    .setStyle(ButtonStyle.Primary);

  if (cfg.buttonEmoji) button.setEmoji(cfg.buttonEmoji);

  return box(lines.join('\n'), new ActionRowBuilder().addComponents(button, entrantsButton(g)));
}

// "View Entrants" button, shown on the running giveaway and on the ended one
function entrantsButton(g) {
  return new ButtonBuilder()
    .setCustomId(`giveaway_entrants:${g.id}`)
    .setLabel('View Entrants')
    .setStyle(ButtonStyle.Secondary);
}

// The extra container below the giveaway that pings the giveaway role
function pingView() {
  if (!cfg.pingRoleId) return null;

  return new ContainerBuilder().addTextDisplayComponents(
    new TextDisplayBuilder().setContent(`<@&${cfg.pingRoleId}> A new giveaway has started!`)
  );
}

// Use this on every edit of the giveaway message. Editing with "no mentions allowed" made the
// role mention stop showing after the first entry. Allowing the same role again keeps it showing,
// and Discord does not ping a second time for a mention that was already in the message.
const pingMentions = () => (cfg.pingRoleId ? { roles: [cfg.pingRoleId] } : { parse: [] });

function activeComponents(g) {
  const ping = pingView();
  return ping ? [activeView(g), ping] : [activeView(g)];
}

function endedView(g) {
  const cancelled = g.status === 'cancelled';
  const winners = g.winnerIds.length
    ? g.winnerIds.map((id) => `<@${id}>`).join(', ')
    : 'No valid entries';

  const text =
    `# Giveaway ${cancelled ? 'Cancelled' : 'Ended'}: ${g.prize}\n` +
    `-# Prize: ${g.prize}\n` +
    `-# Hosted by: <@${g.hostId}>\n\n` +
    (cancelled ? 'This giveaway was cancelled.\n\n' : `**Winners:** ${winners}\n`) +
    `**Entries:** ${g.entries.length}`;

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('giveaway_closed')
      .setLabel(cancelled ? 'Cancelled' : 'Giveaway Ended')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(true),
    entrantsButton(g)
  );

  return box(text, row);
}

function claimView(g, guildName, claimedChannelId) {
  const text = claimedChannelId
    ? `# Claim Ticket Opened\n-# Prize: ${g.prize}\n\nYour claim for **${g.prize}** is open in <#${claimedChannelId}>.`
    : `# You Won!\n-# Prize: ${g.prize}\n-# Hosted by: <@${g.hostId}>\n\nYou won **${g.prize}** in **${guildName}**!\n\nPress **Claim Prize** below and a staff member will help you.`;

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`giveaway_claim:${g.id}`)
      .setLabel(claimedChannelId ? 'Prize Claimed' : 'Claim Prize')
      .setStyle(ButtonStyle.Success)
      .setDisabled(Boolean(claimedChannelId))
  );

  return box(text, row);
}

// ==========================================
// LOGGING
// ==========================================

async function log(client, text) {
  if (!cfg.logChannelId) return;

  try {
    const channel = await client.channels.fetch(cfg.logChannelId);
    const c = new ContainerBuilder().addTextDisplayComponents(
      new TextDisplayBuilder().setContent(text)
    );

    await channel.send({ components: [c], flags: V2, allowedMentions: { parse: [] } });
  } catch (error) {
    console.error('[giveaway] Could not send log:', error);
  }
}

// ==========================================
// CORE
// ==========================================

async function getMessage(client, g) {
  const channel = await client.channels.fetch(g.channelId).catch(() => null);
  if (!channel) return { channel: null, message: null };
  const message = await channel.messages.fetch(g.id).catch(() => null);
  return { channel, message };
}

// Weighted random pick (bonus entries make someone more likely), skipping people who left the server
async function pickWinners(guild, g, count, exclude = []) {
  const pool = g.entries
    .filter((id) => !exclude.includes(id))
    .map((id) => ({ id, weight: g.weights?.[id] ?? 1 }));

  const winners = [];

  while (winners.length < count && pool.length) {
    const total = pool.reduce((sum, p) => sum + p.weight, 0);
    let roll = Math.random() * total;
    let i = 0;

    for (; i < pool.length - 1; i++) {
      roll -= pool[i].weight;
      if (roll < 0) break;
    }

    const [pick] = pool.splice(i, 1);

    if (await guild.members.fetch(pick.id).catch(() => null)) winners.push(pick.id);
  }

  return winners;
}

// DMs the winner. If their DMs are closed, the claim button is posted in the giveaway channel instead.
async function notifyWinners(client, g, guild, channel, winnerIds) {
  for (const id of winnerIds) {
    try {
      const user = await client.users.fetch(id);
      await user.send({ components: [claimView(g, guild.name)], flags: V2 });
    } catch {
      await channel
        ?.send({
          components: [claimView(g, guild.name)],
          flags: V2,
          allowedMentions: { users: [id] },
        })
        .catch(() => {});
    }
  }
}

async function finish(client, id) {
  const g = load()[id];
  if (!g || g.status !== 'active') return null;

  g.status = 'ended'; // set first so two timers can't end it twice

  const guild = await client.guilds.fetch(g.guildId).catch(() => null);
  if (!guild) {
    save();
    return null;
  }

  g.winnerIds = await pickWinners(guild, g, g.winners);
  save();

  const { channel, message } = await getMessage(client, g);

  // Replacing the components also removes the ping container
  await message?.edit({ components: [endedView(g)], allowedMentions: { parse: [] } }).catch(() => {});

  if (g.winnerIds.length) {
    await channel
      ?.send({
        content: `Congratulations ${g.winnerIds.map((w) => `<@${w}>`).join(', ')}! You won **${g.prize}**! Check your DMs to claim it.`,
        allowedMentions: { users: g.winnerIds },
        reply: message ? { messageReference: message.id, failIfNotExists: false } : undefined,
      })
      .catch(() => {});

    await notifyWinners(client, g, guild, channel, g.winnerIds);
  } else {
    await channel?.send(`No valid entries, so nobody won **${g.prize}**.`).catch(() => {});
  }

  await log(
    client,
    `# Giveaway Ended\n` +
      `**Prize:** ${g.prize}\n` +
      `**Host:** <@${g.hostId}>\n` +
      `**Entries:** ${g.entries.length}\n` +
      `**Winners:** ${g.winnerIds.length ? g.winnerIds.map((w) => `<@${w}> (${w})`).join(', ') : 'None'}\n` +
      `[Jump to giveaway](${link(g)})`
  );

  return g;
}

let timer = null;
let busy = false;

function startTimer(client) {
  if (timer) return;

  timer = setInterval(async () => {
    if (busy) return;
    busy = true;

    try {
      const now = Date.now();

      for (const g of Object.values(load())) {
        if (g.status === 'active' && g.endsAt <= now) {
          await finish(client, g.id).catch((error) => console.error('[giveaway] finish failed:', error));
        }
      }
    } finally {
      busy = false;
    }
  }, 1000);
}

// ==========================================
// BUTTONS
// ==========================================

async function onEnter(interaction) {
  startTimer(interaction.client);

  const g = load()[interaction.customId.split(':')[1]];

  if (!g || g.status !== 'active' || g.endsAt <= Date.now()) {
    return reply(interaction, 'This giveaway has ended.');
  }

  // Already in? Offer to leave instead of just saying no
  if (g.entries.includes(interaction.user.id)) {
    return interaction.reply(leavePrompt(g));
  }

  const member = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);

  if (!member) {
    return reply(interaction, 'I could not check your membership. Please try again.');
  }

  const failed = checkRequirements(member, g);

  if (failed.length) {
    return reply(interaction, `You do not meet the requirements:\n${failed.map((f) => `- ${f}`).join('\n')}`);
  }

  g.entries.push(interaction.user.id);

  const weight = entryWeight(member, g);
  if (weight > 1) {
    g.weights = g.weights ?? {};
    g.weights[interaction.user.id] = weight;
  }

  save();

  return interaction.update({ components: activeComponents(g), allowedMentions: pingMentions() });
}

// Small private message with no banner or footer
const plainContainer = (text) =>
  new ContainerBuilder().addTextDisplayComponents(new TextDisplayBuilder().setContent(text));

// "Do you want to leave?" with the Leave button as the accessory of a section
function leavePrompt(g) {
  const container = new ContainerBuilder().addSectionComponents(
    new SectionBuilder()
      .addTextDisplayComponents(
        new TextDisplayBuilder().setContent(`You are already entered in **${g.prize}**.\nDo you want to leave?`)
      )
      .setButtonAccessory(
        new ButtonBuilder()
          .setCustomId(`giveaway_leave:${g.id}`)
          .setLabel('Leave')
          .setStyle(ButtonStyle.Danger)
      )
  );

  return { components: [container], flags: V2 | MessageFlags.Ephemeral, allowedMentions: { parse: [] } };
}

async function onLeave(interaction) {
  startTimer(interaction.client);

  const g = load()[interaction.customId.split(':')[1]];
  const uid = interaction.user.id;
  const update = (text) =>
    interaction.update({ components: [plainContainer(text)], allowedMentions: { parse: [] } });

  if (!g || g.status !== 'active' || g.endsAt <= Date.now()) {
    return update('This giveaway has ended, so there is nothing to leave.');
  }

  if (!g.entries.includes(uid)) {
    return update('You are not entered in this giveaway.');
  }

  g.entries = g.entries.filter((id) => id !== uid);
  if (g.weights) delete g.weights[uid];
  save();

  await update(`You left **${g.prize}**. Press Enter on the giveaway if you change your mind.`);

  // Refresh the entry count on the giveaway message
  const { message } = await getMessage(interaction.client, g);
  await message?.edit({ components: activeComponents(g), allowedMentions: pingMentions() }).catch(() => {});
}

// ----- View Entrants -----

const ENTRANTS_PER_PAGE = 20;

function entrantsView(g, page) {
  const total = g.entries.length;
  const pages = Math.max(1, Math.ceil(total / ENTRANTS_PER_PAGE));
  const p = Math.min(Math.max(page, 0), pages - 1);
  const start = p * ENTRANTS_PER_PAGE;

  const lines = g.entries.slice(start, start + ENTRANTS_PER_PAGE).map((id, i) => {
    const weight = g.weights?.[id] ?? 1;
    return `${start + i + 1}. <@${id}>${weight > 1 ? ` (${weight} entries)` : ''}`;
  });

  const tickets = g.entries.reduce((sum, id) => sum + (g.weights?.[id] ?? 1), 0);

  const text =
    `# Entrants: ${g.prize}\n` +
    `**Entrants:** ${total}${tickets > total ? ` • **Total entries:** ${tickets}` : ''}\n\n` +
    (lines.length ? lines.join('\n') : 'Nobody has entered yet.') +
    (pages > 1 ? `\n\n-# Page ${p + 1} of ${pages}` : '');

  const container = plainContainer(text);

  if (pages > 1) {
    container.addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`giveaway_entrants:${g.id}:${p - 1}`)
          .setLabel('Previous')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(p === 0),
        new ButtonBuilder()
          .setCustomId(`giveaway_entrants:${g.id}:${p + 1}`)
          .setLabel('Next')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(p >= pages - 1)
      )
    );
  }

  return container;
}

async function onEntrants(interaction) {
  const [, id, pageText] = interaction.customId.split(':');
  const g = load()[id];

  if (!g) return reply(interaction, 'I could not find that giveaway.');

  const view = entrantsView(g, Number(pageText) || 0);

  // First press opens a private list; Previous / Next change that same private list
  if (pageText === undefined) {
    return interaction.reply({
      components: [view],
      flags: V2 | MessageFlags.Ephemeral,
      allowedMentions: { parse: [] },
    });
  }

  return interaction.update({ components: [view], allowedMentions: { parse: [] } });
}

async function onClaim(interaction) {
  const g = load()[interaction.customId.split(':')[1]];
  const uid = interaction.user.id;

  if (!g || !g.winnerIds.includes(uid)) {
    return reply(interaction, 'You are not a winner of this giveaway.');
  }

  // g.claims holds the ticket ID. If that ticket was closed, the winner can open a new one.
  if (g.claims[uid]) {
    const open = Object.values(loadTickets()).find((t) => t.id === g.claims[uid] && t.status === 'open');

    if (open) return reply(interaction, `Your claim ticket is already open: <#${open.channelId}>`);

    delete g.claims[uid];
  }

  await interaction.deferUpdate();

  const client = interaction.client;
  const guild = await client.guilds.fetch(g.guildId).catch(() => null);

  if (!guild) {
    return interaction.followUp({
      content: 'I could not find the server for this giveaway.',
      flags: MessageFlags.Ephemeral,
    });
  }

  const staff = staffRoles();
  const name = `claim-${interaction.user.username.toLowerCase().replace(/[^a-z0-9-]/g, '') || 'winner'}`;

  const allow = [
    PermissionFlagsBits.ViewChannel,
    PermissionFlagsBits.SendMessages,
    PermissionFlagsBits.ReadMessageHistory,
  ];

  let ticket;

  try {
    ticket = await guild.channels.create({
      name,
      type: ChannelType.GuildText,
      parent: config.tickets?.categoryId || undefined,
      topic: `Giveaway claim: ${g.prize} (${uid})`.slice(0, 1024),
      permissionOverwrites: [
        { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
        { id: uid, allow },
        { id: client.user.id, allow: [...allow, PermissionFlagsBits.ManageChannels] },
        ...staff.filter((id) => guild.roles.cache.has(id)).map((id) => ({ id, allow })),
      ],
    });
  } catch (error) {
    console.error('[giveaway] Could not create claim ticket:', error);
    return interaction.followUp({
      content: 'I could not open your claim ticket. Please contact a staff member.',
      flags: MessageFlags.Ephemeral,
    });
  }

  // Saved like any other ticket, so /ticket, >claim, >close, >rename, ticket lookup, transcripts and
  // the ticket log all work in it. roleIds lets the claim staff manage it.
  const tickets = loadTickets();
  const ticketId = randomId('CLM', tickets);

  tickets[ticketId] = {
    id: ticketId,
    type: 'giveaway',
    typeLabel: 'Giveaway Claim',
    roleIds: staff,
    giveawayId: g.id,
    channelId: ticket.id,
    openerId: uid,
    openerName: interaction.user.username,
    reason: `Giveaway prize: ${g.prize}`,
    openedAt: Math.floor(Date.now() / 1000),
    status: 'open',
    claimedBy: null,
    closedBy: null,
    closedAt: null,
    closeReason: null,
    transcriptSaved: false,
  };

  saveTickets(tickets);

  g.claims[uid] = ticketId;
  save();

  const ping = staff.map((id) => `<@&${id}>`).join(' ');

  await ticket
    .send({
      components: [
        new ContainerBuilder().addTextDisplayComponents(
          new TextDisplayBuilder().setContent(
            `# Giveaway Claim\n` +
              `-# Prize: ${g.prize}\n` +
              `-# Hosted by: <@${g.hostId}>\n\n` +
              `<@${uid}> won **${g.prize}**.\n` +
              `[Jump to giveaway](${link(g)})\n\n` +
              (ping ? `${ping} please help them claim their prize.` : 'A staff member will be with you shortly.')
          )
        ).addActionRowComponents(
          // Same buttons as a support ticket (their handlers work in any ticket)
          new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId('ticket_claim').setLabel('Claim').setStyle(ButtonStyle.Success),
            new ButtonBuilder().setCustomId('ticket_unclaim').setLabel('Unclaim').setStyle(ButtonStyle.Secondary),
            new ButtonBuilder().setCustomId('ticket_close').setLabel('Close').setStyle(ButtonStyle.Danger),
            new ButtonBuilder().setCustomId('ticket_rename').setLabel('Rename').setStyle(ButtonStyle.Secondary)
          )
        ),
      ],
      flags: V2,
      allowedMentions: { users: [uid], roles: staff },
    })
    .catch(() => {});

  await interaction.editReply({ components: [claimView(g, guild.name, ticket.id)] }).catch(() => {});

  await log(client, `# Prize Claim Opened\n<@${uid}> opened a claim for **${g.prize}**: ${ticket} (ticket \`${ticketId}\`)`);
}

// ==========================================
// COMMAND LOGIC (shared by slash and prefix)
// ==========================================

// ctx: { client, guild, user, sub, opts, respond }
async function handle(ctx) {
  const { client, guild, user, sub, opts, respond } = ctx;
  const data = load();

  if (sub === 'start') {
    const hostId = opts.hostId ?? user.id;

    if (!(await guild.members.fetch(hostId).catch(() => null))) {
      return respond('That host is not in this server.');
    }

    // Giveaways always go in the configured channel (falls back to the current channel if none is set)
    const target = cfg.channelId
      ? await client.channels.fetch(cfg.channelId).catch(() => null)
      : ctx.channel;

    if (!target || !target.isTextBased()) {
      return respond('I could not find the giveaway channel. Check `giveaway.channelId` in the config.');
    }

    const g = {
      id: null,
      guildId: guild.id,
      channelId: target.id,
      hostId,
      prize: opts.prize,
      winners: opts.winners,
      endsAt: Date.now() + opts.duration,
      requirements: opts.requirements,
      entries: [],
      weights: {},
      winnerIds: [],
      claims: {},
      status: 'active',
    };

    let sent;

    try {
      sent = await target.send({
        components: activeComponents(g),
        flags: V2,
        // Only the giveaway role is pinged. The host and role mentions in the text are display only.
        allowedMentions: cfg.pingRoleId ? { roles: [cfg.pingRoleId] } : { parse: [] },
      });
    } catch (error) {
      console.error('[giveaway] Could not post giveaway:', error);
      return respond('I could not post in the giveaway channel. Check that I can view and send messages there.');
    }

    g.id = sent.id;
    data[g.id] = g;
    save();

    // FIX: the Enter button was built before the message existed, so it carried the ID "null"
    // and every click said the giveaway had ended. Now that the real message ID is known,
    // rebuild the message so the button points at the right giveaway.
    try {
      await sent.edit({ components: activeComponents(g), allowedMentions: pingMentions() });
    } catch (error) {
      console.error('[giveaway] Could not finish setting up the giveaway message:', error);

      delete data[g.id];
      save();
      await sent.delete().catch(() => {});

      return respond('I posted the giveaway but could not finish setting it up, so I removed it. Please try again.');
    }

    await log(
      client,
      `# Giveaway Started\n` +
        `**Prize:** ${g.prize}\n` +
        `**Winners:** ${g.winners}\n` +
        `**Host:** <@${g.hostId}>\n` +
        (hostId !== user.id ? `**Started by:** <@${user.id}>\n` : '') +
        `[Jump to giveaway](${link(g)})`
    );

    return respond(`Giveaway started in <#${target.id}>: ${link(g)}`);
  }

  if (sub === 'list') {
    const active = Object.values(data).filter((g) => g.guildId === guild.id && g.status === 'active');

    if (!active.length) return respond('There are no active giveaways.');

    return respond(
      active
        .map(
          (g) =>
            `**${g.prize}**: ${g.entries.length} entries, ends <t:${Math.floor(g.endsAt / 1000)}:R> (\`${g.id}\`)`
        )
        .join('\n')
    );
  }

  // end, reroll, cancel
  const g = data[opts.id];

  if (!g || g.guildId !== guild.id) {
    return respond('I could not find a giveaway with that message ID. Use the list command to see active ones.');
  }

  if (sub === 'end') {
    if (g.status !== 'active') return respond('That giveaway has already finished.');
    await finish(client, g.id);
    return respond('Giveaway ended.');
  }

  if (sub === 'cancel') {
    if (g.status !== 'active') return respond('That giveaway has already finished.');

    g.status = 'cancelled';
    save();

    const { message: original } = await getMessage(client, g);
    await original?.edit({ components: [endedView(g)], allowedMentions: { parse: [] } }).catch(() => {});

    await log(client, `# Giveaway Cancelled\n**Prize:** ${g.prize}\nCancelled by <@${user.id}>`);

    return respond('Giveaway cancelled.');
  }

  // reroll
  if (g.status !== 'ended') return respond('You can only reroll a giveaway that has ended.');

  const count = Math.min(Math.max(opts.count || 1, 1), MAX_WINNERS);
  const fresh = await pickWinners(guild, g, count, g.winnerIds);

  if (!fresh.length) return respond('There are no other valid entries to reroll.');

  g.winnerIds.push(...fresh);
  save();

  const { channel, message: original } = await getMessage(client, g);

  await original?.edit({ components: [endedView(g)], allowedMentions: { parse: [] } }).catch(() => {});

  await channel
    ?.send({
      content: `New winner${fresh.length > 1 ? 's' : ''} for **${g.prize}**: ${fresh.map((w) => `<@${w}>`).join(', ')}! Check your DMs to claim it.`,
      allowedMentions: { users: fresh },
    })
    .catch(() => {});

  await notifyWinners(client, g, guild, channel, fresh);

  await log(
    client,
    `# Giveaway Rerolled\n**Prize:** ${g.prize}\n**New winners:** ${fresh.map((w) => `<@${w}> (${w})`).join(', ')}\nRerolled by <@${user.id}>`
  );

  return respond('Rerolled.');
}

// ==========================================
// PREFIX COMMAND
// ==========================================

const HELP =
  '**Giveaway commands**\n' +
  '`>giveaway start <time> <winners> <prize> [options]`\n' +
  '`>giveaway end <message id>`\n' +
  '`>giveaway reroll <message id> [count]`\n' +
  '`>giveaway cancel <message id>`\n' +
  '`>giveaway list`\n\n' +
  '**Time:** `30s`, `10m`, `2h`, `1d12h`, `2w`, `3mo`, `1y` (1 second to 10 years)\n' +
  '**Options** (put them after the prize):\n' +
  '`--host @user` who is hosting (defaults to you)\n' +
  '`--role @role @role2` must have all of these roles\n' +
  '`--blocked @role` cannot enter with this role\n' +
  '`--account-age 7d` Discord account must be this old\n' +
  '`--server-age 3d` must have been in the server this long\n' +
  '`--bonus @role:3` this role gets 3 extra entries (can be used more than once)\n' +
  '`--note text` extra requirement shown on the giveaway (not enforced)\n\n' +
  'Example: `>giveaway start 1d 2 Nitro --host @someone --role @Member --account-age 30d`';

function parsePrefixStart(args) {
  const duration = parseDuration(args[0]);

  if (!duration) {
    return { error: 'Invalid duration. Use something like `30s`, `10m`, `2h`, `1d12h`, `2w`, `3mo` or `1y` (1 second to 10 years).' };
  }

  const winners = Number(args[1]);

  if (!Number.isInteger(winners) || winners < 1 || winners > MAX_WINNERS) {
    return { error: `Winners must be a number from 1 to ${MAX_WINNERS}.` };
  }

  const rest = args.slice(2);
  const flagAt = rest.findIndex((t) => t.startsWith('--'));
  const prize = (flagAt === -1 ? rest : rest.slice(0, flagAt)).join(' ');

  if (!prize) return { error: 'You need to give a prize.' };
  if (prize.length > MAX_PRIZE_LENGTH) return { error: `The prize can be at most ${MAX_PRIZE_LENGTH} characters.` };

  // Group the tokens after each --flag
  const flags = [];

  if (flagAt !== -1) {
    let current = null;

    for (const token of rest.slice(flagAt)) {
      if (token.startsWith('--')) {
        current = { name: token.slice(2).toLowerCase(), parts: [] };
        flags.push(current);
      } else {
        current.parts.push(token);
      }
    }
  }

  const requirements = { roleIds: [], blockedRoleIds: [], minAccountAge: 0, minServerAge: 0, bonus: [], note: '' };
  let hostId = null;

  for (const flag of flags) {
    const value = flag.parts.join(' ');

    switch (flag.name) {
      case 'host': {
        hostId = idsIn(value)[0];
        if (!hostId) return { error: 'Use `--host @user` (mention them or paste their ID).' };
        break;
      }

      case 'role': {
        const ids = idsIn(value);
        if (!ids.length) return { error: 'Use `--role @role` (mention the role or paste its ID).' };
        requirements.roleIds.push(...ids);
        break;
      }

      case 'blocked': {
        const ids = idsIn(value);
        if (!ids.length) return { error: 'Use `--blocked @role` (mention the role or paste its ID).' };
        requirements.blockedRoleIds.push(...ids);
        break;
      }

      case 'account-age': {
        const ms = parseDuration(value);
        if (!ms) return { error: 'Invalid `--account-age`. Use something like `7d` or `2w`.' };
        requirements.minAccountAge = ms;
        break;
      }

      case 'server-age': {
        const ms = parseDuration(value);
        if (!ms) return { error: 'Invalid `--server-age`. Use something like `3d` or `1w`.' };
        requirements.minServerAge = ms;
        break;
      }

      case 'bonus': {
        const pairs = [...value.matchAll(/(\d{15,22})>?[\s:=x]+(\d{1,3})(?!\d)/g)];
        if (!pairs.length) return { error: 'Use `--bonus @role:3` (the role, then how many extra entries).' };
        for (const p of pairs) {
          const entries = Number(p[2]);
          if (entries < 1 || entries > 100) return { error: 'Bonus entries must be from 1 to 100.' };
          requirements.bonus.push({ roleId: p[1], entries });
        }
        break;
      }

      case 'note': {
        if (!value) return { error: 'Use `--note some text`.' };
        requirements.note = value.slice(0, 300);
        break;
      }

      default:
        return { error: `Unknown option \`--${flag.name}\`.\n\n${HELP}` };
    }
  }

  return { opts: { duration, winners, prize, hostId, requirements } };
}

async function giveawayPrefix(message) {
  startTimer(message.client);

  if (!message.guild) return;

  if (!isManager(message.member)) {
    return msgReply(message, 'You do not have permission to manage giveaways.');
  }

  const args = message.content.slice(config.prefix.length).trim().split(/\s+/).slice(1);
  const sub = (args.shift() ?? '').toLowerCase();

  let opts = {};

  if (sub === 'start') {
    const parsed = parsePrefixStart(args);
    if (parsed.error) return msgReply(message, parsed.error);
    opts = parsed.opts;
  } else if (['end', 'reroll', 'cancel'].includes(sub)) {
    opts = { id: args[0], count: Number(args[1]) || 1 };
  } else if (sub !== 'list') {
    return msgReply(message, HELP);
  }

  return handle({
    client: message.client,
    guild: message.guild,
    channel: message.channel,
    user: message.author,
    sub,
    opts,
    respond: (text) => msgReply(message, text),
  });
}

// ==========================================
// SLASH COMMAND
// ==========================================

const data = new SlashCommandBuilder()
  .setName('giveaway')
  .setDescription('Manage giveaways')
  .addSubcommand((s) =>
    s
      .setName('start')
      .setDescription('Start a giveaway')
      .addStringOption((o) =>
        o.setName('duration').setDescription('How long it runs, e.g. 30s, 10m, 2h, 1d12h, 2w, 3mo, 1y').setRequired(true)
      )
      .addIntegerOption((o) =>
        o.setName('winners').setDescription('Number of winners').setMinValue(1).setMaxValue(MAX_WINNERS).setRequired(true)
      )
      .addStringOption((o) =>
        o.setName('prize').setDescription('What is being given away').setMaxLength(MAX_PRIZE_LENGTH).setRequired(true)
      )
      .addUserOption((o) => o.setName('host').setDescription('Who is hosting it (defaults to you)'))
      .addRoleOption((o) => o.setName('required_role').setDescription('Entrants must have this role'))
      .addRoleOption((o) => o.setName('blocked_role').setDescription('Entrants cannot have this role'))
      .addStringOption((o) =>
        o.setName('account_age').setDescription('Minimum Discord account age, e.g. 7d')
      )
      .addStringOption((o) =>
        o.setName('server_age').setDescription('Minimum time in the server, e.g. 3d')
      )
      .addRoleOption((o) => o.setName('bonus_role').setDescription('Role that gets extra entries'))
      .addIntegerOption((o) =>
        o.setName('bonus_entries').setDescription('Extra entries for the bonus role (default 1)').setMinValue(1).setMaxValue(100)
      )
      .addStringOption((o) =>
        o.setName('note').setDescription('Extra requirement shown on the giveaway (not enforced)').setMaxLength(300)
      )
  )
  .addSubcommand((s) =>
    s
      .setName('end')
      .setDescription('End a giveaway now and pick the winners')
      .addStringOption((o) => o.setName('message_id').setDescription('The giveaway message ID').setRequired(true))
  )
  .addSubcommand((s) =>
    s
      .setName('reroll')
      .setDescription('Pick new winners for an ended giveaway')
      .addStringOption((o) => o.setName('message_id').setDescription('The giveaway message ID').setRequired(true))
      .addIntegerOption((o) =>
        o.setName('count').setDescription('How many new winners (default 1)').setMinValue(1).setMaxValue(MAX_WINNERS)
      )
  )
  .addSubcommand((s) =>
    s
      .setName('cancel')
      .setDescription('Cancel a running giveaway')
      .addStringOption((o) => o.setName('message_id').setDescription('The giveaway message ID').setRequired(true))
  )
  .addSubcommand((s) => s.setName('list').setDescription('List active giveaways'));

function parseSlashStart(interaction) {
  const o = interaction.options;

  const duration = parseDuration(o.getString('duration'));

  if (!duration) {
    return { error: 'Invalid duration. Use something like `30s`, `10m`, `2h`, `1d12h`, `2w`, `3mo` or `1y` (1 second to 10 years).' };
  }

  const requirements = { roleIds: [], blockedRoleIds: [], minAccountAge: 0, minServerAge: 0, bonus: [], note: '' };

  const requiredRole = o.getRole('required_role');
  if (requiredRole) requirements.roleIds.push(requiredRole.id);

  const blockedRole = o.getRole('blocked_role');
  if (blockedRole) requirements.blockedRoleIds.push(blockedRole.id);

  const accountAge = o.getString('account_age');
  if (accountAge) {
    requirements.minAccountAge = parseDuration(accountAge);
    if (!requirements.minAccountAge) return { error: 'Invalid `account_age`. Use something like `7d` or `2w`.' };
  }

  const serverAge = o.getString('server_age');
  if (serverAge) {
    requirements.minServerAge = parseDuration(serverAge);
    if (!requirements.minServerAge) return { error: 'Invalid `server_age`. Use something like `3d` or `1w`.' };
  }

  const bonusRole = o.getRole('bonus_role');
  const bonusEntries = o.getInteger('bonus_entries');

  if (bonusEntries && !bonusRole) return { error: 'Pick a `bonus_role` to go with `bonus_entries`.' };
  if (bonusRole) requirements.bonus.push({ roleId: bonusRole.id, entries: bonusEntries ?? 1 });

  requirements.note = o.getString('note') ?? '';

  return {
    opts: {
      duration,
      winners: o.getInteger('winners'),
      prize: o.getString('prize'),
      hostId: o.getUser('host')?.id ?? null,
      requirements,
    },
  };
}

async function execute(interaction) {
  startTimer(interaction.client);

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const respond = (text) => interaction.editReply({ content: text, allowedMentions: { parse: [] } });

  if (!interaction.guild) return respond('Use this command in a server.');

  if (!isManager(interaction.member)) {
    return respond('You do not have permission to manage giveaways.');
  }

  const sub = interaction.options.getSubcommand();
  let opts = {};

  if (sub === 'start') {
    const parsed = parseSlashStart(interaction);
    if (parsed.error) return respond(parsed.error);
    opts = parsed.opts;
  } else if (['end', 'reroll', 'cancel'].includes(sub)) {
    opts = {
      id: interaction.options.getString('message_id').trim(),
      count: interaction.options.getInteger('count') ?? 1,
    };
  }

  return handle({
    client: interaction.client,
    guild: interaction.guild,
    channel: interaction.channel,
    user: interaction.user,
    sub,
    opts,
    respond,
  });
}

// ==========================================
// EXPORTS
// ==========================================

module.exports = {
  // Call this from your ready event if you can: require('./commands/giveaway').onReady(client)
  // so giveaways that ended while the bot was offline finish right away.
  onReady: startTimer,

  // Slash command: /giveaway (standard data + execute shape)
  data,
  execute,

  // Prefix command: >giveaway
  prefixCommands: {
    giveaway: giveawayPrefix,
  },

  buttons: {
    giveaway_enter: onEnter,
    giveaway_leave: onLeave,
    giveaway_entrants: onEntrants,
    giveaway_claim: onClaim,
  },
};