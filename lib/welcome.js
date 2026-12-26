const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');

const config = require('../config');
const { card, payload } = require('./helpers');

const cfg = () => config.welcome ?? {};

const DEFAULT_TEXT = 'Welcome to {{server}}, {{user}}! Enjoy your experience here!';

const listening = new WeakSet();

const isId = (value) => /^\d{17,20}$/.test(String(value ?? ''));

// {{server}} = server name, {{user}} = a mention of the new member
function welcomeText(member) {
  return (cfg().text || DEFAULT_TEXT)
    .replaceAll('{{server}}', member.guild.name)
    .replaceAll('{{user}}', `<@${member.id}>`);
}

// The link buttons from config.welcome.buttons (anything without a label or a real link is skipped)
function linkRow() {
  const buttons = (cfg().buttons ?? [])
    .filter((button) => button?.label && /^https?:\/\//i.test(String(button.url ?? '')))
    .slice(0, 5)
    .map((button) =>
      new ButtonBuilder().setLabel(button.label).setStyle(ButtonStyle.Link).setURL(button.url)
    );

  return buttons.length ? new ActionRowBuilder().addComponents(buttons) : null;
}

// Welcome text, the link buttons, then the footer at the very bottom. No banner, no accent colour.
function welcomeContainer(member) {
  const row = linkRow();

  return card({ text: welcomeText(member), rows: row ? [row] : [] });
}

async function sendWelcome(member) {
  if (!isId(cfg().channelId)) {
    console.warn('[welcome] config.welcome.channelId is not set, so no welcome message was sent.');
    return false;
  }

  const channel = await member.client.channels.fetch(cfg().channelId);

  // Only welcome people who joined the server this channel belongs to
  if (channel.guildId !== member.guild.id) return false;

  await channel.send(
    payload(welcomeContainer(member), {
      // Pings the new member (nobody else)
      allowedMentions: { users: [member.id] },
    })
  );

  return true;
}

// Welcomes every new member. Safe to call more than once.
function registerWelcomer(client) {
  if (listening.has(client)) return;

  listening.add(client);

  client.on('guildMemberAdd', (member) => {
    if (member.user.bot) return;

    sendWelcome(member).catch((error) =>
      console.error('[welcome] Could not send the welcome message:', error.message)
    );
  });

  console.log('[welcome] Welcomer is listening for new members.');
}

const isRegistered = (client) => listening.has(client);

module.exports = { registerWelcomer, isRegistered, sendWelcome, welcomeContainer, welcomeText };