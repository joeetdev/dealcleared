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
exports.SecureComparator = void 0;
/**
 * @file
 * Themis Secure Comparator.
 */
const context_1 = __importDefault(require("./context"));
const themis_error_1 = require("./themis_error");
const utils_1 = require("./utils");
const cryptosystem_name = "SecureComparator";
class SecureComparator {
    constructor() {
        this.haveSecret = false;
        this.comparatorPtr = context_1.default.libthemis._secure_comparator_create();
        if (!this.comparatorPtr) {
            throw new themis_error_1.ThemisError(cryptosystem_name, themis_error_1.ThemisErrorCode.NO_MEMORY, "failed to allocate Secure Comparator");
        }
        for (var i = 0; i < arguments.length; i++) {
            this.append(arguments[i]);
        }
    }
    // Unfortunately, JavsScript does not have a ubiquitous way to handle
    // scoped objects and does not specify any object finalization. Thus
    // it is VERY important to call destroy() on SecureComparators after
    // using them in order to avoid exhausting Emscripten heap memory.
    destroy() {
        let status = context_1.default.libthemis._secure_comparator_destroy(this.comparatorPtr);
        if (status != themis_error_1.ThemisErrorCode.SUCCESS) {
            throw new themis_error_1.ThemisError(cryptosystem_name, status, "failed to destroy Secure Comparator");
        }
        this.comparatorPtr = null;
    }
    append(secret) {
        secret = utils_1.coerceToBytes(secret);
        if (secret.length == 0) {
            throw new themis_error_1.ThemisError(cryptosystem_name, themis_error_1.ThemisErrorCode.INVALID_PARAMETER, "secret must be not empty");
        }
        let secret_ptr;
        try {
            secret_ptr = utils_1.heapAlloc(secret.length);
            if (!secret_ptr) {
                throw new themis_error_1.ThemisError(cryptosystem_name, themis_error_1.ThemisErrorCode.NO_MEMORY);
            }
            utils_1.heapPutArray(secret, secret_ptr);
            let status = context_1.default.libthemis._secure_comparator_append_secret(this.comparatorPtr, secret_ptr, secret.length);
            if (status != themis_error_1.ThemisErrorCode.SUCCESS) {
                throw new themis_error_1.ThemisError(cryptosystem_name, status);
            }
        }
        finally {
            utils_1.heapFree(secret_ptr, secret.length);
        }
        this.haveSecret = true;
    }
    complete() {
        let status = context_1.default.libthemis._secure_comparator_get_result(this.comparatorPtr);
        return status != themis_error_1.ThemisErrorCode.SCOMPARE_NOT_READY;
    }
    compareEqual() {
        let status = context_1.default.libthemis._secure_comparator_get_result(this.comparatorPtr);
        if (status == themis_error_1.ThemisErrorCode.SCOMPARE_MATCH) {
            return true;
        }
        if (status == themis_error_1.ThemisErrorCode.SCOMPARE_NO_MATCH) {
            return false;
        }
        throw new themis_error_1.ThemisError(cryptosystem_name, status);
    }
    begin() {
        if (!this.haveSecret) {
            throw new themis_error_1.ThemisError(cryptosystem_name, themis_error_1.ThemisErrorCode.INVALID_PARAMETER, "secret must be not empty");
        }
        let status;
        /// C API uses "size_t" for lengths, it's defined as "i32" in Emscripten
        let message_length_ptr = context_1.default.libthemis.allocate(new ArrayBuffer(4), context_1.default.libthemis.ALLOC_STACK);
        let message_ptr, message_length;
        try {
            status = context_1.default.libthemis._secure_comparator_begin_compare(this.comparatorPtr, null, message_length_ptr);
            if (status != themis_error_1.ThemisErrorCode.BUFFER_TOO_SMALL) {
                throw new themis_error_1.ThemisError(cryptosystem_name, status);
            }
            message_length = context_1.default.libthemis.getValue(message_length_ptr, "i32");
            message_ptr = utils_1.heapAlloc(message_length);
            if (!message_ptr) {
                throw new themis_error_1.ThemisError(cryptosystem_name, themis_error_1.ThemisErrorCode.NO_MEMORY);
            }
            status = context_1.default.libthemis._secure_comparator_begin_compare(this.comparatorPtr, message_ptr, message_length_ptr);
            if (status != themis_error_1.ThemisErrorCode.SCOMPARE_SEND_OUTPUT_TO_PEER) {
                throw new themis_error_1.ThemisError(cryptosystem_name, status);
            }
            message_length = context_1.default.libthemis.getValue(message_length_ptr, "i32");
            return utils_1.heapGetArray(message_ptr, message_length);
        }
        finally {
            utils_1.heapFree(message_ptr, message_length);
        }
    }
    proceed(request) {
        request = utils_1.coerceToBytes(request);
        let status;
        /// C API uses "size_t" for lengths, it's defined as "i32" in Emscripten
        let reply_length_ptr = context_1.default.libthemis.allocate(new ArrayBuffer(4), context_1.default.libthemis.ALLOC_STACK);
        let request_ptr, reply_ptr, reply_length;
        try {
            request_ptr = utils_1.heapAlloc(request.length);
            if (!request_ptr) {
                throw new themis_error_1.ThemisError(cryptosystem_name, themis_error_1.ThemisErrorCode.NO_MEMORY);
            }
            utils_1.heapPutArray(request, request_ptr);
            status = context_1.default.libthemis._secure_comparator_proceed_compare(this.comparatorPtr, request_ptr, request.length, null, reply_length_ptr);
            if (status != themis_error_1.ThemisErrorCode.BUFFER_TOO_SMALL) {
                throw new themis_error_1.ThemisError(cryptosystem_name, status);
            }
            reply_length = context_1.default.libthemis.getValue(reply_length_ptr, "i32");
            reply_ptr = utils_1.heapAlloc(reply_length);
            if (!reply_ptr) {
                throw new themis_error_1.ThemisError(cryptosystem_name, themis_error_1.ThemisErrorCode.NO_MEMORY);
            }
            status = context_1.default.libthemis._secure_comparator_proceed_compare(this.comparatorPtr, request_ptr, request.length, reply_ptr, reply_length_ptr);
            if (status != themis_error_1.ThemisErrorCode.SCOMPARE_SEND_OUTPUT_TO_PEER &&
                status != themis_error_1.ThemisErrorCode.SUCCESS) {
                throw new themis_error_1.ThemisError(cryptosystem_name, status);
            }
            reply_length = context_1.default.libthemis.getValue(reply_length_ptr, "i32");
            return utils_1.heapGetArray(reply_ptr, reply_length);
        }
        finally {
            utils_1.heapFree(request_ptr, request.length);
            utils_1.heapFree(reply_ptr, reply_length);
        }
    }
}
exports.SecureComparator = SecureComparator;
