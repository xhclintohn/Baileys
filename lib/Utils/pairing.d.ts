export interface PairingResult {
    sessionId: string;
    userJid: string;
    number: string;
}
export interface PairingOptions {
    authDir?: string;
    timeoutMs?: number;
    browser?: [string, string, string];
    newsletterJid?: string;
    onCode?: (code: string) => void | Promise<void>;
    onConnected?: (result: PairingResult) => void | Promise<void>;
    onError?: (error: Error) => void | Promise<void>;
}
export declare const buildSessionId: (authDir: string) => string | null;
export declare const isPairingActive: (number: string) => boolean;
export declare const startPairing: (number: string, options?: PairingOptions) => Promise<void>;
//# sourceMappingURL=pairing.d.ts.map