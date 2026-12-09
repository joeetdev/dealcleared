// @ts-check
'use strict';
/**
 * "Ellul Solutions" theme: a theme layer only (CSS custom properties, a vendored font and the
 * logo slot). The page, its script and its behaviour are identical to the neutral build.
 * Light colour scheme only: the brand palette is designed for light backgrounds.
 */

/** @type {import('./index.js').Theme} */
module.exports = {
  id: 'ellul',
  out: 'dealcleared-match-ellul.html',
  label: 'Ellul Solutions',
  schemes: {
    light: {
      bg: '#f6f5f1', // soft
      panel: '#ffffff',
      ink: '#16171a', // ink
      text: '#3c3f45', // text
      muted: '#666a72', // muted
      line: '#e2e2de', // line
      'field-bg': '#ffffff',
      'field-line': '#8a8d93',
      accent: '#f5b91d', // yellow
      'accent-hover': '#e2a50a', // yellow-700
      'accent-text': '#16171a', // on-yellow: always dark text on yellow
      'accent-ink': '#7a5800', // gold-ink
      focus: '#16171a',
      tint: '#fdf3d4', // yellow-tint
      'code-bg': '#f6f5f1', // soft
      ok: '#1a6a3b',
      'ok-bg': '#e3f2e8',
      bad: '#9a2b16',
      'bad-bg': '#fbe8e2',
      error: '#a3261b',
    },
  },
  radius: '6px',
  shadow: '0 1px 2px rgba(20,20,22,.06),0 10px 30px rgba(20,20,22,.08)',
  font: '"Source Sans 3", system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif',
  fonts: [
    {
      family: 'Source Sans 3',
      file: 'vendor/source-sans-3.052R/SourceSans3VF-Upright.ttf.woff2',
      weight: '200 900',
      style: 'normal',
    },
  ],
  brand:
    '<span class="brand"><svg viewBox="0 0 38 26" aria-hidden="true"><defs><clipPath id="m"><circle cx="13" cy="13" r="11"/></clipPath></defs>' +
    '<circle cx="13" cy="13" r="11" fill="#18191c"/><circle cx="25" cy="13" r="11" fill="#f5b91d"/>' +
    '<circle cx="25" cy="13" r="11" fill="#b88400" clip-path="url(#m)"/></svg><span>Ellul <b>Solutions</b></span></span>',
};
