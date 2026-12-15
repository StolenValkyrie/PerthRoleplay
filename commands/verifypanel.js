const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  PermissionFlagsBits,
} = require('discord.js');

const config = require('../lib/config');

const {
  SEP,
  V2,
  build,
  card,
  notice,
  payload,
  editPayload,
  reply,
  msgReply,
  isAdmin,
  when,
} = require('../lib/helpers');

const DOCK_API = 'https://api.docksys.xyz';
const DOCK_SITE = 'https://docksys.xyz';
const UNVERIFIED_ROLE_ID = '1566066035084234766';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ==========================================
// DOCK API
// ==========================================

async function dock(method, path, body) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(`${DOCK_API}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${process.env.DOCK_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: body ? JSON.stringify(body) : undefined,
    });

    const json = await res.json().catch(() => null);

    if (res.status === 429) {
      const wait = Number(
        res.headers.get('retry-after') ??
        json?.meta?.rateLimit?.retryAfter ??
        1
      );

      await sleep(Math.max(wait, 1) * 1000);
      continue;
    }

    return { ok: res.ok, status: res.status, json };
  }

  return { ok: false, status: 429, json: null };
}

// Dock's response shape for a found link is not documented in the code I was given,
// so this checks the most likely field names. If verification says it could not read
// the account, check the console: the raw Dock response is printed there.
function robloxIdFrom(json) {
  const d = json?.data ?? json ?? {};

  const candidates = [
    d.robloxId,
    d.robloxUserId,
    d.roblox?.id,
    d.roblox?.userId,
    d.account?.robloxId,
    d.result?.robloxId,
    d.userId,
  ];

  const found = candidates.find(
    (v) => v !== undefined && v !== null && /^\d+$/.test(String(v))
  );

  return found ? String(found) : null;
}

// Returns { status: 'linked', robloxId } | { status: 'none' } | { status: 'error' }
async function lookupLink(user, guildId) {
  const res = await dock(
    'GET',
    `/v2/discord?discordId=${user.id}&guildId=${guildId}`
  );

  if (res.ok) {
    const robloxId = robloxIdFrom(res.json);

    if (!robloxId) {
      console.error(
        '[verify] Dock found a link but no Roblox ID could be read. Response:',
        JSON.stringify(res.json)
      );
      return { status: 'error' };
    }

    return { status: 'linked', robloxId };
  }

  if (res.json?.error?.code === 'LINK_NOT_FOUND') {
    return { status: 'none' };
  }

  console.error('[verify] Dock lookup failed:', res.status, JSON.stringify(res.json));
  return { status: 'error' };
}

// ==========================================
// ROBLOX API
// ==========================================

// Returns { id, name, displayName, created } or null
async function getRobloxUser(id) {
  try {
    const res = await fetch(`https://users.roblox.com/v1/users/${id}`);
    if (!res.ok) return null;
    return await res.json();
  } catch (error) {
    console.error('[verify] Roblox user lookup failed:', error.message);
    return null;
  }
}

async function getRobloxHeadshot(id) {
  try {
    const res = await fetch(
      `https://thumbnails.roblox.com/v1/users/avatar-headshot?userIds=${id}&size=150x150&format=Png&isCircular=false`
    );
    if (!res.ok) return null;
    const json = await res.json();
    return json.data?.[0]?.imageUrl ?? null;
  } catch {
    return null;
  }
}

// ==========================================
// DISCORD PROFILE PICTURE EMOJI
// ==========================================

// Makes (or reuses) a bot emoji of the user's profile picture.
async function avatarEmoji(client, user) {
  try {
    const emojis = await client.application.emojis.fetch();
    const hash = (user.avatar ?? 'default').replace(/[^a-zA-Z0-9]/g, '').slice(0, 8);
    const name = `p_${user.id}_${hash}`;

    let emoji = emojis.find((e) => e.name === name);

    if (!emoji) {
      // Bots can hold 2000 emojis, so clear some old profile picture ones first.
      const old = emojis.filter((e) => e.name.startsWith('p_'));
      if (old.size >= 1500) {
        for (const e of [...old.values()].slice(0, 100)) {
          await e.delete().catch(() => {});
        }
      }

      emoji = await client.application.emojis.create({
        attachment: user.displayAvatarURL({ extension: 'png', size: 128, forceStatic: true }),
        name,
      });
    }

    return emoji.toString();
  } catch (error) {
    console.error('[verify] Could not create avatar emoji:', error.message);
    return '';
  }
}

// ==========================================
// VIEWS
// ==========================================

function notFoundView(emoji, user) {
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setLabel('Verify Account')
      .setStyle(ButtonStyle.Link)
      .setURL(DOCK_SITE)
  );

  return build([
    '# Account Not Found\n' +
      `No account linked for ${emoji} [${user.username}](https://discord.com/users/${user.id})\n\n` +
      'Click **Verify Account** to link your Roblox Account.',
    SEP,
    row,
  ]);
}

function continueView(rbx, headshot) {
  const text =
    `# ${rbx.name}\n` +
    `You are linked to ${rbx.name} (${rbx.id}).\n` +
    `Would you like to continue as ${rbx.name}?`;

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('verify_continue')
      .setLabel('Continue')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setLabel('Change Account')
      .setStyle(ButtonStyle.Link)
      .setURL(DOCK_SITE)
  );

  return build([
    headshot ? { section: text, thumbnail: headshot } : text,
    SEP,
    row,
  ]);
}

function alreadyVerifiedView(rbx) {
  const who = rbx ? rbx.name : 'your Roblox account';

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('verify_change_yes')
      .setLabel('Yes')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId('verify_change_cancel')
      .setLabel('Cancel')
      .setStyle(ButtonStyle.Danger)
  );

  return build([
    `You are already verified with ${who}, would you like to change accounts?`,
    SEP,
    row,
  ]);
}

const errorView = (text) => notice(text);

// Works out which container to show for the person pressing Verify
async function resolveView(interaction, { skipVerified = false } = {}) {
  const { user, guild, client } = interaction;

  if (!process.env.DOCK_API_KEY) {
    console.error('[verify] Missing DOCK_API_KEY.');
    return errorView('Verification is not set up yet. Please tell a staff member.');
  }

  const member = await guild.members.fetch(user.id);
  const link = await lookupLink(user, guild.id);

  if (link.status === 'error') {
    return errorView('Something went wrong checking your account. Please try again in a moment.');
  }

  const rbx = link.status === 'linked' ? await getRobloxUser(link.robloxId) : null;

  if (link.status === 'linked' && !rbx) {
    return errorView('Could not load your Roblox account. Please try again in a moment.');
  }

  if (!skipVerified && member.roles.cache.has(config.verify.verifiedRoleId)) {
    return alreadyVerifiedView(rbx);
  }

  if (link.status === 'none') {
    return notFoundView(await avatarEmoji(client, user), user);
  }

  return continueView(rbx, await getRobloxHeadshot(rbx.id));
}

// ==========================================
// VERIFICATION LOG
// ==========================================

function buildLog(member, rbx, headshot) {
  const user = member.user;

  const discordText =
    '### Discord\n' +
    `Username: ${user.username}\n` +
    `Display name: ${user.globalName ?? user.username} (server nick: ${member.nickname ?? 'None'})\n` +
    `ID: \`${user.id}\` • <@${user.id}>\n` +
    `Account created: ${when(user.createdTimestamp)}\n` +
    `Joined server: ${member.joinedTimestamp ? when(member.joinedTimestamp) : 'Unknown'}`;

  const robloxText =
    '### Roblox\n' +
    `Username: ${rbx.name}\n` +
    `Display name: ${rbx.displayName}\n` +
    `ID: \`${rbx.id}\` • [Profile](https://www.roblox.com/users/${rbx.id}/profile)\n` +
    `Account created: ${when(Date.parse(rbx.created))}`;

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`verify_kick:${user.id}`)
      .setLabel('Kick')
      .setStyle(ButtonStyle.Danger),
    new ButtonBuilder()
      .setLabel('Check Discord Profile')
      .setStyle(ButtonStyle.Link)
      .setURL(`https://discord.com/users/${user.id}`),
    new ButtonBuilder()
      .setLabel('Check Roblox Profile')
      .setStyle(ButtonStyle.Link)
      .setURL(`https://www.roblox.com/users/${rbx.id}/profile`)
  );

  // The Discord picture sits in the Discord section, the Roblox picture in the Roblox section
  return build([
    '# Member Verified',
    { section: discordText, thumbnail: user.displayAvatarURL({ extension: 'png', size: 256 }) },
    headshot ? { section: robloxText, thumbnail: headshot } : robloxText,
    SEP,
    row,
  ]);
}

async function sendLog(client, member, rbx, headshot) {
  try {
    const channel = await client.channels.fetch(config.verify.logChannelId);

    await channel.send({
      components: [buildLog(member, rbx, headshot)],
      flags: V2,
      allowedMentions: { parse: [] },
    });
  } catch (error) {
    console.error('[verify] Could not send verification log:', error);
  }
}

// ==========================================
// BUTTON HANDLERS
// ==========================================

async function onVerifyClick(interaction) {
  await interaction.reply(
    payload(notice('Checking your linked account...'), { ephemeral: true })
  );

  const view = await resolveView(interaction);

  return interaction.editReply(editPayload(view));
}

async function onChangeYes(interaction) {
  await interaction.deferUpdate();

  const view = await resolveView(interaction, { skipVerified: true });

  return interaction.editReply(editPayload(view));
}

async function onChangeCancel(interaction) {
  return interaction.update(editPayload(notice('Cancelled.')));
}

async function onContinue(interaction) {
  await interaction.deferUpdate();

  const { user, guild, client } = interaction;

  const member = await guild.members.fetch(user.id);
  const link = await lookupLink(user, guild.id);

  if (link.status === 'error') {
    return interaction.editReply(
      editPayload(errorView('Something went wrong checking your account. Please try again in a moment.'))
    );
  }

  if (link.status === 'none') {
    return interaction.editReply(
      editPayload(notFoundView(await avatarEmoji(client, user), user))
    );
  }

  const rbx = await getRobloxUser(link.robloxId);

  if (!rbx) {
    return interaction.editReply(
      editPayload(errorView('Could not load your Roblox account. Please try again in a moment.'))
    );
  }

  try {
    await member.roles.add(config.verify.roleIds, 'Verified with Dock');
  } catch (error) {
    console.error('[verify] Could not give roles:', error);

    return interaction.editReply(
      editPayload(errorView('I could not give you your roles. Please tell a staff member.'))
    );
  }

  // Remove the Unverified role. This doesn't block verification if it fails.
  if (member.roles.cache.has(UNVERIFIED_ROLE_ID)) {
    await member.roles
      .remove(UNVERIFIED_ROLE_ID, 'Verified with Dock')
      .catch((error) => console.error('[verify] Could not remove Unverified role:', error));
  }

  await interaction.editReply(
    editPayload(
      notice(
        `You've verified with ${rbx.name}!\n\n` +
        `**Roles Given:**\n${config.verify.roleIds.map((id) => `<@&${id}>`).join('\n')}`
      )
    )
  );

  await sendLog(client, member, rbx, await getRobloxHeadshot(rbx.id));
}

async function onKick(interaction) {
  if (!interaction.member.permissions.has(PermissionFlagsBits.KickMembers)) {
    return reply(interaction, 'You need the **Kick Members** permission to do that.');
  }

  const userId = interaction.customId.split(':')[1];
  const target = await interaction.guild.members.fetch(userId).catch(() => null);

  if (!target) {
    return reply(interaction, 'That member is no longer in the server.');
  }

  const executor = interaction.member;

  if (
    executor.id !== interaction.guild.ownerId &&
    target.roles.highest.position >= executor.roles.highest.position
  ) {
    return reply(interaction, 'You cannot kick someone with a role equal to or higher than yours.');
  }

  if (!target.kickable) {
    return reply(interaction, 'I cannot kick that member. Check my permissions and role order.');
  }

  await target.kick(`Kicked from the verification log by ${interaction.user.tag}`);

  return reply(interaction, `Kicked <@${userId}>.`);
}

// ==========================================
// VERIFICATION PANEL
// ==========================================

// Banner, separator, text, separator, grey Verify button, separator, footer
function createVerificationPanel() {
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('verify_start')
      .setLabel('Verify')
      .setStyle(ButtonStyle.Secondary)
  );

  return card({
    top: config.banners.verify,
    text: '# Verification\nVerify to talk in the server, and play within sessions.',
    rows: [row],
  });
}

// ==========================================
// EXPORTS
// ==========================================

module.exports = {
  // Prefix: >verifypanel
  prefixCommands: {
    async verifypanel(message) {
      if (!isAdmin(message.member)) {
        return msgReply(message, 'You need Administrator permission to use this command.');
      }

      await message.channel.send({
        components: [createVerificationPanel()],
        flags: V2,
      });

      return msgReply(message, 'Verification panel sent.');
    },
  },

  buttons: {
    verify_start: onVerifyClick,
    verify_continue: onContinue,
    verify_change_yes: onChangeYes,
    verify_change_cancel: onChangeCancel,
    verify_kick: onKick,
  },
};