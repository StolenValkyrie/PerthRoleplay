const { SlashCommandBuilder } = require('discord.js');

const {
  reply,
  msgReply,
  isStaff,
  loadStore,
  truncate,
} = require('../lib/helpers');

const { TYPES, typeLabel } = require('../lib/infractions');
const targets = require('../lib/targets');

// ==========================================
// GET USER INFRACTIONS
// ==========================================

function getInfractions(userId) {
  return Object.values(loadStore('infractions'))
    .filter((r) => r.userId === userId)
    .sort((a, b) => b.date - a.date);
}

// ==========================================
// FORMAT INFRACTIONS
// ==========================================

function formatInfractions(user, records) {
  if (!records.length) {
    return `<@${user.id}> has no infractions.`;
  }

  // "Notice: 1 • Warning: 2 • Strike: 0 • Termination: 0"
  const counts = Object.entries(TYPES).map(
    ([key, { label }]) => `${label}: ${records.filter((r) => r.type === key).length}`
  );

  const older = records.filter((r) => !TYPES[r.type]).length;
  if (older) counts.push(`Older: ${older}`);

  const lines = records
    .slice(0, 10)
    .map(
      (r) =>
        `\`${r.id}\` **${typeLabel(r.type)}** <t:${r.date}:d> by <@${r.staffId}>: ${truncate(r.reason, 80)}` +
        (r.notes ? `\n> Notes: ${truncate(r.notes, 80)}` : '')
    );

  const more = records.length > 10 ? `\nShowing the latest 10 of ${records.length}.` : '';

  return (
    `**Infractions for <@${user.id}>** (${records.length})\n` +
    `${counts.join(' • ')}\n\n` +
    `${lines.join('\n')}${more}`
  );
}

// ==========================================
// COMMAND
// ==========================================

module.exports = {
  data: new SlashCommandBuilder()
    .setName('infractions')
    .setDescription("View a member's infractions")
    .addUserOption((o) =>
      o.setName('user').setDescription('Member to look up').setRequired(true)
    ),

  // Slash: /infractions
  async execute(interaction) {
    if (!isStaff(interaction.member)) {
      return reply(interaction, 'You do not have permission to use this.');
    }

    const user = interaction.options.getUser('user');

    return reply(interaction, formatInfractions(user, getInfractions(user.id)));
  },

  // Prefix: >infractions <member>   (partial usernames work)
  prefixCommands: {
    async infractions(message, args, rest) {
      if (!isStaff(message.member)) {
        return msgReply(message, 'You do not have permission to use this.');
      }

      const { query } = targets.splitTarget(rest);

      if (!query) {
        return msgReply(message, 'Usage: `>infractions <member>`\nPartial usernames work.');
      }

      return targets.withTarget(message, query, { partial: true, allowOutsider: true }, (target, ctx) =>
        ctx.reply(formatInfractions(target.user, getInfractions(target.id)))
      );
    },
  },
};