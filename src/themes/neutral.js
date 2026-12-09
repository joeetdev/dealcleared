// @ts-check
'use strict';
/**
 * Default theme: the neutral DealCleared Match look, "Ink and Signal" (9 Dec 2026): ink and paper, graphite cards, a
 * signal-lime accent with dark text on it, deep teal for accent text on light grounds. Nothing pastel: the result
 * is ink on lime (Same) or a full ink or paper block (Different). Geist (Vercel, SIL OFL 1.1),
 * vendored byte for byte from the npm package geist 1.9.2 and hash-pinned like Source Sans 3. Build-time data only
 * (scripts/build.js turns it into CSS custom properties and fills the logo slot); none of this file is shipped as code.
 */

/** @type {import('./index.js').Theme} */
module.exports = {
  id: 'neutral',
  out: 'dealcleared-match.html',
  label: 'DealCleared (neutral)',
  schemes: {
    light: {
      bg: '#f5f4ef', // paper
      panel: '#ffffff',
      ink: '#0b0d10', // ink
      text: '#1c2128', // graphite
      muted: '#5b6470',
      line: '#dedbd2',
      'field-bg': '#ffffff',
      'field-line': '#7a828c',
      accent: '#c6f135', // signal lime
      'accent-hover': '#b5e01f',
      'accent-text': '#0b0d10', // always dark text on lime
      'accent-ink': '#0f4c47', // deep teal: accent text on light grounds
      focus: '#0f4c47',
      tint: '#eceae3',
      'code-bg': '#eceae3',
      ok: '#0b0d10', // Same: ink on signal lime
      'ok-bg': '#c6f135',
      bad: '#f5f4ef', // Different: paper on ink
      'bad-bg': '#0b0d10',
      error: '#a3261b',
    },
    dark: {
      bg: '#0b0d10', // ink
      panel: '#1c2128', // graphite
      ink: '#f5f4ef', // paper
      text: '#dde1e5',
      muted: '#8a94a0',
      line: '#2a313a',
      'field-bg': '#0b0d10',
      'field-line': '#6f7984',
      accent: '#c6f135',
      'accent-hover': '#d6f76a',
      'accent-text': '#0b0d10',
      'accent-ink': '#c6f135',
      focus: '#c6f135',
      tint: '#2a313a',
      'code-bg': '#151a20',
      ok: '#0b0d10', // Same: ink on signal lime
      'ok-bg': '#c6f135',
      bad: '#0b0d10', // Different: ink on paper
      'bad-bg': '#f5f4ef',
      error: '#ff9b8f',
    },
  },
  radius: '12px',
  shadow: '0 1px 2px rgba(11,13,16,.06),0 8px 24px rgba(11,13,16,.06)',
  font: 'Geist, system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif',
  fonts: [
    {
      family: 'Geist',
      file: 'vendor/geist-1.9.2/Geist-Variable.woff2',
      weight: '100 900',
      style: 'normal',
    },
  ],
  // The mark: two strokes, one from each side, meeting to form a check (two parties whose answers match), lime on ink,
  // on a 24px grid with round caps. The wordmark: "dealcleared", lower case, semibold.
  brand:
    '<span class="brand"><svg viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" rx="6" fill="#0b0d10"/>' +
    '<path d="M5.5 12.5L10 17" fill="none" stroke="#c6f135" stroke-width="2.4" stroke-linecap="round"/>' +
    '<path d="M18.5 7L10 17" fill="none" stroke="#c6f135" stroke-width="2.4" stroke-linecap="round"/></svg>' +
    '<span>dealcleared</span></span>',
};
