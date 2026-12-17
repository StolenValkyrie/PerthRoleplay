const fs = require('fs');
const path = require('path');
const {
  ActionRowBuilder,
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  ModalBuilder,
  SlashCommandBuilder,
  TextDisplayBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');

const config = require('../config');
const { isAdmin } = require('../lib/helpers');

const V2 = MessageFlags.IsComponentsV2;
const EPHEMERAL = MessageFlags.Ephemeral;
const cfg = config.serverUpdates ?? {};

const TYPES = {
  update: { label: 'Server Update', color: 0x5865f2 },
  game: { label: 'Game Update', color: 0x9b59b6 },
  announcement: { label: 'Announcement', color: 0xf1c40f },
  event: { label: 'Event', color: 0x2ecc71 },
  maintenance: { label: 'Maintenance', color: 0xe67e22 },
};

const TYPE_CHOICES = Object.entries(TYPES).map(([value, t]) => ({ name: t.label, value }));

// ==========================================
// STORAGE (data/serverupdates.json)
// ==========================================

const FILE = path.join(__dirname, '..', 'data', 'serverupdates.json');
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

function isManager(member) {
  if (!member) return false;
  if (isAdmin(member)) return true;
  const roles = [...(cfg.managerRoleIds ?? []), ...(config.staffRoleIds ?? [])];
  return roles.some((id) => member.roles.cache.has(id));
}

function gallery(url) {
  return new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(url));
}

const link = (r) => `https://discord.com/channels/${r.guildId}/${r.channelId}/${r.id}`;

const validImageUrl = (url) => /^https:\/\/\S+$/i.test(url) && url.length <= 1500;

const say = (interaction, content) =>
  interaction.reply({ content, flags: EPHEMERAL, allowedMentions: { parse: [] } });

// ==========================================
// VIEWS
// ==========================================

// One container: banner, text, image, footer. No separators.
function updateView(r) {
  const type = TYPES[r.type] ?? TYPES.update;
  const c = new ContainerBuilder();

  if (cfg.accentColors) c.setAccentColor(type.color);

  if (config.banners?.updates) c.addMediaGalleryComponents(gallery(config.banners.updates));

  const meta =
    `-# ${type.label} • Posted by <@${r.authorId}> • <t:${Math.floor(r.postedAt / 1000)}:D>` +
    (r.editedAt ? ` • Edited <t:${Math.floor(r.editedAt / 1000)}:R>` : '');

  c.addTextDisplayComponents(new TextDisplayBuilder().setContent(`# ${r.title}\n${meta}\n\n${r.body}`));

  if (r.imageUrl) c.addMediaGalleryComponents(gallery(r.imageUrl));

  if (config.footerImage) c.addMediaGalleryComponents(gallery(config.footerImage));

  return c;
}

// The extra container above the update that pings the updates role
function pingView() {
  return new ContainerBuilder().addTextDisplayComponents(
    new TextDisplayBuilder().setContent(`<@&${cfg.pingRoleId}> A new update has been posted!`)
  );
}

function components(r) {
  return r.pinged && cfg.pingRoleId ? [pingView(), updateView(r)] : [updateView(r)];
}

// ==========================================
// LOGGING
// ==========================================

async function log(client, text) {
  if (!cfg.logChannelId) return;

  try {
    const channel = await client.channels.fetch(cfg.logChannelId);
    const c = new ContainerBuilder().addTextDisplayComponents(new TextDisplayBuilder().setContent(text));

    await channel.send({ components: [c], flags: V2, allowedMentions: { parse: [] } });
  } catch (error) {
    console.error('[server-updates] Could not send log:', error);
  }
}

// ==========================================
// MODAL
// ==========================================

// Shows the write-up form and waits for it to be submitted. Returns the submission, or null if it timed out.
async function askModal(interaction, prefill = {}) {
  const customId = `serverupdate_${interaction.id}`;

  const title = new TextInputBuilder()
    .setCustomId('title')
    .setLabel('Title')
    .setStyle(TextInputStyle.Short)
    .setMaxLength(100)
    .setRequired(true);

  const body = new TextInputBuilder()
    .setCustomId('body')
    .setLabel('Message')
    .setStyle(TextInputStyle.Paragraph)
    .setMaxLength(3500)
    .setRequired(true);

  if (prefill.title) title.setValue(prefill.title);
  if (prefill.body) body.setValue(prefill.body);

  await interaction.showModal(
    new ModalBuilder()
      .setCustomId(customId)
      .setTitle('Server Update')
      .addComponents(new ActionRowBuilder().addComponents(title), new ActionRowBuilder().addComponents(body))
  );

  try {
    return await interaction.awaitModalSubmit({
      time: 15 * 60_000,
      filter: (i) => i.customId === customId && i.user.id === interaction.user.id,
    });
  } catch {
    return null;
  }
}

// ==========================================
// SUBCOMMANDS
// ==========================================

async function post(interaction) {
  const o = interaction.options;
  const type = o.getString('type');
  const ping = o.getBoolean('ping') ?? false;
  const imageUrl = o.getString('image_url')?.trim() || null;

  if (ping && !cfg.pingRoleId) {
    return say(interaction, 'No updates ping role is set. Add `serverUpdates.pingRoleId` to the config first.');
  }

  if (imageUrl && !validImageUrl(imageUrl)) {
    return say(interaction, 'The image link must start with `https://`.');
  }

  const target = cfg.channelId
    ? await interaction.client.channels.fetch(cfg.channelId).catch(() => null)
    : interaction.channel;

  if (!target || !target.isTextBased()) {
    return say(interaction, 'I could not find the updates channel. Check `serverUpdates.channelId` in the config.');
  }

  const submitted = await askModal(interaction);
  if (!submitted) return;

  await submitted.deferReply({ flags: EPHEMERAL });

  const r = {
    id: null,
    guildId: interaction.guild.id,
    channelId: target.id,
    type,
    title: submitted.fields.getTextInputValue('title').trim(),
    body: submitted.fields.getTextInputValue('body').trim(),
    authorId: interaction.user.id,
    imageUrl,
    pinged: ping,
    postedAt: Date.now(),
    editedAt: null,
  };

  let sent;

  try {
    sent = await target.send({
      components: components(r),
      flags: V2,
      // Only the updates role is pinged, and only when ping was set to true
      allowedMentions: ping ? { roles: [cfg.pingRoleId] } : { parse: [] },
    });
  } catch (error) {
    console.error('[server-updates] Could not post update:', error);
    return submitted.editReply(
      'I could not post that. Check that I can view and send messages in the updates channel, and that the image link is a real image.'
    );
  }

  r.id = sent.id;
  load()[r.id] = r;
  save();

  await log(
    interaction.client,
    `# Server Update Posted\n**Title:** ${r.title}\n**Type:** ${TYPES[type].label}\n**By:** <@${r.authorId}>\n[Jump to update](${link(r)})`
  );

  return submitted.editReply({ content: `Posted in <#${target.id}>: ${link(r)}`, allowedMentions: { parse: [] } });
}

async function edit(interaction) {
  const o = interaction.options;
  const r = load()[o.getString('message_id').trim()];

  if (!r || r.guildId !== interaction.guild.id) {
    return say(interaction, 'I could not find a server update with that message ID. Use `/server-updates list`.');
  }

  const newType = o.getString('type');
  const newImage = o.getString('image_url')?.trim() || null;
  const removeImage = o.getBoolean('remove_image') ?? false;

  if (newImage && !validImageUrl(newImage)) {
    return say(interaction, 'The image link must start with `https://`.');
  }

  const channel = await interaction.client.channels.fetch(r.channelId).catch(() => null);
  const message = await channel?.messages.fetch(r.id).catch(() => null);

  if (!message) {
    return say(interaction, 'That update message no longer exists. Use `/server-updates delete` to clear it from the list.');
  }

  const submitted = await askModal(interaction, { title: r.title, body: r.body });
  if (!submitted) return;

  await submitted.deferReply({ flags: EPHEMERAL });

  r.title = submitted.fields.getTextInputValue('title').trim();
  r.body = submitted.fields.getTextInputValue('body').trim();
  if (newType) r.type = newType;
  if (newImage) r.imageUrl = newImage;
  if (removeImage) r.imageUrl = null;
  r.editedAt = Date.now();

  try {
    // Editing never re-pings the role
    await message.edit({ components: components(r), allowedMentions: { parse: [] } });
  } catch (error) {
    console.error('[server-updates] Could not edit update:', error);
    return submitted.editReply('I could not edit that update. Check that the image link is a real image.');
  }

  save();

  await log(
    interaction.client,
    `# Server Update Edited\n**Title:** ${r.title}\n**Edited by:** <@${interaction.user.id}>\n[Jump to update](${link(r)})`
  );

  return submitted.editReply({ content: `Updated: ${link(r)}`, allowedMentions: { parse: [] } });
}

async function remove(interaction) {
  const id = interaction.options.getString('message_id').trim();
  const r = load()[id];

  if (!r || r.guildId !== interaction.guild.id) {
    return say(interaction, 'I could not find a server update with that message ID. Use `/server-updates list`.');
  }

  const channel = await interaction.client.channels.fetch(r.channelId).catch(() => null);
  const message = await channel?.messages.fetch(r.id).catch(() => null);

  await message?.delete().catch(() => {});

  delete load()[id];
  save();

  await log(
    interaction.client,
    `# Server Update Deleted\n**Title:** ${r.title}\n**Deleted by:** <@${interaction.user.id}>`
  );

  return say(interaction, `Deleted the update **${r.title}**.`);
}

async function list(interaction) {
  const recent = Object.values(load())
    .filter((r) => r.guildId === interaction.guild.id)
    .sort((a, b) => b.postedAt - a.postedAt)
    .slice(0, 10);

  if (!recent.length) return say(interaction, 'There are no server updates yet.');

  return say(
    interaction,
    recent
      .map(
        (r) =>
          `**${r.title}** (${TYPES[r.type]?.label ?? 'Update'}) • <t:${Math.floor(r.postedAt / 1000)}:R> • [Jump](${link(r)}) • \`${r.id}\``
      )
      .join('\n')
  );
}

// ==========================================
// SLASH COMMAND
// ==========================================

const data = new SlashCommandBuilder()
  .setName('server-updates')
  .setDescription('Post and manage server updates')
  .addSubcommand((s) =>
    s
      .setName('post')
      .setDescription('Write and post a server update')
      .addStringOption((o) =>
        o.setName('type').setDescription('What kind of update this is').setRequired(true).addChoices(...TYPE_CHOICES)
      )
      .addBooleanOption((o) => o.setName('ping').setDescription('Ping the updates role'))
      .addStringOption((o) => o.setName('image_url').setDescription('Link to an image to show on the update (https)'))
  )
  .addSubcommand((s) =>
    s
      .setName('edit')
      .setDescription('Edit a posted server update')
      .addStringOption((o) => o.setName('message_id').setDescription('The update message ID').setRequired(true))
      .addStringOption((o) =>
        o.setName('type').setDescription('Change the type of update').addChoices(...TYPE_CHOICES)
      )
      .addStringOption((o) => o.setName('image_url').setDescription('Replace the image (https link)'))
      .addBooleanOption((o) => o.setName('remove_image').setDescription('Remove the image from the update'))
  )
  .addSubcommand((s) =>
    s
      .setName('delete')
      .setDescription('Delete a posted server update')
      .addStringOption((o) => o.setName('message_id').setDescription('The update message ID').setRequired(true))
  )
  .addSubcommand((s) => s.setName('list').setDescription('Show the 10 most recent server updates'));

async function execute(interaction) {
  if (!interaction.guild) return say(interaction, 'Use this command in a server.');

  if (!isManager(interaction.member)) {
    return say(interaction, 'You do not have permission to post server updates.');
  }

  switch (interaction.options.getSubcommand()) {
    case 'post':
      return post(interaction);
    case 'edit':
      return edit(interaction);
    case 'delete':
      return remove(interaction);
    case 'list':
      return list(interaction);
  }
}

// ==========================================
// EXPORTS
// ==========================================

module.exports = {
  // Slash command: /server-updates (standard data + execute shape)
  data,
  execute,
};