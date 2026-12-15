const {
  SlashCommandBuilder,
  PermissionFlagsBits,
  MessageFlags,
} = require('discord.js');

const { msgReply } = require('../lib/helpers');

// This command posts exactly what you type as a normal message
// (not a container), because the whole point is for the bot to say it.
module.exports = {
  data: new SlashCommandBuilder()
    .setName('say')
    .setDescription('Make the bot say something')
    .addStringOption((option) =>
      option
        .setName('message')
        .setDescription('The message to send')
        .setRequired(true)
    )
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages),

  async execute(interaction) {
    const content = interaction.options.getString('message');

    // Private acknowledgement
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    // Send standalone message with all mentions enabled
    await interaction.channel.send({
      content,
      allowedMentions: {
        parse: ['everyone', 'roles', 'users'],
        repliedUser: false,
      },
    });

    // Remove private acknowledgement
    return interaction.deleteReply();
  },

  // Prefix: >say <message>
  prefixCommands: {
    async say(message, args, rest) {
      if (!message.member.permissions.has(PermissionFlagsBits.ManageMessages)) {
        return msgReply(message, 'You need Manage Messages permission to use this command.');
      }

      if (!rest) {
        return msgReply(message, 'Usage: `>say <message>`');
      }

      // rest keeps line breaks and spacing exactly as typed
      await message.channel.send({
        content: rest,
        allowedMentions: {
          parse: ['everyone', 'roles', 'users'],
          repliedUser: false,
        },
      });

      // Delete original command
      return message.delete().catch(() => null);
    },
  },
};