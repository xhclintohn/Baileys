import { learnLIDMappings } from '../Signal/lid-mapping'
import { Boom } from '@hapi/boom'
import { randomBytes } from 'crypto'
import { proto } from '../../WAProto/index.js'
import type {
	AuthenticationCreds,
	BaileysEventEmitter,
	CacheStore,
	Chat,
	GroupMetadata,
	GroupParticipant,
	LIDMapping,
	ParticipantAction,
	RequestJoinAction,
	RequestJoinMethod,
	SignalKeyStoreWithTransaction,
	SignalRepositoryWithLIDStore,
	SocketConfig,
	WAMessage,
	WAMessageKey
} from '../Types'
import { WAMessageStubType } from '../Types'
import { getContentType, getStickerReaction, normalizeMessageContent } from '../Utils/messages'
import {
	areJidsSameUser,
	isHostedLidUser,
	isHostedPnUser,
	isJidBroadcast,
	isJidGroup,
	isJidNewsletter,
	isJidStatusBroadcast,
	isLidUser,
	jidDecode,
	jidEncode,
	jidNormalizedUser
} from '../WABinary'
import { storeAppStateSyncKey } from './chat-utils'
import { aesDecryptGCM, aesEncryptGCM, hmacSign, sha256 } from './crypto'
import { getKeyAuthor, toNumber } from './generics'
import { downloadAndProcessHistorySyncNotification } from './history'
import type { ILogger } from './logger'
import { buildMergedTcTokenIndexWrite, resolveTcTokenJid } from './tc-token-utils'

const emitMemberTag = ({ key, message, messageTimestamp }: WAMessage, ev: BaileysEventEmitter) => {
	const protocolMsg = normalizeMessageContent(message)?.protocolMessage
	if (
		protocolMsg?.type !== proto.Message.ProtocolMessage.Type.GROUP_MEMBER_LABEL_CHANGE ||
		!protocolMsg.memberLabel ||
		!isJidGroup(key.remoteJid ?? undefined)
	) {
		return
	}

	ev.emit('group.member-tag.update', {
		groupId: jidNormalizedUser(key.remoteJid!),
		label: protocolMsg.memberLabel.label ?? '',
		participant: key.participant!,
		participantAlt: key.participantAlt!,
		messageTimestamp: Number(messageTimestamp) || undefined
	})
}

type ProcessMessageContext = {
	shouldProcessHistoryMsg: boolean
	placeholderResendCache?: CacheStore
	creds: AuthenticationCreds
	keyStore: SignalKeyStoreWithTransaction
	ev: BaileysEventEmitter
	logger?: ILogger
	options: RequestInit
	signalRepository: SignalRepositoryWithLIDStore
	getMessage: SocketConfig['getMessage']
	enqueueHistoryChunk?: (
		notification: proto.Message.IHistorySyncNotification,
		msgKey: WAMessageKey,
		messageTimestamp?: any
	) => Promise<void> | void
}

const REAL_MSG_STUB_TYPES = new Set([
	WAMessageStubType.CALL_MISSED_GROUP_VIDEO,
	WAMessageStubType.CALL_MISSED_GROUP_VOICE,
	WAMessageStubType.CALL_MISSED_VIDEO,
	WAMessageStubType.CALL_MISSED_VOICE
])

const REAL_MSG_REQ_ME_STUB_TYPES = new Set([WAMessageStubType.GROUP_PARTICIPANT_ADD])

export async function storeTcTokensFromHistorySync(
	chats: Chat[],
	signalRepository: SignalRepositoryWithLIDStore,
	keyStore: SignalKeyStoreWithTransaction,
	logger?: ILogger
) {
	const getLIDForPN = signalRepository.lidMapping.getLIDForPN.bind(signalRepository.lidMapping)

	const candidates: { storageJid: string; token: Buffer; ts: number; senderTs?: number }[] = []
	for (const chat of chats) {
		const ts = chat.tcTokenTimestamp ? toNumber(chat.tcTokenTimestamp) : 0
		if (chat.tcToken?.length && ts > 0) {
			const jid = jidNormalizedUser(chat.id!)
			const storageJid = await resolveTcTokenJid(jid, getLIDForPN)
			candidates.push({
				storageJid,
				token: Buffer.from(chat.tcToken),
				ts,
				senderTs: chat.tcTokenSenderTimestamp ? toNumber(chat.tcTokenSenderTimestamp) : undefined
			})
		}
	}

	if (!candidates.length) {
		return
	}

	const jids = candidates.map(c => c.storageJid)
	const existing = await keyStore.get('tctoken', jids)
	const entries: Record<string, { token: Buffer; timestamp?: string; senderTimestamp?: number }> = {}

	for (const c of candidates) {
		const existingEntry = existing[c.storageJid]
		const existingTs = existingEntry?.timestamp ? Number(existingEntry.timestamp) : 0
		if (existingTs > 0 && existingTs >= c.ts) {
			continue
		}

		entries[c.storageJid] = {
			...existingEntry,
			token: c.token,
			timestamp: String(c.ts),
			...(c.senderTs !== undefined ? { senderTimestamp: c.senderTs } : {})
		}
	}

	if (Object.keys(entries).length) {
		logger?.debug({ count: Object.keys(entries).length }, 'storing tctokens from history sync')
		try {
			const indexWrite = await buildMergedTcTokenIndexWrite(keyStore, Object.keys(entries))
			await keyStore.set({ tctoken: { ...entries, ...indexWrite } })
		} catch (err) {
			logger?.warn({ err }, 'failed to store tctokens from history sync')
		}
	}
}

export const cleanMessage = (message: WAMessage, meId: string, meLid: string) => {
	if (isHostedPnUser(message.key.remoteJid!) || isHostedLidUser(message.key.remoteJid!)) {
		message.key.remoteJid = jidEncode(
			jidDecode(message.key?.remoteJid!)?.user!,
			isHostedPnUser(message.key.remoteJid!) ? 's.whatsapp.net' : 'lid'
		)
	} else {
		message.key.remoteJid = jidNormalizedUser(message.key.remoteJid!)
	}

	if (isHostedPnUser(message.key.participant!) || isHostedLidUser(message.key.participant!)) {
		message.key.participant = jidEncode(
			jidDecode(message.key.participant!)?.user!,
			isHostedPnUser(message.key.participant!) ? 's.whatsapp.net' : 'lid'
		)
	} else {
		message.key.participant = jidNormalizedUser(message.key.participant!)
	}

	const content = normalizeMessageContent(message.message)
	if (content?.reactionMessage) {
		normaliseKey(content.reactionMessage.key!)
	}

	const stickerReaction = getStickerReaction(message.message)
	if (stickerReaction) {
		normaliseKey(stickerReaction.key)
	}

	if (content?.pollUpdateMessage) {
		normaliseKey(content.pollUpdateMessage.pollCreationMessageKey!)
	}

	function normaliseKey(msgKey: WAMessageKey) {
		if (!message.key.fromMe) {
			msgKey.fromMe = !msgKey.fromMe
				? areJidsSameUser(msgKey.participant || msgKey.remoteJid!, meId) ||
					areJidsSameUser(msgKey.participant || msgKey.remoteJid!, meLid)
				:
					false
			msgKey.remoteJid = message.key.remoteJid
			msgKey.participant = msgKey.participant || message.key.participant
		}
	}
}

export const isRealMessage = (message: WAMessage) => {
	const normalizedContent = normalizeMessageContent(message.message)
	const hasSomeContent = !!getContentType(normalizedContent)
	return (
		(!!normalizedContent ||
			REAL_MSG_STUB_TYPES.has(message.messageStubType!) ||
			REAL_MSG_REQ_ME_STUB_TYPES.has(message.messageStubType!)) &&
		hasSomeContent &&
		!normalizedContent?.protocolMessage &&
		!normalizedContent?.reactionMessage &&
		!getStickerReaction(message.message) &&
		!normalizedContent?.pollUpdateMessage
	)
}

export const shouldIncrementChatUnread = (message: WAMessage) => !message.key.fromMe && !message.messageStubType

export const getChatId = ({ remoteJid, participant, fromMe }: WAMessageKey): string => {
	if (!remoteJid) {
		throw new Boom('Cannot derive chat id: message key is missing remoteJid', {
			data: { remoteJid, participant, fromMe }
		})
	}

	if (isJidBroadcast(remoteJid) && !isJidStatusBroadcast(remoteJid) && !fromMe) {
		if (!participant) {
			throw new Boom('Cannot derive chat id: broadcast message key is missing participant', {
				data: { remoteJid, fromMe }
			})
		}

		return participant
	}

	return remoteJid
}

type PollContext = {
	pollCreatorJid: string
	pollMsgId: string
	pollEncKey: Uint8Array
	voterJid: string
}

type EventContext = {
	eventCreatorJid: string
	eventMsgId: string
	eventEncKey: Uint8Array
	responderJid: string
}

export function decryptPollVote(
	{ encPayload, encIv }: proto.Message.IPollEncValue,
	{ pollCreatorJid, pollMsgId, pollEncKey, voterJid }: PollContext
) {
	const sign = Buffer.concat([
		toBinary(pollMsgId),
		toBinary(pollCreatorJid),
		toBinary(voterJid),
		toBinary('Poll Vote'),
		new Uint8Array([1])
	])

	const key0 = hmacSign(pollEncKey, new Uint8Array(32), 'sha256')
	const decKey = hmacSign(sign, key0, 'sha256')
	const aad = toBinary(`${pollMsgId}\u0000${voterJid}`)

	const decrypted = aesDecryptGCM(encPayload!, decKey, encIv!, aad)
	return proto.Message.PollVoteMessage.decode(decrypted)

	function toBinary(txt: string) {
		return Buffer.from(txt)
	}
}

export function encryptPollVote(
	{ selectedOptions }: { selectedOptions: Uint8Array[] },
	{ pollCreatorJid, pollMsgId, pollEncKey, voterJid }: PollContext
): proto.Message.IPollEncValue {
	const sign = Buffer.concat([
		toBinary(pollMsgId),
		toBinary(pollCreatorJid),
		toBinary(voterJid),
		toBinary('Poll Vote'),
		new Uint8Array([1])
	])

	const key0 = hmacSign(pollEncKey, new Uint8Array(32), 'sha256')
	const encKey = hmacSign(sign, key0, 'sha256')
	const aad = toBinary(`${pollMsgId}\u0000${voterJid}`)

	const plaintext = proto.Message.PollVoteMessage.encode({ selectedOptions }).finish()
	const encIv = randomBytes(12)
	const encPayload = aesEncryptGCM(plaintext, encKey, encIv, aad)
	return { encPayload, encIv }

	function toBinary(txt: string) {
		return Buffer.from(txt)
	}
}

export function buildPollAddOptionMessage(
	key: WAMessageKey,
	optionName: string,
	messageSecret: Uint8Array,
	originalSender: string,
	addonSender: string
): proto.IMessage {
	if (!key.id) {
		throw new Boom('Poll add-option requires the poll message ID', { statusCode: 400 })
	}

	if (!optionName) {
		throw new Boom('Poll add-option requires an option name', { statusCode: 400 })
	}

	const sign = Buffer.concat([
		Buffer.from(key.id),
		Buffer.from(jidNormalizedUser(originalSender)),
		Buffer.from(jidNormalizedUser(addonSender)),
		Buffer.from('Poll Add Option'),
		new Uint8Array([1])
	])
	const key0 = hmacSign(messageSecret, new Uint8Array(32), 'sha256')
	const encKey = hmacSign(sign, key0, 'sha256')
	const plaintext = proto.Message.encode({
		pollAddOptionMessage: {
			pollCreationMessageKey: key,
			addOption: { optionName }
		}
	}).finish()
	const encIv = randomBytes(12)
	const encPayload = aesEncryptGCM(plaintext, encKey, encIv, new Uint8Array(0))
	return {
		secretEncryptedMessage: {
			targetMessageKey: key,
			secretEncType: proto.Message.SecretEncryptedMessage.SecretEncType.POLL_ADD_OPTION,
			encPayload,
			encIv
		},
		messageContextInfo: {
			messageSecret: randomBytes(32),
			messageAssociation: {
				associationType: 20 as proto.MessageAssociation.AssociationType,
				parentMessageKey: key
			}
		}
	}
}

export function decryptPollAddOptionMessage(
	{ encPayload, encIv }: proto.Message.ISecretEncryptedMessage,
	{
		pollCreatorJid,
		pollMsgId,
		pollEncKey,
		addonSenderJid
	}: { pollCreatorJid: string; pollMsgId: string; pollEncKey: Uint8Array; addonSenderJid: string }
) {
	const sign = Buffer.concat([
		Buffer.from(pollMsgId),
		Buffer.from(jidNormalizedUser(pollCreatorJid)),
		Buffer.from(jidNormalizedUser(addonSenderJid)),
		Buffer.from('Poll Add Option'),
		new Uint8Array([1])
	])
	const key0 = hmacSign(pollEncKey, new Uint8Array(32), 'sha256')
	const decKey = hmacSign(sign, key0, 'sha256')
	const decrypted = aesDecryptGCM(encPayload!, decKey, encIv!, new Uint8Array(0))
	return proto.Message.decode(decrypted)
}

export function decryptEventResponse(
	{ encPayload, encIv }: proto.Message.IPollEncValue,
	{ eventCreatorJid, eventMsgId, eventEncKey, responderJid }: EventContext
) {
	const sign = Buffer.concat([
		toBinary(eventMsgId),
		toBinary(eventCreatorJid),
		toBinary(responderJid),
		toBinary('Event Response'),
		new Uint8Array([1])
	])

	const key0 = hmacSign(eventEncKey, new Uint8Array(32), 'sha256')
	const decKey = hmacSign(sign, key0, 'sha256')
	const aad = toBinary(`${eventMsgId}\u0000${responderJid}`)

	const decrypted = aesDecryptGCM(encPayload!, decKey, encIv!, aad)
	return proto.Message.EventResponseMessage.decode(decrypted)

	function toBinary(txt: string) {
		return Buffer.from(txt)
	}
}

export function encryptEventResponse(
	{ response, extraGuestCount }: { response: 'going' | 'notGoing' | 'maybe'; extraGuestCount?: number },
	{ eventCreatorJid, eventMsgId, eventEncKey, responderJid }: EventContext
): proto.Message.IPollEncValue {
	const responses = {
		going: proto.Message.EventResponseMessage.EventResponseType.GOING,
		notGoing: proto.Message.EventResponseMessage.EventResponseType.NOT_GOING,
		maybe: proto.Message.EventResponseMessage.EventResponseType.MAYBE
	}
	if (!Object.prototype.hasOwnProperty.call(responses, response)) {
		throw new Boom('eventResponse.response must be going, notGoing or maybe', { statusCode: 400 })
	}
	if (extraGuestCount !== undefined && (!Number.isInteger(extraGuestCount) || extraGuestCount < 0)) {
		throw new Boom('eventResponse.extraGuestCount must be a whole number, 0 or more', { statusCode: 400 })
	}
	const sign = Buffer.concat([
		Buffer.from(eventMsgId),
		Buffer.from(eventCreatorJid),
		Buffer.from(responderJid),
		Buffer.from('Event Response'),
		new Uint8Array([1])
	])
	const key0 = hmacSign(eventEncKey, new Uint8Array(32), 'sha256')
	const encKey = hmacSign(sign, key0, 'sha256')
	const aad = Buffer.from(`${eventMsgId}\u0000${responderJid}`)
	const plaintext = proto.Message.EventResponseMessage.encode({
		response: responses[response],
		timestampMs: Date.now(),
		extraGuestCount
	}).finish()
	const encIv = randomBytes(12)
	const encPayload = aesEncryptGCM(plaintext, encKey, encIv, aad)
	return { encPayload, encIv }
}

export function buildEventResponseMessage(
	key: WAMessageKey,
	response: 'going' | 'notGoing' | 'maybe',
	messageSecret: Uint8Array,
	originalSender: string,
	addonSender: string,
	extraGuestCount?: number
): proto.IMessage {
	if (!key.id) {
		throw new Boom('eventResponse requires the event message ID', { statusCode: 400 })
	}
	return {
		encEventResponseMessage: {
			eventCreationMessageKey: key,
			...encryptEventResponse(
				{ response, extraGuestCount },
				{
					eventCreatorJid: jidNormalizedUser(originalSender),
					eventMsgId: key.id,
					eventEncKey: messageSecret,
					responderJid: jidNormalizedUser(addonSender)
				}
			)
		}
	}
}

const processMessage = async (
	message: WAMessage,
	{
		shouldProcessHistoryMsg,
		placeholderResendCache,
		ev,
		creds,
		signalRepository,
		keyStore,
		logger,
		options,
		getMessage,
		enqueueHistoryChunk
	}: ProcessMessageContext
) => {
	const meId = creds.me!.id
	const { accountSettings } = creds

	const chat: Partial<Chat> = { id: jidNormalizedUser(getChatId(message.key)) }
	const isRealMsg = isRealMessage(message)

	if (isRealMsg) {
		chat.messages = [{ message }]
		chat.conversationTimestamp = toNumber(message.messageTimestamp)
		if (shouldIncrementChatUnread(message)) {
			chat.unreadCount = (chat.unreadCount || 0) + 1
		}
	}

	const content = normalizeMessageContent(message.message)

	if (isRealMsg && chat.id && !isJidGroup(chat.id) && !isJidBroadcast(chat.id) && !isJidNewsletter(chat.id)) {
		const contentType = getContentType(content)
		const msgContent = contentType ? content?.[contentType] : undefined
		const contextInfo =
			typeof msgContent === 'object' && msgContent !== null && 'contextInfo' in msgContent
				? msgContent.contextInfo
				: undefined
		if (contextInfo) {
			const hasExpiration =
				Object.prototype.hasOwnProperty.call(contextInfo, 'expiration') &&
				contextInfo.expiration !== undefined &&
				contextInfo.expiration !== null
			const hasSettingTs =
				Object.prototype.hasOwnProperty.call(contextInfo, 'ephemeralSettingTimestamp') &&
				contextInfo.ephemeralSettingTimestamp !== undefined &&
				contextInfo.ephemeralSettingTimestamp !== null
			if ((hasExpiration && contextInfo.expiration! > 0) || hasSettingTs) {
				chat.ephemeralExpiration = contextInfo.expiration || null
				if (hasSettingTs) {
					chat.ephemeralSettingTimestamp = toNumber(contextInfo.ephemeralSettingTimestamp)
				}

				if (Object.prototype.hasOwnProperty.call(contextInfo, 'disappearingMode') && contextInfo.disappearingMode) {
					chat.disappearingMode = contextInfo.disappearingMode
				}
			}
		}
	}

	if ((isRealMsg || content?.reactionMessage?.key?.fromMe) && accountSettings?.unarchiveChats) {
		chat.archived = false
		chat.readOnly = false
	}

	const protocolMsg = content?.protocolMessage
	if (protocolMsg) {
		const SELF_ONLY_TYPES = new Set<proto.Message.ProtocolMessage.Type>([
			proto.Message.ProtocolMessage.Type.HISTORY_SYNC_NOTIFICATION,
			proto.Message.ProtocolMessage.Type.APP_STATE_SYNC_KEY_SHARE,
			proto.Message.ProtocolMessage.Type.LID_MIGRATION_MAPPING_SYNC,
			proto.Message.ProtocolMessage.Type.PEER_DATA_OPERATION_REQUEST_RESPONSE_MESSAGE
		])
		if (
			protocolMsg.type !== null &&
			protocolMsg.type !== undefined &&
			SELF_ONLY_TYPES.has(protocolMsg.type) &&
			!message.key.fromMe
		) {
			logger?.warn(
				{ msgId: message.key.id, type: protocolMsg.type, from: message.key.participant || message.key.remoteJid },
				'dropping spoofed self-only protocolMessage from non-self origin'
			)
			return
		}

		switch (protocolMsg.type) {
			case proto.Message.ProtocolMessage.Type.HISTORY_SYNC_NOTIFICATION:
				const histNotification = protocolMsg.historySyncNotification!
				const process = shouldProcessHistoryMsg
				const isLatest = !creds.processedHistoryMessages?.length

				logger?.info(
					{
						syncType: histNotification.syncType,
						chunkOrder: histNotification.chunkOrder,
						progress: histNotification.progress,
						process,
						id: message.key.id,
						isLatest
					},
					'got history notification'
				)

				if (process) {
					if (enqueueHistoryChunk) {
						await enqueueHistoryChunk(histNotification, message.key, message.messageTimestamp)
					} else {
						if (histNotification.syncType !== proto.HistorySync.HistorySyncType.ON_DEMAND) {
							ev.emit('creds.update', {
								processedHistoryMessages: [
									...(creds.processedHistoryMessages || []),
									{ key: message.key, messageTimestamp: message.messageTimestamp }
								]
							})
						}

						const data = await downloadAndProcessHistorySyncNotification(histNotification, options, logger)

						if (data.lidPnMappings?.length) {
							logger?.debug({ count: data.lidPnMappings.length }, 'processing LID-PN mappings from history sync')
						await learnLIDMappings(signalRepository, data.lidPnMappings, { emit: false }).catch(err =>
							logger?.warn({ err }, 'failed to store LID-PN mappings from history sync')
						)
						}

						await storeTcTokensFromHistorySync(data.chats, signalRepository, keyStore, logger)

						ev.emit('messaging-history.set', {
							...data,
							isLatest: histNotification.syncType !== proto.HistorySync.HistorySyncType.ON_DEMAND ? isLatest : undefined,
							chunkOrder: histNotification.chunkOrder,
							peerDataRequestSessionId: histNotification.peerDataRequestSessionId
						})
					}
				}

				break
			case proto.Message.ProtocolMessage.Type.APP_STATE_SYNC_KEY_SHARE:
				const keys = protocolMsg.appStateSyncKeyShare!.keys
				if (keys?.length) {
					let newAppStateSyncKeyId = ''
					await keyStore.transaction(async () => {
						const newKeys: string[] = []
						for (const { keyData, keyId } of keys) {
							const strKeyId = Buffer.from(keyId!.keyId!).toString('base64')
							newKeys.push(strKeyId)

							if (await storeAppStateSyncKey(keyStore, strKeyId, keyData!)) {
								logger?.warn(
									{ keyId: strKeyId },
									'app state sync key id shared again with different key data, keeping both'
								)
							}

							newAppStateSyncKeyId = strKeyId
						}

						logger?.info({ newAppStateSyncKeyId, newKeys }, 'injecting new app state sync keys')
					}, meId)

					ev.emit('creds.update', { myAppStateKeyId: newAppStateSyncKeyId })
				} else {
					logger?.info({ protocolMsg }, 'recv app state sync with 0 keys')
				}

				break
			case proto.Message.ProtocolMessage.Type.REVOKE:
				ev.emit('messages.update', [
					{
						key: {
							...message.key,
							id: protocolMsg.key!.id
						},
						update: { message: null, messageStubType: WAMessageStubType.REVOKE, key: message.key }
					}
				])
				break
			case proto.Message.ProtocolMessage.Type.EPHEMERAL_SETTING:
				Object.assign(chat, {
					ephemeralSettingTimestamp: toNumber(message.messageTimestamp),
					ephemeralExpiration: protocolMsg.ephemeralExpiration || null
				})
				break
			case proto.Message.ProtocolMessage.Type.EPHEMERAL_SYNC_RESPONSE:
				if (chat.id && !isJidGroup(chat.id)) {
					Object.assign(chat, {
						ephemeralSettingTimestamp: toNumber(protocolMsg.ephemeralSettingTimestamp || message.messageTimestamp),
						ephemeralExpiration: protocolMsg.ephemeralExpiration || null,
						...(protocolMsg.disappearingMode ? { disappearingMode: protocolMsg.disappearingMode } : {})
					})
				}

				break
			case proto.Message.ProtocolMessage.Type.PEER_DATA_OPERATION_REQUEST_RESPONSE_MESSAGE:
				const response = protocolMsg.peerDataOperationRequestResponseMessage!
				if (response) {
					const peerDataOperationResult = response.peerDataOperationResult || []
					for (const result of peerDataOperationResult) {
						const retryResponse = result?.placeholderMessageResendResponse
						if (!retryResponse?.webMessageInfoBytes) {
							continue
						}

						try {
							const webMessageInfo = proto.WebMessageInfo.decode(retryResponse.webMessageInfoBytes)
							const msgId = webMessageInfo.key?.id
							const cachedData = msgId ? await placeholderResendCache?.get<Partial<WAMessage> | true>(msgId) : undefined
							if (msgId) {
								await placeholderResendCache?.del(msgId)
							}

							let finalMsg: WAMessage
							if (cachedData && typeof cachedData === 'object') {
								cachedData.message = webMessageInfo.message
								if (webMessageInfo.messageTimestamp) {
									cachedData.messageTimestamp = webMessageInfo.messageTimestamp
								}

								finalMsg = cachedData as WAMessage
							} else {
								finalMsg = webMessageInfo as WAMessage
							}

							logger?.debug({ msgId, requestId: response.stanzaId }, 'received placeholder resend')

							ev.emit('messages.upsert', {
								messages: [finalMsg],
								type: 'notify',
								requestId: response.stanzaId!
							})
							emitMemberTag(finalMsg, ev)
						} catch (err) {
							logger?.warn({ err, stanzaId: response.stanzaId }, 'failed to decode placeholder resend response')
						}
					}
				}

				break
			case proto.Message.ProtocolMessage.Type.MESSAGE_EDIT:
				ev.emit('messages.update', [
					{
						key: { ...message.key, id: protocolMsg.key?.id },
						update: {
							message: {
								editedMessage: {
									message: protocolMsg.editedMessage
								}
							},
							messageTimestamp: protocolMsg.timestampMs
								? Math.floor(toNumber(protocolMsg.timestampMs) / 1000)
								: message.messageTimestamp
						}
					}
				])
				break
			case proto.Message.ProtocolMessage.Type.GROUP_MEMBER_LABEL_CHANGE:
				emitMemberTag(message, ev)
				break
			case proto.Message.ProtocolMessage.Type.LID_MIGRATION_MAPPING_SYNC:
				const encodedPayload = protocolMsg.lidMigrationMappingSyncMessage?.encodedMappingPayload!
				const { pnToLidMappings, chatDbMigrationTimestamp } =
					proto.LIDMigrationMappingSyncPayload.decode(encodedPayload)
				logger?.debug({ pnToLidMappings, chatDbMigrationTimestamp }, 'got lid mappings and chat db migration timestamp')
				const pairs = []
				for (const { pn, latestLid, assignedLid } of pnToLidMappings) {
					const lid = latestLid || assignedLid
					pairs.push({ lid: `${lid}@lid`, pn: `${pn}@s.whatsapp.net` })
				}

				await learnLIDMappings(signalRepository, pairs)
		}
	} else if (getStickerReaction(message.message)) {
		const stickerReaction = getStickerReaction(message.message)!
		ev.emit('messages.sticker-reaction', [
			{
				key: stickerReaction.key,
				stickerReaction: { key: message.key, stickerMessage: stickerReaction.stickerMessage }
			}
		])
	} else if (content?.reactionMessage) {
		const reaction: proto.IReaction = {
			...content.reactionMessage,
			key: message.key
		}
		ev.emit('messages.reaction', [
			{
				reaction,
				key: content.reactionMessage?.key!
			}
		])
	} else if (
		content?.secretEncryptedMessage?.secretEncType ===
		proto.Message.SecretEncryptedMessage.SecretEncType.POLL_ADD_OPTION
	) {
		const encAddOption = content.secretEncryptedMessage
		const creationMsgKey = encAddOption.targetMessageKey!
		const pollMsg = await getMessage(creationMsgKey)
		if (pollMsg) {
			try {
				const meIdNormalised = jidNormalizedUser(meId)
				const pollCreatorKey = creationMsgKey.participant || creationMsgKey.remoteJid!
				const pollCreatorJid = getKeyAuthor(
					{ remoteJid: jidNormalizedUser(pollCreatorKey), fromMe: !!creationMsgKey.fromMe },
					meIdNormalised
				)
				const addonSenderJid = getKeyAuthor(message.key, meIdNormalised)
				const pollEncKey = pollMsg?.messageContextInfo?.messageSecret
				if (!pollEncKey) {
					logger?.warn({ creationMsgKey }, 'poll add-option: missing messageSecret for decryption')
				} else {
					const decrypted = decryptPollAddOptionMessage(encAddOption, {
						pollCreatorJid,
						pollMsgId: creationMsgKey.id!,
						pollEncKey,
						addonSenderJid
					})
					const pollAddOption = decrypted.pollAddOptionMessage
					if (pollAddOption?.addOption?.optionName) {
						ev.emit('messages.update', [
							{
								key: creationMsgKey,
								update: { pollAddOption }
							}
						])
					}
				}
			} catch (err) {
				logger?.warn({ err, creationMsgKey }, 'failed to decrypt poll add-option')
			}
		} else {
			logger?.warn({ creationMsgKey }, 'poll creation message not found, cannot decrypt add-option')
		}
	} else if (content?.encEventResponseMessage) {
		const encEventResponse = content.encEventResponseMessage
		const creationMsgKey = encEventResponse.eventCreationMessageKey!

		const eventMsg = await getMessage(creationMsgKey)
		if (eventMsg) {
			try {
				const meIdNormalised = jidNormalizedUser(meId)

				const eventCreatorKey = creationMsgKey.participant || creationMsgKey.remoteJid!
				const eventCreatorPn = isLidUser(eventCreatorKey)
					? await signalRepository.lidMapping.getPNForLID(eventCreatorKey)
					: eventCreatorKey
				const eventCreatorJid = getKeyAuthor(
					{ remoteJid: jidNormalizedUser(eventCreatorPn!), fromMe: meIdNormalised === eventCreatorPn },
					meIdNormalised
				)

				const responderJid = getKeyAuthor(message.key, meIdNormalised)
				const eventEncKey = eventMsg?.messageContextInfo?.messageSecret

				if (!eventEncKey) {
					logger?.warn({ creationMsgKey }, 'event response: missing messageSecret for decryption')
				} else {
					const responseMsg = decryptEventResponse(encEventResponse, {
						eventEncKey,
						eventCreatorJid,
						eventMsgId: creationMsgKey.id!,
						responderJid
					})

					const eventResponse = {
						eventResponseMessageKey: message.key,
						senderTimestampMs: responseMsg.timestampMs!,
						response: responseMsg
					}

					ev.emit('messages.update', [
						{
							key: creationMsgKey,
							update: {
								eventResponses: [eventResponse]
							}
						}
					])
				}
			} catch (err) {
				logger?.warn({ err, creationMsgKey }, 'failed to decrypt event response')
			}
		} else {
			logger?.warn({ creationMsgKey }, 'event creation message not found, cannot decrypt response')
		}
	} else if (message.messageStubType) {
		const jid = message.key?.remoteJid!
		let participants: GroupParticipant[]
		const emitParticipantsUpdate = (action: ParticipantAction) =>
			ev.emit('group-participants.update', {
				id: jid,
				author: message.key.participant!,
				authorPn: message.key.participantAlt!,
				authorUsername: message.key.participantUsername!,
				participants,
				action
			})
		const emitGroupUpdate = (update: Partial<GroupMetadata>) => {
			ev.emit('groups.update', [
				{
					id: jid,
					...update,
					author: message.key.participant ?? undefined,
					authorPn: message.key.participantAlt,
					authorUsername: message.key.participantUsername
				}
			])
		}

		const emitGroupRequestJoin = (participant: LIDMapping, action: RequestJoinAction, method: RequestJoinMethod) => {
			ev.emit('group.join-request', {
				id: jid,
				author: message.key.participant!,
				authorPn: message.key.participantAlt!,
				authorUsername: message.key.participantUsername!,
				participant: participant.lid,
				participantPn: participant.pn,
				action,
				method: method!
			})
		}

		const participantsIncludesMe = () => participants.find(jid => areJidsSameUser(meId, jid.phoneNumber))

		switch (message.messageStubType) {
			case WAMessageStubType.GROUP_PARTICIPANT_CHANGE_NUMBER:
				participants = message.messageStubParameters.map((a: any) => JSON.parse(a as string)) || []
				emitParticipantsUpdate('modify')
				break
			case WAMessageStubType.GROUP_PARTICIPANT_LEAVE:
			case WAMessageStubType.GROUP_PARTICIPANT_REMOVE:
				participants = message.messageStubParameters.map((a: any) => JSON.parse(a as string)) || []
				emitParticipantsUpdate('remove')
				if (participantsIncludesMe()) {
					chat.readOnly = true
				}

				break
			case WAMessageStubType.GROUP_PARTICIPANT_ADD:
			case WAMessageStubType.GROUP_PARTICIPANT_INVITE:
			case WAMessageStubType.GROUP_PARTICIPANT_ADD_REQUEST_JOIN:
				participants = message.messageStubParameters.map((a: any) => JSON.parse(a as string)) || []
				if (participantsIncludesMe()) {
					chat.readOnly = false
				}

				emitParticipantsUpdate('add')
				break
			case WAMessageStubType.GROUP_PARTICIPANT_DEMOTE:
				participants = message.messageStubParameters.map((a: any) => JSON.parse(a as string)) || []
				emitParticipantsUpdate('demote')
				break
			case WAMessageStubType.GROUP_PARTICIPANT_PROMOTE:
				participants = message.messageStubParameters.map((a: any) => JSON.parse(a as string)) || []
				emitParticipantsUpdate('promote')
				break
			case WAMessageStubType.GROUP_CHANGE_ANNOUNCE:
				const announceValue = message.messageStubParameters?.[0]
				emitGroupUpdate({ announce: announceValue === 'true' || announceValue === 'on' })
				break
			case WAMessageStubType.GROUP_CHANGE_RESTRICT:
				const restrictValue = message.messageStubParameters?.[0]
				emitGroupUpdate({ restrict: restrictValue === 'true' || restrictValue === 'on' })
				break
			case WAMessageStubType.GROUP_CHANGE_SUBJECT:
				const name = message.messageStubParameters?.[0]
				chat.name = name
				emitGroupUpdate({ subject: name })
				break
			case WAMessageStubType.GROUP_CHANGE_DESCRIPTION:
				const description = message.messageStubParameters?.[0]
				chat.description = description
				emitGroupUpdate({ desc: description })
				break
			case WAMessageStubType.GROUP_CHANGE_INVITE_LINK:
				const code = message.messageStubParameters?.[0]
				emitGroupUpdate({ inviteCode: code })
				break
			case WAMessageStubType.GROUP_MEMBER_ADD_MODE:
				const memberAddValue = message.messageStubParameters?.[0]
				emitGroupUpdate({ memberAddMode: memberAddValue === 'all_member_add' })
				break
			case WAMessageStubType.GROUP_MEMBERSHIP_JOIN_APPROVAL_MODE:
				const approvalMode = message.messageStubParameters?.[0]
				emitGroupUpdate({ joinApprovalMode: approvalMode === 'on' })
				break
			case WAMessageStubType.GROUP_MEMBERSHIP_JOIN_APPROVAL_REQUEST_NON_ADMIN_ADD:
				const participant = JSON.parse(message.messageStubParameters?.[0]) as LIDMapping
				const action = message.messageStubParameters?.[1] as RequestJoinAction
				const method = message.messageStubParameters?.[2] as RequestJoinMethod
				emitGroupRequestJoin(participant, action, method)
				break
		}
}

	if (Object.keys(chat).length > 1) {
		ev.emit('chats.update', [chat])
	}
}

export default processMessage
