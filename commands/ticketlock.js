// commands/ticketlock.js  (/ticketlock)
const { SlashCommandBuilder } = require('discord.js');
const bulk = require('./bulkclose');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('ticketlock')
    .setDescription('Stop new tickets from being opened')
    .addStringOption((o) =>
      o.setName('reason').setDescription('Why tickets are locked').setRequired(true).setMaxLength(500)
    )
    .addStringOption((o) =>
      o.setName('duration').setDescription('Unlock automatically after, e.g. 12h, 3d, 2w').setMaxLength(20)
    ),

  execute: (interaction) =>
    bulk.fromSlash(interaction, bulk.lockTickets, interaction.options.getString('reason'), {
      duration: interaction.options.getString('duration') ?? '',
    }),
};