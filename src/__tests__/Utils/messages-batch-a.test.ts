import { proto } from '../../../WAProto/index.js'
import { sha256 } from '../../Utils/crypto'
import { generateWAMessageContent, getAggregateVotesInPollMessage, prepareWAMessageMedia } from '../../Utils/messages'

const key = { remoteJid: '120363000000000001@g.us', fromMe: false, id: '3EB0A1B2C3D4E5F60718', participant: '100000000000001@s.whatsapp.net' }
const options = { upload: async () => ({ mediaUrl: undefined, directPath: '' }) } as any

describe('keep and unkeep send content', () => {
	it('builds keepInChatMessage for keep and unkeep', async () => {
		const kept = await generateWAMessageContent({ keep: key }, options)
		expect(kept.keepInChatMessage?.keepType).toBe(proto.KeepType.KEEP_FOR_ALL)
		expect(kept.keepInChatMessage?.key).toEqual(key)
		expect(kept.keepInChatMessage?.timestampMs).toBeGreaterThan(0)

		const unkept = await generateWAMessageContent({ unkeep: { ...key, participant: undefined } }, options)
		expect(unkept.keepInChatMessage?.keepType).toBe(proto.KeepType.UNDO_KEEP_FOR_ALL)
		expect(unkept.keepInChatMessage?.key).toEqual({ remoteJid: key.remoteJid, fromMe: false, id: key.id })
	})

	it('rejects a key without id or remoteJid', async () => {
		await expect(generateWAMessageContent({ keep: { ...key, id: '' } }, options)).rejects.toMatchObject({
			output: { statusCode: 400 }
		})
		await expect(generateWAMessageContent({ unkeep: { ...key, remoteJid: '' } }, options)).rejects.toMatchObject({
			output: { statusCode: 400 }
		})
	})
})

describe('event reminderOffsetSec', () => {
	it('sets hasReminder and reminderOffsetSec, including 0', async () => {
		const event = { name: 'Meet', startDate: new Date('2027-01-01T00:00:00Z') }
		const withReminder = await generateWAMessageContent({ event: { ...event, reminderOffsetSec: 0 } }, options)
		expect(withReminder.eventMessage?.hasReminder).toBe(true)
		expect(Number(withReminder.eventMessage?.reminderOffsetSec)).toBe(0)

		const without = await generateWAMessageContent({ event }, options)
		expect(without.eventMessage?.hasReminder).toBeFalsy()
		expect(without.eventMessage?.reminderOffsetSec).toBeFalsy()
	})

	it('rejects negative and fractional offsets', async () => {
		const event = { name: 'Meet', startDate: new Date('2027-01-01T00:00:00Z') }
		await expect(generateWAMessageContent({ event: { ...event, reminderOffsetSec: -1 } }, options)).rejects.toMatchObject({
			output: { statusCode: 400 }
		})
		await expect(generateWAMessageContent({ event: { ...event, reminderOffsetSec: 1.5 } }, options)).rejects.toMatchObject({
			output: { statusCode: 400 }
		})
	})
})

describe('status backgroundColor', () => {
	it('accepts number colors including 0 and negative ARGB', async () => {
		const zero = await generateWAMessageContent({ text: 'hi' }, { ...options, backgroundColor: 0 })
		expect(zero.extendedTextMessage?.backgroundArgb).toBe(0)

		const argb = await generateWAMessageContent({ text: 'hi' }, { ...options, backgroundColor: 0xff112233 })
		expect(argb.extendedTextMessage?.backgroundArgb).toBe(0xff112233)

		const negative = await generateWAMessageContent({ text: 'hi' }, { ...options, backgroundColor: -1 })
		expect(negative.extendedTextMessage?.backgroundArgb).toBe(0xffffffff)
	})

	it('still accepts hex string colors', async () => {
		const content = await generateWAMessageContent({ text: 'hi' }, { ...options, backgroundColor: '#112233' })
		expect(content.extendedTextMessage?.backgroundArgb).toBe(0xff112233)
	})

	it('does not leak a cached audio backgroundArgb into a later send', async () => {
		const cached = proto.Message.encode({
			audioMessage: { url: 'https://example.com/a.ogg', directPath: '/a', backgroundArgb: 0xff112233, ptt: true }
		}).finish()
		const mediaCache = { get: async () => cached, set: async () => undefined }
		const message = { audio: { url: 'https://example.com/a.ogg' }, ptt: true } as any

		const plain = await prepareWAMessageMedia(message, { ...options, mediaCache })
		expect(plain.audioMessage?.backgroundArgb).toBeFalsy()

		const colored = await prepareWAMessageMedia(message, { ...options, mediaCache, backgroundColor: 0 })
		expect(colored.audioMessage?.backgroundArgb).toBe(0)
	})
})

describe('getAggregateVotesInPollMessage', () => {
	it('matches votes by base64 hash', () => {
		const result = getAggregateVotesInPollMessage({
			message: { pollCreationMessage: { options: [{ optionName: 'Yes' }, { optionName: 'No' }] } },
			pollUpdates: [
				{
					pollUpdateMessageKey: { remoteJid: key.remoteJid, fromMe: false, id: '1', participant: key.participant },
					vote: { selectedOptions: [sha256(Buffer.from('Yes'))] }
				}
			]
		} as any)
		expect(result).toEqual([
			{ name: 'Yes', voters: [key.participant] },
			{ name: 'No', voters: [] }
		])
	})
})
