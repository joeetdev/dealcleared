# Vendored code

This folder holds the only third-party files in DealCleared Match: the Themis cryptography library,
the jsQR QR code reader, and two fonts: Geist for the neutral theme and Source Sans 3 for the second
theme. Each is copied byte for byte from its official release and is never edited.

## wasm-themis 0.15.0 (Themis by Cossack Labs, Apache-2.0)

| | |
|---|---|
| Package | `wasm-themis` |
| Version | `0.15.0` (exact, pinned) |
| Source tarball | https://registry.npmjs.org/wasm-themis/-/wasm-themis-0.15.0.tgz |
| Tarball SHA-256 | `639906e621af6ee98b1ed0ca47bc81470c708f9d2201ef1040384313cfdf2eba` |
| Tarball SHA-1 (npm `shasum`) | `841aa29f015472678e035d6895e09e50882678c2` |
| npm integrity | `sha512-QEZ/uzmYOM1JtWawItgJps2/E+bJKgDs/3qR0bxyOZ+qY4aoDz6H4uCCEkibyVFyp3HnZ4wius6KFyVTIAkqtA==` |
| Upstream project | https://github.com/cossacklabs/themis (tag `0.15.0`, folder `src/wrappers/themis/wasm`) |
| Licence | Apache-2.0 (see `wasm-themis-0.15.0/LICENSE`) |

Files copied from the tarball's `package/dist/` folder (the CommonJS build) with no changes:

- `libthemis.wasm`: the compiled Themis core (C, built with Emscripten).
- `libthemis.js`: Emscripten's loader for it.
- `secure_comparator.js`, `utils.js`, `themis_error.js`, `context.js`: the JavaScript wrapper
  for Secure Comparator and the helpers it needs.
- `LICENSE` is copied from `package/LICENSE`.

The SHA-256 of every file is in `wasm-themis-0.15.0.sha256`. The build (`node scripts/build.js`)
refuses to run if any file differs, and the tests check them again.

### Check it yourself

```sh
npm pack wasm-themis@0.15.0          # downloads wasm-themis-0.15.0.tgz
sha256sum wasm-themis-0.15.0.tgz     # expect 639906e6…2eba
tar xzf wasm-themis-0.15.0.tgz
for f in libthemis.js libthemis.wasm context.js secure_comparator.js themis_error.js utils.js; do
  cmp package/dist/$f vendor/wasm-themis-0.15.0/$f && echo "$f identical"
done
cmp package/LICENSE vendor/wasm-themis-0.15.0/LICENSE && echo "LICENSE identical"
```

### What we use, and how

Only **Secure Comparator** is used. Other Themis features in the package (Secure Cell, Secure
Message, Secure Session, key generation) are not loaded.

Upstream's `initialize()` (in the package's `index.js`, not vendored) downloads `libthemis.wasm`
over the network. DealCleared Match does not use it. Instead, `src/themis.js` passes the WebAssembly bytes
in directly through Emscripten's documented `wasmBinary` option, so nothing is downloaded. The
page also checks the SHA-256 of the WebAssembly bytes against the value above before running them.

### About the network code in `libthemis.js`

Emscripten's standard loader contains code paths that use `fetch`, `XMLHttpRequest` and
`WebSocket` (to download the `.wasm` file when it is not provided, for lazily loaded files, and for
socket emulation). DealCleared Match never reaches them: the WebAssembly is provided in memory and no
file system or sockets are used. They are also blocked by the page's Content-Security-Policy
(`connect-src 'none'`). `test/no-network.test.js` pins the exact number of these occurrences, and
runs a full comparison from each release file with every network API replaced by a trap
that records any call. The test expects zero calls.

## jsQR 1.4.0 (Cosmo Wolfe and contributors, Apache-2.0)

Reads a QR code out of a picture: pixels in, text out. The page uses it for "Scan a QR code" (frames
from the camera) and "QR code from a photo". The page's own QR *drawing* code is ours (`src/qr.js`).

| | |
|---|---|
| Package | `jsqr` |
| Version | `1.4.0` (exact, pinned) |
| Source tarball | https://registry.npmjs.org/jsqr/-/jsqr-1.4.0.tgz |
| Tarball SHA-256 | `b5299b37917a1fe7a8cab9dd5cc6b8accf82663add80abe5bf7761a921cc6602` |
| Tarball SHA-1 (npm `shasum`) | `8efb8d0a7cc6863cb6d95116b9069123ce9eb2d1` |
| npm integrity | `sha512-dxLob7q65Xg2DvstYkRpkYtmKm2sPJ9oFhrhmudT1dZvNFFTlroai3AWSpLey/w5vMcLBXRgOJsbXpdN9HzU/A==` |
| Upstream project | https://github.com/cozmo/jsQR |
| File used | `package/dist/jsQR.js`, SHA-256 `bc40c8a15196236b2314db0856f72ca0b49980cd5413b8c852a7349f5fee0859` |
| Licence | Apache-2.0 (`jsqr-1.4.0/LICENSE`, copied from `package/LICENSE`) |

SHA-256 of both files is in `jsqr-1.4.0.sha256`. The build refuses to run if either differs, and a
test checks that each release file holds exactly this file. The same package, at the same version,
is a development dependency (`package.json`), where the tests use it as an independent decoder of the
QR codes our own code draws; a test checks that the two copies are byte-identical.

It contains no network code, no `eval`, and touches nothing outside itself (no `document`,
`navigator` or storage): `test/no-network.test.js` checks this. Its one web address is in a comment.

### Check it yourself

```sh
npm pack jsqr@1.4.0                  # downloads jsqr-1.4.0.tgz
sha256sum jsqr-1.4.0.tgz             # expect b5299b37…6602
tar xzf jsqr-1.4.0.tgz
cmp package/dist/jsQR.js vendor/jsqr-1.4.0/jsQR.js && echo "jsQR.js identical"
cmp package/LICENSE vendor/jsqr-1.4.0/LICENSE && echo "LICENSE identical"
```

## Geist 1.9.2 (Vercel, SIL Open Font License 1.1)

Used only by the neutral theme (`dealcleared-match.html`), where it is embedded in the page as a
`data:` URL. It is never loaded from a font service or CDN.

| | |
|---|---|
| Package | `geist` (npm) |
| Version | `1.9.2` (exact, pinned) |
| Tarball | https://registry.npmjs.org/geist/-/geist-1.9.2.tgz |
| Tarball SHA-256 | `febc71ab4c9c06b9085f5e8be83847d91510dbef89b57fe8d45fce911a6ac271` |
| File used | `package/dist/fonts/geist-sans/Geist-Variable.woff2` (variable font, weights 100 to 900) |
| Licence | SIL Open Font License 1.1: `geist-1.9.2/OFL.txt`, which is the package's `LICENSE.txt` |

SHA-256 of both files is in `geist-1.9.2.sha256`. The build refuses to run if either differs, and
the tests check that the font embedded in the neutral release file is exactly this file.

### Check it yourself

```sh
curl -LO https://registry.npmjs.org/geist/-/geist-1.9.2.tgz
sha256sum geist-1.9.2.tgz   # expect febc71ab…c271
tar -xzf geist-1.9.2.tgz package/dist/fonts/geist-sans/Geist-Variable.woff2 package/LICENSE.txt
cmp package/dist/fonts/geist-sans/Geist-Variable.woff2 vendor/geist-1.9.2/Geist-Variable.woff2 && echo identical
cmp package/LICENSE.txt vendor/geist-1.9.2/OFL.txt && echo "OFL identical"
```

## Source Sans 3, release 3.052R (Adobe, SIL Open Font License 1.1)

Used only by the second theme (`dealcleared-match-ellul.html`), where it is embedded in
the page as a `data:` URL. It is never loaded from a font service or CDN. The neutral release file
does not contain it.

| | |
|---|---|
| Project | https://github.com/adobe-fonts/source-sans |
| Release | `3.052R` (tag commit `5d173ba058bda87bcff2bb2d53b9d2c59d440ff6`) |
| Release asset | https://github.com/adobe-fonts/source-sans/releases/download/3.052R/WOFF2-source-sans-3.052R.zip |
| Release asset SHA-256 | `d7f6724027fe5ca0bab44d6121284f1fa8f66dec5f2864aa969aed347041ac95` |
| File used | `WOFF2/VF/SourceSans3VF-Upright.ttf.woff2` (variable font, weights 200 to 900) |
| Licence | SIL Open Font License 1.1: `source-sans-3.052R/OFL.txt`, which is the repository's `LICENSE.md` at tag `3.052R` |

SHA-256 of both files is in `source-sans-3.052R.sha256`. The build refuses to run if either differs,
and the tests check that the font embedded in the release file is exactly this file.

### Check it yourself

```sh
curl -LO https://github.com/adobe-fonts/source-sans/releases/download/3.052R/WOFF2-source-sans-3.052R.zip
sha256sum WOFF2-source-sans-3.052R.zip   # expect d7f67240…ac95
unzip -o WOFF2-source-sans-3.052R.zip WOFF2/VF/SourceSans3VF-Upright.ttf.woff2
cmp WOFF2/VF/SourceSans3VF-Upright.ttf.woff2 vendor/source-sans-3.052R/SourceSans3VF-Upright.ttf.woff2 && echo identical
curl -L https://raw.githubusercontent.com/adobe-fonts/source-sans/3.052R/LICENSE.md | cmp - vendor/source-sans-3.052R/OFL.txt && echo "OFL identical"
```
