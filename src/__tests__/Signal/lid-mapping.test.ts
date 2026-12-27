import { jest } from '@jest/globals'
import P from 'pino'
import { learnLIDMappings, LIDMappingStore, normalizeLIDMapping } from '../../Signal/lid-mapping'
import type { LIDMapping, SignalDataTypeMap, SignalKeyStoreWithTransaction } from '../../Types'

const HOSTED_DEVICE_ID = 99

const mockKeys: jest.Mocked<SignalKeyStoreWithTransaction> = {
	get: jest.fn<SignalKeyStoreWithTransaction['get']>() as any,
	set: jest.fn<SignalKeyStoreWithTransaction['set']>(),
	transaction: jest.fn<SignalKeyStoreWithTransaction['transaction']>(async (work: () => any) => await work()) as any,
	isInTransaction: jest.fn<SignalKeyStoreWithTransaction['isInTransaction']>()
}
const logger = P({ level: 'silent' })

describe('LIDMappingStore', () => {
	const mockPnToLIDFunc = jest.fn<(jids: string[]) => Promise<LIDMapping[] | undefined>>()
	let lidMappingStore: LIDMappingStore

	beforeEach(() => {
		jest.clearAllMocks()
		lidMappingStore = new LIDMappingStore(mockKeys, logger, mockPnToLIDFunc)
	})

	describe('getPNForLID', () => {
		it('should correctly map a standard LID with a hosted device ID back to a standard PN with a hosted device', async () => {
			const lidWithHostedDevice = `12345:${HOSTED_DEVICE_ID}@lid`
			const pnUser = '54321'

			// @ts-ignore
			mockKeys.get.mockResolvedValue({ [`12345_reverse`]: pnUser } as SignalDataTypeMap['lid-mapping'])

			const result = await lidMappingStore.getPNForLID(lidWithHostedDevice)
			expect(result).toBe(`${pnUser}:${HOSTED_DEVICE_ID}@s.whatsapp.net`)
		})

		it('should return null if no reverse mapping is found', async () => {
			const lid = 'nonexistent@lid'

			// @ts-ignore
			mockKeys.get.mockResolvedValue({} as SignalDataTypeMap['lid-mapping']) // Simulate not found in DB

			const result = await lidMappingStore.getPNForLID(lid)
			expect(result).toBeNull()
		})
	})

	describe('storeLIDPNMappings remap', () => {
		const makeStatefulStore = () => {
			const data: Record<string, string> = {}
			const keys = {
				get: async (_type: string, ids: string[]) => {
					const out: Record<string, string> = {}
					for (const id of ids) {
						if (data[id] !== undefined) out[id] = data[id]!
					}

					return out
				},
				set: async (set: { 'lid-mapping'?: Record<string, string | null> }) => {
					for (const [id, value] of Object.entries(set['lid-mapping'] || {})) {
						if (value === null) {
							delete data[id]
						} else {
							data[id] = value
						}
					}
				},
				transaction: async (work: () => Promise<void>) => {
					await work()
				}
			}
			return {
				store: new LIDMappingStore(keys as unknown as SignalKeyStoreWithTransaction, logger),
				data
			}
		}

		it('clears the old reverse entry when a PN is remapped to a new LID', async () => {
			const { store, data } = makeStatefulStore()
			await store.storeLIDPNMappings([{ lid: '900@lid', pn: '111@s.whatsapp.net' }])
			expect(await store.getPNForLID('900@lid')).toBe('111@s.whatsapp.net')

			await store.storeLIDPNMappings([{ lid: '901@lid', pn: '111@s.whatsapp.net' }])
			expect(await store.getLIDForPN('111@s.whatsapp.net')).toBe('901@lid')
			expect(await store.getPNForLID('900@lid')).toBeNull()
			expect(data['900_reverse']).toBeUndefined()
		})

		it('clears the old forward entry when a LID is reassigned to a new PN', async () => {
			const { store, data } = makeStatefulStore()
			await store.storeLIDPNMappings([{ lid: '900@lid', pn: '111@s.whatsapp.net' }])
			expect(await store.getLIDForPN('111@s.whatsapp.net')).toBe('900@lid')

			await store.storeLIDPNMappings([{ lid: '900@lid', pn: '112@s.whatsapp.net' }])
			expect(await store.getPNForLID('900@lid')).toBe('112@s.whatsapp.net')
			expect(await store.getLIDForPN('111@s.whatsapp.net')).toBeNull()
			expect(data['111']).toBeUndefined()
		})

		it('keeps a stale entry that was already reassigned to someone else', async () => {
			const { store, data } = makeStatefulStore()
			await store.storeLIDPNMappings([{ lid: '900@lid', pn: '111@s.whatsapp.net' }])
			data['900_reverse'] = '112'
			data['112'] = '900'

			await store.storeLIDPNMappings([{ lid: '901@lid', pn: '111@s.whatsapp.net' }])
			expect(await store.getPNForLID('900@lid')).toBe('112@s.whatsapp.net')
			expect(data['900_reverse']).toBe('112')
		})

		it('resolves conflicting pairs in one batch with the last pair winning', async () => {
			const { store, data } = makeStatefulStore()
			await store.storeLIDPNMappings([
				{ lid: '900@lid', pn: '111@s.whatsapp.net' },
				{ lid: '901@lid', pn: '111@s.whatsapp.net' },
				{ lid: '901@lid', pn: '112@s.whatsapp.net' }
			])
			expect(data).toEqual({ '112': '901', '901_reverse': '112' })
			expect(await store.getLIDForPN('111@s.whatsapp.net')).toBeNull()
			expect(await store.getPNForLID('900@lid')).toBeNull()
		})
	})
	describe('normalize and store validation', () => {
		const makeStatefulStore = () => {
			const data: Record<string, string> = {}
			let getCalls = 0
			const keys = {
				get: async (_type: string, ids: string[]) => {
					getCalls++
					const out: Record<string, string> = {}
					for (const id of ids) {
						if (data[id] !== undefined) out[id] = data[id]!
					}

					return out
				},
				set: async (set: { 'lid-mapping'?: Record<string, string | null> }) => {
					for (const [id, value] of Object.entries(set['lid-mapping'] || {})) {
						if (value === null) {
							delete data[id]
						} else {
							data[id] = value
						}
					}
				},
				transaction: async (work: () => Promise<void>) => {
					await work()
				}
			}
			return {
				store: new LIDMappingStore(keys as unknown as SignalKeyStoreWithTransaction, logger),
				data,
				getCalls: () => getCalls
			}
		}

		it('normalizes reversed pairs instead of swapping users', async () => {
			const { store, data } = makeStatefulStore()
			await store.storeLIDPNMappings([{ lid: '111@s.whatsapp.net', pn: '900@lid' }])
			expect(data).toEqual({ '111': '900', '900_reverse': '111' })
			expect(await store.getLIDForPN('111@s.whatsapp.net')).toBe('900@lid')
		})

		it('stores hosted pairs and rejects mixed hosted pairs', async () => {
			const { store, data } = makeStatefulStore()
			await store.storeLIDPNMappings([{ lid: '900@hosted.lid', pn: '111@hosted' }])
			expect(data).toEqual({ '111': '900', '900_reverse': '111' })
			expect(normalizeLIDMapping({ lid: '901@lid', pn: '112@hosted' })).toBeUndefined()
			expect(normalizeLIDMapping({ lid: '901@hosted.lid', pn: '112@s.whatsapp.net' })).toBeUndefined()
		})

		it('emits only on change and skips cached pairs without a store read', async () => {
			const { store, getCalls } = makeStatefulStore()
			const emitted: LIDMapping[] = []
			store.setOnMappingsStored(mappings => emitted.push(...mappings))
			await store.storeLIDPNMappings([{ lid: '900@lid', pn: '111@s.whatsapp.net' }])
			const callsAfterFirst = getCalls()
			await store.storeLIDPNMappings([{ lid: '900@lid', pn: '111@s.whatsapp.net' }])
			expect(emitted).toEqual([{ lid: '900@lid', pn: '111@s.whatsapp.net' }])
			expect(getCalls()).toBe(callsAfterFirst)
		})

		it('does not call usync when useUSync is false', async () => {
			(mockKeys.get as any).mockResolvedValue({})
			expect(await lidMappingStore.getLIDForPN('111@s.whatsapp.net', false)).toBeNull()
			expect(mockPnToLIDFunc).not.toHaveBeenCalled()
		})

		it('learn migrates before storing and isolates per-pair failures', async () => {
			const { store, data } = makeStatefulStore()
			const order: string[] = []
			const repository = {
				lidMapping: store,
				migrateSession: async (fromJid: string) => {
					order.push(`migrate:${fromJid}:${JSON.stringify(data)}`)
					if (fromJid.startsWith('112')) {
						throw new Error('boom')
					}
				}
			}
			const learned = await learnLIDMappings(repository, [
				{ lid: '900@lid', pn: '111@s.whatsapp.net' },
				{ lid: '901@lid', pn: '112@s.whatsapp.net' },
				{ lid: '902@lid', pn: '113@s.whatsapp.net' }
			])
			expect(learned).toEqual([
				{ lid: '900@lid', pn: '111@s.whatsapp.net' },
				{ lid: '902@lid', pn: '113@s.whatsapp.net' }
			])
			expect(data['112']).toBeUndefined()
			expect(order[0]).toBe('migrate:111@s.whatsapp.net:{}')
		})
	})
})
