import { proto } from '../../WAProto/index.js';
import type { WAMessage, WAMessageContent } from '../Types/index.js';
import type { WASocket } from '../index.js';
export type ViewOnceMediaType = 'image' | 'video' | 'audio' | 'ptv';
export type ViewOnceMediaMessage = proto.Message.IImageMessage | proto.Message.IVideoMessage | proto.Message.IAudioMessage | proto.Message.IVideoMessage;
export interface ViewOnceMediaInfo {
    type: ViewOnceMediaType;
    media: ViewOnceMediaMessage;
}
export interface ViewOnceResult {
    key: WAMessage['key'];
    chatJid: string;
    sender: string;
    type: ViewOnceMediaType;
    buffer: Buffer;
    mimetype?: string;
    caption?: string;
    message: WAMessage;
    via: 'direct' | 'sender-copy';
}
export interface ViewOnceHandlerOptions {
    onViewOnce: (result: ViewOnceResult) => void | Promise<void>;
    onError?: (error: Error, message: WAMessage) => void | Promise<void>;
    senderCopyWindowMs?: number;
    senderCopyWaitMs?: number;
    senderCopyCacheMs?: number;
    includeOwn?: boolean;
}
export interface CachedSenderCopy {
    message: WAMessage;
    type: ViewOnceMediaType;
    ts: number;
    buffer?: Buffer;
}
export interface ViewOnceHandler {
    stop: () => void;
    getSenderCopy: (senderJid: string, type?: ViewOnceMediaType) => CachedSenderCopy | null;
    downloadSenderCopy: (senderJid: string, type?: ViewOnceMediaType) => Promise<{
        buffer: Buffer;
        type: ViewOnceMediaType;
        mimetype?: string;
        message: WAMessage;
    } | null>;
}
export declare const getViewOnceMedia: (content: WAMessageContent | null | undefined) => ViewOnceMediaInfo | null;
export declare const downloadViewOnceMessage: (sock: WASocket, message: WAMessage) => Promise<Buffer | null>;
export declare const handleViewOnce: (sock: WASocket, options: ViewOnceHandlerOptions) => ViewOnceHandler;
//# sourceMappingURL=view-once.d.ts.map