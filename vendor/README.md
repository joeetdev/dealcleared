# Vendored code

This folder holds the only third-party code in blindmatch. It is copied byte for byte from the
published npm package and is never edited.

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
over the network. blindmatch does not use it. Instead, `src/themis.js` passes the WebAssembly bytes
in directly through Emscripten's documented `wasmBinary` option, so nothing is downloaded. The
page also checks the SHA-256 of the WebAssembly bytes against the value above before running them.

### About the network code in `libthemis.js`

Emscripten's standard loader contains code paths that use `fetch`, `XMLHttpRequest` and
`WebSocket` (to download the `.wasm` file when it is not provided, for lazily loaded files, and for
socket emulation). blindmatch never reaches them: the WebAssembly is provided in memory and no
file system or sockets are used. They are also blocked by the page's Content-Security-Policy
(`connect-src 'none'`). `test/no-network.test.js` pins the exact number of these occurrences, and
runs a full comparison from the released `index.html` with every network API replaced by a trap
that records any call. The test expects zero calls.
