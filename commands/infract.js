const { SlashCommandBuilder } = require('discord.js');

const config = require('../config');

const {
  V2,
  card,
  reply,
  isStaff,
  loadStore,
  saveStore,
  randomId,
} = require('../lib/helpers');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('infract')
    .setDescription('Issue an infraction to a member')
    .addUserOption((o) =>
      o.setName('user').setDescription('Member being infracted').setRequired(true)
    )
    .addStringOption((o) =>
      o.setName('reason').setDescription('Reason for the infraction').setRequired(true)
    ),

  async execute(interaction) {
    if (!isStaff(interaction.member)) {
      return reply(interaction, 'You do not have permission to use this.');
    }

    const user = interaction.options.getUser('user');
    const reason = interaction.options.getString('reason');

    // Where the infraction message goes (falls back to this channel if no ID is set)
    const channel = config.infractionChannelId
      ? await interaction.client.channels.fetch(config.infractionChannelId).catch(() => null)
      : interaction.channel;

    if (!channel) {
      return reply(
        interaction,
        'I could not find the infractions channel. Check infractionChannelId in config.js and that I can see that channel.'
      );
    }

    const container = card({
      top: config.banners.infraction,
      text:
        `# Infractions\n<@${user.id}> has been infracted.\n\n` +
        `**Reason:**\n${reason}\n\n` +
        'Please make sure to follow staff rules, and avoid infractions.',
    });

    await channel.send({
      components: [container],
      flags: V2,
      allowedMentions: { users: [user.id] },
    });

    // Keep a record for /infractions and /infraction_remove
    const records = loadStore('infractions');
    const id = randomId('INF', records);

    records[id] = {
      id,
      userId: user.id,
      staffId: interaction.user.id,
      reason,
      date: Math.floor(Date.now() / 1000),
    };

    saveStore('infractions', records);

    return reply(interaction, `Infraction posted in ${channel} (${id}).`);
  },
};