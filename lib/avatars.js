// Profile picture emojis: a bot emoji of a user's profile picture, so it can sit next to
// their name in a dropdown. Emojis are created once and reused.

// Returns Map(userId -> emoji) for the users it managed to make an emoji for
async function avatarEmojis(client, users) {
  const result = new Map();

  try {
    const existing = await client.application.emojis.fetch();

    // Bots can hold 2000 emojis, so clear some old profile picture ones first.
    const old = existing.filter((e) => e.name.startsWith('p_'));
    if (old.size >= 1500) {
      for (const e of [...old.values()].slice(0, 100)) {
        await e.delete().catch(() => {});
      }
    }

    for (const user of users) {
      const hash = (user.avatar ?? 'default').replace(/[^a-zA-Z0-9]/g, '').slice(0, 8);
      const name = `p_${user.id}_${hash}`;

      let emoji = existing.find((e) => e.name === name);

      if (!emoji) {
        try {
          emoji = await client.application.emojis.create({
            attachment: user.displayAvatarURL({ extension: 'png', size: 128, forceStatic: true }),
            name,
          });
        } catch (error) {
          console.error('[avatars] Could not create an emoji:', error.message);
          continue;
        }
      }

      result.set(user.id, emoji);
    }
  } catch (error) {
    console.error('[avatars] Could not load emojis:', error.message);
  }

  return result;
}

module.exports = { avatarEmojis };