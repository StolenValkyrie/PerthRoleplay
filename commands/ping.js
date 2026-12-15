const { SlashCommandBuilder } = require('discord.js');

const { payload, notice, msgReply } = require('../lib/helpers');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('ping')
    .setDescription("Check the bot's latency"),

  // Slash command: /ping
  async execute(interaction) {
    return interaction.reply(
      payload(notice(`Pong! ${interaction.client.ws.ping}ms`))
    );
  },

  // Prefix command: >ping
  prefixCommands: {
    async ping(message) {
      return msgReply(message, `Pong! ${message.client.ws.ping}ms`);
    },
  },
};