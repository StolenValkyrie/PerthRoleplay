const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  SlashCommandBuilder,
} = require('discord.js');

const config = require('../lib/config');

const {
  SEP,
  V2,
  build,
  editPayload,
  reply,
  isStaff,
  loadStore,
  saveStore,
} = require('../lib/helpers');

// Partnership containers have no banner and no footer.
const plain = (parts) => build(parts, { footer: false });

// How the submitter wants the partnership pinged when it is posted
const PING_LABELS = { none: 'No pings', here: '@here', everyone: '@everyone' };
const PING_TEXT = { here: '@here', everyone: '@everyone' };

const approvalRoleId = () => {
  const id = config.partnership.approvalPingRoleId;
  return /^\d{17,20}$/.test(String(id ?? '')) ? id : null;
};

// ==========================================
// HELPERS
// ==========================================

// Slash options are one line, so a typed \n becomes a real line break.
const unescapeNewlines = (s) => String(s).replace(/\\n/g, '\n');

// Turns "discord.gg/abc" or "discord.com/invite/abc" into a real URL.
// Returns null if it is not something a link button can open.
function normalizeLink(input) {
  let link = String(input).trim().replace(/^<|>$/g, '');

  if (!/^https?:\/\//i.test(link)) link = `https://${link}`;

  try {
    const url = new URL(link);
    return url.hostname.includes('.') ? url.href : null;
  } catch {
    return null;
  }
}

// ==========================================
// SUBMISSION CONTAINER (sent to staff)
// ==========================================

function submissionView(record, { disabled = false, status = null } = {}) {
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('partner_accept')
      .setLabel('Accept')
      .setStyle(ButtonStyle.Success)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId('partner_deny')
      .setLabel('Deny')
      .setStyle(ButtonStyle.Danger)
      .setDisabled(disabled)
  );

  return plain([
    '### Partnership Submissions',
    SEP,
    record.ad,
    SEP,
    `**Server Link:** ${record.link}\n` +
      `**Reps:** ${record.reps}\n` +
      `**Notes:** ${record.notes || 'N/A'}\n` +
      `**Pings:** ${PING_LABELS[record.pings] ?? PING_LABELS.none}\n` +
      `**Submitted by:** <@${record.submitterId}>`,
    SEP,
    row,
    // The High Rankings ping while waiting, replaced by the decision once one is made
    ...(status
      ? [SEP, status]
      : approvalRoleId()
        ? [SEP, `<@&${approvalRoleId()}> a new partnership is waiting for review.`]
        : []),
  ]);
}

// ==========================================
// PARTNERSHIP POST (sent once accepted)
// ==========================================

function partnerPostView(record) {
  const url = normalizeLink(record.link);

  // A real link button when the link is valid, otherwise a normal button that replies with it
  const button = url
    ? new ButtonBuilder().setLabel('Join Server').setStyle(ButtonStyle.Link).setURL(url)
    : new ButtonBuilder()
        .setCustomId('partner_link')
        .setLabel('Server Link')
        .setStyle(ButtonStyle.Secondary);

  return plain([
    '## Partnership',
    SEP,
    record.ad,
    SEP,
    `**Reps:** ${record.reps}\n**Server Link:** ${record.link}`,
    SEP,
    new ActionRowBuilder().addComponents(button),
    ...(PING_TEXT[record.pings] ? [SEP, PING_TEXT[record.pings]] : []),
  ]);
}

// ==========================================
// ACCEPT / DENY
// ==========================================

async function decide(interaction, accepted) {
  const roleId = approvalRoleId();
  const allowed =
    isStaff(interaction.member) ||
    (roleId && interaction.member.roles.cache.has(roleId));

  if (!allowed) {
    return reply(interaction, 'You do not have permission to do that.', { footer: false });
  }

  const submissions = loadStore('partnerships');
  const record = submissions[interaction.message.id];

  if (!record) {
    return reply(interaction, 'I could not find this submission.', { footer: false });
  }

  if (record.status !== 'pending') {
    return reply(interaction, 'This submission has already been handled.', { footer: false });
  }

  if (accepted) {
    const channel = await interaction.client.channels
      .fetch(config.partnership.postChannelId)
      .catch(() => null);

    if (!channel) {
      return reply(
        interaction,
        'I could not find the partnership channel. Check postChannelId in config.js.',
        { footer: false }
      );
    }

    // Only ping when the submitter asked for it. Reps mentioned in the ad are never pinged.
    const posted = await channel.send({
      components: [partnerPostView(record)],
      flags: V2,
      allowedMentions: PING_TEXT[record.pings] ? { parse: ['everyone'] } : { parse: [] },
    });

    // Remember the link so the fallback button can reply with it
    const posts = loadStore('partnerposts');
    posts[posted.id] = { link: record.link };
    saveStore('partnerposts', posts);
  }

  record.status = accepted ? 'accepted' : 'denied';
  record.decidedBy = interaction.user.id;
  saveStore('partnerships', submissions);

  return interaction.update(
    editPayload(
      submissionView(record, {
        disabled: true,
        status: `${accepted ? 'Accepted' : 'Denied'} by <@${interaction.user.id}>`,
      })
    )
  );
}

// ==========================================
// COMMAND
// ==========================================

module.exports = {
  data: new SlashCommandBuilder()
    .setName('partnership-submit')
    .setDescription('Submit a partnership for staff to review')
    .addStringOption((o) =>
      o
        .setName('ad')
        .setDescription('Your server ad (type \\n for a new line)')
        .setRequired(true)
        .setMaxLength(2000)
    )
    .addStringOption((o) =>
      o
        .setName('server_link')
        .setDescription('Invite link to your server')
        .setRequired(true)
        .setMaxLength(200)
    )
    .addStringOption((o) =>
      o
        .setName('reps')
        .setDescription('Representatives, @mention all of them')
        .setRequired(true)
        .setMaxLength(500)
    )
    .addStringOption((o) =>
      o
        .setName('notes')
        .setDescription('Anything staff should know')
        .setMaxLength(1000)
    )
    .addStringOption((o) =>
      o
        .setName('pings')
        .setDescription('Ping when your partnership is posted (default: no pings)')
        .addChoices(
          { name: 'No pings', value: 'none' },
          { name: '@here', value: 'here' },
          { name: '@everyone', value: 'everyone' }
        )
    ),

  async execute(interaction) {
    const channel = await interaction.client.channels
      .fetch(config.partnership.submissionChannelId)
      .catch(() => null);

    if (!channel) {
      return reply(
        interaction,
        'I could not find the submissions channel. Please tell a staff member.'
      );
    }

    const record = {
      ad: unescapeNewlines(interaction.options.getString('ad')),
      link: interaction.options.getString('server_link').trim(),
      reps: interaction.options.getString('reps'),
      notes: unescapeNewlines(interaction.options.getString('notes') ?? ''),
      pings: interaction.options.getString('pings') ?? 'none',
      submitterId: interaction.user.id,
      status: 'pending',
    };

    // Pings High Rankings so someone reviews it
    const msg = await channel.send({
      components: [submissionView(record)],
      flags: V2,
      allowedMentions: approvalRoleId() ? { roles: [approvalRoleId()] } : { parse: [] },
    });

    const submissions = loadStore('partnerships');
    submissions[msg.id] = record;
    saveStore('partnerships', submissions);

    return reply(interaction, 'Your partnership submission has been sent to staff.');
  },

  buttons: {
    partner_accept: (interaction) => decide(interaction, true),
    partner_deny: (interaction) => decide(interaction, false),

    partner_link: (interaction) => {
      const post = loadStore('partnerposts')[interaction.message.id];

      return reply(interaction, post ? post.link : 'I could not find that server link.');
    },
  },
};