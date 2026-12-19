const { SlashCommandBuilder } = require('discord.js');

const P = require('../lib/partnerships');

// /partnership-blacklist: block users or servers from submitting partnerships
module.exports = {
  data: new SlashCommandBuilder()
    .setName('partnership-blacklist')
    .setDescription('Manage the partnership blacklist')
    .setDMPermission(false)
    .addSubcommand((s) =>
      s
        .setName('user-add')
        .setDescription('Blacklist a user from partnerships')
        .addUserOption((o) => o.setName('user').setDescription('The user').setRequired(true))
        .addStringOption((o) => o.setName('reason').setDescription('Why').setRequired(true).setMaxLength(300))
    )
    .addSubcommand((s) =>
      s
        .setName('user-remove')
        .setDescription('Remove a user from the blacklist')
        .addUserOption((o) => o.setName('user').setDescription('The user').setRequired(true))
    )
    .addSubcommand((s) =>
      s
        .setName('server-add')
        .setDescription('Blacklist a server from partnerships')
        .addStringOption((o) => o.setName('server_id').setDescription('The server ID').setRequired(true))
        .addStringOption((o) => o.setName('reason').setDescription('Why').setRequired(true).setMaxLength(300))
    )
    .addSubcommand((s) =>
      s
        .setName('server-remove')
        .setDescription('Remove a server from the blacklist')
        .addStringOption((o) => o.setName('server_id').setDescription('The server ID').setRequired(true))
    )
    .addSubcommand((s) => s.setName('list').setDescription('See everything on the blacklist')),

  async execute(interaction) {
    P.startTimer(interaction.client);
    return P.blacklistCommand(interaction);
  },
};