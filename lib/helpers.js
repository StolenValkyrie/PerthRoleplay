const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {
  ActionRowBuilder,
  ContainerBuilder,
  FileBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  PermissionFlagsBits,
  SectionBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder,
  ThumbnailBuilder,
} = require('discord.js');
const config = require('../config');

const V2 = MessageFlags.IsComponentsV2;
const EPHEMERAL = MessageFlags.Ephemeral;

// ==========================================
// CONTAINER BUILDING
// ==========================================

// Put SEP in a parts list to add a (small) separator.
const SEP = Symbol('separator');

const gallery = (url) =>
  new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(url));

const small = () => new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small);

/**
 * Builds a container from an ordered list of parts:
 *   'text'                          -> text display
 *   SEP                             -> small separator
 *   ActionRowBuilder                -> buttons / dropdown
 *   { section, thumbnail }          -> text with an image in the top right
 *   { file: 'attachment://name.txt' } -> a downloadable file (send the file with the message too)
 *
 * Options:
 *   banner     - image URL shown at the top (followed by a separator). Leave out for no banner.
 *   footer     - true adds a separator and the footer image at the very bottom (default true).
 *   separators - false removes EVERY separator (after the banner, SEP parts, before the footer).
 *
 * No accent colour is ever set.
 */
function build(parts, { banner, footer = true, separators = true } = {}) {
  const container = new ContainerBuilder();

  if (banner) {
    container.addMediaGalleryComponents(gallery(banner));

    if (separators) container.addSeparatorComponents(small());
  }

  for (const part of parts) {
    if (!part) continue;

    if (part === SEP) {
      if (separators) container.addSeparatorComponents(small());
    } else if (typeof part === 'string') {
      container.addTextDisplayComponents(new TextDisplayBuilder().setContent(part));
    } else if (part instanceof ActionRowBuilder) {
      container.addActionRowComponents(part);
    } else if (part.file) {
      container.addFileComponents(new FileBuilder().setURL(part.file));
    } else if (part.section) {
      container.addSectionComponents(
        new SectionBuilder()
          .addTextDisplayComponents(new TextDisplayBuilder().setContent(part.section))
          .setThumbnailAccessory(new ThumbnailBuilder().setURL(part.thumbnail))
      );
    }
  }

  if (footer) {
    if (separators) container.addSeparatorComponents(small());

    container.addMediaGalleryComponents(gallery(config.footerImage));
  }

  return container;
}

// Banner, separator, text, separator, buttons, separator, footer
// (pass separators: false to leave every separator out)
function card({ top, text, rows = [], footer = true, separators = true }) {
  return build([text, ...(rows.length ? [SEP, ...rows] : [])], {
    banner: top,
    footer,
    separators,
  });
}

// A plain text container, used for replies
const notice = (text, { footer = true } = {}) => build([text], { footer });

// ==========================================
// SENDING
// ==========================================

const NO_MENTIONS = { parse: [] };

// For reply(), send(), followUp()
function payload(container, { ephemeral = false, allowedMentions = NO_MENTIONS } = {}) {
  return {
    components: [container],
    flags: ephemeral ? V2 | EPHEMERAL : V2,
    allowedMentions,
  };
}

// For editReply(), update() and message.edit()
function editPayload(container, allowedMentions = NO_MENTIONS) {
  return { components: [container], flags: V2, allowedMentions };
}

// Quick container reply to an interaction (ephemeral by default)
const reply = (interaction, text, { ephemeral = true, footer = true } = {}) =>
  interaction.reply(payload(notice(text, { footer }), { ephemeral }));

// Quick container reply to a prefix command message
const msgReply = (message, text) => message.reply(payload(notice(text)));

// Discord timestamp like "Friday, 7 March 2025 at 4:57 pm" (takes milliseconds)
const when = (ms) => `<t:${Math.floor(ms / 1000)}:F>`;

// ==========================================
// PERMISSIONS
// ==========================================

function isAdmin(member) {
  return Boolean(member?.permissions?.has(PermissionFlagsBits.Administrator));
}

function isStaff(member) {
  return (
    isAdmin(member) ||
    config.staffRoleIds.some((id) => member?.roles?.cache?.has(id))
  );
}

// ==========================================
// STORAGE
// ==========================================

// Tiny JSON file store (saved in /data so it survives restarts)
const DATA_DIR = path.join(__dirname, '..', 'data');

function loadStore(name) {
  try {
    return JSON.parse(fs.readFileSync(path.join(DATA_DIR, `${name}.json`), 'utf8'));
  } catch {
    return {};
  }
}

function saveStore(name, data) {
  const file = path.join(DATA_DIR, `${name}.json`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
}

// Random ID like GEN-7K2QX9 (no confusing characters like 0/O or 1/I)
const ID_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function randomId(prefix, existing = {}) {
  let id;
  do {
    id = `${prefix}-${Array.from({ length: 6 }, () => ID_CHARS[crypto.randomInt(ID_CHARS.length)]).join('')}`;
  } while (existing[id]);
  return id;
}

const truncate = (s, n) => (s.length > n ? `${s.slice(0, n - 3)}...` : s);

module.exports = {
  V2,
  EPHEMERAL,
  SEP,
  build,
  card,
  notice,
  payload,
  editPayload,
  reply,
  msgReply,
  when,
  isAdmin,
  isStaff,
  loadStore,
  saveStore,
  randomId,
  truncate,
};