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
Object.defineProperty(exports, "__esModule", { value: true });
exports.ThemisError = exports.ThemisErrorCode = void 0;
/**
 * @file
 * Themis error codes and exception types.
 */
/**
 * Themis error code constants.
 *
 * Keep in sync with <themis/themis_error.h>.
 */
var ThemisErrorCode;
(function (ThemisErrorCode) {
    ThemisErrorCode[ThemisErrorCode["SUCCESS"] = 0] = "SUCCESS";
    ThemisErrorCode[ThemisErrorCode["FAIL"] = 11] = "FAIL";
    ThemisErrorCode[ThemisErrorCode["INVALID_PARAMETER"] = 12] = "INVALID_PARAMETER";
    ThemisErrorCode[ThemisErrorCode["NO_MEMORY"] = 13] = "NO_MEMORY";
    ThemisErrorCode[ThemisErrorCode["BUFFER_TOO_SMALL"] = 14] = "BUFFER_TOO_SMALL";
    ThemisErrorCode[ThemisErrorCode["DATA_CORRUPT"] = 15] = "DATA_CORRUPT";
    ThemisErrorCode[ThemisErrorCode["INVALID_SIGNATURE"] = 16] = "INVALID_SIGNATURE";
    ThemisErrorCode[ThemisErrorCode["NOT_SUPPORTED"] = 17] = "NOT_SUPPORTED";
    ThemisErrorCode[ThemisErrorCode["SSESSION_SEND_OUTPUT_TO_PEER"] = 1] = "SSESSION_SEND_OUTPUT_TO_PEER";
    ThemisErrorCode[ThemisErrorCode["SSESSION_KA_NOT_FINISHED"] = 19] = "SSESSION_KA_NOT_FINISHED";
    ThemisErrorCode[ThemisErrorCode["SSESSION_TRANSPORT_ERROR"] = 20] = "SSESSION_TRANSPORT_ERROR";
    ThemisErrorCode[ThemisErrorCode["SSESSION_GET_PUB_FOR_ID_CALLBACK_ERROR"] = 21] = "SSESSION_GET_PUB_FOR_ID_CALLBACK_ERROR";
    // Yes, the error codes overlap.
    ThemisErrorCode[ThemisErrorCode["SCOMPARE_SEND_OUTPUT_TO_PEER"] = 1] = "SCOMPARE_SEND_OUTPUT_TO_PEER";
    ThemisErrorCode[ThemisErrorCode["SCOMPARE_MATCH"] = 21] = "SCOMPARE_MATCH";
    ThemisErrorCode[ThemisErrorCode["SCOMPARE_NO_MATCH"] = 22] = "SCOMPARE_NO_MATCH";
    ThemisErrorCode[ThemisErrorCode["SCOMPARE_NOT_READY"] = 0] = "SCOMPARE_NOT_READY";
})(ThemisErrorCode = exports.ThemisErrorCode || (exports.ThemisErrorCode = {}));
class ThemisError extends Error {
    constructor(subsystem, errorCode, additional_message) {
        let message = "Themis: " + subsystem + ": ";
        if (arguments.length > 2) {
            message += arguments[2];
            for (var i = 3; i < arguments.length; i++) {
                message += ", ";
                message += arguments[i];
            }
        }
        else {
            message += ThemisError.description(errorCode, subsystem);
        }
        super(message);
        this.subsystem = subsystem;
        this.errorCode = errorCode;
    }
    static description(errorCode, subsystem) {
        // Because the error codes overlap, check specific subsystems first,
        // then go to generic error codes.
        if (subsystem === "SecureComparator") {
            switch (errorCode) {
                case ThemisErrorCode.SCOMPARE_SEND_OUTPUT_TO_PEER:
                    return "send data to peer";
                case ThemisErrorCode.SCOMPARE_MATCH:
                    return "data matches";
                case ThemisErrorCode.SCOMPARE_NO_MATCH:
                    return "data does not match";
                case ThemisErrorCode.SCOMPARE_NOT_READY:
                    return "comparator not ready";
            }
        }
        if (subsystem === "SecureSession") {
            switch (errorCode) {
                case ThemisErrorCode.SSESSION_SEND_OUTPUT_TO_PEER:
                    return "send data to peer";
                case ThemisErrorCode.SSESSION_KA_NOT_FINISHED:
                    return "key agreement not finished";
                case ThemisErrorCode.SSESSION_TRANSPORT_ERROR:
                    return "transport layer error";
                case ThemisErrorCode.SSESSION_GET_PUB_FOR_ID_CALLBACK_ERROR:
                    return "failed to get public key for ID";
            }
        }
        switch (errorCode) {
            case ThemisErrorCode.SUCCESS:
                return "success";
            case ThemisErrorCode.FAIL:
                return "failure";
            case ThemisErrorCode.INVALID_PARAMETER:
                return "invalid parameter";
            case ThemisErrorCode.NO_MEMORY:
                return "out of memory";
            case ThemisErrorCode.BUFFER_TOO_SMALL:
                return "buffer too small";
            case ThemisErrorCode.DATA_CORRUPT:
                return "corrupted data";
            case ThemisErrorCode.INVALID_SIGNATURE:
                return "invalid signature";
            case ThemisErrorCode.NOT_SUPPORTED:
                return "operation not supported";
        }
        return "unknown error: " + errorCode;
    }
}
exports.ThemisError = ThemisError;
