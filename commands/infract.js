const { SlashCommandBuilder } = require('discord.js');

const config = require('../config');

const {
  V2,
  card,
  reply,
  msgReply,
  isStaff,
  loadStore,
  saveStore,
  randomId,
  when,
} = require('../lib/helpers');

const { TYPES, typeLabel, typeChoices } = require('../lib/infractions');
const targets = require('../lib/targets');

// ==========================================
// ISSUE AN INFRACTION (used by the slash and prefix command)
// ==========================================

// Returns { ok, text }
async function issue({ client, fallbackChannel, staffId, user, type, reason, notes }) {
  const label = typeLabel(type);

  // Where the infraction message goes (falls back to this channel if no ID is set)
  const channel = config.infractionChannelId
    ? await client.channels.fetch(config.infractionChannelId).catch(() => null)
    : fallbackChannel;

  if (!channel) {
    return {
      ok: false,
      text: 'I could not find the infractions channel. Check infractionChannelId in config.js and that I can see that channel.',
    };
  }

  const date = Math.floor(Date.now() / 1000);

  const container = card({
    top: config.banners.infraction,
    text:
      `# Infractions\n<@${user.id}> has been issued a **${label}**.\n\n` +
      `**Type:** ${label}\n` +
      `**Date:** ${when(date * 1000)}\n\n` +
      `**Reason:**\n${reason}\n\n` +
      (notes ? `**Notes:**\n${notes}\n\n` : '') +
      'Please make sure to follow staff rules, and avoid infractions.',
  });

  await channel.send({
    components: [container],
    flags: V2,
    allowedMentions: { users: [user.id] },
  });

  // Keep a record for /infractions and /infraction_remove
  const records = loadStore('infractions');
  const id = randomId('INF', records);

  records[id] = { id, userId: user.id, staffId, type, reason, notes, date };

  saveStore('infractions', records);

  return { ok: true, text: `${label} posted in ${channel} (${id}).` };
}

// "strike", "Strike" or "STRIKE" -> 'strike'
function findType(input) {
  const wanted = String(input ?? '').toLowerCase();

  return (
    Object.entries(TYPES).find(
      ([key, { label }]) => key === wanted || label.toLowerCase() === wanted
    )?.[0] ?? null
  );
}

// ==========================================
// COMMAND
// ==========================================

module.exports = {
  data: new SlashCommandBuilder()
    .setName('infract')
    .setDescription('Issue an infraction to a member')
    .addUserOption((o) =>
      o.setName('user').setDescription('Member being infracted').setRequired(true)
    )
    .addStringOption((o) =>
      o
        .setName('type')
        .setDescription('Type of infraction')
        .setRequired(true)
        .addChoices(...typeChoices())
    )
    .addStringOption((o) =>
      o.setName('reason').setDescription('Reason for the infraction').setRequired(true)
    )
    .addStringOption((o) =>
      o
        .setName('notes')
        .setDescription('Extra notes about this infraction')
        .setMaxLength(500)
    ),

  // Slash: /infract
  async execute(interaction) {
    if (!isStaff(interaction.member)) {
      return reply(interaction, 'You do not have permission to use this.');
    }

    const result = await issue({
      client: interaction.client,
      fallbackChannel: interaction.channel,
      staffId: interaction.user.id,
      user: interaction.options.getUser('user'),
      type: interaction.options.getString('type'),
      reason: interaction.options.getString('reason'),
      notes: interaction.options.getString('notes') ?? '',
    });

    return reply(interaction, result.text);
  },

  // Prefix: >infract <member> <type> <reason> | <notes>   (partial usernames work)
  prefixCommands: {
    async infract(message, args, rest) {
      if (!isStaff(message.member)) {
        return msgReply(message, 'You do not have permission to use this.');
      }

      const usage =
        'Usage: `>infract <member> <type> <reason> | <notes>`\n' +
        `Types: ${Object.values(TYPES).map((t) => t.label).join(', ')}\n` +
        'Notes are optional. Example: `>infract alex strike Broke staff rules | Second offence`';

      const { query, remainder } = targets.splitTarget(rest);
      const [typeInput, ...more] = remainder.split(/\s+/);
      const type = findType(typeInput);

      const [reasonPart, ...notesParts] = more.join(' ').split(/\s+\|\s+/);
      const reason = reasonPart.trim();
      const notes = notesParts.join(' | ').trim();

      if (!query || !type || !reason) return msgReply(message, usage);

      return targets.withTarget(message, query, { partial: true }, async (target, ctx) => {
        const result = await issue({
          client: message.client,
          fallbackChannel: message.channel,
          staffId: message.author.id,
          user: target.user,
          type,
          reason,
          notes,
        });

        return ctx.reply(result.text);
      });
    },
  },
};