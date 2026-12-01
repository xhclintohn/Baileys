export type OfflineDrainStatus = 'complete' | 'degraded';
export type OfflineResumeMetrics = {
    previewCount: number;
    requestedBatches: number;
    received: number;
    pending: number;
    processed: number;
    failed: number;
    terminalReceived: boolean;
    serverTerminalCount: number;
    drainMs: number;
};
export type OfflineResumeControllerDeps = {
    sendBatchRequest: (count: number) => void;
    finalize: (status: OfflineDrainStatus, metrics: OfflineResumeMetrics) => void;
    logger?: {
        info: (...args: any[]) => void;
        warn: (...args: any[]) => void;
        debug: (...args: any[]) => void;
        trace?: (...args: any[]) => void;
    };
    setTimer?: (fn: () => void, ms: number) => any;
    clearTimer?: (id: any) => void;
    now?: () => number;
    batchSize?: number;
    refillThreshold?: number;
    refillDebounceMs?: number;
    drainTimeoutMs?: number;
};
type OfflineQueue = {
    pendingCount: number;
    receivedCount: number;
    processedCount: number;
    failedCount: number;
    isIdle: () => boolean;
    waitForIdle: () => Promise<void>;
    onStanzaProcessed?: (fn: () => void) => () => void;
};
export declare function makeOfflineResumeController(deps: OfflineResumeControllerDeps): {
    attachQueue(q: OfflineQueue): void;
    begin(): void;
    handlePreview(count: number | string | undefined): void;
    noteReceived(): void;
    handleTerminal(count: number | string | undefined): void;
    isActive(): boolean;
    isFinalized(): boolean;
    metrics: () => OfflineResumeMetrics;
    dispose(): void;
};
export {};
//# sourceMappingURL=offline-resume.d.ts.map