export declare const HISTORY_CHUNK_STATE: Readonly<{
    readonly RECEIVED: "received";
    readonly DOWNLOADED: "downloaded";
    readonly DECODED: "decoded";
    readonly APPLIED: "applied";
    readonly COMPLETION_RECEIPT_SENT: "completion_receipt_sent";
    readonly RETRY_PENDING: "retry_pending";
    readonly FAILED: "failed";
}>;
export type HistoryChunkState = (typeof HISTORY_CHUNK_STATE)[keyof typeof HISTORY_CHUNK_STATE];
type HistoryChunkRecord = {
    id: string;
    msgKey: any;
    syncType: any;
    chunkOrder: number;
    progress: any;
    peerDataRequestSessionId: any;
    notification: any;
    state: HistoryChunkState;
    attempts: number;
    updatedAt: number;
    messageTimestamp?: any;
    lastError?: string;
    _decoded?: any;
    _done?: Promise<any>;
    _resolveDone?: (value: any) => void;
    [key: string]: any;
};
export declare function makeHistoryChunkQueue(deps: any): {
    HISTORY_CHUNK_STATE: Readonly<{
        readonly RECEIVED: "received";
        readonly DOWNLOADED: "downloaded";
        readonly DECODED: "decoded";
        readonly APPLIED: "applied";
        readonly COMPLETION_RECEIPT_SENT: "completion_receipt_sent";
        readonly RETRY_PENDING: "retry_pending";
        readonly FAILED: "failed";
    }>;
    enqueue(notification: any, msgKey: any, extra?: Record<string, any>): Promise<any>;
    getRecord(id: string): HistoryChunkRecord | undefined;
    readonly size: number;
    lastAppliedOrderFor(syncType: any): number | undefined;
    drain(): Promise<void>;
    dispose(): void;
};
export {};
//# sourceMappingURL=history-chunk-queue.d.ts.map