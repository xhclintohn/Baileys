import type { proto } from '../../WAProto/index.js';
import type { ILogger } from './logger.js';
import { type MessageIdentity } from './message-identity.js';
export interface RecentMessageKey {
    to: string;
    id: string;
}
export interface RecentMessage {
    message: proto.IMessage;
    timestamp: number;
}
export interface SessionRecreateHistory {
    [jid: string]: number;
}
export interface RetryCounter {
    [messageId: string]: number;
}
export type PendingPhoneRequest = Record<string, ReturnType<typeof setTimeout>>;
export interface RetryStatistics {
    totalRetries: number;
    successfulRetries: number;
    failedRetries: number;
    mediaRetries: number;
    sessionRecreations: number;
    phoneRequests: number;
}
export declare enum RetryReason {
    UnknownError = 0,
    SignalErrorNoSession = 1,
    SignalErrorInvalidKey = 2,
    SignalErrorInvalidKeyId = 3,
    SignalErrorInvalidMessage = 4,
    SignalErrorInvalidSignature = 5,
    SignalErrorFutureMessage = 6,
    SignalErrorBadMac = 7,
    SignalErrorInvalidSession = 8,
    SignalErrorInvalidMsgKey = 9,
    BadBroadcastEphemeralSetting = 10,
    UnknownCompanionNoPrekey = 11,
    AdvFailure = 12,
    StatusRevokeDelay = 13
}
export declare class MessageRetryManager {
    private logger;
    private recentMessagesMap;
    private messageKeyIndex;
    private sessionRecreateHistory;
    private retryCounters;
    private baseKeys;
    private pendingPhoneRequests;
    private readonly maxMsgRetryCount;
    private statistics;
    constructor(logger: ILogger, maxMsgRetryCount: number);
    addRecentMessage(to: string, id: string, message: proto.IMessage): void;
    getRecentMessage(to: string, id: string): RecentMessage | undefined;
    shouldRecreateSession(jid: string, hasSession: boolean, errorCode?: RetryReason): {
        reason: string;
        recreate: boolean;
    };
    parseRetryErrorCode(errorAttr: string | undefined): RetryReason | undefined;
    isMacError(errorCode: RetryReason | undefined): boolean;
    incrementRetryCount(messageId: string | MessageIdentity): number;
    getRetryCount(messageId: string | MessageIdentity): number;
    restoreRetryCount(messageId: string | MessageIdentity, retryCount: number): void;
    hasExceededMaxRetries(messageId: string | MessageIdentity): boolean;
    markRetrySuccess(messageId: string | MessageIdentity): void;
    markRetryFailed(messageId: string | MessageIdentity): void;
    schedulePhoneRequest(messageId: string | MessageIdentity, callback: () => void, delay?: number): void;
    cancelPendingPhoneRequest(messageId: string | MessageIdentity): void;
    clear(): void;
    saveBaseKey(addr: string, msgId: string, baseKey: Uint8Array): void;
    hasSameBaseKey(addr: string, msgId: string, baseKey: Uint8Array): boolean;
    deleteBaseKey(addr: string, msgId: string): void;
    private resolveKey;
    private keyToString;
    private removeRecentMessage;
}
//# sourceMappingURL=message-retry-manager.d.ts.map