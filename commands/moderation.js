const { PermissionFlagsBits, SlashCommandBuilder } = require('discord.js');

const {
  build,
  notice,
  payload,
  editPayload,
  msgReply,
  reply,
  isStaff,
  loadStore,
  saveStore,
  randomId,
  truncate,
} = require('../lib/helpers');

const targets = require('../lib/targets');
const logging = require('../lib/logging');

const { f, t, mention, avatar } = logging;

const MAX_TIMEOUT_MS = 28 * 24 * 60 * 60 * 1000;
const UNITS = { s: 1000, m: 60000, h: 3600000, d: 86400000, w: 604800000 };

// ==========================================
// HELPERS
// ==========================================

async function dm(user, text) {
  try {
    await user.send(payload(build([text])));
    return true;
  } catch {
    return false;
  }
}

// Replies and returns true when the member lacks the permission (prefix commands)
async function lacks(message, permission, label) {
  if (message.member.permissions.has(permission)) return false;

  await msgReply(message, `You need the **${label}** permission to use this command.`);
  return true;
}

// env = { guild, client, executor (GuildMember), author (User) }
// Returns a message explaining why the target cannot be moderated, or null
function checkTarget(env, target, { botMatters = true } = {}) {
  const { guild, executor } = env;
  const me = guild.members.me;

  if (target.id === executor.id) return 'You cannot do that to yourself.';
  if (target.id === env.client.user.id) return 'I cannot do that to myself.';
  if (target.id === guild.ownerId) return 'You cannot do that to the server owner.';

  if (
    executor.id !== guild.ownerId &&
    target.roles.highest.position >= executor.roles.highest.position
  ) {
    return 'You cannot do that to someone with a role equal to or higher than yours.';
  }

  if (botMatters && target.roles.highest.position >= me.roles.highest.position) {
    return 'That member has a role equal to or higher than mine.';
  }

  return null;
}

function parseDuration(text) {
  const m = String(text ?? '').toLowerCase().match(/^(\d+)(s|m|h|d|w)$/);
  return m ? Number(m[1]) * UNITS[m[2]] : null;
}

const humanDuration = (ms) => {
  const minutes = Math.round(ms / 60000);
  if (minutes < 60) return `${Math.max(minutes, 1)} minute${minutes === 1 ? '' : 's'}`;
  if (minutes < 1440) return `${Math.round(minutes / 60)} hour(s)`;
  return `${Math.round(minutes / 1440)} day(s)`;
};

const modLog = (client, title, fields, user) =>
  logging.send(client, 'moderation', logging.entry(title, fields, avatar(user)));

const tag = (env) => env.author.tag ?? env.author.username;

const canWarn = (member) =>
  member.permissions.has(PermissionFlagsBits.ModerateMembers) || isStaff(member);

// ==========================================
// CORE ACTIONS (shared by prefix and slash commands)
// ==========================================

async function banCore(env, target, reason, ctx) {
  // Someone who is not in the server can still be banned by ID
  if (target.outsider) {
    try {
      await env.guild.members.ban(target.id, { reason: `${tag(env)}: ${reason}` });
    } catch (error) {
      return ctx.reply(`I could not ban that user (${error.message}).`);
    }

    return ctx.reply(`Banned <@${target.id}> (${target.user.username}), who was not in the server.\n**Reason:** ${reason}`);
  }

  const problem = checkTarget(env, target);
  if (problem) return ctx.reply(problem);

  if (!target.bannable) return ctx.reply('I cannot ban that member. Check my permissions and role order.');

  const dmSent = await dm(
    target.user,
    `# You were banned\nYou were banned from **${env.guild.name}**.\n\n**Reason:**\n${reason}`
  );

  await target.ban({ reason: `${tag(env)}: ${reason}` });

  return ctx.reply(
    `Banned <@${target.id}> (${target.user.username}).\n**Reason:** ${reason}` +
      (dmSent ? '' : '\n*I could not DM them.*')
  );
}

async function unbanCore(env, userId, reason, ctx) {
  try {
    await env.guild.members.unban(userId, `${tag(env)}: ${reason}`);
  } catch {
    return ctx.reply('That user is not banned.');
  }

  return ctx.reply(`Unbanned <@${userId}>.\n**Reason:** ${reason}`);
}

async function kickCore(env, target, reason, ctx) {
  const problem = checkTarget(env, target);
  if (problem) return ctx.reply(problem);

  if (!target.kickable) return ctx.reply('I cannot kick that member. Check my permissions and role order.');

  const dmSent = await dm(
    target.user,
    `# You were kicked\nYou were kicked from **${env.guild.name}**.\n\n**Reason:**\n${reason}`
  );

  await target.kick(`${tag(env)}: ${reason}`);

  return ctx.reply(
    `Kicked <@${target.id}> (${target.user.username}).\n**Reason:** ${reason}` +
      (dmSent ? '' : '\n*I could not DM them.*')
  );
}

async function timeoutCore(env, target, duration, reason, ctx) {
  if (duration > MAX_TIMEOUT_MS) return ctx.reply('The longest timeout is 28 days.');

  const problem = checkTarget(env, target);
  if (problem) return ctx.reply(problem);

  if (!target.moderatable) return ctx.reply('I cannot timeout that member. Check my permissions and role order.');

  await target.timeout(duration, `${tag(env)}: ${reason}`);

  const dmSent = await dm(
    target.user,
    `# You were timed out\nYou were timed out in **${env.guild.name}** for ${humanDuration(duration)}.\n\n**Reason:**\n${reason}`
  );

  return ctx.reply(
    `Timed out <@${target.id}> for ${humanDuration(duration)}.\n**Reason:** ${reason}` +
      (dmSent ? '' : '\n*I could not DM them.*')
  );
}

async function untimeoutCore(env, target, reason, ctx) {
  if (!target.isCommunicationDisabled()) return ctx.reply(`<@${target.id}> is not timed out.`);

  if (!target.moderatable) return ctx.reply('I cannot change that member. Check my permissions and role order.');

  await target.timeout(null, `${tag(env)}: ${reason}`);

  return ctx.reply(`Removed the timeout from <@${target.id}>.`);
}

async function warnCore(env, target, reason, ctx) {
  const problem = checkTarget(env, target, { botMatters: false });
  if (problem) return ctx.reply(problem);

  const warnings = loadStore('warnings');
  const id = randomId('WRN', warnings);
  const date = Math.floor(Date.now() / 1000);

  warnings[id] = { id, userId: target.id, staffId: env.author.id, reason, date };
  saveStore('warnings', warnings);

  const total = Object.values(warnings).filter((w) => w.userId === target.id).length;

  const dmSent = await dm(
    target.user,
    `# You were warned\nYou received a warning in **${env.guild.name}**.\n\n**Reason:**\n${reason}\n\n` +
      'Please make sure to follow the server rules.'
  );

  await modLog(
    env.client,
    'Member Warned',
    [
      f('Member', `<@${target.id}> (${target.user.username})`),
      f('ID', `\`${target.id}\``),
      f('Warning ID', `\`${id}\``),
      f('Done by', mention(env.author.id)),
      f('Reason', reason),
      f('Total warnings', String(total)),
      f('DM sent', dmSent ? 'Yes' : 'No'),
      f('Warned', t(date * 1000)),
    ],
    target.user
  );

  return ctx.reply(
    `Warned <@${target.id}> (${id}). They now have **${total}** warning${total === 1 ? '' : 's'}.\n` +
      `**Reason:** ${reason}` +
      (dmSent ? '' : '\n*I could not DM them.*')
  );
}

async function warningsCore(target, ctx) {
  const records = Object.values(loadStore('warnings'))
    .filter((w) => w.userId === target.id)
    .sort((a, b) => b.date - a.date);

  if (!records.length) return ctx.reply(`<@${target.id}> has no warnings.`);

  const lines = records
    .slice(0, 10)
    .map((w) => `\`${w.id}\` <t:${w.date}:d> by <@${w.staffId}>: ${truncate(w.reason, 100)}`);

  return ctx.reply(
    `**Warnings for <@${target.id}>** (${records.length})\n${lines.join('\n')}` +
      (records.length > 10 ? `\nShowing the latest 10 of ${records.length}.` : '')
  );
}

async function unwarnCore(rawId, ctx) {
  const id = String(rawId).trim().toUpperCase();
  const records = loadStore('warnings');
  const record = records[id];

  if (!record) return ctx.reply(`No warning found with ID **${id}**.`);

  delete records[id];
  saveStore('warnings', records);

  return ctx.reply(`Removed warning **${id}** for <@${record.userId}>.`);
}

// ==========================================
// PREFIX COMMANDS
// ==========================================

const envOf = (message) => ({
  guild: message.guild,
  client: message.client,
  executor: message.member,
  author: message.author,
});

async function ban(message, args, rest) {
  if (await lacks(message, PermissionFlagsBits.BanMembers, 'Ban Members')) return;

  const { query, remainder } = targets.splitTarget(rest);

  if (!query) {
    return msgReply(message, 'Usage: `>ban <member> [reason]`\nUse their full username, a mention or their ID.');
  }

  const reason = remainder || 'No reason given';

  return targets.withTarget(message, query, { partial: false, allowOutsider: true }, (target, ctx) =>
    banCore(envOf(message), target, reason, ctx)
  );
}

async function unban(message, args, rest) {
  if (await lacks(message, PermissionFlagsBits.BanMembers, 'Ban Members')) return;

  const { query, remainder } = targets.splitTarget(rest);

  if (!query) return msgReply(message, 'Usage: `>unban <user ID or full username> [reason]`');

  const reason = remainder || 'No reason given';

  let userId = targets.isId(query) ? query : null;

  if (!userId) {
    const bans = await message.guild.bans.fetch().catch(() => null);
    const hit = bans?.find((b) => b.user.username.toLowerCase() === query.toLowerCase());

    if (!hit) return msgReply(message, `I could not find a banned user named **${query}**. Try their ID.`);

    userId = hit.user.id;
  }

  return unbanCore(envOf(message), userId, reason, { reply: (text) => msgReply(message, text) });
}

async function kick(message, args, rest) {
  if (await lacks(message, PermissionFlagsBits.KickMembers, 'Kick Members')) return;

  const { query, remainder } = targets.splitTarget(rest);

  if (!query) {
    return msgReply(message, 'Usage: `>kick <member> [reason]`\nUse their full username, a mention or their ID.');
  }

  const reason = remainder || 'No reason given';

  return targets.withTarget(message, query, { partial: false }, (target, ctx) =>
    kickCore(envOf(message), target, reason, ctx)
  );
}

async function timeout(message, args, rest) {
  if (await lacks(message, PermissionFlagsBits.ModerateMembers, 'Timeout Members')) return;

  const { query, remainder } = targets.splitTarget(rest);
  const [durationText, ...reasonWords] = remainder.split(/\s+/);
  const duration = parseDuration(durationText);

  if (!query || !duration) {
    return msgReply(
      message,
      'Usage: `>timeout <member> <duration> [reason]`\nDuration examples: `30m`, `2h`, `1d`, `1w` (up to 28 days).\n' +
        'Use their full username, a mention or their ID.'
    );
  }

  if (duration > MAX_TIMEOUT_MS) return msgReply(message, 'The longest timeout is 28 days.');

  const reason = reasonWords.join(' ') || 'No reason given';

  return targets.withTarget(message, query, { partial: false }, (target, ctx) =>
    timeoutCore(envOf(message), target, duration, reason, ctx)
  );
}

async function untimeout(message, args, rest) {
  if (await lacks(message, PermissionFlagsBits.ModerateMembers, 'Timeout Members')) return;

  const { query, remainder } = targets.splitTarget(rest);

  if (!query) {
    return msgReply(message, 'Usage: `>untimeout <member> [reason]`\nUse their full username, a mention or their ID.');
  }

  const reason = remainder || 'No reason given';

  return targets.withTarget(message, query, { partial: false }, (target, ctx) =>
    untimeoutCore(envOf(message), target, reason, ctx)
  );
}

async function warn(message, args, rest) {
  if (!canWarn(message.member)) {
    return msgReply(message, 'You need the **Timeout Members** permission or a staff role to use this command.');
  }

  const { query, remainder } = targets.splitTarget(rest);

  if (!query || !remainder) {
    return msgReply(
      message,
      'Usage: `>warn <member> <reason>`\nPartial usernames work. For a name with spaces use quotes: `>warn "John Smith" reason`'
    );
  }

  return targets.withTarget(message, query, { partial: true }, (target, ctx) =>
    warnCore(envOf(message), target, remainder, ctx)
  );
}

async function warnings(message, args, rest) {
  if (!canWarn(message.member)) {
    return msgReply(message, 'You do not have permission to use this command.');
  }

  const { query } = targets.splitTarget(rest);

  if (!query) return msgReply(message, 'Usage: `>warnings <member>`\nPartial usernames work.');

  return targets.withTarget(message, query, { partial: true, allowOutsider: true }, (target, ctx) =>
    warningsCore(target, ctx)
  );
}

async function unwarn(message, args) {
  if (!canWarn(message.member)) {
    return msgReply(message, 'You do not have permission to use this command.');
  }

  if (!args[0]) return msgReply(message, 'Usage: `>unwarn WRN-7K2QX9`');

  return unwarnCore(args[0], { reply: (text) => msgReply(message, text) });
}

// ==========================================
// SLASH COMMAND: /mod
// ==========================================

const userOption = (description) => (o) =>
  o.setName('user').setDescription(description).setRequired(true);

const reasonOption = (required = false, max = 400) => (o) =>
  o.setName('reason').setDescription('Reason').setMaxLength(max).setRequired(required);

// Who may use each subcommand (checked when it runs)
const hasPerm = (permission) => (member) => member.permissions.has(permission);

const SLASH_RULES = {
  ban: { check: hasPerm(PermissionFlagsBits.BanMembers), denied: 'You need the **Ban Members** permission to use this command.' },
  unban: { check: hasPerm(PermissionFlagsBits.BanMembers), denied: 'You need the **Ban Members** permission to use this command.' },
  kick: { check: hasPerm(PermissionFlagsBits.KickMembers), denied: 'You need the **Kick Members** permission to use this command.' },
  timeout: { check: hasPerm(PermissionFlagsBits.ModerateMembers), denied: 'You need the **Timeout Members** permission to use this command.' },
  untimeout: { check: hasPerm(PermissionFlagsBits.ModerateMembers), denied: 'You need the **Timeout Members** permission to use this command.' },
  warn: { check: canWarn, denied: 'You need the **Timeout Members** permission or a staff role to use this command.' },
  warnings: { check: canWarn, denied: 'You do not have permission to use this command.' },
  unwarn: { check: canWarn, denied: 'You do not have permission to use this command.' },
};

// Gets the server member for a picked user. Returns null (after replying) if they are not in the server.
async function resolveMember(env, user, ctx, { allowOutsider = false } = {}) {
  const member = await env.guild.members.fetch(user.id).catch(() => null);

  if (member) return member;

  if (allowOutsider) {
    return { id: user.id, user, displayName: user.username, outsider: true };
  }

  await ctx.reply('That user is not in this server.');
  return null;
}

async function executeSlash(interaction) {
  if (!interaction.guild || !interaction.member) {
    return reply(interaction, 'This command only works in a server.');
  }

  const sub = interaction.options.getSubcommand();
  const rule = SLASH_RULES[sub];

  if (!rule) return reply(interaction, 'Unknown moderation command.');

  if (!rule.check(interaction.member)) return reply(interaction, rule.denied);

  await interaction.deferReply();

  const env = {
    guild: interaction.guild,
    client: interaction.client,
    executor: interaction.member,
    author: interaction.user,
  };

  const ctx = { reply: (text) => interaction.editReply(editPayload(notice(text))) };

  const reason = interaction.options.getString('reason') || 'No reason given';
  const user = interaction.options.getUser('user');

  try {
    switch (sub) {
      case 'ban': {
        const target = await resolveMember(env, user, ctx, { allowOutsider: true });
        return target && banCore(env, target, reason, ctx);
      }

      case 'unban':
        return unbanCore(env, user.id, reason, ctx);

      case 'kick': {
        const target = await resolveMember(env, user, ctx);
        return target && kickCore(env, target, reason, ctx);
      }

      case 'timeout': {
        const duration = parseDuration(interaction.options.getString('duration'));

        if (!duration) {
          return ctx.reply('Invalid duration. Examples: `30m`, `2h`, `1d`, `1w` (up to 28 days).');
        }

        const target = await resolveMember(env, user, ctx);
        return target && timeoutCore(env, target, duration, reason, ctx);
      }

      case 'untimeout': {
        const target = await resolveMember(env, user, ctx);
        return target && untimeoutCore(env, target, reason, ctx);
      }

      case 'warn': {
        const target = await resolveMember(env, user, ctx);
        return target && warnCore(env, target, interaction.options.getString('reason'), ctx);
      }

      case 'warnings':
        return warningsCore({ id: user.id }, ctx);

      case 'unwarn':
        return unwarnCore(interaction.options.getString('id'), ctx);
    }
  } catch (error) {
    console.error(`/mod ${sub} failed:`, error);
    return ctx.reply(`Something went wrong (${error.message}).`);
  }
}

// ==========================================
// EXPORTS
// ==========================================

module.exports = {
  data: new SlashCommandBuilder()
    .setName('mod')
    .setDescription('Moderation commands')
    .addSubcommand((s) =>
      s
        .setName('ban')
        .setDescription('Ban a user')
        .addUserOption(userOption('The user to ban'))
        .addStringOption(reasonOption())
    )
    .addSubcommand((s) =>
      s
        .setName('unban')
        .setDescription('Unban a user')
        .addUserOption(userOption('The user to unban (paste their ID)'))
        .addStringOption(reasonOption())
    )
    .addSubcommand((s) =>
      s
        .setName('kick')
        .setDescription('Kick a member')
        .addUserOption(userOption('The member to kick'))
        .addStringOption(reasonOption())
    )
    .addSubcommand((s) =>
      s
        .setName('timeout')
        .setDescription('Timeout a member')
        .addUserOption(userOption('The member to timeout'))
        .addStringOption((o) =>
          o
            .setName('duration')
            .setDescription('For example 30m, 2h, 1d, 1w (up to 28 days)')
            .setRequired(true)
        )
        .addStringOption(reasonOption())
    )
    .addSubcommand((s) =>
      s
        .setName('untimeout')
        .setDescription('Remove a timeout')
        .addUserOption(userOption('The member to remove the timeout from'))
        .addStringOption(reasonOption())
    )
    .addSubcommand((s) =>
      s
        .setName('warn')
        .setDescription('Warn a member')
        .addUserOption(userOption('The member to warn'))
        .addStringOption(reasonOption(true, 1000))
    )
    .addSubcommand((s) =>
      s
        .setName('warnings')
        .setDescription('Show the warnings of a user')
        .addUserOption(userOption('The user to look up'))
    )
    .addSubcommand((s) =>
      s
        .setName('unwarn')
        .setDescription('Remove a warning')
        .addStringOption((o) =>
          o.setName('id').setDescription('Warning ID, like WRN-7K2QX9').setRequired(true)
        )
    ),

  execute: executeSlash,

  prefixCommands: {
    ban,
    unban,
    kick,
    timeout,
    mute: timeout,
    untimeout,
    unmute: untimeout,
    warn,
    warnings,
    unwarn,
  },

  // The member dropdown used when a name matches several people
  selects: {
    target_pick: targets.handlePick,
  },
};