import { getStickerReaction, isStickerReactionMessage, stickerReactionContent } from '../../Utils/messages'

const key = { remoteJid: '120363000000000001@g.us', fromMe: false, id: '3EB0A1B2C3D4E5F60718', participant: '100000000000001@lid' }

describe('sticker reactions', () => {
	it('builds sticker content with a STICKER_ANNOTATION association to the target', () => {
		const content = stickerReactionContent({ key, sticker: { url: 'https://example.com/s.webp' }, isAnimated: true })
		expect(content).toEqual({
			sticker: { url: 'https://example.com/s.webp' },
			isAnimated: true,
			association: { type: 'STICKER_ANNOTATION', parent: key }
		})
	})

	it('rejects a missing target key or sticker', () => {
		expect(() => stickerReactionContent({ key: { ...key, id: '' }, sticker: Buffer.from('x') })).toThrow(
			expect.objectContaining({ output: expect.objectContaining({ statusCode: 400 }) })
		)
		expect(() => stickerReactionContent({ key, sticker: undefined as any })).toThrow(
			expect.objectContaining({ output: expect.objectContaining({ statusCode: 400 }) })
		)
	})

	it('recognises an incoming sticker reaction and ignores plain stickers', () => {
		const message = {
			stickerMessage: { url: 'https://example.com/s.webp', isAnimated: true },
			messageContextInfo: { messageAssociation: { associationType: 11, parentMessageKey: key } }
		}
		expect(getStickerReaction(message as any)?.key).toEqual(key)
		expect(isStickerReactionMessage(message as any)).toBe(true)
		expect(getStickerReaction({ stickerMessage: message.stickerMessage } as any)).toBeUndefined()
		expect(
			getStickerReaction({
				...message,
				messageContextInfo: { messageAssociation: { associationType: 1, parentMessageKey: key } }
			} as any)
		).toBeUndefined()
	})
})
