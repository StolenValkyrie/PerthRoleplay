// commands/ticketunlock.js  (/ticketunlock)
const { SlashCommandBuilder } = require('discord.js');
const bulk = require('./bulkclose');

module.exports = {
  data: new SlashCommandBuilder().setName('ticketunlock').setDescription('Allow new tickets again'),

  execute: (interaction) => bulk.fromSlash(interaction, bulk.unlockTickets),
};