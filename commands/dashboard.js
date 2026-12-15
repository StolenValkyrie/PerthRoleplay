const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
} = require('discord.js');

const config = require('../config');

const {
  SEP,
  V2,
  build,
  card,
  payload,
  editPayload,
  isAdmin,
  msgReply,
} = require('../lib/helpers');

const PER_PAGE = 5;

const PAGES = {
  rules: { title: '# Server Guidelines & Rules', numbered: true },
  gameinfo: { title: '# Game Information & Rules', numbered: true },
  serverinfo: { title: '# Server Information', numbered: false },
};

// ==========================================
// DASHBOARD PANEL
// ==========================================

// Banner, separator, text, separator, 3 grey buttons, separator, footer
function createDashboard() {
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('dashboard_rules')
      .setLabel('Rules')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('dashboard_gameinfo')
      .setLabel('Game Info')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('dashboard_serverinfo')
      .setLabel('Server Information')
      .setStyle(ButtonStyle.Secondary)
  );

  return card({
    top: config.banners.dashboard,
    text: '# Dashboard\n> This is the Perth Roleplay dashboard, please read through the rules for a great time here!',
    rows: [row],
  });
}

// ==========================================
// PAGED REPLIES
// ==========================================

// Title, separator, text, separator, "Page # Out of #", Previous / Next, separator, footer
function buildPage(kind, requestedPage) {
  const { title, numbered } = PAGES[kind];
  const items = config.dashboard[kind] ?? [];

  const total = Math.max(1, Math.ceil(items.length / PER_PAGE));
  const page = Math.min(Math.max(requestedPage, 1), total);

  const start = (page - 1) * PER_PAGE;
  const slice = items.slice(start, start + PER_PAGE);

  const body = slice.length
    ? slice
        .map((item, i) => (numbered ? `**${start + i + 1}.** ${item}` : `- ${item}`))
        .join('\n')
    : '*Nothing has been added yet.*';

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`dashboard_page:${kind}:${page - 1}`)
      .setLabel('Previous Page')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(page <= 1),
    new ButtonBuilder()
      .setCustomId(`dashboard_page:${kind}:${page + 1}`)
      .setLabel('Next Page')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(page >= total)
  );

  return build([title, SEP, body, SEP, `Page ${page} Out of ${total}`, row]);
}

const open = (kind) => (interaction) =>
  interaction.reply(payload(buildPage(kind, 1), { ephemeral: true }));

// ==========================================
// EXPORTS
// ==========================================

module.exports = {
  // Prefix: >dashboard
  prefixCommands: {
    async dashboard(message) {
      if (!isAdmin(message.member)) {
        return msgReply(message, 'You need Administrator permissions to use this command.');
      }

      await message.channel.send({
        components: [createDashboard()],
        flags: V2,
      });

      return msgReply(message, 'Dashboard sent.');
    },
  },

  buttons: {
    dashboard_rules: open('rules'),
    dashboard_gameinfo: open('gameinfo'),
    dashboard_serverinfo: open('serverinfo'),

    // customId looks like dashboard_page:rules:2
    dashboard_page: async (interaction) => {
      const [, kind, page] = interaction.customId.split(':');

      if (!PAGES[kind]) return;

      return interaction.update(editPayload(buildPage(kind, Number(page) || 1)));
    },
  },
};