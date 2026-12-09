// @ts-check
'use strict';
/**
 * Theme layer. A theme may set only: colour tokens (CSS custom properties) for a light and an
 * optional dark scheme, the radius, the shadow, the font stack, vendored fonts (embedded as
 * data: URLs), and the HTML of the logo slot. Everything else in the page is shared, so every
 * release file has the same script, markup and behaviour.
 */

/**
 * @typedef {Record<string, string>} Tokens
 * @typedef {{family: string, file: string, weight: string, style: string}} FontFile
 * @typedef {{
 *   id: string, out: string, label: string,
 *   schemes: {light: Tokens, dark?: Tokens},
 *   radius: string, shadow: string, font: string,
 *   fonts: FontFile[], brand: string
 * }} Theme
 */

/** Token names every theme must define, for every scheme it has. */
const TOKENS = Object.freeze([
  'bg', 'panel', 'ink', 'text', 'muted', 'line', 'field-bg', 'field-line', 'accent', 'accent-hover',
  'accent-text', 'accent-ink', 'focus', 'tint', 'code-bg', 'ok', 'ok-bg', 'bad', 'bad-bg', 'error',
]);

/** Order matters: the first theme is the default release file. */
const THEMES = Object.freeze([require('./neutral.js'), require('./ellul.js')]);

module.exports = { TOKENS, THEMES };
