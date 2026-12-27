import type { LIDMapping, SignalKeyStoreWithTransaction } from '../Types/index.js';
import type { ILogger } from '../Utils/logger.js';
export type NormalizedLIDMapping = {
    lid: string;
    pn: string;
    lidUser: string;
    pnUser: string;
    hosted: boolean;
};
export declare const normalizeLIDMapping: (pair: LIDMapping) => NormalizedLIDMapping | undefined;
export type LIDMappingLearner = {
    lidMapping: LIDMappingStore;
    migrateSession: (fromJid: string, toJid: string) => Promise<unknown>;
    learnLIDMappings?: (pairs: LIDMapping[], options?: {
        emit?: boolean;
    }) => Promise<LIDMapping[]>;
};
export declare const learnLIDMappings: (repository: LIDMappingLearner, pairs: LIDMapping[], options?: {
    emit?: boolean;
}) => Promise<LIDMapping[]>;
export declare class LIDMappingStore {
    private readonly mappingCache;
    private readonly keys;
    private readonly logger;
    private onMappingsStored?;
    private onMappingUpdate?;
    onBeforeStore?: (mappings: NormalizedLIDMapping[]) => Promise<void>;
    private pnToLIDFunc?;
    private readonly inflightLIDLookups;
    private readonly inflightPNLookups;
    constructor(keys: SignalKeyStoreWithTransaction, logger: ILogger, pnToLIDFunc?: (jids: string[]) => Promise<LIDMapping[] | undefined>, onMappingUpdate?: (mapping: LIDMapping) => void);
    setOnMappingsStored(handler: ((mappings: LIDMapping[]) => void) | undefined): void;
    setOnBeforeStore(handler: ((mappings: NormalizedLIDMapping[]) => Promise<void>) | undefined): void;
    storeLIDPNMappings(pairs: LIDMapping[], options?: {
        emit?: boolean;
        skipBeforeStore?: boolean;
    }): Promise<LIDMapping[]>;
    getLIDForPN(pn: string, options?: boolean | {
        useUSync?: boolean;
    }): Promise<string | null>;
    getLIDsForPNs(pns: string[], options?: boolean | {
        useUSync?: boolean;
    }): Promise<LIDMapping[] | null>;
    private _getLIDsForPNsImpl;
    getPNForLID(lid: string): Promise<string | null>;
    getPNsForLIDs(lids: string[]): Promise<LIDMapping[] | null>;
    private _getPNsForLIDsImpl;
    close(): void;
}
//# sourceMappingURL=lid-mapping.d.ts.map