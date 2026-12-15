const {
  ApplicationCommandOptionType,
  AuditLogEvent,
  ChannelType,
  Events,
  OverwriteType,
  PermissionsBitField,
} = require('discord.js');

const config = require('../config');
const { SEP, V2, build } = require('./helpers');

// ==========================================
// SMALL HELPERS
// ==========================================

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const valid = (id) => /^\d{17,20}$/.test(String(id ?? ''));

const clip = (value, max = 1000) => {
  const s = String(value ?? '');
  return s.length > max ? `${s.slice(0, max - 3)}...` : s;
};

// Puts user text in a quote block so it cannot break the formatting
const quote = (value, max = 1000) =>
  clip(value, max)
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n');

// Full date plus relative time, like "Friday, 7 March 2025 at 4:57 pm (3 days ago)"
const t = (ms) => {
  const s = Math.floor(ms / 1000);
  return `<t:${s}:F> (<t:${s}:R>)`;
};

// "**Label:** value", or null when there is no value (null lines are dropped)
const f = (label, value) =>
  value === undefined || value === null || value === '' ? null : `**${label}:** ${value}`;

const mention = (id) => `<@${id}> (\`${id}\`)`;

const avatar = (user) => user.displayAvatarURL({ extension: 'png', size: 256 });

const permNames = (bits) =>
  new PermissionsBitField(bits).toArray().map((p) => p.replace(/([a-z])([A-Z])/g, '$1 $2'));

const show = (v) => (v === null || v === undefined || v === '' ? '*none*' : String(v));

// "Label: old → new" for every field that changed
function diff(oldObj, newObj, defs) {
  const out = [];

  for (const [label, get] of defs) {
    const a = get(oldObj);
    const b = get(newObj);

    if (a !== b) out.push(`**${label}:** ${clip(show(a), 200)} → ${clip(show(b), 200)}`);
  }

  return out;
}

// ==========================================
// SENDING
// ==========================================

// Some log types fall back to another one when their own channel is not set
const FALLBACK = { server: 'channel', security: 'moderation' };

function channelIdFor(type) {
  const logs = config.logs;

  if (valid(logs[type])) return logs[type];

  const fallback = FALLBACK[type];
  return fallback && valid(logs[fallback]) ? logs[fallback] : null;
}

// Title, separator, fields (the fields can have a picture in the top right)
function entry(title, fields, thumbnail) {
  const text = fields.filter(Boolean).join('\n');

  return [`### ${title}`, SEP, thumbnail ? { section: text, thumbnail } : text];
}

async function send(client, type, parts) {
  const id = channelIdFor(type);

  if (!id) return false;

  try {
    const channel = await client.channels.fetch(id);

    await channel.send({
      components: [build(parts, { footer: Boolean(config.logs.showFooter) })],
      flags: V2,
      allowedMentions: { parse: [] },
    });

    return true;
  } catch (error) {
    console.error(`[logs:${type}] Could not send log:`, error.message);
    return false;
  }
}

// ==========================================
// AUDIT LOG (who did it)
// ==========================================

// Finds a recent audit log entry. Needs the View Audit Log permission, otherwise returns null.
async function executorOf(guild, type, filter = () => true, maxAge = 15000) {
  try {
    await sleep(1200);

    const logs = await guild.fetchAuditLogs({ type, limit: 8 });

    return (
      logs.entries.find(
        (e) => Date.now() - e.createdTimestamp < maxAge && filter(e)
      ) ?? null
    );
  } catch {
    return null;
  }
}

const doneBy = (audit, unknown = 'Unknown') => [
  f('Done by', audit ? mention(audit.executorId) : unknown),
  f('Reason', audit?.reason ? clip(audit.reason, 300) : null),
];

// ==========================================
// INVITE TRACKING (which invite a member used)
// ==========================================

const inviteCache = new Map(); // guildId -> Map(code -> { uses, maxUses })

const snapshot = (invites) =>
  new Map(invites.map((i) => [i.code, { uses: i.uses ?? 0, maxUses: i.maxUses ?? 0 }]));

async function cacheInvites(guild) {
  try {
    inviteCache.set(guild.id, snapshot(await guild.invites.fetch()));
  } catch {
    // Missing Manage Server permission: invite tracking is skipped.
  }
}

async function findUsedInvite(guild) {
  try {
    const before = inviteCache.get(guild.id) ?? new Map();
    const now = await guild.invites.fetch();

    const used = now.find((i) => (i.uses ?? 0) > (before.get(i.code)?.uses ?? 0));

    // Single-use invites are deleted after being used, so they vanish instead of counting up
    let gone = null;
    if (!used) {
      const candidates = [...before.entries()].filter(
        ([code, meta]) => !now.has(code) && meta.maxUses > 0 && meta.uses + 1 >= meta.maxUses
      );
      if (candidates.length === 1) gone = candidates[0][0];
    }

    inviteCache.set(guild.id, snapshot(now));

    if (used) {
      return `\`${used.code}\`${used.inviter ? ` by <@${used.inviter.id}>` : ''} (${used.uses} uses)`;
    }

    return gone ? `\`${gone}\` (single-use invite)` : null;
  } catch {
    return null;
  }
}

// ==========================================
// CHANNEL / ROLE DETAILS
// ==========================================

const channelType = (c) => ChannelType[c.type] ?? String(c.type);

function overwriteSummary(channel) {
  const cache = channel.permissionOverwrites?.cache;

  if (!cache?.size) return null;

  const lines = [...cache.values()].map((ow) => {
    const who = ow.type === OverwriteType.Role ? `<@&${ow.id}>` : `<@${ow.id}>`;
    const allow = permNames(ow.allow.bitfield);
    const deny = permNames(ow.deny.bitfield);

    return (
      `${who}` +
      (allow.length ? ` ✅ ${allow.join(', ')}` : '') +
      (deny.length ? ` ❌ ${deny.join(', ')}` : '')
    );
  });

  return `\n${clip(lines.join('\n'), 900)}`;
}

// Permission overwrite changes between two versions of a channel
function overwriteChanges(oldCh, newCh) {
  const out = [];
  const before = oldCh.permissionOverwrites?.cache;
  const after = newCh.permissionOverwrites?.cache;

  if (!before || !after) return out;

  const who = (ow) => (ow.type === OverwriteType.Role ? `<@&${ow.id}>` : `<@${ow.id}>`);

  for (const [id, ow] of after) {
    const prev = before.get(id);

    if (!prev) {
      const allow = permNames(ow.allow.bitfield);
      const deny = permNames(ow.deny.bitfield);

      out.push(
        `➕ ${who(ow)} added` +
          (allow.length ? ` ✅ ${allow.join(', ')}` : '') +
          (deny.length ? ` ❌ ${deny.join(', ')}` : '')
      );
      continue;
    }

    const changed = (prev.allow.bitfield ^ ow.allow.bitfield) | (prev.deny.bitfield ^ ow.deny.bitfield);

    if (changed === 0n) continue;

    const parts = permNames(changed).map((name) => {
      const key = name.replace(/ /g, '');
      const state = ow.allow.has(key) ? '✅' : ow.deny.has(key) ? '❌' : '⬜';
      return `${state} ${name}`;
    });

    out.push(`✏️ ${who(ow)}: ${parts.join(', ')}`);
  }

  for (const [id, ow] of before) {
    if (!after.has(id)) out.push(`➖ ${who(ow)} removed`);
  }

  return out.length ? [`**Permission changes:**\n${clip(out.join('\n'), 1200)}`] : [];
}

const roleDefs = [
  ['Name', (r) => r.name],
  ['Colour', (r) => r.hexColor],
  ['Shown separately', (r) => r.hoist],
  ['Mentionable', (r) => r.mentionable],
  ['Icon', (r) => r.icon],
  ['Emoji', (r) => r.unicodeEmoji],
];

const channelDefs = [
  ['Name', (c) => c.name],
  ['Type', (c) => channelType(c)],
  ['Topic', (c) => c.topic],
  ['Age restricted', (c) => c.nsfw],
  ['Slowmode (seconds)', (c) => c.rateLimitPerUser],
  ['Category', (c) => c.parent?.name],
  ['Bitrate', (c) => c.bitrate],
  ['User limit', (c) => c.userLimit],
  ['Region', (c) => c.rtcRegion],
  ['Auto-archive (minutes)', (c) => c.defaultAutoArchiveDuration],
];

const chanMention = (id) => (id ? `<#${id}>` : null);

const guildDefs = [
  ['Name', (g) => g.name],
  ['Description', (g) => g.description],
  ['Icon', (g) => g.icon],
  ['Banner', (g) => g.banner],
  ['Invite splash', (g) => g.splash],
  ['Verification level', (g) => g.verificationLevel],
  ['Explicit content filter', (g) => g.explicitContentFilter],
  ['Default notifications', (g) => g.defaultMessageNotifications],
  ['2FA requirement', (g) => g.mfaLevel],
  ['AFK timeout (seconds)', (g) => g.afkTimeout],
  ['AFK channel', (g) => chanMention(g.afkChannelId)],
  ['System channel', (g) => chanMention(g.systemChannelId)],
  ['Rules channel', (g) => chanMention(g.rulesChannelId)],
  ['Updates channel', (g) => chanMention(g.publicUpdatesChannelId)],
  ['Language', (g) => g.preferredLocale],
  ['Vanity URL', (g) => g.vanityURLCode],
];

// ==========================================
// COMMAND USAGE
// ==========================================

function flatten(options = []) {
  return options.flatMap((o) =>
    o.type === ApplicationCommandOptionType.Subcommand ||
    o.type === ApplicationCommandOptionType.SubcommandGroup
      ? flatten(o.options)
      : [o]
  );
}

function optionValue(o) {
  switch (o.type) {
    case ApplicationCommandOptionType.User:
      return `<@${o.value}>`;
    case ApplicationCommandOptionType.Channel:
      return `<#${o.value}>`;
    case ApplicationCommandOptionType.Role:
      return `<@&${o.value}>`;
    case ApplicationCommandOptionType.Attachment:
      return o.attachment?.name ?? 'attachment';
    default:
      return `\`${clip(String(o.value).replace(/`/g, "'"), 300)}\``;
  }
}

function commandEntry({ kind, command, user, channelId, args, url }) {
  return entry(
    'Command Used',
    [
      f('Type', kind),
      f('Command', `\`${clip(command, 200)}\``),
      f('Used by', `${user} (\`${user.id}\`)`),
      f('Channel', `<#${channelId}>`),
      f('Arguments', args ? `\n${args}` : 'None'),
      f('Used at', t(Date.now())),
      f('Message', url),
    ],
    avatar(user)
  );
}

function logSlashCommand(interaction) {
  const group = interaction.options.getSubcommandGroup(false);
  const sub = interaction.options.getSubcommand(false);
  const command = `/${[interaction.commandName, group, sub].filter(Boolean).join(' ')}`;

  const args = flatten(interaction.options.data)
    .map((o) => `• ${o.name}: ${optionValue(o)}`)
    .join('\n');

  return send(
    interaction.client,
    'command',
    commandEntry({
      kind: 'Slash command',
      command,
      user: interaction.user,
      channelId: interaction.channelId,
      args: clip(args, 1500),
    })
  );
}

function logPrefixCommand(message, name, rest) {
  return send(
    message.client,
    'command',
    commandEntry({
      kind: 'Prefix command',
      command: `${config.prefix}${name}`,
      user: message.author,
      channelId: message.channelId,
      args: rest ? quote(rest, 1500) : null,
      url: message.url,
    })
  );
}

// ==========================================
// STARTUP CHECK
// ==========================================

// Prints (in the console) which log channels work, so problems are easy to spot.
async function checkChannels(client) {
  const guild = client.guilds.cache.get(process.env.GUILD_ID);
  const me = guild?.members.me;

  if (!guild || !me) {
    console.log('[logs] Could not find the guild, check GUILD_ID.');
    return;
  }

  const wanted = ['ViewAuditLog', 'BanMembers', 'ManageGuild', 'CreateInstantInvite'];
  const lacking = wanted.filter((p) => !me.permissions.has(p));

  if (lacking.length) {
    console.log(`[logs] The bot role is missing server permissions: ${lacking.join(', ')}`);
  }

  const checks = [
    ...Object.keys(config.logs)
      .filter((k) => k !== 'showFooter' && k !== 'ignoredChannelIds')
      .map((k) => [`logs.${k}`, config.logs[k], FALLBACK[k]]),
    ['verify.logChannelId', config.verify.logChannelId],
    ['tickets.logChannelId', config.tickets.logChannelId],
    ['security.channelId', config.security.channelId],
    ['security.inviteChannelId', config.security.inviteChannelId],
  ];

  for (const [label, id, fallback] of checks) {
    if (!valid(id)) {
      console.log(`[logs] ${label}: NOT SET (still a placeholder)${fallback ? `, uses ${fallback} instead` : ''}`);
      continue;
    }

    try {
      const channel = await client.channels.fetch(id);
      const perms = channel.permissionsFor(me);
      const missing = ['ViewChannel', 'SendMessages'].filter((p) => !perms?.has(p));

      console.log(
        missing.length
          ? `[logs] ${label}: #${channel.name} is missing ${missing.join(', ')} for the bot`
          : `[logs] ${label}: OK (#${channel.name})`
      );
    } catch (error) {
      console.log(`[logs] ${label}: cannot access channel ${id} (${error.message})`);
    }
  }
}

// ==========================================
// EVENT LOGGING
// ==========================================

function register(client) {
  const guildId = process.env.GUILD_ID;
  const mine = (guild) => Boolean(guild) && guild.id === guildId;

  const on = (event, handler) =>
    client.on(event, async (...args) => {
      try {
        await handler(...args);
      } catch (error) {
        console.error(`[logs] ${event} handler failed:`, error);
      }
    });

  const log = (type, title, fields, thumbnail) =>
    send(client, type, entry(title, fields, thumbnail));

  // Cache members (so role and nickname changes can be compared) and invites
  client.once(Events.ClientReady, async () => {
    const guild = client.guilds.cache.get(guildId);

    if (!guild) return;

    await guild.members.fetch().catch((error) =>
      console.error('[logs] Could not fetch members:', error.message)
    );

    await cacheInvites(guild);
    await checkChannels(client);
  });

  // ---------- Messages ----------

  on(Events.MessageDelete, async (m) => {
    if (!mine(m.guild) || m.author?.id === client.user.id) return;
    if (config.logs.ignoredChannelIds.includes(m.channelId)) return;

    const author = m.author;

    const audit = author
      ? await executorOf(
          m.guild,
          AuditLogEvent.MessageDelete,
          (e) => e.targetId === author.id && e.extra?.channel?.id === m.channelId
        )
      : null;

    const files = m.attachments?.size
      ? [...m.attachments.values()].map((a) => `[${a.name}](${a.url})`).join(', ')
      : null;

    await log(
      'message',
      'Message Deleted',
      [
        f('Author', author ? mention(author.id) : 'Unknown (message was not cached)'),
        f('Channel', `<#${m.channelId}>`),
        f('Message ID', `\`${m.id}\``),
        f('Sent', t(m.createdTimestamp)),
        f('Deleted by', audit ? mention(audit.executorId) : 'Unknown (most likely the author)'),
        f('Replying to', m.reference?.messageId ? `\`${m.reference.messageId}\`` : null),
        f('Attachments', files ? clip(files, 600) : null),
        f('Stickers', m.stickers?.size ? m.stickers.map((s) => s.name).join(', ') : null),
        f('Embeds', m.embeds?.length ? String(m.embeds.length) : null),
        f(
          'Content',
          m.content
            ? `\n${quote(m.content)}`
            : m.partial
              ? '*Not cached, content unavailable*'
              : '*No text*'
        ),
      ],
      author ? avatar(author) : undefined
    );
  });

  on(Events.MessageUpdate, async (oldM, newM) => {
    if (!mine(newM.guild)) return;
    if (config.logs.ignoredChannelIds.includes(newM.channelId)) return;

    if (newM.partial) await newM.fetch().catch(() => null);

    if (!newM.author || newM.author.bot) return;
    if (oldM.content === newM.content) return;

    await log(
      'message',
      'Message Edited',
      [
        f('Author', mention(newM.author.id)),
        f('Channel', `<#${newM.channelId}>`),
        f('Message ID', `\`${newM.id}\``),
        f('Jump to message', newM.url),
        f('Sent', t(newM.createdTimestamp)),
        f('Before', oldM.content ? `\n${quote(oldM.content, 900)}` : '*Not cached, content unavailable*'),
        f('After', newM.content ? `\n${quote(newM.content, 900)}` : '*No text*'),
      ],
      avatar(newM.author)
    );
  });

  on(Events.MessageBulkDelete, async (messages, channel) => {
    if (!mine(channel.guild)) return;
    if (config.logs.ignoredChannelIds.includes(channel.id)) return;

    const audit = await executorOf(channel.guild, AuditLogEvent.MessageBulkDelete);

    const lines = [...messages.values()]
      .reverse()
      .slice(0, 15)
      .map((m) => `**${m.author?.username ?? 'Unknown'}:** ${clip(m.content || '*no text*', 100).replace(/\n/g, ' ')}`);

    await log('message', 'Messages Bulk Deleted', [
      f('Channel', `<#${channel.id}>`),
      f('Messages deleted', String(messages.size)),
      f('Done by', audit ? mention(audit.executorId) : 'Unknown'),
      f('Messages', `\n${clip(lines.join('\n'), 1800)}${messages.size > 15 ? `\n*and ${messages.size - 15} more*` : ''}`),
    ]);
  });

  // ---------- Channels and threads ----------

  on(Events.ChannelCreate, async (c) => {
    if (!mine(c.guild)) return;

    const audit = await executorOf(c.guild, AuditLogEvent.ChannelCreate, (e) => e.targetId === c.id);

    await log('channel', 'Channel Created', [
      f('Channel', `<#${c.id}> (\`${c.name}\`)`),
      f('ID', `\`${c.id}\``),
      f('Type', channelType(c)),
      f('Category', c.parent?.name),
      f('Topic', c.topic ? clip(c.topic, 300) : null),
      f('Age restricted', c.nsfw ? 'Yes' : null),
      f('Slowmode', c.rateLimitPerUser ? `${c.rateLimitPerUser}s` : null),
      f('Permission overwrites', overwriteSummary(c)),
      ...doneBy(audit),
      f('Created', t(c.createdTimestamp)),
    ]);
  });

  on(Events.ChannelDelete, async (c) => {
    if (!mine(c.guild)) return;

    const audit = await executorOf(c.guild, AuditLogEvent.ChannelDelete, (e) => e.targetId === c.id);

    await log('channel', 'Channel Deleted', [
      f('Name', `\`${c.name}\``),
      f('ID', `\`${c.id}\``),
      f('Type', channelType(c)),
      f('Category', c.parent?.name),
      f('Topic', c.topic ? clip(c.topic, 300) : null),
      f('Permission overwrites', overwriteSummary(c)),
      ...doneBy(audit),
      f('Created', t(c.createdTimestamp)),
    ]);
  });

  on(Events.ChannelUpdate, async (oldC, newC) => {
    if (!mine(newC.guild)) return;

    const changes = [...diff(oldC, newC, channelDefs), ...overwriteChanges(oldC, newC)];

    if (!changes.length) return;

    const audit = await executorOf(
      newC.guild,
      AuditLogEvent.ChannelUpdate,
      (e) => e.targetId === newC.id
    );

    const overwriteAudit = !audit
      ? await executorOf(newC.guild, AuditLogEvent.ChannelOverwriteUpdate, (e) => e.targetId === newC.id)
      : null;

    await log('channel', 'Channel Updated', [
      f('Channel', `<#${newC.id}> (\`${newC.id}\`)`),
      ...changes,
      ...doneBy(audit ?? overwriteAudit),
    ]);
  });

  on(Events.ThreadCreate, async (thread) => {
    if (!mine(thread.guild)) return;

    await log('channel', 'Thread Created', [
      f('Thread', `<#${thread.id}> (\`${thread.name}\`)`),
      f('ID', `\`${thread.id}\``),
      f('Parent channel', thread.parentId ? `<#${thread.parentId}>` : null),
      f('Created by', thread.ownerId ? mention(thread.ownerId) : null),
      f('Auto-archive (minutes)', thread.autoArchiveDuration),
    ]);
  });

  on(Events.ThreadDelete, async (thread) => {
    if (!mine(thread.guild)) return;

    await log('channel', 'Thread Deleted', [
      f('Name', `\`${thread.name}\``),
      f('ID', `\`${thread.id}\``),
      f('Parent channel', thread.parentId ? `<#${thread.parentId}>` : null),
      f('Created by', thread.ownerId ? mention(thread.ownerId) : null),
    ]);
  });

  on(Events.ThreadUpdate, async (oldT, newT) => {
    if (!mine(newT.guild)) return;

    const changes = diff(oldT, newT, [
      ['Name', (x) => x.name],
      ['Archived', (x) => x.archived],
      ['Locked', (x) => x.locked],
      ['Slowmode (seconds)', (x) => x.rateLimitPerUser],
      ['Auto-archive (minutes)', (x) => x.autoArchiveDuration],
    ]);

    if (!changes.length) return;

    await log('channel', 'Thread Updated', [
      f('Thread', `<#${newT.id}> (\`${newT.id}\`)`),
      ...changes,
    ]);
  });

  // ---------- Roles ----------

  on(Events.GuildRoleCreate, async (role) => {
    if (!mine(role.guild)) return;

    const audit = await executorOf(role.guild, AuditLogEvent.RoleCreate, (e) => e.targetId === role.id);

    await log('role', 'Role Created', [
      f('Role', `<@&${role.id}> (\`${role.name}\`)`),
      f('ID', `\`${role.id}\``),
      f('Colour', role.hexColor),
      f('Shown separately', role.hoist ? 'Yes' : 'No'),
      f('Mentionable', role.mentionable ? 'Yes' : 'No'),
      f('Managed by an integration', role.managed ? 'Yes' : null),
      f('Position', role.position),
      f('Permissions', permNames(role.permissions.bitfield).join(', ') || 'None'),
      ...doneBy(audit),
    ]);
  });

  on(Events.GuildRoleDelete, async (role) => {
    if (!mine(role.guild)) return;

    const audit = await executorOf(role.guild, AuditLogEvent.RoleDelete, (e) => e.targetId === role.id);

    await log('role', 'Role Deleted', [
      f('Name', `\`${role.name}\``),
      f('ID', `\`${role.id}\``),
      f('Colour', role.hexColor),
      f('Shown separately', role.hoist ? 'Yes' : 'No'),
      f('Mentionable', role.mentionable ? 'Yes' : 'No'),
      f('Position', role.position),
      f('Permissions', clip(permNames(role.permissions.bitfield).join(', ') || 'None', 800)),
      f('Created', t(role.createdTimestamp)),
      ...doneBy(audit),
    ]);
  });

  on(Events.GuildRoleUpdate, async (oldR, newR) => {
    if (!mine(newR.guild)) return;

    const changes = diff(oldR, newR, roleDefs);

    const added = newR.permissions.bitfield & ~oldR.permissions.bitfield;
    const removed = oldR.permissions.bitfield & ~newR.permissions.bitfield;

    if (added) changes.push(`**Permissions added:** ${clip(permNames(added).join(', '), 600)}`);
    if (removed) changes.push(`**Permissions removed:** ${clip(permNames(removed).join(', '), 600)}`);

    // Moving a role changes every role's position, so position-only updates are skipped
    if (!changes.length) return;

    const audit = await executorOf(newR.guild, AuditLogEvent.RoleUpdate, (e) => e.targetId === newR.id);

    await log('role', 'Role Updated', [
      f('Role', `<@&${newR.id}> (\`${newR.id}\`)`),
      ...changes,
      ...doneBy(audit),
    ]);
  });

  // ---------- Members ----------

  on(Events.GuildMemberAdd, async (member) => {
    if (!mine(member.guild)) return;

    const user = member.user;
    const invite = await findUsedInvite(member.guild);
    const newAccount = Date.now() - user.createdTimestamp < 7 * 24 * 60 * 60 * 1000;

    await log(
      'memberJoin',
      'Member Joined',
      [
        f('Member', `<@${user.id}> (${user.username})`),
        f('ID', `\`${user.id}\``),
        f('Display name', user.globalName),
        f('Bot', user.bot ? 'Yes' : null),
        f('Account created', t(user.createdTimestamp)),
        f('Warning', newAccount ? '⚠️ Account is less than 7 days old' : null),
        f('Invite used', invite ?? 'Unknown'),
        f('Member count', String(member.guild.memberCount)),
        f('Joined', t(Date.now())),
      ],
      avatar(user)
    );
  });

  on(Events.GuildMemberRemove, async (member) => {
    if (!mine(member.guild)) return;

    const user = member.user;

    const kick = await executorOf(
      member.guild,
      AuditLogEvent.MemberKick,
      (e) => e.targetId === user.id
    );

    const roles = member.roles?.cache
      ?.filter((r) => r.id !== member.guild.id)
      .map((r) => `<@&${r.id}>`)
      .join(' ');

    const fields = [
      f('Member', `<@${user.id}> (${user.username})`),
      f('ID', `\`${user.id}\``),
      f('Joined server', member.joinedTimestamp ? t(member.joinedTimestamp) : 'Unknown'),
      f('Time in server', member.joinedTimestamp ? `<t:${Math.floor(member.joinedTimestamp / 1000)}:R>` : null),
      f('Roles', roles ? clip(roles, 800) : 'None'),
      f('Member count', String(member.guild.memberCount)),
      ...(kick ? doneBy(kick) : []),
      f('Left', t(Date.now())),
    ];

    await log('memberLeave', kick ? 'Member Kicked' : 'Member Left', fields, avatar(user));

    if (kick) {
      await log('moderation', 'Member Kicked', fields, avatar(user));
    }
  });

  on(Events.GuildMemberUpdate, async (oldM, newM) => {
    if (!mine(newM.guild) || oldM.partial) return;

    const user = newM.user;
    const thumb = avatar(user);
    const who = f('Member', `<@${user.id}> (${user.username})`);

    // Roles added or removed
    const added = newM.roles.cache.filter((r) => !oldM.roles.cache.has(r.id));
    const removed = oldM.roles.cache.filter((r) => !newM.roles.cache.has(r.id));

    if (added.size || removed.size) {
      const audit = await executorOf(
        newM.guild,
        AuditLogEvent.MemberRoleUpdate,
        (e) => e.targetId === user.id
      );

      await log(
        'role',
        'Member Roles Updated',
        [
          who,
          f('ID', `\`${user.id}\``),
          f('Roles added', added.size ? added.map((r) => `<@&${r.id}>`).join(' ') : null),
          f('Roles removed', removed.size ? removed.map((r) => `<@&${r.id}>`).join(' ') : null),
          f('Total roles now', String(newM.roles.cache.size - 1)),
          ...doneBy(audit),
        ],
        thumb
      );
    }

    // Nickname
    if (oldM.nickname !== newM.nickname) {
      const audit = await executorOf(
        newM.guild,
        AuditLogEvent.MemberUpdate,
        (e) => e.targetId === user.id && e.changes.some((c) => c.key === 'nick')
      );

      await log(
        'memberUpdate',
        'Nickname Changed',
        [
          who,
          f('ID', `\`${user.id}\``),
          f('Before', oldM.nickname ?? '*none*'),
          f('After', newM.nickname ?? '*none*'),
          ...doneBy(audit, 'Unknown (probably the member)'),
        ],
        thumb
      );
    }

    // Server avatar
    if (oldM.avatar !== newM.avatar) {
      await log(
        'memberUpdate',
        'Server Avatar Changed',
        [who, f('ID', `\`${user.id}\``), f('Removed', newM.avatar ? null : 'Yes')],
        newM.displayAvatarURL({ extension: 'png', size: 256 })
      );
    }

    // Boosting
    if (oldM.premiumSinceTimestamp !== newM.premiumSinceTimestamp) {
      await log(
        'memberUpdate',
        newM.premiumSinceTimestamp ? 'Member Started Boosting' : 'Member Stopped Boosting',
        [who, f('ID', `\`${user.id}\``), f('Boosts: server total', String(newM.guild.premiumSubscriptionCount ?? 0))],
        thumb
      );
    }

    // Timeouts
    const before = oldM.communicationDisabledUntilTimestamp;
    const after = newM.communicationDisabledUntilTimestamp;

    if (before !== after) {
      const audit = await executorOf(
        newM.guild,
        AuditLogEvent.MemberUpdate,
        (e) => e.targetId === user.id && e.changes.some((c) => c.key === 'communication_disabled_until')
      );

      const active = after && after > Date.now();

      await log(
        'moderation',
        active ? 'Member Timed Out' : 'Timeout Removed',
        [
          who,
          f('ID', `\`${user.id}\``),
          active ? f('Until', t(after)) : null,
          active ? f('Duration', `${Math.max(1, Math.round((after - Date.now()) / 60000))} minutes`) : null,
          ...doneBy(audit),
        ],
        thumb
      );
    }
  });

  on(Events.UserUpdate, async (oldU, newU) => {
    const guild = client.guilds.cache.get(guildId);

    if (!guild?.members.cache.has(newU.id)) return;

    const changes = diff(oldU, newU, [
      ['Username', (u) => u.username],
      ['Display name', (u) => u.globalName],
      ['Avatar', (u) => u.avatar],
    ]);

    if (!changes.length) return;

    await log(
      'memberUpdate',
      'User Profile Changed',
      [f('Member', mention(newU.id)), ...changes],
      avatar(newU)
    );
  });

  // ---------- Moderation ----------

  on(Events.GuildBanAdd, async (ban) => {
    if (!mine(ban.guild)) return;

    const audit = await executorOf(ban.guild, AuditLogEvent.MemberBanAdd, (e) => e.targetId === ban.user.id);
    const reason = ban.reason ?? audit?.reason;

    await log(
      'moderation',
      'Member Banned',
      [
        f('Member', `<@${ban.user.id}> (${ban.user.username})`),
        f('ID', `\`${ban.user.id}\``),
        f('Done by', audit ? mention(audit.executorId) : 'Unknown'),
        f('Reason', reason ? clip(reason, 300) : 'No reason given'),
        f('Banned', t(Date.now())),
      ],
      avatar(ban.user)
    );
  });

  on(Events.GuildBanRemove, async (ban) => {
    if (!mine(ban.guild)) return;

    const audit = await executorOf(ban.guild, AuditLogEvent.MemberBanRemove, (e) => e.targetId === ban.user.id);

    await log(
      'moderation',
      'Member Unbanned',
      [
        f('Member', `<@${ban.user.id}> (${ban.user.username})`),
        f('ID', `\`${ban.user.id}\``),
        ...doneBy(audit),
        f('Unbanned', t(Date.now())),
      ],
      avatar(ban.user)
    );
  });

  // ---------- Voice ----------

  on(Events.VoiceStateUpdate, async (o, n) => {
    if (!mine(n.guild)) return;

    const member = n.member ?? o.member;

    if (!member) return;

    const user = member.user;
    const thumb = avatar(user);
    const who = f('Member', `<@${user.id}> (${user.username})`);
    const id = f('ID', `\`${user.id}\``);

    if (!o.channelId && n.channelId) {
      return log('voice', 'Joined Voice Channel', [who, id, f('Channel', `<#${n.channelId}>`), f('Joined', t(Date.now()))], thumb);
    }

    if (o.channelId && !n.channelId) {
      return log('voice', 'Left Voice Channel', [who, id, f('Channel', `<#${o.channelId}>`), f('Left', t(Date.now()))], thumb);
    }

    if (o.channelId !== n.channelId) {
      return log(
        'voice',
        'Moved Voice Channel',
        [who, id, f('From', `<#${o.channelId}>`), f('To', `<#${n.channelId}>`), f('Moved', t(Date.now()))],
        thumb
      );
    }

    const changes = [];

    if (o.serverMute !== n.serverMute) changes.push(n.serverMute ? '🔇 Server muted' : '🔊 Server unmuted');
    if (o.serverDeaf !== n.serverDeaf) changes.push(n.serverDeaf ? '🔇 Server deafened' : '🔊 Server undeafened');
    if (o.selfMute !== n.selfMute) changes.push(n.selfMute ? 'Muted themselves' : 'Unmuted themselves');
    if (o.selfDeaf !== n.selfDeaf) changes.push(n.selfDeaf ? 'Deafened themselves' : 'Undeafened themselves');
    if (o.streaming !== n.streaming) changes.push(n.streaming ? '📺 Started streaming' : 'Stopped streaming');
    if (o.selfVideo !== n.selfVideo) changes.push(n.selfVideo ? '📷 Turned camera on' : 'Turned camera off');
    if (o.suppress !== n.suppress) changes.push(n.suppress ? 'Suppressed (stage)' : 'Unsuppressed (stage)');

    if (!changes.length) return;

    return log('voice', 'Voice State Changed', [who, id, f('Channel', `<#${n.channelId}>`), f('Changes', changes.join(', '))], thumb);
  });

  // ---------- Server ----------

  on(Events.GuildUpdate, async (oldG, newG) => {
    if (!mine(newG)) return;

    const changes = diff(oldG, newG, guildDefs);

    if (!changes.length) return;

    const audit = await executorOf(newG, AuditLogEvent.GuildUpdate);

    await log('server', 'Server Updated', [...changes, ...doneBy(audit)]);
  });

  on(Events.GuildEmojiCreate, async (emoji) => {
    if (!mine(emoji.guild)) return;

    const audit = await executorOf(emoji.guild, AuditLogEvent.EmojiCreate, (e) => e.targetId === emoji.id);

    await log(
      'server',
      'Emoji Created',
      [f('Emoji', `${emoji} (\`${emoji.name}\`)`), f('ID', `\`${emoji.id}\``), f('Animated', emoji.animated ? 'Yes' : 'No'), ...doneBy(audit)],
      emoji.imageURL()
    );
  });

  on(Events.GuildEmojiDelete, async (emoji) => {
    if (!mine(emoji.guild)) return;

    const audit = await executorOf(emoji.guild, AuditLogEvent.EmojiDelete, (e) => e.targetId === emoji.id);

    await log(
      'server',
      'Emoji Deleted',
      [f('Name', `\`${emoji.name}\``), f('ID', `\`${emoji.id}\``), f('Animated', emoji.animated ? 'Yes' : 'No'), ...doneBy(audit)],
      emoji.imageURL()
    );
  });

  on(Events.GuildEmojiUpdate, async (oldE, newE) => {
    if (!mine(newE.guild) || oldE.name === newE.name) return;

    const audit = await executorOf(newE.guild, AuditLogEvent.EmojiUpdate, (e) => e.targetId === newE.id);

    await log(
      'server',
      'Emoji Renamed',
      [f('Emoji', `${newE} (\`${newE.id}\`)`), f('Before', `\`${oldE.name}\``), f('After', `\`${newE.name}\``), ...doneBy(audit)],
      newE.imageURL()
    );
  });

  on(Events.GuildStickerCreate, async (sticker) => {
    if (!mine(sticker.guild)) return;

    const audit = await executorOf(sticker.guild, AuditLogEvent.StickerCreate, (e) => e.targetId === sticker.id);

    await log(
      'server',
      'Sticker Created',
      [f('Name', `\`${sticker.name}\``), f('ID', `\`${sticker.id}\``), f('Description', sticker.description), ...doneBy(audit)],
      sticker.url
    );
  });

  on(Events.GuildStickerDelete, async (sticker) => {
    if (!mine(sticker.guild)) return;

    const audit = await executorOf(sticker.guild, AuditLogEvent.StickerDelete, (e) => e.targetId === sticker.id);

    await log(
      'server',
      'Sticker Deleted',
      [f('Name', `\`${sticker.name}\``), f('ID', `\`${sticker.id}\``), ...doneBy(audit)],
      sticker.url
    );
  });

  on(Events.InviteCreate, async (invite) => {
    if (!mine(invite.guild)) return;

    const cache = inviteCache.get(invite.guild.id) ?? new Map();
    cache.set(invite.code, { uses: invite.uses ?? 0, maxUses: invite.maxUses ?? 0 });
    inviteCache.set(invite.guild.id, cache);

    await log('server', 'Invite Created', [
      f('Code', `\`${invite.code}\``),
      f('Channel', invite.channelId ? `<#${invite.channelId}>` : null),
      f('Created by', invite.inviter ? mention(invite.inviter.id) : 'Unknown'),
      f('Max uses', invite.maxUses ? String(invite.maxUses) : 'Unlimited'),
      f('Expires', invite.expiresTimestamp ? t(invite.expiresTimestamp) : 'Never'),
      f('Temporary membership', invite.temporary ? 'Yes' : null),
    ]);
  });

  on(Events.InviteDelete, async (invite) => {
    if (!mine(invite.guild)) return;

    await log('server', 'Invite Deleted', [
      f('Code', `\`${invite.code}\``),
      f('Channel', invite.channelId ? `<#${invite.channelId}>` : null),
    ]);
  });
}

module.exports = {
  register,
  send,
  entry,
  logSlashCommand,
  logPrefixCommand,
  f,
  t,
  quote,
  clip,
  mention,
  avatar,
  valid,
};