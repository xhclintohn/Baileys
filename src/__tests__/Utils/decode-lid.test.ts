import { decodeMessageNode, extractAddressingContext } from '../../Utils/decode-wa-message'
import type { BinaryNode } from '../../WABinary'

describe('peer recipient addressing', () => {
	it('treats peer_recipient_pn as recipient alt, not sender alt', () => {
		const stanza: BinaryNode = {
			tag: 'message',
			attrs: {
				id: '1',
				from: '111:2@s.whatsapp.net',
				recipient: '900@lid',
				peer_recipient_pn: '222@s.whatsapp.net',
				t: '1'
			}
		}
		const context = extractAddressingContext(stanza)
		expect(context.senderAlt).toBeUndefined()
		expect(context.recipientAlt).toBe('222@s.whatsapp.net')
		const { fullMessage } = decodeMessageNode(stanza, '111@s.whatsapp.net', '800@lid')
		expect(fullMessage.key.remoteJid).toBe('900@lid')
		expect(fullMessage.key.remoteJidAlt).toBe('222@s.whatsapp.net')
		expect(fullMessage.key.fromMe).toBe(true)
	})

	it('keeps sender alt for incoming lid messages', () => {
		const stanza: BinaryNode = {
			tag: 'message',
			attrs: {
				id: '2',
				from: '900@lid',
				sender_pn: '222@s.whatsapp.net',
				t: '1'
			}
		}
		const { fullMessage } = decodeMessageNode(stanza, '111@s.whatsapp.net', '800@lid')
		expect(fullMessage.key.remoteJidAlt).toBe('222@s.whatsapp.net')
		expect(fullMessage.key.fromMe).toBe(false)
	})
})
