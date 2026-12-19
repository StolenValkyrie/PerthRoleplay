const { SlashCommandBuilder } = require('discord.js');

const P = require('../lib/partnerships');

// /partnership-deny: deny a pending submission and tell the sender why
module.exports = {
  data: new SlashCommandBuilder()
    .setName('partnership-deny')
    .setDescription('Deny a pending partnership and tell the sender why')
    .setDMPermission(false)
    .addIntegerOption((o) =>
      o.setName('case').setDescription('The submission number, e.g. 12').setRequired(true).setMinValue(1)
    )
    .addStringOption((o) =>
      o.setName('reason').setDescription('Why it is being denied (the sender is DMed this)').setRequired(true).setMaxLength(500)
    ),

  async execute(interaction) {
    P.startTimer(interaction.client);
    return P.denyCommand(interaction);
  },
};