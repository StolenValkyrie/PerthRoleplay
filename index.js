require('dotenv').config();
const fs = require('node:fs');
const path = require('node:path');

const {
  Client,
  Collection,
  Events,
  GatewayIntentBits,
  Partials,
  REST,
  Routes,
  ActivityType,
} = require('discord.js');

const config = require('./config');
const { notice, payload } = require('./lib/helpers');
const logging = require('./lib/logging');
const security = require('./lib/security');

const { BOT_TOKEN, CLIENT_ID, GUILD_ID } = process.env;

if (!BOT_TOKEN || !CLIENT_ID || !GUILD_ID) {
  console.error('Missing BOT_TOKEN, CLIENT_ID or GUILD_ID in environment variables.');
  process.exit(1);
}

// ==========================================
// INTENTS
// ==========================================

// Privileged intents: turn on BOTH of these in the Discord Developer Portal
// (Bot > Privileged Gateway Intents) or the bot will not log in or read prefix commands:
//   - Server Members Intent  (member logs, role changes)
//   - Message Content Intent (prefix commands, message logs)
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildModeration,
    GatewayIntentBits.GuildExpressions,
    GatewayIntentBits.GuildInvites,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
  // Lets the bot log edits and deletes of messages it has not cached
  partials: [Partials.Message, Partials.Channel, Partials.GuildMember, Partials.User],
});

// ==========================================
// COLLECTIONS
// ==========================================

client.commands = new Collection();       // slash commands
client.prefixCommands = new Collection(); // prefix commands (>name)
client.buttons = new Collection();
client.modals = new Collection();
client.selects = new Collection();

// ==========================================
// BOT STATUS ROTATION
// ==========================================

const STATUS_INTERVAL = 10 * 1000;

let statusIndex = 0;

function updateBotStatus() {
  try {
    const guild = client.guilds.cache.get(GUILD_ID);

    const totalMembers = guild?.memberCount ?? 0;

    const statuses = [
      {
        name: `${totalMembers} Members`,
        type: ActivityType.Watching,
      },
      {
        name: 'Perth Roleplay',
        type: ActivityType.Watching,
      },
    ];

    const currentStatus = statuses[statusIndex];

    client.user.setActivity(currentStatus.name, {
      type: currentStatus.type,
    });

    console.log(`[status] Updated: ${currentStatus.name}`);

    statusIndex = (statusIndex + 1) % statuses.length;
  } catch (error) {
    console.error('[status] Failed:', error);
  }
}

// ==========================================
// LOAD COMMANDS
// ==========================================

// A command is an object that has:
//   data + execute     -> a slash command
//   prefixCommands     -> { name: async (message, args, rest) => {} } prefix commands
//   buttons / modals / selects / ready (or onReady)
//
// A file in commands/ can export ONE command (module.exports = { data, execute, ... })
// or SEVERAL (module.exports = { submit, ticket, staff }), each one a command object.
const commandsPath = path.join(__dirname, 'commands');
const loaded = [];

const isCommand = (c) =>
  Boolean(c) &&
  typeof c === 'object' &&
  (('data' in c && 'execute' in c) || Object.keys(c.prefixCommands ?? {}).length > 0);

for (const file of fs.readdirSync(commandsPath).filter((f) => f.endsWith('.js'))) {
  let exported;

  try {
    exported = require(path.join(commandsPath, file));
  } catch (error) {
    console.error(`[ERROR] Could not load commands/${file}:`, error);
    continue;
  }

  const commands = isCommand(exported)
    ? [exported]
    : Object.values(exported ?? {}).filter(isCommand);

  if (!commands.length) {
    console.warn(`[WARN] ${file} has no slash command ("data" + "execute") or "prefixCommands".`);
    continue;
  }

  for (const command of commands) {
    if ('data' in command && 'execute' in command) {
      client.commands.set(command.data.name, command);
    }

    for (const [name, handler] of Object.entries(command.prefixCommands ?? {})) {
      client.prefixCommands.set(name.toLowerCase(), handler);
    }

    for (const [id, handler] of Object.entries(command.buttons ?? {})) {
      client.buttons.set(id, handler);
    }

    for (const [id, handler] of Object.entries(command.modals ?? {})) {
      client.modals.set(id, handler);
    }

    for (const [id, handler] of Object.entries(command.selects ?? {})) {
      client.selects.set(id, handler);
    }

    loaded.push({ file, command });
  }
}

console.log(
  `[commands] Loaded ${client.commands.size} slash command(s): ${[...client.commands.keys()].join(', ') || 'none'}`
);

// ==========================================
// REGISTER SLASH COMMANDS
// ==========================================

async function registerCommands() {
  const rest = new REST().setToken(BOT_TOKEN);
  const body = client.commands.map((command) => command.data.toJSON());

  await rest.put(
    Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID),
    { body }
  );

  console.log(`Registered ${body.length} command(s) to guild ${GUILD_ID}.`);
}

// ==========================================
// BOT READY
// ==========================================

client.once(Events.ClientReady, async (c) => {
  console.log(`Logged in as ${c.user.tag}`);

  // Start statuses immediately, independently of member fetching.
  updateBotStatus();
  setInterval(updateBotStatus, STATUS_INTERVAL);

  try {
    await registerCommands();
  } catch (error) {
    console.error('Failed to register commands:', error);
  }

  for (const { file, command } of loaded) {
    try {
      const onReady = command.ready ?? command.onReady;
      await onReady?.(c);
    } catch (error) {
      console.error(`ready() failed for ${file}:`, error);
    }
  }
});

// ==========================================
// INTERACTION HANDLING
// ==========================================

async function run(interaction, handler) {
  try {
    await handler(interaction);
  } catch (error) {
    console.error(error);

    const alreadyReplied = interaction.replied || interaction.deferred;

    // The first reply gets the footer, follow-ups do not.
    const msg = payload(
      notice('Something went wrong. Please try again.', { footer: !alreadyReplied }),
      { ephemeral: true }
    );

    if (alreadyReplied) {
      await interaction.followUp(msg).catch(() => {});
    } else {
      await interaction.reply(msg).catch(() => {});
    }
  }
}

const findHandler = (map, customId) =>
  map.get(customId) ?? map.get(customId.split(':')[0]);

client.on(Events.InteractionCreate, async (interaction) => {
  let handler;

  if (interaction.isChatInputCommand()) {
    handler = client.commands.get(interaction.commandName)?.execute;
    logging.logSlashCommand(interaction);
  } else if (interaction.isButton()) {
    handler = findHandler(client.buttons, interaction.customId);
  } else if (interaction.isStringSelectMenu()) {
    handler = findHandler(client.selects, interaction.customId);
  } else if (interaction.isModalSubmit()) {
    handler = findHandler(client.modals, interaction.customId);
  }

  if (handler) {
    await run(interaction, handler);
  }
});

// ==========================================
// PREFIX COMMAND HANDLING
// ==========================================

client.on(Events.MessageCreate, async (message) => {
  if (message.author.bot || !message.guild) return;
  if (!message.content.startsWith(config.prefix)) return;

  const raw = message.content.slice(config.prefix.length).trim();
  if (!raw) return;

  const name = raw.split(/\s+/)[0].toLowerCase();
  const handler = client.prefixCommands.get(name);

  if (!handler) return;

  logging.logPrefixCommand(message, name, raw.slice(name.length).trim());

  // rest keeps the original spacing and line breaks, args is rest split on spaces
  const rest = raw.slice(name.length).trim();
  const args = rest ? rest.split(/\s+/) : [];

  try {
    await handler(message, args, rest);
  } catch (error) {
    console.error(`[prefix] ${name} failed:`, error);

    await message
      .reply(payload(notice('Something went wrong. Please try again.')))
      .catch(() => {});
  }
});

// ==========================================
// LOGGING AND SECURITY CHANNEL
// ==========================================

logging.register(client);
security.register(client);

// ==========================================
// LOGIN
// ==========================================

client.login(BOT_TOKEN);