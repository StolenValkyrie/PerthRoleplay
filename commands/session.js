const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  SlashCommandBuilder,
} = require('discord.js');

const config = require('../lib/config');

const {
  V2,
  card,
  notice,
  payload,
  editPayload,
  reply,
  msgReply,
  isStaff,
  loadStore,
  saveStore,
} = require('../lib/helpers');

const UPDATE_MS = 60 * 1000;

let S = loadStore('session') || {};

const save = () => saveStore('session', S);

const ping = () => `<@&${config.sessionPingRoleId}>`;

// ==========================================
// ROBLOX GAME INFO
// ==========================================

let universeId = null;

async function getGameInfo() {
  const placeId = config.robloxPlaceId;

  if (!placeId) return null;

  try {
    if (!universeId) {
      const res = await fetch(
        `https://apis.roblox.com/universes/v1/places/${placeId}/universe`
      );

      if (!res.ok) return null;

      const data = await res.json();
      universeId = data.universeId;

      if (!universeId) return null;
    }

    const res = await fetch(
      `https://games.roblox.com/v1/games?universeIds=${universeId}`
    );

    if (!res.ok) return null;

    const data = await res.json();
    const game = data.data?.[0];

    if (!game) return null;

    return {
      name: game.name,
      playing: game.playing,
      maxPlayers: game.maxPlayers,
    };
  } catch (err) {
    console.error('Roblox game lookup failed:', err.message);
    return null;
  }
}

// ==========================================
// MESSAGE BUILDERS
// ==========================================

const banner = () => config.banners.session;

function buildVote(count, target) {
  return card({
    top: banner(),
    text: `# Session Vote\nVote for a session to occur today!\n\n${ping()}`,
    rows: [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('session_vote')
          .setLabel(`${count}/${target} Votes`)
          .setStyle(ButtonStyle.Primary)
      ),
    ],
  });
}

function buildStart(count, ended = false) {
  return card({
    top: banner(),
    text:
      '# Session Start\nA session has started up! Join for some amazing roleplays and a great time!\n\n' +
      `${ping()} @here`,
    rows: [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('session_count')
          .setLabel(ended ? 'Session ended' : `${count ?? '?'} Members In-Game`)
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(true),

        new ButtonBuilder()
          .setCustomId('session_info')
          .setLabel('Server Info')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(ended)
      ),
    ],
  });
}

function buildStop(peak) {
  return card({
    top: banner(),
    text:
      '# Session Stop\nThank you for joining our session today! ' +
      `We reached a peak of ${peak ?? 'N/A'}! Please wait for our next session as the server may be down.`,
  });
}

// ==========================================
// SESSION LOOP
// ==========================================

let timer = null;

function startLoop(client) {
  clearInterval(timer);

  timer = setInterval(async () => {
    if (!S.active) {
      clearInterval(timer);
      timer = null;
      return;
    }

    const info = await getGameInfo();

    if (!info) return;

    S.count = info.playing;
    S.peak = Math.max(S.peak ?? 0, info.playing);

    save();

    try {
      const channel = await client.channels.fetch(S.channelId);
      const msg = await channel.messages.fetch(S.startMessageId);

      await msg.edit({
        components: [buildStart(S.count)],
        flags: V2,
      });
    } catch (err) {
      console.error('Could not update session message:', err.message);
    }
  }, UPDATE_MS);
}

// ==========================================
// START SESSION
// ==========================================

async function startSession(channel) {
  const info = await getGameInfo();
  const count = info?.playing ?? null;

  const msg = await channel.send({
    components: [buildStart(count)],
    flags: V2,
    allowedMentions: {
      parse: ['roles', 'everyone'],
    },
  });

  S = {
    active: true,
    channelId: channel.id,
    startMessageId: msg.id,
    peak: count ?? 0,
    count,
  };

  save();
  startLoop(channel.client);
}

// ==========================================
// STOP SESSION
// ==========================================

async function stopSession(client) {
  const info = await getGameInfo();

  const peak = Math.max(S.peak ?? 0, info?.playing ?? 0);

  const channel = await client.channels.fetch(S.channelId);

  try {
    const msg = await channel.messages.fetch(S.startMessageId);

    await msg.edit({
      components: [buildStart(null, true)],
      flags: V2,
    });
  } catch {
    // Start message was deleted.
  }

  await channel.send({
    components: [buildStop(config.robloxPlaceId ? peak : null)],
    flags: V2,
  });

  clearInterval(timer);
  timer = null;

  S = {};
  save();
}

// ==========================================
// POST SESSION VOTE
// ==========================================

async function postVote(channel, target) {
  if (S.active) {
    return {
      success: false,
      message: 'A session is already running. Use `/session stop` first.',
    };
  }

  const msg = await channel.send({
    components: [buildVote(0, target)],
    flags: V2,
    allowedMentions: {
      parse: ['roles'],
    },
  });

  S = {
    voteMessageId: msg.id,
    voteTarget: target,
    voters: [],
  };

  save();

  return {
    success: true,
    message: 'Session vote posted.',
  };
}

// ==========================================
// COMMAND
// ==========================================

module.exports = {
  data: new SlashCommandBuilder()
    .setName('session')
    .setDescription('Manage roleplay sessions')

    .addSubcommand((s) =>
      s
        .setName('vote')
        .setDescription('Post a session vote')
        .addIntegerOption((o) =>
          o
            .setName('votes')
            .setDescription('Votes needed to start the session')
            .setRequired(true)
            .setMinValue(1)
            .setMaxValue(100)
        )
    )

    .addSubcommand((s) =>
      s.setName('start').setDescription('Start a session right now')
    )

    .addSubcommand((s) =>
      s.setName('stop').setDescription('End the current session')
    ),

  // ========================================
  // SLASH COMMAND
  // ========================================

  async execute(interaction) {
    if (!isStaff(interaction.member)) {
      return reply(interaction, 'You do not have permission to use this.');
    }

    const sub = interaction.options.getSubcommand();

    if (sub === 'vote') {
      const target = interaction.options.getInteger('votes');

      const result = await postVote(interaction.channel, target);

      return reply(interaction, result.message);
    }

    if (sub === 'start') {
      if (S.active) {
        return reply(interaction, 'A session is already running.');
      }

      await reply(interaction, 'Starting the session...');

      await startSession(interaction.channel);

      return interaction.editReply(editPayload(notice('Session started.')));
    }

    if (sub === 'stop') {
      if (!S.active) {
        return reply(interaction, 'There is no session running.');
      }

      await reply(interaction, 'Stopping the session...');

      await stopSession(interaction.client);

      return interaction.editReply(editPayload(notice('Session stopped.')));
    }
  },

  // ========================================
  // PREFIX COMMAND: >session vote 10 | start | stop
  // ========================================

  prefixCommands: {
    async session(message, args) {
      if (!isStaff(message.member)) {
        return msgReply(message, 'You do not have permission to use this.');
      }

      const sub = args[0]?.toLowerCase();

      if (!sub || !['vote', 'start', 'stop'].includes(sub)) {
        return msgReply(
          message,
          'Usage:\n' +
            '`>session vote 10`\n' +
            '`>session start`\n' +
            '`>session stop`'
        );
      }

      // VOTE
      if (sub === 'vote') {
        const target = Number(args[1]);

        if (!Number.isInteger(target) || target < 1 || target > 100) {
          return msgReply(
            message,
            'Please provide a vote target between 1 and 100.\nExample: `>session vote 10`'
          );
        }

        const result = await postVote(message.channel, target);

        return msgReply(message, result.message);
      }

      // START
      if (sub === 'start') {
        if (S.active) {
          return msgReply(message, 'A session is already running.');
        }

        await msgReply(message, 'Starting session...');

        return startSession(message.channel);
      }

      // STOP
      if (!S.active) {
        return msgReply(message, 'There is no session running.');
      }

      await msgReply(message, 'Stopping session...');

      return stopSession(message.client);
    },
  },

  // ========================================
  // BUTTON HANDLERS
  // ========================================

  buttons: {
    session_vote: async (interaction) => {
      if (!S.voteMessageId || interaction.message.id !== S.voteMessageId) {
        return reply(interaction, 'This vote has ended.');
      }

      S.voters ||= [];

      // Clicking again removes your vote.
      const i = S.voters.indexOf(interaction.user.id);

      if (i >= 0) {
        S.voters.splice(i, 1);
      } else {
        S.voters.push(interaction.user.id);
      }

      if (S.voters.length >= S.voteTarget) {
        S.voteMessageId = null;

        save();

        await interaction.deferUpdate();

        await interaction.message.delete().catch(() => {});

        return startSession(interaction.channel);
      }

      save();

      return interaction.update(
        editPayload(buildVote(S.voters.length, S.voteTarget))
      );
    },

    session_info: async (interaction) => {
      await interaction.reply(
        payload(notice('Getting the server info...'), { ephemeral: true })
      );

      const info = await getGameInfo();

      if (!info) {
        return interaction.editReply(
          editPayload(notice('Server info is not available right now.'))
        );
      }

      return interaction.editReply(
        editPayload(
          notice(
            `**${info.name}**\n` +
              `Players: ${info.playing}/${info.maxPlayers}\n` +
              `https://www.roblox.com/games/${config.robloxPlaceId}`
          )
        )
      );
    },
  },

  // ========================================
  // RESUME AFTER RESTART
  // ========================================

  ready(client) {
    if (S.active) {
      startLoop(client);
    }
  },
};