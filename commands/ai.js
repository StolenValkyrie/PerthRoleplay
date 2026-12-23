const { SlashCommandBuilder } = require('discord.js');

const config = require('../config');

const { payload, editPayload, notice, reply, msgReply, isStaff } = require('../lib/helpers');

const { types, loadTickets, findByChannel, canManage, closeTicket } = require('../lib/tickets');

const { f, mention, quote, t } = require('../lib/logging');

const ai = require('../lib/ai');

const MAX_NOTES = 50;

// ==========================================
// PERMISSIONS
// ==========================================

const canManageAi = (member) =>
  isStaff(member) ||
  (config.ai.managerRoleIds ?? []).some((id) => member?.roles?.cache?.has(id));

const NO_PERMISSION = 'You do not have permission to manage the AI.';

// ==========================================
// MANAGEMENT ACTIONS (shared by slash and prefix)
// Every change is written to the AI log channel.
// ==========================================

const state = (on) => (on ? '🟢 On' : '🔴 Off');

const logChange = (client, userId, change) =>
  ai.logAi(client, 'AI Settings Changed', [
    f('Done by', mention(userId)),
    f('Change', change),
    f('Time', t(Date.now())),
  ]);

function statusText() {
  const settings = ai.loadSettings();
  const chat = ai.chatSettings();

  const typeLines = Object.entries(types).map(
    ([key, type]) => `${type.label}: ${state(ai.typeEnabled(key))}`
  );

  return [
    '# AI Status',
    '',
    `**Overall:** ${state(ai.globalEnabled())}`,
    `**Follow-up replies:** ${state(ai.chatEnabled())}`,
    `**Model:** ${config.ai.model}`,
    `**API key:** ${process.env.GROQ_API_KEY ? 'Set' : '⚠️ Missing (GROQ_API_KEY)'}`,
    `**AI log channel:** ${config.ai.logChannelId ? `<#${config.ai.logChannelId}>` : 'Not set'}`,
    `**Staff notes:** ${settings.notes.length}/${MAX_NOTES}`,
    `**Warnings before it closes a ticket:** ${chat.warnLimit}`,
    `**Max AI messages per ticket:** ${chat.maxReplies}`,
    '',
    '**Ticket types**',
    ...typeLines,
  ].join('\n');
}

async function setPower(client, userId, enabled) {
  const settings = ai.loadSettings();
  settings.enabled = enabled;
  ai.saveSettings(settings);

  await logChange(client, userId, `Turned the AI **${enabled ? 'on' : 'off'}** for every ticket`);

  return `The AI is now **${enabled ? 'on' : 'off'}** for every ticket.`;
}

// Follow-up replies: whether the AI keeps answering after its first message
async function setChat(client, userId, enabled) {
  const settings = ai.loadSettings();
  settings.chat = enabled;
  ai.saveSettings(settings);

  await logChange(client, userId, `Turned AI follow-up replies **${enabled ? 'on' : 'off'}**`);

  return enabled
    ? 'The AI will now keep answering in tickets until staff join. It can escalate, warn and close tickets by itself.'
    : 'The AI will now only post its first response in a ticket.';
}

async function setType(client, userId, key, enabled) {
  const settings = ai.loadSettings();
  settings.types[key] = enabled;
  ai.saveSettings(settings);

  await logChange(
    client,
    userId,
    `Turned the AI **${enabled ? 'on' : 'off'}** for ${types[key].label} tickets`
  );

  return `The AI is now **${enabled ? 'on' : 'off'}** for ${types[key].label} tickets.`;
}

async function addNote(client, userId, text) {
  const settings = ai.loadSettings();

  if (settings.notes.length >= MAX_NOTES) {
    return `You can only have ${MAX_NOTES} notes. Remove one first.`;
  }

  const note = text.slice(0, 500);

  settings.notes.push({ text: note, by: userId, at: Math.floor(Date.now() / 1000) });
  ai.saveSettings(settings);

  await logChange(client, userId, `Added note #${settings.notes.length}\n${quote(note, 500)}`);

  return `Note added (#${settings.notes.length}). The AI will use it from the next response.`;
}

async function removeNote(client, userId, number) {
  const settings = ai.loadSettings();

  if (!Number.isInteger(number) || number < 1 || number > settings.notes.length) {
    return 'There is no note with that number. Use the list command to see them.';
  }

  const [removed] = settings.notes.splice(number - 1, 1);
  ai.saveSettings(settings);

  await logChange(client, userId, `Removed a note\n${quote(removed.text, 500)}`);

  return `Removed note: ${removed.text}`;
}

function listNotes() {
  const { notes } = ai.loadSettings();

  if (!notes.length) return 'There are no staff notes yet.';

  return [
    '# AI Notes',
    '',
    ...notes.map((note, index) => `**${index + 1}.** ${note.text} (<@${note.by}>)`),
  ].join('\n');
}

// Posts an AI response in the ticket the command was used in
async function postHere(channelId, channel, userId) {
  const ticket = findByChannel(loadTickets(), channelId);

  if (!ticket) return 'Use this command inside an open ticket.';

  const result = await ai.postResponse(channel, ticket.id, { force: true, by: userId });

  return result.ok ? 'AI response posted.' : `Could not post an AI response: ${result.reason}.`;
}

// ==========================================
// BUTTONS ON THE AI MESSAGE
// ==========================================

// Information and Disclaimer: anyone who can see the ticket can read them (shown privately)
const info = (interaction) => reply(interaction, ai.infoText());

const disclaimer = (interaction) => reply(interaction, ai.disclaimerText());

// Escalate and This Solved It: the person who opened the ticket or staff only
function withAiTicket(handler) {
  return async (interaction) => {
    const tickets = loadTickets();
    const ticket = findByChannel(tickets, interaction.channelId);

    if (!ticket) return reply(interaction, 'This is not an active ticket.');

    const allowed =
      canManage(interaction.member, ticket) || ticket.openerId === interaction.user.id;

    if (!allowed) {
      return reply(interaction, 'Only the person who opened this ticket or staff can use this button.');
    }

    if (!ticket.ai?.text) {
      return reply(interaction, 'I could not find the AI response for this ticket.');
    }

    return handler(interaction, ticket);
  };
}

const escalate = withAiTicket(async (interaction, ticket) => {
  if (ticket.ai.escalated) {
    return reply(interaction, 'Staff have already been pinged for this ticket.');
  }

  ai.updateAiState(ticket.id, {
    escalated: true,
    escalatedBy: interaction.user.id,
    escalatedAt: Math.floor(Date.now() / 1000),
  });

  await interaction.update(
    editPayload(ai.aiContainer(ticket.ai.text, { escalatedBy: interaction.user.id }))
  );

  const roleIds = types[ticket.type]?.roleIds ?? [];
  const pings = roleIds.map((id) => `<@&${id}>`).join(' ');

  await interaction.channel.send(
    payload(
      notice(
        `${pings ? `${pings} ` : ''}<@${interaction.user.id}> has escalated this ticket and needs a staff member.`
      ),
      { allowedMentions: { roles: roleIds } }
    )
  );

  return ai.logAi(interaction.client, 'Ticket Escalated', [
    ...ai.ticketFields(ticket),
    f('Escalated by', mention(interaction.user.id)),
    f('Staff pinged', roleIds.length ? roleIds.map((id) => `<@&${id}>`).join(' ') : 'None (no roles set)'),
    f('Time', t(Date.now())),
  ]);
});

// Closes the ticket and logs it like any other close, marked as resolved by the AI
const solved = withAiTicket(async (interaction, ticket) => {
  await interaction.update(
    editPayload(ai.aiContainer(ticket.ai.text, { solvedBy: interaction.user.id }))
  );

  await interaction.channel.send(
    payload(
      notice(
        `<@${interaction.user.id}> marked this ticket as solved by the AI assistant. Saving the transcript and closing this ticket...`
      )
    )
  );

  await ai.logAi(interaction.client, 'Ticket Resolved by AI', [
    ...ai.ticketFields(ticket),
    f('Confirmed by', mention(interaction.user.id)),
    f('Escalated first', ticket.ai.escalated ? 'Yes' : 'No'),
    f('Time', t(Date.now())),
  ]);

  return closeTicket(interaction, ticket, 'Resolved by AI assistant', {
    aiResolved: true,
    aiConfirmedBy: interaction.user.id,
  });
});

// ==========================================
// COMMAND
// ==========================================

const typeChoices = Object.entries(types).map(([key, type]) => ({ name: type.label, value: key }));

const PREFIX_USAGE =
  'AI commands:\n' +
  '`>ai status`\n' +
  '`>ai on` / `>ai off`\n' +
  '`>ai chat <on|off>` (follow-up replies after the first message)\n' +
  '`>ai type <general|highrank|directives|internalaffairs> <on|off>`\n' +
  '`>ai note add <text>`\n' +
  '`>ai note remove <number>`\n' +
  '`>ai note list`\n' +
  '`>ai post` (inside a ticket)';

module.exports = {
  data: new SlashCommandBuilder()
    .setName('ai')
    .setDescription('Manage the ticket AI assistant')

    .addSubcommand((sub) => sub.setName('status').setDescription('Show the AI settings'))

    .addSubcommand((sub) =>
      sub
        .setName('power')
        .setDescription('Turn the AI on or off for every ticket')
        .addBooleanOption((option) =>
          option.setName('enabled').setDescription('On or off').setRequired(true)
        )
    )

    .addSubcommand((sub) =>
      sub
        .setName('chat')
        .setDescription('Turn follow-up replies on or off (the AI keeps answering after its first message)')
        .addBooleanOption((option) =>
          option.setName('enabled').setDescription('On or off').setRequired(true)
        )
    )

    .addSubcommand((sub) =>
      sub
        .setName('type')
        .setDescription('Turn the AI on or off for one ticket type')
        .addStringOption((option) =>
          option
            .setName('type')
            .setDescription('Ticket type')
            .setRequired(true)
            .addChoices(...typeChoices)
        )
        .addBooleanOption((option) =>
          option.setName('enabled').setDescription('On or off').setRequired(true)
        )
    )

    .addSubcommand((sub) =>
      sub.setName('post').setDescription('Post an AI response in this ticket')
    )

    .addSubcommandGroup((group) =>
      group
        .setName('note')
        .setDescription('Extra information the AI uses when it answers')
        .addSubcommand((sub) =>
          sub
            .setName('add')
            .setDescription('Add a note')
            .addStringOption((option) =>
              option
                .setName('text')
                .setDescription('What the AI should know')
                .setMaxLength(500)
                .setRequired(true)
            )
        )
        .addSubcommand((sub) =>
          sub
            .setName('remove')
            .setDescription('Remove a note')
            .addIntegerOption((option) =>
              option.setName('number').setDescription('Note number').setMinValue(1).setRequired(true)
            )
        )
        .addSubcommand((sub) => sub.setName('list').setDescription('List all notes'))
    ),

  // Starts listening for follow-up messages in tickets as soon as the bot is ready.
  // Also add this line to your ready event so tickets opened before a restart keep working:
  //   require('./lib/ai').registerListener(client);
  onReady: (client) => ai.registerListener(client),

  // ========================================
  // SLASH COMMAND
  // ========================================

  async execute(interaction) {
    if (!canManageAi(interaction.member)) {
      return reply(interaction, NO_PERMISSION);
    }

    ai.registerListener(interaction.client);

    const client = interaction.client;
    const userId = interaction.user.id;
    const group = interaction.options.getSubcommandGroup(false);
    const sub = interaction.options.getSubcommand();

    if (group === 'note') {
      if (sub === 'add') {
        return reply(interaction, await addNote(client, userId, interaction.options.getString('text')));
      }

      if (sub === 'remove') {
        return reply(
          interaction,
          await removeNote(client, userId, interaction.options.getInteger('number'))
        );
      }

      return reply(interaction, listNotes());
    }

    if (sub === 'status') return reply(interaction, statusText());

    if (sub === 'power') {
      return reply(interaction, await setPower(client, userId, interaction.options.getBoolean('enabled')));
    }

    if (sub === 'chat') {
      return reply(interaction, await setChat(client, userId, interaction.options.getBoolean('enabled')));
    }

    if (sub === 'type') {
      return reply(
        interaction,
        await setType(
          client,
          userId,
          interaction.options.getString('type'),
          interaction.options.getBoolean('enabled')
        )
      );
    }

    // POST
    await reply(interaction, 'Generating an AI response...');

    const text = await postHere(interaction.channelId, interaction.channel, userId);

    return interaction.followUp(payload(notice(text), { ephemeral: true }));
  },

  // ========================================
  // PREFIX COMMAND: >ai
  // ========================================

  prefixCommands: {
    async ai(message, args, rest) {
      if (!canManageAi(message.member)) return msgReply(message, NO_PERMISSION);

      ai.registerListener(message.client);

      const client = message.client;
      const userId = message.author.id;
      const sub = args[0]?.toLowerCase();

      if (!sub || sub === 'status') return msgReply(message, statusText());

      if (sub === 'on' || sub === 'off') {
        return msgReply(message, await setPower(client, userId, sub === 'on'));
      }

      if (sub === 'chat') {
        const value = args[1]?.toLowerCase();

        if (!['on', 'off'].includes(value)) return msgReply(message, PREFIX_USAGE);

        return msgReply(message, await setChat(client, userId, value === 'on'));
      }

      if (sub === 'type') {
        const key = args[1]?.toLowerCase();
        const value = args[2]?.toLowerCase();

        if (!types[key] || !['on', 'off'].includes(value)) {
          return msgReply(message, PREFIX_USAGE);
        }

        return msgReply(message, await setType(client, userId, key, value === 'on'));
      }

      if (sub === 'note') {
        const action = args[1]?.toLowerCase();
        const text = rest.slice(sub.length).trim().slice((action ?? '').length).trim();

        if (action === 'add') {
          return msgReply(
            message,
            text ? await addNote(client, userId, text) : 'Usage: `>ai note add <text>`'
          );
        }

        if (action === 'remove') {
          return msgReply(message, await removeNote(client, userId, Number.parseInt(text, 10)));
        }

        if (action === 'list') return msgReply(message, listNotes());

        return msgReply(message, PREFIX_USAGE);
      }

      if (sub === 'post') {
        return msgReply(message, await postHere(message.channel.id, message.channel, userId));
      }

      return msgReply(message, PREFIX_USAGE);
    },
  },

  buttons: {
    ai_escalate: escalate,
    ai_info: info,
    ai_disclaimer: disclaimer,
    ai_solved: solved,
  },
};