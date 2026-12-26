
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
    security: 'https://cdn.phototourl.com/member/2026-12-15-32d9ba38-db1a-4e10-87ba-6e3c5afae11a.png',
    giveaway: 'https://cdn.phototourl.com/member/2026-12-17-dd6abfa7-8f07-4cca-96ed-f51ec8763730.png',
    updates: 'https://cdn.phototourl.com/member/2026-12-17-86163303-71a6-4850-bf27-006df59f20fe.png',
    selfroles: '',
  },

  staffRoleIds: [],

  promotionChannelId: '1566066039106830378',
  infractionChannelId: '1566066039106830379',
  sessionPingRoleId: '1566066035138756629',
  robloxPlaceId: '',

  verify: {
    logChannelId: '1582254547152273486',
    verifiedRoleId: '1566066035168256041',
    roleIds: ['1566066035168256041', '1575017230003994686'],
  },

  // ==========================================
  // WELCOME MESSAGE
  // Posted whenever someone joins (bots are skipped).
  // {{server}} = server name, {{user}} = new member mention.
  // ==========================================
  welcome: {
    channelId: '1566066036590121045',

    text: 'Welcome to {{server}}, {{user}}! Enjoy your experience here!',

    buttons: [
      {
        label: 'Dashboard',
        url: 'https://discord.com/channels/1566066035084234762/1566066036317618260',
      },
      {
        label: 'Assistance',
        url: 'https://discord.com/channels/1566066035084234762/1566066036317618261',
      },
      {
        label: 'Verification',
        url: 'https://discord.com/channels/1566066035084234762/1566066035839205443',
      },
    ],
  },

  partnership: {
    submissionChannelId: '1582261911628550144',
    postChannelId: '1566066037269602457',
    approvalPingRoleId: '1566066035218448454',
    partnerRoleId: '1566066035159859309',
    docksysLookupUrl: '',
  },

  giveaway: {
    channelId: '1566066037030518882',
    pingRoleId: '1566066035117793439',
    buttonEmoji: '🎉',
    logChannelId: '1583013202957049937',
    managerRoleIds: ['1583013054994583644'],
    claimRoleIds: [],
  },

  serverUpdates: {
    channelId: '1566066036317618266',
    pingRoleId: '1566066035138756628',
    accentColors: false,
    logChannelId: '1583445421806846014',
    managerRoleIds: [],
  },

  selfroles: {
    managerRoleIds: ['1566066035227107462'],
    blockedRoleIds: [],
    logChannelId: '1583460609104552118',
    stickyDelaySeconds: 4,
  },

  security: {
    channelId: '1582355729548050462',
    inviteChannelId: '1566066035839205443',
    exemptRoleIds: [],
    deleteMessageSeconds: 86400,

    text:
      '# Security\n' +
      'Do **not** send any messages in this channel.\n' +
      'Anyone who talks here is automatically softbanned, because this channel is used to catch hacked accounts and bots.\n\n' +
      'If you made a mistake, you will be sent a new invite to the server.',

    dmText:
      '# You were softbanned\n' +
      'You sent a message in the security channel of **{{server}}**, so your account was softbanned. ' +
      'If this was a mistake, you can rejoin with the invite below.\n\n' +
      '{{invite}}\n\n' +
      'If your account was hacked, please secure it and change your password before rejoining.',
  },

  logs: {
    showFooter: true,
    ignoredChannelIds: [],
    message: '1566066040419385368',
    command: '1566066040419385369',
    moderation: '1566066040419385370',
    role: '1566066040419385371',
    voice: '1566066040419385372',
    channel: '1566066040419385373',
    memberJoin: '1566066040755196016',
    memberLeave: '1566066040755196017',
    memberUpdate: '1566066040755196018',
    server: '1582355538639855667',
    security: '1582355577403871313',
  },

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
    categoryId: '1568124220423278623',
    logChannelId: '1566066040755196020',

    optOutText:
      '### AI Assistance\n' +
      'Tickets get a first reply from an AI assistant. If you would rather talk to staff straight away, ' +
      'opt out below and staff will be pinged as soon as you open a ticket.',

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

    bulkCloseRoleIds: ['1566066035218448454'],
    approverId: '1347447934597464089',

    types: {
      general:         { label: 'General',          roleIds: ['1566066035189354590'] },
      highrank:        { label: 'High Rankings',    roleIds: ['1566066035218448454'] },
      directives:      { label: 'Directives',       roleIds: ['1566066035235360925'] },
      internalaffairs: { label: 'Internal Affairs', roleIds: ['1566066035180961842'] },
    },
  },

  ai: {
    paused: true,
    enabled: true,

    model: 'openai/gpt-oss-120b',
    fallbackModels: ['openai/gpt-oss-20b'],

    maxTokens: 1500,
    maxChars: 1800,
    maxNotesChars: 8000,
    timeoutSeconds: 30,

    logChannelId: '1583444444063998023',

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

    types: {
      general: true,
      highrank: false,
      directives: true,
      internalaffairs: false,
    },

    managerRoleIds: ['1566066035210067984'],

    knowledge: {
      serverName: 'Perth Roleplay',

      about: 'A Roblox roleplay community. The game is in pre-release and waiting for its official release.',

      useDashboardInfo: true,
      notes: [],

      typeGuidance: {
        general: 'General questions about the server, the game, the rules and the community.',
        highrank: 'Sensitive matters for senior staff. Stay brief and let staff handle it.',
        directives: 'Questions about directives and official instructions. Do not interpret them, point to staff.',
        internalaffairs: 'Reports about staff conduct. Never judge or decide anything, just acknowledge the report.',
      },
    },
  },
};
