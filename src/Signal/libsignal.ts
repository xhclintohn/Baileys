import { AsyncLocalStorage } from 'async_hooks'
// @ts-ignore
import * as libsignal from 'libsignal'
// @ts-ignore
import { PreKeyWhisperMessage } from 'libsignal/src/protobufs'
import { LRUCache } from 'lru-cache'
import type { LIDMapping, SignalAuthState, SignalKeyStoreWithTransaction } from '../Types'
import type { SignalRepositoryWithLIDStore } from '../Types/Signal'
import { generateSignalPubKey } from '../Utils'
import type { ILogger } from '../Utils/logger'
import { jidDecode, transferDevice, WAJIDDomains } from '../WABinary'
import type { SenderKeyStore } from './Group/group_cipher'
import { SenderKeyName } from './Group/sender-key-name'
import { SenderKeyRecord } from './Group/sender-key-record'
import { GroupCipher, GroupSessionBuilder, SenderKeyDistributionMessage } from './Group'
import { makeKeyedMutex } from '../Utils/make-mutex'
import { LIDMappingStore, normalizeLIDMapping } from './lid-mapping'

/**
 * libsignal 6.0.0 passes whole session entries to console.info/console.warn when sessions
 * open and close. Its SessionEntry only redacts through a plain inspect() method, which
 * Node no longer calls, so the root, chain and private ratchet keys end up on stdout.
 * libsignal 6.0.1 fixes this; redact here too so installs still on 6.0.0 are covered.
 */
const redactLibsignalSessionEntries = () => {
	const inspectSymbol = Symbol.for('nodejs.util.inspect.custom')
	const entryPrototype = Object.getPrototypeOf((libsignal.SessionRecord as any).createEntry())

	if (entryPrototype && !Object.prototype.hasOwnProperty.call(entryPrototype, inspectSymbol)) {
		Object.defineProperty(entryPrototype, inspectSymbol, {
			value(this: { toString(): string }) {
				return this.toString()
			},
			configurable: true,
			writable: true
		})
	}
}

redactLibsignalSessionEntries()

function extractIdentityFromPkmsg(ciphertext: Uint8Array): Uint8Array | undefined {
        try {
                if (!ciphertext || ciphertext.length < 2) {
                        return undefined
                }

                const version = ciphertext[0]!
                if ((version & 0xf) !== 3) {
                        return undefined
                }

                const preKeyProto = PreKeyWhisperMessage.decode(ciphertext.slice(1))
                if (preKeyProto.identityKey?.length === 33) {
                        return new Uint8Array(preKeyProto.identityKey)
                }

                return undefined
        } catch {
                return undefined
        }
}

export function makeLibSignalRepository(
        auth: SignalAuthState,
        logger: ILogger,
        pnToLIDFunc?: (jids: string[]) => Promise<LIDMapping[] | undefined>,
        onMappingUpdate?: (mapping: LIDMapping) => void
): SignalRepositoryWithLIDStore {
        const lidMapping = new LIDMappingStore(
                auth.keys as SignalKeyStoreWithTransaction,
                logger,
                pnToLIDFunc,
                onMappingUpdate
        )
        const storage = signalStorage(auth, lidMapping)
        lidMapping.setOnBeforeStore(async mappings => {
                for (const mapping of mappings) {
                        await withAddressLocks([mapping.pnUser, mapping.lidUser], () =>
                                migrateSessionLocked(mapping.pn, mapping.lid)
                        )
                }
        })

        const parsedKeys = auth.keys as SignalKeyStoreWithTransaction
        const migratedSessionCache = new LRUCache<string, true>({
                ttl: 3 * 24 * 60 * 60 * 1000,
                ttlAutopurge: true,
                updateAgeOnGet: true
        })

        const addressMutex = makeKeyedMutex()
        const heldAddressLocks = new AsyncLocalStorage<Set<string>>()
        const withAddressLocks = async <T>(keys: string[], work: () => Promise<T>): Promise<T> => {
                const held = heldAddressLocks.getStore()
                const pending = [...new Set(keys)].filter(key => !held?.has(key)).sort()
                if (pending.length === 0) {
                        return work()
                }
                const [first, ...rest] = pending as [string, ...string[]]
                return addressMutex.mutex(first, () =>
                        heldAddressLocks.run(new Set([...(held || []), first]), () => withAddressLocks(rest, work))
                )
        }
        const addressLockKey = (jid: string) => jidDecode(jid)?.user || jid

        const ensureSenderKeyAndCreateSkdm = async (group: string, meId: string) => {
                const senderName = jidToSignalSenderKeyName(group, meId)
                const senderNameStr = senderName.toString()
                const { [senderNameStr]: senderKey } = await auth.keys.get('sender-key', [senderNameStr])
                if (!senderKey) {
                        await storage.storeSenderKey(senderName, new SenderKeyRecord())
                }

                const skdm = await new GroupSessionBuilder(storage).create(senderName)
                return { senderName, skdm }
        }

        const migrateSessionLocked = async (
                fromJid: string,
                toJid: string
        ): Promise<{ migrated: number; skipped: number; total: number }> => {
                const normalized = normalizeLIDMapping({ lid: toJid, pn: fromJid })
                if (!normalized) {
                        return { migrated: 0, skipped: 0, total: 0 }
                }
                const { pnUser: user, lidUser } = normalized
                const { [user]: storedDevices } = await parsedKeys.get('device-list', [user])
                const fromDevice = (jidDecode(fromJid)?.device ?? 0).toString()
                const userDevices = [...new Set([...(storedDevices || []), fromDevice, ...(normalized.hosted ? [] : ['0'])])]
                const uncachedDevices = userDevices.filter(device => !migratedSessionCache.has(`${user}.${device}->${lidUser}`))
                if (uncachedDevices.length === 0) {
                        return { migrated: 0, skipped: userDevices.length, total: userDevices.length }
                }
                return parsedKeys.transaction(
                        async (): Promise<{ migrated: number; skipped: number; total: number }> => {
                                let migrated = 0
                                let skipped = 0
                                const sessionUpdates: { [key: string]: Uint8Array | null } = {}
                                const identityUpdates: { [key: string]: Uint8Array | null } = {}
                                for (const device of uncachedDevices) {
                                        try {
                                                const deviceNum = parseInt(device)
                                                const pnJid = normalized.hosted
                                                        ? `${user}:99@hosted`
                                                        : deviceNum === 0
                                                                ? `${user}@s.whatsapp.net`
                                                                : `${user}:${deviceNum}@s.whatsapp.net`
                                                const lidJid = transferDevice(pnJid, normalized.lid)
                                                const pnAddr = jidToSignalProtocolAddress(pnJid).toString()
                                                const lidAddr = jidToSignalProtocolAddress(lidJid).toString()
                                                const { [pnAddr]: pnSession, [lidAddr]: lidSession } = await parsedKeys.get('session', [pnAddr, lidAddr])
                                                if (pnSession) {
                                                        const fromSession = libsignal.SessionRecord.deserialize(pnSession)
                                                        const lidHasOpenSession = lidSession
                                                                ? libsignal.SessionRecord.deserialize(lidSession).haveOpenSession()
                                                                : false
                                                        if (fromSession.haveOpenSession() && !lidHasOpenSession) {
                                                                sessionUpdates[lidAddr] = fromSession.serialize()
                                                                migrated++
                                                        } else {
                                                                skipped++
                                                        }
                                                        sessionUpdates[pnAddr] = null
                                                } else {
                                                        skipped++
                                                }
                                                const { [pnAddr]: pnIdentity, [lidAddr]: lidIdentity } = await parsedKeys.get('identity-key', [
                                                        pnAddr,
                                                        lidAddr
                                                ])
                                                if (pnIdentity && !lidIdentity) {
                                                        identityUpdates[lidAddr] = pnIdentity
                                                }
                                                if (pnIdentity) {
                                                        identityUpdates[pnAddr] = null
                                                }
                                                migratedSessionCache.set(`${user}.${device}->${lidUser}`, true)
                                        } catch (error) {
                                                skipped++
                                                logger.warn({ fromJid, toJid, device, error }, 'failed to migrate session for device, continuing')
                                        }
                                }
                                if (Object.keys(sessionUpdates).length > 0 || Object.keys(identityUpdates).length > 0) {
                                        await parsedKeys.set({ session: sessionUpdates, 'identity-key': identityUpdates })
                                }
                                logger.debug({ fromJid, toJid, migrated, skipped }, 'session migration complete')
                                return { migrated, skipped, total: uncachedDevices.length }
                        },
                        `migrate-${uncachedDevices.length}-sessions-${lidUser}`
                )
        }

        const repository: SignalRepositoryWithLIDStore = {
                decryptGroupMessage({ group, authorJid, msg }) {
                        const senderName = jidToSignalSenderKeyName(group, authorJid)
                        const cipher = new GroupCipher(storage, senderName)

                        return parsedKeys.transaction(async () => {
                                return cipher.decrypt(msg)
                        }, group)
                },
                async processSenderKeyDistributionMessage({ item, authorJid }) {
                        const builder = new GroupSessionBuilder(storage)
                        if (!item.groupId) {
                                throw new Error('Group ID is required for sender key distribution message')
                        }

                        if (!SENDER_KEY_GROUP_ID.test(item.groupId)) {
                                throw new Error('Invalid group ID in sender key distribution message')
                        }

                        const senderName = jidToSignalSenderKeyName(item.groupId, authorJid)

                        const senderMsg = new SenderKeyDistributionMessage(
                                null,
                                null,
                                null,
                                null,
                                item.axolotlSenderKeyDistributionMessage
                        )
                        const senderNameStr = senderName.toString()
                        const { [senderNameStr]: senderKey } = await auth.keys.get('sender-key', [senderNameStr])
                        if (!senderKey) {
                                await storage.storeSenderKey(senderName, new SenderKeyRecord())
                        }

                        return parsedKeys.transaction(async () => {
                                const { [senderNameStr]: senderKey } = await auth.keys.get('sender-key', [senderNameStr])
                                if (!senderKey) {
                                        await storage.storeSenderKey(senderName, new SenderKeyRecord())
                                }

                                await builder.process(senderName, senderMsg)
                        }, item.groupId)
                },
                async decryptMessage({ jid, type, ciphertext }) {
                        return withAddressLocks([addressLockKey(jid)], async () => {
                                const addr = jidToSignalProtocolAddress(jid)
                                const session = new libsignal.SessionCipher(storage, addr)

                                if (type === 'pkmsg') {
                                        const identityKey = extractIdentityFromPkmsg(ciphertext)
                                        if (identityKey) {
                                                const addrStr = addr.toString()
                                                const identityChanged = await storage.saveIdentity(addrStr, identityKey)
                                                if (identityChanged) {
                                                        logger.info({ jid, addr: addrStr }, 'identity key changed or new contact, session will be re-established')
                                                }
                                        }
                                }

                                async function doDecrypt() {
                                        let result: Buffer
                                        switch (type) {
                                                case 'pkmsg':
                                                        result = await session.decryptPreKeyWhisperMessage(ciphertext)
                                                        break
                                                case 'msg':
                                                        result = await session.decryptWhisperMessage(ciphertext)
                                                        break
                                        }

                                        return result
                                }

                                return parsedKeys.transaction(async () => {
                                        try {
                                                return await doDecrypt()
                                        } catch (err: any) {
                                                if (type === 'msg' && err?.message?.includes('Bad MAC')) {
                                                        logger.warn({ jid, addr: addr.toString() }, 'Bad MAC on msg decrypt — clearing corrupt session to allow re-establishment')
                                                        await auth.keys.set({ session: { [addr.toString()]: null } })
                                                }
                                                throw err
                                        }
                                }, jid)
                        })
                },

                async encryptMessage({ jid, data }) {
                        return withAddressLocks([addressLockKey(jid)], async () => {
                                const addr = jidToSignalProtocolAddress(jid)
                                const cipher = new libsignal.SessionCipher(storage, addr)

                                return parsedKeys.transaction(async () => {
                                        const { type: sigType, body } = await cipher.encrypt(data)
                                        const type = sigType === 3 ? 'pkmsg' : 'msg'
                                        return { type, ciphertext: Buffer.from(body, 'binary') }
                                }, jid)
                        })
                },

                async encryptGroupMessage({ group, meId, data }) {
                        return parsedKeys.transaction(async () => {
                                const { senderName, skdm } = await ensureSenderKeyAndCreateSkdm(group, meId)
                                const ciphertext = await new GroupCipher(storage, senderName).encrypt(data)
                                return { ciphertext, senderKeyDistributionMessage: skdm.serialize() }
                        }, group)
                },

                async getSenderKeyDistributionMessage({ group, meId }) {
                        return parsedKeys.transaction(async () => {
                                const { skdm } = await ensureSenderKeyAndCreateSkdm(group, meId)
                                return skdm.serialize()
                        }, group)
                },

                async hasSenderKey({ group, meId }) {
                        const senderName = jidToSignalSenderKeyName(group, meId).toString()
                        const { [senderName]: key } = await auth.keys.get('sender-key', [senderName])
                        return !!key
                },

                async getSessionInfo(jid) {
                        const addr = jidToSignalProtocolAddress(jid).toString()
                        const session = (await storage.loadSession(addr)) as {
                                getOpenSession?: () => { indexInfo?: { baseKey?: Buffer }; registrationId?: number } | undefined
                        } | null
                        if (!session) {
                                return null
                        }

                        const open = session.getOpenSession?.()
                        const baseKey = open?.indexInfo?.baseKey
                        const registrationId = open?.registrationId
                        if (!baseKey || typeof registrationId !== 'number') {
                                return null
                        }

                        return { baseKey: new Uint8Array(baseKey), registrationId }
                },

                async injectE2ESession({ jid, session }) {
                        return withAddressLocks([addressLockKey(jid)], async () => {
                                logger.trace({ jid }, 'injecting E2EE session')
                                const cipher = new libsignal.SessionBuilder(storage, jidToSignalProtocolAddress(jid))
                                return parsedKeys.transaction(async () => {
                                        await cipher.initOutgoing(session as unknown as Parameters<typeof cipher.initOutgoing>[0])
                                }, jid)
                        })
                },
                jidToSignalProtocolAddress(jid) {
                        return jidToSignalProtocolAddress(jid).toString()
                },

                lidMapping,

                async validateSession(jid: string) {
                        try {
                                const addr = jidToSignalProtocolAddress(jid)
                                const session = await storage.loadSession(addr.toString())

                                if (!session) {
                                        return { exists: false, reason: 'no session' }
                                }

                                if (!session.haveOpenSession()) {
                                        return { exists: false, reason: 'no open session' }
                                }

                                return { exists: true }
                        } catch (error) {
                                return { exists: false, reason: 'validation error' }
                        }
                },

                async deleteSession(jids: string[]) {
                        if (!jids.length) return

                        const sessionUpdates: { [key: string]: null } = {}
                        jids.forEach(jid => {
                                const addr = jidToSignalProtocolAddress(jid)
                                sessionUpdates[addr.toString()] = null
                        })

                        return parsedKeys.transaction(async () => {
                                await auth.keys.set({ session: sessionUpdates })
                        }, `delete-${jids.length}-sessions`)
                },

                close() {
                        migratedSessionCache.clear()
                        lidMapping.close()
                },

                async migrateSession(
                        fromJid: string,
                        toJid: string
                ): Promise<{ migrated: number; skipped: number; total: number }> {
                        return withAddressLocks([addressLockKey(fromJid), addressLockKey(toJid)], () =>
                                migrateSessionLocked(fromJid, toJid)
                        )
                },
                async learnLIDMappings(
                        pairs: LIDMapping[],
                        options?: { emit?: boolean }
                ): Promise<LIDMapping[]> {
                        const learned: LIDMapping[] = []
                        const seen = new Set<string>()
                        for (const pair of pairs) {
                                const normalized = normalizeLIDMapping(pair)
                                if (!normalized || seen.has(normalized.pn)) {
                                        continue
                                }
                                seen.add(normalized.pn)
                                try {
                                        const stored = await withAddressLocks([normalized.pnUser, normalized.lidUser], async () => {
                                                await migrateSessionLocked(normalized.pn, normalized.lid)
                                                return lidMapping.storeLIDPNMappings([normalized], { ...options, skipBeforeStore: true })
                                        })
                                        learned.push(...stored)
                                } catch (error) {
                                        logger.warn({ lid: normalized.lid, pn: normalized.pn, error }, 'failed to learn LID mapping, mapping not stored')
                                }
                        }
                        return learned
                }
        }

        return repository
}

const jidToSignalProtocolAddress = (jid: string): libsignal.ProtocolAddress => {
        const decoded = jidDecode(jid)!
        const { user, device, server, domainType } = decoded

        if (!user) {
                throw new Error(
                        `JID decoded but user is empty: "${jid}" -> user: "${user}", server: "${server}", device: ${device}`
                )
        }

        const signalUser = domainType !== WAJIDDomains.WHATSAPP ? `${user}_${domainType}` : user
        const finalDevice = device || 0

        if (device === 99 && decoded.server !== 'hosted' && decoded.server !== 'hosted.lid') {
                throw new Error('Unexpected non-hosted device JID with device 99. This ID seems invalid. ID:' + jid)
        }

        return new libsignal.ProtocolAddress(signalUser, finalDevice)
}

const SENDER_KEY_GROUP_ID = /^(?:\d+(?:-\d+)?@g\.us|(?:status|\d+)@broadcast)$/

const jidToSignalSenderKeyName = (group: string, user: string): SenderKeyName => {
        return new SenderKeyName(group, jidToSignalProtocolAddress(user))
}

function signalStorage(
        { creds, keys }: SignalAuthState,
        lidMapping: LIDMappingStore
): SenderKeyStore &
        libsignal.SignalStorage & {
                loadIdentityKey(id: string): Promise<Uint8Array | undefined>
                saveIdentity(id: string, identityKey: Uint8Array): Promise<boolean>
        } {
        const resolveLIDSignalAddress = async (id: string): Promise<string> => {
                if (id.includes('.')) {
                        const [deviceId, device] = id.split('.')
                        const [user, domainType_] = deviceId!.split('_')
                        const domainType = parseInt(domainType_ || '0')

                        if (domainType === WAJIDDomains.LID || domainType === WAJIDDomains.HOSTED_LID) return id

                        const pnJid = `${user!}${device !== '0' ? `:${device}` : ''}@${domainType === WAJIDDomains.HOSTED ? 'hosted' : 's.whatsapp.net'}`

                        const lidForPN = await lidMapping.getLIDForPN(pnJid)
                        if (lidForPN) {
                                const lidAddr = jidToSignalProtocolAddress(lidForPN)
                                return lidAddr.toString()
                        }
                }

                return id
        }

        return {
                loadSession: async (id: string) => {
                        try {
                                const wireJid = await resolveLIDSignalAddress(id)
                                const { [wireJid]: sess } = await keys.get('session', [wireJid])

                                if (sess) {
                                        return libsignal.SessionRecord.deserialize(sess)
                                }
                        } catch (e) {
                                return null
                        }

                        return null
                },
                storeSession: async (id: string, session: libsignal.SessionRecord) => {
                        const wireJid = await resolveLIDSignalAddress(id)
                        await keys.set({ session: { [wireJid]: session.serialize() } })
                },
                isTrustedIdentity: () => {
                        return true
                },
                loadIdentityKey: async (id: string) => {
                        const wireJid = await resolveLIDSignalAddress(id)
                        const { [wireJid]: key } = await keys.get('identity-key', [wireJid])
                        return key || undefined
                },
                saveIdentity: async (id: string, identityKey: Uint8Array): Promise<boolean> => {
                        const wireJid = await resolveLIDSignalAddress(id)
                        const { [wireJid]: existingKey } = await keys.get('identity-key', [wireJid])

                        const keysMatch =
                                existingKey &&
                                existingKey.length === identityKey.length &&
                                existingKey.every((byte, i) => byte === identityKey[i])

                        if (existingKey && !keysMatch) {
                                await keys.set({
                                        session: { [wireJid]: null },
                                        'identity-key': { [wireJid]: identityKey }
                                })
                                return true
                        }

                        if (!existingKey) {
                                await keys.set({ 'identity-key': { [wireJid]: identityKey } })
                                return true
                        }

                        return false
                },
                loadPreKey: async (id: number | string) => {
                        const keyId = id.toString()
                        const { [keyId]: key } = await keys.get('pre-key', [keyId])
                        if (key) {
                                return {
                                        privKey: Buffer.from(key.private),
                                        pubKey: Buffer.from(key.public)
                                }
                        }
                },
                removePreKey: (id: number) => keys.set({ 'pre-key': { [id]: null } }),
                loadSignedPreKey: () => {
                        const key = creds.signedPreKey
                        return {
                                privKey: Buffer.from(key.keyPair.private),
                                pubKey: Buffer.from(key.keyPair.public)
                        }
                },
                loadSenderKey: async (senderKeyName: SenderKeyName) => {
                        const keyId = senderKeyName.toString()
                        const { [keyId]: key } = await keys.get('sender-key', [keyId])
                        if (key) {
                                return SenderKeyRecord.deserialize(key)
                        }

                        return new SenderKeyRecord()
                },
                storeSenderKey: async (senderKeyName: SenderKeyName, key: SenderKeyRecord) => {
                        const keyId = senderKeyName.toString()
                        const serialized = JSON.stringify(key.serialize())
                        await keys.set({ 'sender-key': { [keyId]: Buffer.from(serialized, 'utf-8') } })
                },
                getOurRegistrationId: () => creds.registrationId,
                getOurIdentity: () => {
                        const { signedIdentityKey } = creds
                        return {
                                privKey: Buffer.from(signedIdentityKey.private),
                                pubKey: Buffer.from(generateSignalPubKey(signedIdentityKey.public))
                        }
                }
        }
}
