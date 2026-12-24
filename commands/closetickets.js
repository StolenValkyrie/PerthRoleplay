// commands/closetickets.js  (/closetickets)
const { SlashCommandBuilder } = require('discord.js');
const bulk = require('./bulkclose');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('closetickets')
    .setDescription('Close all or selected tickets (needs approval)')
    .addStringOption((o) =>
      o
        .setName('what')
        .setDescription('all, a ticket type, ticket channels/IDs, or cancel')
        .setRequired(true)
        .setMaxLength(1000)
    )
    .addStringOption((o) => o.setName('reason').setDescription('Reason for closing').setMaxLength(500)),

  execute: (interaction) =>
    bulk.fromSlash(interaction, bulk.closeRequest, interaction.options.getString('what').trim(), {
      slashReason: interaction.options.getString('reason') ?? '',
    }),
};