const { isAdmin, msgReply } = require('../lib/helpers');
const security = require('../lib/security');

module.exports = {
  // Prefix: >securitypanel
  prefixCommands: {
    async securitypanel(message) {
      if (!isAdmin(message.member)) {
        return msgReply(message, 'You need Administrator permission to use this command.');
      }

      const { channel, problem } = await security.panelChannel(message.client);

      if (!channel) return msgReply(message, problem);

      try {
        await security.postPanel(channel);
      } catch (error) {
        console.error('[security] Could not send the panel:', error);

        return msgReply(
          message,
          `I could not send the panel in ${channel} (${error.message}). ` +
            'Give my role **View Channel** and **Send Messages** in that channel.'
        );
      }

      return msgReply(message, `Security panel sent in ${channel}.`);
    },
  },
};