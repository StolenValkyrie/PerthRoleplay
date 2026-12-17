const { SlashCommandBuilder } = require('discord.js');

const {
  reply,
  msgReply,
  isStaff,
  loadStore,
  truncate,
} = require('../lib/helpers');

const targets = require('../lib/targets');

function getPromotions(userId) {
  return Object.values(loadStore('promotions'))
    .filter((record) => record.userId === userId)
    .sort((a, b) => b.date - a.date);
}

function formatPromotions(user, records) {
  if (!records.length) {
    return `<@${user.id}> has no promotions.`;
  }

  const lines = records
    .slice(0, 10)
    .map(
      (record) =>
        `\`${record.id}\` <t:${record.date}:d> to **${record.rankName}** by <@${record.staffId}>: ${truncate(record.reason, 80)}`
    );

  const more =
    records.length > 10 ? `\nShowing the latest 10 of ${records.length}.` : '';

  return (
    `**Promotions for <@${user.id}>** (${records.length})\n` +
    `${lines.join('\n')}${more}`
  );
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('promotions')
    .setDescription("View a member's promotions")
    .addUserOption((option) =>
      option.setName('user').setDescription('Member to look up').setRequired(true)
    ),

  // Slash: /promotions
  async execute(interaction) {
    if (!isStaff(interaction.member)) {
      return reply(interaction, 'You do not have permission to use this.');
    }

    const user = interaction.options.getUser('user');

    return reply(interaction, formatPromotions(user, getPromotions(user.id)));
  },

  // Prefix: >promotions <member>   (partial usernames work)
  prefixCommands: {
    async promotions(message, args, rest) {
      if (!isStaff(message.member)) {
        return msgReply(message, 'You do not have permission to use this.');
      }

      const { query } = targets.splitTarget(rest);

      if (!query) {
        return msgReply(message, 'Usage: `>promotions <member>`\nPartial usernames work.');
      }

      return targets.withTarget(message, query, { partial: true, allowOutsider: true }, (target, ctx) =>
        ctx.reply(formatPromotions(target.user, getPromotions(target.id)))
      );
    },
  },
};