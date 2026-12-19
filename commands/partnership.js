const { SlashCommandBuilder } = require('discord.js');

const P = require('../lib/partnerships');

// /partnership-submit. All the logic lives in lib/partnerships.js.
module.exports = {
  data: new SlashCommandBuilder()
    .setName('partnership-submit')
    .setDescription('Submit a partnership for staff to review')
    .setDMPermission(false)
    .addStringOption((o) =>
      o.setName('server_name').setDescription('The name of your server').setRequired(true).setMaxLength(100)
    )
    .addIntegerOption((o) =>
      o
        .setName('member_count')
        .setDescription('How many members your server has')
        .setRequired(true)
        .setMinValue(1)
        .setMaxValue(100000000)
    )
    .addStringOption((o) =>
      o
        .setName('category')
        .setDescription('What your server is about')
        .setRequired(true)
        .addChoices(...P.CATEGORIES.map((c) => ({ name: c, value: c })))
    )
    .addStringOption((o) =>
      o
        .setName('ad')
        .setDescription('Your server ad (type \\n for a new line)')
        .setRequired(true)
        .setMaxLength(2000)
    )
    .addStringOption((o) =>
      o
        .setName('server_link')
        .setDescription('A permanent invite link to your server')
        .setRequired(true)
        .setMaxLength(200)
    )
    .addStringOption((o) =>
      o
        .setName('reps')
        .setDescription('Your representatives, @mention all of them')
        .setRequired(true)
        .setMaxLength(500)
    )
    .addIntegerOption((o) =>
      o
        .setName('reps_required')
        .setDescription('How many representatives of ours you need in your server (0 if none)')
        .setRequired(true)
        .setMinValue(0)
        .setMaxValue(10)
    )
    .addStringOption((o) =>
      o.setName('notes').setDescription('Anything staff should know').setMaxLength(1000)
    )
    .addStringOption((o) =>
      o
        .setName('pings')
        .setDescription('Ping when your partnership is posted (@here needs 10+ members, @everyone 20+)')
        .addChoices(
          { name: 'No pings', value: 'none' },
          { name: '@here', value: 'here' },
          { name: '@everyone', value: 'everyone' }
        )
    ),

  async execute(interaction) {
    P.startTimer(interaction.client);
    return P.submit(interaction);
  },

  // Call this from your ready event if you can: require('./commands/partnership').onReady(client)
  // so submissions that run out of time while the bot was offline are handled right away.
  onReady: P.startTimer,

  buttons: {
    partner_accept: (interaction) => P.decide(interaction, true),
    partner_deny: (interaction) => P.decide(interaction, false),
    partner_link: P.onLinkButton,
    partner_close: P.onClose,
  },
};