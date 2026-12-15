const { SlashCommandBuilder } = require('discord.js');

const {
  reply,
  msgReply,
  isStaff,
  loadStore,
  truncate,
} = require('../lib/helpers');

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

async function resolveUser(message, argument) {
  const mentionedUser = message.mentions.users.first();

  if (mentionedUser) return mentionedUser;
  if (!argument) return null;

  const userId = argument.replace(/[<@!>]/g, '');

  if (!/^\d{17,20}$/.test(userId)) return null;

  return message.client.users.fetch(userId).catch(() => null);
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

  // Prefix: >promotions @user
  prefixCommands: {
    async promotions(message, args) {
      if (!isStaff(message.member)) {
        return msgReply(message, 'You do not have permission to use this.');
      }

      const user = await resolveUser(message, args[0]);

      if (!user) {
        return msgReply(message, 'Usage: `>promotions @user`\nYou can also provide a user ID.');
      }

      return msgReply(message, formatPromotions(user, getPromotions(user.id)));
    },
  },
};