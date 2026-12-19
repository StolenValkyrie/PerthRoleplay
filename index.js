const { SlashCommandBuilder } = require('discord.js');

const P = require('./core');

// ==========================================
// /partnership-submit  (members)
// Only the server link and the ad are required. The server name and member count
// are read from the invite, so members do not have to type them.
// ==========================================

const submit = {
  data: new SlashCommandBuilder()
    .setName('partnership-submit')
    .setDescription('Submit your server for a partnership')
    .setDMPermission(false)
    .addStringOption((o) =>
      o
        .setName('server_link')
        .setDescription('A permanent invite link to your server')
        .setRequired(true)
        .setMaxLength(200)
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
        .setName('reps')
        .setDescription('Your representatives, @mention them (leave empty if it is just you)')
        .setMaxLength(500)
    )
    .addIntegerOption((o) =>
      o
        .setName('reps_required')
        .setDescription('How many representatives of ours you need in your server')
        .setMinValue(0)
        .setMaxValue(10)
    )
    .addStringOption((o) =>
      o
        .setName('pings')
        .setDescription(
          `Ping when posted (you need ${P.pingRules().here} more members than us for @here, ${P.pingRules().everyone} for @everyone)`
        )
        .addChoices(
          { name: 'No pings', value: 'none' },
          { name: '@here', value: 'here' },
          { name: '@everyone', value: 'everyone' }
        )
    )
    .addStringOption((o) =>
      o.setName('notes').setDescription('Anything staff should know').setMaxLength(1000)
    ),

  async execute(interaction) {
    P.startTimer(interaction.client);
    return P.submit(interaction);
  },

  // Call this from your ready event if you can: require('./commands/partnership').onReady(client)
  // so submissions that run out of time while the bot was offline are handled right away.
  onReady: P.startTimer,

  // All the partnership buttons live here
  buttons: {
    partner_posted: P.onPosted, // "I Posted Our Ad" (in the DM and the ticket)
    partner_accept: (interaction) => P.decide(interaction, true),
    partner_deny: (interaction) => P.decide(interaction, false),
    partner_close: P.onClose,
    partner_link: P.onLinkButton,
  },
};

// ==========================================
// /partnership-ticket  (members, optional)
// ==========================================

const ticket = {
  data: new SlashCommandBuilder()
    .setName('partnership-ticket')
    .setDescription('Open a private ticket to talk to staff about partnerships')
    .setDMPermission(false),

  async execute(interaction) {
    P.startTimer(interaction.client);
    return P.openDiscussionTicket(interaction);
  },
};

// ==========================================
// /partnership-staff  (staff: list, deny, remove, blacklist)
// ==========================================

const staff = {
  data: new SlashCommandBuilder()
    .setName('partnership-staff')
    .setDescription('Manage partnerships (staff only)')
    .setDMPermission(false)
    .addSubcommand((s) =>
      s
        .setName('list')
        .setDescription('See active partnerships and submissions waiting for review')
        .addIntegerOption((o) => o.setName('case').setDescription('Show one submission in detail').setMinValue(1))
    )
    .addSubcommand((s) =>
      s
        .setName('deny')
        .setDescription('Deny a pending submission and tell the sender why')
        .addIntegerOption((o) => o.setName('case').setDescription('The submission number, e.g. 12').setRequired(true).setMinValue(1))
        .addStringOption((o) => o.setName('reason').setDescription('Why (the sender is DMed this)').setRequired(true).setMaxLength(500))
    )
    .addSubcommand((s) =>
      s
        .setName('remove')
        .setDescription('Remove an active partnership and tell the sender why')
        .addIntegerOption((o) => o.setName('case').setDescription('The partnership number (see list)').setRequired(true).setMinValue(1))
        .addStringOption((o) => o.setName('reason').setDescription('Why (the sender is DMed this)').setRequired(true).setMaxLength(500))
    )
    .addSubcommandGroup((g) =>
      g
        .setName('blacklist')
        .setDescription('Block users or servers from partnerships')
        .addSubcommand((s) =>
          s
            .setName('user-add')
            .setDescription('Blacklist a user')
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
            .setDescription('Blacklist a server')
            .addStringOption((o) => o.setName('server_id').setDescription('The server ID').setRequired(true))
            .addStringOption((o) => o.setName('reason').setDescription('Why').setRequired(true).setMaxLength(300))
        )
        .addSubcommand((s) =>
          s
            .setName('server-remove')
            .setDescription('Remove a server from the blacklist')
            .addStringOption((o) => o.setName('server_id').setDescription('The server ID').setRequired(true))
        )
        .addSubcommand((s) => s.setName('list').setDescription('See everything on the blacklist'))
    ),

  async execute(interaction) {
    P.startTimer(interaction.client);
    return P.staffCommand(interaction);
  },
};

module.exports = { submit, ticket, staff };