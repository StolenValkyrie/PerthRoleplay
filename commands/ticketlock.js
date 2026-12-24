// commands/ticketlock.js  (/ticketlock)
const { SlashCommandBuilder } = require('discord.js');
const bulk = require('./bulkclose');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('ticketlock')
    .setDescription('Stop new tickets from being opened')
    .addStringOption((o) =>
      o.setName('reason').setDescription('Why tickets are locked').setRequired(true).setMaxLength(500)
    ),

  execute: (interaction) =>
    bulk.fromSlash(interaction, bulk.lockTickets, interaction.options.getString('reason')),
};