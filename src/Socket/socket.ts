import { Boom } from '@hapi/boom'
import { randomBytes } from 'crypto'
import { URL } from 'url'
import { promisify } from 'util'
import { proto } from '../../WAProto/index.js'
import {
        DEF_CALLBACK_PREFIX,
        DEF_TAG_PREFIX,
        MIN_PREKEY_COUNT,
        NOISE_WA_HEADER,
        PROCESSABLE_HISTORY_TYPES,
        TimeMs,
        UPLOAD_TIMEOUT
} from '../Defaults'
import {
        type LIDMapping,
        type NewChatMessageCapInfo,
        QueryIds,
        ReachoutTimelockEnforcementType,
        type ReachoutTimelockState,
        type SocketConfig
} from '../Types'
import { DisconnectReason, XWAPaths } from '../Types'
import {
        addTransactionCapability,
        aesEncryptCTR,
        bindWaitForConnectionUpdate,
        buildPairingQRData,
        bytesToCrockford,
        configureSuccessfulPairing,
        Curve,
        derivePairingCodeKey,
        generateLoginNode,
        generateMdTagPrefix,
        generateRegistrationNode,
        getCodeFromWSError,
        getPairingCodePlatform,
        getErrorCodeFromStreamError,
        getNextPreKeysNode,
        getPreKeyRefillCount,
        handleCompanionRegRefresh,
        makeEventBuffer,
        makePairingQRRenderer,
        makeNoiseHandler,
        makeOfflineResumeController,
        promiseTimeout,
        signedKeyPair,
        xmppSignedPreKey
} from '../Utils'
import {
        assertNodeErrorFree,
        type BinaryNode,
        binaryNodeToString,
        encodeBinaryNode,
        getAllBinaryNodeChildren,
        getBinaryNodeChild,
        getBinaryNodeChildren,
        isHostedLidUser,
        isHostedPnUser,
        isLidUser,
        isPnUser,
        jidNormalizedUser,
        jidDecode,
        jidEncode,
        S_WHATSAPP_NET
} from '../WABinary'
import { BinaryInfo } from '../WAM/BinaryInfo.js'
import { learnLIDMappings } from '../Signal/lid-mapping'
import { USyncQuery, USyncUser } from '../WAUSync/'
import { WebSocketClient } from './Client'
import { executeWMexQuery } from './mex.js'

export const makeSocket = (config: SocketConfig) => {
        const {
                waWebSocketUrl,
                connectTimeoutMs,
                logger,
                keepAliveIntervalMs,
                browser,
                auth: authState,
                printQRInTerminal,
                defaultQueryTimeoutMs,
                transactionOpts,
                qrTimeout,
                makeSignalRepository
        } = config

        const publicWAMBuffer = new BinaryInfo()

        let serverTimeOffsetMs = 0

        const uqTagId = generateMdTagPrefix()
        const generateMessageTag = () => `${uqTagId}${epoch++}`

        if (printQRInTerminal) {
                logger.warn(
                        {},
                        '⚠️ The printQRInTerminal option has been deprecated. You will no longer receive QR codes in the terminal automatically. Please listen to the connection.update event yourself and handle the QR your way. You can remove this message by removing this opttion. This message will be removed in a future version.'
                )
        }

        if (browser[1].toLocaleLowerCase().includes('android')) {
                logger.warn(
                        '⚠️ Using the Android browser is experimental and may lead to unexpected behavior. Use at your own risk.'
                )
        }

        const syncDisabled =
                PROCESSABLE_HISTORY_TYPES.map(syncType => config.shouldSyncHistoryMessage({ syncType })).filter(x => x === false)
                        .length === PROCESSABLE_HISTORY_TYPES.length
        if (syncDisabled) {
                logger.warn(
                        '⚠️ DANGER: DISABLING ALL SYNC BY shouldSyncHistoryMsg PREVENTS BAILEYS FROM ACCESSING INITIAL LID MAPPINGS, LEADING TO INSTABILIY AND SESSION ERRORS'
                )
        }

        const url = new URL(waWebSocketUrl)

        if (config.mobile || url.protocol === 'tcp:') {
                throw new Boom('Mobile API is not supported anymore', { statusCode: DisconnectReason.loggedOut })
        }

        const route = authState?.creds?.routingInfo
        if (url.href === 'wss://web.whatsapp.com/ws/chat' && Buffer.isBuffer(route) && route.length) {
                url.searchParams.set('ED', route.toString('base64url'))
        }

        const ephemeralKeyPair = Curve.generateKeyPair()
        const noise = makeNoiseHandler({
                keyPair: ephemeralKeyPair,
                NOISE_HEADER: NOISE_WA_HEADER,
                logger,
                routingInfo: authState?.creds?.routingInfo,
                certificateRoot: config.noiseCertificateRoot
        })

        const ws = new WebSocketClient(url, config)

        ws.connect()

        const sendPromise = promisify(ws.send)
        const sendRawMessage = async (data: Uint8Array | Buffer) => {
                if (!ws.isOpen) {
                        throw new Boom('Connection Closed', { statusCode: DisconnectReason.connectionClosed })
                }

                const bytes = noise.encodeFrame(data)
                await promiseTimeout<void>(connectTimeoutMs, async (resolve, reject) => {
                        try {
                                await sendPromise.call(ws, bytes)
                                resolve()
                        } catch (error) {
                                reject(error)
                        }
                })
        }

        const sendNode = (frame: BinaryNode) => {
                if (logger.level === 'trace') {
                        logger.trace({ xml: binaryNodeToString(frame), msg: 'xml send' })
                }

                const buff = encodeBinaryNode(frame)
                return sendRawMessage(buff)
        }

        const waitForMessage = async <T>(msgId: string, timeoutMs = defaultQueryTimeoutMs) => {
                let onRecv: ((data: T) => void) | undefined
                let onErr: ((err: Error) => void) | undefined
                try {
                        const result = await promiseTimeout<T>(timeoutMs, (resolve, reject) => {
                                onRecv = data => {
                                        resolve(data)
                                }

                                onErr = err => {
                                        reject(
                                                err ||
                                                        new Boom('Connection Closed', {
                                                                statusCode: DisconnectReason.connectionClosed
                                                        })
                                        )
                                }

                                ws.on(`TAG:${msgId}`, onRecv)
                                ws.on('close', onErr)
                                ws.on('error', onErr)

                                return () => reject(new Boom('Query Cancelled'))
                        })
                        return result
                } catch (error) {
                        if (error instanceof Boom && error.output?.statusCode === DisconnectReason.timedOut) {
                                logger?.warn?.({ msgId }, 'timed out waiting for message')
                                return undefined
                        }

                        throw error
                } finally {
                        if (onRecv) ws.off(`TAG:${msgId}`, onRecv)
                        if (onErr) {
                                ws.off('close', onErr)
                                ws.off('error', onErr)
                        }
                }
        }

        const query = async (node: BinaryNode, timeoutMs?: number) => {
                if (!node.attrs.id) {
                        node.attrs.id = generateMessageTag()
                }

                const msgId = node.attrs.id

                const result = await promiseTimeout<any>(timeoutMs, async (resolve, reject) => {
                        const result = waitForMessage(msgId, timeoutMs).catch(reject)
                        sendNode(node)
                                .then(async () => resolve(await result))
                                .catch(reject)
                })

                if (result && 'tag' in result) {
                        assertNodeErrorFree(result)
                }

                return result
        }

        const digestKeyBundle = async (): Promise<void> => {
                const res = await query({
                        tag: 'iq',
                        attrs: { to: S_WHATSAPP_NET, type: 'get', xmlns: 'encrypt' },
                        content: [{ tag: 'digest', attrs: {} }]
                })
                const digestNode = getBinaryNodeChild(res, 'digest')
                if (!digestNode) {
                        await uploadPreKeys()
                        throw new Error('encrypt/get digest returned no digest node')
                }
        }

        const rotateSignedPreKey = async (): Promise<void> => {
                const newId = (creds.signedPreKey.keyId || 0) + 1
                const skey = await signedKeyPair(creds.signedIdentityKey, newId)
                await query({
                        tag: 'iq',
                        attrs: { to: S_WHATSAPP_NET, type: 'set', xmlns: 'encrypt' },
                        content: [
                                {
                                        tag: 'rotate',
                                        attrs: {},
                                        content: [xmppSignedPreKey(skey)]
                                }
                        ]
                })
                ev.emit('creds.update', { signedPreKey: skey })
        }

        const executeUSyncQuery = async (usyncQuery: USyncQuery) => {
                if (usyncQuery.protocols.length === 0) {
                        throw new Boom('USyncQuery must have at least one protocol')
                }

                const validUsers = usyncQuery.users

                const userNodes = validUsers.map(user => {
                        return {
                                tag: 'user',
                                attrs: {
                                        jid: !user.phone ? user.id : undefined
                                },
                                content: usyncQuery.protocols.map(a => a.getUserElement(user)).filter(a => a !== null)
                        } as BinaryNode
                })

                const listNode: BinaryNode = {
                        tag: 'list',
                        attrs: {},
                        content: userNodes
                }

                const queryNode: BinaryNode = {
                        tag: 'query',
                        attrs: {},
                        content: usyncQuery.protocols.map(a => a.getQueryElement())
                }
                const iq = {
                        tag: 'iq',
                        attrs: {
                                to: S_WHATSAPP_NET,
                                type: 'get',
                                xmlns: 'usync'
                        },
                        content: [
                                {
                                        tag: 'usync',
                                        attrs: {
                                                context: usyncQuery.context,
                                                mode: usyncQuery.mode,
                                                sid: generateMessageTag(),
                                                last: 'true',
                                                index: '0'
                                        },
                                        content: [queryNode, listNode]
                                }
                        ]
                }

                let lastError: unknown
                for (let attempt = 0; attempt < 4; attempt++) {
                        try {
                                const result = await query(iq)
                                const parsed = usyncQuery.parseUSyncQueryResult(result)
                                const retryable = parsed?.errors?.find(error => error.code === 429 || error.code === 503)
                                if (retryable && attempt < 3) {
                                        const delayMs = Math.min(1000 * 2 ** attempt, 8000)
                                        logger.warn({ code: retryable.code, attempt, delayMs }, 'usync rate limited, backing off')
                                        await new Promise(resolve => setTimeout(resolve, delayMs))
                                        continue
                                }
                                if (parsed?.errors?.length) {
                                        logger.warn({ errors: parsed.errors, context: usyncQuery.context }, 'usync query returned errors')
                                }
                                return parsed
                        } catch (error: any) {
                                lastError = error
                                const statusCode = error?.output?.statusCode || error?.statusCode
                                if ((statusCode !== 429 && statusCode !== 503) || attempt === 3) {
                                        throw error
                                }
                                const delayMs = Math.min(1000 * 2 ** attempt, 8000)
                                logger.warn({ statusCode, attempt, delayMs }, 'usync query failed, backing off')
                                await new Promise(resolve => setTimeout(resolve, delayMs))
                        }
                }
                throw lastError
        }

        const onWhatsApp = async (...phoneNumber: string[]) => {
                const phoneQuery = new USyncQuery()
                const lidQuery = new USyncQuery()
                let contactEnabled = false
                let lidEnabled = false
                for (const jid of phoneNumber) {
                        if (isLidUser(jid) || isHostedLidUser(jid)) {
                                if (!lidEnabled) {
                                        lidEnabled = true
                                        lidQuery.withLIDProtocol()
                                }
                                lidQuery.withUser(new USyncUser().withId(jidNormalizedUser(jid)))
                        } else {
                                if (!contactEnabled) {
                                        contactEnabled = true
                                        phoneQuery.withContactProtocol().withLIDProtocol()
                                }
                                const phone = `+${jid.replace('+', '').split('@')[0]?.split(':')[0]}`
                                phoneQuery.withUser(new USyncUser().withPhone(phone))
                        }
                }

                if (phoneQuery.users.length === 0 && lidQuery.users.length === 0) {
                        return []
                }

                const [phoneResults, lidResults] = await Promise.all([
                        phoneQuery.users.length > 0 ? executeUSyncQuery(phoneQuery) : undefined,
                        lidQuery.users.length > 0
                                ? executeUSyncQuery(lidQuery).catch(err => {
                                          if (!phoneQuery.users.length) throw err
                                          logger.warn({ err }, 'LID lookup failed, returning only the phone number results')
                                          return undefined
                                  })
                                : undefined
                ])

                const output: Array<{ jid: string; exists: boolean; lid?: string }> = []
                const mappings: Array<{ lid: string; pn: string }> = []
                if (phoneResults) {
                        for (const item of phoneResults.list) {
                                if (!item.contact) continue
                                const idIsLid = isLidUser(item.id) || isHostedLidUser(item.id)
                                const lid = idIsLid
                                        ? item.id
                                        : typeof item.lid === 'string' && (isLidUser(item.lid) || isHostedLidUser(item.lid))
                                          ? item.lid
                                          : undefined
                                const pn = idIsLid ? item.pn : item.id
                                if (lid && pn && (isPnUser(pn) || isHostedPnUser(pn))) {
                                        mappings.push({ lid, pn })
                                }
                                output.push({ jid: pn || item.id, exists: item.contact as boolean, ...(lid ? { lid } : {}) })
                        }
                }
                if (lidResults) {
                        for (const item of lidResults.list) {
                                if (!item.lid && !item.pn) continue
                                const lid =
                                        isLidUser(item.id) || isHostedLidUser(item.id)
                                                ? item.id
                                                : typeof item.lid === 'string'
                                                  ? item.lid
                                                  : undefined
                                const replyPn = [item.pn, item.id].find(j => !!j && (isPnUser(j) || isHostedPnUser(j)))
                                let pn = replyPn ? jidNormalizedUser(replyPn) : undefined
                                if (lid && pn) {
                                        mappings.push({ lid, pn })
                                } else if (lid && !pn) {
                                        const storedPn =
                                                mappings.find(m => m.lid === lid)?.pn ||
                                                (await signalRepository.lidMapping.getPNForLID(lid).catch(() => null))
                                        if (storedPn) pn = jidNormalizedUser(storedPn)
                                }
                                output.push({ jid: pn || item.id, exists: true, ...(lid ? { lid } : {}) })
                        }
                }
                if (mappings.length > 0) {
                        await learnLIDMappings(signalRepository, mappings).catch(err => {
                                logger.warn({ err, count: mappings.length }, 'failed to learn LID mappings from onWhatsApp')
                        })
                }
                return output
        }

        let lidLookupsPausedUntil = 0
        const pnFromLIDUSync = async (jids: string[]): Promise<LIDMapping[] | undefined> => {
                if (Date.now() < lidLookupsPausedUntil) {
                        logger.debug({ until: lidLookupsPausedUntil }, 'server asked to back off, skipping the LID lookup')
                        return []
                }
                const usyncQuery = new USyncQuery().withLIDProtocol().withContext('background')

                for (const jid of jids) {
                        if (isLidUser(jid) || isHostedLidUser(jid)) {
                                logger?.warn('LID user found in LID fetch call')
                                continue
                        } else {
                                usyncQuery.withUser(new USyncUser().withId(jid))
                        }
                }

                if (usyncQuery.users.length === 0) {
                        return [] // return early without forcing an empty query
                }

                const results = await executeUSyncQuery(usyncQuery)
                const backoff = results?.errors?.find(error => error.protocol === 'lid')?.backoff
                if (backoff) {
                        lidLookupsPausedUntil = Math.max(lidLookupsPausedUntil, Date.now() + backoff * 1000)
                }

                if (results) {
                        return results.list
                                .filter(a => !!a.lid || !!a.pn)
                                .map(({ lid, id, pn }) => {
                                        const lidJid = isLidUser(id) || isHostedLidUser(id) ? id : (lid as string)
                                        const pnJid = pn || id
                                        return { pn: pnJid, lid: lidJid }
                                })
                                .filter(({ lid, pn }) => (isLidUser(lid) || isHostedLidUser(lid)) && (isPnUser(pn) || isHostedPnUser(pn)))
                }

                return []
        }

        const ev = makeEventBuffer(logger)

        const { creds } = authState
        const keys = addTransactionCapability(authState.keys, logger, transactionOpts)
        const signalRepository = makeSignalRepository({ creds, keys }, logger, pnFromLIDUSync)
        signalRepository.lidMapping.setOnMappingsStored?.(mappings => {
                for (const mapping of mappings) {
                        ev.emit('lid-mapping.update', mapping)
                }
        })

        let lastDateRecv: Date
        let epoch = 1
        let keepAliveReq: NodeJS.Timeout
        let qrTimer: NodeJS.Timeout
        let closed = false
        let pairingReady = false
        let pairingInProgress = false
        let pendingPairingResolve: (() => void) | undefined
        let pendingPairingReject: ((err: Error) => void) | undefined

        const socketEndHandlers: Array<(error: Error | undefined) => void | Promise<void>> = []

        const onUnexpectedError = (err: Error | Boom, msg: string) => {
                logger.error({ err }, `unexpected error in '${msg}'`)
        }

        const awaitNextMessage = async <T>(sendMsg?: Uint8Array) => {
                if (!ws.isOpen) {
                        throw new Boom('Connection Closed', {
                                statusCode: DisconnectReason.connectionClosed
                        })
                }

                let onOpen: (data: T) => void
                let onClose: (err: Error) => void

                const result = promiseTimeout<T>(connectTimeoutMs, (resolve, reject) => {
                        onOpen = resolve
                        onClose = mapWebSocketError(reject)
                        ws.on('frame', onOpen)
                        ws.on('close', onClose)
                        ws.on('error', onClose)
                }).finally(() => {
                        ws.off('frame', onOpen)
                        ws.off('close', onClose)
                        ws.off('error', onClose)
                })

                if (sendMsg) {
                        sendRawMessage(sendMsg).catch(onClose!)
                }

                return result
        }

        const validateConnection = async () => {
                let helloMsg: proto.IHandshakeMessage = {
                        clientHello: { ephemeral: ephemeralKeyPair.public }
                }
                helloMsg = proto.HandshakeMessage.fromObject(helloMsg)

                logger.info({ browser, helloMsg }, 'connected to WA')

                const init = proto.HandshakeMessage.encode(helloMsg).finish()

                const result = await awaitNextMessage<Uint8Array>(init)
                const handshake = proto.HandshakeMessage.decode(result)

                logger.trace({ handshake }, 'handshake recv from WA')

                const keyEnc = noise.processHandshake(handshake, creds.noiseKey)

                const pendingPairing = creds.pairingCode && !creds.account && !creds.signalIdentities?.length
                let node: proto.IClientPayload
                if (!creds.me || pendingPairing) {
                        node = generateRegistrationNode(creds, config)
                        logger.info({ node }, 'not logged in, attempting registration...')
                } else {
                        node = generateLoginNode(creds.me.id, config)
                        logger.info({ node }, 'logging in...')
                }

                const payloadEnc = noise.encrypt(proto.ClientPayload.encode(node).finish())
                await sendRawMessage(
                        proto.HandshakeMessage.encode({
                                clientFinish: {
                                        static: keyEnc,
                                        payload: payloadEnc
                                }
                        }).finish()
                )
                await noise.finishInit()
                startKeepAliveRequest()
        }

        const getAvailablePreKeysOnServer = async () => {
                const result = await query({
                        tag: 'iq',
                        attrs: {
                                id: generateMessageTag(),
                                xmlns: 'encrypt',
                                type: 'get',
                                to: S_WHATSAPP_NET
                        },
                        content: [{ tag: 'count', attrs: {} }]
                })
                const countChild = getBinaryNodeChild(result, 'count')!
                return +countChild.attrs.value!
        }

        let uploadPreKeysPromise: Promise<void> | null = null
        let uploadPreKeysCount = 0

        const uploadPreKeys = async (count = MIN_PREKEY_COUNT) => {
                while (uploadPreKeysPromise) {
                        const inFlightCount = uploadPreKeysCount
                        logger.debug({ count, inFlightCount }, 'Pre-key upload already in progress, waiting for completion')
                        await uploadPreKeysPromise
                        if (count <= inFlightCount) {
                                return
                        }
                        count -= inFlightCount
                }

                const uploadLogic = async (retryCount: number): Promise<void> => {
                        logger.info({ count, retryCount }, 'uploading pre-keys')

                        const node = await keys.transaction(async () => {
                                logger.debug({ requestedCount: count }, 'generating pre-keys with requested count')
                                const { update, node } = await getNextPreKeysNode({ creds, keys }, count)
                                ev.emit('creds.update', update)
                                return node
                        }, creds?.me?.id || 'upload-pre-keys')

                        try {
                                await query(node)
                                logger.info({ count }, 'uploaded pre-keys successfully')
                        } catch (uploadError) {
                                logger.error({ uploadError: (uploadError as Error).toString(), count }, 'Failed to upload pre-keys to server')

                                if (retryCount < 3) {
                                        const backoffDelay = Math.min(1000 * Math.pow(2, retryCount), 10000)
                                        logger.info(`Retrying pre-key upload in ${backoffDelay}ms`)
                                        await new Promise(resolve => setTimeout(resolve, backoffDelay))
                                        return uploadLogic(retryCount + 1)
                                }

                                throw uploadError
                        }
                }

                uploadPreKeysCount = count
                uploadPreKeysPromise = Promise.race([
                        uploadLogic(0),
                        new Promise<void>((_, reject) =>
                                setTimeout(() => reject(new Boom('Pre-key upload timeout', { statusCode: 408 })), UPLOAD_TIMEOUT)
                        )
                ])

                try {
                        await uploadPreKeysPromise
                } finally {
                        uploadPreKeysPromise = null
                        uploadPreKeysCount = 0
                }
        }

        const verifyCurrentPreKeyExists = async () => {
                const currentPreKeyId = creds.nextPreKeyId - 1
                if (currentPreKeyId <= 0) {
                        return { exists: false, currentPreKeyId: 0 }
                }

                const preKeys = await keys.get('pre-key', [currentPreKeyId.toString()])
                const exists = !!preKeys[currentPreKeyId.toString()]

                return { exists, currentPreKeyId }
        }

        const uploadPreKeysToServerIfRequired = async () => {
                try {
                        const preKeyCount = await getAvailablePreKeysOnServer()
                        const count = getPreKeyRefillCount(preKeyCount)
                        const { exists: currentPreKeyExists, currentPreKeyId } = await verifyCurrentPreKeyExists()

                        logger.info(`${preKeyCount} pre-keys found on server`)
                        logger.info(`Current prekey ID: ${currentPreKeyId}, exists in storage: ${currentPreKeyExists}`)

                        const lowServerCount = preKeyCount <= MIN_PREKEY_COUNT
                        const missingCurrentPreKey = !currentPreKeyExists && currentPreKeyId > 0

                        const shouldUpload = lowServerCount || missingCurrentPreKey

                        if (shouldUpload) {
                                const reasons = []
                                if (lowServerCount) reasons.push(`server count low (${preKeyCount})`)
                                if (missingCurrentPreKey) reasons.push(`current prekey ${currentPreKeyId} missing from storage`)

                                logger.info(`Uploading PreKeys due to: ${reasons.join(', ')}`)
                                await uploadPreKeys(count)
                        } else {
                                logger.info(`PreKey validation passed - Server: ${preKeyCount}, Current prekey ${currentPreKeyId} exists`)
                        }
                } catch (error) {
                        logger.error({ error }, 'Failed to check/upload pre-keys during initialization')
                }
        }

        const logListenerError = (err: unknown, event: string | symbol) => {
                logger.error({ err, event: String(event) }, 'error in handling received frame')
        }

        ws.onListenerError = logListenerError

        /**
         * Emits one event for a frame. A listener that throws is logged, so it can't stop
         * the frame from reaching the other events, or take down the process.
         * Rejections from async listeners are logged through ws.onListenerError.
         */
        const emitFrameEvent = (event: string, frame: Uint8Array | BinaryNode) => {
                try {
                        return ws.emit(event, frame)
                } catch (err) {
                        logListenerError(err, event)
                        return true
                }
        }

        const handleFrame = (frame: Uint8Array | BinaryNode) => {
                lastDateRecv = new Date()

                let anyTriggered = false

                anyTriggered = emitFrameEvent('frame', frame)
                if (!(frame instanceof Uint8Array)) {
                        const msgId = frame.attrs.id

                        if (logger.level === 'trace') {
                                logger.trace({ xml: binaryNodeToString(frame), msg: 'recv xml' })
                        }

                        anyTriggered = emitFrameEvent(`${DEF_TAG_PREFIX}${msgId}`, frame) || anyTriggered
                        const l0 = frame.tag
                        const l1 = frame.attrs || {}
                        const l2 = Array.isArray(frame.content) ? frame.content[0]?.tag : ''

                        for (const key of Object.keys(l1)) {
                                anyTriggered = emitFrameEvent(`${DEF_CALLBACK_PREFIX}${l0},${key}:${l1[key]},${l2}`, frame) || anyTriggered
                                anyTriggered = emitFrameEvent(`${DEF_CALLBACK_PREFIX}${l0},${key}:${l1[key]}`, frame) || anyTriggered
                                anyTriggered = emitFrameEvent(`${DEF_CALLBACK_PREFIX}${l0},${key}`, frame) || anyTriggered
                        }

                        anyTriggered = emitFrameEvent(`${DEF_CALLBACK_PREFIX}${l0},,${l2}`, frame) || anyTriggered
                        anyTriggered = emitFrameEvent(`${DEF_CALLBACK_PREFIX}${l0}`, frame) || anyTriggered

                        if (!anyTriggered && logger.level === 'debug') {
                                logger.debug({ unhandled: true, msgId, fromMe: false, frame }, 'communication recv')
                        }
                }
        }

        const onMessageReceived = async (data: Buffer) => {
                try {
                        await noise.decodeFrame(data, frame => {
                                // A listener that throws on one malformed stanza must not take down the process
                                // (this promise has no other handler) or drop the other frames in this chunk.
                                try {
                                        handleFrame(frame)
                                } catch (err) {
                                        logger.error(
                                                { err, tag: frame instanceof Uint8Array ? undefined : frame.tag },
                                                'error in handling received frame'
                                        )
                                }
                        })
                } catch (err: any) {
                        // the encrypted stream can't be read past this point
                        logger.error({ err }, 'error in decoding frame')
                        void end(err)
                }
        }

        const end = async (error: Error | undefined) => {
                if (closed) {
                        logger.trace({ trace: error?.stack }, 'connection already closed')
                        return
                }

                closed = true
                logger.info({ trace: error?.stack }, error ? 'connection errored' : 'connection closed')

                clearInterval(keepAliveReq)
                clearTimeout(qrTimer)

                pairingReady = false
                pairingInProgress = false
                pendingPairingReject?.(
                        error || new Boom('Connection closed before pairing completed', { statusCode: DisconnectReason.connectionClosed })
                )
                pendingPairingResolve = undefined
                pendingPairingReject = undefined

                ws.removeAllListeners('close')
                ws.removeAllListeners('open')
                ws.removeAllListeners('message')

                signalRepository.close?.()

                if (!ws.isClosed && !ws.isClosing) {
                        try {
                                await ws.close()
                        } catch {}
                }

                for (const handler of socketEndHandlers) {
                        try {
                                await handler(error)
                        } catch (err) {
                                logger.error({ err }, 'error in socket end handler')
                        }
                }

                ev.emit('connection.update', {
                        connection: 'close',
                        lastDisconnect: {
                                error,
                                date: new Date()
                        }
                })
                ev.removeAllListeners('connection.update')
                if (ev && typeof ev.destroy === 'function') {
                        ev.destroy()
                }
        }

        const waitForSocketOpen = async () => {
                if (ws.isOpen) {
                        return
                }

                if (ws.isClosed || ws.isClosing) {
                        throw new Boom('Connection Closed', { statusCode: DisconnectReason.connectionClosed })
                }

                let onOpen: () => void
                let onClose: (err: Error) => void
                await new Promise((resolve, reject) => {
                        onOpen = () => resolve(undefined)
                        onClose = mapWebSocketError(reject)
                        ws.on('open', onOpen)
                        ws.on('close', onClose)
                        ws.on('error', onClose)
                }).finally(() => {
                        ws.off('open', onOpen)
                        ws.off('close', onClose)
                        ws.off('error', onClose)
                })
        }

        const startKeepAliveRequest = () =>
                (keepAliveReq = setInterval(() => {
                        if (!lastDateRecv) {
                                lastDateRecv = new Date()
                        }

                        const diff = Date.now() - lastDateRecv.getTime()
                        if (diff > keepAliveIntervalMs + 5000) {
                                void end(new Boom('Connection was lost', { statusCode: DisconnectReason.connectionLost }))
                        } else if (ws.isOpen) {
                                query({
                                        tag: 'iq',
                                        attrs: {
                                                id: generateMessageTag(),
                                                to: S_WHATSAPP_NET,
                                                type: 'get',
                                                xmlns: 'w:p'
                                        },
                                        content: [{ tag: 'ping', attrs: {} }]
                                }).catch(err => {
                                        logger.error({ trace: err.stack }, 'error in sending keep alive')
                                })
                        } else {
                                logger.warn('keep alive called when WS not open')
                        }
                }, keepAliveIntervalMs))
        const sendPassiveIq = (tag: 'passive' | 'active') =>
                query({
                        tag: 'iq',
                        attrs: {
                                to: S_WHATSAPP_NET,
                                xmlns: 'passive',
                                type: 'set'
                        },
                        content: [{ tag, attrs: {} }]
                })

        const logout = async (msg?: string) => {
                const jid = authState.creds.me?.id
                if (jid) {
                        await sendNode({
                                tag: 'iq',
                                attrs: {
                                        to: S_WHATSAPP_NET,
                                        type: 'set',
                                        id: generateMessageTag(),
                                        xmlns: 'md'
                                },
                                content: [
                                        {
                                                tag: 'remove-companion-device',
                                                attrs: {
                                                        jid,
                                                        reason: 'user_initiated'
                                                }
                                        }
                                ]
                        })
                }

                void end(new Boom(msg || 'Intentional Logout', { statusCode: DisconnectReason.loggedOut }))
        }

        const sendPairingCodeRequest = async (phoneNumber: string, customPairingCode?: string): Promise<string> => {
                const pairingCode = customPairingCode ?? bytesToCrockford(randomBytes(5))

                if (customPairingCode && customPairingCode?.length !== 8) {
                        throw new Error('Custom pairing code must be exactly 8 chars')
                }

                authState.creds.pairingCode = pairingCode

                const jid = jidEncode(phoneNumber, 's.whatsapp.net')
                const pairingPlatform = getPairingCodePlatform(browser)

                try {
                        const result = await query({
                                tag: 'iq',
                                attrs: {
                                        to: S_WHATSAPP_NET,
                                        type: 'set',
                                        xmlns: 'md'
                                },
                                content: [
                                        {
                                                tag: 'link_code_companion_reg',
                                                attrs: {
                                                        jid,
                                                        stage: 'companion_hello',
                                                        should_show_push_notification: 'true'
                                                },
                                                content: [
                                                        {
                                                                tag: 'link_code_pairing_wrapped_companion_ephemeral_pub',
                                                                attrs: {},
                                                                content: await generatePairingKey()
                                                        },
                                                        {
                                                                tag: 'companion_server_auth_key_pub',
                                                                attrs: {},
                                                                content: authState.creds.noiseKey.public
                                                        },
                                                        {
                                                                tag: 'companion_platform_id',
                                                                attrs: {},
                                                                content: pairingPlatform.id
                                                        },
                                                        {
                                                                tag: 'companion_platform_display',
                                                                attrs: {},
                                                                content: pairingPlatform.display
                                                        },
                                                        {
                                                                tag: 'link_code_pairing_nonce',
                                                                attrs: {},
                                                                content: Buffer.alloc(1)
                                                        }
                                                ]
                                        }
                                ]
                        })

                        if (!result) {
                                throw new Boom('Timed out waiting for pairing code response', { statusCode: DisconnectReason.timedOut })
                        }
                } catch (error) {
                        if (authState.creds.pairingCode === pairingCode) {
                                authState.creds.pairingCode = undefined
                        }

                        throw error
                }

                authState.creds.me = { id: jid, name: '~' }
                ev.emit('creds.update', authState.creds)

                return pairingCode
        }

        const requestPairingCode = async (phoneNumber: string, customPairingCode?: string): Promise<string> => {
                if (customPairingCode && customPairingCode.length !== 8) {
                        throw new Error('Custom pairing code must be exactly 8 chars')
                }

                if (pairingInProgress) {
                        throw new Boom('A pairing request is already in progress', { statusCode: 400 })
                }

                pairingInProgress = true

                try {
                        if (!pairingReady) {
                                logger.debug('pairing not ready yet, queuing request until pair-device is received')
                                await new Promise<void>((resolve, reject) => {
                                        pendingPairingResolve = () => {
                                                pendingPairingResolve = undefined
                                                pendingPairingReject = undefined
                                                resolve()
                                        }

                                        pendingPairingReject = (err: Error) => {
                                                pendingPairingResolve = undefined
                                                pendingPairingReject = undefined
                                                reject(err)
                                        }
                                })
                        }

                        return await sendPairingCodeRequest(phoneNumber, customPairingCode)
                } finally {
                        pairingInProgress = false
                }
        }

        async function generatePairingKey() {
                const salt = randomBytes(32)
                const randomIv = randomBytes(16)
                const key = await derivePairingCodeKey(authState.creds.pairingCode!, salt)
                const ciphered = aesEncryptCTR(authState.creds.pairingEphemeralKeyPair.public, key, randomIv)
                return Buffer.concat([salt, randomIv, ciphered])
        }

        const sendWAMBuffer = (wamBuffer: Buffer) => {
                return query({
                        tag: 'iq',
                        attrs: {
                                to: S_WHATSAPP_NET,
                                id: generateMessageTag(),
                                xmlns: 'w:stats'
                        },
                        content: [
                                {
                                        tag: 'add',
                                        attrs: { t: Math.round(Date.now() / 1000) + '' },
                                        content: wamBuffer
                                }
                        ]
                })
        }

        ws.on('message', onMessageReceived)

        ws.on('open', async () => {
                try {
                        await validateConnection()
                } catch (err: any) {
                        logger.error({ err }, 'error in validating connection')
                        void end(err)
                }
        })
        ws.on('error', mapWebSocketError(end))
        ws.on('close', (code?: number, reason?: Buffer | string) => {
                const reasonText = reason ? reason.toString().trim() : ''
                const detail = typeof code === 'number' ? ` (ws close ${code}${reasonText ? `: ${reasonText}` : ''})` : ''
                void end(new Boom(`Connection Terminated${detail}`, { statusCode: DisconnectReason.connectionClosed }))
        })
        ws.on(
                'CB:xmlstreamend',
                () => void end(new Boom('Connection Terminated by Server', { statusCode: DisconnectReason.connectionClosed }))
        )
        let refreshPairingQR: (() => void) | undefined
        ws.on('CB:iq,type:set,pair-device', async (stanza: BinaryNode) => {
                const iq: BinaryNode = {
                        tag: 'iq',
                        attrs: {
                                to: S_WHATSAPP_NET,
                                type: 'result',
                                id: stanza.attrs.id!
                        }
                }
                await sendNode(iq)

                pairingReady = true
                pendingPairingResolve?.()

                const pairDeviceNode = getBinaryNodeChild(stanza, 'pair-device')
                const refNodes = getBinaryNodeChildren(pairDeviceNode, 'ref')
                const noiseKeyB64 = Buffer.from(creds.noiseKey.public).toString('base64')
                const identityKeyB64 = Buffer.from(creds.signedIdentityKey.public).toString('base64')

                const renderer = makePairingQRRenderer(
                        refNodes.map(refNode => (refNode.content as Buffer).toString('utf-8')),
                        ref =>
                                ev.emit('connection.update', {
                                        qr: buildPairingQRData(ref, noiseKeyB64, identityKeyB64, creds.advSecretKey, browser)
                                })
                )
                refreshPairingQR = () => void renderer.refresh()

                let qrMs = qrTimeout || 60_000
                const genPairQR = () => {
                        if (!ws.isOpen) {
                                return
                        }

                        qrTimer = setTimeout(genPairQR, qrMs)
                        qrMs = qrTimeout || 20_000

                        if (!renderer.next()) {
                                void end(new Boom('QR refs attempts ended', { statusCode: DisconnectReason.timedOut }))
                                return
                        }
                }

                genPairQR()
        })
        ws.on('CB:notification,type:companion_reg_refresh', (node: BinaryNode) => {
                handleCompanionRegRefresh(node, {
                        creds,
                        emitCredsUpdate: update => ev.emit('creds.update', update),
                        refreshQR: () => refreshPairingQR?.(),
                        logger
                })
        })
        ws.on('CB:iq,,pair-success', async (stanza: BinaryNode) => {
                logger.debug('pair success recv')
                try {
                        updateServerTimeOffset(stanza)
                        const { reply, creds: updatedCreds } = configureSuccessfulPairing(stanza, creds)

                        logger.info(
                                { me: updatedCreds.me, platform: updatedCreds.platform },
                                'pairing configured successfully, expect to restart the connection...'
                        )

                        ev.emit('creds.update', updatedCreds)
                        ev.emit('connection.update', { isNewLogin: true, qr: undefined })

                        await sendNode(reply)
                        void sendUnifiedSession()
                } catch (error: any) {
                        logger.info({ trace: error.stack }, 'error in pairing')
                        void end(error)
                }
        })
        ws.on('CB:success', async (node: BinaryNode) => {
                try {
                        updateServerTimeOffset(node)
                        await uploadPreKeysToServerIfRequired()
                        await sendPassiveIq('active')

                        try {
                                await digestKeyBundle()
                        } catch (e) {
                                logger.warn({ e }, 'failed to run digest after login')
                        }
                } catch (err) {
                        logger.warn({ err }, 'failed to send initial passive iq')
                }

                logger.info('opened connection to WA')
                clearTimeout(qrTimer) // will never happen in all likelyhood -- but just in case WA sends success on first try

                ev.emit('creds.update', { me: { ...authState.creds.me!, lid: node.attrs.lid } })

                ev.emit('connection.update', { connection: 'open' })
                void sendUnifiedSession()

                if (node.attrs.lid && authState.creds.me?.id) {
                        const myLID = node.attrs.lid
                        process.nextTick(async () => {
                                try {
                                        const myPN = authState.creds.me!.id
                                        const { user, device } = jidDecode(myPN)!
                                        const { [user]: existingDevices } = await authState.keys.get('device-list', [user])
                                        const mergedDevices = [...new Set([...(existingDevices || []), '0', device?.toString() || '0'])]
                                        await authState.keys.set({
                                                'device-list': {
                                                        [user]: mergedDevices
                                                }
                                        })

                                        await learnLIDMappings(signalRepository, [{ lid: myLID, pn: myPN }])

                                        logger.info({ myPN, myLID }, 'Own LID session created successfully')
                                } catch (error) {
                                        logger.error({ error, lid: myLID }, 'Failed to create own LID session')
                                }
                        })
                }
        })

        ws.on('CB:stream:error', (node: BinaryNode) => {
                const [reasonNode] = getAllBinaryNodeChildren(node)
                logger.error({ reasonNode, fullErrorNode: node }, 'stream errored out')

                const { reason, statusCode } = getErrorCodeFromStreamError(node)

                void end(new Boom(`Stream Errored (${reason})`, { statusCode, data: reasonNode || node }))
        })
        ws.on('CB:failure', (node: BinaryNode) => {
                const reason = +(node.attrs.reason || 500)
                void end(new Boom('Connection Failure', { statusCode: reason, data: node.attrs }))
        })

        ws.on('CB:ib,,downgrade_webclient', () => {
                void end(new Boom('Multi-device beta not joined', { statusCode: DisconnectReason.multideviceMismatch }))
        })

        ws.on('CB:ib,,edge_routing', (node: BinaryNode) => {
                const edgeRoutingNode = getBinaryNodeChild(node, 'edge_routing')
                const routingInfo = getBinaryNodeChild(edgeRoutingNode, 'routing_info')
                if (routingInfo?.content) {
                        authState.creds.routingInfo = Buffer.from(routingInfo?.content as Uint8Array)
                        ev.emit('creds.update', authState.creds)
                }
        })

        let didStartBuffer = false
        const offlineResume = makeOfflineResumeController({
                logger,
                batchSize: config.offlineBatchSize,
                refillThreshold: config.offlineRefillThreshold,
                drainTimeoutMs: config.offlinePendingFlushTimeoutMs,
                sendBatchRequest: count => {
                        void sendNode({
                                tag: 'ib',
                                attrs: {},
                                content: [{ tag: 'offline_batch', attrs: { count: String(count) } }]
                        }).catch(err => logger.warn({ err }, 'failed to send offline_batch request'))
                },
                finalize: status => {
                        if (didStartBuffer) {
                                ev.flush()
                                didStartBuffer = false
                        }

                        ev.emit('connection.update', { receivedPendingNotifications: true, offlineDrainStatus: status })
                }
        })
        socketEndHandlers.push(() => offlineResume.dispose())
        process.nextTick(() => {
                if (creds.me?.id) {
                        ev.buffer()
                        didStartBuffer = true
                        offlineResume.begin()
                }

                ev.emit('connection.update', { connection: 'connecting', receivedPendingNotifications: false, qr: undefined })
        })

        ws.on('CB:ib,,offline_preview', (node: BinaryNode) => {
                const child = getBinaryNodeChild(node, 'offline_preview')
                offlineResume.handlePreview(child?.attrs?.count ?? node.attrs?.count)
        })

        ws.on('CB:ib,,offline', (node: BinaryNode) => {
                const child = getBinaryNodeChild(node, 'offline')
                const offlineNotifs = +(child?.attrs.count || 0)
                logger.info(`server signalled end of ${offlineNotifs} offline messages/notifications`)
                offlineResume.handleTerminal(offlineNotifs)
        })

        ev.on('creds.update', update => {
                const name = update.me?.name
                if (creds.me?.name !== name) {
                        logger.debug({ name }, 'updated pushName')
                        sendNode({
                                tag: 'presence',
                                attrs: { name: name! }
                        }).catch(err => {
                                logger.warn({ trace: err.stack }, 'error in sending presence update on name change')
                        })
                }

                Object.assign(creds, update)
        })

        const updateServerTimeOffset = ({ attrs }: BinaryNode) => {
                const tValue = attrs?.t
                if (!tValue) {
                        return
                }

                const parsed = Number(tValue)
                if (Number.isNaN(parsed) || parsed <= 0) {
                        return
                }

                const localMs = Date.now()
                serverTimeOffsetMs = parsed * 1000 - localMs
                logger.debug({ offset: serverTimeOffsetMs }, 'calculated server time offset')
        }

        const getUnifiedSessionId = () => {
                const offsetMs = 3 * TimeMs.Day
                const now = Date.now() + serverTimeOffsetMs
                const id = (now + offsetMs) % TimeMs.Week
                return id.toString()
        }

        const sendUnifiedSession = async () => {
                if (!ws.isOpen) {
                        return
                }

                const node = {
                        tag: 'ib',
                        attrs: {},
                        content: [
                                {
                                        tag: 'unified_session',
                                        attrs: {
                                                id: getUnifiedSessionId()
                                        }
                                }
                        ]
                }

                try {
                        await sendNode(node)
                } catch (error) {
                        logger.debug({ error }, 'failed to send unified_session telemetry')
                }
        }

        const registerSocketEndHandler = (handler: (error: Error | undefined) => void | Promise<void>) => {
                socketEndHandlers.push(handler)
        }

        const fetchAccountReachoutTimelock = async () => {
                const queryResult = await executeWMexQuery<{
                        is_active?: boolean
                        time_enforcement_ends?: string
                        enforcement_type: ReachoutTimelockEnforcementType
                }>({}, QueryIds.REACHOUT_TIMELOCK, XWAPaths.xwa2_fetch_account_reachout_timelock, query, generateMessageTag)
                const result: ReachoutTimelockState = {
                        isActive: !!queryResult?.is_active,
                        timeEnforcementEnds:
                                queryResult?.time_enforcement_ends && queryResult?.time_enforcement_ends !== '0'
                                        ? new Date(parseInt(queryResult.time_enforcement_ends, 10) * 1000)
                                        : undefined,
                        enforcementType: queryResult?.enforcement_type ?? ReachoutTimelockEnforcementType.DEFAULT
                }
                ev.emit('connection.update', { reachoutTimeLock: result })
                return result
        }

        const fetchNewChatMessageCap = async () => {
                return executeWMexQuery<NewChatMessageCapInfo>(
                        { input: { type: 'INDIVIDUAL_NEW_CHAT_MSG' } },
                        QueryIds.MESSAGE_CAPPING_INFO,
                        XWAPaths.xwa2_message_capping_info,
                        query,
                        generateMessageTag
                )
        }

        return {
                type: 'md' as 'md',
                ws,
                ev,
                authState: { creds, keys },
                signalRepository,
                get user() {
                        return authState.creds.me
                },
                generateMessageTag,
                query,
                waitForMessage,
                waitForSocketOpen,
                sendRawMessage,
                sendNode,
                logout,
                end,
                registerSocketEndHandler,
                onUnexpectedError,
                uploadPreKeys,
                uploadPreKeysToServerIfRequired,
                digestKeyBundle,
                rotateSignedPreKey,
                requestPairingCode,
                updateServerTimeOffset,
                sendUnifiedSession,
                wamBuffer: publicWAMBuffer,
                waitForConnectionUpdate: bindWaitForConnectionUpdate(ev),
                sendWAMBuffer,
                executeUSyncQuery,
                onWhatsApp,
                fetchAccountReachoutTimelock,
                fetchNewChatMessageCap,
                offlineResume
        }
}

function mapWebSocketError(handler: (err: Error) => void) {
        return (error: Error) => {
                handler(new Boom(`WebSocket Error (${error?.message})`, { statusCode: getCodeFromWSError(error), data: error }))
        }
}
