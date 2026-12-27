import { proto } from '../../WAProto/index.js';
import type { AuthenticationCreds, BaileysEventEmitter, CacheStore, Chat, SignalKeyStoreWithTransaction, SignalRepositoryWithLIDStore, SocketConfig, WAMessage, WAMessageKey } from '../Types/index.js';
import type { ILogger } from './logger.js';
type ProcessMessageContext = {
    shouldProcessHistoryMsg: boolean;
    placeholderResendCache?: CacheStore;
    creds: AuthenticationCreds;
    keyStore: SignalKeyStoreWithTransaction;
    ev: BaileysEventEmitter;
    logger?: ILogger;
    options: RequestInit;
    signalRepository: SignalRepositoryWithLIDStore;
    getMessage: SocketConfig['getMessage'];
    enqueueHistoryChunk?: (notification: proto.Message.IHistorySyncNotification, msgKey: WAMessageKey, messageTimestamp?: any) => Promise<void> | void;
};
export declare function storeTcTokensFromHistorySync(chats: Chat[], signalRepository: SignalRepositoryWithLIDStore, keyStore: SignalKeyStoreWithTransaction, logger?: ILogger): Promise<void>;
export declare const cleanMessage: (message: WAMessage, meId: string, meLid: string) => void;
export declare const isRealMessage: (message: WAMessage) => boolean;
export declare const shouldIncrementChatUnread: (message: WAMessage) => boolean;
export declare const getChatId: ({ remoteJid, participant, fromMe }: WAMessageKey) => string;
type PollContext = {
    pollCreatorJid: string;
    pollMsgId: string;
    pollEncKey: Uint8Array;
    voterJid: string;
};
type EventContext = {
    eventCreatorJid: string;
    eventMsgId: string;
    eventEncKey: Uint8Array;
    responderJid: string;
};
export declare function decryptPollVote({ encPayload, encIv }: proto.Message.IPollEncValue, { pollCreatorJid, pollMsgId, pollEncKey, voterJid }: PollContext): proto.Message.PollVoteMessage;
export declare function encryptPollVote({ selectedOptions }: {
    selectedOptions: Uint8Array[];
}, { pollCreatorJid, pollMsgId, pollEncKey, voterJid }: PollContext): proto.Message.IPollEncValue;
export declare function buildPollAddOptionMessage(key: WAMessageKey, optionName: string, messageSecret: Uint8Array, originalSender: string, addonSender: string): proto.IMessage;
export declare function decryptPollAddOptionMessage({ encPayload, encIv }: proto.Message.ISecretEncryptedMessage, { pollCreatorJid, pollMsgId, pollEncKey, addonSenderJid }: {
    pollCreatorJid: string;
    pollMsgId: string;
    pollEncKey: Uint8Array;
    addonSenderJid: string;
}): proto.Message;
export declare function decryptEventResponse({ encPayload, encIv }: proto.Message.IPollEncValue, { eventCreatorJid, eventMsgId, eventEncKey, responderJid }: EventContext): proto.Message.EventResponseMessage;
export declare function encryptEventResponse({ response, extraGuestCount }: {
    response: 'going' | 'notGoing' | 'maybe';
    extraGuestCount?: number;
}, { eventCreatorJid, eventMsgId, eventEncKey, responderJid }: EventContext): proto.Message.IPollEncValue;
export declare function buildEventResponseMessage(key: WAMessageKey, response: 'going' | 'notGoing' | 'maybe', messageSecret: Uint8Array, originalSender: string, addonSender: string, extraGuestCount?: number): proto.IMessage;
declare const processMessage: (message: WAMessage, { shouldProcessHistoryMsg, placeholderResendCache, ev, creds, signalRepository, keyStore, logger, options, getMessage, enqueueHistoryChunk }: ProcessMessageContext) => Promise<void>;
export default processMessage;
//# sourceMappingURL=process-message.d.ts.map