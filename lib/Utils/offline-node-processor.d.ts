import type { BinaryNode } from '../WABinary/index.js';
export type MessageType = 'message' | 'call' | 'receipt' | 'notification' | 'status';
export type OfflineNodeProcessorDeps = {
    isWsOpen?: () => boolean;
    onUnexpectedError?: (error: Error, msg: string) => void;
    yieldToEventLoop?: () => Promise<void>;
};
export type OfflineStanzaInfo = {
    type: MessageType;
    pending: number;
    processed: number;
    failed: number;
};
export declare function makeOfflineNodeProcessor(nodeProcessorMap: Map<MessageType, (node: BinaryNode) => Promise<void>>, deps?: OfflineNodeProcessorDeps, batchSize?: number): {
    enqueue(type: MessageType, node: BinaryNode): void;
    readonly pendingCount: number;
    readonly processedCount: number;
    readonly failedCount: number;
    readonly receivedCount: number;
    isIdle: () => boolean;
    waitForIdle(): Promise<void>;
    onStanzaProcessed(fn: (info: OfflineStanzaInfo) => void): () => boolean;
    dispose(): void;
};
//# sourceMappingURL=offline-node-processor.d.ts.map