import NodeCache from '@cacheable/node-cache'
import { randomBytes, randomUUID } from 'crypto'
import { unlink } from 'fs/promises'
import { Boom } from '@hapi/boom'
import type { LRUCache } from 'lru-cache'
import { proto } from '../../WAProto/index.js'
import { DEFAULT_CACHE_TTLS, WA_DEFAULT_EPHEMERAL } from '../Defaults'
import type {
        AnyMessageContent,
        MediaConnInfo,
        MessageReceiptType,
        ChatThemeColorOptions,
        ChatWallpaperOptions,
        MessageRelayOptions,
        MiscMessageGenerationOptions,
        PaymentInviteOptions,
        StickerPack,
        RequestPaymentOptions,
        SendPaymentOptions,
        SocketConfig,
        WAMessage,
        WAMessageKey
} from '../Types'
import { DisconnectReason, WAMessageStatus } from '../Types'
import { messageAssociationTypes } from '../Types/MessageAssociation'
import {
        aggregateMessageKeysNotFromMe,
        applyBotForwardedWrapper,
        assertMeId,
        assertMediaContent,
        bindWaitForEvent,
        buildEventResponseMessage,
        buildPollAddOptionMessage,
        decryptMediaRetryData,
        encodeNewsletterMessage,
        encodeSignedDeviceIdentity,
        encodeWAMessage,
        encryptMediaRetryRequest,
        encryptPollVote,
        encryptedStream,
        extractDeviceJids,
        generateBotHtmlResponse,
        generateMessageID,
        generateMessageIDV2,
        generateParticipantHashV2,
        generateWAMessage,
        generateWAMessageContent,
        generateWAMessageFromContent,
        getContentType,
        getKeyAuthor,
        getStatusCodeForMediaRetry,
        getUrlFromDirectPath,
        getWAUploadToServer,
        isViewOnceMessage,
        MessageRetryManager,
        normalizeMessageContent,
        parseAndInjectE2ESessions,
        prepareWAMessageMedia,
        promiseTimeout,
        sha256,
        stickerReactionContent,
        unixTimestampSeconds
} from '../Utils'
import { getUrlInfo } from '../Utils/link-preview'
import { makeKeyedMutex, makeMutex } from '../Utils/make-mutex'
import { isSameNewsletterUpload, newsletterMediaHandles } from '../Utils/newsletter-media'
import { getMessageReportingToken, shouldIncludeReportingToken } from '../Utils/reporting-utils'
import {
	reportAndBlock,
	reportChannelStatus,
	reportContact,
	reportEvent,
	reportGroup,
	reportNewsletter,
	reportSpam,
	reportStatus,
	reportTarget
} from './report'
import { SPAM_FLOWS, SPAM_REPORT_REASONS, type SpamReportOptions } from '../Types/Report'
import {
        buildMergedTcTokenIndexWrite,
        isTcTokenExpired,
        resolveIssuanceJid,
        resolveTcTokenJid,
        shouldSendNewTcToken,
        storeTcTokensFromIqResult
} from '../Utils/tc-token-utils'
import {
        areJidsSameUser,
        assertNodeErrorFree,
        type BinaryNode,
        type BinaryNodeAttributes,
        type FullJid,
        getBinaryNodeChild,
        getBinaryNodeChildren,
        isHostedLidUser,
        isHostedPnUser,
        isJidBot,
        isJidBroadcast,
        isJidGroup,
        isJidMetaAI,
        isJidNewsletter,
        isLidUser,
        isPnUser,
        jidDecode,
        jidEncode,
        jidNormalizedUser,
        type JidWithDevice,
        PSA_WID,
        S_WHATSAPP_NET
} from '../WABinary'
import { learnLIDMappings } from '../Signal/lid-mapping'
import { USyncQuery, USyncUser } from '../WAUSync'
import { deviceCacheKey, matchesDeviceRoster } from './device-cache'
import { type ChannelStatusOptions, sendChannelStatus } from './channelStatus.js'
import {
	cancelPaymentRequest,
	declinePaymentRequest,
	requestPayment,
	sendPayment,
	sendPaymentInvite
} from './payment.js'
import { sendStickerPack } from './stickerPack.js'
import { makeUsernameSocket } from './username'
import { ToxicHandler, type GroupMusicStatusContent, type GroupStatusOptions, sendGroupMusicStatus, sendGroupStatus, deleteGroupStatus } from './groupStatus.js'

export const PARTICIPANT_ENCRYPTION_BATCH_SIZE = 10

export async function mapInBatches<T, R>(
        items: readonly T[],
        worker: (item: T) => Promise<R>,
        batchSize = PARTICIPANT_ENCRYPTION_BATCH_SIZE
): Promise<R[]> {
        const effectiveBatchSize = Number.isFinite(batchSize) ? Math.max(1, Math.floor(batchSize)) : 1
        const results: R[] = []
        for (let i = 0; i < items.length; i += effectiveBatchSize) {
                const batch = items.slice(i, i + effectiveBatchSize)
                results.push(...(await Promise.all(batch.map(worker))))
                if (i + effectiveBatchSize < items.length) {
                        await new Promise(resolve => setImmediate(resolve))
                }
        }
        return results
}

const NEWSLETTER_MEDIA_TYPES = new Set([
	'audio',
	'collection',
	'document',
	'gif',
	'image',
	'ptt',
	'ptv',
	'sticker',
	'url',
	'vcard',
	'video'
])

const getNewsletterMediaPayload = (message: proto.IMessage) => {
	const key = getContentType(message)
	const payload = key && message[key]
	return payload && typeof payload === 'object' ? payload : undefined
}

export type PendingNewsletterAck = {
	mutation: boolean
	result: Promise<BinaryNode | Boom>
	finish: (ack?: BinaryNode | Boom) => void
	cancelExpiry?: () => void
	/** Callers currently waiting for this ACK. Retention does not end the entry while one is waiting. */
	waiters?: number
	/** Retention ran out while someone was waiting; the last waiter to leave ends the entry. */
	expired?: boolean
}

export const newsletterAckKey = (jid: string, id: string) => JSON.stringify([jid, id])

export const messageAckKey = (jid: string, id: string) =>
	newsletterAckKey(isJidNewsletter(jid) ? jid : jidNormalizedUser(jid), id)

const { AssociationType } = proto.MessageAssociation

// The channel delivery schema defines the HD values. WA Web currently publishes this attribute for media polls.
const newsletterAssociationTypes: Partial<Record<proto.MessageAssociation.AssociationType, string>> = {
	[AssociationType.MEDIA_POLL]: 'media_poll',
	[AssociationType.HD_IMAGE_DUAL_UPLOAD]: 'hd_image_dual_upload',
	[AssociationType.HD_VIDEO_DUAL_UPLOAD]: 'hd_video_dual_upload',
	[AssociationType.HEVC_VIDEO_DUAL_UPLOAD]: 'hevc_video_dual_upload'
}

const associateMessage = (
	message: WAMessage,
	associationType: number,
	parentKey: WAMessageKey,
	isNewsletterMutation: boolean,
	jid: string
) => {
	const edit = message.message?.protocolMessage
	// Legacy album associations are written on the outer message, including for edits.
	const attachToEdit =
		associationType !== AssociationType.MEDIA_ALBUM &&
		(isNewsletterMutation || (associationType === AssociationType.MEDIA_POLL && !!edit?.editedMessage))
	const child = attachToEdit ? edit?.editedMessage : message.message
	if (!child) return

	const { messageContextInfo, ...payload } = child
	const childContext = {
		...messageContextInfo,
		messageAssociation: { associationType, parentMessageKey: parentKey }
	}

	if (associationType === AssociationType.MEDIA_POLL) {
		const wrapped = { pollCreationOptionImageMessage: { message: payload }, messageContextInfo: childContext }
		if (attachToEdit && edit) {
			edit.editedMessage = wrapped
		} else {
			message.message = wrapped
		}
	} else if (associationType === AssociationType.HD_IMAGE_DUAL_UPLOAD && !isJidNewsletter(jid)) {
		// WA Web wraps HD images so clients that do not recognize the association skip the child.
		message.message = { associatedChildMessage: { message: payload }, messageContextInfo: childContext }
	} else {
		child.messageContextInfo = childContext
	}
}

export const makeMessagesSocket = (
	config: SocketConfig,
	pendingMessageAcks = new Map<string, PendingNewsletterAck>(),
	newsletterServerIds?: LRUCache<string, string>,
	sentMessageRecipients?: LRUCache<string, Set<string>>
) => {
        const {
                logger,
                linkPreviewImageThumbnailWidth,
                generateHighQualityLinkPreview,
                options: httpRequestOptions,
                patchMessageBeforeSending,
                cachedGroupMetadata,
                enableRecentMessageCache,
                maxMsgRetryCount,
                getMessage
        } = config
        const sock = makeUsernameSocket(config)
        const {
                ev,
                authState,
                messageMutex,
                signalRepository,
                upsertMessage,
                query,
                fetchPrivacySettings,
                sendNode,
                groupMetadata,
                groupToggleEphemeral,
                registerSocketEndHandler
        } = sock

        const getLIDForPN = signalRepository.lidMapping.getLIDForPN.bind(signalRepository.lidMapping)

        const inFlightTcTokenIssuance = new Set<string>()

        const userDevicesCache =
                config.userDevicesCache ||
                new NodeCache<FullJid[]>({
                        stdTTL: DEFAULT_CACHE_TTLS.USER_DEVICES,
                        useClones: false
                })

        const devicesMutex = makeMutex()

        const peerSessionsCache = new NodeCache<boolean>({
                stdTTL: DEFAULT_CACHE_TTLS.USER_DEVICES,
                useClones: false
        })

        const messageRetryManager = enableRecentMessageCache ? new MessageRetryManager(logger, maxMsgRetryCount) : null

        const encryptionMutex = makeKeyedMutex()

        let mediaConn: Promise<MediaConnInfo>
        const refreshMediaConn = async (forceGet = false) => {
                const media = await mediaConn
                if (!media || forceGet || new Date().getTime() - media.fetchDate.getTime() > media.ttl * 1000) {
                        mediaConn = (async () => {
                                const result = await query({
                                        tag: 'iq',
                                        attrs: {
                                                type: 'set',
                                                xmlns: 'w:m',
                                                to: S_WHATSAPP_NET
                                        },
                                        content: [{ tag: 'media_conn', attrs: {} }]
                                })
                                const mediaConnNode = getBinaryNodeChild(result, 'media_conn')!
                                const node: MediaConnInfo = {
                                        hosts: getBinaryNodeChildren(mediaConnNode, 'host').map(({ attrs }) => ({
                                                hostname: attrs.hostname!,
                                                maxContentLengthBytes: +attrs.maxContentLengthBytes!
                                        })),
                                        auth: mediaConnNode.attrs.auth!,
                                        ttl: +mediaConnNode.attrs.ttl!,
                                        fetchDate: new Date()
                                }
                                logger.debug('fetched media conn')
                                return node
                        })()
                }

                return mediaConn
        }

        const sendReceipt = async (
                jid: string,
                participant: string | undefined,
                messageIds: string[],
                type: MessageReceiptType
        ) => {
                if (!messageIds || messageIds.length === 0) {
                        throw new Boom('missing ids in receipt')
                }

                const node: BinaryNode = {
                        tag: 'receipt',
                        attrs: {
                                id: messageIds[0]!
                        }
                }
                const isReadReceipt = type === 'read' || type === 'read-self'
                if (isReadReceipt) {
                        node.attrs.t = unixTimestampSeconds().toString()
                }

                if (type === 'sender' && (isPnUser(jid) || isLidUser(jid) || isHostedPnUser(jid) || isHostedLidUser(jid))) {
                        node.attrs.recipient = jidNormalizedUser(jid)
                        node.attrs.to = participant!
                } else {
                        node.attrs.to = jid
                        if (participant) {
                                node.attrs.participant = participant
                        }
                }

                if (type) {
                        node.attrs.type = type
                }

                const remainingMessageIds = messageIds.slice(1)
                if (remainingMessageIds.length) {
                        node.content = [
                                {
                                        tag: 'list',
                                        attrs: {},
                                        content: remainingMessageIds.map(id => ({
                                                tag: 'item',
                                                attrs: { id }
                                        }))
                                }
                        ]
                }

                logger.debug({ attrs: node.attrs, messageIds }, 'sending receipt for messages')
                await sendNode(node)
        }

        const sendReceipts = async (keys: WAMessageKey[], type: MessageReceiptType) => {
                const recps = aggregateMessageKeysNotFromMe(keys)
                for (const { jid, participant, messageIds } of recps) {
                        await sendReceipt(jid, participant, messageIds, type)
                }
        }

        const readMessages = async (keys: WAMessageKey[]) => {
                const privacySettings = await fetchPrivacySettings()
                const readType = privacySettings.readreceipts === 'all' ? 'read' : 'read-self'
                await sendReceipts(keys, readType)
        }

        type DeviceWithJid = JidWithDevice & {
                jid: string
        }

        const getUSyncDevices = async (
                jids: string[],
                useCache: boolean,
                ignoreZeroDevices: boolean
        ): Promise<DeviceWithJid[]> => {
                const deviceResults: DeviceWithJid[] = []

                if (!useCache) {
                        logger.debug('not using cache for devices')
                }

                const toFetch: string[] = []

                const requests = jids
                        .map(jid => {
                                const decoded = jidDecode(jid)
                                const user = decoded?.user
                                const device = decoded?.device
                                if (user && (isJidMetaAI(jid) || isJidBot(jid))) {
                                        deviceResults.push({ user, device: typeof device === 'number' ? device : 0, jid })
                                        return null
                                }
                                const isExplicitDevice = typeof device === 'number' && device >= 0

                                if (isExplicitDevice && user) {
                                        deviceResults.push({
                                                user,
                                                device,
                                                jid
                                        })
                                        return null
                                }

                                jid = jidNormalizedUser(jid)
                                return decoded ? { jid, key: deviceCacheKey(decoded) } : null
                        })
                        .filter(jid => jid !== null)

                let mgetDevices: undefined | Record<string, FullJid[] | undefined>

                if (useCache && userDevicesCache.mget) {
                        const usersToFetch = requests.map(j => j.key)
                        mgetDevices = await userDevicesCache.mget(usersToFetch)
                }

                for (const { jid, key } of requests) {
                        if (useCache) {
                                const devices =
                                        mgetDevices?.[key] ||
                                        (userDevicesCache.mget ? undefined : await userDevicesCache.get(key))
                                if (devices && matchesDeviceRoster(key, devices)) {
                                        const devicesWithJid = devices.map(d => ({
                                                ...d,
                                                jid: jidEncode(d.user, d.server, d.device)
                                        }))
                                        deviceResults.push(...devicesWithJid)

                                        logger.trace({ key }, 'using cache for devices')
                                } else {
                                        toFetch.push(jid)
                                }
                        } else {
                                toFetch.push(jid)
                        }
                }

                if (!toFetch.length) {
                        return deviceResults
                }

                const query = new USyncQuery().withContext('message').withDeviceProtocol().withLIDProtocol()

                for (const jid of toFetch) {
                        query.withUser(new USyncUser().withId(jid))
                }

                const result = await sock.executeUSyncQuery(query)

                if (result) {
                        const lidPairs: Array<{ lid: string; pn: string }> = []
                        for (const item of result.list) {
                                const lid = typeof item.lid === 'string' ? item.lid : undefined
                                if (lid && (isLidUser(lid) || isHostedLidUser(lid)) && (isPnUser(item.id) || isHostedPnUser(item.id))) {
                                        lidPairs.push({ lid, pn: item.id })
                                } else if (lid && (isPnUser(lid) || isHostedPnUser(lid)) && (isLidUser(item.id) || isHostedLidUser(item.id))) {
                                        lidPairs.push({ lid: item.id, pn: lid })
                                } else if (item.pn && (isPnUser(item.pn) || isHostedPnUser(item.pn)) && (isLidUser(item.id) || isHostedLidUser(item.id))) {
                                        lidPairs.push({ lid: item.id, pn: item.pn })
                                }
                        }
                        if (lidPairs.length > 0) {
                                logger.trace('Storing LID maps from device call')
                                const learned = await learnLIDMappings(signalRepository, lidPairs)
                                if (learned.length > 0) {
                                        try {
                                                await assertSessions(
                                                        learned.map(mapping => mapping.lid),
                                                        true
                                                )
                                        } catch (e) {
                                                logger.warn({ e, count: learned.length }, 'failed to assert sessions for newly mapped LIDs')
                                        }
                                }
                        }

                        const extracted = extractDeviceJids(
                                result?.list,
                                authState.creds.me!.id,
                                authState.creds.me!.lid!,
                                ignoreZeroDevices
                        )
                        const deviceMap: Record<string, FullJid[]> = {}

                        for (const item of extracted) {
                                const key = deviceCacheKey(item)
                                ;(deviceMap[key] ??= []).push(item)
                                deviceResults.push({ ...item, jid: jidEncode(item.user, item.server, item.device) })
                        }

                        await devicesMutex.mutex(async () => {
                                if (userDevicesCache.mset) {
                                        await userDevicesCache.mset(Object.entries(deviceMap).map(([key, value]) => ({ key, value })))
                                } else {
                                        for (const key in deviceMap) {
                                                if (deviceMap[key]) await userDevicesCache.set(key, deviceMap[key])
                                        }
                                }
                        })

                        const userDeviceUpdates: { [userId: string]: string[] } = {}
                        for (const [key, devices] of Object.entries(deviceMap)) {
                                const first = devices[0]
                                if (first && isPnUser(key)) {
                                        userDeviceUpdates[first.user] = devices.map(d => String(d.device ?? 0))
                                }
                        }

                        if (Object.keys(userDeviceUpdates).length > 0) {
                                try {
                                        await authState.keys.set({ 'device-list': userDeviceUpdates })
                                        logger.debug(
                                                { userCount: Object.keys(userDeviceUpdates).length },
                                                'stored user device lists for bulk migration'
                                        )
                                } catch (error) {
                                        logger.warn({ error }, 'failed to store user device lists')
                                }
                        }
                }

                return deviceResults
        }

        const updateMemberLabel = (jid: string, memberLabel: string) => {
                return relayMessage(
                        jid,
                        {
                                protocolMessage: {
                                        type: proto.Message.ProtocolMessage.Type.GROUP_MEMBER_LABEL_CHANGE,
                                        memberLabel: {
                                                label: memberLabel?.slice(0, 30),
                                                labelTimestamp: unixTimestampSeconds()
                                        }
                                }
                        },
                        {
                                additionalNodes: [
                                        {
                                                tag: 'meta',
                                                attrs: {
                                                        tag_reason: 'user_update',
                                                        appdata: 'member_tag'
                                                },
                                                content: undefined
                                        }
                                ]
                        }
                )
        }

        const setChatTheme = (jid: string, theme: string | proto.Message.IChatThemeSetting, options: MessageRelayOptions = {}) => {
                const themeSetting = typeof theme === 'string' ? { colorSchemeId: theme } : theme
                return relayMessage(
                        jid,
                        {
                                protocolMessage: {
                                        type: proto.Message.ProtocolMessage.Type.CHAT_THEME_SETTING,
                                        chatThemeSetting: {
                                                settingTimestampMs: Date.now(),
                                                ...themeSetting
                                        }
                                }
                        },
                        {
                                ...options,
                                additionalAttributes: {
                                        type: 'media',
                                        ...(options.additionalAttributes || {})
                                }
                        }
                )
        }

        const setChatThemeColor = (jid: string, colorOptions: ChatThemeColorOptions = {}, options: MessageRelayOptions = {}) => {
                const toArgb = (value?: number | string) => {
                        if (value === undefined) return undefined
                        if (typeof value === 'number') return value >>> 0
                        const cleaned = value.trim().replace(/^#/, '')
                        const parsed = parseInt(cleaned, 16)
                        if (Number.isNaN(parsed)) return undefined
                        return (cleaned.length <= 6 ? 0xff000000 | parsed : parsed) >>> 0
                }
                const backgroundLightArgb = toArgb(colorOptions.backgroundLightArgb ?? colorOptions.colorLight) ?? 0xffff0000
                const backgroundDarkArgb = toArgb(colorOptions.backgroundDarkArgb ?? colorOptions.colorDark) ?? backgroundLightArgb
                return relayMessage(
                        jid,
                        {
                                protocolMessage: {
                                        type: proto.Message.ProtocolMessage.Type.CHAT_THEME_SETTING,
                                        chatThemeSetting: {
                                                settingTimestampMs: Date.now(),
                                                solidColor: {
                                                        backgroundLightArgb,
                                                        backgroundDarkArgb,
                                                        isDoodleEnabled: colorOptions.isDoodleEnabled ?? false
                                                }
                                        }
                                }
                        },
                        {
                                ...options,
                                additionalAttributes: {
                                        type: 'media',
                                        ...(options.additionalAttributes || {})
                                }
                        }
                )
        }

        const clearChatTheme = (jid: string, options: MessageRelayOptions = {}) => {
                return relayMessage(
                        jid,
                        {
                                protocolMessage: {
                                        type: proto.Message.ProtocolMessage.Type.CHAT_THEME_SETTING,
                                        chatThemeSetting: {
                                                settingTimestampMs: Date.now(),
                                                clearTheme: true
                                        }
                                }
                        },
                        {
                                ...options,
                                additionalAttributes: {
                                        type: 'media',
                                        ...(options.additionalAttributes || {})
                                }
                        }
                )
        }

        const setChatWallpaper = async (jid: string, image: Buffer | { url: string } | proto.Message.IChatCustomImageWallpaper, options: ChatWallpaperOptions & MessageRelayOptions = {}) => {
                let customImage: proto.Message.IChatCustomImageWallpaper
                if (Buffer.isBuffer(image) || (typeof image === 'object' && 'url' in image)) {
                        const { mediaKey, encFilePath, fileSha256, fileEncSha256 } = await encryptedStream(image as Buffer, 'chat-wallpaper-image', { logger })
                        let directPath: string | undefined
                        try {
                                const uploaded = await waUploadToServer(encFilePath, {
                                        mediaType: 'chat-wallpaper-image',
                                        fileEncSha256B64: fileEncSha256.toString('base64'),
                                        timeoutMs: options.mediaUploadTimeoutMs
                                })
                                directPath = uploaded.directPath
                        } finally {
                                await unlink(encFilePath).catch(() => {})
                        }
                        if (!directPath) throw new Error('wallpaper upload returned no directPath')
                        customImage = { directPath, mediaKey, fileEncSha256, fileSha256, dimLevel: options.dimLevel ?? 0 }
                } else {
                        customImage = { dimLevel: 0, ...image }
                }
                return relayMessage(
                        jid,
                        {
                                protocolMessage: {
                                        type: proto.Message.ProtocolMessage.Type.CHAT_THEME_SETTING,
                                        chatThemeSetting: {
                                                settingTimestampMs: options.settingTimestampMs ?? Date.now(),
                                                customImage
                                        }
                                }
                        },
                        {
                                ...options,
                                additionalAttributes: {
                                        type: 'media',
                                        ...(options.additionalAttributes || {})
                                }
                        }
                )
        }

        const assertSessions = async (jids: string[], force?: boolean) => {
                let didFetchNewSession = false
                const uniqueJids = [...new Set(jids)]
                const jidsRequiringFetch: string[] = []

                logger.debug({ jids }, 'assertSessions call with jids')

                for (const jid of uniqueJids) {
                        const signalId = signalRepository.jidToSignalProtocolAddress(jid)
                        const cachedSession = peerSessionsCache.get(signalId)
                        if (cachedSession !== undefined) {
                                if (cachedSession && !force) {
                                        continue
                                }
                        } else {
                                const sessionValidation = await signalRepository.validateSession(jid)
                                const hasSession = sessionValidation.exists
                                peerSessionsCache.set(signalId, hasSession)
                                if (hasSession && !force) {
                                        continue
                                }
                        }

                        jidsRequiringFetch.push(jid)
                }

                if (jidsRequiringFetch.length) {
                        const wireJids = [
                                ...jidsRequiringFetch.filter(jid => !!isLidUser(jid) || !!isHostedLidUser(jid)),
                                ...(
                                        (await signalRepository.lidMapping.getLIDsForPNs(
                                                jidsRequiringFetch.filter(jid => !!isPnUser(jid) || !!isHostedPnUser(jid))
                                        )) || []
                                ).map(a => a.lid),
                                ...jidsRequiringFetch.filter(jid => !!isJidMetaAI(jid) || !!isJidBot(jid))
                        ]

                        logger.debug({ jidsRequiringFetch, wireJids }, 'fetching sessions')
                        const result = await query({
                                tag: 'iq',
                                attrs: {
                                        xmlns: 'encrypt',
                                        type: 'get',
                                        to: S_WHATSAPP_NET
                                },
                                content: [
                                        {
                                                tag: 'key',
                                                attrs: {},
                                                content: wireJids.map(jid => {
                                                        const attrs: { [key: string]: string } = { jid }
                                                        if (force) attrs.reason = 'identity'
                                                        return { tag: 'user', attrs }
                                                })
                                        }
                                ]
                        })
                        await parseAndInjectE2ESessions(result, signalRepository)
                        didFetchNewSession = true

                        for (const wireJid of wireJids) {
                                const signalId = signalRepository.jidToSignalProtocolAddress(wireJid)
                                peerSessionsCache.set(signalId, true)
                        }
                }

                return didFetchNewSession
        }

        const sendPeerMessage = async (protocolMessage: proto.IMessage['protocolMessage']): Promise<string> => {
                if (!authState.creds.me?.id) {
                        throw new Boom('Not authenticated')
                }

                const meJid = jidNormalizedUser(authState.creds.me.id)
                const isHistorySync =
                        protocolMessage?.peerDataOperationRequestMessage?.peerDataOperationRequestType ===
                        proto.Message.PeerDataOperationRequestType.HISTORY_SYNC_ON_DEMAND

                const msgId = await relayMessage(meJid, { protocolMessage }, {
                        additionalAttributes: {
                                category: 'peer',

                                push_priority: 'high_force',
                                ...(isHistorySync ? { privacy_sensitive: '1' } : {})
                        },
                        additionalNodes: [
                                {
                                        tag: 'meta',
                                        attrs: { appdata: 'default' }
                                }
                        ]
                })

                return msgId
        }

        const sendPeerDataOperationMessage = async (
                pdoMessage: proto.Message.IPeerDataOperationRequestMessage
        ): Promise<string> => {
                return sendPeerMessage({
                        peerDataOperationRequestMessage: pdoMessage,
                        type: proto.Message.ProtocolMessage.Type.PEER_DATA_OPERATION_REQUEST_MESSAGE
                })
        }

        const requestAppStateSyncKey = async (keyIds: string[]): Promise<string> => {
                if (!keyIds?.length) {
                        throw new Boom('At least one app state sync key ID is required', { statusCode: 400 })
                }

                const msgId = await sendPeerMessage({
                        type: proto.Message.ProtocolMessage.Type.APP_STATE_SYNC_KEY_REQUEST,
                        appStateSyncKeyRequest: {
                                keyIds: keyIds.map(keyId => ({ keyId: Buffer.from(keyId, 'base64') }))
                        }
                })

                logger.info({ keyIds, msgId }, 'requested app state sync keys from phone')
                return msgId
        }


        ;(sock as any).requestMissingAppStateKeys = requestAppStateSyncKey

        const createParticipantNodes = async (
                recipientJids: string[],
                message: proto.IMessage,
                extraAttrs?: BinaryNode['attrs'],
                dsmMessage?: proto.IMessage
        ) => {
                if (!recipientJids.length) {
                        return { nodes: [] as BinaryNode[], shouldIncludeDeviceIdentity: false }
                }

                const patched = await patchMessageBeforeSending(message, recipientJids)
                const patchedMessages = Array.isArray(patched)
                        ? patched
                        : recipientJids.map(jid => ({ recipientJid: jid, message: patched }))

                let shouldIncludeDeviceIdentity = false
                const meId = authState.creds.me!.id
                const meLid = authState.creds.me?.lid
                const meLidUser = meLid ? jidDecode(meLid)?.user : null

                const encryptForRecipient = async ({ recipientJid: jid, message: patchedMessage }: any) => {
                                try {
                                        if (!jid) return null

                                        let msgToEncrypt = patchedMessage

                                        if (dsmMessage) {
                                                const { user: targetUser } = jidDecode(jid)!
                                                const { user: ownPnUser } = jidDecode(meId)!
                                                const ownLidUser = meLidUser

                                                const isOwnUser = targetUser === ownPnUser || (ownLidUser && targetUser === ownLidUser)
                                                const isExactSenderDevice = jid === meId || (meLid && jid === meLid)

                                                if (isOwnUser && !isExactSenderDevice) {
                                                        msgToEncrypt = dsmMessage
                                                        logger.debug({ jid, targetUser }, 'Using DSM for own device')
                                                }
                                        }

                                        const bytes = encodeWAMessage(msgToEncrypt)
                                        const mutexKey = jid

                                        const node = await encryptionMutex.mutex(mutexKey, async () => {
                                                const { type, ciphertext } = await signalRepository.encryptMessage({ jid, data: bytes })

                                                if (type === 'pkmsg') {
                                                        shouldIncludeDeviceIdentity = true
                                                }

                                                return {
                                                        tag: 'to',
                                                        attrs: { jid },
                                                        content: [
                                                                {
                                                                        tag: 'enc',
                                                                        attrs: { v: '2', type, ...(extraAttrs || {}) },
                                                                        content: ciphertext
                                                                }
                                                        ]
                                                }
                                        })

                                        return node
                                } catch (err) {
                                        logger.error({ jid, err }, 'Failed to encrypt for recipient')
                                        return null
                                }
                }

                const nodes = (await mapInBatches(patchedMessages as any, encryptForRecipient)).filter(
                        node => node !== null
                ) as BinaryNode[]

                if (recipientJids.length > 0 && nodes.length === 0) {
                        throw new Boom('All encryptions failed', { statusCode: 500 })
                }

                return { nodes, shouldIncludeDeviceIdentity }
        }

        const relayMessage = async (
                jid: string,
                message: proto.IMessage,
                {
                        messageId: msgId,
                        participant,
                        additionalAttributes,
                        additionalNodes,
                        useUserDevicesCache,
                        useCachedGroupMetadata,
                        statusJidList,
                        newsletterSubscriberOnly,
                        newsletterMutation,
                        newsletterMessage,
                        isSecret,
                        protected: protectedSend,
                        me: meOnly
                }: MessageRelayOptions & { newsletterMutation?: 'edit' | 'revoke'; newsletterMessage?: WAMessage }
        ) => {
                const meId = authState.creds.me!.id
                const meLid = authState.creds.me?.lid
                const isRetryResend = Boolean(participant?.jid)
                const isRecipientOnly = Boolean(participant?.jid)
                let shouldIncludeDeviceIdentity = isRetryResend
                const statusJid = 'status@broadcast'

                const { user, server } = jidDecode(jid)!
                const isGroup = server === 'g.us'
                const isStatus = jid === statusJid
                const isLid = server === 'lid'
                const isNewsletter = server === 'newsletter'
                const isGroupOrStatus = isGroup || isStatus
                const finalJid = jid

                msgId = msgId || generateMessageIDV2(meId)
                useUserDevicesCache = useUserDevicesCache !== false
                useCachedGroupMetadata = useCachedGroupMetadata !== false && !isStatus

                if ((isRecipientOnly || isSecret || protectedSend || meOnly) && !isGroup && !isStatus) {
                        additionalAttributes = {
                                ...additionalAttributes,
                                device_fanout: 'false'
                        }
                }

                const participants: BinaryNode[] = []
                const destinationJid = !isStatus ? finalJid : statusJid
                const binaryNodeContent: BinaryNode[] = []
                const devices: DeviceWithJid[] = []
                let reportingMessage: proto.IMessage | undefined

                message = applyBotForwardedWrapper(message)

                const meMsg: proto.IMessage = {
                        deviceSentMessage: {
                                destinationJid,
                                message
                        },
                        messageContextInfo: message.messageContextInfo
                }

                const extraAttrs: BinaryNodeAttributes = {}

                if (participant) {
                        if (!isGroup && !isStatus) {
                                additionalAttributes = { ...additionalAttributes, device_fanout: 'false' }
                        }

                        const { user, device } = jidDecode(participant.jid)!
                        devices.push({
                                user,
                                device,
                                jid: participant.jid
                        })
                }

                await authState.keys.transaction(async () => {
                        const associationType = message.messageContextInfo?.messageAssociation?.associationType

                        const trackParentAck = !isRetryResend && !additionalAttributes?.edit && !newsletterMutation

                        const mediaType = getMediaType(normalizeMessageContent(message) || message)
                        if (mediaType) {
                                extraAttrs['mediatype'] = mediaType
                        }

                        if (isNewsletter) {
                                const originalPayload = getNewsletterMediaPayload(normalizeMessageContent(message) ?? message)

                                const patched =
                                        newsletterMutation === 'revoke'
                                                ? {}
                                                : ((patchMessageBeforeSending ? await patchMessageBeforeSending(message, []) : message) as proto.IMessage)

                                const normalizedMessage = normalizeMessageContent(patched) ?? patched

                                const mediaType =
                                        newsletterMutation === 'edit' && normalizedMessage.extendedTextMessage?.matchedText?.trim()
                                                ? 'url'
                                                : normalizedMessage.ptvMessage
                                                        ? 'ptv'
                                                        : getMediaType(normalizedMessage)

                                const isMedia = NEWSLETTER_MEDIA_TYPES.has(mediaType)

                                const pollCreation =
                                        normalizedMessage.pollCreationMessage ??
                                        normalizedMessage.pollCreationMessageV2 ??
                                        normalizedMessage.pollCreationMessageV3 ??
                                        normalizedMessage.pollCreationMessageV5

                                const isPollResult = !!(
                                        normalizedMessage.pollResultSnapshotMessage || normalizedMessage.pollResultSnapshotMessageV3
                                )

                                const type = isMedia
                                        ? 'media'
                                        : newsletterMutation
                                                ? 'text'
                                                : pollCreation || isPollResult
                                                        ? 'poll'
                                                        : getMessageType(patched)

                                // A hook can clone a media payload or replace its upload in place,
                                // so the handle is used only while the sent payload still points at its upload.

                                const payload = getNewsletterMediaPayload(normalizedMessage)

                                const entry =
                                        (payload && newsletterMediaHandles.get(payload)) ||
                                        (originalPayload && newsletterMediaHandles.get(originalPayload))

                                const handle = entry && payload && isSameNewsletterUpload(entry, payload) ? entry.handle : undefined

                                // WA Web merges every meta attribute into one <meta> child.
                                const meta: BinaryNodeAttributes = {}

                                if (!newsletterMutation && pollCreation) {
                                        meta.polltype = 'creation'

                                        meta.contenttype = pollCreation.pollContentType === proto.Message.PollContentType.IMAGE ? 'image' : 'text'
                                } else if (!newsletterMutation && isPollResult) {
                                        meta.polltype = 'result_snapshot'
                                }

                                const associationType = patched.messageContextInfo?.messageAssociation?.associationType
                                const wireAssociation =
                                        typeof associationType === 'number' ? newsletterAssociationTypes[associationType] : undefined
                                if (!newsletterMutation && isMedia && wireAssociation) {
                                        meta.message_association_type = wireAssociation
                                }

                                if (newsletterSubscriberOnly === true && (type === 'text' || isMedia || pollCreation || isPollResult)) {
                                        meta.is_wamo_sub = 'true'
                                }

                                if (Object.keys(meta).length) {
                                        binaryNodeContent.push({ tag: 'meta', attrs: meta })
                                }

                                binaryNodeContent.push({
                                        tag: 'plaintext',
                                        attrs: isMedia ? { mediatype: mediaType } : {},
                                        ...(newsletterMutation === 'revoke' ? {} : { content: encodeNewsletterMessage(patched) })
                                })

                                const stanza: BinaryNode = {
                                        tag: 'message',
                                        attrs: {
                                                to: jid,
                                                id: msgId,

                                                type,

                                                ...(!newsletterMutation && isMedia && handle ? { media_id: handle } : {}),

                                                ...(newsletterMutation ? { edit: newsletterMutation === 'edit' ? '3' : '8' } : {}),

                                                ...(additionalAttributes || {})
                                        },
                                        content: binaryNodeContent
                                }

                                logger.debug({ msgId }, `sending newsletter message to ${jid}`)
                                const serverId = await sendWithAckTracking(stanza, !!newsletterMutation, trackParentAck)

                                if (serverId && newsletterMessage) {
                                        newsletterMessage.key.server_id = serverId
                                        newsletterMessage.status = WAMessageStatus.SERVER_ACK
                                }

                                return
                        }

                        if (associationType === AssociationType.HD_IMAGE_DUAL_UPLOAD) {
                                binaryNodeContent.push({ tag: 'meta', attrs: { message_association_type: 'hd_image_dual_upload' } })
                        }

                        if (
                                normalizeMessageContent(message)?.pinInChatMessage ||
                                normalizeMessageContent(message)?.reactionMessage ||
                                normalizeMessageContent(message)?.pollUpdateMessage
                        ) {
                                extraAttrs['decrypt-fail'] = 'hide'
                        }

                        if (isGroupOrStatus && !isRetryResend) {
                                const [groupData, senderKeyMap] = await Promise.all([
                                        (async () => {
                                                let groupData = useCachedGroupMetadata && cachedGroupMetadata ? await cachedGroupMetadata(jid) : undefined
                                                if (groupData && Array.isArray(groupData?.participants)) {
                                                        logger.trace({ jid, participants: groupData.participants.length }, 'using cached group metadata')
                                                } else if (!isStatus) {
                                                        groupData = await groupMetadata(jid)
                                                }

                                                return groupData
                                        })(),
                                        (async () => {
                                                if (!participant && !isStatus) {
                                                        const result = await authState.keys.get('sender-key-memory', [jid])
                                                        return result[jid] || {}
                                                }

                                                return {}
                                        })()
                                ])

                                const participantsList = groupData ? groupData.participants.map(p => p.id) : []

                                if (groupData?.ephemeralDuration && groupData.ephemeralDuration > 0) {
                                        additionalAttributes = {
                                                ...additionalAttributes,
                                                expiration: groupData.ephemeralDuration.toString()
                                        }
                                }

                                if (isStatus && statusJidList) {
                                        const rxParticipant = normalizeMessageContent(message)?.reactionMessage?.key?.participant || ''
                                        if (rxParticipant.endsWith('@lid')) {
                                                const lidOnly = statusJidList.filter(j => typeof j === 'string' && j.endsWith('@lid'))
                                                participantsList.push(...(lidOnly.length ? lidOnly : statusJidList))
                                        } else if (rxParticipant.endsWith('@s.whatsapp.net')) {
                                                const pnOnly = statusJidList.filter(j => typeof j === 'string' && j.endsWith('@s.whatsapp.net'))
                                                participantsList.push(...(pnOnly.length ? pnOnly : statusJidList))
                                        } else {
                                                participantsList.push(...statusJidList)
                                        }
                                }

                                if (sentMessageRecipients && !participant && (isGroup || isStatus)) {
                                        const recipients = new Set<string>()
                                        const addRecipient = (jid: string | undefined | null) => {
                                                if (jid) {
                                                        recipients.add(jidNormalizedUser(jid))
                                                }
                                        }
                                        for (const p of groupData?.participants || []) {
                                                addRecipient(p.id)
                                                addRecipient((p as any).lid)
                                                addRecipient((p as any).phoneNumber)
                                        }
                                        for (const jid of statusJidList || []) {
                                                addRecipient(jid)
                                        }
                                        for (const jid of participantsList) {
                                                addRecipient(jid)
                                        }
                                        if (recipients.size) {
                                                sentMessageRecipients.set(`${destinationJid}\u0000${msgId}`, recipients)
                                        }
                                }

                                const additionalDevices = await getUSyncDevices(participantsList, !!useUserDevicesCache, false)
                                const senderDevice = jidDecode(meId)!.device ?? 0
                                const meLidUser = meLid ? jidDecode(meLid)?.user : undefined
                                const mePnUser = jidDecode(meId)?.user
                                for (const device of additionalDevices) {
                                        const decodedDevice = jidDecode(device.jid)
                                        const lidDomain =
                                                decodedDevice?.server === 'lid' || decodedDevice?.server === 'hosted.lid'
                                        const ownUser = lidDomain ? meLidUser : mePnUser
                                        const isOwn = !!ownUser && decodedDevice?.user === ownUser
                                        if ((device.device ?? 0) !== senderDevice || !isOwn) {
                                                devices.push(device)
                                        }
                                }

                                if (isGroup) {
                                        additionalAttributes = {
                                                ...additionalAttributes,
                                                addressing_mode: groupData?.addressingMode || 'lid'
                                        }
                                }

                                const patched = await patchMessageBeforeSending(message)
                                if (Array.isArray(patched)) {
                                        throw new Boom('Per-jid patching is not supported in groups')
                                }

                                const bytes = encodeWAMessage(patched)
                                reportingMessage = patched
                                const inferredStatusMode = isStatus && participantsList.length > 0 && participantsList.every(p => typeof p === 'string' && p.endsWith('@s.whatsapp.net')) ? 'pn' : 'lid'
                                const groupAddressingMode = additionalAttributes?.['addressing_mode'] || groupData?.addressingMode || inferredStatusMode
                                const groupSenderIdentity = groupAddressingMode === 'lid' && meLid ? meLid : meId

                                const { ciphertext, senderKeyDistributionMessage } = await signalRepository.encryptGroupMessage({
                                        group: destinationJid,
                                        data: bytes,
                                        meId: groupSenderIdentity
                                })

                                const senderKeyRecipients: string[] = []
                                for (const device of devices) {
                                        const deviceJid = device.jid
                                        const hasKey = !!senderKeyMap[deviceJid]
                                        if (
                                                (!hasKey || !!participant) &&
                                                !isHostedLidUser(deviceJid) &&
                                                !isHostedPnUser(deviceJid) &&
                                                device.device !== 99
                                        ) {
                                                senderKeyRecipients.push(deviceJid)
                                        }
                                }

                                if (senderKeyRecipients.length) {
                                        logger.debug({ senderKeyJids: senderKeyRecipients }, 'sending new sender key')

                                        const senderKeyMsg: proto.IMessage = {
                                                senderKeyDistributionMessage: {
                                                        axolotlSenderKeyDistributionMessage: senderKeyDistributionMessage,
                                                        groupId: destinationJid
                                                }
                                        }

                                        const senderKeySessionTargets = senderKeyRecipients
                                        await assertSessions(senderKeySessionTargets)

                                        const result = await createParticipantNodes(senderKeyRecipients, senderKeyMsg, extraAttrs)
                                        shouldIncludeDeviceIdentity = shouldIncludeDeviceIdentity || result.shouldIncludeDeviceIdentity

                                        participants.push(...result.nodes)

                                        for (const { attrs } of result.nodes) {
                                                if (attrs.jid) {
                                                        senderKeyMap[attrs.jid] = true
                                                }
                                        }
                                }

                                binaryNodeContent.push({
                                        tag: 'enc',
                                        attrs: { v: '2', type: 'skmsg', ...extraAttrs },
                                        content: ciphertext
                                })

                                await authState.keys.set({ 'sender-key-memory': { [jid]: senderKeyMap } })
                        } else {
                                let ownId = meId
                                if (isLid && meLid) {
                                        ownId = meLid
                                        logger.debug({ to: jid, ownId }, 'Using LID identity for @lid conversation')
                                } else {
                                        logger.debug({ to: jid, ownId }, 'Using PN identity for @s.whatsapp.net conversation')
                                }

                                const { user: ownUser } = jidDecode(ownId)!
                                if (!participant) {
                                        const patchedForReporting = await patchMessageBeforeSending(message, [jid])
                                        reportingMessage = Array.isArray(patchedForReporting)
                                                ? patchedForReporting.find(item => item.recipientJid === jid) || patchedForReporting[0]
                                                : patchedForReporting
                                }

                                if (!isRetryResend) {
                                        const targetUserServer = isLid ? 'lid' : 's.whatsapp.net'
                                        devices.push({
                                                user,
                                                device: 0,
                                                jid: jidEncode(user, targetUserServer, 0)
                                        })

                                        if (user !== ownUser) {
                                                const ownUserServer = isLid ? 'lid' : 's.whatsapp.net'
                                                const ownUserForAddressing = isLid && meLid ? jidDecode(meLid)!.user : jidDecode(meId)!.user

                                                devices.push({
                                                        user: ownUserForAddressing,
                                                        device: 0,
                                                        jid: jidEncode(ownUserForAddressing, ownUserServer, 0)
                                                })
                                        }

                                        if (additionalAttributes?.['category'] !== 'peer') {
                                                devices.length = 0

                                                const senderIdentity =
                                                        isLid && meLid
                                                                ? jidEncode(jidDecode(meLid)?.user!, 'lid', undefined)
                                                                : jidEncode(jidDecode(meId)?.user!, 's.whatsapp.net', undefined)

                                                const sessionDevices = await getUSyncDevices([senderIdentity, jid], true, false)
                                                devices.push(...sessionDevices)

                                                logger.debug(
                                                        {
                                                                deviceCount: devices.length,
                                                                devices: devices.map(d => `${d.user}:${d.device}@${jidDecode(d.jid)?.server}`)
                                                        },
                                                        'Device enumeration complete with unified addressing'
                                                )
                                        }
                                }

                                const allRecipients: string[] = []
                                const meRecipients: string[] = []
                                const otherRecipients: string[] = []
                                const { user: mePnUser } = jidDecode(meId)!
                                const { user: meLidUser } = meLid ? jidDecode(meLid)! : { user: null }

                                for (const { user, jid } of devices) {
                                        const isExactSenderDevice = jid === meId || (meLid && jid === meLid)
                                        if (isExactSenderDevice) {
                                                logger.debug({ jid, meId, meLid }, 'Skipping exact sender device (whatsmeow pattern)')
                                                continue
                                        }

                                        const isMe = user === mePnUser || user === meLidUser
                                        const hasDevice = jid.includes(':')

                                        if (isRecipientOnly && isMe) continue
                                        if (isSecret && !(!isMe && !hasDevice)) continue
                                        if (protectedSend && !isMe && hasDevice) continue
                                        if (meOnly && !isMe) continue

                                        if (isMe) {
                                                meRecipients.push(jid)
                                        } else {
                                                otherRecipients.push(jid)
                                        }

                                        allRecipients.push(jid)
                                }

                                await assertSessions(allRecipients)

                                const [
                                        { nodes: meNodes, shouldIncludeDeviceIdentity: s1 },
                                        { nodes: otherNodes, shouldIncludeDeviceIdentity: s2 }
                                ] = await Promise.all([
                                        createParticipantNodes(
                                                meRecipients,
                                                additionalAttributes?.['category'] === 'peer' ? message : meMsg || message,
                                                extraAttrs
                                        ),
                                        createParticipantNodes(otherRecipients, message, extraAttrs, meMsg)
                                ])

                                if (
                                        isLid &&
                                        user !== mePnUser &&
                                        user !== meLidUser &&
                                        !isRetryResend &&
                                        !isSecret &&
                                        !protectedSend &&
                                        !meOnly &&
                                        additionalAttributes?.['category'] !== 'peer'
                                ) {
                                        const targetEncrypted = otherNodes.some(
                                                node =>
                                                        jidDecode(node.attrs?.jid || '')?.user === user &&
                                                        Array.isArray(node.content) &&
                                                        node.content.some(
                                                                child => child.tag === 'enc' && child.content instanceof Uint8Array && child.content.length > 0
                                                        )
                                        )
                                        if (!targetEncrypted) {
                                                throw new Boom('LID recipient has no encrypted destination device', { statusCode: 422 })
                                        }
                                }

                                participants.push(...meNodes)
                                participants.push(...otherNodes)

                                if (meRecipients.length > 0 || otherRecipients.length > 0) {
                                        extraAttrs['phash'] = generateParticipantHashV2([...meRecipients, ...otherRecipients])
                                }

                                shouldIncludeDeviceIdentity = shouldIncludeDeviceIdentity || s1 || s2
                        }

                        if (isRetryResend) {
                                const isParticipantLid = isLidUser(participant!.jid)
                                const isMe = areJidsSameUser(participant!.jid, isParticipantLid ? meLid : meId)

                                let messageToSend = message
                                if (isGroupOrStatus) {
                                        let groupSenderIdentity: string | undefined
                                        if (meLid && (await signalRepository.hasSenderKey({ group: destinationJid, meId: meLid }))) {
                                                groupSenderIdentity = meLid
                                        } else if (await signalRepository.hasSenderKey({ group: destinationJid, meId })) {
                                                groupSenderIdentity = meId
                                        }

                                        if (groupSenderIdentity) {
                                                try {
                                                        const skdm = await signalRepository.getSenderKeyDistributionMessage({
                                                                group: destinationJid,
                                                                meId: groupSenderIdentity
                                                        })
                                                        messageToSend = {
                                                                ...message,
                                                                senderKeyDistributionMessage: {
                                                                        groupId: destinationJid,
                                                                        axolotlSenderKeyDistributionMessage: skdm
                                                                }
                                                        }
                                                } catch (err) {
                                                        logger.warn({ err, jid: destinationJid }, 'failed to build SKDM for retry, sending without it')
                                                }
                                        }
                                }

                                const encodedMessageToSend = isMe
                                        ? encodeWAMessage({
                                                        deviceSentMessage: {
                                                                destinationJid,
                                                                message: messageToSend
                                                        }
                                                })
                                        : encodeWAMessage(messageToSend)

                                const { type, ciphertext: encryptedContent } = await signalRepository.encryptMessage({
                                        data: encodedMessageToSend,
                                        jid: participant!.jid
                                })

                                binaryNodeContent.push({
                                        tag: 'enc',
                                        attrs: {
                                                v: '2',
                                                type,
                                                ...extraAttrs,
                                                count: participant!.count.toString()
                                        },
                                        content: encryptedContent
                                })
                        }

                        if (participants.length) {
                                if (additionalAttributes?.['category'] === 'peer') {
                                        const peerNode = participants[0]?.content?.[0] as BinaryNode
                                        if (peerNode) {
                                                binaryNodeContent.push(peerNode)
                                        }
                                } else {
                                        binaryNodeContent.push({
                                                tag: 'participants',
                                                attrs: {},

                                                content: participants
                                        })
                                }
                        }

                        const peerRecipientAttrs: BinaryNodeAttributes = {}
                        const isPeerCategory = additionalAttributes?.['category'] === 'peer'
                        if (
                                !isGroupOrStatus &&
                                !isNewsletter &&
                                !isPeerCategory &&
                                !isJidBroadcast(destinationJid) &&
                                (isPnUser(destinationJid) || isLidUser(destinationJid) || isHostedPnUser(destinationJid) || isHostedLidUser(destinationJid)) &&
                                !additionalAttributes?.['peer_recipient_pn'] &&
                                !additionalAttributes?.['peer_recipient_lid']
                        ) {
                                if (isLidUser(destinationJid) || isHostedLidUser(destinationJid)) {
                                        const peerPn = await signalRepository.lidMapping
                                                .getPNForLID(destinationJid)
                                                .catch(() => null)
                                        const normalizedPeerPn = peerPn ? jidNormalizedUser(peerPn) : undefined
                                        if (normalizedPeerPn && (isPnUser(normalizedPeerPn) || isHostedPnUser(normalizedPeerPn))) {
                                                peerRecipientAttrs.peer_recipient_pn = normalizedPeerPn
                                        }
                                } else {
                                        const peerLid = await signalRepository.lidMapping
                                                .getLIDForPN(jidNormalizedUser(destinationJid), { useUSync: false })
                                                .catch(() => null)
                                        const normalizedPeerLid = peerLid ? jidNormalizedUser(peerLid) : undefined
                                        if (normalizedPeerLid && (isLidUser(normalizedPeerLid) || isHostedLidUser(normalizedPeerLid))) {
                                                peerRecipientAttrs.peer_recipient_lid = normalizedPeerLid
                                        }
                                }
                        }

                        const stanza: BinaryNode = {
                                tag: 'message',
                                attrs: {
                                        id: msgId,
                                        to: destinationJid,
                                        type: getMessageType(message),
                                        ...peerRecipientAttrs,
                                        ...(additionalAttributes || {})
                                },
                                content: binaryNodeContent
                        }

                        if (participant) {
                                if (isJidGroup(destinationJid)) {
                                        stanza.attrs.to = destinationJid
                                        stanza.attrs.participant = participant.jid
                                } else if (areJidsSameUser(participant.jid, meId)) {
                                        stanza.attrs.to = participant.jid
                                        stanza.attrs.recipient = destinationJid
                                } else {
                                        stanza.attrs.to = participant.jid
                                }
                        } else {
                                stanza.attrs.to = destinationJid
                        }

                        if (shouldIncludeDeviceIdentity) {
                                ;(stanza.content as BinaryNode[]).push({
                                        tag: 'device-identity',
                                        attrs: {},
                                        content: encodeSignedDeviceIdentity(authState.creds.account!, true)
                                })

                                logger.debug({ jid }, 'adding device identity')
                        }

                        if (isViewOnceMessage(message)) {
                                ;(stanza.content as BinaryNode[]).push({ tag: 'meta', attrs: { view_once: 'true' } })
                        }

                        if (
                                !isNewsletter &&
                                !isRetryResend &&
                                reportingMessage?.messageContextInfo?.messageSecret &&
                                shouldIncludeReportingToken(reportingMessage)
                        ) {
                                try {
                                        const encoded = encodeWAMessage(reportingMessage)
                                        const reportingKey: WAMessageKey = {
                                                id: msgId,
                                                fromMe: true,
                                                remoteJid: destinationJid,
                                                participant: participant?.jid
                                        }
                                        const reportingNode = await getMessageReportingToken(encoded, reportingMessage, reportingKey)
                                        if (reportingNode) {
                                                ;(stanza.content as BinaryNode[]).push(reportingNode)
                                                logger.trace({ jid }, 'added reporting token to message')
                                        }
                                } catch (error: any) {
                                        logger.warn({ jid, trace: error?.stack }, 'failed to attach reporting token')
                                }
                        }

                        const isPeerMessage = additionalAttributes?.['category'] === 'peer'
                        const is1on1Send = !isGroup && !isRetryResend && !isStatus && !isNewsletter && !isPeerMessage

                        const tcTokenJid = is1on1Send ? await resolveTcTokenJid(destinationJid, getLIDForPN) : destinationJid
                        const contactTcTokenData = is1on1Send ? await authState.keys.get('tctoken', [tcTokenJid]) : {}
                        const existingTokenEntry = contactTcTokenData[tcTokenJid]
                        let tcTokenBuffer = existingTokenEntry?.token

                        if (tcTokenBuffer?.length && isTcTokenExpired(existingTokenEntry?.timestamp)) {
                                logger.debug({ jid: destinationJid, timestamp: existingTokenEntry?.timestamp }, 'tctoken expired, clearing')
                                tcTokenBuffer = undefined
                                const cleared =
                                        existingTokenEntry?.senderTimestamp !== undefined
                                                ? { token: Buffer.alloc(0), senderTimestamp: existingTokenEntry.senderTimestamp }
                                                : null
                                try {
                                        await authState.keys.set({ tctoken: { [tcTokenJid]: cleared } })
                                } catch (err: any) {
                                        logger.debug({ jid: destinationJid, err: err?.message }, 'failed to persist tctoken expiry cleanup')
                                }
                        }

                        if (tcTokenBuffer?.length && sock.serverProps.privacyTokenOn1to1) {
                                ;(stanza.content as BinaryNode[]).push({
                                        tag: 'tctoken',
                                        attrs: {},
                                        content: tcTokenBuffer
                                })
                        }

                        const normalizedForButton = normalizeMessageContent(message)
                        const buttonType = getButtonType(normalizedForButton)
                        if (!isNewsletter && buttonType && !isStatus) {
                                const bizNodes = getAdditionalNode(buttonType)
                                ;(stanza.content as BinaryNode[]).push(...bizNodes)
                        }

                        if (additionalNodes && additionalNodes.length > 0) {
                                ;(stanza.content as BinaryNode[]).push(...additionalNodes)
                        }

                        const normalizedForMeta = normalizeMessageContent(message)
                        const hasMetaNode = (stanza.content as BinaryNode[]).some(node => node.tag === 'meta')
                        if (!hasMetaNode && normalizedForMeta?.eventInviteMessage) {
                                ;(stanza.content as BinaryNode[]).push({
                                        tag: 'meta',
                                        attrs: { context_source: 'event_invitation' }
                                })
                        } else if (!hasMetaNode && normalizedForMeta?.encEventResponseMessage) {
                                ;(stanza.content as BinaryNode[]).push({
                                        tag: 'meta',
                                        attrs: { event_type: 'response' }
                                })
                        } else if (!hasMetaNode && normalizedForMeta?.pollUpdateMessage?.vote) {
                                ;(stanza.content as BinaryNode[]).push({
                                        tag: 'meta',
                                        attrs: { polltype: 'vote', content_type: 'add_on' }
                                })
                        }

                        logger.debug({ msgId }, `sending message to ${participants.length} devices`)

                        if (trackParentAck) {
                                await sendWithAckTracking(stanza, false, true)
                        } else {
                                await sendNode(stanza)
                        }

                        const isProtocolMsg = !!normalizeMessageContent(message)?.protocolMessage
                        const isBotOrPSA = destinationJid === PSA_WID || isJidBot(destinationJid) || isJidMetaAI(destinationJid)
                        if (
                                is1on1Send &&
                                !isProtocolMsg &&
                                !isBotOrPSA &&
                                shouldSendNewTcToken(existingTokenEntry?.senderTimestamp) &&
                                !inFlightTcTokenIssuance.has(tcTokenJid)
                        ) {
                                inFlightTcTokenIssuance.add(tcTokenJid)
                                const issueTimestamp = unixTimestampSeconds()
                                const getPNForLID = signalRepository.lidMapping.getPNForLID.bind(signalRepository.lidMapping)
                                resolveIssuanceJid(destinationJid, sock.serverProps.lidTrustedTokenIssueToLid, getLIDForPN, getPNForLID)
                                        .then(issueJid => issuePrivacyTokens([issueJid], issueTimestamp))
                                        .then(async result => {
                                                await storeTcTokensFromIqResult({
                                                        result,
                                                        fallbackJid: tcTokenJid,
                                                        keys: authState.keys,
                                                        getLIDForPN
                                                })

                                                const currentData = await authState.keys.get('tctoken', [tcTokenJid])
                                                const currentEntry = currentData[tcTokenJid]
                                                const indexWrite = await buildMergedTcTokenIndexWrite(authState.keys, [tcTokenJid])
                                                await authState.keys.set({
                                                        tctoken: {
                                                                [tcTokenJid]: {
                                                                        token: Buffer.alloc(0),
                                                                        ...currentEntry,
                                                                        senderTimestamp: issueTimestamp
                                                                },
                                                                ...indexWrite
                                                        }
                                                })
                                        })
                                        .catch(err => {
                                                logger.debug({ jid: destinationJid, err: err?.message }, 'fire-and-forget tctoken issuance failed')
                                        })
                                        .finally(() => {
                                                inFlightTcTokenIssuance.delete(tcTokenJid)
                                        })
                        }

                        if (messageRetryManager && !participant) {
                                messageRetryManager.addRecentMessage(destinationJid, msgId, message)
                        }
                }, meId)

                return msgId
        }

        const getButtonType = (msg: proto.IMessage | null | undefined): string | null => {
                if (!msg) return null
                if (msg.listMessage) return 'list'
                if (msg.interactiveMessage?.nativeFlowMessage?.buttons?.[0]?.name === 'review_and_pay') return 'review_and_pay'
                if (msg.interactiveMessage?.nativeFlowMessage?.buttons?.[0]?.name === 'review_order') return 'review_order'
                if (msg.interactiveMessage?.nativeFlowMessage?.buttons?.[0]?.name === 'payment_info') return 'payment_info'
                if (msg.interactiveMessage?.nativeFlowMessage?.buttons?.[0]?.name === 'payment_status') return 'payment_status'
                if (msg.interactiveMessage?.nativeFlowMessage?.buttons?.[0]?.name === 'payment_method') return 'payment_method'
                if (msg.interactiveMessage && (msg.interactiveMessage.nativeFlowMessage || msg.interactiveMessage.carouselMessage)) return 'interactive'
                if (msg.interactiveMessage?.nativeFlowMessage) return 'native_flow'
                return null
        }

        const getAdditionalNode = (name: string): BinaryNode[] => {
                const ts = unixTimestampSeconds() - 77980457
                const orderResponseName: Record<string, string> = {
                        review_and_pay: 'order_details',
                        review_order: 'order_status',
                        payment_info: 'payment_info',
                        payment_status: 'payment_status',
                        payment_method: 'payment_method'
                }
                const flowName: Record<string, string> = {
                        cta_catalog: 'cta_catalog',
                        mpm: 'mpm',
                        call_request: 'call_permission_request',
                        view_catalog: 'automated_greeting_message_view_catalog',
                        wa_pay_detail: 'wa_payment_transaction_details',
                        send_location: 'send_location'
                }
                if (name === 'list') {
                        return [{ tag: 'biz', attrs: {}, content: [{ tag: 'list', attrs: { type: 'product_list', v: '2' } }] }]
                } else if (orderResponseName[name]) {
                        return [{ tag: 'biz', attrs: { native_flow_name: orderResponseName[name] }, content: [] }]
                } else if (flowName[name] || name === 'interactive' || name === 'buttons') {
                        return [{
                                tag: 'biz',
                                attrs: { actual_actors: '2', host_storage: '2', privacy_mode_ts: `${ts}` },
                                content: [
                                        { tag: 'engagement', attrs: { customer_service_state: 'open', conversation_state: 'open' }, content: [] },
                                        {
                                                tag: 'interactive',
                                                attrs: { type: 'native_flow', v: '1' },
                                                content: [{ tag: 'native_flow', attrs: { v: '9', name: flowName[name] ?? 'mixed' }, content: [] }]
                                        }
                                ]
                        }]
                }
                return [{
                        tag: 'biz',
                        attrs: { actual_actors: '2', host_storage: '2', privacy_mode_ts: `${ts}` },
                        content: [{ tag: 'engagement', attrs: { customer_service_state: 'open', conversation_state: 'open' }, content: [] }]
                }]
        }

        const ackTimeout = config.defaultQueryTimeoutMs

        const ackRetention = 2 * (ackTimeout || 60_000)

        const waitForAck = async (entry: PendingNewsletterAck) => {
                if (!ackTimeout) {
                        entry.cancelExpiry?.()
                }

                entry.waiters = (entry.waiters ?? 0) + 1

                let ack: BinaryNode | Boom

                try {
                        ack = await promiseTimeout<BinaryNode | Boom>(ackTimeout, resolve => {
                                void entry.result.then(resolve)
                        })
                } finally {
                        entry.waiters--

                        if (!entry.waiters && entry.expired) {
                                entry.finish()
                        }
                }

                if (ack instanceof Boom) {
                        throw ack
                }

                assertNodeErrorFree(ack)

                if (ack.attrs.error) {
                        throw new Boom('Server rejected the message', { statusCode: Number(ack.attrs.error) || 502 })
                }
        }

        const sendWithAckTracking = async (stanza: BinaryNode, mutation: boolean, trackParentAck: boolean) => {
                // Both channels and caller-supplied message IDs can reuse an ID across destinations.
                const jid = stanza.attrs.to!

                const key = messageAckKey(jid, stanza.attrs.id!)

                const isNewsletter = isJidNewsletter(jid)

                const pending = pendingMessageAcks.get(key)

                if (mutation && pending && !pending.mutation) {
                        await waitForAck(pending)
                }

                if (pendingMessageAcks.has(key)) {
                        if (!isNewsletter) {
                                await sendNode(stanza)
                                return
                        }

                        throw new Boom('A channel operation is already awaiting acknowledgement for this message', { statusCode: 409 })
                }

                if (isNewsletter && !mutation) {
                        newsletterServerIds?.delete(key)
                }

                let response: BinaryNode | Boom | undefined

                let settled = false

                let finish!: PendingNewsletterAck['finish']

                const result = new Promise<BinaryNode | Boom>(resolve => {
                        finish = ack => {
                                if (settled) return

                                settled = true

                                response = ack

                                clearTimeout(expiry)

                                if (pendingMessageAcks.get(key) === entry) {
                                        pendingMessageAcks.delete(key)
                                }

                                resolve(
                                        ack ??
                                                new Boom(
                                                        isNewsletter
                                                                ? 'Timed out waiting for a channel acknowledgement'
                                                                : 'Timed out waiting for a message acknowledgement',
                                                        {
                                                                statusCode: DisconnectReason.timedOut
                                                        }
                                                )
                                )
                        }
                })

                // A child may still be waiting when query timeouts are disabled.
                // A child that is still waiting keeps the entry until its own deadline.
                const expire = () => {
                        if (entry.waiters) {
                                entry.expired = true
                        } else {
                                finish()
                        }
                }

                const expiry = trackParentAck && !ackTimeout ? undefined : setTimeout(expire, ackRetention)

                expiry?.unref()

                const entry: PendingNewsletterAck = { mutation, result, finish, cancelExpiry: () => clearTimeout(expiry) }

                pendingMessageAcks.set(key, entry)

                try {
                        const sending = sendNode(stanza)

                        await (mutation ? Promise.all([sending, waitForAck(entry)]) : sending)
                } catch (err) {
                        const retainMutation = mutation && err instanceof Boom && err.output.statusCode === DisconnectReason.timedOut

                        if (!retainMutation && pendingMessageAcks.get(key) === entry) {
                                finish()
                        }

                        throw err
                }

                // Use only the ACK captured by this send, even if the same ID has since been reused.
                if (response && !(response instanceof Boom) && !response.attrs.error && !getBinaryNodeChild(response, 'error')) {
                        return response.attrs.server_id
                }
        }

        const clearMessageAcks = () => {
                const error = new Boom('Connection Closed', { statusCode: DisconnectReason.connectionClosed })

                for (const pending of pendingMessageAcks.values()) {
                        pending.finish(error)
                }
        }

        registerSocketEndHandler(clearMessageAcks)

        const getMessageType = (message: proto.IMessage) => {
                const normalizedMessage = normalizeMessageContent(message)
                if (!normalizedMessage) return 'text'

                if (normalizedMessage.reactionMessage || normalizedMessage.encReactionMessage) {
                        return 'reaction'
                }

                if (
                        normalizedMessage.pollCreationMessage ||
                        normalizedMessage.pollCreationMessageV2 ||
                        normalizedMessage.pollCreationMessageV3 ||
                        normalizedMessage.pollCreationMessageV5 ||
                        normalizedMessage.pollResultSnapshotMessage ||
                        normalizedMessage.pollResultSnapshotMessageV3 ||
                        normalizedMessage.pollUpdateMessage ||
                        Number(normalizedMessage.secretEncryptedMessage?.secretEncType) === 5
                ) {
                        return 'poll'
                }

                if (normalizedMessage.eventMessage || normalizedMessage.encEventResponseMessage) {
                        return 'event'
                }

                if (getMediaType(normalizedMessage) !== '') {
                        return 'media'
                }

                return 'text'
        }

        const getMediaType = (message: proto.IMessage) => {
                if (message.albumMessage) {
                        return 'collection'
                } else if (message.imageMessage) {
                        return 'image'
                } else if (message.videoMessage) {
                        return message.videoMessage.gifPlayback ? 'gif' : 'video'
                } else if (message.audioMessage) {
                        return message.audioMessage.ptt ? 'ptt' : 'audio'
                } else if (message.contactMessage) {
                        return 'vcard'
                } else if (message.documentMessage) {
                        return 'document'
                } else if (message.contactsArrayMessage) {
                        return 'contact_array'
                } else if (message.locationMessage) {
                        return 'location'
                } else if (message.ptvMessage) {
                        return 'ptv'
                } else if (message.eventInviteMessage) {
                        return 'event_invite'
                } else if (message.stickerPackMessage) {
                        return 'sticker_pack'
                } else if (message.messageHistoryBundle) {
                        return 'group_history'
                } else if (message.liveLocationMessage) {
                        return 'livelocation'
                } else if (message.stickerMessage) {
                        return 'sticker'
                } else if (message.listMessage) {
                        return 'list'
                } else if (message.listResponseMessage) {
                        return 'list_response'
                } else if (message.buttonsResponseMessage) {
                        return 'buttons_response'
                } else if (message.orderMessage) {
                        return 'order'
                } else if (message.productMessage) {
                        return 'product'
                } else if (message.interactiveResponseMessage) {
                        return 'native_flow_response'
                } else if (message.groupInviteMessage) {
                        return 'url'
                } else if (message.protocolMessage?.chatThemeSetting) {
                        return 'chat_theme'
                }

                return ''
        }

        const issuePrivacyTokens = async (jids: string[], timestamp?: number) => {
                const t = (timestamp ?? unixTimestampSeconds()).toString()
                const result = await query({
                        tag: 'iq',
                        attrs: {
                                to: S_WHATSAPP_NET,
                                type: 'set',
                                xmlns: 'privacy'
                        },
                        content: [
                                {
                                        tag: 'tokens',
                                        attrs: {},
                                        content: jids.map(jid => ({
                                                tag: 'token',
                                                attrs: {
                                                        jid: jidNormalizedUser(jid),
                                                        t,
                                                        type: 'trusted_contact'
                                                }
                                        }))
                                }
                        ]
                })

                return result
        }

        const waUploadToServer = getWAUploadToServer(config, refreshMediaConn)

        const toxicHandler = new ToxicHandler(
                waUploadToServer,
                relayMessage,
                config as any,
                sock
        )

        const waitForMsgMediaUpdate = bindWaitForEvent(ev, 'messages.media-update')

        const getDeviceMode = (): string => {
                const platform = authState.creds.platform || ''
                return platform.toLowerCase()
        }

        const isIOSDevice = (): boolean => {
                const platform = getDeviceMode()
                return platform === 'ios' || platform === 'smbi'
        }

        const sendInteractive = async (
                jid: string,
                text: string,
                options: { title?: string; subtitle?: string; footer?: string; buttonName?: string; quoted?: WAMessage } = {}
        ) => {
                if (isIOSDevice()) {
                        return relayMessage(
                                jid,
                                { conversation: text },
                                { messageId: generateMessageIDV2(sock.user?.id), quoted: options.quoted }
                        )
                }

                const { title = 'Bot', subtitle = '', footer = 'In-app signup', buttonName = 'inapp_signup', quoted } = options
                const interactiveContent = await toxicHandler.handleInteractiveButtons(
                        {
                                text,
                                title,
                                subtitle,
                                footer,
                                interactiveButtons: [
                                        {
                                                name: buttonName,
                                                buttonParamsJson: JSON.stringify({})
                                        }
                                ]
                        } as any,
                        jid,
                        quoted
                )
                const interactiveMsg = await generateWAMessageFromContent(jid, interactiveContent, {
                        quoted,
                        userJid: authState.creds.me!.id
                } as any)
                return relayMessage(jid, interactiveMsg.message!, { messageId: interactiveMsg.key.id! })
        }


	const richMenu = async (
		target: string,
		content: {
			header?: {
				disclaimer?: boolean
				disclaimerText?: string
				image?: { url?: string; inline?: boolean; mime_type?: string; width?: number; height?: number }
				title?: string
			}
			body?: {
				cards?: Array<{ title?: string; buttons?: string[]; toast?: string }>
				buttons?: string[]
				title?: string
				toast?: string
				carousel?: boolean
				row?: boolean
			}
			footer?: {
				text?: string
				url?: string
				image?: { url?: string; mime_type?: string; width?: number; height?: number }
			}
			contextInfo?: proto.IContextInfo
		} = {}
	) => {
		const header = content?.header
		const body = content?.body
		const footer = content?.footer
		let contextExtra: Record<string, any> = {}
		const sections: any[] = []
		const randomToolId = () => randomBytes(8).toString('hex')

		if (header) {
			const {
				disclaimer = false,
				disclaimerText = ' ',
				image = { inline: false } as any,
				title = ''
			} = header ?? {}

			if (disclaimer) {
				contextExtra = {
					messageContextInfo: {
						botMetadata: {
							messageDisclaimerText: disclaimerText
						}
					}
				}
			}

			if (title) {
				sections.push({
					__typename: 'GenAIUnifiedResponseSection',
					view_model: {
						__typename: 'GenAISingleLayoutViewModel',
						primitive: {
							__typename: 'FOATextPrimitive',
							text: '# ' + title
						}
					}
				})
			}

			if (image?.url) {
				if (image?.inline) {
					sections.push({
						__typename: 'GenAIUnifiedResponseSection',
						view_model: {
							__typename: 'GenAISingleLayoutViewModel',
							primitive: {
								__typename: 'GenAIMarkdownTextUXPrimitive',
								text: '{{header}}.{{/header}}',
								inline_entities: [
									{
										__typename: 'GenAITextInlineEntity',
										key: 'header',
										metadata: {
											__typename: 'GenAILatexItem',
											latex_expression: '.',
											font_height: 24,
											padding: 4,
											latex_image: {
												__typename: 'GenAIMediaItem',
												mime_type: image.mime_type || 'image/png',
												url: image.url,
												url_fallback: image.url,
												width: image.width || 500,
												height: image.height || 500,
												expiration_timestamp_ms: Date.now() + 86400000
											}
										}
									}
								]
							}
						}
					})
				} else {
					sections.push({
						__typename: 'GenAIUnifiedResponseSection',
						view_model: {
							__typename: 'GenAISingleLayoutViewModel',
							primitive: {
								__typename: 'GenAIImagePrimitive',
								preview_image: {
									__typename: 'GenAIMediaItem',
									mime_type: image.mime_type || 'image/png',
									url: image.url
								},
								full_image: {
									__typename: 'GenAIMediaItem',
									mime_type: image.mime_type || 'image/png',
									url: image.url
								}
							}
						}
					})
				}
			}
		}

		if (body) {
			const {
				cards = null,
				buttons = null,
				title = '',
				toast = '',
				carousel = false,
				row = false
			} = body ?? {}

			if (carousel || row) {
				if (cards && cards.length >= 1) {
					sections.push({
						__typename: 'GenAIUnifiedResponseSection',
						view_model: {
							primitives: cards.map(card => ({
								__typename: 'GenAI3PExtWidgetPrimitive',
								header: {
									__typename: 'GenAI3PExtWidgetStandardHeader',
									title: card?.title || ''
								},
								body: {
									__typename: 'GenAI3PExtCalendarEventList',
									ctas: (card?.buttons || []).map(text => ({
										label: text,
										state: 'PENDING',
										kind: 'OTHER',
										tool_call_id: randomToolId(),
										toast: {
											label: card?.toast || '',
											__typename: 'GenAI3PExtWidgetToast'
										},
										__typename: 'GenAI3PExtWidgetCTA'
									})),
									sections: []
								}
							})),
							__typename: carousel ? 'GenAIHScrollLayoutViewModel' : 'GenAIActionRowLayoutViewModel'
						}
					})
				}
			} else if (buttons?.length) {
				sections.push({
					__typename: 'GenAIUnifiedResponseSection',
					view_model: {
						primitive: {
							__typename: 'GenAI3PExtWidgetPrimitive',
							header: {
								__typename: 'GenAI3PExtWidgetStandardHeader',
								title: title || ''
							},
							body: {
								__typename: 'GenAI3PExtCalendarEventList',
								ctas: buttons.map(text => ({
									label: text,
									state: 'PENDING',
									kind: 'OTHER',
									tool_call_id: randomToolId(),
									toast: {
										label: toast,
										__typename: 'GenAI3PExtWidgetToast'
									},
									__typename: 'GenAI3PExtWidgetCTA'
								})),
								sections: []
							}
						},
						__typename: 'GenAISingleLayoutViewModel'
					}
				})
			}
		}

		if (footer) {
			const { text = '', url = '', image = {} as any } = footer ?? {}
			const img: any[] = []
			if (image?.url) {
				img.push({
					__typename: 'GenAIMarkdownTextUXPrimitive',
					text: '{{header}}.{{/header}}',
					inline_entities: [
						{
							__typename: 'GenAITextInlineEntity',
							key: 'header',
							metadata: {
								__typename: 'GenAILatexItem',
								latex_expression: '.',
								font_height: 24,
								padding: -5,
								latex_image: {
									__typename: 'GenAIMediaItem',
									mime_type: image.mime_type || 'image/png',
									url: image.url,
									url_fallback: image.url,
									width: image.width || 100,
									height: image.height || 100,
									expiration_timestamp_ms: Date.now() + 86400000
								}
							}
						}
					]
				})
			}

			sections.push({
				view_model: {
					primitives: [
						{
							cta_text: text || 'Open',
							cta_type: 'OPEN_URL',
							cta_url: url || '',
							__typename: 'GenAIFooterActionPrimitive'
						},
						...img
					],
					__typename: 'GenAIActionRowLayoutViewModel'
				}
			})
		}

		const waMsg = generateWAMessageFromContent(
			target,
			{
				...contextExtra,
				botForwardedMessage: {
					message: {
						richResponseMessage: {
							unifiedResponse: {
								data: Buffer.from(JSON.stringify({ sections })).toString('base64')
							},
							contextInfo: {
								isForwarded: true,
								forwardOrigin: 4,
								...(content?.contextInfo ?? {})
							}
						}
					}
				}
			} as any,
			{}
		)

		await relayMessage(target, waMsg.message!, { messageId: waMsg.key.id! })
		return waMsg
	}

	const sendHtml = async (jid: string, html = '') => {
		const waMsg = generateWAMessageFromContent(
			jid,
			{
				botForwardedMessage: {
					message: {
						richResponseMessage: {
							messageType: 1,
							unifiedResponse: {
								data: Buffer.from(
									JSON.stringify({
										__typename: 'GenAIUnifiedResponse',
										response_id: randomUUID(),
										sections: [
											{
												__typename: 'GenAIUnifiedResponseSection',
												view_model: {
													__typename: 'GenAISingleLayoutViewModel',
													primitive: {
														__typename: 'FOAHtmlPrimitiveDemoDONOTUSE',
														trusted_sources: [],
														payload: String(html).trim()
													}
												}
											}
										]
									})
								).toString('base64')
							},
							contextInfo: {
								isForwarded: true,
								forwardOrigin: 4
							}
						}
					}
				}
			} as any,
			{}
		)

		await relayMessage(jid, waMsg.message!, { messageId: waMsg.key.id! })
		return waMsg
	}


	const relayRichMessage = async (jid: string, fullMsg: WAMessage, options: any = {}) => {
		const relayOptions = {
			...options,
			messageId: fullMsg.key.id,
			useCachedGroupMetadata: options.useCachedGroupMetadata,
			statusJidList: options.statusJidList,
			...options.relayOptions
		}
		await relayMessage(jid, fullMsg.message!, relayOptions)
		const richEnvelope = (fullMsg.message as any)?.botForwardedMessage?.message?.richResponseMessage
		if (options.renderRichResponse !== false && richEnvelope) {
			const editContent = proto.Message.fromObject({
				botForwardedMessage: {
					message: {
						protocolMessage: {
							key: {
								remoteJid: jid,
								fromMe: true,
								id: fullMsg.key.id
							},
							type: proto.Message.ProtocolMessage.Type.MESSAGE_EDIT,
							editedMessage: fullMsg.message
						}
					}
				}
			})
			const editMessage = generateWAMessageFromContent(jid, editContent as any, {
				logger,
				userJid: authState.creds.me?.id,
				messageId: generateMessageIDV2(authState.creds.me?.id || jid)
			})
			await relayMessage(jid, editMessage.message!, {
				...relayOptions,
				messageId: editMessage.key.id
			})
		}
		return fullMsg
	}

	const sendRichHtml = async (jid: string, content: string | Record<string, any>, options: MiscMessageGenerationOptions = {}) => {
		const richContent = typeof content === 'string' ? { html: content } : content
		if (!richContent || typeof richContent !== 'object') {
			throw new Boom('sendRichHtml requires HTML content or tabs', { statusCode: 400 })
		}
		const generated = generateBotHtmlResponse({
			...richContent,
			rich: true
		}, options as any)
		const waMsg = generateWAMessageFromContent(jid, generated as any, options as any)
		await relayRichMessage(jid, waMsg, options)
		return waMsg
	}

	const stickerPackDeps = {
		relayMessage,
		upload: waUploadToServer,
		userJid: authState.creds.me?.id,
		logger
	}

	const paymentDeps = {
		relayMessage,
		userJid: authState.creds.me?.id,
		meJid: authState.creds.me?.id
	}

	const reportDeps = {
		query,
		meJid: authState.creds.me?.id,
		updateBlockStatus: sock.updateBlockStatus
	}

	const reportSpamSocket = ((targetOrMessages: string | WAMessage[], options: SpamReportOptions = {}) =>
		typeof targetOrMessages === 'string'
			? reportTarget(targetOrMessages, reportDeps, options)
			: reportSpam(targetOrMessages, reportDeps, options)) as {
		(jid: string, options?: SpamReportOptions): ReturnType<typeof reportTarget>
		(messages: WAMessage[], options?: SpamReportOptions): ReturnType<typeof reportSpam>
	}

	const deleteMessage = async (jid: string, key: WAMessageKey) => {
		const fullMsg = await generateWAMessage(
			jid,
			{ delete: key },
			{
				logger,
				userJid: authState.creds.me!.id,
				upload: waUploadToServer,
				messageId: generateMessageIDV2(sock.user?.id)
			}
		)
		await relayMessage(jid, fullMsg.message!, {
			messageId: fullMsg.key.id!,
			additionalAttributes: {
				edit: isJidGroup(key.remoteJid as string) && !key.fromMe ? '8' : '7'
			}
		})
		if (config.emitOwnEvents) {
			process.nextTick(async () => {
				await messageMutex.mutex(() => upsertMessage(fullMsg, 'append'))
			})
		}

		return fullMsg
	}

	const pinMessage = async (
		jid: string,
		key: WAMessageKey,
		duration: 86400 | 604800 | 2592000 = 86400
	) => {
		if (key.remoteJid && key.remoteJid !== jid) {
			throw new Error(`refusing to pin message ${key.id}: it belongs to ${key.remoteJid}, not ${jid}`)
		}
		const found = typeof getMessage === 'function' ? await getMessage({ ...key, remoteJid: jid }) : undefined
		if (!found) {
			throw new Error(`refusing to pin message ${key.id} in ${jid}: message not found in this chat`)
		}
		const fullMsg = await generateWAMessage(
			jid,
			{ pin: key, type: proto.PinInChat.Type.PIN_FOR_ALL, time: duration },
			{
				logger,
				userJid: authState.creds.me!.id,
				upload: waUploadToServer,
				messageId: generateMessageIDV2(sock.user?.id)
			}
		)
		await relayMessage(jid, fullMsg.message!, { messageId: fullMsg.key.id! })
		if (config.emitOwnEvents) {
			process.nextTick(async () => {
				await messageMutex.mutex(() => upsertMessage(fullMsg, 'append'))
			})
		}
		return fullMsg
	}

	const unpinMessage = async (jid: string, key: WAMessageKey) => {
		const fullMsg = await generateWAMessage(
			jid,
			{ pin: key, type: proto.PinInChat.Type.UNPIN_FOR_ALL },
			{
				logger,
				userJid: authState.creds.me!.id,
				upload: waUploadToServer,
				messageId: generateMessageIDV2(sock.user?.id)
			}
		)
		await relayMessage(jid, fullMsg.message!, { messageId: fullMsg.key.id! })
		if (config.emitOwnEvents) {
			process.nextTick(async () => {
				await messageMutex.mutex(() => upsertMessage(fullMsg, 'append'))
			})
		}
		return fullMsg
	}

	const sendPollVote = async (
		jid: string,
		pollCreationMessageKey: WAMessageKey,
		options: string | string[],
		pollInfo: { messageSecret: Uint8Array; creatorJid?: string }
	) => {
		const meIdNormalised = jidNormalizedUser(assertMeId(authState.creds))
		const meLidNormalised = authState.creds.me?.lid ? jidNormalizedUser(authState.creds.me.lid) : null
		const pollMsgId = pollCreationMessageKey.id
		if (!pollMsgId) {
			throw new Boom('pollCreationMessageKey needs an id', { statusCode: 400 })
		}

		const optionNames = Array.isArray(options) ? options : [options]
		if (!optionNames.length) {
			throw new Boom('sendPollVote needs at least one option', { statusCode: 400 })
		}

		const creatorJid = pollInfo.creatorJid || getKeyAuthor(pollCreationMessageKey, meIdNormalised)
		const voterJid = (creatorJid.endsWith('@lid') || pollCreationMessageKey.participant?.endsWith('@lid') || pollCreationMessageKey.addressingMode === 'lid') && meLidNormalised
			? meLidNormalised
			: meIdNormalised

		const vote = encryptPollVote(
			{ selectedOptions: optionNames.map(name => sha256(Buffer.from(name))) },
			{
				pollCreatorJid: creatorJid,
				pollMsgId,
				pollEncKey: pollInfo.messageSecret,
				voterJid
			}
		)

		const fullMsg = await generateWAMessage(
			jid,
			{
				pollUpdateMessage: {
					pollCreationMessageKey,
					vote,
					senderTimestampMs: Date.now()
				}
			},
			{
				logger,
				userJid: authState.creds.me!.id,
				upload: waUploadToServer,
				messageId: generateMessageIDV2(sock.user?.id)
			}
		)

		await relayMessage(jid, fullMsg.message!, {
			messageId: fullMsg.key.id!,
			additionalNodes: [
				{
					tag: 'meta',
					attrs: {
						polltype: 'vote',
						content_type: 'add_on'
					}
				}
			]
		})

		if (config.emitOwnEvents) {
			process.nextTick(async () => {
				await messageMutex.mutex(() => upsertMessage(fullMsg, 'append'))
			})
		}

		return fullMsg
	}

	const buildPollAddOptionContent = async (
		jid: string,
		key: WAMessageKey,
		optionName: string,
		messageSecret?: Uint8Array
	) => {
		if (!isJidGroup(jid)) {
			throw new Boom('Poll add-option is only supported in groups', { statusCode: 400 })
		}

		if (!key?.id || !optionName || optionName.length > 255) {
			throw new Boom('Poll add-option requires the poll message key and an option name up to 255 characters', {
				statusCode: 400
			})
		}

		if (messageSecret && messageSecret.length !== 32) {
			throw new Boom('poll add-option messageSecret must be 32 bytes', { statusCode: 400 })
		}

		const stored = await config.getMessage(key).catch(() => undefined)
		const storedPoll =
			stored?.pollCreationMessage ||
			stored?.pollCreationMessageV2 ||
			stored?.pollCreationMessageV3 ||
			stored?.pollCreationMessageV5 ||
			stored?.pollCreationMessageV6
		if (storedPoll && !storedPoll.allowAddOption && !key.fromMe) {
			throw new Boom('Poll was not created with allowAddOption, added options will not show', { statusCode: 400 })
		}

		let secret = messageSecret
		if (!secret) {
			const storedSecret = stored?.messageContextInfo?.messageSecret
			secret = storedSecret?.length === 32 ? storedSecret : undefined
		}

		if (!secret) {
			throw new Boom('Poll message secret not found; pass messageSecret', { statusCode: 400 })
		}

		const me = authState.creds.me
		const addonSender = me?.lid || me?.id
		if (!addonSender) {
			throw new Boom('Not authenticated', { statusCode: 401 })
		}

		const forms = key.fromMe
			? [addonSender]
			: [key.participant, key.participantAlt, key.remoteJid, key.remoteJidAlt].filter(Boolean)
		let originalSender = forms.find(form => isLidUser(form!)) ?? forms[0]
		if (!originalSender || originalSender.endsWith('@g.us')) {
			throw new Boom('Poll add-option requires the poll creator in the message key', { statusCode: 400 })
		}

		if (isPnUser(originalSender)) {
			originalSender = (await getLIDForPN(originalSender).catch(() => null)) ?? originalSender
		}

		return buildPollAddOptionMessage(key, optionName, secret, originalSender, addonSender)
	}

	const buildEventResponseContent = async (
		key: WAMessageKey,
		response: 'going' | 'notGoing' | 'maybe',
		extraGuestCount?: number,
		messageSecret?: Uint8Array
	) => {
		if (!key?.id) {
			throw new Boom('eventResponse requires the event message key', { statusCode: 400 })
		}
		let secret = messageSecret
		if (!secret) {
			const stored = await config.getMessage(key).catch(() => undefined)
			secret = stored?.messageContextInfo?.messageSecret ?? undefined
		}
		if (!secret) {
			throw new Boom('Event message secret not found; pass messageSecret', { statusCode: 400 })
		}
		const me = authState.creds.me
		const forms = key.fromMe
			? [me?.lid || me?.id]
			: [key.participant, key.participantAlt, key.remoteJid, key.remoteJidAlt].filter(Boolean)
		const originalSender = forms.find(form => isLidUser(form!)) ?? forms[0]
		if (!originalSender || originalSender.endsWith('@g.us')) {
			throw new Boom('eventResponse requires the event creator in the message key', { statusCode: 400 })
		}
		const addonSender = originalSender.endsWith('@lid') && me?.lid ? me.lid : assertMeId(authState.creds)
		return buildEventResponseMessage(key, response, secret, originalSender, addonSender, extraGuestCount)
	}

	const sendEventResponse = async (
		jid: string,
		key: WAMessageKey,
		response: 'going' | 'notGoing' | 'maybe',
		options: { extraGuestCount?: number; messageSecret?: Uint8Array } = {}
	) => {
		const content = await buildEventResponseContent(key, response, options.extraGuestCount, options.messageSecret)
		const fullMsg = await generateWAMessage(jid, content as any, {
			logger,
			userJid: authState.creds.me!.id,
			upload: waUploadToServer,
			messageId: generateMessageIDV2(sock.user?.id)
		})
		await relayMessage(jid, fullMsg.message!, {
			messageId: fullMsg.key.id!,
			additionalNodes: [{ tag: 'meta', attrs: { event_type: 'response' } }]
		})
		if (config.emitOwnEvents) {
			process.nextTick(async () => {
				await messageMutex.mutex(() => upsertMessage(fullMsg, 'append'))
			})
		}
		return fullMsg
	}

        return {
                ...sock,
                issuePrivacyTokens,
                assertSessions,
                relayMessage,
                sendPollVote,
                sendEventResponse,
                pinMessage,
                unpinMessage,
                sendReceipt,
                sendReceipts,
                readMessages,
                refreshMediaConn,
                waUploadToServer,
                fetchPrivacySettings,
                sendPeerDataOperationMessage,
                sendPeerMessage,
                requestAppStateSyncKey,
                createParticipantNodes,
                getUSyncDevices,
                messageRetryManager,
                updateMemberLabel,
                setChatTheme,
                setChatThemeColor,
                clearChatTheme,
                setChatWallpaper,
                toxicHandler,
                userDevicesCache,
                devicesMutex,
                sendStatusMention: async (content: Record<string, any>, jids: string[] = []) => {
                        return toxicHandler.sendStatusWhatsApp(content, jids)
                },
                sendGroupStatus: (jid: string, content: AnyMessageContent, options: GroupStatusOptions = {}) =>
                        sendGroupStatus(
                                jid,
                                content,
                                {
                                        relayMessage,
                                        waUploadToServer,
                                        userJid: authState.creds.me?.id,
                                        userLid: authState.creds.me?.lid,
                                        getUrlInfo: text =>
                                                getUrlInfo(text, {
                                                        thumbnailWidth: linkPreviewImageThumbnailWidth,
                                                        fetchOpts: {
                                                                timeout: 3_000,
                                                                ...(httpRequestOptions || {})
                                                        },
                                                        logger,
                                                        uploadImage: generateHighQualityLinkPreview ? waUploadToServer : undefined
                                                })
                                },
                                options
                        ),
                sendGroupMusicStatus: (jid: string, content: GroupMusicStatusContent, options: GroupStatusOptions = {}) =>
                        sendGroupMusicStatus(
                                jid,
                                content,
                                {
                                        relayMessage,
                                        waUploadToServer,
                                        userJid: authState.creds.me?.id,
                                        userLid: authState.creds.me?.lid,
                                        getUrlInfo: text =>
                                                getUrlInfo(text, {
                                                        thumbnailWidth: linkPreviewImageThumbnailWidth,
                                                        fetchOpts: {
                                                                timeout: 3_000,
                                                                ...(httpRequestOptions || {})
                                                        },
                                                        logger,
                                                        uploadImage: generateHighQualityLinkPreview ? waUploadToServer : undefined
                                                })
                                },
                                options
                        ),
                deleteGroupStatus: (jid: string, key: { id: string; participant?: string; fromMe?: boolean }) =>
                        deleteGroupStatus(jid, key, {
                                sendNode,
                                signalRepository,
                                groupMetadata,
                                userJid: authState.creds.me?.id,
                                userLid: authState.creds.me?.lid
                        }),
                getPNForLID: (lid: string) => signalRepository.lidMapping.getPNForLID(lid),
                getPNsForLIDs: (lids: string[]) => signalRepository.lidMapping.getPNsForLIDs(lids),
                getLIDForPN: (pn: string) => signalRepository.lidMapping.getLIDForPN(pn),
                getLIDsForPNs: (pns: string[]) => signalRepository.lidMapping.getLIDsForPNs(pns),
                deleteMessage,
                requestPayment: (jid: string, options: RequestPaymentOptions) => requestPayment(jid, options, paymentDeps),
                sendPayment: (jid: string, options: SendPaymentOptions) => sendPayment(jid, options, paymentDeps),
                declinePaymentRequest: (jid: string, key: WAMessageKey) => declinePaymentRequest(jid, key, paymentDeps),
                cancelPaymentRequest: (jid: string, key: WAMessageKey) => cancelPaymentRequest(jid, key, paymentDeps),
                sendPaymentInvite: (jid: string, options: PaymentInviteOptions = {}) =>
                        sendPaymentInvite(jid, options, paymentDeps),
                sendStickerPack: (jid: string, pack: StickerPack) => sendStickerPack(jid, pack, stickerPackDeps),
                reportSpam: reportSpamSocket,
                reportTarget: (jid: string, options: SpamReportOptions = {}) => reportTarget(jid, reportDeps, options),
                reportContact: (jid: string, messages: WAMessage[], options: SpamReportOptions = {}) =>
                        reportContact(jid, messages, reportDeps, options),
                reportGroup: (jid: string, messages: WAMessage[], options: SpamReportOptions = {}) =>
                        reportGroup(jid, messages, reportDeps, options),
                reportStatus: (jid: string, messages: WAMessage[], options: SpamReportOptions = {}) =>
                        reportStatus(jid, messages, reportDeps, options),
                reportNewsletter: (jid: string, messages: WAMessage[], options: SpamReportOptions = {}) =>
                        reportNewsletter(jid, messages, reportDeps, options),
                reportChannelStatus: (jid: string, messages: WAMessage[], options: SpamReportOptions = {}) =>
                        reportChannelStatus(jid, messages, reportDeps, options),
                reportEvent: (jid: string, messages: WAMessage[], options: SpamReportOptions = {}) =>
                        reportEvent(jid, messages, reportDeps, options),
                reportAndBlock: (jid: string, messages: WAMessage[], options: SpamReportOptions = {}) =>
                        reportAndBlock(jid, messages, reportDeps, options),
                SPAM_FLOWS,
                SPAM_REPORT_REASONS,
                sendChannelStatus: (jid: string, content: AnyMessageContent, options: ChannelStatusOptions = {}) =>
                        sendChannelStatus(
                                jid,
                                content,
                                {
                                        sendNode,
                                        waUploadToServer,
                                        userJid: authState.creds.me?.id
                                },
                                options
                        ),
                updateMediaMessage: async (message: WAMessage) => {
                        const content = assertMediaContent(message.message)
                        const mediaKey = content.mediaKey!
                        const meId = authState.creds.me!.id
                        const node = encryptMediaRetryRequest(message.key, mediaKey, meId)

                        let error: Error | undefined = undefined
                        await Promise.all([
                                sendNode(node),
                                waitForMsgMediaUpdate(async update => {
                                        const result = update.find(c => c.key.id === message.key.id)
                                        if (result) {
                                                if (result.error) {
                                                        error = result.error
                                                } else {
                                                        try {
                                                                const media = decryptMediaRetryData(result.media!, mediaKey, result.key.id!)
                                                                if (media.result !== proto.MediaRetryNotification.ResultType.SUCCESS) {
                                                                        const resultStr = proto.MediaRetryNotification.ResultType[media.result!]
                                                                        throw new Boom(`Media re-upload failed by device (${resultStr})`, {
                                                                                data: media,
                                                                                statusCode: getStatusCodeForMediaRetry(media.result!) || 404
                                                                        })
                                                                }

                                                                content.directPath = media.directPath
                                                                content.url = getUrlFromDirectPath(content.directPath!)

                                                                logger.debug({ directPath: media.directPath, key: result.key }, 'media update successful')
                                                        } catch (err: any) {
                                                                error = err
                                                        }
                                                }

                                                return true
                                        }
                                })
                        ])

                        if (error) {
                                throw error
                        }

                        ev.emit('messages.update', [{ key: message.key, update: { message: message.message } }])

                        return message
                },
                sendRichHtml,
                sendRichHtmlMessage: sendRichHtml,
                sendMessage: async (jid: string, content: AnyMessageContent, options: MiscMessageGenerationOptions = {}) => {
                        const userJid = authState.creds.me!.id
                        if (
                                typeof content === 'object' &&
                                'disappearingMessagesInChat' in content &&
                                typeof content['disappearingMessagesInChat'] !== 'undefined' &&
                                isJidGroup(jid)
                        ) {
                                const { disappearingMessagesInChat } = content
                                const value =
                                        typeof disappearingMessagesInChat === 'boolean'
                                                ? disappearingMessagesInChat
                                                        ? WA_DEFAULT_EPHEMERAL
                                                        : 0
                                                : disappearingMessagesInChat
                                await groupToggleEphemeral(jid, value)
                        } else {
                                const { quoted } = options as any
                                const stickerReaction =
                                        'reactSticker' in content && content.reactSticker
                                                ? content.reactSticker
                                                : 'stickerReact' in content && content.stickerReact
                                                  ? content.stickerReact
                                                  : undefined
                                if (stickerReaction) {
                                        delete (content as any).reactSticker
                                        delete (content as any).stickerReact
                                        Object.assign(content, stickerReactionContent(stickerReaction))
                                }

                                const toxicType = toxicHandler.detectType(content as any)
                                if (toxicType) {
                                        switch (toxicType) {
                                                case 'PAYMENT': {
                                                        const paymentContent = await toxicHandler.handlePayment(content as any, quoted)
                                                        const paymentMsg = await generateWAMessageFromContent(jid, paymentContent, { quoted } as any)
                                                        await relayMessage(jid, paymentMsg.message!, { messageId: paymentMsg.key.id! })
                                                        return paymentMsg
                                                }
                                                case 'PRODUCT': {
                                                        const productContent = await toxicHandler.handleProduct(content as any, jid, quoted)
                                                        const productMsg = await generateWAMessageFromContent(jid, productContent, { quoted } as any)
                                                        await relayMessage(jid, productMsg.message!, { messageId: productMsg.key.id! })
                                                        return productMsg
                                                }
                                                case 'INTERACTIVE': {
                                                        const interactiveContent = await toxicHandler.handleInteractive(content as any, jid, quoted)
                                                        const interactiveMsg = await generateWAMessageFromContent(jid, interactiveContent, { quoted, userJid } as any)
                                                        await relayMessage(jid, interactiveMsg.message!, { messageId: interactiveMsg.key.id! })
                                                        return interactiveMsg
                                                }
                                                case 'INTERACTIVE_BUTTONS': {
                                                        const interactiveBtnContent = await toxicHandler.handleInteractiveButtons(content as any, jid, quoted)
                                                        const interactiveBtnMsg = await generateWAMessageFromContent(jid, interactiveBtnContent, { quoted, userJid } as any)
                                                        await relayMessage(jid, interactiveBtnMsg.message!, { messageId: interactiveBtnMsg.key.id! })
                                                        return interactiveBtnMsg
                                                }
                                                case 'ALBUM':
                                                        return toxicHandler.handleAlbum(content as any, jid, quoted)
                                                case 'EVENT':
                                                        return toxicHandler.handleEvent(content as any, jid, quoted)
                                                case 'POLL_RESULT':
                                                        return toxicHandler.handlePollResult(content as any, jid, quoted)
                                                case 'GROUP_STORY':
                                                        return toxicHandler.handleGroupStory(content as any, jid, quoted)
                                        }
                                }

                                const isDeleteMsg = 'delete' in content && !!content.delete
                                const isEditMsg = 'edit' in content && !!content.edit

                                const association = 'association' in content ? content.association : undefined

                                const albumParentKey = 'albumParentKey' in content ? content.albumParentKey : undefined

                                if (association && albumParentKey) {
                                        throw new Boom('Use either association or albumParentKey', { statusCode: 400 })
                                }

                                const parent = association?.parent

                                const parentKey = parent ? ('key' in parent ? parent.key : parent) : albumParentKey

                                let associationType: number | undefined

                                if (association) {
                                        const { type } = association

                                        const isImage = 'image' in content

                                        const isVideo = 'video' in content

                                        const expectedContent =
                                                type === 'STICKER_ANNOTATION'
                                                        ? !('sticker' in content) && 'sticker'
                                                        : type === 'HD'
                                                        ? !isImage && !isVideo && 'image or video'
                                                        : type.endsWith('_VIDEO_DUAL_UPLOAD')
                                                                ? !isVideo && 'video'
                                                                : (type === 'MEDIA_POLL' || type.endsWith('_IMAGE_DUAL_UPLOAD')) && !isImage && 'image'

                                        if (expectedContent) {
                                                throw new Boom(`Association type ${type} requires ${expectedContent} content`, { statusCode: 400 })
                                        }

                                        const name = type === 'HD' ? (isImage ? 'HD_IMAGE_DUAL_UPLOAD' : 'HD_VIDEO_DUAL_UPLOAD') : type

                                        if (!Object.prototype.hasOwnProperty.call(messageAssociationTypes, name)) {
                                                throw new Boom(`Unknown association type ${type}`, { statusCode: 400 })
                                        }

                                        associationType = messageAssociationTypes[name]

                                        if (
                                                (associationType === AssociationType.HD_IMAGE_DUAL_UPLOAD ||
                                                        associationType === AssociationType.HD_VIDEO_DUAL_UPLOAD ||
                                                        associationType === AssociationType.HEVC_VIDEO_DUAL_UPLOAD) &&
                                                (isEditMsg ||
                                                        ('viewOnce' in content && content.viewOnce) ||
                                                        options.broadcast ||
                                                        isJidBroadcast(jid) ||
                                                        ('video' in content && (content.ptv || content.gifPlayback)))
                                        ) {
                                                throw new Boom(`Association type ${type} requires a regular ${isImage ? 'image' : 'video'}`, {
                                                        statusCode: 400
                                                })
                                        }
                                }

                                const newsletterTarget = isJidNewsletter(jid)
                                        ? isDeleteMsg
                                                ? content.delete
                                                : isEditMsg
                                                        ? content.edit
                                                        : undefined
                                        : undefined

                                const targetJid = newsletterTarget?.remoteJid

                                if (typeof targetJid === 'string' && jidNormalizedUser(targetJid) !== jidNormalizedUser(jid)) {
                                        throw new Boom('Channel mutation key must match the destination channel', { statusCode: 400 })
                                }

                                const newsletterTargetId = newsletterTarget?.id

                                if (newsletterTarget && !newsletterTargetId) {
                                        throw new Boom('Channel edits and deletes require the original message ID', { statusCode: 400 })
                                }

                                if (
                                        newsletterTargetId &&
                                        isDeleteMsg &&
                                        !newsletterTarget?.server_id &&
                                        !newsletterServerIds?.get(newsletterAckKey(jid, newsletterTargetId))
                                ) {
                                        throw new Boom(
                                                'Channel deletes require the original server ID (server_id). Wait for the ACK or use the key from messages.update.',
                                                { statusCode: 400 }
                                        )
                                }

                                // Album children have always been sent without waiting for the album's acknowledgement.
                                if (
                                        !albumParentKey &&
                                        associationType !== AssociationType.MEDIA_ALBUM &&
                                        parentKey?.id &&
                                        parentKey.fromMe !== false
                                ) {
                                        const pending = pendingMessageAcks.get(messageAckKey(parentKey.remoteJid ?? jid, parentKey.id))
                                        if (pending && !pending.mutation) {
                                                await waitForAck(pending)
                                        }
                                }

                                const pollAddOption =
                                        'addPollOption' in content && content.addPollOption
                                                ? {
                                                          key: content.addPollOption.key,
                                                          optionName: content.addPollOption.optionName,
                                                          messageSecret: content.addPollOption.messageSecret
                                                  }
                                                : 'pollAddOption' in content && content.pollAddOption
                                                  ? {
                                                            key: content.pollAddOption.pollCreationMessageKey,
                                                            optionName: content.pollAddOption.option,
                                                            messageSecret: content.pollAddOption.messageSecret
                                                    }
                                                  : undefined
                                const eventResponse =
                                        'eventResponse' in content && content.eventResponse ? content.eventResponse : undefined
                                const generationOptions = {
                                        logger,
                                        userJid,
                                        getUrlInfo: (text: string) =>
                                                getUrlInfo(text, {
                                                        thumbnailWidth: linkPreviewImageThumbnailWidth,
                                                        fetchOpts: {
                                                                timeout: 3_000,
                                                                ...(httpRequestOptions || {})
                                                        },
                                                        logger,
                                                        uploadImage: generateHighQualityLinkPreview ? waUploadToServer : undefined
                                                }),
                                        getProfilePicUrl: sock.profilePictureUrl,
                                        getCallLink: sock.createCallLink,
                                        upload: waUploadToServer,
                                        mediaCache: config.mediaCache,
                                        options: config.options,
                                        messageId: generateMessageIDV2(sock.user?.id),
                                        ...options
                                }
                                const fullMsg = eventResponse
                                        ? generateWAMessageFromContent(
                                                  jid,
                                                  await buildEventResponseContent(
                                                          eventResponse.key,
                                                          eventResponse.response,
                                                          eventResponse.extraGuestCount,
                                                          eventResponse.messageSecret
                                                  ),
                                                  generationOptions
                                          )
                                        : pollAddOption
                                          ? generateWAMessageFromContent(
                                                  jid,
                                                  await buildPollAddOptionContent(
                                                          jid,
                                                          pollAddOption.key,
                                                          pollAddOption.optionName,
                                                          pollAddOption.messageSecret
                                                  ),
                                                  generationOptions
                                          )
                                        : await generateWAMessage(jid, content, generationOptions)
                                if (associationType !== undefined && parentKey) {
                                        associateMessage(fullMsg, associationType, parentKey, !!newsletterTargetId, jid)
                                }

                                const isEventMsg = 'event' in content && !!content.event
                                const isPinMsg = 'pin' in content && !!content.pin
                                const isPollMessage = 'poll' in content && !!content.poll
                                const isPollAddOption = !!pollAddOption
                                const additionalAttributes: BinaryNodeAttributes = {}
                                const additionalNodes: BinaryNode[] = []
                                if (newsletterTargetId) {
                                        // The channel RPC addresses the original client ID and carries the edited payload directly.
                                        await relayMessage(jid, isDeleteMsg ? {} : fullMsg.message!.protocolMessage!.editedMessage!, {
                                                messageId: newsletterTargetId,
                                                newsletterSubscriberOnly: options.newsletterSubscriberOnly,
                                                newsletterMutation: isDeleteMsg ? 'revoke' : 'edit'
                                        })

                                        if (config.emitOwnEvents) {
                                                process.nextTick(async () => {
                                                        await messageMutex.mutex(() => upsertMessage(fullMsg, 'append'))
                                                })
                                        }

                                        return fullMsg
                                } else if (isDeleteMsg) {
                                        if (isJidGroup(content.delete?.remoteJid as string) && !content.delete?.fromMe) {
                                                additionalAttributes.edit = '8'
                                        } else {
                                                additionalAttributes.edit = '7'
                                        }
                                } else if (isEditMsg) {
                                        additionalAttributes.edit = '1'
                                } else if (isPinMsg) {
                                        additionalAttributes.edit = '2'
                                } else if (isPollMessage) {
                                        additionalNodes.push({
                                                tag: 'meta',
                                                attrs: {
                                                        polltype: 'creation'
                                                }
                                        } as BinaryNode)
                                } else if (isPollAddOption) {
                                        additionalNodes.push({
                                                tag: 'meta',
                                                attrs: {
                                                        message_association_type: 'poll_add_option',
                                                        polltype: 'add_option'
                                                }
                                        } as BinaryNode)
                                } else if (eventResponse) {
                                        additionalNodes.push({
                                                tag: 'meta',
                                                attrs: {
                                                        event_type: 'response'
                                                }
                                        } as BinaryNode)
                                } else if (isEventMsg) {
                                        additionalNodes.push({
                                                tag: 'meta',
                                                attrs: {
                                                        event_type: 'creation'
                                                }
                                        } as BinaryNode)
                                }

                                await relayMessage(jid, fullMsg.message!, {
                                        messageId: fullMsg.key.id!,
                                        useCachedGroupMetadata: options.useCachedGroupMetadata,
                                        newsletterSubscriberOnly: options.newsletterSubscriberOnly,
                                        additionalAttributes,
                                        statusJidList: options.statusJidList,
                                        additionalNodes,
                                        newsletterMessage: fullMsg
                                })
                                if (config.emitOwnEvents) {
                                        process.nextTick(async () => {
                                                await messageMutex.mutex(() => upsertMessage(fullMsg, 'append'))
                                        })
                                }

                                return fullMsg
                        }
                },

                sendMetaAI: async (text: string, opts: any = {}) => {
                        const META_AI_BOT_JID = '867051314767696@bot'
                        const META_AI_FBID = '867051314767696'
                        const jid = opts.jid || META_AI_BOT_JID
                        const isGroup = jid.endsWith('@g.us')
                        const invokerJid = opts.invokerJid || authState.creds.me?.id
                        const RENDERING = {
                                bloksVersioningId: 'd7c89519fd412464e4a4ddd60b2e5fa57c5000766a697d60835246ef0952daba',
                                pixelDensity: 2.625
                        }
                        const botMetadata = isGroup
                                ? {
                                                botGroupMetadata: { participantsMetadata: [{ botFbid: opts.botFbid || META_AI_FBID }] },
                                                botRenderingConfigMetadata: RENDERING
                                        }
                                : {
                                                personaId: jid,
                                                invokerJid,
                                                sessionMetadata: { sessionId: opts.sessionId || randomUUID(), sessionSource: 3 },
                                                capabilityMetadata: { capabilities: opts.capabilities || Array.from({ length: 72 }, (_, i) => i + 1) },
                                                botMetricsMetadata: { destinationId: jid, destinationEntryPoint: 2 }
                                        }
                        let content: any
                        if (isGroup) {
                                if (opts.mention) {
                                        const fbid = opts.botFbid || META_AI_FBID
                                        content = {
                                                extendedTextMessage: {
                                                        text: `@${fbid} ${text}`,
                                                        contextInfo: {
                                                                mentionedJid: [META_AI_BOT_JID],
                                                                botMessageSharingInfo: { botEntryPointOrigin: 'GROUP_MEMBER', forwardScore: 0 }
                                                        }
                                                }
                                        }
                                } else {
                                        content = { conversation: text }
                                }
                        } else {
                                content = { extendedTextMessage: { text } }
                        }
                        const message = {
                                ...content,
                                messageContextInfo: { messageSecret: opts.messageSecret || randomBytes(32), botMetadata }
                        }
                        const msgId = generateMessageIDV2(invokerJid)
                        const relayOpts: any = { messageId: msgId, quoted: opts.quoted, links: opts.links }
                        relayOpts.additionalNodes = [
                                {
                                        tag: 'bot',
                                        attrs: {
                                                persona_type: opts.personaType || 'default',
                                                agent_engagement_type: opts.agentEngagementType || (isGroup ? 'invoked' : 'direct_chat'),
                                                mode_selected: opts.modeSelected || '0'
                                        }
                                }
                        ]
                        await relayMessage(jid, message, relayOpts)
                        return msgId
                },
                sendInteractive,
                inappsignup: sendInteractive,
                inapp_signup: sendInteractive,
                richMenu,
                sendHtml
        }
}
