import { Boom } from '@hapi/boom';
import { proto } from '../../WAProto/index.js';
import { learnLIDMappings, normalizeLIDMapping } from '../Signal/lid-mapping.js';
import { areJidsSameUser, isHostedLidUser, isHostedPnUser, isJidBroadcast, isJidGroup, isJidMetaAI, isJidNewsletter, isJidStatusBroadcast, isLidUser, isPnUser } from '../WABinary/index.js';
import { unpadRandomMax16 } from './generics.js';
export const getDecryptionJid = async (sender, repository) => {
    if (isLidUser(sender) || isHostedLidUser(sender)) {
        return sender;
    }
    const mapped = await repository.lidMapping.getLIDForPN(sender);
    return mapped || sender;
};
const storeMappingFromEnvelope = async (stanza, sender, repository, logger) => {
    const { senderAlt, recipientAlt } = extractAddressingContext(stanza);
    const pairs = [];
    if (senderAlt) {
        pairs.push({ lid: senderAlt, pn: sender });
    }
    const recipient = stanza.attrs.recipient;
    if (recipient && recipientAlt) {
        pairs.push({ lid: recipientAlt, pn: recipient });
    }
    if (pairs.length === 0) {
        return;
    }
    try {
        const unknown = [];
        for (const pair of pairs) {
            const normalized = normalizeLIDMapping(pair);
            if (!normalized) {
                continue;
            }
            const knownPn = await repository.lidMapping.getPNForLID(normalized.lid);
            if (knownPn !== normalized.pn) {
                unknown.push(normalized);
            }
        }
        if (unknown.length > 0) {
            await learnLIDMappings(repository, unknown);
            logger.debug({ pairs: unknown }, 'Stored LID mapping from envelope');
        }
    }
    catch (error) {
        logger.warn({ sender, pairs, error }, 'Failed to store LID mapping');
    }
};
export const NO_MESSAGE_FOUND_ERROR_TEXT = 'Message absent from node';
export const MISSING_KEYS_ERROR_TEXT = 'Key used already or never filled';
export const ACCOUNT_RESTRICTED_TEXT = 'Your account has been restricted';
export const DECRYPTION_RETRY_CONFIG = {
    maxRetries: 3,
    baseDelayMs: 100,
    sessionRecordErrors: ['No session record', 'SessionError: No session record']
};
export const NACK_REASONS = {
    SenderReachoutTimelocked: 463,
    ParsingError: 487,
    UnrecognizedStanza: 488,
    UnrecognizedStanzaClass: 489,
    UnrecognizedStanzaType: 490,
    InvalidProtobuf: 491,
    InvalidHostedCompanionStanza: 493,
    MissingMessageSecret: 495,
    SignalErrorOldCounter: 496,
    MessageDeletedOnPeer: 499,
    UnhandledError: 500,
    UnsupportedAdminRevoke: 550,
    UnsupportedLIDGroup: 551,
    DBOperationFailed: 552
};
export const SERVER_ERROR_CODES = {
    MissingTcToken: '463',
    SmaxInvalid: '479'
};
export const extractAddressingContext = (stanza) => {
    let senderAlt;
    let recipientAlt;
    const sender = stanza.attrs.participant || stanza.attrs.from;
    const recipient = stanza.attrs.recipient;
    const addressingMode = stanza.attrs.addressing_mode || (sender?.endsWith('lid') ? 'lid' : 'pn');
    const recipientIsLid = recipient ? isLidUser(recipient) || isHostedLidUser(recipient) : addressingMode === 'lid';
    if (addressingMode === 'lid') {
        senderAlt =
            stanza.attrs.participant_pn || stanza.attrs.sender_pn || (!recipient ? stanza.attrs.peer_recipient_pn : undefined);
    }
    else {
        senderAlt =
            stanza.attrs.participant_lid ||
                stanza.attrs.sender_lid ||
                (!recipient ? stanza.attrs.peer_recipient_lid : undefined);
    }
    if (recipientIsLid) {
        recipientAlt = stanza.attrs.peer_recipient_pn || stanza.attrs.recipient_pn;
    }
    else {
        recipientAlt = stanza.attrs.peer_recipient_lid || stanza.attrs.recipient_lid;
    }
    return {
        addressingMode,
        senderAlt,
        recipientAlt
    };
};
/**
 * The sending device can put message-level context beside `deviceSentMessage`.
 * Keep it on the unwrapped message so linked devices can resolve associations and message secrets.
 */
export const unwrapDeviceSentMessage = (msg) => {
    const inner = msg.deviceSentMessage?.message;
    if (!inner) {
        return msg;
    }
    const outerContext = msg.messageContextInfo;
    if (!outerContext) {
        return inner;
    }
    const innerContext = inner.messageContextInfo;
    const context = {
        ...outerContext,
        ...Object.fromEntries(Object.entries(innerContext ?? {}).filter(([, value]) => value !== null && value !== undefined))
    };
    // Protobuf decoding initializes an absent repeated field to an empty array.
    if (!innerContext?.threadId?.length && outerContext.threadId?.length) {
        context.threadId = outerContext.threadId;
    }
    inner.messageContextInfo = context;
    return inner;
};
/**
 * Decode the received node as a message.
 *
 * @note this will only parse the message, not decrypt it
 */
export function decodeMessageNode(stanza, meId, meLid) {
    let msgType;
    let chatId;
    let author;
    let fromMe = false;
    const msgId = stanza.attrs.id;
    const from = stanza.attrs.from;
    const participant = stanza.attrs.participant;
    const recipient = stanza.attrs.recipient;
    if (!msgId) {
        throw new Boom('Invalid message stanza: missing id attribute', { data: stanza });
    }
    if (!from) {
        throw new Boom('Invalid message stanza: missing from attribute', { data: stanza });
    }
    const addressingContext = extractAddressingContext(stanza);
    const isLidAddress = (jid) => Boolean(isLidUser(jid) || isHostedLidUser(jid));
    const isMe = (jid) => !isLidAddress(jid) && areJidsSameUser(jid, meId);
    const isMeLid = (jid) => isLidAddress(jid) && !!meLid && areJidsSameUser(jid, meLid);
    if (isPnUser(from) || isLidUser(from) || isHostedLidUser(from) || isHostedPnUser(from)) {
        if (recipient && !isJidMetaAI(recipient)) {
            if (!isMe(from) && !isMeLid(from)) {
                throw new Boom('receipient present, but msg not from me', { data: stanza });
            }
            if (isMe(from) || isMeLid(from)) {
                fromMe = true;
            }
            chatId = recipient;
        }
        else {
            // Peer-routed self stanzas (history sync, app-state sync, etc.) arrive
            // with `from` set to our own device but no `recipient` attribute —
            // still mark as fromMe so self-only protocolMessage handlers run.
            if (isMe(from) || isMeLid(from)) {
                fromMe = true;
            }
            chatId = from;
        }
        msgType = 'chat';
        author = from;
    }
    else if (isJidGroup(from)) {
        if (!participant) {
            throw new Boom('No participant in group message');
        }
        if (isMe(participant) || isMeLid(participant)) {
            fromMe = true;
        }
        msgType = 'group';
        author = participant;
        chatId = from;
    }
    else if (isJidBroadcast(from)) {
        if (!participant) {
            throw new Boom('No participant in group message');
        }
        const isParticipantMe = isMe(participant);
        if (isJidStatusBroadcast(from)) {
            msgType = isParticipantMe ? 'direct_peer_status' : 'other_status';
        }
        else {
            msgType = isParticipantMe ? 'peer_broadcast' : 'other_broadcast';
        }
        fromMe = isParticipantMe;
        chatId = from;
        author = participant;
    }
    else if (isJidNewsletter(from)) {
        msgType = 'newsletter';
        chatId = from;
        author = from;
        if (isMe(from) || isMeLid(from)) {
            fromMe = true;
        }
    }
    else {
        throw new Boom('Unknown message type', { data: stanza });
    }
    const pushname = stanza?.attrs?.notify;
    const key = {
        remoteJid: chatId,
        remoteJidAlt: !isJidGroup(chatId) && !isJidBroadcast(chatId)
            ? fromMe && recipient && chatId === recipient
                ? addressingContext.recipientAlt || addressingContext.senderAlt
                : addressingContext.senderAlt
            : undefined,
        remoteJidUsername: !isJidGroup(chatId) && !isJidBroadcast(chatId)
            ? fromMe
                ? stanza.attrs.peer_recipient_username || stanza.attrs.recipient_username
                : stanza.attrs.username || stanza.attrs.peer_recipient_username || stanza.attrs.recipient_username
            : undefined,
        fromMe,
        id: msgId,
        participant,
        participantAlt: isJidGroup(chatId) ? addressingContext.senderAlt : undefined,
        participantUsername: stanza.attrs.participant
            ? stanza.attrs.participant_username ||
                (isJidStatusBroadcast(chatId) && !fromMe ? stanza.attrs.username : undefined)
            : undefined,
        addressingMode: addressingContext.addressingMode,
        ...(msgType === 'newsletter' && stanza.attrs.server_id ? { server_id: stanza.attrs.server_id } : {})
    };
    const fullMessage = {
        key,
        category: stanza.attrs.category,
        messageTimestamp: +stanza.attrs.t,
        pushName: pushname,
        broadcast: isJidBroadcast(from)
    };
    if (key.fromMe) {
        fullMessage.status = proto.WebMessageInfo.Status.SERVER_ACK;
    }
    return {
        fullMessage,
        author,
        sender: msgType === 'chat' ? author : chatId
    };
}
export const decryptMessageNode = (stanza, meId, meLid, repository, logger) => {
    const { fullMessage, author, sender } = decodeMessageNode(stanza, meId, meLid);
    return {
        fullMessage,
        category: stanza.attrs.category,
        author,
        async decrypt() {
            let decryptables = 0;
            if (Array.isArray(stanza.content)) {
                for (const { tag, attrs, content } of stanza.content) {
                    if (tag === 'verified_name' && content instanceof Uint8Array) {
                        const cert = proto.VerifiedNameCertificate.decode(content);
                        const details = proto.VerifiedNameCertificate.Details.decode(cert.details);
                        fullMessage.verifiedBizName = details.verifiedName;
                    }
                    if (tag === 'unavailable' && attrs.type === 'view_once') {
                        fullMessage.key.isViewOnce = true;
                    }
                    if (attrs.count && tag === 'enc') {
                        fullMessage.retryCount = Number(attrs.count);
                    }
                    if (tag !== 'enc' && tag !== 'plaintext') {
                        continue;
                    }
                    if (!(content instanceof Uint8Array)) {
                        continue;
                    }
                    decryptables += 1;
                    let msgBuffer;
                    const decryptionJid = await getDecryptionJid(author, repository);
                    if (tag !== 'plaintext') {
                        await storeMappingFromEnvelope(stanza, author, repository, logger);
                    }
                    try {
                        const e2eType = tag === 'plaintext' ? 'plaintext' : attrs.type;
                        switch (e2eType) {
                            case 'skmsg':
                                msgBuffer = await repository.decryptGroupMessage({
                                    group: sender,
                                    authorJid: author,
                                    msg: content
                                });
                                break;
                            case 'pkmsg':
                            case 'msg':
                                try {
                                    msgBuffer = await repository.decryptMessage({
                                        jid: decryptionJid,
                                        type: e2eType,
                                        ciphertext: content
                                    });
                                }
                                catch (err) {
                                    const pn = isSessionRecordError(err) && (isLidUser(decryptionJid) || isHostedLidUser(decryptionJid))
                                        ? await repository.lidMapping.getPNForLID(decryptionJid).catch(() => undefined)
                                        : undefined;
                                    if (!pn) {
                                        throw err;
                                    }
                                    await repository.migrateSession(pn, decryptionJid);
                                    msgBuffer = await repository.decryptMessage({
                                        jid: decryptionJid,
                                        type: e2eType,
                                        ciphertext: content
                                    });
                                }
                                break;
                            case 'plaintext':
                                msgBuffer = content;
                                break;
                            default:
                                throw new Error(`Unknown e2e type: ${e2eType}`);
                        }
                        let msg = proto.Message.decode(e2eType !== 'plaintext' ? unpadRandomMax16(msgBuffer) : msgBuffer);
                        msg = unwrapDeviceSentMessage(msg);
                        if (msg.senderKeyDistributionMessage) {
                            try {
                                await repository.processSenderKeyDistributionMessage({
                                    authorJid: author,
                                    item: msg.senderKeyDistributionMessage
                                });
                            }
                            catch (err) {
                                logger.error({ key: fullMessage.key, err }, 'failed to process sender key distribution message');
                            }
                        }
                        if (fullMessage.message) {
                            Object.assign(fullMessage.message, msg);
                        }
                        else {
                            fullMessage.message = msg;
                        }
                    }
                    catch (err) {
                        const errorContext = {
                            key: fullMessage.key,
                            err,
                            messageType: tag === 'plaintext' ? 'plaintext' : attrs.type,
                            sender,
                            author,
                            isSessionRecordError: isSessionRecordError(err)
                        };
                        logger.error(errorContext, 'failed to decrypt message');
                        fullMessage.messageStubType = proto.WebMessageInfo.StubType.CIPHERTEXT;
                        fullMessage.messageStubParameters = [err.message.toString()];
                    }
                }
            }
            if (!decryptables && !fullMessage.key?.isViewOnce) {
                fullMessage.messageStubType = proto.WebMessageInfo.StubType.CIPHERTEXT;
                fullMessage.messageStubParameters = [NO_MESSAGE_FOUND_ERROR_TEXT];
            }
        }
    };
};
function isSessionRecordError(error) {
    const errorMessage = error?.message || error?.toString() || '';
    return DECRYPTION_RETRY_CONFIG.sessionRecordErrors.some(errorPattern => errorMessage.includes(errorPattern));
}
//# sourceMappingURL=decode-wa-message.js.map