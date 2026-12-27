import P from 'pino'
import { LIDMappingStore } from '../../Signal/lid-mapping'
import { proto } from '../../../WAProto/index.js'
import { makeCacheableSignalKeyStore } from '../../Utils/auth-utils'
import { chatModificationToAppPatch, processSyncAction } from '../../Utils/chat-utils'
import { BufferJSON } from '../../Utils/generics'
import { getAggregateVotesInPollMessage, updateMessageWithEventResponse, updateMessageWithPollUpdate } from '../../Utils/messages'
import { buildEventResponseMessage, decryptEventResponse } from '../../Utils/process-message'
import { decodeBinaryNode, encodeBinaryNode } from '../../WABinary'

const logger = P({ level: 'silent' })

describe('Batch B', () => {
	it('BufferJSON reviver is strict', () => {
		const revived = JSON.parse('{"a":{"0":1,"1":2}}', BufferJSON.reviver)
		expect(Buffer.isBuffer(revived.a)).toBe(false)
		const round = JSON.parse(JSON.stringify({ a: Buffer.from([1, 2]) }, BufferJSON.replacer), BufferJSON.reviver)
		expect(Buffer.isBuffer(round.a)).toBe(true)
	})

	it('lossless JID encode keeps agent suffix as raw string', async () => {
		const node = { tag: 'message', attrs: { to: '123_1@s.whatsapp.net' } }
		const decoded = await decodeBinaryNode(encodeBinaryNode(node as any))
		expect(decoded.attrs.to).toBe('123_1@s.whatsapp.net')
		const device = { tag: 'message', attrs: { to: '123:2@s.whatsapp.net' } }
		expect((await decodeBinaryNode(encodeBinaryNode(device as any))).attrs.to).toBe('123:2@s.whatsapp.net')
	})

	it('lid store fixes reversed pairs and emits once', async () => {
		const data: Record<string, string> = {}
		const keys: any = {
			get: async (_type: string, ids: string[]) =>
				Object.fromEntries(ids.filter(id => id in data).map(id => [id, data[id]])),
			set: async (set: any) => {
				for (const [id, value] of Object.entries(set['lid-mapping'])) {
					if (value === null) delete data[id]
					else data[id] = value as string
				}
			},
			transaction: async (work: any) => work(),
			isInTransaction: () => false
		}
		const emitted: any[] = []
		const store = new LIDMappingStore(keys, logger, undefined, mapping => emitted.push(mapping))
		await store.storeLIDPNMappings([{ lid: '254700000001@s.whatsapp.net', pn: '12345@lid' }])
		expect(data['254700000001']).toBe('12345')
		expect(data['12345_reverse']).toBe('254700000001')
		expect(emitted).toEqual([{ lid: '12345@lid', pn: '254700000001@s.whatsapp.net' }])
		await store.storeLIDPNMappings([{ lid: '12345@lid', pn: '254700000001@s.whatsapp.net' }])
		expect(emitted).toHaveLength(1)
	})

	it('newest poll vote and event response win', () => {
		const msg: any = { pollUpdates: [], eventResponses: [] }
		const voteKey = { remoteJid: '1@g.us', participant: '2@s.whatsapp.net', id: 'v2' }
		updateMessageWithPollUpdate(msg, {
			pollUpdateMessageKey: voteKey,
			vote: { selectedOptions: [Buffer.from('a')] },
			senderTimestampMs: 2000
		} as any)
		updateMessageWithPollUpdate(msg, {
			pollUpdateMessageKey: voteKey,
			vote: { selectedOptions: [Buffer.from('b')] },
			senderTimestampMs: 1000
		} as any)
		expect(msg.pollUpdates).toHaveLength(1)
		expect(msg.pollUpdates[0].senderTimestampMs).toBe(2000)

		const eventKey = { remoteJid: '1@g.us', participant: '2@s.whatsapp.net', id: 'e2' }
		updateMessageWithEventResponse(msg, {
			eventResponseMessageKey: eventKey,
			eventResponseMessage: { timestampMs: 2000 }
		} as any)
		updateMessageWithEventResponse(msg, {
			eventResponseMessageKey: eventKey,
			eventResponseMessage: { timestampMs: 1000 }
		} as any)
		expect(msg.eventResponses).toHaveLength(1)
		expect(msg.eventResponses[0].eventResponseMessage.timestampMs).toBe(2000)
	})

	it('REMOVE sync action does not re-apply', () => {
		const emitted: any[] = []
		const ev: any = { emit: (event: string, data: any) => emitted.push([event, data]) }
		processSyncAction(
			{
				syncAction: { value: { muteAction: { muted: true, muteEndTimestamp: 999 } } },
				index: ['mute', '123@s.whatsapp.net'],
				operation: proto.SyncdMutation.SyncdOperation.REMOVE
			} as any,
			ev,
			{ id: 'me@s.whatsapp.net' } as any,
			undefined,
			logger
		)
		expect(emitted).toEqual([])
	})

	it('star patch uses regular_high and participant', () => {
		const patch = chatModificationToAppPatch(
			{ star: { messages: [{ id: 'm1', fromMe: false, participant: '254700000002@s.whatsapp.net' }], star: true } },
			'120363000000000001@g.us'
		)
		expect(patch.type).toBe('regular_high')
		expect(patch.index[4]).toBe('254700000002@s.whatsapp.net')
	})

	it('failed cacheable save invalidates cached session', async () => {
		let failSet = false
		const backing: Record<string, any> = { 'session.1': { v: 1 } }
		const store: any = {
			get: async (type: string, ids: string[]) =>
				Object.fromEntries(ids.map(id => [id, backing[`${type}.${id}`]])),
			set: async () => {
				if (failSet) throw new Error('save failed')
			}
		}
		const cached = makeCacheableSignalKeyStore(store, logger)
		expect((await cached.get('session', ['1']))['1']).toEqual({ v: 1 })
		backing['session.1'] = { v: 2 }
		failSet = true
		await expect(cached.set({ session: { '1': { v: 3 } } } as any)).rejects.toThrow('save failed')
		expect((await cached.get('session', ['1']))['1']).toEqual({ v: 2 })
	})

	it('event response builder decrypts with fork derivation', () => {
		const secret = Buffer.alloc(32, 7)
		const key = { remoteJid: '120363000000000001@g.us', participant: '111@lid', id: 'EV1', fromMe: false }
		const built = buildEventResponseMessage(key as any, 'going', secret, '111@lid', '222@lid', 2)
		const decrypted = decryptEventResponse(built.encEventResponseMessage as any, {
			eventCreatorJid: '111@lid',
			eventMsgId: 'EV1',
			eventEncKey: secret,
			responderJid: '222@lid'
		})
		expect(decrypted.response).toBe(proto.Message.EventResponseMessage.EventResponseType.GOING)
		expect(decrypted.extraGuestCount).toBe(2)
	})

	it('image poll votes aggregate by optionHash', () => {
		const optionHash = Buffer.alloc(32, 9).toString('hex')
		const result = getAggregateVotesInPollMessage({
			message: {
				pollCreationMessage: {
					name: 'Pick',
					pollContentType: proto.Message.PollContentType.IMAGE,
					options: [{ optionName: 'Cat', optionHash }]
				}
			},
			pollUpdates: [
				{
					pollUpdateMessageKey: { remoteJid: '1@g.us', participant: '2@s.whatsapp.net', id: 'v1' },
					vote: { selectedOptions: [Buffer.from(optionHash, 'hex')] }
				}
			]
		} as any)
		expect(result).toEqual([{ name: 'Cat', voters: ['2@s.whatsapp.net'] }])
	})

	it('nibble 12 decodes as colon', async () => {
		const binary8 = (value: string) => [252, value.length, ...Buffer.from(value)]
		const packed = [255, 0x02, 0x12, 0xc0]
		const node = await decodeBinaryNode(Buffer.from([0, 248, 3, ...binary8('receipt'), ...binary8('id'), ...packed]))
		expect(node.attrs.id).toBe('12:0')
	})
})
