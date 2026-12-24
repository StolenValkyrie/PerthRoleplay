// lib/desk.js
// Remembers whether new tickets are locked (holidays, breaks), even after a restart.
const fs = require('node:fs');
const path = require('node:path');

const FILE = path.join(__dirname, '..', 'data', 'desk.json');

function read() {
  try {
    return JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('[desk] Could not read desk.json:', error);
    return { locked: false, message: '', panels: [] };
  }
}

function write(state) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(state, null, 2));
}

const DEFAULT_MESSAGE = 'Tickets are closed for a break. Please try again later.';

module.exports = {
  isLocked: () => read().locked === true,
  lockMessage: () => read().message || DEFAULT_MESSAGE,
  lock: (message) => write({ ...read(), locked: true, message: message || DEFAULT_MESSAGE }),
  unlock: () => write({ ...read(), locked: false, message: '' }),

  // Support panels that have been sent, so their buttons can be updated
  panels: () => read().panels ?? [],
  setPanels: (panels) => write({ ...read(), panels }),
};