// Edit this file with your own IDs. None of these are secrets, so it is fine to push to GitHub.
// To copy an ID in Discord: turn on Developer Mode (Settings > Advanced), then right-click > Copy ID.
// IMPORTANT: keep every ID inside quotes, like '123456789012345678'.

// Temporary placeholder banners. Replace each one below with your real banner URL.
const placeholder = (name) =>
  `https://placehold.co/1200x300/png?text=${encodeURIComponent(`${name} Banner`)}`;

module.exports = {
  // Prefix for prefix commands (>ticket, >claim, >ticketreply ...)
  prefix: '>',

  // Footer shown at the very bottom of containers
  footerImage: 'https://cdn.phototourl.com/member/2026-12-15-a8af62c9-f0a9-4df0-b918-391dea3bbfc5.png',

  // ==========================================
  // BANNERS - REPLACE THESE WITH YOUR NEW ONES
  // ==========================================
  banners: {
    verify: placeholder('https://cdn.phototourl.com/member/2026-12-15-e733235c-c7ac-4c43-b6c5-30b5fe72104e.png'),
    dashboard: placeholder('https://cdn.phototourl.com/member/2026-12-15-ad8e1f84-5d31-4c58-be2e-93d0175b46be.png'),
    support: placeholder('https://cdn.phototourl.com/member/2026-12-15-e0b2f308-c44c-4481-8ff7-9f131fcb7402.png'),
    ticket: placeholder('https://cdn.phototourl.com/member/2026-12-15-e0b2f308-c44c-4481-8ff7-9f131fcb7402.png'),
    session: placeholder('https://cdn.phototourl.com/member/2026-12-15-34581943-0442-48f1-b4a5-a16f5654b8be.png'),
    promotion: placeholder('https://cdn.phototourl.com/member/2026-12-15-82f197dd-f84a-4f37-addf-c538bdacd036.png'),
    infraction: placeholder('https://cdn.phototourl.com/member/2026-12-15-7cb5a9a1-14cd-4b48-afbd-c354812ead1c.png'),
  },

  // Roles that count as staff for /promote, /infract, /session and partnership decisions. Administrators always count.
  // Example: ['123456789012345678', '234567890123456789']
  staffRoleIds: [],

  // Channels where /promote and /infract post their messages
  promotionChannelId: '1566066039106830378',
  infractionChannelId: '1566066039106830379',

  // Role that gets pinged for session votes and session starts
  sessionPingRoleId: '1566066035138756629',

  // Roblox place ID of your game (the number in the game's URL: roblox.com/games/<THIS NUMBER>/...)
  robloxPlaceId: '',

  verify: {
    // Channel where "Member Verified" logs are posted
    logChannelId: '1582254547152273486',
    // If a member has this role they count as already verified
    verifiedRoleId: '1566066035168256041',
    // Roles given when someone verifies (Verified, Community Member)
    roleIds: ['1566066035168256041', '1575017230003994686'],
  },

  partnership: {
    // Where /partnership-submit sends submissions for staff to accept or deny
    submissionChannelId: '1582261911628550144',
    // Where accepted partnerships are posted
    postChannelId: '1566066037269602457',
  },

  // Dashboard button pages. One entry = one rule/line. 5 entries are shown per page.
  dashboard: {
    rules: [
      'Be respectful to others, no harassment or hate speech.',
      'No spamming or advertising.',
      'Follow the Discord Community Guidelines and Terms of Service.',
      'No NSFW content.',
      'Use appropriate channels for discussions.',
    ],
    gameinfo: [
      'No RDM, VDM, or GTA Driving, moderation will take place.',
      "Follow PT's, announcements, and staff directions.",
      'Real staff team members will have a car and a way to check on discord.',
    ],
    serverinfo: [
      'Replace this with your server information in config.js.',
    ],
  },

  tickets: {
    // Category (folder) where ticket channels are created. Leave '' to create them at the top level.
    categoryId: '1568124220423278623',

    // Channel where closed-ticket logs are posted
    logChannelId: '1566066040755196020',

    // Which roles can see and manage each type of ticket.
    // CHECK THESE: the role IDs were carried over from the old ticket types.
    types: {
      general:         { label: 'General',          roleIds: ['1566066035189354590'] }, // was General
      highrank:        { label: 'High Rankings',    roleIds: ['1566066035218448454'] }, // was Management
      directives:      { label: 'Directives',       roleIds: ['1566066035235360925'] }, // was Directive
      internalaffairs: { label: 'Internal Affairs', roleIds: ['1566066035180961842'] }, // was Supervisory
    },
  },
};