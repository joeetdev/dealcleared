// @ts-check
'use strict';
/**
 * Default theme: the neutral DealCleared Match look. Build-time data only (scripts/build.js turns
 * it into CSS custom properties and fills the logo slot); none of this file is shipped as code.
 */

/** @type {import('./index.js').Theme} */
module.exports = {
  id: 'neutral',
  out: 'dealcleared-match.html',
  label: 'DealCleared (neutral)',
  schemes: {
    light: {
      bg: '#f4f6f8',
      panel: '#ffffff',
      ink: '#132029',
      text: '#25323c',
      muted: '#52606b',
      line: '#d8dfe5',
      'field-bg': '#ffffff',
      'field-line': '#7b8a96',
      accent: '#1a5d63',
      'accent-hover': '#134a4f',
      'accent-text': '#ffffff',
      'accent-ink': '#1a5d63',
      focus: '#1a5d63',
      tint: '#e7f1f1',
      'code-bg': '#edf1f4',
      ok: '#1a6a3b',
      'ok-bg': '#e3f2e8',
      bad: '#9a2b16',
      'bad-bg': '#fbe8e2',
      error: '#a3261b',
    },
    dark: {
      bg: '#0e1318',
      panel: '#161d24',
      ink: '#eef3f6',
      text: '#d9e2e8',
      muted: '#9eacb7',
      line: '#2a3540',
      'field-bg': '#0e1318',
      'field-line': '#71828f',
      accent: '#79c7ca',
      'accent-hover': '#9bd7d9',
      'accent-text': '#0b1f21',
      'accent-ink': '#86d0d3',
      focus: '#86d0d3',
      tint: '#1b2a30',
      'code-bg': '#1f2831',
      ok: '#8fd6a7',
      'ok-bg': '#15301f',
      bad: '#f2a58e',
      'bad-bg': '#3b1d14',
      error: '#ff9b8f',
    },
  },
  radius: '8px',
  shadow: '0 1px 2px rgba(16,24,32,.05)',
  font: 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  fonts: [],
  brand:
    '<span class="brand"><svg viewBox="0 0 26 26" aria-hidden="true"><rect class="brand-mark-bg" x="1" y="1" width="24" height="24" rx="7"/>' +
    '<path class="brand-mark-tick" d="M7.5 13.6l3.7 3.7 7.3-8"/></svg><span>Deal<b>Cleared</b></span></span>',
};
