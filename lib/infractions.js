// Infraction types. Add or rename types here and everything else follows.
const TYPES = {
  notice: { label: 'Notice' },
  warning: { label: 'Warning' },
  strike: { label: 'Strike' },
  termination: { label: 'Termination' },
};

// Older infractions were saved without a type
const typeLabel = (type) => TYPES[type]?.label ?? 'Infraction';

const typeChoices = () =>
  Object.entries(TYPES).map(([value, { label }]) => ({ name: label, value }));

module.exports = { TYPES, typeLabel, typeChoices };