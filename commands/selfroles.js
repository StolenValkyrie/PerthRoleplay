const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  PermissionFlagsBits,
  SlashCommandBuilder,
} = require('discord.js');

const config = require('../config');

const {
  EPHEMERAL,
  V2,
  build,
  card,
  editPayload,
  notice,
  payload,
  reply,
  msgReply,
  isStaff,
  loadStore,
  saveStore,
  truncate,
} = require('../lib/helpers');

const { entry, f, mention, t, valid } = require('../lib/logging');

const cfg = config.selfroles ?? {};

const MAX_PANELS = 15;
const MAX_ROLES = 25; // 5 buttons per row, 5 rows

// Roles with any of these permissions can never be handed out by a button
const DANGEROUS = [
  PermissionFlagsBits.Administrator,
  PermissionFlagsBits.ManageGuild,
  PermissionFlagsBits.ManageRoles,
  PermissionFlagsBits.ManageChannels,
  PermissionFlagsBits.ManageMessages,
  PermissionFlagsBits.ManageWebhooks,
  PermissionFlagsBits.ManageNicknames,
  PermissionFlagsBits.BanMembers,
  PermissionFlagsBits.KickMembers,
  PermissionFlagsBits.ModerateMembers,
  PermissionFlagsBits.MentionEveryone,
  PermissionFlagsBits.ViewAuditLog,
];

// ==========================================
// STORAGE
// ==========================================

const load = () => ({ panels: loadStore('selfroles').panels ?? {} });
const save = (data) => saveStore('selfroles', data);

const slug = (s) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '')
    .slice(0, 20);

const parseRoleId = (s) => String(s ?? '').match(/\d{17,20}/)?.[0] ?? null;
const parseChannelId = (s) => String(s ?? '').match(/\d{17,20}/)?.[0] ?? null;

const EMOJI = /^(<a?:\w+:\d+>|\p{Extended_Pictographic}\uFE0F?)$/u;

// ==========================================
// PERMISSIONS
// ==========================================

const canManage = (member) =>
  isStaff(member) ||
  (cfg.managerRoleIds ?? []).some((id) => member?.roles?.cache?.has(id));

const NO_PERMISSION = 'You do not have permission to manage self roles.';

// Returns a reason the role cannot be handed out, or null when it is fine
function roleProblem(guild, role) {
  if (!role) return 'That role does not exist.';
  if (role.id === guild.id) return 'You cannot use @everyone.';
  if (role.managed) return 'That role is managed by an integration and cannot be given out.';

  const blocked = [...(config.staffRoleIds ?? []), ...(cfg.blockedRoleIds ?? [])];

  if (blocked.includes(role.id)) return 'That role is blocked from self roles (staff or blocked list).';
  if (role.permissions.any(DANGEROUS)) {
    return 'That role has powerful permissions (like Administrator or Manage Roles), so it cannot be a self role.';
  }

  const me = guild.members.me;

  if (!me?.permissions.has(PermissionFlagsBits.ManageRoles)) {
    return 'I need the Manage Roles permission to give out roles.';
  }

  if (role.position >= me.roles.highest.position) {
    return 'That role is above my highest role. Move my role higher in Server Settings > Roles.';
  }

  return null;
}

// ==========================================
// LOG
// ==========================================

async function logChange(client, userId, change) {
  if (!valid(cfg.logChannelId)) return;

  try {
    const channel = await client.channels.fetch(cfg.logChannelId);

    await channel.send({
      components: [
        build(
          entry('Self Roles Changed', [
            f('Done by', mention(userId)),
            f('Change', change),
            f('Time', t(Date.now())),
          ]),
          { footer: Boolean(config.logs?.showFooter) }
        ),
      ],
      flags: V2,
      allowedMentions: { parse: [] },
    });
  } catch (error) {
    console.error('[selfroles] Could not send log:', error.message);
  }
}

// ==========================================
// THE PANEL MESSAGE
// ==========================================

function panelContainer(panel, guild) {
  const rows = [];

  for (let i = 0; i < panel.roles.length; i += 5) {
    rows.push(
      new ActionRowBuilder().addComponents(
        panel.roles.slice(i, i + 5).map((entryRole) => {
          const role = guild.roles.cache.get(entryRole.roleId);

          const button = new ButtonBuilder()
            .setCustomId(`selfrole:${panel.id}:${entryRole.roleId}`)
            .setLabel(truncate(entryRole.label || role?.name || 'Role', 80))
            .setStyle(ButtonStyle.Secondary);

          if (entryRole.emoji) button.setEmoji(entryRole.emoji);

          return button;
        })
      )
    );
  }

  const modeLine =
    panel.mode === 'unique'
      ? '\n\n-# You can only have one role from this panel at a time.'
      : '\n\n-# Press a button to add the role, press it again to remove it.';

  return card({
    top: config.banners.selfroles,
    text: `# ${panel.title}\n${panel.text}${modeLine}`,
    rows,
  });
}

// Posts the panel, or edits the live message. Sticky panels are deleted and re-posted at the bottom.
async function postPanel(client, data, panel) {
  const channel = await client.channels.fetch(panel.channelId).catch(() => null);

  if (!channel?.isTextBased() || !channel.send) {
    return { ok: false, text: 'I cannot find that channel or send messages in it.' };
  }

  if (!panel.roles.length) {
    return { ok: false, text: 'Add at least one role to the panel first.' };
  }

  const container = panelContainer(panel, channel.guild);
  const old = panel.messageId
    ? await channel.messages.fetch(panel.messageId).catch(() => null)
    : null;

  try {
    if (old && !panel.sticky) {
      await old.edit(editPayload(container));
    } else {
      if (old) await old.delete().catch(() => null);

      const sent = await channel.send(payload(container));
      panel.messageId = sent.id;
    }
  } catch (error) {
    return { ok: false, text: `Discord rejected the panel: ${truncate(error.message, 200)}` };
  }

  save(data);

  return { ok: true, text: `Panel \`${panel.id}\` is live in <#${panel.channelId}>.` };
}

// After an edit: update the live message if there is one
async function refresh(client, data, panel) {
  save(data);

  if (!panel.messageId) return '';

  const result = await postPanel(client, data, panel);

  return result.ok ? ' The live panel was updated.' : ` (Could not update the live panel: ${result.text})`;
}

// ==========================================
// STICKY PANELS
// A sticky panel moves back to the bottom of its channel a few seconds after people stop talking.
// ==========================================

const stickyTimers = new Map();

function scheduleSticky(client, panelId) {
  clearTimeout(stickyTimers.get(panelId));

  const delay = Math.max(1, cfg.stickyDelaySeconds ?? 4) * 1000;

  stickyTimers.set(
    panelId,
    setTimeout(async () => {
      stickyTimers.delete(panelId);

      try {
        const data = load();
        const panel = data.panels[panelId];

        if (panel?.sticky) await postPanel(client, data, panel);
      } catch (error) {
        console.error('[selfroles] Sticky repost failed:', error.message);
      }
    }, delay)
  );
}

function startSticky(client) {
  client.on('messageCreate', (message) => {
    if (!message.guild || message.author.id === client.user.id) return;

    for (const panel of Object.values(load().panels)) {
      if (panel.sticky && panel.channelId === message.channelId && panel.messageId) {
        scheduleSticky(client, panel.id);
      }
    }
  });
}

// ==========================================
// MANAGEMENT (shared by slash and prefix)
// a = { id, title, text, role, label, emoji, mode, on, channelId }
// ctx = { client, guild, userId, channelId }
// ==========================================

const USAGE =
  '**Self role commands** (`/selfroles ...` or `>selfrole ...`)\n' +
  '`create <id> <title>` - new panel in this channel\n' +
  '`add <id> <@role> [emoji] [label]` - add a role button, or change its label/emoji\n' +
  '`remove <id> <@role>` - remove a role button\n' +
  '`title <id> <text>` / `text <id> <text>` - edit the heading / description (use \\n for a new line)\n' +
  '`mode <id> <toggle|unique>` - unique = only one role from the panel\n' +
  '`sticky <id> <on|off>` - keep the panel at the bottom of its channel\n' +
  '`channel <id> <#channel>` - move the panel\n' +
  '`post <id>` - post or refresh the panel\n' +
  '`delete <id>` - delete the panel\n' +
  '`list` - show all panels';

function listText(data) {
  const panels = Object.values(data.panels);

  if (!panels.length) return 'There are no self role panels yet. Create one with `create <id> <title>`.';

  return [
    '# Self Role Panels',
    '',
    ...panels.map(
      (p) =>
        `**\`${p.id}\`** - ${p.title}\n` +
        `<#${p.channelId}> | ${p.mode} | sticky ${p.sticky ? 'on' : 'off'} | ${p.messageId ? 'posted' : 'not posted'}\n` +
        (p.roles.length ? p.roles.map((r) => `<@&${r.roleId}>`).join(' ') : '*no roles yet*')
    ),
  ].join('\n');
}

async function handle(sub, a, ctx) {
  const { client, guild, userId } = ctx;
  const data = load();

  if (sub === 'list') return listText(data);

  if (sub === 'create') {
    const id = slug(a.id);

    if (!id) return 'Give the panel an ID using letters, numbers and dashes, like `colours`.';
    if (data.panels[id]) return `A panel called \`${id}\` already exists.`;
    if (Object.keys(data.panels).length >= MAX_PANELS) {
      return `You can only have ${MAX_PANELS} panels. Delete one first.`;
    }

    data.panels[id] = {
      id,
      title: truncate((a.title || 'Get Roles').trim(), 100),
      text: 'Pick the roles you want below.',
      channelId: a.channelId || ctx.channelId,
      messageId: null,
      sticky: false,
      mode: 'toggle',
      roles: [],
    };

    save(data);
    await logChange(client, userId, `Created panel \`${id}\``);

    return `Created panel \`${id}\`. Add roles with \`add ${id} <@role>\`, then \`post ${id}\`.`;
  }

  const id = slug(a.id);
  const panel = data.panels[id];

  if (!panel) return `There is no panel with the ID \`${id || '?'}\`. Use \`list\` to see them.`;

  switch (sub) {
    case 'add': {
      const roleId = parseRoleId(a.role);
      const role = roleId ? guild.roles.cache.get(roleId) : null;
      const problem = roleProblem(guild, role);

      if (problem) return problem;

      const existing = panel.roles.find((r) => r.roleId === roleId);

      if (!existing && panel.roles.length >= MAX_ROLES) {
        return `A panel can have up to ${MAX_ROLES} roles.`;
      }

      const label = a.label ? truncate(a.label.trim(), 80) : null;
      const emoji = a.emoji && EMOJI.test(a.emoji.trim()) ? a.emoji.trim() : null;

      if (a.emoji && !emoji) return 'That is not a valid emoji. Use a normal emoji or a custom one from this server.';

      if (existing) {
        if (label) existing.label = label;
        if (emoji) existing.emoji = emoji;
      } else {
        panel.roles.push({ roleId, label, emoji });
      }

      await logChange(client, userId, `${existing ? 'Updated' : 'Added'} <@&${roleId}> on panel \`${id}\``);

      return `${existing ? 'Updated' : 'Added'} **${role.name}** on \`${id}\`.${await refresh(client, data, panel)}`;
    }

    case 'remove': {
      const roleId = parseRoleId(a.role);
      const index = panel.roles.findIndex((r) => r.roleId === roleId);

      if (index === -1) return 'That role is not on this panel.';

      panel.roles.splice(index, 1);
      await logChange(client, userId, `Removed <@&${roleId}> from panel \`${id}\``);

      if (!panel.roles.length && panel.messageId) {
        // A panel with no buttons is pointless, so take the message down
        const channel = await client.channels.fetch(panel.channelId).catch(() => null);
        await channel?.messages.delete(panel.messageId).catch(() => null);
        panel.messageId = null;
        save(data);

        return `Removed the role. The panel has no roles left, so its message was taken down.`;
      }

      return `Removed the role from \`${id}\`.${await refresh(client, data, panel)}`;
    }

    case 'title': {
      if (!a.title?.trim()) return 'Usage: `title <id> <text>`';

      panel.title = truncate(a.title.trim(), 100);
      await logChange(client, userId, `Changed the title of \`${id}\``);

      return `Title updated.${await refresh(client, data, panel)}`;
    }

    case 'text': {
      if (!a.text?.trim()) return 'Usage: `text <id> <text>`';

      panel.text = truncate(a.text.trim().replace(/\\n/g, '\n'), 1500);
      await logChange(client, userId, `Changed the description of \`${id}\``);

      return `Description updated.${await refresh(client, data, panel)}`;
    }

    case 'mode': {
      if (!['toggle', 'unique'].includes(a.mode)) return 'Mode must be `toggle` or `unique`.';

      panel.mode = a.mode;
      await logChange(client, userId, `Set \`${id}\` to **${a.mode}** mode`);

      return `Panel \`${id}\` is now in **${a.mode}** mode.${await refresh(client, data, panel)}`;
    }

    case 'sticky': {
      panel.sticky = Boolean(a.on);
      await logChange(client, userId, `Turned sticky **${a.on ? 'on' : 'off'}** for \`${id}\``);

      return `Sticky is now **${a.on ? 'on' : 'off'}** for \`${id}\`.${await refresh(client, data, panel)}`;
    }

    case 'channel': {
      const channelId = parseChannelId(a.channelId);
      const channel = channelId ? await client.channels.fetch(channelId).catch(() => null) : null;

      if (!channel?.isTextBased() || channel.guildId !== guild.id) return 'I could not find that text channel.';

      // Take the old message down, the next post goes in the new channel
      if (panel.messageId) {
        const old = await client.channels.fetch(panel.channelId).catch(() => null);
        await old?.messages.delete(panel.messageId).catch(() => null);
        panel.messageId = null;
      }

      panel.channelId = channel.id;
      save(data);
      await logChange(client, userId, `Moved panel \`${id}\` to <#${channel.id}>`);

      return `Panel \`${id}\` will now be posted in ${channel}. Run \`post ${id}\` to send it.`;
    }

    case 'post': {
      const result = await postPanel(client, data, panel);
      if (result.ok) await logChange(client, userId, `Posted panel \`${id}\` in <#${panel.channelId}>`);

      return result.text;
    }

    case 'delete': {
      if (panel.messageId) {
        const channel = await client.channels.fetch(panel.channelId).catch(() => null);
        await channel?.messages.delete(panel.messageId).catch(() => null);
      }

      clearTimeout(stickyTimers.get(id));
      delete data.panels[id];
      save(data);
      await logChange(client, userId, `Deleted panel \`${id}\``);

      return `Deleted panel \`${id}\`.`;
    }

    default:
      return USAGE;
  }
}

// ==========================================
// THE BUTTONS
// ==========================================

async function pressRole(interaction) {
  const [, panelId, roleId] = interaction.customId.split(':');

  await interaction.deferReply({ flags: EPHEMERAL });

  const done = (text) => interaction.editReply(editPayload(notice(text)));

  const panel = load().panels[panelId];

  if (!panel || !panel.roles.some((r) => r.roleId === roleId)) {
    return done('This role button is no longer available.');
  }

  const guild = interaction.guild;
  const role = guild.roles.cache.get(roleId);
  const problem = roleProblem(guild, role);

  if (problem) return done(`I cannot give that role right now. ${problem}`);

  const member = interaction.member;
  const reason = `Self role panel ${panel.id}`;

  if (member.roles.cache.has(roleId)) {
    await member.roles.remove(roleId, reason);
    return done(`Removed **${role.name}**.`);
  }

  if (panel.mode === 'unique') {
    const others = panel.roles
      .map((r) => r.roleId)
      .filter((id) => id !== roleId && member.roles.cache.has(id));

    if (others.length) await member.roles.remove(others, reason);
  }

  await member.roles.add(roleId, reason);

  return done(`You now have **${role.name}**.`);
}

// ==========================================
// COMMAND
// ==========================================

const idOption = (option) => option.setName('id').setDescription('Panel ID, like colours').setRequired(true);
const roleOption = (option) => option.setName('role').setDescription('The role').setRequired(true);

module.exports = {
  data: new SlashCommandBuilder()
    .setName('selfroles')
    .setDescription('Manage self role panels (buttons that give roles)')

    .addSubcommand((sub) =>
      sub
        .setName('create')
        .setDescription('Create a new panel')
        .addStringOption(idOption)
        .addStringOption((o) => o.setName('title').setDescription('Panel heading').setMaxLength(100))
        .addChannelOption((o) =>
          o
            .setName('channel')
            .setDescription('Where to post it (default: this channel)')
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
        )
    )

    .addSubcommand((sub) =>
      sub
        .setName('add')
        .setDescription('Add a role button, or change its label or emoji')
        .addStringOption(idOption)
        .addRoleOption(roleOption)
        .addStringOption((o) => o.setName('label').setDescription('Button text (default: role name)').setMaxLength(80))
        .addStringOption((o) => o.setName('emoji').setDescription('Button emoji'))
    )

    .addSubcommand((sub) =>
      sub
        .setName('remove')
        .setDescription('Remove a role button')
        .addStringOption(idOption)
        .addRoleOption(roleOption)
    )

    .addSubcommand((sub) =>
      sub
        .setName('title')
        .setDescription('Change the panel heading')
        .addStringOption(idOption)
        .addStringOption((o) => o.setName('text').setDescription('New heading').setRequired(true).setMaxLength(100))
    )

    .addSubcommand((sub) =>
      sub
        .setName('text')
        .setDescription('Change the panel description (use \\n for a new line)')
        .addStringOption(idOption)
        .addStringOption((o) => o.setName('text').setDescription('New description').setRequired(true).setMaxLength(1500))
    )

    .addSubcommand((sub) =>
      sub
        .setName('mode')
        .setDescription('Toggle roles freely, or allow only one role from the panel')
        .addStringOption(idOption)
        .addStringOption((o) =>
          o
            .setName('mode')
            .setDescription('Mode')
            .setRequired(true)
            .addChoices({ name: 'Toggle (any number of roles)', value: 'toggle' }, { name: 'Unique (one role only)', value: 'unique' })
        )
    )

    .addSubcommand((sub) =>
      sub
        .setName('sticky')
        .setDescription('Keep the panel at the bottom of its channel')
        .addStringOption(idOption)
        .addBooleanOption((o) => o.setName('enabled').setDescription('On or off').setRequired(true))
    )

    .addSubcommand((sub) =>
      sub
        .setName('channel')
        .setDescription('Move the panel to another channel')
        .addStringOption(idOption)
        .addChannelOption((o) =>
          o
            .setName('channel')
            .setDescription('New channel')
            .setRequired(true)
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
        )
    )

    .addSubcommand((sub) => sub.setName('post').setDescription('Post or refresh a panel').addStringOption(idOption))
    .addSubcommand((sub) => sub.setName('delete').setDescription('Delete a panel').addStringOption(idOption))
    .addSubcommand((sub) => sub.setName('list').setDescription('List all panels')),

  async execute(interaction) {
    if (!canManage(interaction.member)) return reply(interaction, NO_PERMISSION);

    const o = interaction.options;
    const sub = o.getSubcommand();

    await interaction.deferReply({ flags: EPHEMERAL });

    const text = await handle(
      sub,
      {
        id: o.getString('id'),
        title: sub === 'title' ? o.getString('text') : o.getString('title'),
        text: o.getString('text'),
        role: o.getRole('role')?.id,
        label: o.getString('label'),
        emoji: o.getString('emoji'),
        mode: o.getString('mode'),
        on: o.getBoolean('enabled'),
        channelId: o.getChannel('channel')?.id,
      },
      {
        client: interaction.client,
        guild: interaction.guild,
        userId: interaction.user.id,
        channelId: interaction.channelId,
      }
    );

    return interaction.editReply(editPayload(notice(truncate(text, 3900))));
  },

  // ========================================
  // PREFIX COMMAND: >selfrole (also >selfroles)
  // ========================================

  prefixCommands: {
    selfrole: prefixHandler,
    selfroles: prefixHandler,
  },

  buttons: {
    selfrole: pressRole,
  },

  // Sticky panels listen for messages in their channel
  ready(client) {
    startSticky(client);
  },
};

// Removes the first n space separated words from a string, keeping the spacing of the rest
function after(rest, n) {
  const words = rest.trim().split(/\s+/);
  if (words.length <= n) return '';

  return rest.trim().replace(new RegExp(`^(?:\\S+\\s+){${n}}`), '');
}

async function prefixHandler(message, args, rest) {
  if (!canManage(message.member)) return msgReply(message, NO_PERMISSION);

  const sub = args[0]?.toLowerCase();

  if (!sub || sub === 'help') return msgReply(message, USAGE);

  const a = { id: args[1] };

  switch (sub) {
    case 'create':
      a.title = after(rest, 2);
      break;
    case 'add': {
      a.role = args[2];
      const third = args[3];

      if (third && EMOJI.test(third)) {
        a.emoji = third;
        a.label = after(rest, 4);
      } else {
        a.label = after(rest, 3);
      }
      break;
    }
    case 'remove':
      a.role = args[2];
      break;
    case 'title':
      a.title = after(rest, 2);
      break;
    case 'text':
      a.text = after(rest, 2);
      break;
    case 'mode':
      a.mode = args[2]?.toLowerCase();
      break;
    case 'sticky':
      a.on = args[2]?.toLowerCase() === 'on';
      if (!['on', 'off'].includes(args[2]?.toLowerCase())) {
        return msgReply(message, 'Usage: `>selfrole sticky <id> <on|off>`');
      }
      break;
    case 'channel':
      a.channelId = args[2];
      break;
    case 'post':
    case 'delete':
    case 'list':
      break;
    default:
      return msgReply(message, USAGE);
  }

  const text = await handle(sub, a, {
    client: message.client,
    guild: message.guild,
    userId: message.author.id,
    channelId: message.channel.id,
  });

  return msgReply(message, truncate(text, 3900));
}