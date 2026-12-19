const { SlashCommandBuilder } = require('discord.js');

const P = require('../lib/partnerships');

// /partnership-adlink: the partner sends the link to our ad (run it in your partnership ticket)
module.exports = {
  data: new SlashCommandBuilder()
    .setName('partnership-adlink')
    .setDescription('Send the link to our ad that you posted in your server')
    .setDMPermission(false)
    .addStringOption((o) =>
      o
        .setName('link')
        .setDescription('Link to the message where you posted our ad')
        .setRequired(true)
        .setMaxLength(300)
    ),

  async execute(interaction) {
    P.startTimer(interaction.client);
    return P.submitAdLink(interaction);
  },
};