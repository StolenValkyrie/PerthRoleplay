const { SlashCommandBuilder } = require('discord.js');

const P = require('../lib/partnerships');

// /partnership-list: active partners and waiting submissions, or one case in detail
module.exports = {
  data: new SlashCommandBuilder()
    .setName('partnership-list')
    .setDescription('See active partnerships and submissions waiting for review')
    .setDMPermission(false)
    .addIntegerOption((o) =>
      o.setName('case').setDescription('Show one submission in detail').setMinValue(1)
    ),

  async execute(interaction) {
    P.startTimer(interaction.client);
    return P.listCommand(interaction);
  },
};