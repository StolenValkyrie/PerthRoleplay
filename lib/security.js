const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  Events,
} = require('discord.js');

const config = require('../config');

const {
  build,
  card,
  editPayload,
  isAdmin,
  loadStore,
  saveStore,
  payload,
  V2,
} = require('./helpers');

const logging = require('./logging');

const { f, t, quote, avatar, valid } = logging;

const sec = () => config.security;

// ==========================================
// PANEL (banner, text, disabled softban counter, footer)
// ==========================================

function buildPanel(count) {
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('security_count')
      .setLabel(`${count} ${count === 1 ? 'User' : 'Users'} Softbanned`)
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(true)
  );

  return card({
    top: config.banners.security,
    text: sec().text,
    rows: [row],
  });
}

// Returns { channel, problem }: the security channel, or a plain explanation of what is wrong
async function panelChannel(client) {
  if (!valid(sec().channelId)) {
    return {
      channel: null,
      problem: '`security.channelId` in config.js is still the placeholder. Replace it with your security channel ID.',
    };
  }

  try {
    return { channel: await client.channels.fetch(sec().channelId), problem: null };
  } catch (error) {
    return {
      channel: null,
      problem: `I cannot access that channel (${error.message}). Give my role **View Channel** and **Send Messages** in it.`,
    };
  }
}

// Sends the panel, replacing the old one if there is one
async function postPanel(channel) {
  const store = loadStore('security');

  if (store.messageId && store.channelId) {
    const old = await channel.client.channels.fetch(store.channelId).catch(() => null);
    const oldMessage = await old?.messages.fetch(store.messageId).catch(() => null);
    await oldMessage?.delete().catch(() => {});
  }

  const message = await channel.send({
    components: [buildPanel(store.count ?? 0)],
    flags: V2,
  });

  saveStore('security', {
    count: store.count ?? 0,
    channelId: channel.id,
    messageId: message.id,
  });

  return message;
}

// Updates the counter button after a softban
async function updatePanel(client) {
  const store = loadStore('security');

  if (!store.channelId || !store.messageId) return;

  try {
    const channel = await client.channels.fetch(store.channelId);
    const message = await channel.messages.fetch(store.messageId);

    await message.edit(editPayload(buildPanel(store.count ?? 0)));
  } catch (error) {
    console.error('[security] Could not update the panel:', error.message);
  }
}

// ==========================================
// SOFTBAN
// ==========================================

// The channel new invites point to
async function inviteChannel(guild) {
  if (valid(sec().inviteChannelId)) {
    const channel = await guild.channels.fetch(sec().inviteChannelId).catch(() => null);
    if (channel) return channel;
  }

  return guild.rulesChannel ?? guild.systemChannel ?? null;
}

async function createInvite(guild, user) {
  try {
    const channel = await inviteChannel(guild);

    if (!channel) return null;

    return await guild.invites.create(channel.id, {
      maxAge: 7 * 24 * 60 * 60,
      maxUses: 1,
      unique: true,
      reason: `Softban replacement invite for ${user.tag}`,
    });
  } catch (error) {
    console.error('[security] Could not create an invite:', error.message);
    return null;
  }
}

async function dmInvite(guild, user, invite) {
  const text = sec()
    .dmText.replaceAll('{{server}}', guild.name)
    .replaceAll(
      '{{invite}}',
      invite ? `https://discord.gg/${invite.code}` : 'Ask a staff member for a new invite.'
    );

  try {
    await user.send(payload(build([text])));
    return 'Sent';
  } catch {
    return 'Failed (their DMs are closed)';
  }
}

async function softban(message, member) {
  const { guild, client } = message;
  const user = member.user;

  const logFields = (extra) => [
    f('Member', `<@${user.id}> (${user.username})`),
    f('ID', `\`${user.id}\``),
    f('Account created', t(user.createdTimestamp)),
    f('Joined server', member.joinedTimestamp ? t(member.joinedTimestamp) : 'Unknown'),
    f('Message', message.content ? `\n${quote(message.content, 500)}` : '*No text*'),
    ...extra,
  ];

  const send = (title, extra) =>
    logging.send(client, 'security', logging.entry(title, logFields(extra), avatar(user)));

  if (!member.bannable) {
    await message.delete().catch(() => {});

    return send('Softban Failed', [
      f('Problem', 'I cannot ban this member. Their top role is above mine, or I am missing the Ban Members permission.'),
    ]);
  }

  // The invite and DM go out first, because after the ban the member shares no server with the bot
  const invite = await createInvite(guild, user);
  const dmStatus = await dmInvite(guild, user, invite);

  const seconds = Math.min(Math.max(Number(sec().deleteMessageSeconds) || 0, 0), 604800);

  try {
    await guild.members.ban(user.id, {
      deleteMessageSeconds: seconds,
      reason: 'Softban: talked in the security channel',
    });

    if (!seconds) await message.delete().catch(() => {});

    await guild.members.unban(user.id, 'Softban: unbanned after messages were removed');
  } catch (error) {
    console.error('[security] Softban failed:', error);

    return send('Softban Failed', [f('Problem', error.message)]);
  }

  const store = loadStore('security');
  store.count = (store.count ?? 0) + 1;
  saveStore('security', store);

  await updatePanel(client);

  await send('Member Softbanned', [
    f('DM with new invite', dmStatus),
    f('Invite', invite ? `\`${invite.code}\` (single use, 7 days)` : 'Could not create one'),
    f('Messages removed', seconds ? `Last ${Math.round(seconds / 3600)} hours` : 'Only the message sent in the channel'),
    f('Total softbans', String(store.count)),
    f('Softbanned', t(Date.now())),
  ]);
}

// ==========================================
// LISTENER
// ==========================================

const busy = new Set();

function register(client) {
  client.on(Events.MessageCreate, async (message) => {
    try {
      if (!message.guild || message.author.bot || message.webhookId) return;
      if (message.channelId !== sec().channelId) return;

      const member =
        message.member ?? (await message.guild.members.fetch(message.author.id).catch(() => null));

      if (!member) return;

      // Administrators and the server owner are never softbanned
      if (isAdmin(member) || member.id === message.guild.ownerId) return;

      if ((sec().exemptRoleIds ?? []).some((id) => member.roles.cache.has(id))) return;

      // Several messages at once: the first one handles the softban, the rest are removed
      if (busy.has(member.id)) {
        await message.delete().catch(() => {});
        return;
      }

      busy.add(member.id);
      setTimeout(() => busy.delete(member.id), 15000);

      await softban(message, member);
    } catch (error) {
      console.error('[security] Handler failed:', error);
    }
  });
}

module.exports = { register, panelChannel, postPanel };