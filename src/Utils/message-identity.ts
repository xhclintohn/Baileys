import { jidNormalizedUser } from '../WABinary'

export type MessageIdentity = {
	remoteJid?: string | null
	id?: string | null
	fromMe?: boolean | null
	participant?: string | null
}

export const stringifyMessageIdentity = (key: MessageIdentity): string =>
	JSON.stringify([
		jidNormalizedUser(key.remoteJid ?? undefined),
		key.id ?? '',
		key.fromMe ? 1 : 0,
		jidNormalizedUser(key.participant ?? undefined)
	])
