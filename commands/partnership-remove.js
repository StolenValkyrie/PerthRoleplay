const { SlashCommandBuilder } = require('discord.js');

const P = require('../lib/partnerships');

// /partnership-remove: take down an active partnership, DM the sender the reason, remove the partner role
module.exports = {
  data: new SlashCommandBuilder()
    .setName('partnership-remove')
    .setDescription('Remove an active partnership and tell the sender why')
    .setDMPermission(false)
    .addIntegerOption((o) =>
      o.setName('case').setDescription('The partnership number, e.g. 12 (see /partnership-list)').setRequired(true).setMinValue(1)
    )
    .addStringOption((o) =>
      o.setName('reason').setDescription('Why it is being removed (the sender is DMed this)').setRequired(true).setMaxLength(500)
    ),

  async execute(interaction) {
    P.startTimer(interaction.client);
    return P.removeCommand(interaction);
  },
};