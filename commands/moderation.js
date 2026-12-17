const { PermissionFlagsBits } = require('discord.js');

const {
  build,
  payload,
  msgReply,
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

// Replies and returns true when the member lacks the permission
async function lacks(message, permission, label) {
  if (message.member.permissions.has(permission)) return false;

  await msgReply(message, `You need the **${label}** permission to use this command.`);
  return true;
}

// Returns a message explaining why the target cannot be moderated, or null
function checkTarget(message, target, { botMatters = true } = {}) {
  const { guild, member: executor } = message;
  const me = guild.members.me;

  if (target.id === executor.id) return 'You cannot do that to yourself.';
  if (target.id === message.client.user.id) return 'I cannot do that to myself.';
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

const tag = (message) => message.author.tag ?? message.author.username;

// ==========================================
// BAN / UNBAN / KICK (full username, mention or ID only)
// ==========================================

async function ban(message, args, rest) {
  if (await lacks(message, PermissionFlagsBits.BanMembers, 'Ban Members')) return;

  const { query, remainder } = targets.splitTarget(rest);

  if (!query) {
    return msgReply(message, 'Usage: `>ban <member> [reason]`\nUse their full username, a mention or their ID.');
  }

  const reason = remainder || 'No reason given';

  return targets.withTarget(message, query, { partial: false, allowOutsider: true }, async (target, ctx) => {
    // Someone who is not in the server can still be banned by ID
    if (target.outsider) {
      try {
        await message.guild.members.ban(target.id, { reason: `${tag(message)}: ${reason}` });
      } catch (error) {
        return ctx.reply(`I could not ban that user (${error.message}).`);
      }

      return ctx.reply(`Banned <@${target.id}> (${target.user.username}), who was not in the server.\n**Reason:** ${reason}`);
    }

    const problem = checkTarget(message, target);
    if (problem) return ctx.reply(problem);

    if (!target.bannable) return ctx.reply('I cannot ban that member. Check my permissions and role order.');

    const dmSent = await dm(
      target.user,
      `# You were banned\nYou were banned from **${message.guild.name}**.\n\n**Reason:**\n${reason}`
    );

    await target.ban({ reason: `${tag(message)}: ${reason}` });

    return ctx.reply(
      `Banned <@${target.id}> (${target.user.username}).\n**Reason:** ${reason}` +
        (dmSent ? '' : '\n*I could not DM them.*')
    );
  });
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

  try {
    await message.guild.members.unban(userId, `${tag(message)}: ${reason}`);
  } catch {
    return msgReply(message, 'That user is not banned.');
  }

  return msgReply(message, `Unbanned <@${userId}>.\n**Reason:** ${reason}`);
}

async function kick(message, args, rest) {
  if (await lacks(message, PermissionFlagsBits.KickMembers, 'Kick Members')) return;

  const { query, remainder } = targets.splitTarget(rest);

  if (!query) {
    return msgReply(message, 'Usage: `>kick <member> [reason]`\nUse their full username, a mention or their ID.');
  }

  const reason = remainder || 'No reason given';

  return targets.withTarget(message, query, { partial: false }, async (target, ctx) => {
    const problem = checkTarget(message, target);
    if (problem) return ctx.reply(problem);

    if (!target.kickable) return ctx.reply('I cannot kick that member. Check my permissions and role order.');

    const dmSent = await dm(
      target.user,
      `# You were kicked\nYou were kicked from **${message.guild.name}**.\n\n**Reason:**\n${reason}`
    );

    await target.kick(`${tag(message)}: ${reason}`);

    return ctx.reply(
      `Kicked <@${target.id}> (${target.user.username}).\n**Reason:** ${reason}` +
        (dmSent ? '' : '\n*I could not DM them.*')
    );
  });
}

// ==========================================
// TIMEOUT / UNTIMEOUT (full username, mention or ID only)
// ==========================================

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

  return targets.withTarget(message, query, { partial: false }, async (target, ctx) => {
    const problem = checkTarget(message, target);
    if (problem) return ctx.reply(problem);

    if (!target.moderatable) return ctx.reply('I cannot timeout that member. Check my permissions and role order.');

    await target.timeout(duration, `${tag(message)}: ${reason}`);

    const dmSent = await dm(
      target.user,
      `# You were timed out\nYou were timed out in **${message.guild.name}** for ${humanDuration(duration)}.\n\n**Reason:**\n${reason}`
    );

    return ctx.reply(
      `Timed out <@${target.id}> for ${humanDuration(duration)}.\n**Reason:** ${reason}` +
        (dmSent ? '' : '\n*I could not DM them.*')
    );
  });
}

async function untimeout(message, args, rest) {
  if (await lacks(message, PermissionFlagsBits.ModerateMembers, 'Timeout Members')) return;

  const { query, remainder } = targets.splitTarget(rest);

  if (!query) {
    return msgReply(message, 'Usage: `>untimeout <member> [reason]`\nUse their full username, a mention or their ID.');
  }

  const reason = remainder || 'No reason given';

  return targets.withTarget(message, query, { partial: false }, async (target, ctx) => {
    if (!target.isCommunicationDisabled()) return ctx.reply(`<@${target.id}> is not timed out.`);

    if (!target.moderatable) return ctx.reply('I cannot change that member. Check my permissions and role order.');

    await target.timeout(null, `${tag(message)}: ${reason}`);

    return ctx.reply(`Removed the timeout from <@${target.id}>.`);
  });
}

// ==========================================
// WARN / WARNINGS / UNWARN (partial usernames work)
// ==========================================

const canWarn = (member) =>
  member.permissions.has(PermissionFlagsBits.ModerateMembers) || isStaff(member);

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

  return targets.withTarget(message, query, { partial: true }, async (target, ctx) => {
    const problem = checkTarget(message, target, { botMatters: false });
    if (problem) return ctx.reply(problem);

    const warnings = loadStore('warnings');
    const id = randomId('WRN', warnings);
    const date = Math.floor(Date.now() / 1000);

    warnings[id] = { id, userId: target.id, staffId: message.author.id, reason: remainder, date };
    saveStore('warnings', warnings);

    const total = Object.values(warnings).filter((w) => w.userId === target.id).length;

    const dmSent = await dm(
      target.user,
      `# You were warned\nYou received a warning in **${message.guild.name}**.\n\n**Reason:**\n${remainder}\n\n` +
        'Please make sure to follow the server rules.'
    );

    await modLog(
      message.client,
      'Member Warned',
      [
        f('Member', `<@${target.id}> (${target.user.username})`),
        f('ID', `\`${target.id}\``),
        f('Warning ID', `\`${id}\``),
        f('Done by', mention(message.author.id)),
        f('Reason', remainder),
        f('Total warnings', String(total)),
        f('DM sent', dmSent ? 'Yes' : 'No'),
        f('Warned', t(date * 1000)),
      ],
      target.user
    );

    return ctx.reply(
      `Warned <@${target.id}> (${id}). They now have **${total}** warning${total === 1 ? '' : 's'}.\n` +
        `**Reason:** ${remainder}` +
        (dmSent ? '' : '\n*I could not DM them.*')
    );
  });
}

async function warnings(message, args, rest) {
  if (!canWarn(message.member)) {
    return msgReply(message, 'You do not have permission to use this command.');
  }

  const { query } = targets.splitTarget(rest);

  if (!query) return msgReply(message, 'Usage: `>warnings <member>`\nPartial usernames work.');

  return targets.withTarget(message, query, { partial: true, allowOutsider: true }, async (target, ctx) => {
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
  });
}

async function unwarn(message, args) {
  if (!canWarn(message.member)) {
    return msgReply(message, 'You do not have permission to use this command.');
  }

  if (!args[0]) return msgReply(message, 'Usage: `>unwarn WRN-7K2QX9`');

  const id = args[0].trim().toUpperCase();
  const records = loadStore('warnings');
  const record = records[id];

  if (!record) return msgReply(message, `No warning found with ID **${id}**.`);

  delete records[id];
  saveStore('warnings', records);

  return msgReply(message, `Removed warning **${id}** for <@${record.userId}>.`);
}

// ==========================================
// EXPORTS
// ==========================================

module.exports = {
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