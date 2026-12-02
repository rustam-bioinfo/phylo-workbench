export const PALETTE = [
  '#0072B2',
  '#E69F00',
  '#009E73',
  '#CC79A7',
  '#D55E00',
  '#56B4E9',
  '#F0E442',
  '#332288',
  '#882255',
  '#44AA99'
];

export const MISSING_COLOR = '#d8e0ea';
export const OTHER_COLOR = '#7a8a9e';

export function assignColors(values) {
  const colors = new Map();
  let index = 0;
  for (const value of values) {
    if (value == null || value === '' || colors.has(value)) continue;
    colors.set(value, index < PALETTE.length ? PALETTE[index] : OTHER_COLOR);
    index += 1;
  }
  return colors;
}
