// Edit this file with your own IDs. None of these are secrets, so it is fine to push to GitHub.
// To copy an ID in Discord: turn on Developer Mode (Settings > Advanced), then right-click > Copy ID.
// IMPORTANT: keep every ID inside quotes, like '123456789012345678'.

module.exports = {
  // Prefix for prefix commands (>ticket, >claim, >ticketreply ...)
  prefix: '>',

  // Bot owner: passes every permission check in the ticket commands
  ownerId: '1347447934597464089',

  // Footer shown at the very bottom of containers
  footerImage: 'https://cdn.phototourl.com/member/2026-12-15-a8af62c9-f0a9-4df0-b918-391dea3bbfc5.png',

  // ==========================================
  // BANNERS
  // Leave a banner as '' to show no banner at all.
  // ==========================================
  banners: {
    verify: 'https://cdn.phototourl.com/member/2026-12-15-e733235c-c7ac-4c43-b6c5-30b5fe72104e.png',
    dashboard: 'https://cdn.phototourl.com/member/2026-12-15-ad8e1f84-5d31-4c58-be2e-93d0175b46be.png',
    support: 'https://cdn.phototourl.com/member/2026-12-15-e0b2f308-c44c-4481-8ff7-9f131fcb7402.png',
    ticket: 'https://cdn.phototourl.com/member/2026-12-15-e0b2f308-c44c-4481-8ff7-9f131fcb7402.png',
    session: 'https://cdn.phototourl.com/member/2026-12-15-34581943-0442-48f1-b4a5-a16f5654b8be.png',
    promotion: 'https://cdn.phototourl.com/member/2026-12-15-82f197dd-f84a-4f37-addf-c538bdacd036.png',
    infraction: 'https://cdn.phototourl.com/member/2026-12-15-7cb5a9a1-14cd-4b48-afbd-c354812ead1c.png',
    // Paste your security channel banner link here
    security: 'https://cdn.phototourl.com/member/2026-12-15-32d9ba38-db1a-4e10-87ba-6e3c5afae11a.png',
    // Paste your giveaway banner link here
    giveaway: 'https://cdn.phototourl.com/member/2026-12-17-dd6abfa7-8f07-4cca-96ed-f51ec8763730.png',
    // Paste your server updates banner link here
    updates: 'https://cdn.phototourl.com/member/2026-12-17-86163303-71a6-4850-bf27-006df59f20fe.png',
    // Paste your self roles banner link here (leave '' for no banner)
    selfroles: '',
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
    // Role pinged on every new submission (High Rankings). Members with this role can also accept or deny.
    approvalPingRoleId: '1566066035218448454',
    // Partner role
    partnerRoleId: '1566066035159859309',
    // DocksYS lookup URL used by the partnership system. Paste the lookup link from your Dock dashboard/docs here.
    docksysLookupUrl: '',
  },

  // ==========================================
  // GIVEAWAYS
  // Prefix: >giveaway start <time> <winners> <prize> [--host @user] [--role @role] [--blocked @role]
  //         [--account-age 7d] [--server-age 3d] [--bonus @role:3] [--note text]
  //         >giveaway end | reroll | cancel <message id>, >giveaway list
  // Slash:  /giveaway start | end | reroll | cancel | list
  // ==========================================
  giveaway: {
    // Channel every giveaway is posted in, no matter where the command is run.
    // Leave '' to post in the channel the command was used in.
    channelId: '1566066037030518882',

    // Role pinged (in its own container above the giveaway) when a giveaway starts. Leave '' for no ping.
    pingRoleId: '1566066035117793439',

    // Emoji on the Enter button. Leave '' for no emoji.
    buttonEmoji: '🎉',

    // Where giveaway starts, wins, rerolls, cancellations and claim tickets are logged
    logChannelId: '1583013202957049937',

    // Roles that can manage giveaways. Administrators and staffRoleIds always can.
    managerRoleIds: ['1583013054994583644'],

    // Roles that can see claim tickets. Leave [] to use the General ticket roles.
    claimRoleIds: [],
  },

  // ==========================================
  // SERVER UPDATES
  // Slash: /server-updates post | edit | delete | list
  // ==========================================
  serverUpdates: {
    // Channel every update is posted in, no matter where the command is run.
    // Leave '' to post in the channel the command was used in.
    channelId: '1566066036317618266',

    // Role pinged (in its own container above the update) when staff set ping to true. Leave '' to disable pings.
    pingRoleId: '1566066035138756628',

    // true colors the side bar of each update by its type (Server Update, Event, Maintenance ...)
    accentColors: false,

    // Where posted, edited and deleted updates are logged
    logChannelId: '1583445421806846014',

    // Roles that can use /server-updates. Administrators and staffRoleIds always can.
    managerRoleIds: [],
  },

  // ==========================================
  // SELF ROLES
  // Panels of buttons that give or remove a role. Create and edit them with /selfroles or >selfrole.
  // Slash:  /selfroles create | add | remove | title | text | mode | sticky | channel | post | delete | list
  // Prefix: >selfrole create <id> <title>, >selfrole add <id> <@role> [emoji] [label], >selfrole post <id> ...
  // ==========================================
  selfroles: {
    // Roles that can manage panels. Administrators and staffRoleIds always can.
    managerRoleIds: ['1566066035227107462'],

    // Roles that can never be put on a panel (staffRoleIds are always blocked too).
    // Roles with powerful permissions (Administrator, Manage Roles, Ban Members ...) are always blocked.
    blockedRoleIds: [],

    // Where panel changes are logged. Leave '' to turn it off.
    logChannelId: '1583460609104552118',

    // Seconds to wait after the last message before a sticky panel moves back to the bottom
    stickyDelaySeconds: 4,
  },

  // ==========================================
  // SECURITY CHANNEL
  // Anyone who talks in this channel (except administrators and exempt roles) is softbanned:
  // they get a new invite by DM, are banned so their messages are deleted, then unbanned.
  // Set the channel so @everyone can view and send messages, then run >securitypanel.
  // ==========================================
  security: {
    channelId: '1582355729548050462',

    // Channel that new invites point to (e.g. your rules or welcome channel)
    inviteChannelId: '1566066035839205443',

    // Members with these roles are never softbanned (administrators never are either)
    exemptRoleIds: [],

    // How far back to delete the softbanned person's messages, in seconds (0 to 604800 = 7 days)
    deleteMessageSeconds: 86400,

    // Text on the panel in the security channel (supports markdown)
    text:
      '# Security\n' +
      'Do **not** send any messages in this channel.\n' +
      'Anyone who talks here is automatically softbanned, because this channel is used to catch hacked accounts and bots.\n\n' +
      'If you made a mistake, you will be sent a new invite to the server.',

    // DM sent to the softbanned person. {{server}} = server name, {{invite}} = their new invite link
    dmText:
      '# You were softbanned\n' +
      'You sent a message in the security channel of **{{server}}**, so your account was softbanned. ' +
      'If this was a mistake, you can rejoin with the invite below.\n\n' +
      '{{invite}}\n\n' +
      'If your account was hacked, please secure it and change your password before rejoining.',
  },

  // ==========================================
  // LOGGING
  // Replace each placeholder with the ID of that log channel. A log type whose value is
  // still a placeholder (not a real channel ID) is simply skipped.
  // Ticket logs use tickets.logChannelId, verification logs use verify.logChannelId
  // and AI logs use ai.logChannelId.
  // ==========================================
  logs: {
    // true puts the footer image on every log message
    showFooter: true,

    // Messages in these channels are never logged (edits and deletes)
    ignoredChannelIds: [],

    message: '1566066040419385368',          // message edits, deletes, bulk deletes
    command: '1566066040419385369',          // every slash and prefix command used
    moderation: '1566066040419385370',    // bans, unbans, kicks, timeouts
    role: '1566066040419385371',                // role created/deleted/edited, roles added/removed from members
    voice: '1566066040419385372',              // joins, leaves, moves, mutes, streams
    channel: '1566066040419385373',          // channels and threads created/deleted/edited, permissions
    memberJoin: '1566066040755196016',
    memberLeave: '1566066040755196017',
    memberUpdate: '1566066040755196018', // nickname, avatar, username, boosts
    server: '1582355538639855667',            // server settings, emojis, stickers, invites (uses channel logs if not set)
    security: '1582355577403871313',        // softbans from the security channel (uses moderation logs if not set)
  },

  // Dashboard button pages. One entry = one rule/line. 5 entries are shown per page.
  dashboard: {
    rules: [
      'Be respectful to others, no harassment or hate speech.',
      'No spamming or advertising.',
      'Follow the Discord Community Guidelines and Terms of Service.',
      'No NSFW content.',
      'Use appropriate channels for discussions.',
      'Members pretending to be staff must be reported ASAP.',
      'Known raiders will be banned on join, we do not appeal these.',
      'Staff can make any decision at their discretion, and hold the power to deny appeals.',
    ],
    gameinfo: [
      'No RDM, VDM, or GTA Driving, moderation will take place.',
      "Follow PT's, announcements, and staff directions.",
      'Real staff team members will have a car and a way to check on discord.',
      'Exploiting, cheating, or using third-party software is not allowed.',
      'Do not impersonate staff or other players.',
      'Do not use offensive names, usernames, or tags.',
      'Do not spam or advertise in-game.',
      'Do not use any form of harassment, hate speech, or discrimination.',
      'Server raiding is not allowed, and will result in a ban.',
      'Use appropriate roleplays, and ask staff for special permission for any out-of-the-ordinary roleplays.',
    ],
    serverinfo: [
      'Pre-Release, waiting for official release of the game.',
    ],
  },

  tickets: {
    // Category (folder) where ticket channels are created. Leave '' to create them at the top level.
    categoryId: '1568124220423278623',

    // Channel where closed-ticket logs are posted
    logChannelId: '1566066040755196020',

    // Text of the AI opt-out container under the support panel (supports markdown)
    optOutText:
      '### AI Assistance\n' +
      'Tickets get a first reply from an AI assistant. If you would rather talk to staff straight away, ' +
      'opt out below and staff will be pinged as soon as you open a ticket.',

    // Shown privately when someone presses Disclaimers on the support panel (supports markdown)
    disclaimerText:
      '# Ticket Disclaimers\n' +
      'By opening a ticket you agree to the following:\n\n' +
      '**Ticket logging** - Opening, claiming and closing a ticket are logged, and staff can look a ticket up by its ID.\n\n' +
      '**Saved transcripts** - Everything said in your ticket is saved as a transcript when it closes. ' +
      'Staff can review it, and it may be used for staff training or at our discretion.\n\n' +
      '**AI assistant** - Most tickets get an AI first reply. It can be wrong and it is not staff. ' +
      'You can opt out with the **Opt Out of AI** button on the support panel. Logging and transcripts still apply if you opt out.\n\n' +
      '**Spam pinging** - Spam pinging staff can lead to your ticket being closed.\n\n' +
      'If you do not agree, do not open a ticket.',

    // ONLY these roles can use >closetickets, >ticketlock and >ticketunlock.
    // Set to the High Ranking Team role.
    bulkCloseRoleIds: ['1566066035218448454'],

    // Gets a DM for every lock and unlock, and must approve every >closetickets.
    approverId: '1347447934597464089',

    // Which roles can see and manage each type of ticket.
    types: {
      general:         { label: 'General',          roleIds: ['1566066035189354590'] },
      highrank:        { label: 'High Rankings',    roleIds: ['1566066035218448454'] },
      directives:      { label: 'Directives',       roleIds: ['1566066035235360925'] },
      internalaffairs: { label: 'Internal Affairs', roleIds: ['1566066035180961842'] },
    },
  },

  // ==========================================
  // TICKET AI
  // Posts one AI answer (in its own message under the ticket panel) when a ticket opens.
  // Uses Groq. Needs GROQ_API_KEY in your .env file (or your host's environment variables).
  // Buttons under the answer: Escalate, Resolve, Information, Disclaimer (and Continue if cut off).
  // Staff can change the on/off switches live with /ai or >ai, and add notes with /ai note add.
  // ==========================================
  ai: {
    // true stops all automatic AI replies, even if /ai power is on. Set to false to bring it back.
    paused: true,

    // Master switch (/ai power overrides this without editing the file)
    enabled: true,

    // Model used for answers (Groq model ID). The fallbacks are tried if it is busy or unavailable.
    model: 'openai/gpt-oss-120b',
    fallbackModels: ['openai/gpt-oss-20b'],

    // Most tokens one answer can use, including the model's thinking
    maxTokens: 1500,
    // Longest single message (characters). Anything longer is behind a Continue button.
    maxChars: 1800,

    // Most characters all staff notes can add up to. They are sent with every reply, so a big
    // number uses up your Groq limit much faster.
    maxNotesChars: 8000,

    // Give up on a request after this many seconds
    timeoutSeconds: 30,

    // Where AI actions are logged: responses posted or failed, escalations, tickets resolved by the AI,
    // and every /ai settings change. Leave '' to turn the AI log off.
    logChannelId: '1583444444063998023',

    // Text shown (privately) when someone presses the Information and Disclaimer buttons.
    // Leave '' to use the built-in text. Supports markdown.
    infoText: 'This AI assistant is powered by OpenAI\'s gpt-oss model, run through Groq. It can answer questions about the server, the game and the rules, but it is not perfect and may give incorrect answers. If you are unsure about an answer, please ask a staff member.',
    disclaimerText: `# **PERTH ROLEPLAY 2026 | AI TICKET DISCLAIMER**

This AI assistant is powered by **OpenAI's gpt-oss model, run through Groq**, and is operated by Perth Roleplay. The code, systems, and resources associated with this bot are developed and owned by **Perth Roleplay Development**. All associated code and resources are copyrighted.

Please be aware that this AI assistant is not perfect and may provide inaccurate, incomplete, or incorrect information. If you are unsure about any response, please seek clarification from a staff member.

The AI serves as a first-response system, providing preliminary assistance before staff are notified or become involved. This allows you to receive assistance as quickly as possible while awaiting staff intervention.

All messages, interactions, and information shared within this ticket may be recorded and retained. Your messages may be used for staff training, AI improvements, knowledge development, system enhancement, or any other purposes at the discretion of Perth Roleplay. Your messages may also contribute to improving the AI's knowledge and understanding.

### **CONSENT & OPT-OUT**

By opening or continuing within this ticket, you acknowledge and accept the disclaimers outlined above. If you do not consent to AI-assisted processing or the use of your messages, please close the ticket or opt out.

If you require assistance without the involvement of the AI assistant, please personally contact a **Director of Perth Roleplay**.

Thank you for your understanding and cooperation.

**— PERTH ROLEPLAY MANAGEMENT**
**Perth Roleplay Development**`,

    // Which ticket types get an AI answer (/ai type overrides this). Sensitive types start off.
    types: {
      general: true,
      highrank: false,
      directives: true,
      internalaffairs: false,
    },

    // Roles that can use /ai besides staff. Administrators and staffRoleIds always can.
    managerRoleIds: ['1566066035210067984'],

    // What the AI knows about your server. The more specific this is, the better the answers.
    knowledge: {
      serverName: 'Perth Roleplay',

      // A few sentences about the server, the game and the community
      about: 'A Roblox roleplay community. The game is in pre-release and waiting for its official release.',

      // true also gives the AI your dashboard rules, game rules and server info above
      useDashboardInfo: true,

      // Extra facts, one per line. Examples:
      // 'Staff applications open on the first of every month.',
      // 'Appeals are handled in a General ticket.',
      notes: [],

      // Guidance for each ticket type
      typeGuidance: {
        general: 'General questions about the server, the game, the rules and the community.',
        highrank: 'Sensitive matters for senior staff. Stay brief and let staff handle it.',
        directives: 'Questions about directives and official instructions. Do not interpret them, point to staff.',
        internalaffairs: 'Reports about staff conduct. Never judge or decide anything, just acknowledge the report.',
      },
    },
  },
};