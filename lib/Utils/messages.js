import { Boom } from '@hapi/boom';
import { randomBytes, randomUUID } from 'crypto';
import { promises as fs } from 'fs';
import {} from 'stream';
import { proto } from '../../WAProto/index.js';
import { CALL_AUDIO_PREFIX, CALL_VIDEO_PREFIX, MEDIA_KEYS, URL_REGEX, WA_DEFAULT_EPHEMERAL } from '../Defaults/index.js';
import { WAMessageStatus, WAProto } from '../Types/index.js';
import { isJidGroup, isJidNewsletter, isJidStatusBroadcast, jidNormalizedUser } from '../WABinary/index.js';
import { sha256 } from './crypto.js';
import { generateMessageIDV2, getKeyAuthor, toNumber, unixTimestampSeconds } from './generics.js';
import { downloadContentFromMessage, encryptedStream, generateThumbnail, getAudioDuration, getAudioWaveform, getRawMediaUploadData, getVideoMetadata, isAnimatedWebp } from './messages-media.js';
import { registerNewsletterMediaHandle } from './newsletter-media.js';
import { shouldIncludeReportingToken } from './reporting-utils.js';
const MIMETYPE_MAP = {
    image: 'image/jpeg',
    video: 'video/mp4',
    document: 'application/pdf',
    audio: 'audio/ogg; codecs=opus',
    sticker: 'image/webp',
    'product-catalog-image': 'image/jpeg'
};
const MessageTypeProto = {
    image: WAProto.Message.ImageMessage,
    video: WAProto.Message.VideoMessage,
    audio: WAProto.Message.AudioMessage,
    sticker: WAProto.Message.StickerMessage,
    document: WAProto.Message.DocumentMessage
};
export const extractUrlFromText = (text) => text.match(URL_REGEX)?.[0];
export const generateLinkPreviewIfRequired = async (text, getUrlInfo, logger) => {
    const url = extractUrlFromText(text);
    if (!!getUrlInfo && url) {
        try {
            const urlInfo = await getUrlInfo(url);
            return urlInfo;
        }
        catch (error) {
            logger?.warn({ trace: error.stack }, 'url generation failed');
        }
    }
};
const applyStickerFlags = (message, uploadData) => {
    const sticker = message.stickerMessage;
    if (!sticker)
        return message;
    if (typeof uploadData.isAiSticker === 'boolean')
        sticker.isAiSticker = uploadData.isAiSticker;
    if (typeof uploadData.isAvatar === 'boolean')
        sticker.isAvatar = uploadData.isAvatar;
    if (typeof uploadData.isLottie === 'boolean')
        sticker.isLottie = uploadData.isLottie;
    if (typeof uploadData.premium === 'number')
        sticker.premium = uploadData.premium;
    if (typeof uploadData.accessibilityLabel === 'string')
        sticker.accessibilityLabel = uploadData.accessibilityLabel;
    sticker.stickerSentTs || (sticker.stickerSentTs = Date.now());
    return message;
};
const assertColor = (color) => {
    if (typeof color === 'number') {
        return color >>> 0;
    }
    let hex = color.trim().replace('#', '');
    if (hex.length <= 6) {
        hex = 'FF' + hex.padStart(6, '0');
    }
    return parseInt(hex, 16);
};
const hasBackgroundColor = (options) => typeof options.backgroundColor === 'number' || !!options.backgroundColor;
export const prepareWAMessageMedia = async (message, options) => {
    const logger = options.logger;
    let mediaType;
    for (const key of MEDIA_KEYS) {
        if (key in message) {
            mediaType = key;
        }
    }
    if (!mediaType) {
        throw new Boom('Invalid media type', { statusCode: 400 });
    }
    const uploadData = {
        ...message,
        media: message[mediaType]
    };
    delete uploadData[mediaType];
    const isNewsletter = !!options.jid && isJidNewsletter(options.jid);
    // The protobuf cache holds encrypted chat media and cannot carry a newsletter upload handle.
    const cacheableKey = !isNewsletter &&
        typeof uploadData.media === 'object' &&
        'url' in uploadData.media &&
        !!uploadData.media.url &&
        !!options.mediaCache &&
        mediaType + ':' + uploadData.media.url.toString();
    if (mediaType === 'document' && !uploadData.fileName) {
        uploadData.fileName = 'file';
    }
    if (!uploadData.mimetype) {
        uploadData.mimetype = MIMETYPE_MAP[mediaType];
    }
    if (mediaType === 'sticker' && typeof uploadData.isAnimated === 'undefined' && Buffer.isBuffer(uploadData.media)) {
        uploadData.isAnimated = isAnimatedWebp(uploadData.media);
    }
    if (mediaType === 'audio' && uploadData.ptt === true && hasBackgroundColor(options)) {
        uploadData.backgroundArgb = assertColor(options.backgroundColor);
    }
    if (cacheableKey) {
        const mediaBuff = await options.mediaCache.get(cacheableKey);
        if (mediaBuff) {
            logger?.debug({ cacheableKey }, 'got media cache hit');
            const obj = proto.Message.decode(mediaBuff);
            const key = `${mediaType}Message`;
            if (obj.audioMessage) {
                delete obj.audioMessage.backgroundArgb;
            }
            // exclude undefined overrides so a repeat send with an explicit
            // `seconds: undefined` cannot clobber the stored duration/dimensions
            const overrides = Object.fromEntries(Object.entries({ ...uploadData, media: undefined }).filter(([, value]) => value !== undefined));
            Object.assign(obj[key], overrides);
            return applyStickerFlags(obj, uploadData);
        }
    }
    if (isNewsletter) {
        logger?.info('Preparing raw media for newsletter');
        const { filePath, fileSha256, fileLength } = await getRawMediaUploadData(uploadData.media, options.mediaTypeOverride || mediaType, logger);
        let uploadType = mediaType;
        if (mediaType === 'video') {
            uploadType = uploadData.ptv ? 'ptv' : uploadData.gifPlayback ? 'gif' : 'video';
        }
        else if (mediaType === 'audio' && uploadData.ptt) {
            uploadType = 'ptt';
        }
        let upload;
        try {
            upload = await options.upload(filePath, {
                fileEncSha256B64: fileSha256.toString('base64'),
                mediaType: uploadType,
                timeoutMs: options.mediaUploadTimeoutMs,
                newsletter: true
            });
        }
        finally {
            await fs.unlink(filePath).catch(err => logger?.warn({ err }, 'failed to remove temporary newsletter media'));
        }
        const { directPath, thumbnailDirectPath, thumbnailSha256, handle } = upload;
        const mediaPayload = {
            directPath,
            fileSha256,
            fileLength,
            mimetype: uploadData.mimetype,
            caption: uploadData.caption,
            jpegThumbnail: uploadData.jpegThumbnail,
            height: uploadData.height,
            width: uploadData.width,
            ptt: uploadData.ptt,
            seconds: uploadData.seconds,
            fileName: uploadData.fileName,
            thumbnailDirectPath,
            thumbnailSha256: thumbnailSha256 ? Buffer.from(thumbnailSha256, 'base64') : undefined
        };
        Object.keys(mediaPayload).forEach((k) => mediaPayload[k] === undefined && delete mediaPayload[k]);
        const obj = WAProto.Message.fromObject({
            [`${mediaType}Message`]: MessageTypeProto[mediaType].fromObject(mediaPayload)
        });
        if (uploadData.ptv) {
            obj.ptvMessage = obj.videoMessage;
            delete obj.videoMessage;
        }
        if (obj.stickerMessage) {
            obj.stickerMessage.stickerSentTs = Date.now();
        }
        if (handle) {
            const key = getContentType(obj);
            const payload = key && obj[key];
            if (payload && typeof payload === 'object') {
                registerNewsletterMediaHandle(payload, handle);
            }
        }
        return applyStickerFlags(obj, uploadData);
    }
    const requiresDurationComputation = mediaType === 'audio' && typeof uploadData.seconds === 'undefined';
    const requiresThumbnailComputation = (mediaType === 'image' || mediaType === 'video') && typeof uploadData['jpegThumbnail'] === 'undefined';
    const requiresWaveformProcessing = mediaType === 'audio' && uploadData.ptt === true && typeof uploadData.waveform === 'undefined';
    // without these the recipient sees no duration & a guessed bubble shape until the video downloads
    const requiresVideoMetadata = mediaType === 'video' &&
        (typeof uploadData.seconds === 'undefined' ||
            typeof uploadData.width === 'undefined' ||
            typeof uploadData.height === 'undefined');
    const requiresOriginalForSomeProcessing = requiresDurationComputation || requiresThumbnailComputation || requiresVideoMetadata;
    const { mediaKey, encFilePath, originalFilePath, fileEncSha256, fileSha256, fileLength } = await encryptedStream(uploadData.media, options.mediaTypeOverride || mediaType, {
        logger,
        saveOriginalFileIfRequired: requiresOriginalForSomeProcessing,
        opts: options.options
    });
    const fileEncSha256B64 = fileEncSha256.toString('base64');
    const [{ mediaUrl, directPath }] = await Promise.all([
        (async () => {
            const result = await options.upload(encFilePath, {
                fileEncSha256B64,
                mediaType,
                timeoutMs: options.mediaUploadTimeoutMs
            });
            logger?.debug({ mediaType, cacheableKey }, 'uploaded media');
            return result;
        })(),
        (async () => {
            try {
                if (requiresThumbnailComputation) {
                    const { thumbnail, originalImageDimensions } = await generateThumbnail(originalFilePath, mediaType, options);
                    uploadData.jpegThumbnail = thumbnail;
                    if (!uploadData.width && originalImageDimensions) {
                        uploadData.width = originalImageDimensions.width;
                        uploadData.height = originalImageDimensions.height;
                        logger?.debug('set dimensions');
                    }
                    logger?.debug('generated thumbnail');
                }
                if (requiresDurationComputation) {
                    uploadData.seconds = await getAudioDuration(originalFilePath);
                    logger?.debug('computed audio duration');
                }
                if (requiresVideoMetadata) {
                    const metadata = await getVideoMetadata(originalFilePath);
                    if (metadata) {
                        uploadData.seconds ?? (uploadData.seconds = metadata.seconds);
                        // keep caller-provided dimensions together rather than mixing them with the file's
                        if (typeof uploadData.width === 'undefined' && typeof uploadData.height === 'undefined') {
                            uploadData.width = metadata.width;
                            uploadData.height = metadata.height;
                        }
                        logger?.debug({ metadata }, 'read video metadata');
                    }
                }
                if (requiresWaveformProcessing) {
                    uploadData.waveform = await getAudioWaveform(originalFilePath, logger);
                    logger?.debug('processed waveform');
                }
            }
            catch (error) {
                logger?.warn({ trace: error.stack }, 'failed to obtain extra info');
            }
        })()
    ]).finally(async () => {
        try {
            await fs.unlink(encFilePath);
            if (originalFilePath) {
                await fs.unlink(originalFilePath);
            }
            logger?.debug('removed tmp files');
        }
        catch (error) {
            logger?.warn('failed to remove tmp file');
        }
    });
    const obj = WAProto.Message.fromObject({
        [`${mediaType}Message`]: MessageTypeProto[mediaType].fromObject({
            url: mediaUrl,
            directPath,
            mediaKey,
            fileEncSha256,
            fileSha256,
            fileLength,
            mediaKeyTimestamp: unixTimestampSeconds(),
            ...uploadData,
            media: undefined
        })
    });
    if (uploadData.ptv) {
        obj.ptvMessage = obj.videoMessage;
        delete obj.videoMessage;
    }
    if (cacheableKey) {
        logger?.debug({ cacheableKey }, 'set cache');
        await options.mediaCache.set(cacheableKey, WAProto.Message.encode(obj).finish());
    }
    return applyStickerFlags(obj, uploadData);
};
export const prepareDisappearingMessageSettingContent = (ephemeralExpiration) => {
    ephemeralExpiration = ephemeralExpiration || 0;
    const content = {
        ephemeralMessage: {
            message: {
                protocolMessage: {
                    type: WAProto.Message.ProtocolMessage.Type.EPHEMERAL_SETTING,
                    ephemeralExpiration
                }
            }
        }
    };
    return WAProto.Message.fromObject(content);
};
export const generateForwardMessageContent = (message, forceForward) => {
    let content = message.message;
    if (!content) {
        throw new Boom('no content in message', { statusCode: 400 });
    }
    content = normalizeMessageContent(content);
    content = proto.Message.decode(proto.Message.encode(content).finish());
    let key = Object.keys(content)[0];
    let score = content?.[key]?.contextInfo?.forwardingScore || 0;
    score += message.key.fromMe && !forceForward ? 0 : 1;
    if (key === 'conversation') {
        content.extendedTextMessage = { text: content[key] };
        delete content.conversation;
        key = 'extendedTextMessage';
    }
    const key_ = content?.[key];
    if (score > 0) {
        key_.contextInfo = { forwardingScore: score, isForwarded: true };
    }
    else {
        key_.contextInfo = {};
    }
    return content;
};
export const hasNonNullishProperty = (message, key) => {
    return (typeof message === 'object' &&
        message !== null &&
        key in message &&
        message[key] !== null &&
        message[key] !== undefined);
};
function hasOptionalProperty(obj, key) {
    return typeof obj === 'object' && obj !== null && key in obj && obj[key] !== null;
}
export const generateWAMessageContent = async (message, options) => {
    var _a, _b;
    let m = {};
    if (hasNonNullishProperty(message, 'text')) {
        const extContent = { text: message.text };
        let urlInfo = message.linkPreview;
        if (typeof urlInfo === 'undefined') {
            urlInfo = await generateLinkPreviewIfRequired(message.text, options.getUrlInfo, options.logger);
        }
        if (urlInfo) {
            extContent.matchedText = urlInfo['matched-text'];
            extContent.jpegThumbnail = urlInfo.jpegThumbnail;
            extContent.description = urlInfo.description;
            extContent.title = urlInfo.title;
            extContent.previewType = 0;
            const img = urlInfo.highQualityThumbnail;
            if (img) {
                extContent.thumbnailDirectPath = img.directPath;
                extContent.mediaKey = img.mediaKey;
                extContent.mediaKeyTimestamp = img.mediaKeyTimestamp;
                extContent.thumbnailWidth = img.width;
                extContent.thumbnailHeight = img.height;
                extContent.thumbnailSha256 = img.fileSha256;
                extContent.thumbnailEncSha256 = img.fileEncSha256;
            }
        }
        if (hasBackgroundColor(options)) {
            extContent.backgroundArgb = assertColor(options.backgroundColor);
        }
        if (options.font) {
            extContent.font = options.font;
        }
        m.extendedTextMessage = extContent;
    }
    else if (hasNonNullishProperty(message, 'contacts')) {
        const contactLen = message.contacts.contacts.length;
        if (!contactLen) {
            throw new Boom('require atleast 1 contact', { statusCode: 400 });
        }
        if (contactLen === 1) {
            m.contactMessage = WAProto.Message.ContactMessage.create(message.contacts.contacts[0]);
        }
        else {
            m.contactsArrayMessage = WAProto.Message.ContactsArrayMessage.create(message.contacts);
        }
    }
    else if (hasNonNullishProperty(message, 'location')) {
        m.locationMessage = WAProto.Message.LocationMessage.create(message.location);
    }
    else if (hasNonNullishProperty(message, 'react')) {
        if (!message.react.senderTimestampMs) {
            message.react.senderTimestampMs = Date.now();
        }
        m.reactionMessage = WAProto.Message.ReactionMessage.create(message.react);
    }
    else if (hasNonNullishProperty(message, 'delete')) {
        m.protocolMessage = {
            key: message.delete,
            type: WAProto.Message.ProtocolMessage.Type.REVOKE
        };
    }
    else if (hasNonNullishProperty(message, 'forward')) {
        m = generateForwardMessageContent(message.forward, message.force);
    }
    else if (hasNonNullishProperty(message, 'disappearingMessagesInChat')) {
        const exp = typeof message.disappearingMessagesInChat === 'boolean'
            ? message.disappearingMessagesInChat
                ? WA_DEFAULT_EPHEMERAL
                : 0
            : message.disappearingMessagesInChat;
        m = prepareDisappearingMessageSettingContent(exp);
    }
    else if (hasNonNullishProperty(message, 'groupInvite')) {
        m.groupInviteMessage = {};
        m.groupInviteMessage.inviteCode = message.groupInvite.inviteCode;
        m.groupInviteMessage.inviteExpiration = message.groupInvite.inviteExpiration;
        m.groupInviteMessage.caption = message.groupInvite.text;
        m.groupInviteMessage.groupJid = message.groupInvite.jid;
        m.groupInviteMessage.groupName = message.groupInvite.subject;
        if (options.getProfilePicUrl) {
            const pfpUrl = await options.getProfilePicUrl(message.groupInvite.jid, 'preview');
            if (pfpUrl) {
                const resp = await fetch(pfpUrl, { method: 'GET', dispatcher: options?.options?.dispatcher });
                if (resp.ok) {
                    const buf = Buffer.from(await resp.arrayBuffer());
                    m.groupInviteMessage.jpegThumbnail = buf;
                }
            }
        }
    }
    else if (hasNonNullishProperty(message, 'pin')) {
        m.pinInChatMessage = {};
        m.messageContextInfo = {};
        m.pinInChatMessage.key = message.pin;
        m.pinInChatMessage.type = message.type;
        m.pinInChatMessage.senderTimestampMs = Date.now();
        m.messageContextInfo.messageAddOnDurationInSecs = message.type === 1 ? message.time || 86400 : 0;
    }
    else if (hasNonNullishProperty(message, 'keep') || hasNonNullishProperty(message, 'unkeep')) {
        const undo = !hasNonNullishProperty(message, 'keep');
        const key = undo ? message.unkeep : message.keep;
        if (!key.id || !key.remoteJid) {
            throw new Boom('keep and unkeep require the key of the message', { statusCode: 400 });
        }
        const { remoteJid, fromMe, id, participant } = key;
        m.keepInChatMessage = {
            key: { remoteJid, fromMe: !!fromMe, id, ...(participant ? { participant } : {}) },
            keepType: undo ? proto.KeepType.UNDO_KEEP_FOR_ALL : proto.KeepType.KEEP_FOR_ALL,
            timestampMs: Date.now()
        };
    }
    else if (hasNonNullishProperty(message, 'buttonReply')) {
        switch (message.type) {
            case 'template':
                m.templateButtonReplyMessage = {
                    selectedDisplayText: message.buttonReply.displayText,
                    selectedId: message.buttonReply.id,
                    selectedIndex: message.buttonReply.index
                };
                break;
            case 'plain':
                m.buttonsResponseMessage = {
                    selectedButtonId: message.buttonReply.id,
                    selectedDisplayText: message.buttonReply.displayText,
                    type: proto.Message.ButtonsResponseMessage.Type.DISPLAY_TEXT
                };
                break;
        }
    }
    else if (hasOptionalProperty(message, 'ptv') && message.ptv && !(options.jid && isJidNewsletter(options.jid))) {
        const { videoMessage } = await prepareWAMessageMedia({ video: message.video }, options);
        m.ptvMessage = videoMessage;
    }
    else if (hasNonNullishProperty(message, 'product')) {
        const { imageMessage } = await prepareWAMessageMedia({ image: message.product.productImage }, options);
        m.productMessage = WAProto.Message.ProductMessage.create({
            ...message,
            product: {
                ...message.product,
                productImage: imageMessage
            }
        });
    }
    else if (hasNonNullishProperty(message, 'listReply')) {
        m.listResponseMessage = { ...message.listReply };
    }
    else if (hasNonNullishProperty(message, 'event')) {
        m.eventMessage = {};
        const startTime = Math.floor(message.event.startDate.getTime() / 1000);
        if (message.event.call && options.getCallLink) {
            const token = await options.getCallLink(message.event.call, { startTime });
            m.eventMessage.joinLink = (message.event.call === 'audio' ? CALL_AUDIO_PREFIX : CALL_VIDEO_PREFIX) + token;
        }
        m.messageContextInfo = {
            messageSecret: message.event.messageSecret || randomBytes(32)
        };
        m.eventMessage.name = message.event.name;
        m.eventMessage.description = message.event.description;
        m.eventMessage.startTime = startTime;
        m.eventMessage.endTime = message.event.endDate ? message.event.endDate.getTime() / 1000 : undefined;
        m.eventMessage.isCanceled = message.event.isCancelled ?? false;
        m.eventMessage.extraGuestsAllowed = message.event.extraGuestsAllowed;
        m.eventMessage.isScheduleCall = message.event.isScheduleCall ?? false;
        m.eventMessage.location = message.event.location;
        if (message.event.reminderOffsetSec !== undefined) {
            if (!Number.isInteger(message.event.reminderOffsetSec) || message.event.reminderOffsetSec < 0) {
                throw new Boom('event.reminderOffsetSec must be a whole number of seconds, 0 or more', { statusCode: 400 });
            }
            m.eventMessage.hasReminder = true;
            m.eventMessage.reminderOffsetSec = message.event.reminderOffsetSec;
        }
    }
    else if (hasNonNullishProperty(message, 'poll')) {
        (_a = message.poll).selectableCount || (_a.selectableCount = 0);
        (_b = message.poll).toAnnouncementGroup || (_b.toAnnouncementGroup = false);
        if (!Array.isArray(message.poll.values)) {
            throw new Boom('Invalid poll values', { statusCode: 400 });
        }
        if (message.poll.selectableCount < 0 || message.poll.selectableCount > message.poll.values.length) {
            throw new Boom(`poll.selectableCount in poll should be >= 0 and <= ${message.poll.values.length}`, {
                statusCode: 400
            });
        }
        m.messageContextInfo = {
            messageSecret: message.poll.messageSecret || randomBytes(32)
        };
        const { contentType, optionImageHashes } = message.poll;
        if ((contentType === 'IMAGE' || optionImageHashes) &&
            (contentType !== 'IMAGE' ||
                optionImageHashes?.length !== message.poll.values.length ||
                message.poll.values.some((_, index) => optionImageHashes[index]?.length !== 32))) {
            throw new Boom('Provide one SHA-256 image digest per image poll option', { statusCode: 400 });
        }
        const pollCreationMessage = {
            name: message.poll.name,
            selectableOptionsCount: message.poll.selectableCount,
            allowAddOption: message.poll.allowAddOption || undefined,
            pollContentType: contentType && proto.Message.PollContentType[contentType],
            options: message.poll.values.map((optionName, index) => {
                const imageHash = optionImageHashes?.[index];
                if (!imageHash)
                    return { optionName };
                // WhatsApp matches the option against the child's fileSha256 using this hash.
                const nameHash = sha256(Buffer.from(optionName)).toString('hex');
                const optionHash = sha256(Buffer.from(nameHash + Buffer.from(imageHash).toString('base64'))).toString('hex');
                return { optionName, optionHash };
            })
        };
        if (message.poll.toAnnouncementGroup) {
            m.pollCreationMessageV2 = pollCreationMessage;
        }
        else if (message.poll.allowAddOption) {
            m.pollCreationMessageV6 = pollCreationMessage;
        }
        else {
            if (message.poll.selectableCount === 1 || contentType === 'IMAGE') {
                m.pollCreationMessageV3 = pollCreationMessage;
            }
            else {
                m.pollCreationMessage = pollCreationMessage;
            }
        }
    }
    else if (hasNonNullishProperty(message, 'reactSticker') || hasNonNullishProperty(message, 'stickerReact')) {
        throw new Boom('sticker reaction can only be sent through sendMessage', { statusCode: 400 });
    }
    else if (hasNonNullishProperty(message, 'pollAddOption') || hasNonNullishProperty(message, 'addPollOption')) {
        throw new Boom('poll add-option can only be sent through sendMessage', { statusCode: 400 });
    }
    else if (hasNonNullishProperty(message, 'pollUpdateMessage')) {
        m.pollUpdateMessage = message.pollUpdateMessage;
    }
    else if (hasNonNullishProperty(message, 'pollAddOptionMessage')) {
        m.pollAddOptionMessage = message.pollAddOptionMessage;
    }
    else if (hasNonNullishProperty(message, 'album')) {
        m.albumMessage = {
            expectedImageCount: message.album.expectedImageCount,
            expectedVideoCount: message.album.expectedVideoCount
        };
    }
    else if (hasNonNullishProperty(message, 'sharePhoneNumber')) {
        m.protocolMessage = {
            type: proto.Message.ProtocolMessage.Type.SHARE_PHONE_NUMBER
        };
    }
    else if (hasNonNullishProperty(message, 'requestPhoneNumber')) {
        m.requestPhoneNumberMessage = {};
    }
    else if (hasNonNullishProperty(message, 'limitSharing')) {
        m.protocolMessage = {
            type: proto.Message.ProtocolMessage.Type.LIMIT_SHARING,
            limitSharing: {
                sharingLimited: message.limitSharing === true,
                trigger: 1,
                limitSharingSettingTimestamp: Date.now(),
                initiatedByMe: true
            }
        };
    }
    else {
        m = await prepareWAMessageMedia(message, options);
    }
    if (hasOptionalProperty(message, 'buttons') && !!message.buttons) {
        const ButtonType = proto.Message.ButtonsMessage.HeaderType;
        const buttonsMessage = {
            buttons: message.buttons.map((b) => ({
                ...b,
                type: proto.Message.ButtonsMessage.Button.Type.RESPONSE
            }))
        };
        if ('text' in message) {
            buttonsMessage.contentText = message.text;
            buttonsMessage.headerType = ButtonType.EMPTY;
        }
        else {
            if ('caption' in message)
                buttonsMessage.contentText = message.caption;
            const type = Object.keys(m)[0].replace('Message', '').toUpperCase();
            buttonsMessage.headerType = ButtonType[type];
            Object.assign(buttonsMessage, m);
        }
        if ('footer' in message && !!message.footer) {
            buttonsMessage.footerText = message.footer;
        }
        m = { buttonsMessage };
    }
    else if (hasOptionalProperty(message, 'templateButtons') && !!message.templateButtons) {
        const msg = { hydratedButtons: message.templateButtons };
        if ('text' in message) {
            msg.hydratedContentText = message.text;
        }
        else {
            if ('caption' in message)
                msg.hydratedContentText = message.caption;
            Object.assign(msg, m);
        }
        if ('footer' in message && !!message.footer) {
            msg.hydratedFooterText = message.footer;
        }
        m = {
            templateMessage: {
                fourRowTemplate: msg,
                hydratedTemplate: msg
            }
        };
    }
    if (hasOptionalProperty(message, 'sections') && !!message.sections) {
        const listMessage = {
            sections: message.sections,
            buttonText: message.buttonText,
            title: message.title,
            footerText: message.footer,
            description: message.text,
            listType: proto.Message.ListMessage.ListType.SINGLE_SELECT
        };
        m = { listMessage };
    }
    if (hasOptionalProperty(message, 'interactiveButtons') && !!message.interactiveButtons) {
        const rawButtons = message.interactiveButtons;
        const processedButtons = rawButtons.map((btn) => {
            const isUrlBtn = btn.name === 'cta_url' || btn.name === 'open_webview';
            if (isUrlBtn) {
                let bp = {};
                if (btn.buttonParamsJson) {
                    try {
                        bp = typeof btn.buttonParamsJson === 'string' ? JSON.parse(btn.buttonParamsJson) : btn.buttonParamsJson;
                    }
                    catch { }
                }
                const url = btn.url || bp.url || bp.landing_page_url || '';
                return {
                    name: 'cta_url',
                    buttonParamsJson: JSON.stringify({
                        display_text: bp.display_text || btn.displayText || 'Open',
                        url,
                        landing_page_url: bp.landing_page_url || url,
                        merchant_url: bp.merchant_url || url,
                        webview_presentation: bp.webview_presentation || null,
                        webview_interaction: bp.webview_interaction !== undefined ? bp.webview_interaction : true,
                        payment_link_preview: bp.payment_link_preview !== undefined ? bp.payment_link_preview : false
                    })
                };
            }
            return btn;
        });
        let messageParamsJson = message.messageParamsJson;
        const hasUrlButtons = rawButtons.some((b) => b.name === 'cta_url' || b.name === 'open_webview');
        if (!messageParamsJson && hasUrlButtons) {
            const urlBtns = rawButtons.filter((b) => b.name === 'cta_url' || b.name === 'open_webview');
            const tapTargetList = urlBtns.map((b, i) => {
                let canonicalUrl = '';
                if (b.buttonParamsJson) {
                    try {
                        const bp = typeof b.buttonParamsJson === 'string' ? JSON.parse(b.buttonParamsJson) : b.buttonParamsJson;
                        canonicalUrl = bp.landing_page_url || bp.url || '';
                    }
                    catch { }
                }
                else {
                    canonicalUrl = b.url || '';
                }
                return { canonical_url: canonicalUrl, url_type: 'STATIC', button_index: i, tap_target_format: 1 };
            });
            messageParamsJson = JSON.stringify({
                bottom_sheet: { in_thread_buttons_limit: 3, divider_indices: [] },
                tap_target_configuration: tapTargetList.length > 0 ? tapTargetList[0] : {},
                tap_target_list: tapTargetList
            });
        }
        const interactiveMessage = {
            nativeFlowMessage: WAProto.Message.InteractiveMessage.NativeFlowMessage.fromObject({
                buttons: processedButtons,
                messageVersion: 1,
                ...(messageParamsJson ? { messageParamsJson } : {})
            })
        };
        if ('text' in message) {
            interactiveMessage.body = { text: message.text };
        }
        else if ('caption' in message) {
            interactiveMessage.body = { text: message.caption };
            interactiveMessage.header = {
                title: message.title,
                subtitle: message.subtitle,
                hasMediaAttachment: !!message.media
            };
            Object.assign(interactiveMessage.header, m);
        }
        if ('footer' in message && !!message.footer) {
            interactiveMessage.footer = { text: message.footer };
        }
        if ('title' in message && !!message.title) {
            interactiveMessage.header = {
                title: message.title,
                subtitle: message.subtitle,
                hasMediaAttachment: !!message.media
            };
            Object.assign(interactiveMessage.header, m);
        }
        const existingCtx = ('contextInfo' in message && !!message.contextInfo) ? message.contextInfo : {};
        const mentionCtx = ('mentions' in message && message.mentions?.length) ? { mentionedJid: message.mentions } : {};
        interactiveMessage.contextInfo = { ...existingCtx, ...mentionCtx, dataSharingContext: { showMmDisclosure: false } };
        m = { interactiveMessage };
    }
    if (hasOptionalProperty(message, 'shop') && !!message.shop) {
        const interactiveMessage = {
            shopStorefrontMessage: WAProto.Message.InteractiveMessage.ShopMessage.fromObject({
                surface: message.shop,
                id: message.id
            })
        };
        if ('text' in message) {
            interactiveMessage.body = { text: message.text };
        }
        else if ('caption' in message) {
            interactiveMessage.body = { text: message.caption };
            interactiveMessage.header = {
                title: message.title,
                subtitle: message.subtitle,
                hasMediaAttachment: !!message.media
            };
            Object.assign(interactiveMessage.header, m);
        }
        if ('footer' in message && !!message.footer) {
            interactiveMessage.footer = { text: message.footer };
        }
        if ('title' in message && !!message.title) {
            interactiveMessage.header = {
                title: message.title,
                subtitle: message.subtitle,
                hasMediaAttachment: !!message.media
            };
            Object.assign(interactiveMessage.header, m);
        }
        if ('contextInfo' in message && !!message.contextInfo) {
            interactiveMessage.contextInfo = message.contextInfo;
        }
        if ('mentions' in message && message.mentions?.length) {
            interactiveMessage.contextInfo = { mentionedJid: message.mentions };
        }
        m = { interactiveMessage };
    }
    if (hasOptionalProperty(message, 'viewOnce') && !!message.viewOnce) {
        m = { viewOnceMessage: { message: m } };
    }
    if ((hasOptionalProperty(message, 'mentions') && message.mentions?.length) ||
        (hasOptionalProperty(message, 'mentionAll') && message.mentionAll)) {
        const messageType = Object.keys(m)[0];
        const key = m[messageType];
        if (key && 'contextInfo' in key) {
            key.contextInfo = key.contextInfo || {};
            if (message.mentions?.length) {
                key.contextInfo.mentionedJid = message.mentions;
            }
            if (message.mentionAll) {
                key.contextInfo.nonJidMentions = 1;
            }
        }
        else if (key) {
            key.contextInfo = {
                mentionedJid: message.mentions,
                nonJidMentions: message.mentionAll ? 1 : 0
            };
        }
    }
    if (hasOptionalProperty(message, 'edit')) {
        m = {
            protocolMessage: {
                key: message.edit,
                editedMessage: m,
                timestampMs: Date.now(),
                type: WAProto.Message.ProtocolMessage.Type.MESSAGE_EDIT
            }
        };
    }
    if (hasOptionalProperty(message, 'contextInfo') && !!message.contextInfo) {
        const messageType = Object.keys(m)[0];
        const key = m[messageType];
        if ('contextInfo' in key && !!key.contextInfo) {
            key.contextInfo = { ...key.contextInfo, ...message.contextInfo };
        }
        else if (key) {
            key.contextInfo = message.contextInfo;
        }
    }
    if (hasOptionalProperty(message, 'albumParentKey') && !!message.albumParentKey) {
        m.messageContextInfo = {
            ...m.messageContextInfo,
            messageAssociation: {
                associationType: WAProto.MessageAssociation.AssociationType.MEDIA_ALBUM,
                parentMessageKey: message.albumParentKey
            }
        };
    }
    if (shouldIncludeReportingToken(m)) {
        m.messageContextInfo = m.messageContextInfo || {};
        if (!m.messageContextInfo.messageSecret) {
            m.messageContextInfo.messageSecret = randomBytes(32);
        }
    }
    return WAProto.Message.create(m);
};
export const generateWAMessageFromContent = (jid, message, options) => {
    if (!options.timestamp) {
        options.timestamp = new Date();
    }
    const innerMessage = normalizeMessageContent(message);
    const key = getContentType(innerMessage);
    const timestamp = unixTimestampSeconds(options.timestamp);
    const { quoted, userJid } = options;
    if (quoted && !isJidNewsletter(jid)) {
        const participant = quoted.key.fromMe
            ? userJid
            : quoted.participant || quoted.key.participant || quoted.key.remoteJid;
        let quotedMsg = normalizeMessageContent(quoted.message);
        const msgType = getContentType(quotedMsg);
        quotedMsg = proto.Message.create({ [msgType]: quotedMsg[msgType] });
        const quotedContent = quotedMsg[msgType];
        if (typeof quotedContent === 'object' && quotedContent && 'contextInfo' in quotedContent) {
            delete quotedContent.contextInfo;
        }
        const contextInfo = ('contextInfo' in innerMessage[key] && innerMessage[key]?.contextInfo) || {};
        contextInfo.participant = jidNormalizedUser(participant);
        contextInfo.stanzaId = quoted.key.id;
        contextInfo.quotedMessage = quotedMsg;
        if (jid !== quoted.key.remoteJid) {
            contextInfo.remoteJid = quoted.key.remoteJid;
        }
        if (contextInfo && innerMessage[key]) {
            // @ts-ignore
            innerMessage[key].contextInfo = contextInfo;
        }
    }
    if (!!options?.ephemeralExpiration &&
        key !== 'protocolMessage' &&
        key !== 'ephemeralMessage' &&
        !isJidNewsletter(jid)) {
        // @ts-ignore
        innerMessage[key].contextInfo = {
            ...(innerMessage[key].contextInfo || {}),
            expiration: options.ephemeralExpiration || WA_DEFAULT_EPHEMERAL
        };
    }
    message = WAProto.Message.create(message);
    const messageJSON = {
        key: {
            remoteJid: jid,
            fromMe: true,
            id: options?.messageId || generateMessageIDV2()
        },
        message: message,
        messageTimestamp: timestamp,
        messageStubParameters: [],
        participant: isJidGroup(jid) || isJidStatusBroadcast(jid) ? userJid : undefined,
        status: WAMessageStatus.PENDING
    };
    return WAProto.WebMessageInfo.fromObject(messageJSON);
};
export const generateWAMessage = async (jid, content, options) => {
    options.logger = options?.logger?.child({ msgId: options.messageId });
    return generateWAMessageFromContent(jid, await generateWAMessageContent(content, { ...options, jid }), options);
};
export const getContentType = (content) => {
    if (content) {
        const keys = Object.keys(content);
        const key = keys.find(k => (k === 'conversation' || k.includes('Message')) && k !== 'senderKeyDistributionMessage');
        return key;
    }
};
export const FUTURE_PROOF_MESSAGE_KEYS = [
    'acp2SettingMessage',
    'associatedChildMessage',
    'audioStickerMessage',
    'botForwardedMessage',
    'botGroupParticipantMessage',
    'botInvokeMessage',
    'botPlatformRegistrationSuccessMessage',
    'botTaskMessage',
    'documentWithCaptionMessage',
    'editedMessage',
    'ephemeralMessage',
    'eventCoverImage',
    'groupMentionedMessage',
    'groupStatusMentionMessage',
    'groupStatusMessage',
    'groupStatusMessageV2',
    'limitSharingMessage',
    'lottieStickerMessage',
    'newsletterAdminProfileMessage',
    'newsletterAdminProfileMessageV2',
    'newsletterAdminProfileStatusMessage',
    'newsletterScheduledMessage',
    'pollCreationMessageV4',
    'pollCreationOptionImageMessage',
    'questionMessage',
    'questionReplyMessage',
    'spoilerMessage',
    'statusAddYours',
    'statusMentionMessage',
    'viewOnceMessage',
    'viewOnceMessageV2',
    'viewOnceMessageV2Extension'
];
const getFutureProofMessage = (message) => {
    if (!message) {
        return undefined;
    }
    for (const key of FUTURE_PROOF_MESSAGE_KEYS) {
        const wrapper = message[key];
        if (wrapper) {
            return wrapper;
        }
    }
    return undefined;
};
export const normalizeMessageContent = (content) => {
    if (!content) {
        return undefined;
    }
    for (let i = 0; i < 5; i++) {
        const inner = getFutureProofMessage(content);
        if (!inner) {
            break;
        }
        content = inner.message;
    }
    return content;
};
export const stickerReactionContent = (options) => {
    if (!options?.key?.id || !options?.key?.remoteJid) {
        throw new Boom('Sticker reaction requires the target message key', { statusCode: 400 });
    }
    if (!options.sticker) {
        throw new Boom('Sticker reaction requires a sticker', { statusCode: 400 });
    }
    const { key, ...sticker } = options;
    return { ...sticker, association: { type: 'STICKER_ANNOTATION', parent: key } };
};
export const getStickerReaction = (message) => {
    const normalized = normalizeMessageContent(message);
    const association = normalized?.messageContextInfo?.messageAssociation ?? message?.messageContextInfo?.messageAssociation;
    if (Number(association?.associationType) !== proto.MessageAssociation.AssociationType.STICKER_ANNOTATION ||
        !association?.parentMessageKey?.id ||
        !normalized?.stickerMessage) {
        return undefined;
    }
    return { key: association.parentMessageKey, stickerMessage: normalized.stickerMessage };
};
export const isStickerReactionMessage = (message) => !!getStickerReaction(message);
export const isViewOnceMessage = (content) => {
    const inner = content?.ephemeralMessage?.message ?? content;
    const wrapped = (inner?.viewOnceMessage || inner?.viewOnceMessageV2 || inner?.viewOnceMessageV2Extension)?.message;
    return !!(wrapped?.imageMessage || wrapped?.videoMessage || wrapped?.ptvMessage || wrapped?.audioMessage);
};
export const extractMessageContent = (content) => {
    const extractFromTemplateMessage = (msg) => {
        if (msg.imageMessage) {
            return { imageMessage: msg.imageMessage };
        }
        else if (msg.documentMessage) {
            return { documentMessage: msg.documentMessage };
        }
        else if (msg.videoMessage) {
            return { videoMessage: msg.videoMessage };
        }
        else if (msg.locationMessage) {
            return { locationMessage: msg.locationMessage };
        }
        else {
            return {
                conversation: 'contentText' in msg ? msg.contentText : 'hydratedContentText' in msg ? msg.hydratedContentText : ''
            };
        }
    };
    content = normalizeMessageContent(content);
    if (content?.buttonsMessage) {
        return extractFromTemplateMessage(content.buttonsMessage);
    }
    if (content?.templateMessage?.hydratedFourRowTemplate) {
        return extractFromTemplateMessage(content?.templateMessage?.hydratedFourRowTemplate);
    }
    if (content?.templateMessage?.hydratedTemplate) {
        return extractFromTemplateMessage(content?.templateMessage?.hydratedTemplate);
    }
    if (content?.templateMessage?.fourRowTemplate) {
        return extractFromTemplateMessage(content?.templateMessage?.fourRowTemplate);
    }
    return content;
};
export const getDevice = (id) => /^3A.{18}$/.test(id)
    ? 'ios'
    : /^3E.{20}$/.test(id)
        ? 'web'
        : /^(.{21}|.{32})$/.test(id)
            ? 'android'
            : /^(3F|.{18}$)/.test(id)
                ? 'desktop'
                : 'unknown';
export const updateMessageWithReceipt = (msg, receipt) => {
    msg.userReceipt = msg.userReceipt || [];
    const recp = msg.userReceipt.find(m => m.userJid === receipt.userJid);
    if (recp) {
        Object.assign(recp, receipt);
    }
    else {
        msg.userReceipt.push(receipt);
    }
};
export const updateMessageWithReaction = (msg, reaction) => {
    const authorID = getKeyAuthor(reaction.key);
    const reactions = (msg.reactions || []).filter(r => getKeyAuthor(r.key) !== authorID);
    reaction.text = reaction.text || '';
    reactions.push(reaction);
    msg.reactions = reactions;
};
export const updateMessageWithPollUpdate = (msg, update) => {
    const authorID = getKeyAuthor(update.pollUpdateMessageKey);
    const existing = (msg.pollUpdates || []).find(r => getKeyAuthor(r.pollUpdateMessageKey) === authorID);
    if (existing?.senderTimestampMs != null &&
        update.senderTimestampMs != null &&
        toNumber(existing.senderTimestampMs) > toNumber(update.senderTimestampMs)) {
        return;
    }
    const reactions = (msg.pollUpdates || []).filter(r => getKeyAuthor(r.pollUpdateMessageKey) !== authorID);
    if (update.vote?.selectedOptions?.length) {
        reactions.push(update);
    }
    msg.pollUpdates = reactions;
};
export const updateMessageWithPollAddOption = (msg, update) => {
    const optionName = update.addOption?.optionName;
    if (!optionName || !msg.message) {
        return;
    }
    const poll = msg.message.pollCreationMessage ||
        msg.message.pollCreationMessageV2 ||
        msg.message.pollCreationMessageV3 ||
        msg.message.pollCreationMessageV5 ||
        msg.message.pollCreationMessageV6;
    if (poll && !poll.options?.some(option => option.optionName === optionName)) {
        poll.options = [...(poll.options || []), { optionName }];
    }
};
export const updateMessageWithEventResponse = (msg, update) => {
    const authorID = getKeyAuthor(update.eventResponseMessageKey);
    const tsOf = (entry) => entry?.senderTimestampMs ?? entry?.response?.timestampMs ?? entry?.eventResponseMessage?.timestampMs ?? entry?.timestampMs;
    const existing = (msg.eventResponses || []).find(r => getKeyAuthor(r.eventResponseMessageKey) === authorID);
    const existingTs = tsOf(existing);
    const incomingTs = tsOf(update);
    if (existingTs != null && incomingTs != null && toNumber(existingTs) > toNumber(incomingTs)) {
        return;
    }
    const responses = (msg.eventResponses || []).filter(r => getKeyAuthor(r.eventResponseMessageKey) !== authorID);
    responses.push(update);
    msg.eventResponses = responses;
};
export function getAggregateVotesInPollMessage({ message, pollUpdates }, meId) {
    const opts = message?.pollCreationMessage?.options ||
        message?.pollCreationMessageV2?.options ||
        message?.pollCreationMessageV3?.options ||
        message?.pollCreationMessageV5?.options ||
        message?.pollCreationMessageV6?.options ||
        [];
    const pollContentType = message?.pollCreationMessage?.pollContentType ||
        message?.pollCreationMessageV2?.pollContentType ||
        message?.pollCreationMessageV3?.pollContentType ||
        message?.pollCreationMessageV5?.pollContentType ||
        message?.pollCreationMessageV6?.pollContentType;
    const hasImages = pollContentType === proto.Message.PollContentType.IMAGE || pollContentType === 'IMAGE';
    const voteHashMap = opts.reduce((acc, opt) => {
        const hash = hasImages && opt.optionHash
            ? Buffer.from(opt.optionHash, 'hex').toString('base64')
            : sha256(Buffer.from(opt.optionName || '')).toString('base64');
        acc[hash] = {
            name: opt.optionName || '',
            voters: []
        };
        return acc;
    }, {});
    for (const update of pollUpdates || []) {
        const { vote } = update;
        if (!vote) {
            continue;
        }
        for (const option of vote.selectedOptions || []) {
            const hash = Buffer.from(option).toString('base64');
            let data = voteHashMap[hash];
            if (!data) {
                voteHashMap[hash] = {
                    name: 'Unknown',
                    voters: []
                };
                data = voteHashMap[hash];
            }
            voteHashMap[hash].voters.push(getKeyAuthor(update.pollUpdateMessageKey, meId));
        }
    }
    return Object.values(voteHashMap);
}
export function getAggregateResponsesInEventMessage({ eventResponses }, meId) {
    const responseTypes = ['GOING', 'NOT_GOING', 'MAYBE'];
    const responseMap = {};
    for (const type of responseTypes) {
        responseMap[type] = {
            response: type,
            responders: []
        };
    }
    for (const update of eventResponses || []) {
        const responseType = update.eventResponse || 'UNKNOWN';
        if (responseType !== 'UNKNOWN' && responseMap[responseType]) {
            responseMap[responseType].responders.push(getKeyAuthor(update.eventResponseMessageKey, meId));
        }
    }
    return Object.values(responseMap);
}
export const aggregateMessageKeysNotFromMe = (keys) => {
    const keyMap = {};
    for (const { remoteJid, id, participant, fromMe } of keys) {
        if (!fromMe) {
            const uqKey = `${remoteJid}:${participant || ''}`;
            if (!keyMap[uqKey]) {
                keyMap[uqKey] = {
                    jid: remoteJid,
                    participant: participant,
                    messageIds: []
                };
            }
            keyMap[uqKey].messageIds.push(id);
        }
    }
    return Object.values(keyMap);
};
const REUPLOAD_REQUIRED_STATUS = [410, 404];
export const downloadMediaMessage = async (message, type, options, ctx) => {
    const result = await downloadMsg().catch(async (error) => {
        if (ctx &&
            typeof error?.status === 'number' &&
            REUPLOAD_REQUIRED_STATUS.includes(error.status)) {
            ctx.logger.info({ key: message.key }, 'sending reupload media request...');
            message = await ctx.reuploadRequest(message);
            const result = await downloadMsg();
            return result;
        }
        throw error;
    });
    return result;
    async function downloadMsg() {
        const mContent = extractMessageContent(message.message);
        if (!mContent) {
            throw new Boom('No message present', { statusCode: 400, data: message });
        }
        const contentType = getContentType(mContent);
        let mediaType = contentType?.replace('Message', '');
        const media = mContent[contentType];
        if (!media || typeof media !== 'object' || (!('url' in media) && !('thumbnailDirectPath' in media))) {
            throw new Boom(`"${contentType}" message is not a media message`);
        }
        let download;
        if ('thumbnailDirectPath' in media && !('url' in media)) {
            download = {
                directPath: media.thumbnailDirectPath,
                mediaKey: media.mediaKey
            };
            mediaType = 'thumbnail-link';
        }
        else {
            download = media;
        }
        const stream = await downloadContentFromMessage(download, mediaType, options);
        if (type === 'buffer') {
            const bufferArray = [];
            for await (const chunk of stream) {
                bufferArray.push(chunk);
            }
            return Buffer.concat(bufferArray);
        }
        return stream;
    }
};
export const assertMediaContent = (content) => {
    content = extractMessageContent(content);
    const mediaContent = content?.documentMessage ||
        content?.imageMessage ||
        content?.videoMessage ||
        content?.audioMessage ||
        content?.stickerMessage;
    if (!mediaContent) {
        throw new Boom('given message is not a media message', { statusCode: 400, data: content });
    }
    return mediaContent;
};
const normalizeTrustedSources = (value) => {
    if (!Array.isArray(value)) {
        return [];
    }
    return value.filter((source) => typeof source === 'string' && !!source.trim()).map(source => source.trim());
};
const buildRichHtmlSection = (html, trustedSources) => ({
    __typename: 'GenAIUnifiedResponseSection',
    view_model: {
        __typename: 'GenAISingleLayoutViewModel',
        primitive: {
            __typename: 'FOAHtmlPrimitiveDemoDONOTUSE',
            trusted_sources: normalizeTrustedSources(trustedSources),
            payload: String(html).trim()
        }
    }
});
const buildRichHtmlTabSection = (html, trustedSources, url) => ({
    __typename: 'GenAIUnifiedResponseSection',
    view_model: {
        __typename: 'GenAISingleLayoutViewModel',
        primitive: {
            __typename: 'GenAIaeacdsnwHtmlPrimitive',
            payload: String(html).trim(),
            url: url || '',
            trusted_sources: normalizeTrustedSources(trustedSources)
        }
    }
});
const buildRichHtmlScreen = (html, tabs, title, tabHeader, trustedSources, url) => {
    const validTabs = (Array.isArray(tabs) ? tabs : []).filter(tab => String(tab?.html ?? tab?.payload ?? '').trim());
    const tabItems = validTabs.length ? validTabs : [{ id: 'tab_0', tab_header: tabHeader, html }];
    const embeddedTabs = tabItems.map((tab, index) => {
        const tabHtml = String(tab?.html ?? tab?.payload ?? html ?? '').trim();
        return {
            id: tab?.id || `tab_${index}`,
            tab_header: tab?.tab_header || tab?.title || `HTML ${index + 1}`,
            sections: [buildRichHtmlTabSection(tabHtml, tab?.trustedSources || trustedSources, tab?.url || url)],
            step_entries: []
        };
    }).filter(tab => tab.sections[0].view_model.primitive.payload);
    return {
        title,
        embeddedScreen: {
            title,
            content: [{
                    __typename: 'FOAIDNixelButtonSheets',
                    tabs: embeddedTabs
                }]
        }
    };
};
export const BOT_HTML_RENDERING_CONFIG = {
    bloksVersioningId: '0903aa5f7f47de66789d5f4c86d3bd6e05e4bc3ff85e454a9f907d5ed7fef97c',
    pixelDensity: 2.75
};
export const generateBotHtmlResponse = (content, options = {}) => {
    const input = typeof content === 'object' && content !== null && !Array.isArray(content)
        ? { ...options, ...content }
        : { ...options, html: content };
    const htmlPayload = typeof input.html === 'string' ? input.html.trim() : '';
    const hasTabs = Array.isArray(input.tabs) && input.tabs.some(tab => String(tab?.html ?? tab?.payload ?? '').trim());
    if (!htmlPayload && !hasTabs) {
        throw new Boom('bot HTML responses require non-empty HTML content', { statusCode: 400 });
    }
    const responseId = input.responseId || randomUUID();
    const title = String(input.title || 'Preview');
    const rich = hasTabs || input.rich === true || input.richHtml === true;
    let payload;
    let submessages = [];
    if (rich) {
        const { embeddedScreen } = buildRichHtmlScreen(htmlPayload, input.tabs, title, input.tabHeader, input.trustedSources, input.url);
        payload = {
            __typename: 'GenAIUnifiedResponse',
            response_id: responseId,
            sections: [{
                    __typename: 'GenAIUnifiedResponseSection',
                    view_model: {
                        __typename: 'GenAISingleLayoutViewModel',
                        primitive: {
                            __typename: 'GenAIMarkdownTextUXPrimitive',
                            text: `> ${title}`
                        }
                    }
                }],
            embedded_screens: [embeddedScreen]
        };
        submessages = [{ messageType: 1, messageText: `> ${title}` }];
    }
    else {
        payload = {
            __typename: 'GenAIUnifiedResponse',
            response_id: responseId,
            sections: [buildRichHtmlSection(htmlPayload, input.trustedSources)]
        };
    }
    const existingBotMetadata = input.messageContextInfo?.botMetadata || {};
    return {
        messageContextInfo: {
            ...input.messageContextInfo,
            botMetadata: {
                pluginMetadata: {},
                ...existingBotMetadata,
                botRenderingConfigMetadata: input.botRenderingConfigMetadata || existingBotMetadata.botRenderingConfigMetadata || BOT_HTML_RENDERING_CONFIG
            }
        },
        botForwardedMessage: {
            message: {
                richResponseMessage: {
                    submessages,
                    messageType: 1,
                    unifiedResponse: {
                        data: Buffer.from(JSON.stringify(payload)).toString('base64')
                    }
                }
            }
        }
    };
};
export const applyBotForwardedWrapper = (message) => {
    if (message?.deviceSentMessage?.message) {
        message.deviceSentMessage.message = applyBotForwardedWrapper(message.deviceSentMessage.message);
        return message;
    }
    const rich = message?.botForwardedMessage?.message?.richResponseMessage || message?.richResponseMessage;
    if (!rich) {
        return message;
    }
    rich.contextInfo = {
        ...rich.contextInfo,
        isForwarded: true,
        forwardOrigin: 4
    };
    return message.botForwardedMessage ? message : {
        botForwardedMessage: {
            message
        }
    };
};
//# sourceMappingURL=messages.js.map