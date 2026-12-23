const { SlashCommandBuilder } = require('discord.js');

const config = require('../config');

const { payload, editPayload, notice, reply, msgReply, isStaff } = require('../lib/helpers');

const { types, loadTickets, findByChannel, canManage, closeTicket } = require('../lib/tickets');

const { f, mention, quote, t } = require('../lib/logging');

const ai = require('../lib/ai');

const MAX_NOTES = 50;
const MAX_NOTE_LENGTH = 4000; // one note
const MAX_NOTES_TOTAL = config.ai.maxNotesChars ?? 8000; // all notes together (they are sent with every reply)
const MAX_FILE_BYTES = 32 * 1024;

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
    `**Staff notes:** ${settings.notes.length}/${MAX_NOTES} (${noteChars(settings.notes)}/${MAX_NOTES_TOTAL} characters)`,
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

const noteChars = (notes) => notes.reduce((total, note) => total + note.text.length, 0);

const preview = (text, max) => (text.length > max ? `${text.slice(0, max)}...` : text);

// Reads a .txt or .md attachment: { text } or { error }
async function readNoteFile(file) {
  if (!/\.(txt|md)$/i.test(file.name ?? '')) return { error: 'The file must be a .txt or .md file.' };
  if (file.size > MAX_FILE_BYTES) return { error: 'That file is too big.' };

  try {
    const response = await fetch(file.url, { signal: AbortSignal.timeout(10000) });

    if (!response.ok) return { error: 'I could not download that file.' };

    return { text: (await response.text()).trim() };
  } catch {
    return { error: 'I could not download that file.' };
  }
}

async function addNote(client, userId, typed, file) {
  let text = (typed ?? '').trim();

  if (file) {
    const result = await readNoteFile(file);

    if (result.error) return result.error;

    text = [text, result.text].filter(Boolean).join('\n');
  }

  if (!text) return 'Give me some text or attach a .txt file.';

  if (text.length > MAX_NOTE_LENGTH) {
    return `That note is ${text.length} characters. The limit is ${MAX_NOTE_LENGTH}, so split it into two notes.`;
  }

  const settings = ai.loadSettings();

  if (settings.notes.length >= MAX_NOTES) {
    return `You can only have ${MAX_NOTES} notes. Remove one first.`;
  }

  const free = MAX_NOTES_TOTAL - noteChars(settings.notes);

  if (text.length > free) {
    return `Not enough room: this note is ${text.length} characters and ${Math.max(0, free)} are free. Remove or shorten a note first.`;
  }

  settings.notes.push({ text, by: userId, at: Math.floor(Date.now() / 1000) });
  ai.saveSettings(settings);

  await logChange(client, userId, `Added note #${settings.notes.length} (${text.length} characters)\n${quote(text, 1500)}`);

  return `Note added (#${settings.notes.length}, ${text.length} characters). The AI will use it from the next response.`;
}

async function removeNote(client, userId, number) {
  const settings = ai.loadSettings();

  if (!Number.isInteger(number) || number < 1 || number > settings.notes.length) {
    return 'There is no note with that number. Use the list command to see them.';
  }

  const [removed] = settings.notes.splice(number - 1, 1);
  ai.saveSettings(settings);

  await logChange(client, userId, `Removed a note\n${quote(removed.text, 1500)}`);

  return `Removed note: ${preview(removed.text, 1500)}`;
}

// Splits long output into message-sized pieces
function pages(lines, max = 1800) {
  const out = [''];

  for (const line of lines) {
    const last = out.length - 1;

    if (out[last] && out[last].length + line.length + 1 > max) out.push(line);
    else out[last] += `${out[last] ? '\n' : ''}${line}`;
  }

  return out;
}

function listNotes() {
  const { notes } = ai.loadSettings();

  if (!notes.length) return ['There are no staff notes yet.'];

  return pages([
    '# AI Notes',
    '-# Use note view <number> to read a whole note.',
    ...notes.map((note, index) => `**${index + 1}.** ${preview(note.text.replace(/\s+/g, ' '), 150)} (<@${note.by}>)`),
  ]);
}

function viewNote(number) {
  const note = ai.loadSettings().notes[number - 1];

  if (!note) return ['There is no note with that number. Use the list command to see them.'];

  // Break very long lines so each page stays within Discord's limit
  const lines = note.text.split('\n').flatMap((line) => line.match(/.{1,1700}/g) ?? ['']);

  return pages([`**Note #${number}** (added by <@${note.by}>)`, ...lines]);
}

// Posts an AI response in the ticket the command was used in
async function postHere(channelId, channel, userId) {
  const ticket = findByChannel(loadTickets(), channelId);

  if (!ticket) return 'Use this command inside an open ticket.';

  const result = await ai.postResponse(channel, ticket.id, { force: true, by: userId });

  return result.ok ? 'AI response posted.' : `Could not post an AI response: ${result.reason}.`;
}

// Brings the AI back into the ticket without starting the conversation over
async function resumeHere(client, channel, userId) {
  const ticket = findByChannel(loadTickets(), channel.id);

  if (!ticket) return 'Use this command inside an open ticket.';

  const result = await ai.resume(channel, ticket.id);

  if (!result.ok) return `Could not resume the AI: ${result.reason}.`;

  await logChange(client, userId, `Resumed the AI in <#${channel.id}>`);

  return result.answering
    ? 'The AI is back and is answering the last message.'
    : 'The AI is back and will answer the next message.';
}

// ==========================================
// BUTTONS ON THE AI MESSAGES
// ==========================================

// Information and Disclaimer: anyone who can see the ticket can read them (shown privately)
const info = (interaction) => reply(interaction, ai.infoText());

const disclaimer = (interaction) => reply(interaction, ai.disclaimerText());

// Everything else: the person who opened the ticket or staff only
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

    ai.registerListener(interaction.client);

    return handler(interaction, ticket);
  };
}

// Stops double clicks from running the same thing twice
const busy = new Set();

const once = (handler) => async (interaction, ticket) => {
  const key = `${interaction.customId}:${ticket.id}`;

  if (busy.has(key)) return reply(interaction, 'Already working on that.');

  busy.add(key);

  try {
    return await handler(interaction, ticket);
  } finally {
    busy.delete(key);
  }
};

// Updates the clicked message with its own text, or just acknowledges the click
function updateClicked(interaction, ticket, options) {
  const container = ai.renderMessage(ticket, interaction.message.id, options);

  return container ? interaction.update(editPayload(container)) : interaction.deferUpdate();
}

const escalate = withAiTicket(async (interaction, ticket) => {
  if (ticket.ai?.escalated) {
    return reply(interaction, 'Staff have already been pinged for this ticket.');
  }

  ai.updateAiState(ticket.id, {
    escalated: true,
    escalatedBy: interaction.user.id,
    escalatedAt: Math.floor(Date.now() / 1000),
  });

  await updateClicked(interaction, ticket, { escalatedBy: interaction.user.id });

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
const solved = withAiTicket(once(async (interaction, ticket) => {
  await updateClicked(interaction, ticket, { solvedBy: interaction.user.id });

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
    f('Escalated first', ticket.ai?.escalated ? 'Yes' : 'No'),
    f('Time', t(Date.now())),
  ]);

  return closeTicket(interaction, ticket, 'Resolved by AI assistant', {
    aiResolved: true,
    aiConfirmedBy: interaction.user.id,
  });
}));

// Shows the rest of a reply that was cut off
const continueReply = withAiTicket(once(async (interaction, ticket) => {
  if (!ticket.ai?.more?.[interaction.message.id]) {
    return reply(interaction, 'There is nothing more to show for this reply.');
  }

  // Take the Continue button off first
  const { escalated, autoEscalated, escalatedBy } = ticket.ai;
  const status = !escalated ? {} : autoEscalated ? { autoEscalated: true } : { escalatedBy };

  await updateClicked(interaction, ticket, { more: false, ...status });

  try {
    await ai.continueResponse(interaction.channel, ticket.id, interaction.message.id);
  } catch (error) {
    console.error('[ai] Could not continue the reply:', error.message);

    const container = ai.renderMessage(ticket, interaction.message.id);
    if (container) await interaction.message.edit(editPayload(container)).catch(() => null);

    return interaction.followUp(payload(notice('That did not work. Please try Continue again in a minute.'), { ephemeral: true }));
  }

  return undefined;
}));

// Tries again after a failed request
const retry = withAiTicket(once(async (interaction, ticket) => {
  if (ticket.aiOptOut || ticket.ai?.escalated || ticket.ai?.staffJoined || (ticket.claimedBy && !ticket.ai?.resumed)) {
    return reply(interaction, 'The AI has stepped back from this ticket. Staff can bring it back with /ai resume.');
  }

  await interaction.deferUpdate();
  await interaction.message.delete().catch(() => null);

  if (!ticket.ai?.messageId) {
    return ai.postResponse(interaction.channel, ticket.id);
  }

  return ai.answerPending(interaction.channel, ticket.id, { force: true });
}));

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
  '`>ai note view <number>`\n' +
  '`>ai note list`\n' +
  '`>ai post` (inside a ticket, starts over)\n' +
  '`>ai resume` (inside a ticket, carries on)';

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

    .addSubcommand((sub) =>
      sub.setName('resume').setDescription('Bring the AI back into this ticket and carry on')
    )

    .addSubcommandGroup((group) =>
      group
        .setName('note')
        .setDescription('Extra information the AI uses when it answers')
        .addSubcommand((sub) =>
          sub
            .setName('add')
            .setDescription('Add a note (type it or attach a .txt file)')
            .addStringOption((option) =>
              option
                .setName('text')
                .setDescription('What the AI should know')
                .setMaxLength(MAX_NOTE_LENGTH)
            )
            .addAttachmentOption((option) =>
              option.setName('file').setDescription('A .txt or .md file')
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
        .addSubcommand((sub) =>
          sub
            .setName('view')
            .setDescription('Read one note in full')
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
        // Reading a file can take longer than Discord's 3 seconds
        await interaction.deferReply({ flags: 64 });

        const result = await addNote(
          client,
          userId,
          interaction.options.getString('text'),
          interaction.options.getAttachment('file')
        );

        return interaction.editReply(editPayload(notice(result)));
      }

      if (sub === 'remove') {
        return reply(
          interaction,
          await removeNote(client, userId, interaction.options.getInteger('number'))
        );
      }

      const [first, ...others] =
        sub === 'view' ? viewNote(interaction.options.getInteger('number')) : listNotes();

      await reply(interaction, first);

      for (const page of others) {
        await interaction.followUp(payload(notice(page), { ephemeral: true }));
      }

      return undefined;
    }

    if (sub === 'resume') {
      await interaction.deferReply({ flags: 64 });

      return interaction.editReply(editPayload(notice(await resumeHere(client, interaction.channel, userId))));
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
          return msgReply(message, await addNote(client, userId, text, message.attachments.first()));
        }

        if (action === 'remove') {
          return msgReply(message, await removeNote(client, userId, Number.parseInt(text, 10)));
        }

        if (action === 'list' || action === 'view') {
          const list = action === 'view' ? viewNote(Number.parseInt(text, 10)) : listNotes();

          for (const page of list) await msgReply(message, page);

          return undefined;
        }

        return msgReply(message, PREFIX_USAGE);
      }

      if (sub === 'resume') {
        return msgReply(message, await resumeHere(client, message.channel, userId));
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
    ai_continue: continueReply,
    ai_retry: retry,
  },
};