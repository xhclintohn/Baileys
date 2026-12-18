import { randomBytes } from 'crypto'
import type { WAMessageKey } from '../../Types'
import { buildPollAddOptionMessage, decryptPollAddOptionMessage } from '../../Utils/process-message'

const CREATOR_LID = '100000000000001@lid'
const ME_LID = '100000000000009@lid'
const GROUP = '120363000000000001@g.us'
const pollKey: WAMessageKey = { remoteJid: GROUP, fromMe: false, id: '3EB0A1B2C3D4E5F60718', participant: CREATOR_LID }

describe('buildPollAddOptionMessage', () => {
	it('builds a secretEncryptedMessage type 5 envelope decryptable as a poll add-option', () => {
		const secret = randomBytes(32)
		const message = buildPollAddOptionMessage(pollKey, 'New option', secret, CREATOR_LID, ME_LID)

		expect(Number(message.secretEncryptedMessage?.secretEncType)).toBe(5)
		expect(message.secretEncryptedMessage?.targetMessageKey).toEqual(pollKey)
		expect(message.secretEncryptedMessage?.encIv).toHaveLength(12)
		expect(Number(message.messageContextInfo?.messageAssociation?.associationType)).toBe(20)
		expect(message.messageContextInfo?.messageAssociation?.parentMessageKey).toEqual(pollKey)

		const decrypted = decryptPollAddOptionMessage(message.secretEncryptedMessage!, {
			pollCreatorJid: CREATOR_LID,
			pollMsgId: pollKey.id!,
			pollEncKey: secret,
			addonSenderJid: ME_LID
		})
		expect(decrypted.pollAddOptionMessage?.addOption?.optionName).toBe('New option')
		expect(decrypted.pollAddOptionMessage?.pollCreationMessageKey?.id).toBe(pollKey.id)
	})

	it('rejects a missing poll id or option name', () => {
		const secret = randomBytes(32)
		expect(() => buildPollAddOptionMessage({ ...pollKey, id: '' }, 'x', secret, CREATOR_LID, ME_LID)).toThrow(
			expect.objectContaining({ output: expect.objectContaining({ statusCode: 400 }) })
		)
		expect(() => buildPollAddOptionMessage(pollKey, '', secret, CREATOR_LID, ME_LID)).toThrow(
			expect.objectContaining({ output: expect.objectContaining({ statusCode: 400 }) })
		)
	})
})
