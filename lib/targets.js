const crypto = require('node:crypto');

const {
  ActionRowBuilder,
  StringSelectMenuBuilder,
} = require('discord.js');

const {
  SEP,
  build,
  notice,
  payload,
  editPayload,
  msgReply,
  reply,
} = require('./helpers');

const { avatarEmojis } = require('./avatars');

const MAX_SHOWN = 10;
const MENU_LIFETIME_MS = 2 * 60 * 1000;

const isId = (value) => /^\d{17,20}$/.test(String(value ?? '').trim());

const lower = (value) => String(value ?? '').toLowerCase();

const clip = (value, max) => {
  const s = String(value ?? '');
  return s.length > max ? `${s.slice(0, max - 3)}...` : s;
};

// ==========================================
// PARSING
// ==========================================

// Splits "alex some reason" into { query: 'alex', remainder: 'some reason' }.
// A name with spaces can be quoted: "John Smith" some reason
function splitTarget(rest) {
  const text = String(rest ?? '').trim();

  const quoted = text.match(/^"([^"]+)"\s*([\s\S]*)$/);
  if (quoted) return { query: quoted[1].trim(), remainder: quoted[2].trim() };

  const plain = text.match(/^(\S+)\s*([\s\S]*)$/);
  return { query: plain?.[1] ?? '', remainder: plain?.[2]?.trim() ?? '' };
}

// ==========================================
// FINDING MEMBERS
// ==========================================

const namesOf = (member) =>
  [member.user.username, member.user.globalName, member.nickname, member.displayName]
    .filter(Boolean)
    .map(lower);

// 0 = exact, 1 = starts with, 2 = contains, null = no match
function rank(member, query) {
  const names = namesOf(member);

  if (names.some((n) => n === query)) return 0;
  if (names.some((n) => n.startsWith(query))) return 1;
  if (names.some((n) => n.includes(query))) return 2;

  return null;
}

/**
 * Finds members from a mention, an ID, or a name.
 * partial: true also matches part of a username, display name or nickname.
 * partial: false only matches the full name.
 * An exact name match beats partial matches.
 */
async function findMembers(guild, input, { partial = true } = {}) {
  const raw = String(input ?? '').trim();

  const id = raw.match(/^<@!?(\d{17,20})>$/)?.[1] ?? (isId(raw) ? raw : null);

  if (id) {
    const member = await guild.members.fetch(id).catch(() => null);
    return member ? [member] : [];
  }

  const query = lower(raw.replace(/^@/, ''));

  if (!query) return [];

  let ranked = [];

  for (const member of guild.members.cache.values()) {
    const r = rank(member, query);

    if (r === null || (!partial && r !== 0)) continue;

    ranked.push({ member, r });
  }

  // Members that are not cached yet
  if (!ranked.length && partial) {
    const found = await guild.members.search({ query, limit: 10 }).catch(() => null);

    for (const member of found?.values() ?? []) {
      ranked.push({ member, r: rank(member, query) ?? 2 });
    }
  }

  // An exact match wins over partial matches
  if (ranked.some((x) => x.r === 0)) ranked = ranked.filter((x) => x.r === 0);

  ranked.sort((a, b) => a.r - b.r || a.member.displayName.localeCompare(b.member.displayName));

  return ranked.map((x) => x.member);
}

// ==========================================
// PICKING A TARGET
// ==========================================

// token -> { executorId, members, run }
const pending = new Map();

/**
 * Finds the target of a prefix command and runs `run(target, ctx)` on it.
 *  - one match: runs straight away
 *  - several matches: replies with a dropdown (profile picture next to each name)
 *    and runs once the person who used the command picks one
 *
 * ctx.reply(text) answers in the right place (the channel, or the dropdown message).
 * allowOutsider: an ID of someone who is not in the server is accepted, and run() gets
 * { id, user, displayName, outsider: true } instead of a member.
 */
async function withTarget(message, input, { partial = true, allowOutsider = false } = {}, run) {
  const matches = await findMembers(message.guild, input, { partial });

  const chatCtx = { reply: (text) => msgReply(message, text) };

  if (!matches.length) {
    const id = String(input).trim().match(/^<@!?(\d{17,20})>$/)?.[1] ?? (isId(input) ? String(input).trim() : null);

    if (allowOutsider && id) {
      const user = await message.client.users.fetch(id).catch(() => null);

      if (user) {
        return run({ id: user.id, user, displayName: user.username, outsider: true }, chatCtx);
      }
    }

    return msgReply(
      message,
      `I could not find anyone matching **${clip(input, 60)}**.` +
        (partial ? '' : ' Use their full username, a mention or their ID.')
    );
  }

  if (matches.length === 1) return run(matches[0], chatCtx);

  // Several matches: show a dropdown
  const shown = matches.slice(0, MAX_SHOWN);
  const emojis = await avatarEmojis(message.client, shown.map((m) => m.user));

  const options = shown.map((member) => {
    const option = {
      label: clip(member.displayName, 100),
      description: clip(`@${member.user.username} • ${member.id}`, 100),
      value: member.id,
    };

    const emoji = emojis.get(member.id);
    if (emoji) option.emoji = { id: emoji.id, name: emoji.name };

    return option;
  });

  const token = crypto.randomUUID().slice(0, 8);

  pending.set(token, {
    executorId: message.author.id,
    members: new Map(shown.map((m) => [m.id, m])),
    run,
  });

  setTimeout(() => pending.delete(token), MENU_LIFETIME_MS);

  const row = new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(`target_pick:${token}`)
      .setPlaceholder('Choose a member')
      .addOptions(options)
  );

  return message.reply(
    payload(
      build([
        `**${matches.length}** members match **${clip(input, 60)}**. Choose one` +
          (matches.length > MAX_SHOWN ? ` (showing the top ${MAX_SHOWN}, type more of the name to narrow it down)` : '') +
          ':',
        SEP,
        row,
      ])
    )
  );
}

// Select menu handler for the dropdown above (registered as selects.target_pick)
async function handlePick(interaction) {
  const token = interaction.customId.split(':')[1];
  const entry = pending.get(token);

  if (!entry) {
    return interaction.update(
      editPayload(notice('This menu has expired. Run the command again.'))
    );
  }

  if (interaction.user.id !== entry.executorId) {
    return reply(interaction, 'Only the person who used the command can choose.');
  }

  const target = entry.members.get(interaction.values[0]);

  pending.delete(token);

  await interaction.deferUpdate();

  const ctx = {
    reply: (text) => interaction.editReply(editPayload(notice(text))),
  };

  return entry.run(target, ctx);
}

module.exports = { isId, splitTarget, findMembers, withTarget, handlePick };