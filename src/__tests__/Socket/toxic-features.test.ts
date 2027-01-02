import { proto } from '../../../WAProto/index.js'
import { buildRichResponse, highlightCode, makeToxicFeatures, patchPremiumSticker } from '../../Socket/toxicFeatures.js'

describe('toxic features', () => {
	it('highlights code', () => {
		const blocks = highlightCode("console.log('Toxic-MD')")
		expect(blocks.map(block => block.codeContent).join('')).toBe("console.log('Toxic-MD')")
		expect(blocks.some(block => block.highlightType === 3)).toBe(true)
	})

	it('builds rich text code table', () => {
		const rich = buildRichResponse({ text: 'Toxic-MD', code: 'const x = 1', table: 'Head,Value;Bot,Toxic-MD' })
		expect(rich.submessages.map((message: any) => message.messageType)).toEqual([2, 5, 4])
	})

	it('encodes premium field 24', () => {
		patchPremiumSticker()
		const StickerMessage: any = (proto.Message as any).StickerMessage
		const bytes = Buffer.from(StickerMessage.encode(StickerMessage.fromObject({ premium: 1 })).finish())
		expect(bytes.toString('hex')).toContain('c00101')
	})

	it('relays purple rich and participant tag with fake deps', async () => {
		const relayed: any[] = []
		const sentNodes: any[] = []
		const features = makeToxicFeatures({
			relayMessage: async (jid, message, options) => {
				relayed.push({ jid, message, options })
				return options.messageId
			},
			waUploadToServer: (async () => {
				throw new Error('no upload in test')
			}) as any,
			userJid: '254700000000@s.whatsapp.net',
			userLid: '111@lid',
			groupMetadata: async () =>
				({
					id: '123@g.us',
					addressingMode: 'lid',
					participants: [
						{ id: '254700000000@s.whatsapp.net', lid: '111@lid' },
						{ id: '254711111111@s.whatsapp.net', lid: '222@lid' }
					]
				}) as any,
			getUSyncDevices: async () => [{ jid: '222:1@lid' }, { jid: '111:1@lid' }],
			assertSessions: async () => true,
			createParticipantNodes: async jids => ({
				nodes: jids.map(jid => ({ tag: 'to', attrs: { jid } })),
				shouldIncludeDeviceIdentity: false
			}),
			sendNode: async node => {
				sentNodes.push(node)
			}
		})
		await features.sendPurpleGroupStatus('123@g.us', { text: 'hello' })
		await features.sendRichMessage('123@g.us', { text: 'Toxic-MD', code: 'console.log(1)' })
		const tagId = await features.participantTag('123@g.us', { chunkDelayMs: 0 })
		expect(relayed).toHaveLength(2)
		expect(JSON.stringify(relayed[0].message)).toContain('Toxic-MD')
		expect(tagId).toMatch(/^3EB0/)
		expect(sentNodes).toHaveLength(1)
	})
})
