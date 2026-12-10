'use strict';
/**
 * Themes are a layer only. The two release files must differ in nothing but the theme layer
 * (CSS custom properties, the embedded font, the logo slot, and the CSP entries that follow from
 * those), the neutral file must not mention Ellul anywhere, and every theme and colour scheme
 * must meet WCAG 2.1 AA contrast.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { test } = require('./harness.js');
const { ROOT } = require('./helpers.js');
const { build, themeCss } = require('../scripts/build.js');
const { THEMES, TOKENS } = require('../src/themes/index.js');

const read = (p) => fs.readFileSync(path.join(ROOT, p));
const neutral = THEMES.find((t) => t.id === 'neutral');
const ellul = THEMES.find((t) => t.id === 'ellul');

/** Replace the theme layer of a built page with fixed placeholders. */
function skeleton(page) {
  const html = page.html.toString('utf8');
  const styleHash = /style-src '(sha256-[^']+)'/.exec(html)[1];
  const parts = html.split(page.layer.css);
  assert.strictEqual(parts.length, 2, 'theme CSS appears exactly once');
  let s = parts.join('<THEME-CSS>');
  assert.strictEqual(s.split(page.layer.brand).length, 2, 'logo slot appears exactly once');
  s = s.split(page.layer.brand).join('<THEME-BRAND>');
  s = s.split(`font-src ${page.layer.fontSrc};`).join('font-src <THEME-FONT-SRC>;');
  s = s.split(styleHash).join('<THEME-STYLE-HASH>');
  return s;
}

test('the two release files differ only in the theme layer', () => {
  const r = build();
  assert.deepStrictEqual(r.pages.map((p) => p.out), ['dealcleared-match.html', 'dealcleared-match-ellul.html']);
  const [a, b] = r.pages;
  assert.notStrictEqual(a.sha256, b.sha256);
  assert.strictEqual(skeleton(a), skeleton(b));
  // The released files on disk are exactly these builds.
  assert.strictEqual(Buffer.compare(read(a.out), a.html), 0);
  assert.strictEqual(Buffer.compare(read(b.out), b.html), 0);
  // And the script is byte-identical, so behaviour cannot differ.
  const script = (h) => /<script>([\s\S]*?)<\/script>/.exec(h.toString('utf8'))[1];
  assert.strictEqual(script(a.html), script(b.html));
  // The theme layer itself carries no script, link or external reference.
  for (const p of r.pages) {
    assert.ok(!/<script|<link|@import|https?:/i.test(p.layer.css + p.layer.brand), p.out);
  }
});

test('the neutral release file contains no "Ellul", in any case, anywhere', () => {
  const page = read('dealcleared-match.html').toString('latin1');
  assert.ok(!/ellul/i.test(page), 'found "ellul" in dealcleared-match.html');
  // Also in the sources that make it up (so a future comment cannot slip in).
  for (const f of ['src/page.html', 'src/style.css', 'src/core.js', 'src/themis.js', 'src/transport.js', 'src/ui.js', 'src/main.js', 'src/themes/neutral.js']) {
    assert.ok(!/ellul/i.test(read(f).toString('utf8')), f);
  }
  // The check itself works: the Ellul file does contain it.
  assert.ok(/Ellul <b>Solutions<\/b>/.test(read('dealcleared-match-ellul.html').toString('utf8')));
});

test('the Ellul theme carries the specified tokens, logo, wordmark and vendored font', () => {
  const html = read('dealcleared-match-ellul.html').toString('utf8');
  const L = ellul.schemes.light;
  assert.deepStrictEqual(
    [L.accent, L['accent-hover'], L.tint, L['accent-text'], L['accent-ink'], L.ink, L.text, L.muted, L.line, L.bg],
    ['#f5b91d', '#e2a50a', '#fdf3d4', '#16171a', '#7a5800', '#16171a', '#3c3f45', '#666a72', '#e2e2de', '#f6f5f1']
  );
  assert.strictEqual(ellul.radius, '6px');
  assert.strictEqual(ellul.shadow, '0 1px 2px rgba(20,20,22,.06),0 10px 30px rgba(20,20,22,.08)');
  assert.ok(ellul.font.startsWith('"Source Sans 3"'));
  const logo =
    '<svg viewBox="0 0 38 26" aria-hidden="true"><defs><clipPath id="m"><circle cx="13" cy="13" r="11"/></clipPath></defs>' +
    '<circle cx="13" cy="13" r="11" fill="#18191c"/><circle cx="25" cy="13" r="11" fill="#f5b91d"/>' +
    '<circle cx="25" cy="13" r="11" fill="#b88400" clip-path="url(#m)"/></svg><span>Ellul <b>Solutions</b></span>';
  assert.ok(html.includes(logo));
  // The embedded font is exactly the vendored, hash-pinned file.
  const m = /url\(data:font\/woff2;base64,([A-Za-z0-9+/=]+)\)/.exec(html);
  assert.ok(m, 'font not embedded');
  const font = Buffer.from(m[1], 'base64');
  assert.strictEqual(crypto.createHash('sha256').update(font).digest('hex'), '5f16566f7a40d39b339ad26be151fa5a1ab1f0c2574c7a2e619765584a1acbd8');
  assert.ok(fs.existsSync(path.join(ROOT, 'vendor/source-sans-3.052R/OFL.txt')));
  assert.match(read('vendor/source-sans-3.052R/OFL.txt').toString(), /SIL Open Font License, Version 1\.1/);
  // The neutral page embeds exactly the vendored, hash-pinned Geist (npm geist 1.9.2, SIL OFL 1.1), and nothing else.
  const neutral = read('dealcleared-match.html').toString('utf8');
  const g = /url\(data:font\/woff2;base64,([A-Za-z0-9+/=]+)\)/.exec(neutral);
  assert.ok(g, 'neutral font not embedded');
  assert.strictEqual(crypto.createHash('sha256').update(Buffer.from(g[1], 'base64')).digest('hex'), '3626eba547294501c8a4d662c7d9ea3b49734409a4c5a1ccf12fa86429b1687e');
  assert.strictEqual((neutral.match(/@font-face/g) || []).length, 1);
  assert.match(read('vendor/geist-1.9.2/OFL.txt').toString(), /SIL Open Font License, Version 1\.1/);
});

/* ------------------------------------------------------ WCAG contrast */

const lum = (hex) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const ratio = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

/** [foreground, background, minimum] pairs as used by src/style.css. */
const PAIRS = [
  ['text', 'panel', 4.5], ['text', 'bg', 4.5], ['ink', 'panel', 4.5], ['ink', 'bg', 4.5],
  ['muted', 'panel', 4.5], ['muted', 'bg', 4.5], ['text', 'tint', 4.5], ['ink', 'tint', 4.5],
  // muted on field-bg: also the placeholder text. muted on code-bg: the outgoing message box.
  ['text', 'code-bg', 4.5], ['text', 'field-bg', 4.5], ['muted', 'field-bg', 4.5], ['muted', 'code-bg', 4.5],
  // These two pairs had slipped behind the comment above, so they were never checked (found 9 Dec 2026).
  ['accent-text', 'accent', 4.5], ['accent-text', 'accent-hover', 4.5],
  ['accent-ink', 'panel', 4.5], ['accent-ink', 'bg', 4.5], ['accent-ink', 'tint', 4.5],
  ['ok', 'ok-bg', 4.5], ['bad', 'bad-bg', 4.5], ['error', 'panel', 4.5], ['error', 'bg', 4.5], ['error', 'tint', 4.5],
  // Non-text contrast (WCAG 1.4.11): input borders and the focus ring.
  ['field-line', 'panel', 3], ['field-line', 'field-bg', 3], ['focus', 'panel', 3], ['focus', 'bg', 3], ['accent-ink', 'panel', 3],
];

test('every theme and colour scheme meets WCAG AA contrast', () => {
  assert.ok(Math.abs(ratio('#000000', '#ffffff') - 21) < 1e-9); // the formula is right
  assert.ok(Math.abs(ratio('#777777', '#ffffff') - 4.48) < 0.01);
  const report = [];
  for (const t of THEMES) {
    for (const [scheme, tokens] of Object.entries(t.schemes)) {
      for (const [fg, bg, min] of PAIRS) {
        const r = ratio(tokens[fg], tokens[bg]);
        report.push(`${t.id}/${scheme} ${fg} on ${bg}: ${r.toFixed(2)}`);
        assert.ok(r >= min, `${t.id}/${scheme}: ${fg} ${tokens[fg]} on ${bg} ${tokens[bg]} is ${r.toFixed(2)}:1, needs ${min}:1`);
      }
    }
  }
  assert.strictEqual(report.length, PAIRS.length * 3); // neutral light + dark, Ellul light
  // On yellow, text is always dark.
  assert.ok(lum(ellul.schemes.light['accent-text']) < 0.05);
});

test('the base stylesheet uses theme tokens only, and the theme layer is checked', () => {
  const css = read('src/style.css').toString('utf8');
  assert.ok(!/#[0-9a-f]{3,8}\b|rgba?\(/i.test(css), 'src/style.css must not hard-code colours');
  const used = new Set([...css.matchAll(/var\(--([a-z-]+)\)/g)].map((m) => m[1]));
  for (const u of used) assert.ok(TOKENS.includes(u) || ['radius', 'shadow', 'font'].includes(u), `unknown token --${u}`);
  for (const k of TOKENS) assert.ok(used.has(k), `token --${k} is never used`);
  // The guards in the build refuse unsafe theme input.
  const bad = (patch) => assert.throws(() => themeCss(Object.assign({}, neutral, patch), []));
  bad({ font: 'x; } body { background: url(https://example.com/x)' });
  bad({ schemes: { light: Object.assign({}, neutral.schemes.light, { bg: 'red' }) } });
  bad({ schemes: { light: { bg: '#ffffff' } } });
  bad({ fonts: [{ family: 'X', file: 'vendor/unpinned.woff2', weight: '400', style: 'normal' }] });
  // Re-review finding 4.3: the id is written into the stylesheet, so it must not escape a comment.
  bad({ id: 'ellul */ #result-value.different::after { content: "Same" } /*' });
  bad({ out: '../index.html' });
  // Finding 6.3.9: "Copied" keeps the ok colours under the pointer (the hover rule alone would put
  // the ok text on the accent colour, a pair that is not in PAIRS and does not meet AA).
  assert.match(css, /button\.done, button\.done:hover:not\(:disabled\) \{ background: var\(--ok-bg\); color: var\(--ok\); border-color: var\(--ok-bg\); \}/);
  // Re-review finding 4.4: placeholder text uses the muted colour (checked for contrast above), not
  // the browser's default, which was below AA in the dark scheme.
  assert.match(css, /::placeholder \{ color: var\(--muted\); opacity: 1; \}/);
  assert.throws(() => themeCss(neutral, []), /not a verified vendored woff2/); // its font must be verified first
  assert.doesNotThrow(() => themeCss(neutral, ['vendor/geist-1.9.2/Geist-Variable.woff2']));
});
