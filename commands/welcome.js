const config = require('../config');
const { isAdmin, msgReply } = require('../lib/helpers');
const welcome = require('../lib/welcome');

module.exports = {
  // Starts the welcomer when the bot is ready.
  // If your bot does not run onReady for command files, add this line to your ready event instead:
  //   require('./lib/welcome').registerWelcomer(client);
  onReady: (client) => welcome.registerWelcomer(client),

  prefixCommands: {
    // >welcometest: posts a welcome for yourself so you can check how it looks (administrators only)
    async welcometest(message) {
      if (!isAdmin(message.member)) {
        return msgReply(message, 'You need Administrator permission to use this command.');
      }

      let sent;

      try {
        sent = await welcome.sendWelcome(message.member);
      } catch (error) {
        console.error('[welcome] Test welcome failed:', error);
        return msgReply(message, `I could not send the test welcome: ${error.message}`);
      }

      if (!sent) {
        return msgReply(message, 'I could not send it. Check `welcome.channelId` in config.js.');
      }

      return msgReply(
        message,
        `Sent a test welcome in <#${config.welcome.channelId}>.\n` +
          (welcome.isRegistered(message.client)
            ? 'New members will be welcomed automatically.'
            : '**New members are not being welcomed yet.** Add `require(\'./lib/welcome\').registerWelcomer(client);` to your ready event, then restart the bot.')
      );
    },
  },
};