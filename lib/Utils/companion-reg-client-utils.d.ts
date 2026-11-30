import type { AuthenticationCreds, WABrowserDescription } from '../Types/index.js';
import type { BinaryNode } from '../WABinary/index.js';
import type { ILogger } from './logger.js';
export declare enum CompanionWebClientType {
    UNKNOWN = 0,
    CHROME = 1,
    EDGE = 2,
    FIREFOX = 3,
    IE = 4,
    OPERA = 5,
    SAFARI = 6,
    ELECTRON = 7,
    UWP = 8,
    OTHER_WEB_CLIENT = 9
}
export type PairingCodePlatform = {
    id: string;
    display: string;
};
export declare const getCompanionWebClientType: ([os, browserName]: WABrowserDescription) => CompanionWebClientType;
export declare const getCompanionPlatformId: (browser: WABrowserDescription) => string;
export declare const getPairingCodePlatform: ([os, browserName]: WABrowserDescription) => PairingCodePlatform;
export declare const buildPairingQRData: (ref: string, noiseKeyB64: string, identityKeyB64: string, advB64: string, browser: WABrowserDescription) => string;
export type PairingQRRenderer = {
    next(): boolean;
    refresh(): boolean;
};
export declare const makePairingQRRenderer: (refs: string[], render: (ref: string) => void) => PairingQRRenderer;
export type CompanionRegRefreshContext = {
    creds: AuthenticationCreds;
    emitCredsUpdate: (update: Partial<AuthenticationCreds>) => void;
    refreshQR: () => void;
    logger: ILogger;
};
export type CompanionRegRefreshOutcome = 'rotated' | 'ignored_malformed' | 'ignored_registered';
export declare const handleCompanionRegRefresh: (node: BinaryNode, { creds, emitCredsUpdate, refreshQR, logger }: CompanionRegRefreshContext) => CompanionRegRefreshOutcome;
//# sourceMappingURL=companion-reg-client-utils.d.ts.map