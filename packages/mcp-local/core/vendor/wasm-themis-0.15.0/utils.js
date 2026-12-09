"use strict";
// Copyright (c) 2019 Cossack Labs Limited
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.heapFree = exports.heapGetArray = exports.heapPutArray = exports.heapAlloc = exports.passphraseBytes = exports.coerceToBytes = void 0;
/**
 * @file
 * Miscellaneous utilities.
 */
const context_1 = __importDefault(require("./context"));
/**
 * Convert an object into a byte buffer.
 *
 * @throws TypeError if input type is not supported
 */
const coerceToBytes = (buffer) => {
    if (buffer instanceof Uint8Array) {
        return buffer;
    }
    if (buffer instanceof ArrayBuffer) {
        return new Uint8Array(buffer);
    }
    throw new TypeError('type mismatch, expect "Uint8Array" or "ArrayBuffer"');
};
exports.coerceToBytes = coerceToBytes;
const getTextEncoder = () => {
    if (typeof window !== "undefined" && window.TextEncoder) {
        return new window.TextEncoder();
    }
    if (typeof TextEncoder !== "undefined") {
        return new TextEncoder();
    }
    // we are using a browser which does not support TextEncoder or in a Node process which has TextEncoder
    // available through the util package.
    const NodeTextEncoder = require("util").TextEncoder;
    return new NodeTextEncoder();
};
const textEncoder = getTextEncoder();
const stringToUTF8 = (str) => textEncoder.encode(str);
/**
 * Convert passphrase into a byte buffer.
 *
 * @throws TypeError if input type is not supported
 */
const passphraseBytes = (passphrase) => {
    if (typeof passphrase === "string") {
        return stringToUTF8(passphrase);
    }
    if (passphrase instanceof Uint8Array) {
        return passphrase;
    }
    if (passphrase instanceof ArrayBuffer) {
        return new Uint8Array(passphrase);
    }
    throw new TypeError('type mismatch, expect "string" or "Uint8Array", "ArrayBuffer"');
};
exports.passphraseBytes = passphraseBytes;
/**
 * Allocate a buffer of specified length on Emscripten heap.
 */
const heapAlloc = (length) => {
    // calloc() in not provided by Emscripten
    let buffer = context_1.default.libthemis._malloc(length);
    if (!!buffer) {
        context_1.default.libthemis._memset(buffer, 0, length);
    }
    return buffer;
};
exports.heapAlloc = heapAlloc;
/**
 * Move an array into Emscripten heap from JavaScript heap.
 */
const heapPutArray = (array, buffer) => {
    if (array instanceof Uint8Array) {
        context_1.default.libthemis.writeArrayToMemory(Array.from(array), buffer);
        return;
    }
    context_1.default.libthemis.writeArrayToMemory(array, buffer);
};
exports.heapPutArray = heapPutArray;
/**
 * Move an array from Emscripten heap into JavaScript heap.
 */
const heapGetArray = (buffer, length) => context_1.default.libthemis.HEAPU8.slice(buffer, buffer + length);
exports.heapGetArray = heapGetArray;
/**
 * Free a buffer on Emscripten heap.
 */
const heapFree = (buffer, length) => {
    // Prevent sensitive data leakage througn heap:
    if (length && buffer) {
        context_1.default.libthemis._memset(buffer, 0, length);
    }
    if (buffer) {
        context_1.default.libthemis._free(buffer);
    }
};
exports.heapFree = heapFree;
