const { SlashCommandBuilder } = require('discord.js');

const {
  reply,
  msgReply,
  isStaff,
  loadStore,
  saveStore,
} = require('../lib/helpers');

async function removeInfraction(id) {
  id = id.trim().toUpperCase();

  const records = loadStore('infractions');
  const record = records[id];

  if (!record) {
    return { success: false, id };
  }

  delete records[id];
  saveStore('infractions', records);

  return { success: true, id, record };
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('infraction_remove')
    .setDescription('Remove an infraction record')
    .addStringOption((o) =>
      o
        .setName('id')
        .setDescription('Infraction ID, like INF-7K2QX9')
        .setRequired(true)
    ),

  // Slash: /infraction_remove
  async execute(interaction) {
    if (!isStaff(interaction.member)) {
      return reply(interaction, 'You do not have permission to use this.');
    }

    const result = await removeInfraction(interaction.options.getString('id'));

    if (!result.success) {
      return reply(interaction, `No infraction found with ID **${result.id}**.`);
    }

    return reply(interaction, `Removed infraction **${result.id}** for <@${result.record.userId}>.`);
  },

  // Prefix: >infraction_remove INF-7K2QX9  (also >infractionremove)
  prefixCommands: {
    async infraction_remove(message, args) {
      if (!isStaff(message.member)) {
        return msgReply(message, 'You do not have permission to use this.');
      }

      if (!args[0]) {
        return msgReply(message, 'Usage: `>infraction_remove INF-7K2QX9`');
      }

      const result = await removeInfraction(args[0]);

      if (!result.success) {
        return msgReply(message, `No infraction found with ID **${result.id}**.`);
      }

      return msgReply(message, `Removed infraction **${result.id}** for <@${result.record.userId}>.`);
    },
  },
};