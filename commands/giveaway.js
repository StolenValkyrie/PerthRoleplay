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
  TextDisplayBuilder,
} = require('discord.js');

const config = require('../config');
const { isAdmin, reply, msgReply } = require('../lib/helpers');

const V2 = MessageFlags.IsComponentsV2;
const cfg = config.giveaway ?? {};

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

function parseDuration(text) {
  const m = /^(\d+)\s*([smhdw])$/i.exec(text ?? '');
  if (!m) return null;
  const mult = { s: 1e3, m: 6e4, h: 36e5, d: 864e5, w: 6048e5 }[m[2].toLowerCase()];
  return Number(m[1]) * mult;
}

function isManager(member) {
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
// VIEWS
// ==========================================

function activeView(g) {
  const ts = Math.floor(g.endsAt / 1000);

  const text =
    `# 🎉 ${g.prize}\n` +
    `Press the button below to enter!\n\n` +
    `**Hosted by:** <@${g.hostId}>\n` +
    `**Winners:** ${g.winners}\n` +
    `**Ends:** <t:${ts}:R> (<t:${ts}:f>)`;

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`giveaway_enter:${g.id}`)
      .setLabel(`Enter (${g.entries.length})`)
      .setEmoji('🎉')
      .setStyle(ButtonStyle.Primary)
  );

  return box(text, row);
}

function endedView(g) {
  const cancelled = g.status === 'cancelled';
  const winners = g.winnerIds.length
    ? g.winnerIds.map((id) => `<@${id}>`).join(', ')
    : 'No valid entries';

  const text =
    `# ${cancelled ? '🚫' : '🎉'} ${g.prize}\n` +
    (cancelled ? 'This giveaway was cancelled.\n\n' : `**Winners:** ${winners}\n\n`) +
    `**Hosted by:** <@${g.hostId}>\n` +
    `**Entries:** ${g.entries.length}`;

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('giveaway_closed')
      .setLabel(cancelled ? 'Cancelled' : 'Giveaway Ended')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(true)
  );

  return box(text, row);
}

function claimView(g, guildName, claimedChannelId) {
  const text = claimedChannelId
    ? `# 🎁 Claim Ticket Opened\nYour claim for **${g.prize}** is open in <#${claimedChannelId}>.`
    : `# 🎉 You Won!\nYou won **${g.prize}** in **${guildName}**!\n\nPress **Claim Prize** below and a staff member will help you.`;

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`giveaway_claim:${g.id}`)
      .setLabel(claimedChannelId ? 'Prize Claimed' : 'Claim Prize')
      .setEmoji('🎁')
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

async function pickWinners(guild, g, count, exclude = []) {
  const pool = g.entries.filter((id) => !exclude.includes(id));

  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }

  const winners = [];

  for (const id of pool) {
    if (winners.length >= count) break;
    // Only pick people who are still in the server
    if (await guild.members.fetch(id).catch(() => null)) winners.push(id);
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

  await message?.edit({ components: [endedView(g)] }).catch(() => {});

  if (g.winnerIds.length) {
    await channel
      ?.send({
        content: `🎉 Congratulations ${g.winnerIds.map((w) => `<@${w}>`).join(', ')}! You won **${g.prize}**! Check your DMs to claim it.`,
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
    `# 🎉 Giveaway Ended\n` +
      `**Prize:** ${g.prize}\n` +
      `**Host:** <@${g.hostId}>\n` +
      `**Entries:** ${g.entries.length}\n` +
      `**Winners:** ${g.winnerIds.length ? g.winnerIds.map((w) => `<@${w}> (${w})`).join(', ') : 'None'}\n` +
      `[Jump to giveaway](${link(g)})`
  );

  return g;
}

let timer = null;

function startTimer(client) {
  if (timer) return;

  timer = setInterval(async () => {
    const now = Date.now();

    for (const g of Object.values(load())) {
      if (g.status === 'active' && g.endsAt <= now) {
        await finish(client, g.id).catch((error) => console.error('[giveaway] finish failed:', error));
      }
    }
  }, 15_000);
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

  if (g.entries.includes(interaction.user.id)) {
    return reply(interaction, 'You have already entered this giveaway.');
  }

  g.entries.push(interaction.user.id);
  save();

  return interaction.update({ components: [activeView(g)] });
}

async function onClaim(interaction) {
  const g = load()[interaction.customId.split(':')[1]];
  const uid = interaction.user.id;

  if (!g || !g.winnerIds.includes(uid)) {
    return reply(interaction, 'You are not a winner of this giveaway.');
  }

  if (g.claims[uid]) {
    return reply(interaction, `Your claim ticket is already open: <#${g.claims[uid]}>`);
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
      topic: `Giveaway claim: ${g.prize} (${uid})`,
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

  g.claims[uid] = ticket.id;
  save();

  const ping = staff.map((id) => `<@&${id}>`).join(' ');

  await ticket
    .send({
      components: [
        new ContainerBuilder().addTextDisplayComponents(
          new TextDisplayBuilder().setContent(
            `# 🎁 Giveaway Claim\n` +
              `<@${uid}> won **${g.prize}**.\n` +
              `**Hosted by:** <@${g.hostId}>\n` +
              `[Jump to giveaway](${link(g)})\n\n` +
              (ping ? `${ping} please help them claim their prize.` : 'A staff member will be with you shortly.')
          )
        ),
      ],
      flags: V2,
      allowedMentions: { users: [uid], roles: staff },
    })
    .catch(() => {});

  await interaction.editReply({ components: [claimView(g, guild.name, ticket.id)] }).catch(() => {});

  await log(client, `# 🎁 Prize Claim Opened\n<@${uid}> opened a claim for **${g.prize}**: ${ticket}`);
}

// ==========================================
// PREFIX COMMAND
// ==========================================

const HELP =
  '**Giveaway commands**\n' +
  '`>giveaway start <time> <winners> <prize>` e.g. `>giveaway start 1h 2 Robux`\n' +
  '`>giveaway end <message id>`\n' +
  '`>giveaway reroll <message id> [count]`\n' +
  '`>giveaway cancel <message id>`\n' +
  '`>giveaway list`';

async function giveawayCommand(message) {
  startTimer(message.client);

  if (!message.guild) return;

  if (!isManager(message.member)) {
    return msgReply(message, 'You do not have permission to manage giveaways.');
  }

  const args = message.content.slice(config.prefix.length).trim().split(/\s+/).slice(1);
  const sub = (args.shift() ?? '').toLowerCase();
  const data = load();

  if (sub === 'start') {
    const ms = parseDuration(args[0]);
    const winners = Number(args[1]);
    const prize = args.slice(2).join(' ');

    if (!ms || !Number.isInteger(winners) || winners < 1 || winners > 20 || !prize) {
      return msgReply(
        message,
        'Usage: `>giveaway start <time> <winners> <prize>` (time like `30m`, `2h`, `1d`; 1 to 20 winners).'
      );
    }

    // Giveaways always go in the configured channel (falls back to the current channel if none is set)
    const target = cfg.channelId
      ? await message.client.channels.fetch(cfg.channelId).catch(() => null)
      : message.channel;

    if (!target || !target.isTextBased()) {
      return msgReply(message, 'I could not find the giveaway channel. Check `giveaway.channelId` in the config.');
    }

    const g = {
      id: null,
      guildId: message.guild.id,
      channelId: target.id,
      hostId: message.author.id,
      prize,
      winners,
      endsAt: Date.now() + ms,
      entries: [],
      winnerIds: [],
      claims: {},
      status: 'active',
    };

    let sent;

    try {
      sent = await target.send({
        components: [activeView(g)],
        flags: V2,
        allowedMentions: { parse: [] },
      });
    } catch (error) {
      console.error('[giveaway] Could not post giveaway:', error);
      return msgReply(message, 'I could not post in the giveaway channel. Check that I can view and send messages there.');
    }

    g.id = sent.id;
    data[g.id] = g;
    save();

    await log(
      message.client,
      `# 🎉 Giveaway Started\n**Prize:** ${prize}\n**Winners:** ${winners}\n**Host:** <@${g.hostId}>\n[Jump to giveaway](${link(g)})`
    );

    return msgReply(message, `Giveaway started in <#${target.id}>: ${link(g)}`);
  }

  if (sub === 'list') {
    const active = Object.values(data).filter(
      (g) => g.guildId === message.guild.id && g.status === 'active'
    );

    if (!active.length) return msgReply(message, 'There are no active giveaways.');

    return msgReply(
      message,
      active
        .map(
          (g) =>
            `**${g.prize}**: ${g.entries.length} entries, ends <t:${Math.floor(g.endsAt / 1000)}:R> (\`${g.id}\`)`
        )
        .join('\n')
    );
  }

  if (['end', 'reroll', 'cancel'].includes(sub)) {
    const g = data[args[0]];

    if (!g || g.guildId !== message.guild.id) {
      return msgReply(message, 'I could not find a giveaway with that message ID. Use `>giveaway list`.');
    }

    if (sub === 'end') {
      if (g.status !== 'active') return msgReply(message, 'That giveaway has already finished.');
      await finish(message.client, g.id);
      return msgReply(message, 'Giveaway ended.');
    }

    if (sub === 'cancel') {
      if (g.status !== 'active') return msgReply(message, 'That giveaway has already finished.');

      g.status = 'cancelled';
      save();

      const { message: original } = await getMessage(message.client, g);
      await original?.edit({ components: [endedView(g)] }).catch(() => {});

      await log(
        message.client,
        `# 🚫 Giveaway Cancelled\n**Prize:** ${g.prize}\nCancelled by <@${message.author.id}>`
      );

      return msgReply(message, 'Giveaway cancelled.');
    }

    // reroll
    if (g.status !== 'ended') return msgReply(message, 'You can only reroll a giveaway that has ended.');

    const count = Math.min(Math.max(Number(args[1]) || 1, 1), 20);
    const fresh = await pickWinners(message.guild, g, count, g.winnerIds);

    if (!fresh.length) return msgReply(message, 'There are no other valid entries to reroll.');

    g.winnerIds.push(...fresh);
    save();

    const { channel, message: original } = await getMessage(message.client, g);

    await original?.edit({ components: [endedView(g)] }).catch(() => {});

    await channel
      ?.send({
        content: `🎉 New winner${fresh.length > 1 ? 's' : ''} for **${g.prize}**: ${fresh.map((w) => `<@${w}>`).join(', ')}! Check your DMs to claim it.`,
        allowedMentions: { users: fresh },
      })
      .catch(() => {});

    await notifyWinners(message.client, g, message.guild, channel, fresh);

    await log(
      message.client,
      `# 🔁 Giveaway Rerolled\n**Prize:** ${g.prize}\n**New winners:** ${fresh.map((w) => `<@${w}> (${w})`).join(', ')}\nRerolled by <@${message.author.id}>`
    );

    return msgReply(message, 'Rerolled.');
  }

  return msgReply(message, HELP);
}

// ==========================================
// EXPORTS
// ==========================================

module.exports = {
  // Call this from your ready event if you can: require('./commands/giveaway').onReady(client)
  // so giveaways that ended while the bot was offline finish right away.
  onReady: startTimer,

  prefixCommands: {
    giveaway: giveawayCommand,
  },

  buttons: {
    giveaway_enter: onEnter,
    giveaway_claim: onClaim,
  },
};