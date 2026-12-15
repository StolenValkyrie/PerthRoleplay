const { isAdmin, msgReply } = require('../lib/helpers');
const security = require('../lib/security');

module.exports = {
  // Prefix: >securitypanel
  prefixCommands: {
    async securitypanel(message) {
      if (!isAdmin(message.member)) {
        return msgReply(message, 'You need Administrator permission to use this command.');
      }

      const channel = await security.panelChannel(message.client);

      if (!channel) {
        return msgReply(
          message,
          'Set `security.channelId` in config.js to your security channel first, then run this again.'
        );
      }

      await security.postPanel(channel);

      return msgReply(message, `Security panel sent in ${channel}.`);
    },
  },
};