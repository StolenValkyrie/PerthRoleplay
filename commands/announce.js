const {
  SlashCommandBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  Events,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageType,
  ModalBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');

const config = require('../config');
const { SEP, build, payload, reply, isStaff, loadStore, saveStore, truncate } = require('../lib/helpers');

// ==========================================
// SETTINGS
// ==========================================

// Banner shown at the top. Use '' for no banner.
const BANNER = 'https://cdn.phototourl.com/member/2026-12-21-08f7a529-29dc-4a04-8be1-e74f01b8a71a.png';

const ANNOUNCEMENT_CHANNEL_ID = '1566125747792257134';
const LOG_CHANNEL_ID = '1584480582186967261';
// The role pinged by /announce. Leave '' and the bot finds a role called "Announcements"
// (or "Announcement Pings"), and creates one if there is none.
const PING_ROLE_ID = '1566066035138756628';
const PING_ROLE_NAME = /^announcements?( pings?)?$/i;
const DM_DELAY_MS = 1500; // gap between DMs, so Discord does not treat the bot as spam
const OPT_OUT_STORE = 'dmoptout';
const PENDING_STORE = 'announcepending'; // posts waiting for their author to confirm

const PINGS = { none: '', here: '@here', everyone: '@everyone' };

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ==========================================
// LOG
// ==========================================

async function log(client, text) {
  try {
    const channel = await client.channels.fetch(LOG_CHANNEL_ID);
    await channel.send(payload(build([truncate(text, 3800)])));
  } catch (error) {
    console.error('[announce] Could not send log:', error.message);
  }
}

// ==========================================
// PING ROLE
// ==========================================

const findRole = (guild) =>
  guild.roles.cache.get(PING_ROLE_ID) ?? guild.roles.cache.find((r) => PING_ROLE_NAME.test(r.name)) ?? null;

async function getRole(guild) {
  return findRole(guild) ?? guild.roles.create({ name: 'Announcements', mentionable: false, reason: 'Announcement pings' });
}

async function togglePings(interaction) {
  await interaction.deferReply({ flags: 64 });

  const answer = (text) => interaction.editReply(payload(build([text])));

  try {
    const role = await getRole(interaction.guild);
    const { roles } = interaction.member;

    if (roles.cache.has(role.id)) {
      await roles.remove(role);
      return await answer('You will no longer be pinged for announcements.');
    }

    await roles.add(role);
    return await answer('You will now be pinged for announcements.');
  } catch (error) {
    console.error('[announce] Could not change the ping role:', error.message);
    return answer('I could not change your role. Please tell a staff member.');
  }
}

// ==========================================
// CONTAINER
// ==========================================

const separator = () => new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small);

// Banner, text, images, opt-out button (DMs only), footer
function announcement({ title, body, images = [], link = null, dm = false, ping = '', pingButton = false }) {
  const text = [title ? `# ${title}` : null, truncate(body, 3500), link ? `-# [View the original message](${link})` : null]
    .filter(Boolean)
    .join('\n');

  const container = build([text], { banner: BANNER || undefined, footer: false });

  if (images.length) {
    container.addMediaGalleryComponents(
      new MediaGalleryBuilder().addItems(...images.slice(0, 10).map((url) => new MediaGalleryItemBuilder().setURL(url)))
    );
  }

  if (ping) {
    container.addSeparatorComponents(separator());
    container.addTextDisplayComponents((t) => t.setContent(ping));
  }

  if (dm) {
    container.addSeparatorComponents(separator());
    container.addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('announce_optout').setLabel('Opt Out of DMs').setStyle(ButtonStyle.Secondary)
      )
    );
  }

  if (pingButton) {
    container.addSeparatorComponents(separator());
    container.addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('announce_pings').setLabel('Announcement Pings On/Off').setStyle(ButtonStyle.Primary)
      )
    );
  }

  container.addSeparatorComponents(separator());
  container.addMediaGalleryComponents(
    new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(config.footerImage))
  );

  return container;
}

// ==========================================
// SENDING THE DMS
// ==========================================

// One broadcast at a time, in the order they were made
let queue = Promise.resolve();

function broadcast(client, guild, content, source) {
  queue = queue
    .then(() => sendToAll(client, guild, content, source))
    .catch(async (error) => {
      console.error('[announce] Broadcast failed:', error);
      await log(client, `# Announcement DMs Failed\n**Source:** ${source}\n**Error:** ${error.message}`);
    });
}

async function sendToAll(client, guild, content, source) {
  const members = [...(await guild.members.fetch()).values()].filter((m) => !m.user.bot);
  const counts = { sent: 0, optedOut: 0, failed: 0 };

  await log(client, `# Announcement DMs Started\n**Source:** ${source}\n**Members:** ${members.length}\n\n${truncate(content.body, 1500)}`);

  const message = payload(announcement({ ...content, dm: true }));
  let stopped = null;

  for (const member of members) {
    // Read each time, so someone who opts out mid-send is skipped
    if (loadStore(OPT_OUT_STORE)[member.id]) {
      counts.optedOut += 1;
      continue;
    }

    try {
      await member.send(message);
      counts.sent += 1;
    } catch (error) {
      counts.failed += 1;

      // 20026: Discord has flagged the bot. Carrying on would make it worse.
      if (error.code === 20026) {
        stopped = 'Discord flagged the bot for spam, so sending stopped.';
        break;
      }

      // 40003: opening DMs too fast
      if (error.code === 40003) await sleep(60 * 1000);
      // Anything other than closed DMs is worth seeing in the console
      else if (error.code !== 50007) console.error(`[announce] DM to ${member.id} failed:`, error.message);
    }

    await sleep(DM_DELAY_MS);
  }

  await log(
    client,
    `# Announcement DMs ${stopped ? 'Stopped' : 'Finished'}\n**Source:** ${source}\n` +
      `**Sent:** ${counts.sent}\n**Opted out:** ${counts.optedOut}\n**Could not DM:** ${counts.failed}` +
      (stopped ? `\n**Reason:** ${stopped}` : '')
  );
}

// ==========================================
// MESSAGES POSTED IN THE ANNOUNCEMENT CHANNEL
// ==========================================

// Text from containers sent by other bots and webhooks
function componentText(components = []) {
  return components.flatMap((c) => [c.content, ...componentText(c.components)]).filter(Boolean);
}

function readMessage(message) {
  const embeds = message.embeds.flatMap((e) => [
    e.title ? `**${e.title}**` : null,
    e.description,
    ...e.fields.map((f) => `**${f.name}**\n${f.value}`),
  ]);

  const body = [message.content, ...embeds, ...componentText(message.components)]
    .filter(Boolean)
    .join('\n')
    // Role and user mentions do not show properly in DMs, so turn them into names
    // The announcement ping is left out of DMs; other roles are shown by name
    .replace(/<@&(\d+)>/g, (_, id) => (id === findRole(message.guild)?.id ? '' : `@${message.guild.roles.cache.get(id)?.name ?? 'role'}`))
    .replace(/<@!?(\d+)>/g, (_, id) => `@${message.mentions.users.get(id)?.username ?? 'user'}`)
    .replace(/@(everyone|here)/g, '')
    .trim();

  const files = [...message.attachments.values()];
  const images = files.filter((a) => a.contentType?.startsWith('image/') || a.contentType?.startsWith('video/')).map((a) => a.url);
  const hasOtherFiles = files.length > images.length;

  return { body, images, link: hasOtherFiles || body.length > 3500 ? message.url : null };
}

async function onMessage(message) {
  if (message.channelId !== ANNOUNCEMENT_CHANNEL_ID || !message.guild) return;
  // /announce sends its own DMs, so the bot's posts are skipped here
  if (message.author.id === message.client.user.id) return;
  // Ignore pins, thread notices and other system messages
  if (![MessageType.Default, MessageType.Reply].includes(message.type)) return;

  const content = readMessage(message);
  if (!content.body && !content.images.length && !content.link) return;

  content.body = content.body || 'New announcement';

  // Bots and webhooks have nobody to press a button, so their posts go straight out
  if (message.author.bot || message.webhookId) {
    broadcast(message.client, message.guild, content, `${message.url} by <@${message.author.id}>`);
    return;
  }

  await askToConfirm(message, content);
}

// ==========================================
// CONFIRM BEFORE DMING (posts by people)
// ==========================================

// A preview with Send / Cancel buttons, DMed to the author
async function askToConfirm(message, content) {
  const pending = loadStore(PENDING_STORE);
  pending[message.id] = message.author.id;
  saveStore(PENDING_STORE, pending);

  const controls = build(
    [
      `**Send this to everyone?**\nThis is a preview of [your announcement](${message.url}). Nothing is DMed until you press **Send to Everyone**.`,
      SEP,
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`announce_confirm:${message.id}`).setLabel('Send to Everyone').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId(`announce_cancel:${message.id}`).setLabel('Cancel').setStyle(ButtonStyle.Danger)
      ),
    ],
    { footer: false }
  );

  const prompt = payload(announcement(content));
  prompt.components.push(controls);

  try {
    await message.author.send(prompt);
  } catch {
    // Their DMs are closed, so ask under their message instead
    await message.reply(payload(controls));
  }
}

async function onDecision(interaction, send) {
  const messageId = interaction.customId.split(':')[1];
  const pending = loadStore(PENDING_STORE);
  const authorId = pending[messageId];

  if (!authorId) return reply(interaction, 'This announcement has already been sent or cancelled.');
  if (interaction.user.id !== authorId) return reply(interaction, 'Only the person who wrote the announcement can do this.');

  // Removed before anything else, so pressing twice cannot send twice
  delete pending[messageId];
  saveStore(PENDING_STORE, pending);

  await interaction.deferUpdate();

  const { client, user } = interaction;
  let result = 'Cancelled. Nothing was DMed.';

  if (send) {
    // Fetched again, so edits are included and deleted messages are not sent
    const channel = await client.channels.fetch(ANNOUNCEMENT_CHANNEL_ID);
    const message = await channel.messages.fetch({ message: messageId, force: true }).catch(() => null);

    if (message) {
      const content = readMessage(message);
      content.body = content.body || 'New announcement';
      broadcast(client, message.guild, content, `${message.url} by <@${user.id}>`);
      result = 'Confirmed. The announcement is being DMed to everyone.';
    } else {
      result = 'I could not find the original message, so nothing was DMed.';
    }
  } else {
    await log(client, `# Announcement DMs Cancelled\n**By:** <@${user.id}>`);
  }

  await interaction.editReply({ components: [build([result])] });

  // Tidy up the prompt if it had to be posted in the channel
  if (interaction.inGuild()) setTimeout(() => interaction.message.delete().catch(() => {}), 5000);
}

// ==========================================
// COMMANDS
// ==========================================

function openModal(interaction, mode) {
  if (!isStaff(interaction.member)) return reply(interaction, 'You do not have permission to use this.');

  const ping = interaction.options.getString('ping') ?? 'role';

  return interaction.showModal(
    new ModalBuilder()
      .setCustomId(`announce_modal:${mode}:${ping}`)
      .setTitle(mode === 'post' ? 'Announcement' : 'DM All Members')
      .addComponents(
        new ActionRowBuilder().addComponents(
          new TextInputBuilder().setCustomId('title').setLabel('Title (optional)').setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(100)
        ),
        new ActionRowBuilder().addComponents(
          new TextInputBuilder().setCustomId('body').setLabel('Message').setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(3500)
        )
      )
  );
}

async function onModal(interaction) {
  if (!isStaff(interaction.member)) return reply(interaction, 'You do not have permission to use this.');

  await interaction.deferReply({ flags: 64 });

  const [, mode, ping] = interaction.customId.split(':');
  const { client, guild, user } = interaction;
  const content = {
    title: interaction.fields.getTextInputValue('title').trim(),
    body: interaction.fields.getTextInputValue('body').trim(),
  };

  let source = `/dm-announce by <@${user.id}>`;

  if (mode === 'post') {
    const channel = await client.channels.fetch(ANNOUNCEMENT_CHANNEL_ID);
    let pingText = PINGS[ping] ?? '';
    let allowedMentions = pingText ? { parse: ['everyone'] } : { parse: [] };

    if (ping === 'role') {
      const role = await getRole(guild).catch(() => null);
      if (role) {
        pingText = `<@&${role.id}>`;
        allowedMentions = { parse: [], roles: [role.id] };
      }
    }

    const posted = await channel.send(
      payload(announcement({ ...content, ping: pingText, pingButton: true }), { allowedMentions })
    );
    source = `/announce by <@${user.id}> (${posted.url})`;
  }

  broadcast(client, guild, content, source);

  return interaction.editReply(
    payload(build([`${mode === 'post' ? 'Posted. ' : ''}The DMs are being sent now. Progress is logged in <#${LOG_CHANNEL_ID}>.`]))
  );
}

// ==========================================
// OPT OUT / OPT BACK IN
// ==========================================

async function setOptOut(interaction, optOut) {
  const store = loadStore(OPT_OUT_STORE);
  if (optOut) store[interaction.user.id] = Date.now();
  else delete store[interaction.user.id];
  saveStore(OPT_OUT_STORE, store);

  const button = new ButtonBuilder()
    .setCustomId(optOut ? 'announce_optin' : 'announce_optout')
    .setLabel(optOut ? 'Opt Back In' : 'Opt Out of DMs')
    .setStyle(ButtonStyle.Secondary);

  await interaction.reply(
    payload(
      build([
        optOut ? 'You will no longer get announcement DMs.' : 'You will get announcement DMs again.',
        SEP,
        new ActionRowBuilder().addComponents(button),
      ]),
      { ephemeral: true }
    )
  );

  await log(interaction.client, `# Announcement DMs\n<@${interaction.user.id}> opted ${optOut ? 'out' : 'back in'}.`);
}

const command = (name, description) =>
  new SlashCommandBuilder().setName(name).setDescription(description).setDMPermission(false);

const post = {
  data: command('announce', 'Post an announcement and DM it to all members').addStringOption((o) =>
    o
      .setName('ping')
      .setDescription('Ping in the announcement channel')
      .addChoices({ name: '@Announcements (default)', value: 'role' }, { name: 'No ping', value: 'none' }, { name: '@here', value: 'here' }, { name: '@everyone', value: 'everyone' })
  ),
  execute: (interaction) => openModal(interaction, 'post'),
  ready: (client) => client.on(Events.MessageCreate, (m) => onMessage(m).catch((e) => console.error('[announce]', e))),
  modals: { announce_modal: onModal },
  buttons: {
    announce_pings: togglePings,
    announce_confirm: (i) => onDecision(i, true),
    announce_cancel: (i) => onDecision(i, false),
    announce_optout: (i) => setOptOut(i, true),
    announce_optin: (i) => setOptOut(i, false),
  },
};

const dmOnly = {
  data: command('dm-announce', 'DM all members without posting an announcement'),
  execute: (interaction) => openModal(interaction, 'dm'),
};

module.exports = { post, dmOnly };