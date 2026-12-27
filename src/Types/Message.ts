import type { Readable } from 'stream'
import type { URL } from 'url'
import { proto } from '../../WAProto/index.js'
import type { MediaType } from '../Defaults'
import type { BinaryNode } from '../WABinary'
import type { GroupMetadata } from './GroupMetadata'
import type { WAMessageAssociationType } from './MessageAssociation'
import type { CacheStore } from './Socket'

export { proto as WAProto }
export type { WAMessageAssociationType } from './MessageAssociation'
export type WAMessage = proto.IWebMessageInfo & {
        key: WAMessageKey
        messageStubParameters?: any
        category?: string
        retryCount?: number
        pollAddOption?: proto.Message.IPollAddOptionMessage
}
export type WAMessageContent = proto.IMessage
export type WAContactMessage = proto.Message.IContactMessage
export type WAContactsArrayMessage = proto.Message.IContactsArrayMessage
export type WAMessageKey = proto.IMessageKey & {
        remoteJidAlt?: string
        remoteJidUsername?: string
        participantAlt?: string
        participantUsername?: string
        server_id?: string
        addressingMode?: string
        isViewOnce?: boolean
}
export type WATextMessage = proto.Message.IExtendedTextMessage
export type WAContextInfo = proto.IContextInfo
export type WALocationMessage = proto.Message.ILocationMessage
export type WAGenericMediaMessage =
        | proto.Message.IVideoMessage
        | proto.Message.IImageMessage
        | proto.Message.IAudioMessage
        | proto.Message.IDocumentMessage
        | proto.Message.IStickerMessage
export const WAMessageStubType = proto.WebMessageInfo.StubType
export const WAMessageStatus = proto.WebMessageInfo.Status
import type { ILogger } from '../Utils/logger'
export type WAMediaPayloadURL = { url: URL | string }
export type WAMediaPayloadStream = { stream: Readable }
export type WAMediaUpload = Buffer | WAMediaPayloadStream | WAMediaPayloadURL
export type MessageType = keyof proto.Message

export enum WAMessageAddressingMode {
        PN = 'pn',
        LID = 'lid'
}

export type MessageWithContextInfo =
        | 'imageMessage'
        | 'contactMessage'
        | 'locationMessage'
        | 'extendedTextMessage'
        | 'documentMessage'
        | 'audioMessage'
        | 'videoMessage'
        | 'call'
        | 'contactsArrayMessage'
        | 'liveLocationMessage'
        | 'templateMessage'
        | 'stickerMessage'
        | 'groupInviteMessage'
        | 'templateButtonReplyMessage'
        | 'productMessage'
        | 'listMessage'
        | 'orderMessage'
        | 'listResponseMessage'
        | 'buttonsMessage'
        | 'buttonsResponseMessage'
        | 'interactiveMessage'
        | 'interactiveResponseMessage'
        | 'pollCreationMessage'
        | 'requestPhoneNumberMessage'
        | 'messageHistoryBundle'
        | 'eventMessage'
        | 'newsletterAdminInviteMessage'
        | 'albumMessage'
        | 'stickerPackMessage'
        | 'pollResultSnapshotMessage'
        | 'messageHistoryNotice'

export type DownloadableMessage = { mediaKey?: Uint8Array | null; directPath?: string | null; url?: string | null }

export type MessageReceiptType =
        | 'read'
        | 'read-self'
        | 'hist_sync'
        | 'peer_msg'
        | 'sender'
        | 'inactive'
        | 'played'
        | undefined

export type MediaConnInfo = {
        auth: string
        ttl: number
        hosts: { hostname: string; maxContentLengthBytes: number }[]
        fetchDate: Date
}

export interface WAUrlInfo {
        'canonical-url': string
        'matched-text': string
        title: string
        description?: string
        jpegThumbnail?: Buffer
        highQualityThumbnail?: proto.Message.IImageMessage
        originalThumbnailUrl?: string
}

type Mentionable = {
        mentions?: string[]
        mentionAll?: boolean
}
type Contextable = {
        contextInfo?: proto.IContextInfo
}
type ViewOnce = {
        viewOnce?: boolean
}

type Editable = {
        edit?: WAMessageKey
}
type WithDimensions = {
        width?: number
        height?: number
}

export type PollMessageOptions = {
        name: string
        selectableCount?: number
        values: string[]
        /**
         * Poll option type. Defaults to text options.
         * `'IMAGE'` makes an image poll: pass `optionImageHashes`, then send each option image
         * with a `MEDIA_POLL` association to the poll.
         */
        contentType?: 'TEXT' | 'IMAGE'
        /** Required when `contentType` is `'IMAGE'`. SHA-256 digest of each option image, in the same order as values. WhatsApp Web uses these to match the images to their options. */
        optionImageHashes?: Uint8Array[]
        messageSecret?: Uint8Array
        toAnnouncementGroup?: boolean
        allowAddOption?: boolean
}

export type StickerReactionOptions = {
        key: WAMessageKey
        sticker: WAMediaUpload
        isAnimated?: boolean
        isAiSticker?: boolean
        isAvatar?: boolean
        isLottie?: boolean
        premium?: number
        accessibilityLabel?: string
        width?: number
        height?: number
}

export type PollAddOptionOptions = {
        pollCreationMessageKey: WAMessageKey
        option: string
        messageSecret?: Uint8Array
}

export type EventMessageOptions = {
        name: string
        description?: string
        startDate: Date
        endDate?: Date
        location?: WALocationMessage
        call?: 'audio' | 'video'
        isCancelled?: boolean
        isScheduleCall?: boolean
        extraGuestsAllowed?: boolean
        reminderOffsetSec?: number
        messageSecret?: Uint8Array<ArrayBufferLike>
}

export type ArticleCardOptions = {
        text?: string
        title: string
        body?: string
        url: string
        thumbnailUrl?: string
        mediaType?: proto.ContextInfo.ExternalAdReplyInfo.MediaType
        containsAutoReply?: boolean
        renderLargerThumbnail?: boolean
        showAdAttribution?: boolean
}

export type AlbumMessageOptions = {
        expectedImageCount?: number
        expectedVideoCount?: number
}

type SharePhoneNumber = {
        sharePhoneNumber: boolean
}

type RequestPhoneNumber = {
        requestPhoneNumber: boolean
}

export type AnyMediaMessageContent = (
        | ({
                        image: WAMediaUpload
                        caption?: string
                        jpegThumbnail?: string
          } & Mentionable &
                        Contextable &
                        WithDimensions)
        | ({
                        video: WAMediaUpload
                        caption?: string
                        gifPlayback?: boolean
                        jpegThumbnail?: string
                        /** duration in seconds; read from the file when not set, as are width & height */
                        seconds?: number
                        ptv?: boolean
          } & Mentionable &
                        Contextable &
                        WithDimensions)
        | {
                        audio: WAMediaUpload
                        ptt?: boolean
                        seconds?: number
          }
        | ({
                        sticker: WAMediaUpload
                        isAnimated?: boolean
                        isAiSticker?: boolean
                        isAvatar?: boolean
                        isLottie?: boolean
                        premium?: number
                        accessibilityLabel?: string
          } & WithDimensions)
        | ({
                        document: WAMediaUpload
                        mimetype: string
                        fileName?: string
                        caption?: string
          } & Contextable)
) & { mimetype?: string } & Editable &
        AssociableMessage & {
                /** @deprecated Use `association: { type: 'MEDIA_ALBUM', parent: albumParentKey }` instead. */
                albumParentKey?: WAMessageKey
        }

type AssociableMessage = {
        /** Link this message to a previously sent message by passing that message or its key. */
        association?: { type: WAMessageAssociationType; parent: WAMessageKey | WAMessage }
}

export type ButtonReplyInfo = {
        displayText: string
        id: string
        index: number
}

export type GroupInviteInfo = {
        inviteCode: string
        inviteExpiration: number
        text: string
        jid: string
        subject: string
}

export type WASendableProduct = Omit<proto.Message.ProductMessage.IProductSnapshot, 'productImage'> & {
        productImage: WAMediaUpload
}

export type ButtonMessageOptions = {
        buttons: proto.Message.ButtonsMessage.IButton[]
        text?: string
        footer?: string
        caption?: string
}

export type TemplateButtonMessageOptions = {
        templateButtons: proto.Message.TemplateMessage.IHydratedFourRowTemplate['hydratedButtons']
        text?: string
        footer?: string
        caption?: string
}

export type ListMessageOptions = {
        sections: proto.Message.ListMessage.ISection[]
        buttonText: string
        title?: string
        text?: string
        footer?: string
}

export type InteractiveMessageOptions = {
        interactiveMessage: {
                title?: string
                footer?: string
                thumbnail?: string
                image?: WAMediaUpload | { url: string }
                video?: WAMediaUpload | { url: string }
                document?: WAMediaUpload
                mimetype?: string
                fileName?: string
                jpegThumbnail?: WAMediaUpload | { url: string }
                contextInfo?: proto.IContextInfo
                externalAdReply?: proto.IContextInfo['externalAdReply']
                buttons?: any[]
                nativeFlowMessage?: proto.Message.InteractiveMessage.INativeFlowMessage
                header?: string
        }
}

export type GroupStatusMessageOptions = {
        groupStatusMessage: AnyMediaMessageContent | { text: string } | { message: proto.IMessage }
}

export type AlbumSendOptions = {
        albumMessage: Array<AnyMediaMessageContent>
}

export type PaymentMessageOptions = {
        requestPaymentMessage: {
                amount?: number
                currency?: string
                from?: string
                expiry?: number
                note?: string
                sticker?: { stickerMessage: proto.Message.IStickerMessage }
                background?: any
        }
}

export type ProductSendOptions = {
        productMessage: {
                title: string
                description?: string
                thumbnail?: WAMediaUpload | { url: string }
                productId: string
                retailerId?: string
                url?: string
                body?: string
                footer?: string
                buttons?: any[]
                priceAmount1000?: number
                currencyCode?: string
        }
}

export type PollResultMessageOptions = {
        pollResultMessage: {
                name: string
                pollVotes: Array<{ optionName: string; optionVoteCount: number | string }>
        }
}

export type InteractiveButtonsMessageOptions = {
        interactiveButtons: proto.Message.InteractiveMessage.NativeFlowMessage.INativeFlowButton[]
        text?: string
        caption?: string
        title?: string
        subtitle?: string
        footer?: string
        media?: boolean
        contextInfo?: proto.IContextInfo
        mentions?: string[]
        mentionAll?: boolean
}

export type ShopMessageOptions = {
        shop: proto.Message.InteractiveMessage.ShopMessage.Surface
        id?: string
        text?: string
        caption?: string
        title?: string
        subtitle?: string
        footer?: string
        media?: boolean
        contextInfo?: proto.IContextInfo
        mentions?: string[]
        mentionAll?: boolean
}

export type AnyRegularMessageContent = (
        | ({
                        text: string
                        linkPreview?: WAUrlInfo | null
          } & Mentionable &
                        Contextable &
                        Editable)
        | AnyMediaMessageContent
        | { event: EventMessageOptions }
        | ({
                        poll: PollMessageOptions
          } & Mentionable &
                        Contextable &
                        Editable)
        | {
                        pollAddOption: PollAddOptionOptions
          }
        | {
                        addPollOption: {
                                key: WAMessageKey
                                optionName: string
                                messageSecret?: Uint8Array
                        }
          }
        | {
                        pollUpdateMessage: proto.Message.IPollUpdateMessage
          }
        | {
                        eventResponse: {
                                key: WAMessageKey
                                response: 'going' | 'notGoing' | 'maybe'
                                extraGuestCount?: number
                                messageSecret?: Uint8Array
                        }
          }
        | {
                        pollAddOptionMessage: proto.Message.IPollAddOptionMessage
          }
        | ({
                        album: AlbumMessageOptions
          } & Contextable &
                        Mentionable)
        | {
                        contacts: {
                                displayName?: string
                                contacts: proto.Message.IContactMessage[]
                        }
          }
        | {
                        location: WALocationMessage
          }
        | { react: proto.Message.IReactionMessage }
        | { reactSticker: StickerReactionOptions }
        | { stickerReact: StickerReactionOptions }
        | {
                        buttonReply: ButtonReplyInfo
                        type: 'template' | 'plain'
          }
        | {
                        groupInvite: GroupInviteInfo
          }
        | {
                        listReply: Omit<proto.Message.IListResponseMessage, 'contextInfo'>
          }
        | {
                        pin: WAMessageKey
                        type: proto.PinInChat.Type
                        time?: 86400 | 604800 | 2592000
          }
        | {
                        product: WASendableProduct
                        businessOwnerJid?: string
                        body?: string
                        footer?: string
          }
        | SharePhoneNumber
        | RequestPhoneNumber
        | ButtonMessageOptions
        | TemplateButtonMessageOptions
        | ListMessageOptions
        | InteractiveMessageOptions
        | GroupStatusMessageOptions
        | AlbumSendOptions
        | PaymentMessageOptions
        | ProductSendOptions
        | PollResultMessageOptions
        | InteractiveButtonsMessageOptions
        | ShopMessageOptions
) &
        ViewOnce &
        AssociableMessage

export type AnyMessageContent =
        | AnyRegularMessageContent
        | ({
                        forward: WAMessage
                        force?: boolean
          } & AssociableMessage)
        | {
                        delete: WAMessageKey
          }
        | {
                        keep: WAMessageKey
          }
        | {
                        unkeep: WAMessageKey
          }
        | {
                        disappearingMessagesInChat: boolean | number
          }
        | {
                        limitSharing: boolean
          }

export type GroupMetadataParticipants = Pick<GroupMetadata, 'participants'>

type MinimalRelayOptions = {
        messageId?: string
        useCachedGroupMetadata?: boolean

        /** Mark a newsletter post as subscriber-only. Omit for ordinary posts. */
        newsletterSubscriberOnly?: boolean
}

export type MessageRelayOptions = MinimalRelayOptions & {
        quoted?: WAMessage
        participant?: { jid: string; count: number }
        additionalAttributes?: { [_: string]: string }
        additionalNodes?: BinaryNode[]
        useUserDevicesCache?: boolean
        statusJidList?: string[]
        isSecret?: boolean
        protected?: boolean
        me?: boolean
}

export type ChatThemeColorOptions = {
        backgroundLightArgb?: number
        backgroundDarkArgb?: number
        colorLight?: string
        colorDark?: string
        isDoodleEnabled?: boolean
}

export type ChatWallpaperOptions = {
        dimLevel?: number
        settingTimestampMs?: number
        mediaUploadTimeoutMs?: number
}

export type MiscMessageGenerationOptions = MinimalRelayOptions & {
        logger?: ILogger
        timestamp?: Date
        quoted?: WAMessage
        ephemeralExpiration?: number | string
        mediaUploadTimeoutMs?: number
        statusJidList?: string[]
        backgroundColor?: string | number
        font?: number
        broadcast?: boolean
}
export type MessageGenerationOptionsFromContent = MiscMessageGenerationOptions & {
        userJid?: string
}

export type WAMediaUploadFunction = (
        encFilePath: string,
        opts: { fileEncSha256B64: string; mediaType: MediaType; timeoutMs?: number; newsletter?: boolean }
) => Promise<{
        mediaUrl: string | undefined
        directPath: string
        meta_hmac?: string
        ts?: number
        fbid?: number
        handle?: string
        thumbnailDirectPath?: string
        thumbnailSha256?: string
}>

export type MediaGenerationOptions = {
        logger?: ILogger
        mediaTypeOverride?: MediaType
        upload: WAMediaUploadFunction
        mediaCache?: CacheStore

        mediaUploadTimeoutMs?: number

        options?: RequestInit

        backgroundColor?: string | number

        font?: number
}
export type MessageContentGenerationOptions = MediaGenerationOptions & {
        getUrlInfo?: (text: string) => Promise<WAUrlInfo | undefined>
        getProfilePicUrl?: (jid: string, type: 'image' | 'preview') => Promise<string | undefined>
        getCallLink?: (type: 'audio' | 'video', event?: { startTime: number }) => Promise<string | undefined>
        jid?: string
}
export type MessageGenerationOptions = MessageContentGenerationOptions & MessageGenerationOptionsFromContent

export type MessageUpsertType = 'append' | 'notify'

export type MessageUserReceipt = proto.IUserReceipt

export type WAMessageUpdate = { update: Partial<WAMessage>; key: WAMessageKey }

export type WAMessageCursor = { before: WAMessageKey | undefined } | { after: WAMessageKey | undefined }

export type MessageUserReceiptUpdate = { key: WAMessageKey; receipt: MessageUserReceipt }

export type MediaDecryptionKeyInfo = {
        iv: Uint8Array
        cipherKey: Uint8Array
        macKey?: Uint8Array
}

export type MinimalMessage = Pick<WAMessage, 'key' | 'messageTimestamp'>
