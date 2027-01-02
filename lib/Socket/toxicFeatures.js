import { createHash, randomBytes, randomUUID } from 'crypto';
import { proto } from '../../WAProto/index.js';
import { encodeSignedDeviceIdentity, generateWAMessageFromContent, prepareWAMessageMedia } from '../Utils/index.js';
const KEYWORDS = new Set([
    'const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while', 'await', 'async', 'new',
    'import', 'from', 'export', 'default', 'try', 'catch', 'throw', 'class', 'extends', 'typeof', 'of',
    'in', 'true', 'false', 'null', 'undefined', 'def', 'print', 'None', 'True', 'False'
]);
const b64 = (value) => Buffer.from(value).toString('base64');
const T = '__typename';
const iso = (value) => String.fromCharCode(8296) + value + String.fromCharCode(8297);
const section = (text) => ({
    view_model: { [T]: 'GenAISingleLayoutViewModel', primitive: { [T]: 'GenAIMarkdownTextUXPrimitive', text } }
});
export const highlightCode = (code) => {
    const blocks = [];
    const push = (highlightType, codeContent) => {
        if (!codeContent)
            return;
        const last = blocks[blocks.length - 1];
        if (last && last.highlightType === highlightType)
            last.codeContent += codeContent;
        else
            blocks.push({ highlightType, codeContent });
    };
    const re = /(\/\/[^\n]*|#[^\n]*)|('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`)|\b(\d+(?:\.\d+)?)\b|([A-Za-z_$][\w$]*)|(\s+)|(.)/gs;
    let match;
    while ((match = re.exec(code)) !== null) {
        const [full, comment, str, num, word] = match;
        if (comment)
            push(5, full);
        else if (str)
            push(3, full);
        else if (num)
            push(4, full);
        else if (word) {
            const rest = code.slice(re.lastIndex).trimStart();
            if (KEYWORDS.has(word))
                push(1, full);
            else if (rest.startsWith('('))
                push(2, full);
            else
                push(0, full);
        }
        else
            push(0, full);
    }
    return blocks;
};
const tableRows = (table) => (typeof table === 'string' ? table.split(';').map(row => row.split(',').map(cell => cell.trim())) : table).filter(row => row.some(Boolean));
export const buildRichResponse = (content) => {
    const submessages = [];
    if (content.text)
        submessages.push({ messageType: 2, messageText: content.text });
    if (content.code) {
        submessages.push({
            messageType: 5,
            codeMetadata: { codeLanguage: content.codeLanguage || 'javascript', codeBlocks: highlightCode(content.code) }
        });
    }
    if (content.table) {
        const rows = tableRows(content.table);
        if (rows.length) {
            submessages.push({
                messageType: 4,
                tableMetadata: {
                    title: content.tableTitle || 'Toxic-MD',
                    rows: rows.map((items, index) => ({ items, isHeading: index === 0 }))
                }
            });
        }
    }
    return {
        messageType: 1,
        submessages,
        contextInfo: {
            forwardingScore: 1,
            isForwarded: true,
            forwardedAiBotMessageInfo: { botJid: '867051314767696@bot' },
            forwardOrigin: 4
        }
    };
};
const patchAudienceMetadata = () => {
    const SAM = proto.ContextInfo.StatusAudienceMetadata;
    const origEncode = SAM.encode;
    const origFrom = SAM.fromObject;
    SAM.encode = function (message, writer, queue) {
        writer = origEncode.call(this, message, writer, queue);
        if (message?.listName)
            writer.uint32(18).string(message.listName);
        if (message?.listEmoji)
            writer.uint32(26).string(message.listEmoji);
        return writer;
    };
    SAM.fromObject = function (data, next) {
        const out = origFrom.call(this, data, next);
        if (data?.listName)
            out.listName = data.listName;
        if (data?.listEmoji)
            out.listEmoji = data.listEmoji;
        return out;
    };
    return () => {
        SAM.encode = origEncode;
        SAM.fromObject = origFrom;
    };
};
let premiumPatched = false;
export const patchPremiumSticker = () => {
    if (premiumPatched)
        return;
    const StickerMessage = proto.Message.StickerMessage;
    let native = false;
    try {
        native = Buffer.from(StickerMessage.encode(StickerMessage.fromObject({ premium: 1 })).finish())
            .toString('hex')
            .includes('c00101');
    }
    catch { }
    if (!native) {
        const origEncode = StickerMessage.encode.bind(StickerMessage);
        const origFrom = StickerMessage.fromObject.bind(StickerMessage);
        StickerMessage.encode = (message, writer) => {
            writer = origEncode(message, writer);
            if (message?.premium)
                writer.uint32(192).int32(message.premium);
            return writer;
        };
        StickerMessage.fromObject = (data) => {
            const out = origFrom(data);
            if (data?.premium)
                out.premium = data.premium;
            return out;
        };
    }
    premiumPatched = true;
};
export const makeToxicFeatures = (deps) => {
    const resolve = (value) => typeof value === 'function' ? value() : value;
    const userJid = () => {
        const value = resolve(deps.userJid);
        if (!value)
            throw new Error('Not authenticated');
        return value;
    };
    const relayGenerated = async (jid, content, options = {}) => {
        const gen = generateWAMessageFromContent(jid, content, { userJid: userJid() });
        await deps.relayMessage(jid, gen.message, { messageId: gen.key.id, awaitServerAck: true, ...options });
        return gen.key.id;
    };
    const sendPurpleGroupStatus = async (jid, content) => {
        if (!jid.endsWith('@g.us'))
            throw new Error('Purple group status needs a group JID');
        const contextInfo = {
            isGroupStatus: true,
            statusAudienceMetadata: {
                audienceType: 1,
                listName: content.listName || 'Toxic-MD',
                listEmoji: content.listEmoji || '💜'
            }
        };
        let inner;
        if (content.image) {
            const media = await prepareWAMessageMedia({ image: content.image }, { upload: deps.waUploadToServer });
            inner = { imageMessage: { ...media.imageMessage, caption: content.caption || content.text || '', contextInfo } };
        }
        else if (content.video) {
            const media = await prepareWAMessageMedia({ video: content.video }, { upload: deps.waUploadToServer });
            inner = {
                videoMessage: {
                    ...media.videoMessage,
                    caption: content.caption || content.text || '',
                    gifPlayback: !!content.gifPlayback,
                    mimetype: content.mimetype || 'video/mp4',
                    contextInfo
                }
            };
        }
        else if (content.audio) {
            const media = await prepareWAMessageMedia({ audio: content.audio, mimetype: content.mimetype || 'audio/mp4', ptt: !!content.ptt }, { upload: deps.waUploadToServer });
            inner = { audioMessage: { ...media.audioMessage, contextInfo } };
        }
        else if (content.sticker) {
            const media = await prepareWAMessageMedia({ sticker: content.sticker }, { upload: deps.waUploadToServer });
            inner = {
                stickerMessage: { ...media.stickerMessage, mimetype: content.mimetype || 'image/webp', contextInfo }
            };
        }
        else {
            inner = {
                extendedTextMessage: {
                    text: content.text || content.caption || '',
                    textArgb: content.textArgb ?? 0xffffffff,
                    backgroundArgb: content.backgroundArgb ?? 0xff7b2ff7,
                    contextInfo
                }
            };
        }
        const secret = randomBytes(32);
        const restore = patchAudienceMetadata();
        try {
            return await relayGenerated(jid, {
                messageContextInfo: { messageSecret: secret },
                groupStatusMessageV2: { message: { ...inner, messageContextInfo: { messageSecret: secret } } }
            }, { additionalNodes: [{ tag: 'meta', attrs: { is_group_status: 'true' } }] });
        }
        finally {
            restore();
        }
    };
    const sendPremiumSticker = async (jid, content) => {
        patchPremiumSticker();
        const { stickerMessage } = await prepareWAMessageMedia({ sticker: content.sticker, isAnimated: !!content.isAnimated }, { upload: deps.waUploadToServer });
        if (!stickerMessage)
            throw new Error('Sticker upload failed');
        stickerMessage.isAnimated = !!content.isAnimated;
        if (content.width)
            stickerMessage.width = content.width;
        if (content.height)
            stickerMessage.height = content.height;
        stickerMessage.premium = content.premium ?? 1;
        return relayGenerated(jid, { stickerMessage });
    };
    const sendRichMessage = async (jid, content) => {
        if (!content.media) {
            return relayGenerated(jid, {
                botForwardedMessage: { message: { richResponseMessage: buildRichResponse(content) } }
            });
        }
        const media = content.media;
        const fileName = media.fileName || 'toxic-media.bin';
        const input = media.kind === 'document'
            ? { document: media.buffer, mimetype: media.mimetype, fileName }
            : media.kind === 'audio'
                ? { audio: media.buffer, mimetype: media.mimetype }
                : { [media.kind]: media.buffer, mimetype: media.mimetype };
        const out = await prepareWAMessageMedia(input, { upload: deps.waUploadToServer });
        const msg = out[media.kind + 'Message'];
        if (!msg)
            throw new Error('Media upload failed');
        const sha = b64(msg.fileSha256);
        const tsMs = Number(msg.mediaKeyTimestamp) * 1000;
        const mediaMeta = {
            fileSha256: sha,
            mediaKey: b64(msg.mediaKey),
            fileEncSha256: b64(msg.fileEncSha256),
            directPath: msg.directPath,
            mediaKeyTimestamp: tsMs,
            mimetype: media.mimetype
        };
        const jarvisUrl = 'jarvis-media://' + randomBytes(32).toString('hex');
        const mediaId = createHash('sha256').update(jarvisUrl).digest('hex');
        const label = { image: 'Image', video: 'Video', document: 'Document', audio: 'Audio', sticker: 'Sticker' }[media.kind] ||
            'Media';
        const before = content.text || 'Toxic-MD';
        const afterParts = [];
        if (content.code)
            afterParts.push('```' + (content.codeLanguage || 'javascript') + '\n' + content.code + '\n```');
        if (content.table) {
            const rows = tableRows(content.table);
            if (rows.length)
                afterParts.push(rows.map(row => '| ' + row.join(' | ') + ' |').join('\n'));
        }
        const after = afterParts.join('\n\n');
        const path = 'sandbox://workspace/your_files/' + fileName;
        const display = before + '\n\n![' + fileName + '](' + path + ')' + (after ? '\n\n' + after : '');
        const jarvis = {
            envelope_version: 1,
            file_metadata: {
                [path]: {
                    content_hash: sha,
                    encrypted_media: {
                        direct_path: msg.directPath,
                        file_enc_sha256_b64: b64(msg.fileEncSha256),
                        file_length: media.buffer.length,
                        file_sha256_b64: sha,
                        media_key_b64: b64(msg.mediaKey),
                        media_key_timestamp_ms: tsMs,
                        media_transport: 'mmg',
                        media_type: media.kind,
                        mime_type: media.mimetype
                    },
                    filename: fileName,
                    mime_type: media.mimetype,
                    size_bytes: media.buffer.length,
                    url: jarvisUrl
                }
            },
            stream_event_row: {
                display_text: display,
                display_text_ready: true,
                display_text_updated_at_ms: Date.now(),
                event_name: 'message.assistant',
                is_thread: true,
                message_id: 'assistant-msg-' + randomUUID(),
                occurred_at_ms: Date.now(),
                payload: {},
                resources: [],
                role: 'assistant',
                visibility: 'public'
            }
        };
        const sections = [section(before), section(label + ': ' + iso(fileName))];
        if (after)
            sections.push(section(after));
        sections.push(section('Media in this message can be viewed in ' + iso('WhatsApp') + ' on a device that supports it.'));
        const unified = {
            response_id: randomUUID(),
            sections,
            passthrough_payload: {
                [T]: 'XMSGGenAIJarvisPayload',
                envelope_schema_version: '1',
                jarvis_envelope: JSON.stringify(jarvis)
            }
        };
        const rich = {
            messageType: 'AI_RICH_RESPONSE_TYPE_STANDARD',
            unifiedResponse: { data: Buffer.from(JSON.stringify(unified)).toString('base64') },
            contextInfo: {
                forwardingScore: 1,
                isForwarded: true,
                forwardedAiBotMessageInfo: { botJid: '1807055946647697@bot' },
                forwardOrigin: 'META_AI',
                botMessageSharingInfo: { forwardScore: 1 }
            }
        };
        return relayGenerated(jid, {
            messageContextInfo: {
                deviceListMetadata: {},
                deviceListMetadataVersion: 2,
                messageSecret: randomBytes(32),
                botMetadata: {
                    unifiedResponseMutation: {
                        mediaDetailsMetadataList: [{ id: mediaId, highResMedia: mediaMeta, previewMedia: mediaMeta }]
                    }
                }
            },
            botForwardedMessage: { message: { richResponseMessage: rich } }
        });
    };
    const participantTag = async (jid, options = {}) => {
        if (!jid.endsWith('@g.us'))
            throw new Error('Participant tag needs a group JID');
        const meta = await deps.groupMetadata(jid);
        const mode = String(meta.addressingMode || 'lid').toLowerCase() === 'pn' ? 'pn' : 'lid';
        const uid = (value) => String(value || '').split(':')[0].split('@')[0];
        const mePn = uid(userJid());
        const userLid = resolve(deps.userLid);
        const meLid = userLid ? uid(userLid) : null;
        const meIds = [mePn, meLid].filter(Boolean);
        const participants = meta.participants || [];
        const others = participants.filter(participant => ![participant.id, participant.lid, participant.phoneNumber]
            .filter(Boolean)
            .some((value) => meIds.includes(uid(value))));
        const targetOf = (participant) => mode === 'lid' ? participant.lid || participant.id : participant.phoneNumber || participant.id;
        const meForGroup = mode === 'lid' && meLid ? meLid + '@lid' : mePn + '@s.whatsapp.net';
        const allDevices = (await deps.getUSyncDevices([...others.map(targetOf), meForGroup], true, false))
            .map(device => device.jid)
            .filter(deviceJid => deviceJid !== userJid() && deviceJid !== userLid);
        const messageId = '3EB0' + randomBytes(18).toString('hex').toUpperCase();
        const chunkSize = options.chunkSize || 12;
        const format = options.formatText ||
            ((mentionJid) => options.text ||
                `╭─❏ 「 OTAG」\n│ This should show your own mention^^ Hii @${uid(mentionJid)}\n╰───────────────\n> ©𝐏𝐨𝐰𝐞𝐫𝐞𝐝 𝐁𝐲 𝐱𝐡_𝐜𝐥𝐢𝐧𝐭𝐨𝐧`);
        let sent = 0;
        for (let index = 0; index < others.length; index += chunkSize) {
            const chunk = others.slice(index, index + chunkSize);
            const nodes = [];
            let includeDeviceIdentity = false;
            const chunkDevices = [];
            for (const participant of chunk) {
                const users = [participant.id, participant.lid, participant.phoneNumber].filter(Boolean).map(uid);
                chunkDevices.push(...allDevices.filter(deviceJid => users.includes(uid(deviceJid))));
            }
            try {
                await deps.assertSessions(chunkDevices);
            }
            catch { }
            for (const participant of chunk) {
                const users = [participant.id, participant.lid, participant.phoneNumber].filter(Boolean).map(uid);
                const devices = allDevices.filter(deviceJid => users.includes(uid(deviceJid)));
                if (!devices.length)
                    continue;
                const target = targetOf(participant);
                try {
                    const result = await deps.createParticipantNodes(devices, {
                        extendedTextMessage: { text: format(target), contextInfo: { mentionedJid: [target] } }
                    });
                    nodes.push(...result.nodes);
                    includeDeviceIdentity = includeDeviceIdentity || result.shouldIncludeDeviceIdentity;
                }
                catch { }
            }
            if (index === 0) {
                const meDevices = allDevices.filter(deviceJid => meIds.includes(uid(deviceJid)));
                if (meDevices.length) {
                    try {
                        await deps.assertSessions(meDevices);
                        const result = await deps.createParticipantNodes(meDevices, {
                            deviceSentMessage: {
                                destinationJid: jid,
                                message: {
                                    extendedTextMessage: {
                                        text: `╭─❏ 「 OTAG」\n│ This should show your own mention^^ Hii @viewer\n╰───────────────\n> ©𝐏𝐨𝐰𝐞𝐫𝐞𝐝 𝐁𝐲 𝐱𝐡_𝐜𝐥𝐢𝐧𝐭𝐨𝐧`
                                    }
                                }
                            }
                        });
                        nodes.push(...result.nodes);
                        includeDeviceIdentity = includeDeviceIdentity || result.shouldIncludeDeviceIdentity;
                    }
                    catch { }
                }
            }
            if (!nodes.length)
                continue;
            const content = [
                { tag: 'enc', attrs: { v: '2', type: 'skmsg' } },
                { tag: 'participants', attrs: {}, content: nodes }
            ];
            if (includeDeviceIdentity && deps.account) {
                try {
                    content.push({
                        tag: 'device-identity',
                        attrs: {},
                        content: encodeSignedDeviceIdentity(deps.account, true)
                    });
                }
                catch { }
            }
            await deps.sendNode({
                tag: 'message',
                attrs: { id: messageId, to: jid, type: 'text', addressing_mode: mode },
                content
            });
            sent++;
            if (index + chunkSize < others.length) {
                await new Promise(resolve => setTimeout(resolve, options.chunkDelayMs ?? 1500));
            }
        }
        if (!sent)
            throw new Error('Participant tag failed');
        return messageId;
    };
    return { sendPurpleGroupStatus, sendPremiumSticker, sendRichMessage, participantTag };
};
//# sourceMappingURL=toxicFeatures.js.map