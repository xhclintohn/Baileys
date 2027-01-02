import { proto } from '../../WAProto/index.js';
import type { BinaryNode } from '../WABinary/index.js';
import type { GroupMetadata } from '../Types/GroupMetadata.js';
import type { WAMediaUploadFunction } from '../Types/Message.js';
export type PurpleGroupStatusContent = {
    text?: string;
    caption?: string;
    image?: Buffer;
    video?: Buffer;
    audio?: Buffer;
    sticker?: Buffer;
    mimetype?: string;
    gifPlayback?: boolean;
    ptt?: boolean;
    listName?: string;
    listEmoji?: string;
    textArgb?: number;
    backgroundArgb?: number;
};
export type PremiumStickerContent = {
    sticker: Buffer;
    isAnimated?: boolean;
    width?: number;
    height?: number;
    premium?: number;
};
export type RichMediaKind = 'image' | 'video' | 'document' | 'audio' | 'sticker';
export type RichMessageContent = {
    text?: string;
    code?: string;
    codeLanguage?: string;
    table?: string | string[][];
    tableTitle?: string;
    media?: {
        kind: RichMediaKind;
        buffer: Buffer;
        mimetype: string;
        fileName?: string;
    };
};
export type ParticipantTagOptions = {
    text?: string;
    chunkSize?: number;
    chunkDelayMs?: number;
    formatText?: (mentionJid: string) => string;
};
export type ToxicFeaturesDeps = {
    relayMessage: (jid: string, message: proto.IMessage, options: Record<string, any>) => Promise<string>;
    waUploadToServer: WAMediaUploadFunction;
    userJid?: string | (() => string | undefined);
    userLid?: string | (() => string | undefined);
    groupMetadata: (jid: string) => Promise<GroupMetadata>;
    getUSyncDevices: (jids: string[], useCache: boolean, ignoreZeroDevices: boolean) => Promise<Array<{
        jid: string;
    }>>;
    assertSessions: (jids: string[], force?: boolean) => Promise<any>;
    createParticipantNodes: (jids: string[], message: proto.IMessage) => Promise<{
        nodes: BinaryNode[];
        shouldIncludeDeviceIdentity: boolean;
    }>;
    sendNode: (node: BinaryNode) => Promise<any>;
    account?: any;
};
export declare const highlightCode: (code: string) => {
    highlightType: number;
    codeContent: string;
}[];
export declare const buildRichResponse: (content: RichMessageContent) => {
    messageType: number;
    submessages: any[];
    contextInfo: {
        forwardingScore: number;
        isForwarded: boolean;
        forwardedAiBotMessageInfo: {
            botJid: string;
        };
        forwardOrigin: number;
    };
};
export declare const patchPremiumSticker: () => void;
export declare const makeToxicFeatures: (deps: ToxicFeaturesDeps) => {
    sendPurpleGroupStatus: (jid: string, content: PurpleGroupStatusContent) => Promise<string>;
    sendPremiumSticker: (jid: string, content: PremiumStickerContent) => Promise<string>;
    sendRichMessage: (jid: string, content: RichMessageContent) => Promise<string>;
    participantTag: (jid: string, options?: ParticipantTagOptions) => Promise<string>;
};
//# sourceMappingURL=toxicFeatures.d.ts.map