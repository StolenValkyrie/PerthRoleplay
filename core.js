const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  MessageFlags,
  PermissionFlagsBits,
} = require('discord.js');

const config = require('./config');
const { SEP, V2, build, isStaff, loadStore, saveStore, reply } = require('./lib/helpers');

const EPH = MessageFlags.Ephemeral;
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

const pc = () => config.partnership ?? {};

// ==========================================
// CONSTANTS + CONFIG
// ==========================================

const PING_LABELS = { none: 'No pings', here: '@here', everyone: '@everyone' };
const PING_TEXT = { here: '@here', everyone: '@everyone' };

const DECIDED_TICKET_CLOSE_MS = 2 * 60 * 1000; // a decided submission's ticket closes after this
const NO_AD_REASON = 'No ad posted';

// config.partnership options (all optional except the first two channels):
//   submissionChannelId   where staff review submissions
//   postChannelId         where accepted partnerships are posted
//   approvalPingRoleId    role pinged for each new submission
//   partnerRoleId         role given to the submitter + reps when accepted
//   ticketCategoryId      category for partnership tickets
//   logChannelId          log channel
//   staffRoleIds          extra roles that can manage partnerships (config.staffRoleIds also counts)
//   adHours               hours after acceptance to confirm our ad, or the partnership is removed (default 48)
//   pingMoreHere          how many MORE members than our server they need to request @here (default 10)
//   pingMoreEveryone      how many MORE members than our server they need to request @everyone (default 20)
//   requirePermanentInvite  reject invites that expire (default true)
//   ourAd                 our ad text, shown to partners in the DM and ticket
//   docksysLookupUrl      DocksYS lookup URL with {discordId} in it (uses DOCKSYS_API_KEY from .env)
const validId = (id) => (/^\d{17,20}$/.test(String(id ?? '')) ? String(id) : null);

const approvalRoleId = () => validId(pc().approvalPingRoleId);
const partnerRoleId = () => validId(pc().partnerRoleId);
const adWindowMs = () => (Number(pc().adHours) > 0 ? Number(pc().adHours) : 48) * HOUR;
// To ping, a partner needs this many MORE members than our own server has
const moreHere = () => Number(pc().pingMoreHere ?? 10);
const moreEveryone = () => Number(pc().pingMoreEveryone ?? 20);

const staffRoleIds = () =>
  [...new Set([...(config.staffRoleIds ?? []), ...(pc().staffRoleIds ?? []), approvalRoleId()])].filter(validId);

const canManage = (member) =>
  Boolean(member) && (isStaff(member) || staffRoleIds().some((id) => member.roles.cache.has(id)));

// ==========================================
// SMALL HELPERS
// ==========================================

const fmtNum = (n) => Number(n).toLocaleString('en-US');
const ts = (ms, style = 'F') => `<t:${Math.floor(ms / 1000)}:${style}>`;
const idsIn = (text) => [...new Set([...String(text ?? '').matchAll(/\d{15,22}/g)].map((m) => m[0]))];
const unescapeNewlines = (s) => String(s).replace(/\\n/g, '\n');
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'partner';
const channelUrl = (guildId, channelId) => `https://discord.com/channels/${guildId}/${channelId}`;

// Turns "discord.gg/abc" into a real URL. Returns null if a link button cannot open it.
function normalizeLink(input) {
  let link = String(input).trim().replace(/^<|>$/g, '');

  if (!/^https?:\/\//i.test(link)) link = `https://${link}`;

  try {
    const url = new URL(link);
    return url.hostname.includes('.') ? url.href : null;
  } catch {
    return null;
  }
}

function inviteCode(link) {
  const m = String(link).match(/(?:discord\.gg|discord(?:app)?\.com\/invite)\/([A-Za-z0-9-]+)/i);
  return m ? m[1] : null;
}

// Safe reply for deferred interactions: a container, with plain text as a fallback
async function ack(interaction, text) {
  try {
    return await interaction.editReply({
      components: [build([text], { footer: false })],
      flags: V2,
      allowedMentions: { parse: [] },
    });
  } catch {
    return interaction.editReply({ content: text, allowedMentions: { parse: [] } }).catch(() => {});
  }
}

const defer = (interaction) => interaction.deferReply({ flags: EPH });

async function dm(client, userId, container) {
  try {
    const user = await client.users.fetch(userId);
    await user.send({ components: [container], flags: V2 });
    return true;
  } catch {
    return false;
  }
}

async function log(client, text) {
  const id = validId(pc().logChannelId);
  if (!id) return;

  try {
    const channel = await client.channels.fetch(id);
    await channel.send({ components: [build([text])], flags: V2, allowedMentions: { parse: [] } });
  } catch (error) {
    console.error('[partnership] Could not send log:', error.message);
  }
}

// ==========================================
// STORAGE
// ==========================================

// Submissions are saved under the staff message ID. Records from before this update have no caseId.
const records = () => Object.values(loadStore('partnerships')).filter((r) => r && r.caseId);

function persist(rec) {
  const all = loadStore('partnerships');
  all[rec.staffMessageId] = rec;
  saveStore('partnerships', all);
}

function nextCaseId() {
  const meta = loadStore('partnermeta');
  meta.counter = (meta.counter ?? 0) + 1;
  saveStore('partnermeta', meta);
  return meta.counter;
}

const findByCase = (n) => records().find((r) => r.caseId === n) ?? null;
const findByTicket = (channelId) => records().find((r) => r.ticketChannelId === channelId) ?? null;

function getBlacklist() {
  const b = loadStore('partnerblacklist');
  b.users = b.users ?? {};
  b.servers = b.servers ?? {};
  return b;
}

const saveBlacklist = (b) => saveStore('partnerblacklist', b);

// ==========================================
// DOCKSYS + SUBMITTER INFO
// ==========================================

// Looks the user up with DocksYS. Needs config.partnership.docksysLookupUrl (with {discordId}) and
// DOCKSYS_API_KEY in .env. Field names are matched loosely; adjust here if DocksYS names them differently.
async function lookupDocksys(discordId) {
  const url = pc().docksysLookupUrl;
  const key = process.env.DOCKSYS_API_KEY;

  if (!url || !key) return { configured: false };

  try {
    const res = await fetch(String(url).replace('{discordId}', discordId), {
      headers: { Authorization: `Bearer ${key}`, 'X-API-Key': key, Accept: 'application/json' },
      signal: AbortSignal.timeout(5000),
    });

    if (res.status === 404) return { configured: true, verified: false };
    if (!res.ok) return { configured: true, error: `DocksYS answered with status ${res.status}` };

    const json = await res.json();
    const d = json?.data ?? json ?? {};

    const robloxId = d.robloxId ?? d.roblox_id ?? d.robloxUserId ?? d.userId ?? null;
    const robloxName = d.robloxUsername ?? d.roblox_username ?? d.robloxName ?? d.username ?? d.name ?? null;

    return {
      configured: true,
      verified: d.verified ?? Boolean(robloxId || robloxName),
      robloxId,
      robloxName,
      displayName: d.displayName ?? d.display_name ?? null,
    };
  } catch (error) {
    return { configured: true, error: error.name === 'TimeoutError' ? 'DocksYS took too long to answer' : error.message };
  }
}

function docksysText(d) {
  if (!d.configured) return 'Lookup is not set up yet. Add `docksysLookupUrl` to the partnership config.';
  if (d.error) return `Could not check: ${d.error}.`;
  if (!d.verified) return '**Verified:** No. This user has no DocksYS verification.';

  return [
    '**Verified:** Yes',
    d.robloxName ? `**Roblox username:** ${d.robloxName}` : null,
    d.displayName ? `**Roblox display name:** ${d.displayName}` : null,
    d.robloxId ? `**Roblox ID:** \`${d.robloxId}\`\n[Roblox profile](https://www.roblox.com/users/${d.robloxId}/profile)` : null,
  ].filter(Boolean).join('\n');
}

async function buildInfo(guild, user) {
  const member = await guild.members.fetch(user.id).catch(() => null);
  const mine = records().filter((r) => r.submitterId === user.id);
  const count = (status) => mine.filter((r) => r.status === status).length;
  const blacklisted = Boolean(getBlacklist().users[user.id]);
  const created = Number.isFinite(user.createdTimestamp) ? user.createdTimestamp : null;

  const lines = [
    '### Submitter Info',
    `**User:** <@${user.id}> (${user.username ?? user.tag})`,
    `**ID:** \`${user.id}\``,
    `**Account created:** ${created ? `${ts(created)} (${ts(created, 'R')})` : 'unknown'}` +
      (created && Date.now() - created < 30 * DAY ? ' • new account' : ''),
  ];

  if (member) {
    const roles = member.roles.cache.filter((r) => r.id !== guild.id);
    const top = member.roles.highest && member.roles.highest.id !== guild.id ? ` • top role <@&${member.roles.highest.id}>` : '';

    lines.push(
      `**Joined this server:** ${member.joinedTimestamp ? `${ts(member.joinedTimestamp)} (${ts(member.joinedTimestamp, 'R')})` : 'unknown'}`,
      `**Roles:** ${roles.size}${top}`
    );
  } else {
    lines.push('**Joined this server:** not in the server');
  }

  lines.push(
    `**Past submissions:** ${mine.length} (${count('accepted')} accepted, ${count('denied')} denied, ${count('removed')} removed)`,
    `**Blacklisted:** ${blacklisted ? 'Yes' : 'No'}`
  );

  return lines.join('\n');
}

// ==========================================
// VIEWS
// ==========================================

const ticketUrl = (rec) => (rec.ticketChannelId && rec.ourGuildId ? channelUrl(rec.ourGuildId, rec.ticketChannelId) : null);

const memberLine = (rec) =>
  rec.memberCount == null
    ? '**Members:** unknown (the invite did not show a count)'
    : `**Members:** ${fmtNum(rec.memberCount)} (from the invite)`;

function pingLine(rec) {
  const asked = PING_LABELS[rec.pings] ?? PING_LABELS.none;
  const got = PING_LABELS[rec.pingsGranted] ?? PING_LABELS.none;
  if (asked === got) return `**Pings:** ${got}`;

  const need = rec.pingNeeds ? (rec.pings === 'everyone' ? rec.pingNeeds.everyone : rec.pingNeeds.here) : null;

  return `**Pings:** asked for ${asked}, allowed ${got}${need ? ` (${asked} needs ${fmtNum(need)}+ members)` : ''}`;
}

// True once the partnership was accepted but they still have not confirmed our ad
const awaitingAd = (rec) => rec.status === 'accepted' && !rec.adPosted;

// Opens a ticket, only when the partner presses it
const ticketButton = (rec) =>
  new ButtonBuilder()
    .setCustomId(`partner_ticket:${rec.caseId}`)
    .setLabel('Open Ticket')
    .setStyle(ButtonStyle.Secondary);

// The big green button partners press once they have posted our ad
const postedButton = (rec) =>
  new ButtonBuilder()
    .setCustomId(`partner_posted:${rec.caseId}`)
    .setLabel(rec.adPosted ? 'Ad Confirmed' : 'I Posted Our Ad')
    .setStyle(ButtonStyle.Success)
    .setDisabled(Boolean(rec.adPosted) || !['pending', 'accepted'].includes(rec.status));

// Two containers: the submission, then the submitter + DocksYS info (footer at the very bottom)
function staffContainers(rec) {
  const disabled = rec.status !== 'pending';
  const by = rec.decidedBy ? `<@${rec.decidedBy}>` : 'staff';
  const status = {
    accepted: `Accepted by ${by}`,
    denied: `Denied by ${by}: ${rec.decisionReason}`,
    removed: `Removed ${rec.removedBy ? `by <@${rec.removedBy}>` : 'automatically'}: ${rec.removeReason}`,
  }[rec.status];

  const buttons = [
    new ButtonBuilder().setCustomId('partner_accept').setLabel('Accept').setStyle(ButtonStyle.Success).setDisabled(disabled),
    new ButtonBuilder().setCustomId('partner_deny').setLabel('Deny').setStyle(ButtonStyle.Danger).setDisabled(disabled),
  ];

  const ticket = ticketUrl(rec);
  if (ticket) buttons.push(new ButtonBuilder().setLabel('Open Ticket').setStyle(ButtonStyle.Link).setURL(ticket));

  const theirs = normalizeLink(rec.link);
  if (theirs) buttons.push(new ButtonBuilder().setLabel('Their Server').setStyle(ButtonStyle.Link).setURL(theirs));

  const details = [
    `**Server:** ${rec.serverName}`,
    memberLine(rec),
    `**Server link:** ${rec.link}`,
    `**Their reps:** ${rec.reps}`,
    `**Reps they need from us:** ${rec.repsRequired || 'None'}`,
    `**Notes:** ${rec.notes || 'N/A'}`,
    pingLine(rec),
    `**Submitted by:** <@${rec.submitterId}> • ${ts(rec.submittedAt, 'R')}`,
    rec.ticketChannelId ? `**Ticket:** <#${rec.ticketChannelId}>` : '**Ticket:** not opened',
  ].join('\n');

  const adLine = rec.adPosted
    ? `**Our ad:** the partner confirmed it is posted ${ts(rec.adPostedAt, 'R')}. Use **Their Server** to check.`
    : awaitingAd(rec)
      ? `**Our ad:** not confirmed. The partnership is removed ${ts(rec.adDeadline, 'R')} if they do not confirm.`
      : '**Our ad:** not confirmed yet. You can still accept; they get a deadline once accepted.';

  const main = build(
    [
      `### Partnership Submission #${rec.caseId}`,
      SEP,
      rec.ad,
      SEP,
      details,
      SEP,
      adLine,
      SEP,
      new ActionRowBuilder().addComponents(...buttons),
      ...(status
        ? [SEP, status]
        : approvalRoleId() && rec.status === 'pending'
          ? [SEP, `<@&${approvalRoleId()}> a new partnership is waiting for review.`]
          : []),
    ],
    { footer: false }
  );

  const info = build([rec.infoText, SEP, `### DocksYS Verification\n${rec.docksText}`], { footer: true });

  return [main, info];
}

// The public post once a partnership is accepted
function partnerPostView(rec) {
  const url = normalizeLink(rec.link);

  const button = url
    ? new ButtonBuilder().setLabel('Join Server').setStyle(ButtonStyle.Link).setURL(url)
    : new ButtonBuilder().setCustomId('partner_link').setLabel('Server Link').setStyle(ButtonStyle.Secondary);

  return build(
    [
      `## Partnership: ${rec.serverName}`,
      SEP,
      rec.ad,
      SEP,
      (rec.memberCount != null ? `**Members:** ${fmtNum(rec.memberCount)}\n` : '') +
        `**Reps:** ${rec.reps}\n**Server link:** ${rec.link}`,
      SEP,
      new ActionRowBuilder().addComponents(button),
      ...(PING_TEXT[rec.pingsGranted] ? [SEP, PING_TEXT[rec.pingsGranted]] : []),
    ],
    { footer: true }
  );
}

// The DM with the buttons the partner needs
function dmReceivedView(rec, { reminder = false } = {}) {
  const ourAd = pc().ourAd;
  const hours = adWindowMs() / HOUR;
  const accepted = rec.status === 'accepted';

  const buttons = [postedButton(rec)];
  if (['pending', 'accepted'].includes(rec.status)) buttons.push(ticketButton(rec));

  const body = rec.adPosted
    ? accepted
      ? 'Thank you! You confirmed that our ad is posted. Your partnership is all set.'
      : 'Thank you! You confirmed that our ad is posted. Staff will review your submission soon and you will get a DM with the result.'
    : [
        reminder
          ? 'Quick reminder, we are still waiting on you:'
          : accepted
            ? `Great news! **${rec.serverName}** is now a partner of ours. One thing left to do:`
            : 'Staff will review your submission. Please also do the following:',
        ourAd
          ? '**1.** Post our ad in your server (it is below).'
          : '**1.** Post our ad in your server. Press **Open Ticket** if you need it from staff.',
        '**2.** Press **I Posted Our Ad** at the bottom of this message.',
        accepted
          ? `-# Please do this before ${ts(rec.adDeadline)} (${ts(rec.adDeadline, 'R')}), or your partnership is removed.`
          : `-# Once accepted, you have ${hours} hours to do this, or the partnership is removed.`,
      ].join('\n');

  return build(
    [
      `# Partnership ${accepted ? 'Accepted' : 'Submission'} #${rec.caseId}`,
      accepted ? null : `Thanks for applying to partner with us, **${rec.serverName}**!`,
      SEP,
      body,
      ...(ourAd && !rec.adPosted ? [SEP, '**Our ad**', ourAd] : []),
      SEP,
      new ActionRowBuilder().addComponents(...buttons),
    ],
    { footer: true }
  );
}

const dmView = (title, text) => build([`# ${title}`, text], { footer: true });

function ticketWelcomeView(rec) {
  const ourAd = pc().ourAd;

  const body = rec.adPosted
    ? 'Thank you! You confirmed that our ad is posted.'
    : [
        `<@${rec.submitterId}> welcome! This is your private chat with our staff about **${rec.serverName}**.`,
        '**1.** Post our ad in your server' + (ourAd ? ' (it is below).' : '. Ask here if you need it.'),
        '**2.** Press **I Posted Our Ad** below.',
        awaitingAd(rec)
          ? `-# Please do this before ${ts(rec.adDeadline)} (${ts(rec.adDeadline, 'R')}), or the partnership is removed.`
          : null,
      ].filter(Boolean).join('\n');

  return build(
    [
      `# Partnership Ticket #${rec.caseId}`,
      body,
      ...(ourAd && !rec.adPosted ? [SEP, '**Our ad**', ourAd] : []),
      SEP,
      new ActionRowBuilder().addComponents(
        postedButton(rec),
        new ButtonBuilder().setCustomId('partner_close').setLabel('Close Ticket').setStyle(ButtonStyle.Danger)
      ),
    ],
    { footer: true }
  );
}

function chatWelcomeView(userId) {
  return build(
    [
      '# Partnership Discussion',
      `<@${userId}> welcome! Ask your questions here and our staff will help you. Use \`/partnership-submit\` whenever you are ready to submit your server.`,
      SEP,
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('partner_close').setLabel('Close Ticket').setStyle(ButtonStyle.Danger)
      ),
    ],
    { footer: true }
  );
}

// ==========================================
// STAFF MESSAGE + TICKETS
// ==========================================

async function refreshStaffMessage(client, rec) {
  try {
    const channel = await client.channels.fetch(rec.staffChannelId);
    const message = await channel.messages.fetch(rec.staffMessageId);
    await message.edit({ components: staffContainers(rec), allowedMentions: { parse: [] } });
  } catch (error) {
    console.error('[partnership] Could not update the staff message:', error.message);
  }
}

async function createTicketChannel(guild, userId, name, topic) {
  const staff = staffRoleIds().filter((id) => guild.roles.cache.has(id));
  const allow = [
    PermissionFlagsBits.ViewChannel,
    PermissionFlagsBits.SendMessages,
    PermissionFlagsBits.ReadMessageHistory,
    PermissionFlagsBits.AttachFiles,
    PermissionFlagsBits.EmbedLinks,
  ];

  return guild.channels.create({
    name,
    type: ChannelType.GuildText,
    parent: validId(pc().ticketCategoryId) ?? validId(config.tickets?.categoryId) ?? undefined,
    topic: String(topic).slice(0, 1024),
    permissionOverwrites: [
      { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
      { id: userId, allow },
      { id: guild.client.user.id, allow: [...allow, PermissionFlagsBits.ManageChannels] },
      ...staff.map((id) => ({ id, allow })),
    ],
  });
}

async function tellTicket(client, rec, text, mentionRoles = []) {
  if (!rec.ticketChannelId) return;

  try {
    const channel = await client.channels.fetch(rec.ticketChannelId);
    await channel.send({
      components: [build([text], { footer: false })],
      flags: V2,
      allowedMentions: { parse: [], roles: mentionRoles },
    });
  } catch { /* the ticket may already be gone */ }
}

async function closeTicketNow(client, rec) {
  const id = rec.ticketChannelId;

  rec.ticketChannelId = null;
  rec.ticketCloseAt = null;
  persist(rec);

  if (!id) return;

  try {
    const channel = await client.channels.fetch(id);
    await channel.delete(`Partnership #${rec.caseId} decided`);
  } catch { /* already deleted */ }
}

// ==========================================
// SUBMIT (members)
// ==========================================

async function submit(interaction) {
  await defer(interaction);

  const { client, guild, user } = interaction;
  const o = interaction.options;
  const blacklist = getBlacklist();

  if (blacklist.users[user.id]) {
    return ack(interaction, 'You cannot submit partnerships right now. Please contact staff if you think this is a mistake.');
  }

  const pending = records().find((r) => r.submitterId === user.id && r.status === 'pending');

  if (pending) {
    return ack(
      interaction,
      `You already have a pending submission (#${pending.caseId}). Please wait for staff to decide on it first.`
    );
  }

  const subChannel = await client.channels.fetch(pc().submissionChannelId).catch(() => null);

  if (!subChannel) return ack(interaction, 'I could not find the submissions channel. Please tell a staff member.');

  // ----- invite (gives us the server name and member count, so members do not have to type them) -----
  const link = o.getString('server_link').trim();
  const code = inviteCode(link);

  if (!code) return ack(interaction, 'Please use a Discord invite link, like `discord.gg/yourcode`.');

  const invite = await client.fetchInvite(code).catch(() => null);

  if (!invite || !invite.guild) return ack(interaction, 'That invite is invalid or has expired. Please send a working server invite.');

  if (pc().requirePermanentInvite !== false && invite.expiresTimestamp) {
    return ack(interaction, 'Please use a permanent invite (one that never expires), so the link keeps working on our post.');
  }

  const theirGuildId = invite.guild.id;

  if (theirGuildId === guild.id) return ack(interaction, 'That is this server, not your own.');

  if (blacklist.servers[theirGuildId]) {
    return ack(interaction, 'We cannot partner with that server. Please contact staff if you think this is a mistake.');
  }

  const duplicate = records().find((r) => r.theirGuildId === theirGuildId && ['pending', 'accepted'].includes(r.status));

  if (duplicate) {
    return ack(
      interaction,
      duplicate.status === 'accepted'
        ? 'That server is already one of our partners.'
        : `A submission for that server is already waiting for review (#${duplicate.caseId}).`
    );
  }

  // ----- reps (default: just the submitter) -----
  const reps = (o.getString('reps') ?? '').trim();
  const repIds = idsIn(reps);

  // ----- pings -----
  const memberCount = Number.isInteger(invite.approximateMemberCount) ? invite.approximateMemberCount : null;

  // They need more members than we have: our count + 10 for @here, our count + 20 for @everyone
  const ourCount = guild.memberCount ?? 0;
  const needHere = ourCount + moreHere();
  const needEveryone = ourCount + moreEveryone();

  const asked = o.getString('pings') ?? 'none';
  let granted = asked;

  if (memberCount == null) {
    granted = 'none';
  } else {
    if (granted === 'everyone' && memberCount < needEveryone) granted = memberCount >= needHere ? 'here' : 'none';
    if (granted === 'here' && memberCount < needHere) granted = 'none';
  }

  const now = Date.now();

  const rec = {
    caseId: nextCaseId(),
    status: 'pending',
    ourGuildId: guild.id,
    serverName: invite.guild.name,
    memberCount,
    link,
    theirGuildId,
    ad: unescapeNewlines(o.getString('ad')),
    reps: repIds.length ? reps : `<@${user.id}>`,
    repIds: repIds.length ? repIds : [user.id],
    repsRequired: o.getInteger('reps_required') ?? 0,
    notes: unescapeNewlines(o.getString('notes') ?? ''),
    pings: asked,
    pingsGranted: granted,
    pingNeeds: { here: needHere, everyone: needEveryone },
    submitterId: user.id,
    submittedAt: now,
    adDeadline: null,
    adPosted: false,
    adPostedAt: null,
    reminded: false,
    ticketChannelId: null,
    ticketCloseAt: null,
    infoText: '',
    docksText: '',
  };

  // ----- DM with the buttons (needed, because that is where they confirm our ad) -----
  if (!(await dm(client, user.id, dmReceivedView(rec)))) {
    return ack(interaction, 'I could not DM you. Please allow DMs from this server, then submit again.');
  }

  // ----- info for staff -----
  const [infoText, docks] = await Promise.all([buildInfo(guild, user), lookupDocksys(user.id)]);
  rec.infoText = infoText;
  rec.docksText = docksysText(docks);

  // ----- staff message -----
  const staffMessage = await subChannel.send({
    components: staffContainers(rec),
    flags: V2,
    allowedMentions: approvalRoleId() ? { roles: [approvalRoleId()] } : { parse: [] },
  });

  rec.staffMessageId = staffMessage.id;
  rec.staffChannelId = subChannel.id;
  persist(rec);

  await log(client, `# Partnership Submitted\n**Case:** #${rec.caseId}\n**Server:** ${rec.serverName}\n**By:** <@${user.id}>\n[Jump to submission](${channelUrl(guild.id, subChannel.id)}/${staffMessage.id})`);

  const lines = [
    `Submitted! Your partnership is **#${rec.caseId}** (${rec.serverName}).`,
    '',
    '**Next step:** check your DMs. Post our ad in your server, then press **I Posted Our Ad**.',
    granted !== asked
      ? `\nYour ${PING_LABELS[asked]} request was changed to ${PING_LABELS[granted]}. ` +
        (memberCount == null
          ? 'I could not read your member count from the invite.'
          : `${PING_LABELS[asked]} needs ${fmtNum(asked === 'everyone' ? needEveryone : needHere)}+ members ` +
            `(${asked === 'everyone' ? moreEveryone() : moreHere()} more than our server has). Your server has ${fmtNum(memberCount)}.`)
      : null,
  ].filter((l) => l !== null);

  return ack(interaction, lines.join('\n'));
}

// ==========================================
// "I POSTED OUR AD" BUTTON (DM or ticket)
// ==========================================

async function onPosted(interaction) {
  startTimer(interaction.client);

  const rec = findByCase(Number(interaction.customId.split(':')[1]));

  if (!rec) return reply(interaction, 'I could not find this submission.', { footer: false });

  if (interaction.user.id !== rec.submitterId) {
    return reply(interaction, 'Only the person who submitted this partnership can press this.', { footer: false });
  }

  if (!['pending', 'accepted'].includes(rec.status)) {
    return reply(interaction, `This submission is already ${rec.status}.`, { footer: false });
  }

  if (!rec.adPosted) {
    rec.adPosted = true;
    rec.adPostedAt = Date.now();
    persist(rec);

    await refreshStaffMessage(interaction.client, rec);

    // Pressed in the DM: let staff know in the ticket as well
    if (!interaction.inGuild()) {
      await tellTicket(
        interaction.client,
        rec,
        `${approvalRoleId() ? `<@&${approvalRoleId()}> ` : ''}<@${rec.submitterId}> confirmed that our ad is posted. ${rec.status === 'pending' ? 'Staff will review the submission shortly.' : ''}`,
        approvalRoleId() ? [approvalRoleId()] : []
      );
    }

    await log(interaction.client, `# Ad Confirmed\n**Case:** #${rec.caseId} (${rec.serverName}) confirmed that our ad is posted.`);
  }

  // Show the "confirmed" version of whichever message was pressed
  return interaction.update({
    components: [interaction.inGuild() ? ticketWelcomeView(rec) : dmReceivedView(rec)],
    allowedMentions: { parse: [] },
  });
}

// ==========================================
// DECISIONS
// ==========================================

async function acceptRecord(client, rec, byId) {
  const guild = await client.guilds.fetch(rec.ourGuildId);
  const channel = await client.channels.fetch(pc().postChannelId).catch(() => null);

  if (!channel) throw new Error('I could not find the partnership channel. Check postChannelId in config.js.');

  // Only ping when allowed. Reps mentioned in the ad are never pinged.
  const posted = await channel.send({
    components: [partnerPostView(rec)],
    flags: V2,
    allowedMentions: PING_TEXT[rec.pingsGranted] ? { parse: ['everyone'] } : { parse: [] },
  });

  // Remember the link so the fallback button can reply with it
  const posts = loadStore('partnerposts');
  posts[posted.id] = { link: rec.link };
  saveStore('partnerposts', posts);

  // Partner role for the submitter and every rep
  const roleId = partnerRoleId();
  const given = [];

  if (roleId) {
    for (const id of new Set([rec.submitterId, ...rec.repIds])) {
      const member = await guild.members.fetch(id).catch(() => null);

      if (member && !member.roles.cache.has(roleId)) {
        const ok = await member.roles.add(roleId, `Partnership #${rec.caseId} accepted`).then(() => true).catch(() => false);
        if (ok) given.push(id);
      }
    }
  }

  // They may have pressed a button while we were posting, so keep what was saved meanwhile
  const latest = findByCase(rec.caseId);
  if (latest) {
    rec.adPosted = latest.adPosted;
    rec.adPostedAt = latest.adPostedAt;
    rec.ticketChannelId = latest.ticketChannelId;
  }

  rec.status = 'accepted';
  rec.adDeadline = rec.adPosted ? null : Date.now() + adWindowMs();
  rec.reminded = false;
  rec.decidedBy = byId;
  rec.decidedAt = Date.now();
  rec.postMessageId = posted.id;
  rec.postChannelId = channel.id;
  rec.roleGiven = given;
  rec.ticketCloseAt = rec.ticketChannelId ? Date.now() + DECIDED_TICKET_CLOSE_MS : null;
  persist(rec);

  await dm(
    client,
    rec.submitterId,
    rec.adPosted
      ? dmView(
          'Partnership Accepted',
          `Great news! **${rec.serverName}** is now a partner of ours (submission #${rec.caseId}).\n` +
            `Your partnership was posted in <#${channel.id}>.` +
            (given.length ? '\nYou and your representatives in our server received the partner role.' : '')
        )
      : dmReceivedView(rec)
  );

  await tellTicket(client, rec, `Accepted by <@${byId}>. Your partnership is live. This ticket closes ${ts(rec.ticketCloseAt ?? Date.now(), 'R')}.`);

  await log(client, `# Partnership Accepted\n**Case:** #${rec.caseId} (${rec.serverName})\n**By:** <@${byId}>\n**Posted:** ${channelUrl(guild.id, channel.id)}/${posted.id}`);
}

async function denyRecord(client, rec, { reason, byId }) {
  rec.ticketChannelId = findByCase(rec.caseId)?.ticketChannelId ?? rec.ticketChannelId;

  rec.status = 'denied';
  rec.decidedBy = byId;
  rec.decidedAt = Date.now();
  rec.decisionReason = reason;
  rec.ticketCloseAt = rec.ticketChannelId ? Date.now() + DECIDED_TICKET_CLOSE_MS : null;
  persist(rec);

  await refreshStaffMessage(client, rec);

  await dm(client, rec.submitterId, dmView('Partnership Denied', `Your submission **#${rec.caseId}** for **${rec.serverName}** was denied.\n\n**Reason:** ${reason}`));

  await tellTicket(client, rec, `Denied by <@${byId}>: ${reason}\nThis ticket closes ${ts(rec.ticketCloseAt ?? Date.now(), 'R')}.`);

  await log(client, `# Partnership Denied\n**Case:** #${rec.caseId} (${rec.serverName})\n**By:** <@${byId}>\n**Reason:** ${reason}`);
}

async function removeRecord(client, rec, { reason, byId = null }) {
  // Saved first, so a button press during the removal cannot undo it
  rec.status = 'removed';
  rec.removedBy = byId;
  rec.removedAt = Date.now();
  rec.removeReason = reason;
  rec.ticketCloseAt = rec.ticketChannelId ? Date.now() + DECIDED_TICKET_CLOSE_MS : null;
  persist(rec);

  // Take down the public post
  if (rec.postChannelId && rec.postMessageId) {
    try {
      const channel = await client.channels.fetch(rec.postChannelId);
      const message = await channel.messages.fetch(rec.postMessageId);
      await message.delete();
    } catch { /* already gone */ }
  }

  // Take the partner role back, unless they are part of another active partnership
  const roleId = partnerRoleId();

  if (roleId) {
    const guild = await client.guilds.fetch(rec.ourGuildId).catch(() => null);
    const others = records().filter((r) => r.status === 'accepted' && r.caseId !== rec.caseId);

    for (const id of new Set([rec.submitterId, ...(rec.repIds ?? []), ...(rec.roleGiven ?? [])])) {
      if (others.some((r) => r.submitterId === id || (r.repIds ?? []).includes(id))) continue;

      const member = await guild?.members.fetch(id).catch(() => null);
      if (member?.roles.cache.has(roleId)) await member.roles.remove(roleId, `Partnership #${rec.caseId} removed`).catch(() => {});
    }
  }

  await refreshStaffMessage(client, rec);
  await tellTicket(client, rec, `Partnership removed: ${reason}\nThis ticket closes ${ts(rec.ticketCloseAt ?? Date.now(), 'R')}.`);

  const dmOk = await dm(client, rec.submitterId, dmView('Partnership Removed', `Your partnership ad for **${rec.serverName}** (#${rec.caseId}) has been removed.\n\n**Reason:** ${reason}`));

  await log(client, `# Partnership Removed\n**Case:** #${rec.caseId} (${rec.serverName})\n**By:** ${byId ? `<@${byId}>` : 'Automatic'}\n**Reason:** ${reason}\n**Sender notified:** ${dmOk ? 'Yes' : 'No (DMs closed)'}`);

  return dmOk;
}

// Accept / Deny buttons on the staff message
async function decide(interaction, accepted) {
  startTimer(interaction.client);

  if (!canManage(interaction.member)) {
    return reply(interaction, 'You do not have permission to do that.', { footer: false });
  }

  const rec = loadStore('partnerships')[interaction.message.id];

  if (!rec) return reply(interaction, 'I could not find this submission.', { footer: false });

  if (!rec.caseId) {
    return reply(interaction, 'This submission was made before the partnership update. Ask them to submit again.', { footer: false });
  }

  if (rec.status !== 'pending') return reply(interaction, 'This submission has already been handled.', { footer: false });

  await interaction.deferUpdate();

  if (accepted) {
    try {
      await acceptRecord(interaction.client, rec, interaction.user.id);
    } catch (error) {
      console.error('[partnership] Accept failed:', error);
      return interaction.followUp({ content: error.message || 'Something went wrong accepting that.', flags: EPH }).catch(() => {});
    }

    return refreshStaffMessage(interaction.client, rec);
  }

  return denyRecord(interaction.client, rec, {
    reason: 'Staff decided not to go ahead with this partnership. Open a new ticket if you would like to know more.',
    byId: interaction.user.id,
  });
}

// ==========================================
// STAFF COMMAND: /partnership-staff
// ==========================================

async function requireManager(interaction) {
  await defer(interaction);

  if (!canManage(interaction.member)) {
    await ack(interaction, 'You do not have permission to use this.');
    return false;
  }

  return true;
}

async function denyCommand(interaction) {
  const rec = findByCase(interaction.options.getInteger('case'));

  if (!rec) return ack(interaction, 'I could not find a submission with that number.');
  if (rec.status !== 'pending') return ack(interaction, `Submission #${rec.caseId} is already ${rec.status}.`);

  await denyRecord(interaction.client, rec, { reason: interaction.options.getString('reason'), byId: interaction.user.id });

  return ack(interaction, `Submission #${rec.caseId} was denied and the sender was told why.`);
}

async function removeCommand(interaction) {
  const rec = findByCase(interaction.options.getInteger('case'));

  if (!rec) return ack(interaction, 'I could not find a partnership with that number.');
  if (rec.status !== 'accepted') return ack(interaction, `Submission #${rec.caseId} is ${rec.status}, not an active partnership.`);

  const dmOk = await removeRecord(interaction.client, rec, {
    reason: interaction.options.getString('reason'),
    byId: interaction.user.id,
  });

  return ack(
    interaction,
    `Removed the partnership with **${rec.serverName}** (#${rec.caseId}). ` +
      (dmOk ? 'The sender was told why.' : 'I could not DM the sender (their DMs are closed).')
  );
}

function caseDetails(rec) {
  return [
    `**#${rec.caseId} ${rec.serverName}** • ${rec.status}`,
    memberLine(rec),
    `**Submitted by:** <@${rec.submitterId}> • ${ts(rec.submittedAt, 'R')}`,
    `**Server link:** ${rec.link}`,
    `**Reps they need from us:** ${rec.repsRequired || 'None'}`,
    `**Our ad posted:** ${rec.adPosted ? `confirmed ${ts(rec.adPostedAt, 'R')}` : 'not confirmed'}`,
    rec.postMessageId ? `**Posted:** ${channelUrl(rec.ourGuildId, rec.postChannelId)}/${rec.postMessageId}` : null,
    rec.ticketChannelId ? `**Ticket:** <#${rec.ticketChannelId}>` : null,
    rec.decisionReason ? `**Reason:** ${rec.decisionReason}` : null,
    rec.removeReason ? `**Removed:** ${rec.removeReason}` : null,
  ].filter(Boolean).join('\n');
}

async function listCommand(interaction) {
  const n = interaction.options.getInteger('case');

  if (n) {
    const rec = findByCase(n);
    return ack(interaction, rec ? caseDetails(rec) : 'I could not find a submission with that number.');
  }

  const all = records();
  const active = all.filter((r) => r.status === 'accepted');
  const waiting = all.filter((r) => r.status === 'pending');

  const lines = [
    `# Partnerships\n**Active:** ${active.length} • **Waiting for review:** ${waiting.length}`,
    active.length
      ? '\n**Active partners**\n' +
        active.slice(0, 20).map((r) => `#${r.caseId} • ${r.serverName}${r.memberCount != null ? ` • ${fmtNum(r.memberCount)} members` : ''}`).join('\n') +
        (active.length > 20 ? `\n…and ${active.length - 20} more` : '')
      : '\nNo active partners yet.',
    waiting.length
      ? '\n**Waiting**\n' + waiting.slice(0, 10).map((r) => `#${r.caseId} • ${r.serverName} • ${r.adPosted ? 'ad confirmed' : 'ad not confirmed yet'}`).join('\n')
      : null,
    '\n-# Use the case option to see one in detail.',
  ].filter((l) => l !== null);

  return ack(interaction, lines.join('\n'));
}

async function blacklistCommand(interaction) {
  const { client } = interaction;
  const sub = interaction.options.getSubcommand();
  const b = getBlacklist();

  if (sub === 'list') {
    const users = Object.entries(b.users);
    const servers = Object.entries(b.servers);

    return ack(
      interaction,
      '# Partnership Blacklist\n' +
        `**Users (${users.length})**\n${users.length ? users.slice(0, 20).map(([id, v]) => `<@${id}> • ${v.reason}`).join('\n') : 'None'}\n\n` +
        `**Servers (${servers.length})**\n${servers.length ? servers.slice(0, 20).map(([id, v]) => `\`${id}\`${v.name ? ` (${v.name})` : ''} • ${v.reason}`).join('\n') : 'None'}`
    );
  }

  if (sub === 'user-add' || sub === 'user-remove') {
    const user = interaction.options.getUser('user');

    if (sub === 'user-remove') {
      if (!b.users[user.id]) return ack(interaction, `${user} is not blacklisted.`);
      delete b.users[user.id];
      saveBlacklist(b);
      await log(client, `# Partnership Blacklist\n<@${user.id}> was removed from the blacklist by <@${interaction.user.id}>.`);
      return ack(interaction, `${user} can submit partnerships again.`);
    }

    const reason = interaction.options.getString('reason');
    b.users[user.id] = { reason, by: interaction.user.id, at: Date.now() };
    saveBlacklist(b);

    const stopped = records().filter((r) => r.status === 'pending' && r.submitterId === user.id);
    for (const rec of stopped) await denyRecord(client, rec, { reason: 'You have been blacklisted from partnerships.', byId: interaction.user.id });

    await log(client, `# Partnership Blacklist\n<@${user.id}> was blacklisted by <@${interaction.user.id}>.\n**Reason:** ${reason}`);
    return ack(interaction, `${user} is blacklisted.${stopped.length ? ` ${stopped.length} pending submission${stopped.length === 1 ? ' was' : 's were'} denied.` : ''}`);
  }

  // server-add / server-remove
  const serverId = interaction.options.getString('server_id').trim();

  if (!/^\d{15,22}$/.test(serverId)) return ack(interaction, 'That is not a valid server ID. It is a long number.');

  if (sub === 'server-remove') {
    if (!b.servers[serverId]) return ack(interaction, 'That server is not blacklisted.');
    delete b.servers[serverId];
    saveBlacklist(b);
    await log(client, `# Partnership Blacklist\nServer \`${serverId}\` was removed from the blacklist by <@${interaction.user.id}>.`);
    return ack(interaction, 'That server can be partnered with again.');
  }

  const reason = interaction.options.getString('reason');
  const known = records().find((r) => r.theirGuildId === serverId);

  b.servers[serverId] = { reason, by: interaction.user.id, at: Date.now(), name: known?.serverName ?? null };
  saveBlacklist(b);

  const stopped = records().filter((r) => r.status === 'pending' && r.theirGuildId === serverId);
  for (const rec of stopped) await denyRecord(client, rec, { reason: 'This server has been blacklisted from partnerships.', byId: interaction.user.id });

  const active = records().filter((r) => r.status === 'accepted' && r.theirGuildId === serverId);

  await log(client, `# Partnership Blacklist\nServer \`${serverId}\` was blacklisted by <@${interaction.user.id}>.\n**Reason:** ${reason}`);

  return ack(
    interaction,
    `Server \`${serverId}\` is blacklisted.` +
      (stopped.length ? ` ${stopped.length} pending submission${stopped.length === 1 ? ' was' : 's were'} denied.` : '') +
      (active.length ? ` It still has an active partnership (#${active[0].caseId}). Use /partnership-staff remove if it should go.` : '')
  );
}

async function staffCommand(interaction) {
  if (!(await requireManager(interaction))) return undefined;

  if (interaction.options.getSubcommandGroup(false) === 'blacklist') return blacklistCommand(interaction);

  const sub = interaction.options.getSubcommand();

  if (sub === 'deny') return denyCommand(interaction);
  if (sub === 'remove') return removeCommand(interaction);
  return listCommand(interaction);
}

// ==========================================
// DISCUSSION TICKET (anyone, no submission needed)
// ==========================================

async function openDiscussionTicket(interaction) {
  await defer(interaction);

  const { client, guild, user } = interaction;

  if (getBlacklist().users[user.id]) {
    return ack(interaction, 'You cannot open partnership tickets right now. Please contact staff if you think this is a mistake.');
  }

  const chats = loadStore('partnertickets');
  const existing = Object.entries(chats).find(([, v]) => v.userId === user.id);

  if (existing) {
    const stillThere = await client.channels.fetch(existing[0]).catch(() => null);

    if (stillThere) return ack(interaction, `You already have a partnership ticket open: <#${existing[0]}>`);

    delete chats[existing[0]];
    saveStore('partnertickets', chats);
  }

  let channel;

  try {
    channel = await createTicketChannel(guild, user.id, `partner-chat-${slug(user.username)}`, `Partnership discussion (${user.id})`);
  } catch (error) {
    console.error('[partnership] Could not create the discussion ticket:', error.message);
    return ack(interaction, 'I could not open a ticket. Please tell a staff member.');
  }

  chats[channel.id] = { userId: user.id, createdAt: Date.now() };
  saveStore('partnertickets', chats);

  await channel.send({ components: [chatWelcomeView(user.id)], flags: V2, allowedMentions: { users: [user.id] } }).catch(() => {});

  await log(client, `# Partnership Ticket Opened\n<@${user.id}> opened ${channel}.`);

  return ack(interaction, `Your partnership ticket is open: ${channel}`);
}

// Open Ticket button in the DM: the only way a submission ticket gets made
const openingTickets = new Set();

async function onTicketButton(interaction) {
  startTimer(interaction.client);
  await defer(interaction);

  const { client, user } = interaction;
  const caseId = Number(interaction.customId.split(':')[1]);
  const rec = findByCase(caseId);

  if (!rec) return ack(interaction, 'I could not find this submission.');
  if (user.id !== rec.submitterId) return ack(interaction, 'Only the person who submitted this partnership can do this.');
  if (!['pending', 'accepted'].includes(rec.status)) return ack(interaction, `This submission is already ${rec.status}.`);
  if (getBlacklist().users[user.id]) return ack(interaction, 'You cannot open partnership tickets right now.');

  if (openingTickets.has(caseId)) return ack(interaction, 'Your ticket is already being opened.');
  openingTickets.add(caseId);

  try {
    if (rec.ticketChannelId && (await client.channels.fetch(rec.ticketChannelId).catch(() => null))) {
      return ack(interaction, `Your ticket is already open: <#${rec.ticketChannelId}>`);
    }

    const guild = await client.guilds.fetch(rec.ourGuildId);

    // Also caches the user, which the channel permissions need
    if (!(await guild.members.fetch(user.id).catch(() => null))) {
      return ack(interaction, 'You need to be in our server to open a ticket.');
    }

    const channel = await createTicketChannel(
      guild,
      user.id,
      `partner-${slug(rec.serverName)}`,
      `Partnership #${rec.caseId}: ${rec.serverName} (${user.id})`
    );

    const latest = findByCase(caseId);
    latest.ticketChannelId = channel.id;
    latest.ticketCloseAt = null;
    persist(latest);

    await channel
      .send({ components: [ticketWelcomeView(latest)], flags: V2, allowedMentions: { users: [user.id] } })
      .catch(() => {});
    await refreshStaffMessage(client, latest);
    await log(client, `# Partnership Ticket Opened\n<@${user.id}> opened ${channel} for #${caseId}.`);

    return ack(interaction, `Your partnership ticket is open: ${channel}`);
  } catch (error) {
    console.error('[partnership] Could not create the ticket:', error.message);
    return ack(interaction, 'I could not open a ticket. Please tell a staff member.');
  } finally {
    openingTickets.delete(caseId);
  }
}

// Close Ticket button (submission tickets and discussion tickets)
async function onClose(interaction) {
  const rec = findByTicket(interaction.channelId);
  const chat = loadStore('partnertickets')[interaction.channelId];
  const ownerId = rec?.submitterId ?? chat?.userId;

  if (!ownerId) return reply(interaction, 'This is not a partnership ticket.', { footer: false });

  const manager = canManage(interaction.member);

  if (!manager && interaction.user.id !== ownerId) {
    return reply(interaction, 'Only staff or the person who opened this ticket can close it.', { footer: false });
  }

  if (rec?.status === 'pending' && !manager) {
    return reply(interaction, 'Your submission is still pending. Staff will close this ticket once it is decided.', { footer: false });
  }

  await reply(interaction, 'Closing this ticket in 5 seconds.', { footer: false });

  if (rec) {
    rec.ticketChannelId = null;
    rec.ticketCloseAt = null;
    persist(rec);
  }

  if (chat) {
    const chats = loadStore('partnertickets');
    delete chats[interaction.channelId];
    saveStore('partnertickets', chats);
  }

  const channel = interaction.channel;
  setTimeout(() => channel?.delete('Partnership ticket closed').catch(() => {}), 5000).unref?.();
}

// Fallback button for posts whose link could not be turned into a link button
async function onLinkButton(interaction) {
  const post = loadStore('partnerposts')[interaction.message.id];
  return reply(interaction, post ? post.link : 'I could not find that server link.');
}

// ==========================================
// TIMER: reminder, removal when our ad is not confirmed, closing decided tickets
// ==========================================

let timer = null;
let busy = false;

async function tick(client) {
  if (busy) return;
  busy = true;

  try {
    for (const { caseId } of records()) {
      try {
        // Read fresh each time, because buttons can be pressed while this loop is running
        const rec = findByCase(caseId);
        if (!rec) continue;

        const now = Date.now();

        if (awaitingAd(rec) && rec.adDeadline) {
          if (now >= rec.adDeadline) {
            await removeRecord(client, rec, { reason: NO_AD_REASON });
            continue;
          }

          // One reminder when a quarter of the time is left
          if (!rec.reminded && rec.adDeadline - now <= adWindowMs() * 0.25) {
            rec.reminded = true;
            persist(rec);

            await dm(client, rec.submitterId, dmReceivedView(rec, { reminder: true }));

            await tellTicket(client, rec, `<@${rec.submitterId}> reminder: please post our ad and press **I Posted Our Ad** before ${ts(rec.adDeadline)} (${ts(rec.adDeadline, 'R')}), or this partnership is removed.`);
          }
        }

        if (rec.ticketCloseAt && now >= rec.ticketCloseAt) await closeTicketNow(client, rec);
      } catch (error) {
        console.error(`[partnership] Timer error on #${caseId}:`, error);
      }
    }
  } finally {
    busy = false;
  }
}

function startTimer(client) {
  if (timer) return;

  timer = setInterval(() => tick(client), 30 * 1000);
  timer.unref?.();
  tick(client);
}

// ==========================================
// EXPORTS
// ==========================================

module.exports = {
  PING_LABELS,
  pingRules: () => ({ here: moreHere(), everyone: moreEveryone() }),
  submit,
  staffCommand,
  openDiscussionTicket,
  decide,
  onPosted,
  onTicketButton,
  onClose,
  onLinkButton,
  startTimer,
  tick,
};