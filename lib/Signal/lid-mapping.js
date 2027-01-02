import { LRUCache } from 'lru-cache';
import { isHostedLidUser, isHostedPnUser, isLidUser, isPnUser, jidDecode, jidNormalizedUser, WAJIDDomains } from '../WABinary/index.js';
export const normalizeLIDMapping = (pair) => {
    const sides = [pair.lid, pair.pn];
    const lidJid = sides.find(jid => isLidUser(jid) || isHostedLidUser(jid));
    const pnJid = sides.find(jid => isPnUser(jid) || isHostedPnUser(jid));
    if (!lidJid || !pnJid) {
        return undefined;
    }
    const hosted = !!isHostedLidUser(lidJid);
    if (hosted !== !!isHostedPnUser(pnJid)) {
        return undefined;
    }
    const lidUser = jidDecode(lidJid)?.user;
    const pnUser = jidDecode(pnJid)?.user;
    if (!lidUser || !pnUser) {
        return undefined;
    }
    return {
        lid: `${lidUser}@${hosted ? 'hosted.lid' : 'lid'}`,
        pn: `${pnUser}@${hosted ? 'hosted' : 's.whatsapp.net'}`,
        lidUser,
        pnUser,
        hosted
    };
};
export const learnLIDMappings = async (repository, pairs, options) => {
    if (repository.learnLIDMappings) {
        return repository.learnLIDMappings(pairs, options);
    }
    const learned = [];
    for (const pair of pairs) {
        const normalized = normalizeLIDMapping(pair);
        if (!normalized) {
            continue;
        }
        try {
            await repository.migrateSession(normalized.pn, normalized.lid);
            learned.push(...(await repository.lidMapping.storeLIDPNMappings([normalized], options)));
        }
        catch {
            continue;
        }
    }
    return learned;
};
export class LIDMappingStore {
    constructor(keys, logger, pnToLIDFunc, onMappingUpdate) {
        this.mappingCache = new LRUCache({
            ttl: 3 * 24 * 60 * 60 * 1000, // 7 days
            ttlAutopurge: true,
            updateAgeOnGet: true
        });
        this.inflightLIDLookups = new Map();
        this.inflightPNLookups = new Map();
        this.keys = keys;
        this.pnToLIDFunc = pnToLIDFunc;
        this.onMappingUpdate = onMappingUpdate;
        this.logger = logger;
    }
    setOnMappingsStored(handler) {
        this.onMappingsStored = handler;
    }
    setOnBeforeStore(handler) {
        this.onBeforeStore = handler;
    }
    async storeLIDPNMappings(pairs, options) {
        if (pairs.length === 0)
            return [];
        const validatedPairs = [];
        for (const pair of pairs) {
            const normalized = normalizeLIDMapping(pair);
            if (!normalized) {
                this.logger.warn(`Invalid LID-PN mapping: ${pair.lid}, ${pair.pn}`);
                continue;
            }
            if (this.mappingCache.get(`pn:${normalized.pnUser}`) === normalized.lidUser &&
                this.mappingCache.get(`lid:${normalized.lidUser}`) === normalized.pnUser) {
                continue;
            }
            validatedPairs.push(normalized);
        }
        if (validatedPairs.length === 0)
            return [];
        const byPn = new Map();
        for (const pair of validatedPairs) {
            for (const [otherPn, other] of byPn) {
                if (other.lidUser === pair.lidUser && otherPn !== pair.pnUser)
                    byPn.delete(otherPn);
            }
            byPn.set(pair.pnUser, pair);
        }
        const finalPairs = [...byPn.values()];
        if (finalPairs.length === 0)
            return [];
        if (!options?.skipBeforeStore && this.onBeforeStore) {
            await this.onBeforeStore(finalPairs);
        }
        const readKeys = new Set();
        for (const { pnUser, lidUser } of finalPairs) {
            readKeys.add(pnUser);
            readKeys.add(`${lidUser}_reverse`);
        }
        const stored = await this.keys.get('lid-mapping', [...readKeys]);
        const pairMap = {};
        const deletions = new Map();
        const cacheEvictions = new Set();
        for (const { pnUser, lidUser } of finalPairs) {
            const staleLidUsers = new Set([this.mappingCache.get(`pn:${pnUser}`), stored[pnUser]].filter((user) => !!user && user !== lidUser));
            const stalePnUsers = new Set([this.mappingCache.get(`lid:${lidUser}`), stored[`${lidUser}_reverse`]].filter((user) => !!user && user !== pnUser));
            if (stored[pnUser] === lidUser && staleLidUsers.size === 0 && stalePnUsers.size === 0) {
                this.logger.debug({ pnUser, lidUser }, 'LID mapping already exists, skipping');
                continue;
            }
            pairMap[pnUser] = lidUser;
            for (const staleLidUser of staleLidUsers) {
                deletions.set(`${staleLidUser}_reverse`, pnUser);
                cacheEvictions.add(`lid:${staleLidUser}`);
            }
            for (const stalePnUser of stalePnUsers) {
                deletions.set(stalePnUser, lidUser);
                cacheEvictions.add(`pn:${stalePnUser}`);
            }
        }
        if (Object.keys(pairMap).length === 0) {
            for (const { pnUser, lidUser } of finalPairs) {
                this.mappingCache.set(`pn:${pnUser}`, lidUser);
                this.mappingCache.set(`lid:${lidUser}`, pnUser);
            }
            return [];
        }
        if (deletions.size > 0) {
            const verify = await this.keys.get('lid-mapping', [...deletions.keys()]);
            for (const [key, expected] of [...deletions]) {
                if (verify[key] !== expected)
                    deletions.delete(key);
            }
        }
        this.logger.trace({ pairMap }, `Storing ${Object.keys(pairMap).length} pn mappings`);
        const batchData = {};
        for (const key of deletions.keys()) {
            if (!(key in pairMap) && !Object.values(pairMap).some(lidUser => `${lidUser}_reverse` === key)) {
                batchData[key] = null;
            }
        }
        for (const [pnUser, lidUser] of Object.entries(pairMap)) {
            batchData[pnUser] = lidUser;
            batchData[`${lidUser}_reverse`] = pnUser;
        }
        await this.keys.transaction(async () => {
            await this.keys.set({ 'lid-mapping': batchData });
        }, 'lid-mapping');
        for (const key of cacheEvictions) {
            this.mappingCache.delete(key);
        }
        for (const [pnUser, lidUser] of Object.entries(pairMap)) {
            this.mappingCache.set(`pn:${pnUser}`, lidUser);
            this.mappingCache.set(`lid:${lidUser}`, pnUser);
        }
        const storedMappings = finalPairs
            .filter(({ pnUser, lidUser }) => pairMap[pnUser] === lidUser)
            .map(({ lid, pn }) => ({ lid, pn }));
        if (options?.emit !== false && storedMappings.length > 0) {
            try {
                this.onMappingsStored?.(storedMappings);
            }
            catch (error) {
                this.logger.warn({ error }, 'lid-mapping.update handler failed');
            }
            if (this.onMappingUpdate) {
                for (const mapping of storedMappings) {
                    try {
                        this.onMappingUpdate(mapping);
                    }
                    catch (err) {
                        this.logger.error({ err }, 'LID mapping listener failed');
                    }
                }
            }
        }
        return storedMappings;
    }
    async getLIDForPN(pn, options) {
        return (await this.getLIDsForPNs([pn], options))?.[0]?.lid || null;
    }
    async getLIDsForPNs(pns, options) {
        const useUSync = typeof options === 'boolean' ? options : options?.useUSync !== false;
        if (pns.length === 0)
            return null;
        const sortedPns = [...new Set(pns)].sort();
        const cacheKey = `${useUSync ? 'usync' : 'local'}:${sortedPns.join(',')}`;
        const inflight = this.inflightLIDLookups.get(cacheKey);
        if (inflight) {
            this.logger.trace(`Coalescing getLIDsForPNs request for ${sortedPns.length} PNs`);
            return inflight;
        }
        const promise = this._getLIDsForPNsImpl(pns, useUSync);
        this.inflightLIDLookups.set(cacheKey, promise);
        try {
            return await promise;
        }
        finally {
            this.inflightLIDLookups.delete(cacheKey);
        }
    }
    async _getLIDsForPNsImpl(pns, useUSync = true) {
        const usyncFetch = {};
        const successfulPairs = {};
        const pending = [];
        const addResolvedPair = (pn, decoded, lidUser) => {
            const normalizedLidUser = lidUser.toString();
            if (!normalizedLidUser) {
                this.logger.warn(`Invalid or empty LID user for PN ${pn}: lidUser = "${lidUser}"`);
                return false;
            }
            const pnDevice = decoded.device !== undefined ? decoded.device : 0;
            const deviceSpecificLid = `${normalizedLidUser}${!!pnDevice ? `:${pnDevice}` : ``}@${decoded.server === 'hosted' ? 'hosted.lid' : 'lid'}`;
            this.logger.trace(`getLIDForPN: ${pn} → ${deviceSpecificLid} (user mapping with device ${pnDevice})`);
            successfulPairs[pn] = { lid: deviceSpecificLid, pn };
            return true;
        };
        for (const pn of pns) {
            if (!isPnUser(pn) && !isHostedPnUser(pn))
                continue;
            const decoded = jidDecode(pn);
            if (!decoded)
                continue;
            const pnUser = decoded.user;
            const cached = this.mappingCache.get(`pn:${pnUser}`);
            if (cached && typeof cached === 'string') {
                if (!addResolvedPair(pn, decoded, cached)) {
                    this.logger.warn(`Invalid entry for ${pn} (pair not resolved)`);
                    continue;
                }
                continue;
            }
            pending.push({ pn, pnUser, decoded });
        }
        if (pending.length) {
            const pnUsers = [...new Set(pending.map(item => item.pnUser))];
            const stored = await this.keys.get('lid-mapping', pnUsers);
            for (const pnUser of pnUsers) {
                const lidUser = stored[pnUser];
                if (lidUser && typeof lidUser === 'string') {
                    this.mappingCache.set(`pn:${pnUser}`, lidUser);
                    this.mappingCache.set(`lid:${lidUser}`, pnUser);
                }
            }
            for (const { pn, pnUser, decoded } of pending) {
                const cached = this.mappingCache.get(`pn:${pnUser}`);
                if (cached && typeof cached === 'string') {
                    if (!addResolvedPair(pn, decoded, cached)) {
                        this.logger.warn(`Invalid entry for ${pn} (pair not resolved)`);
                        continue;
                    }
                }
                else {
                    this.logger.trace(`No LID mapping found for PN user ${pnUser}; batch getting from USync`);
                    const device = decoded.device || 0;
                    let normalizedPn = jidNormalizedUser(pn);
                    if (isHostedPnUser(normalizedPn)) {
                        normalizedPn = `${pnUser}@s.whatsapp.net`;
                    }
                    if (!usyncFetch[normalizedPn]) {
                        usyncFetch[normalizedPn] = [device];
                    }
                    else {
                        usyncFetch[normalizedPn]?.push(device);
                    }
                }
            }
        }
        if (useUSync && Object.keys(usyncFetch).length > 0) {
            const result = await this.pnToLIDFunc?.(Object.keys(usyncFetch)); // this function already adds LIDs to mapping
            if (result && result.length > 0) {
                await this.storeLIDPNMappings(result);
                for (const pair of result) {
                    const normalized = normalizeLIDMapping(pair);
                    if (!normalized)
                        continue;
                    const { pnUser, lidUser } = normalized;
                    const fetchKey = Object.keys(usyncFetch).find(key => jidDecode(key)?.user === pnUser);
                    if (!fetchKey)
                        continue;
                    for (const device of usyncFetch[fetchKey]) {
                        const deviceSpecificLid = `${lidUser}${!!device ? `:${device}` : ``}@${device === 99 ? 'hosted.lid' : 'lid'}`;
                        this.logger.trace(`getLIDForPN: USYNC success for ${normalized.pn} → ${deviceSpecificLid} (user mapping with device ${device})`);
                        const deviceSpecificPn = `${pnUser}${!!device ? `:${device}` : ``}@${device === 99 ? 'hosted' : 's.whatsapp.net'}`;
                        successfulPairs[deviceSpecificPn] = { lid: deviceSpecificLid, pn: deviceSpecificPn };
                    }
                }
            }
            else {
                this.logger.warn('USync fetch yielded no results for pending PNs');
            }
        }
        return Object.values(successfulPairs).length > 0 ? Object.values(successfulPairs) : null;
    }
    async getPNForLID(lid) {
        return (await this.getPNsForLIDs([lid]))?.[0]?.pn || null;
    }
    async getPNsForLIDs(lids) {
        if (lids.length === 0)
            return null;
        const sortedLids = [...new Set(lids)].sort();
        const cacheKey = sortedLids.join(',');
        const inflight = this.inflightPNLookups.get(cacheKey);
        if (inflight) {
            this.logger.trace(`Coalescing getPNsForLIDs request for ${sortedLids.length} LIDs`);
            return inflight;
        }
        const promise = this._getPNsForLIDsImpl(lids);
        this.inflightPNLookups.set(cacheKey, promise);
        try {
            return await promise;
        }
        finally {
            this.inflightPNLookups.delete(cacheKey);
        }
    }
    async _getPNsForLIDsImpl(lids) {
        const successfulPairs = {};
        const pending = [];
        const addResolvedPair = (lid, decoded, pnUser) => {
            if (!pnUser || typeof pnUser !== 'string') {
                return false;
            }
            const lidDevice = decoded.device !== undefined ? decoded.device : 0;
            const pnJid = `${pnUser}${lidDevice ? `:${lidDevice}` : ''}@${decoded.domainType === WAJIDDomains.HOSTED_LID ? 'hosted' : 's.whatsapp.net'}`;
            this.logger.trace(`Found reverse mapping: ${lid} → ${pnJid}`);
            successfulPairs[lid] = { lid, pn: pnJid };
            return true;
        };
        for (const lid of lids) {
            if (!isLidUser(lid) && !isHostedLidUser(lid))
                continue;
            const decoded = jidDecode(lid);
            if (!decoded)
                continue;
            const lidUser = decoded.user;
            const cached = this.mappingCache.get(`lid:${lidUser}`);
            if (cached && typeof cached === 'string') {
                addResolvedPair(lid, decoded, cached);
                continue;
            }
            pending.push({ lid, lidUser, decoded });
        }
        if (pending.length) {
            const reverseKeys = [...new Set(pending.map(item => `${item.lidUser}_reverse`))];
            const stored = await this.keys.get('lid-mapping', reverseKeys);
            for (const { lid, lidUser, decoded } of pending) {
                let pnUser = this.mappingCache.get(`lid:${lidUser}`);
                if (!pnUser || typeof pnUser !== 'string') {
                    pnUser = stored[`${lidUser}_reverse`];
                    if (pnUser && typeof pnUser === 'string') {
                        this.mappingCache.set(`lid:${lidUser}`, pnUser);
                        this.mappingCache.set(`pn:${pnUser}`, lidUser);
                    }
                }
                if (pnUser && typeof pnUser === 'string') {
                    addResolvedPair(lid, decoded, pnUser);
                }
                else {
                    this.logger.trace(`No reverse mapping found for LID user: ${lidUser}`);
                }
            }
        }
        return Object.values(successfulPairs).length ? Object.values(successfulPairs) : null;
    }
    close() {
        this.mappingCache.clear();
    }
}
//# sourceMappingURL=lid-mapping.js.map