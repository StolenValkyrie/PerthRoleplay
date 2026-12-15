const { SlashCommandBuilder } = require('discord.js');

const {
  reply,
  msgReply,
  isStaff,
  loadStore,
  truncate,
} = require('../lib/helpers');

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

  const lines = records
    .slice(0, 10)
    .map(
      (r) =>
        `\`${r.id}\` <t:${r.date}:d> by <@${r.staffId}>: ${truncate(r.reason, 80)}`
    );

  const more = records.length > 10 ? `\nShowing the latest 10 of ${records.length}.` : '';

  return (
    `**Infractions for <@${user.id}>** (${records.length})\n` +
    `${lines.join('\n')}${more}`
  );
}

// ==========================================
// PREFIX USER RESOLVER
// ==========================================

async function resolveUser(message, argument) {
  const mentionedUser = message.mentions.users.first();

  if (mentionedUser) return mentionedUser;
  if (!argument) return null;

  const userId = argument.replace(/[<@!>]/g, '');

  if (!/^\d{17,20}$/.test(userId)) return null;

  return message.client.users.fetch(userId).catch(() => null);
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

  // Prefix: >infractions @user
  prefixCommands: {
    async infractions(message, args) {
      if (!isStaff(message.member)) {
        return msgReply(message, 'You do not have permission to use this.');
      }

      const user = await resolveUser(message, args[0]);

      if (!user) {
        return msgReply(message, 'Usage: `>infractions @user`\nYou can also provide a user ID.');
      }

      return msgReply(message, formatInfractions(user, getInfractions(user.id)));
    },
  },
};