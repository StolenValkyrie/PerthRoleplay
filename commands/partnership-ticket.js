const { SlashCommandBuilder } = require('discord.js');

const P = require('../lib/partnerships');

// /partnership-ticket: a private ticket to talk with staff about partnerships (no submission needed)
module.exports = {
  data: new SlashCommandBuilder()
    .setName('partnership-ticket')
    .setDescription('Open a private ticket to talk to staff about partnerships')
    .setDMPermission(false),

  async execute(interaction) {
    P.startTimer(interaction.client);
    return P.openDiscussionTicket(interaction);
  },
};