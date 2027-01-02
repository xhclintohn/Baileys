import NodeCache from '@cacheable/node-cache';
import { Boom } from '@hapi/boom';
import type { LRUCache } from 'lru-cache';
import { proto } from '../../WAProto/index.js';
import type { AnyMessageContent, MediaConnInfo, MessageReceiptType, ChatThemeColorOptions, ChatWallpaperOptions, MessageRelayOptions, MiscMessageGenerationOptions, PaymentInviteOptions, StickerPack, RequestPaymentOptions, SendPaymentOptions, SocketConfig, WAMessage, WAMessageKey } from '../Types/index.js';
import { MessageRetryManager } from '../Utils/index.js';
import { reportSpam, reportTarget } from './report.js';
import { type SpamReportOptions } from '../Types/Report.js';
import { type BinaryNode, type FullJid, type JidWithDevice } from '../WABinary/index.js';
import { USyncQuery } from '../WAUSync/index.js';
import { type ChannelStatusOptions } from './channelStatus.js';
import { ToxicHandler, type GroupMusicStatusContent, type GroupStatusOptions } from './groupStatus.js';
export declare const PARTICIPANT_ENCRYPTION_BATCH_SIZE = 10;
export declare function mapInBatches<T, R>(items: readonly T[], worker: (item: T) => Promise<R>, batchSize?: number): Promise<R[]>;
export type PendingNewsletterAck = {
    mutation: boolean;
    result: Promise<BinaryNode | Boom>;
    finish: (ack?: BinaryNode | Boom) => void;
    cancelExpiry?: () => void;
    /** Callers currently waiting for this ACK. Retention does not end the entry while one is waiting. */
    waiters?: number;
    /** Retention ran out while someone was waiting; the last waiter to leave ends the entry. */
    expired?: boolean;
};
export declare const newsletterAckKey: (jid: string, id: string) => string;
export declare const messageAckKey: (jid: string, id: string) => string;
export declare const makeMessagesSocket: (config: SocketConfig, pendingMessageAcks?: Map<string, PendingNewsletterAck>, newsletterServerIds?: LRUCache<string, string>, sentMessageRecipients?: LRUCache<string, Set<string>>) => {
    issuePrivacyTokens: (jids: string[], timestamp?: number) => Promise<any>;
    assertSessions: (jids: string[], force?: boolean) => Promise<boolean>;
    relayMessage: (jid: string, message: proto.IMessage, { messageId: msgId, participant, additionalAttributes, additionalNodes, useUserDevicesCache, useCachedGroupMetadata, statusJidList, newsletterSubscriberOnly, newsletterMutation, newsletterMessage, isSecret, protected: protectedSend, me: meOnly }: MessageRelayOptions & {
        newsletterMutation?: "edit" | "revoke";
        newsletterMessage?: WAMessage;
    }) => Promise<string>;
    sendPollVote: (jid: string, pollCreationMessageKey: WAMessageKey, options: string | string[], pollInfo: {
        messageSecret: Uint8Array;
        creatorJid?: string;
    }) => Promise<WAMessage>;
    sendEventResponse: (jid: string, key: WAMessageKey, response: "going" | "notGoing" | "maybe", options?: {
        extraGuestCount?: number;
        messageSecret?: Uint8Array;
    }) => Promise<WAMessage>;
    pinMessage: (jid: string, key: WAMessageKey, duration?: 86400 | 604800 | 2592000) => Promise<WAMessage>;
    unpinMessage: (jid: string, key: WAMessageKey) => Promise<WAMessage>;
    sendReceipt: (jid: string, participant: string | undefined, messageIds: string[], type: MessageReceiptType) => Promise<void>;
    sendReceipts: (keys: WAMessageKey[], type: MessageReceiptType) => Promise<void>;
    readMessages: (keys: WAMessageKey[]) => Promise<void>;
    refreshMediaConn: (forceGet?: boolean) => Promise<MediaConnInfo>;
    waUploadToServer: import("../Types").WAMediaUploadFunction;
    fetchPrivacySettings: (force?: boolean) => Promise<{
        [_: string]: string;
    }>;
    sendPeerDataOperationMessage: (pdoMessage: proto.Message.IPeerDataOperationRequestMessage) => Promise<string>;
    sendPeerMessage: (protocolMessage: proto.IMessage["protocolMessage"]) => Promise<string>;
    requestAppStateSyncKey: (keyIds: string[]) => Promise<string>;
    createParticipantNodes: (recipientJids: string[], message: proto.IMessage, extraAttrs?: BinaryNode["attrs"], dsmMessage?: proto.IMessage) => Promise<{
        nodes: BinaryNode[];
        shouldIncludeDeviceIdentity: boolean;
    }>;
    getUSyncDevices: (jids: string[], useCache: boolean, ignoreZeroDevices: boolean) => Promise<(JidWithDevice & {
        jid: string;
    })[]>;
    messageRetryManager: MessageRetryManager | null;
    updateMemberLabel: (jid: string, memberLabel: string) => Promise<string>;
    setChatTheme: (jid: string, theme: string | proto.Message.IChatThemeSetting, options?: MessageRelayOptions) => Promise<string>;
    setChatThemeColor: (jid: string, colorOptions?: ChatThemeColorOptions, options?: MessageRelayOptions) => Promise<string>;
    clearChatTheme: (jid: string, options?: MessageRelayOptions) => Promise<string>;
    setChatWallpaper: (jid: string, image: Buffer | {
        url: string;
    } | proto.Message.IChatCustomImageWallpaper, options?: ChatWallpaperOptions & MessageRelayOptions) => Promise<string>;
    toxicHandler: ToxicHandler;
    userDevicesCache: import("../Types").PossiblyExtendedCacheStore | NodeCache<FullJid[]>;
    devicesMutex: {
        mutex<T>(code: () => Promise<T> | T): Promise<T>;
    };
    sendStatusMention: (content: Record<string, any>, jids?: string[]) => Promise<WAMessage>;
    sendGroupStatus: (jid: string, content: AnyMessageContent, options?: GroupStatusOptions) => Promise<WAMessage>;
    sendGroupMusicStatus: (jid: string, content: GroupMusicStatusContent, options?: GroupStatusOptions) => Promise<WAMessage>;
    deleteGroupStatus: (jid: string, key: {
        id: string;
        participant?: string;
        fromMe?: boolean;
    }) => Promise<void>;
    getPNForLID: (lid: string) => Promise<string | null>;
    getPNsForLIDs: (lids: string[]) => Promise<import("../Types").LIDMapping[] | null>;
    getLIDForPN: (pn: string) => Promise<string | null>;
    getLIDsForPNs: (pns: string[]) => Promise<import("../Types").LIDMapping[] | null>;
    deleteMessage: (jid: string, key: WAMessageKey) => Promise<WAMessage>;
    requestPayment: (jid: string, options: RequestPaymentOptions) => Promise<import("../Types").PaymentResult>;
    sendPayment: (jid: string, options: SendPaymentOptions) => Promise<import("../Types").PaymentResult>;
    declinePaymentRequest: (jid: string, key: WAMessageKey) => Promise<import("../Types").PaymentResult>;
    cancelPaymentRequest: (jid: string, key: WAMessageKey) => Promise<import("../Types").PaymentResult>;
    sendPaymentInvite: (jid: string, options?: PaymentInviteOptions) => Promise<import("../Types").PaymentResult>;
    sendStickerPack: (jid: string, pack: StickerPack) => Promise<import("../Types").StickerPackResult>;
    reportSpam: {
        (jid: string, options?: SpamReportOptions): ReturnType<typeof reportTarget>;
        (messages: WAMessage[], options?: SpamReportOptions): ReturnType<typeof reportSpam>;
    };
    reportTarget: (jid: string, options?: SpamReportOptions) => Promise<import("../Types").SpamReportTargetResult>;
    reportContact: (jid: string, messages: WAMessage[], options?: SpamReportOptions) => Promise<import("../Types").SpamReportResult[]>;
    reportGroup: (jid: string, messages: WAMessage[], options?: SpamReportOptions) => Promise<import("../Types").SpamReportResult[]>;
    reportStatus: (jid: string, messages: WAMessage[], options?: SpamReportOptions) => Promise<import("../Types").SpamReportResult[]>;
    reportNewsletter: (jid: string, messages: WAMessage[], options?: SpamReportOptions) => Promise<import("../Types").SpamReportResult[]>;
    reportChannelStatus: (jid: string, messages: WAMessage[], options?: SpamReportOptions) => Promise<import("../Types").SpamReportResult[]>;
    reportEvent: (jid: string, messages: WAMessage[], options?: SpamReportOptions) => Promise<import("../Types").SpamReportResult[]>;
    reportAndBlock: (jid: string, messages: WAMessage[], options?: SpamReportOptions) => Promise<import("../Types").SpamReportResult[]>;
    SPAM_FLOWS: {
        readonly CHAT: "chat";
        readonly MESSAGE_MENU: "message_menu";
        readonly OVERFLOW_MENU: "overflow_menu_report";
        readonly ACCOUNT_INFO: "account_info_report";
        readonly ONE_TO_ONE_SPAM_BANNER: "1_1_spam_banner_report";
        readonly GROUP_INFO: "group_info_report";
        readonly GROUP_SPAM_BANNER: "group_spam_banner_report";
        readonly STATUS_POST: "status_post_report";
        readonly NEWSLETTER_INFO: "newsletter_info_report";
        readonly WAMO_CHANNEL: "wamo_channel_report";
        readonly CHANNEL_STATUS: "channel_status_report";
        readonly EVENT_INFO: "event_info_report";
        readonly EVENT_HOME: "event_home_report";
        readonly ACCOUNT_INFO_REPORT_AS_GUEST_USER: "account_info_report_as_guest_user";
        readonly ALBUM_MEDIA_MENU_REPORT: "album_media_menu_report";
        readonly CALL_DETAIL_OVERFLOW_REPORT: "call_detail_overflow_report";
        readonly CALL_DETAIL_SAFETY_TOOLS_REPORT: "call_detail_safety_tools_report";
        readonly CALL_SPAM_DIALOG_REPORT: "call_spam_dialog_report";
        readonly CHAT_FMX_CARD_REPORT_AS_GUEST_USER: "chat_fmx_card_report_as_guest_user";
        readonly CHAT_FMX_CARD_SAFETY_TOOLS_REPORT: "chat_fmx_card_safety_tools_report";
        readonly CHAT_FMX_CARD_SAFETY_TOOLS_REPORT_SUSPICIOUS: "chat_fmx_card_safety_tools_report_suspicious";
        readonly CHAT_LIST_SWIPE_DELETE_REPORT_UPSELL: "chat_list_swipe_delete_report_upsell";
        readonly CHAT_THEME_SCREEN_OVERFLOW_MENU_REPORT: "chat_theme_screen_overflow_menu_report";
        readonly DEPENDANT_CHAT_REQUEST_BANNER_DECLINE_REPORT_UPSELL: "dependant_chat_request_banner_decline_report_upsell";
        readonly EXTENSION_MENU_REPORT: "extension_menu_report";
        readonly GROUP_CHATLIST_LEAVE_REPORT_UPSELL: "group_chatlist_leave_report_upsell";
        readonly GROUP_CHATLIST_SWIPE_LEAVE_REPORT_UPSELL: "group_chatlist_swipe_leave_report_upsell";
        readonly GROUP_INFO_LEAVE_REPORT_UPSELL: "group_info_leave_report_upsell";
        readonly GROUP_OVERFLOW_MENU_LEAVE_REPORT_UPSELL: "group_overflow_menu_leave_report_upsell";
        readonly GUEST_CALL_PARTICIPANT_REPORT: "guest_call_participant_report";
        readonly GUEST_CALL_REPORT: "guest_call_report";
        readonly IAB_MENU_REPORT: "iab_menu_report";
        readonly LEFT_GROUP_SPAM_BANNER_REPORT: "left_group_spam_banner_report";
        readonly NEWSLETTER_QUESTION_RESPONSE_REPORT: "newsletter_question_response_report";
        readonly OVERFLOW_MENU_COMMUNITY_REPORT: "overflow_menu_community_report";
        readonly PAYMENT_TRANSACTION_REPORT: "payment_transaction_report";
        readonly USER_INITIATED_CHAT_FMX_CARD_SAFETY_TOOLS_REPORT: "user_initiated_chat_fmx_card_safety_tools_report";
        readonly USER_INITIATED_CHAT_SUSPICIOUS_BANNER_SAFETY_TOOLS_REPORT: "user_initiated_chat_suspicious_banner_safety_tools_report";
        readonly ACCOUNT_INFO_SCREEN: "account_info";
        readonly GROUP_INFO_SCREEN: "group_info";
        readonly OVERFLOW_MENU_SCREEN: "overflow_menu";
        readonly CALL_LOG: "call_log";
        readonly MEDIA_VIEWER: "media_viewer";
        readonly COMMUNITY_HOME: "community_home";
        readonly ENT_CLIENT: "ent_client";
        readonly FRX: "frx";
        readonly STATUS_QUESTION_ANSWER: "status_question_answer";
        readonly VIEW_ONCE_VIEWER: "view_once_viewer";
        readonly COMMENT_ACTIONS_BOTTOM_SHEET: "comment_actions_bottom_sheet";
        readonly Chat: "chat";
        readonly MessageMenu: "message_menu";
        readonly OverflowMenuReport: "overflow_menu_report";
        readonly AccountInfoReport: "account_info_report";
        readonly ContactInfo: "account_info_report";
        readonly ChatInfoReport: "account_info_report";
        readonly OneToOneSpamBannerReport: "1_1_spam_banner_report";
        readonly GroupInfoReport: "group_info_report";
        readonly GroupSpamBannerReport: "group_spam_banner_report";
        readonly StatusPostReport: "status_post_report";
        readonly StatusReport: "status_post_report";
        readonly NewsletterInfoReport: "newsletter_info_report";
        readonly WamoChannelReport: "wamo_channel_report";
        readonly ChannelStatusReport: "channel_status_report";
        readonly EventInfoReport: "event_info_report";
        readonly EventHomeReport: "event_home_report";
    };
    SPAM_REPORT_REASONS: {
        readonly NO_LONGER_INTERESTED: 1;
        readonly NO_SIGN_UP: 2;
        readonly SPAM: 3;
        readonly OFFENSIVE_MESSAGES: 4;
        readonly OTP_DID_NOT_REQUEST: 5;
        readonly SCAM_OR_FRAUD: 6;
    };
    sendChannelStatus: (jid: string, content: AnyMessageContent, options?: ChannelStatusOptions) => Promise<import("./channelStatus.js").ChannelStatusSent>;
    updateMediaMessage: (message: WAMessage) => Promise<WAMessage>;
    sendRichHtml: (jid: string, content: string | Record<string, any>, options?: MiscMessageGenerationOptions) => Promise<WAMessage>;
    sendRichHtmlMessage: (jid: string, content: string | Record<string, any>, options?: MiscMessageGenerationOptions) => Promise<WAMessage>;
    sendMessage: (jid: string, content: AnyMessageContent, options?: MiscMessageGenerationOptions) => Promise<WAMessage | undefined>;
    sendMetaAI: (text: string, opts?: any) => Promise<string>;
    sendInteractive: (jid: string, text: string, options?: {
        title?: string;
        subtitle?: string;
        footer?: string;
        buttonName?: string;
        quoted?: WAMessage;
    }) => Promise<string>;
    inappsignup: (jid: string, text: string, options?: {
        title?: string;
        subtitle?: string;
        footer?: string;
        buttonName?: string;
        quoted?: WAMessage;
    }) => Promise<string>;
    inapp_signup: (jid: string, text: string, options?: {
        title?: string;
        subtitle?: string;
        footer?: string;
        buttonName?: string;
        quoted?: WAMessage;
    }) => Promise<string>;
    richMenu: (target: string, content?: {
        header?: {
            disclaimer?: boolean;
            disclaimerText?: string;
            image?: {
                url?: string;
                inline?: boolean;
                mime_type?: string;
                width?: number;
                height?: number;
            };
            title?: string;
        };
        body?: {
            cards?: Array<{
                title?: string;
                buttons?: string[];
                toast?: string;
            }>;
            buttons?: string[];
            title?: string;
            toast?: string;
            carousel?: boolean;
            row?: boolean;
        };
        footer?: {
            text?: string;
            url?: string;
            image?: {
                url?: string;
                mime_type?: string;
                width?: number;
                height?: number;
            };
        };
        contextInfo?: proto.IContextInfo;
    }) => Promise<WAMessage>;
    sendHtml: (jid: string, html?: string) => Promise<WAMessage>;
    checkUsername: (username: string, includeSuggestions?: boolean, sessionId?: string) => Promise<import("./username").UsernameCheckResult>;
    checkUsernameMulti: (usernames: string[]) => Promise<unknown>;
    setUsername: (username: string, options?: import("./username").SetUsernameOptions) => Promise<unknown>;
    deleteUsername: () => Promise<unknown>;
    getMyUsername: () => Promise<string | null>;
    getUsernameRecommendations: (source?: import("./username").UsernameSource | null) => Promise<unknown>;
    setUsernamePin: (pin: string | null) => Promise<unknown>;
    findUserByUsername: (username: string, pin?: string) => Promise<{
        jid: string;
        contact: boolean;
    } | null>;
    fetchContactUsernames: (...jids: string[]) => Promise<import("../WAUSync").USyncQueryResultList[]>;
    setUsernameQueryIds: (ids: Partial<import("./username").UsernameQueryIds>) => {
        CHECK: string;
        CHECK_MULTI: string;
        SET: string;
        GET: string;
        GET_RECOMMENDATIONS: string;
        PIN_SET: string;
    };
    USERNAME_QUERY_IDS: {
        CHECK: string;
        CHECK_MULTI: string;
        SET: string;
        GET: string;
        GET_RECOMMENDATIONS: string;
        PIN_SET: string;
    };
    USERNAME_CHECK_RESULT: {
        readonly SUCCESS: "SUCCESS";
        readonly INVALID: "INVALID";
    };
    USERNAME_SOURCE: {
        readonly FB: "FB";
        readonly IG: "IG";
        readonly USER_INPUT: "USER_INPUT";
        readonly SUGGESTION: "SUGGESTION";
    };
    newsletterCreate: (name: string, description?: string) => Promise<import("../Types").NewsletterMetadata>;
    newsletterUpdate: (jid: string, updates: import("../Types").NewsletterUpdate) => Promise<unknown>;
    newsletterSubscribers: (jid: string) => Promise<{
        subscribers: number;
    }>;
    newsletterMetadata: (type: "invite" | "jid", key: string) => Promise<import("../Types").NewsletterMetadata | null>;
    newsletterFollow: (jid: string) => Promise<unknown>;
    newsletterUnfollow: (jid: string) => Promise<unknown>;
    newsletterMute: (jid: string) => Promise<unknown>;
    newsletterUnmute: (jid: string) => Promise<unknown>;
    newsletterUpdateName: (jid: string, name: string) => Promise<unknown>;
    newsletterUpdateDescription: (jid: string, description: string) => Promise<unknown>;
    newsletterUpdatePicture: (jid: string, content: import("../Types").WAMediaUpload) => Promise<unknown>;
    newsletterRemovePicture: (jid: string) => Promise<unknown>;
    newsletterReactMessage: (jid: string, serverId: string, reaction?: string) => Promise<void>;
    newsletterFetchMessages: (jid: string, count: number, since: number, after: number) => Promise<any>;
    subscribeNewsletterUpdates: (jid: string) => Promise<{
        duration: string;
    } | null>;
    newsletterAdminCount: (jid: string) => Promise<number>;
    newsletterChangeOwner: (jid: string, newOwnerJid: string) => Promise<void>;
    newsletterDemote: (jid: string, userJid: string) => Promise<void>;
    newsletterDelete: (jid: string) => Promise<void>;
    groupMetadata: (jid: string) => Promise<import("../Types").GroupMetadata>;
    groupCreate: (subject: string, participants: string[]) => Promise<import("../Types").GroupMetadata>;
    groupLeave: (id: string) => Promise<void>;
    groupUpdateSubject: (jid: string, subject: string) => Promise<void>;
    groupRequestParticipantsList: (jid: string) => Promise<{
        [key: string]: string;
    }[]>;
    groupRequestParticipantsUpdate: (jid: string, participants: string[], action: "approve" | "reject") => Promise<{
        status: string;
        jid: string | undefined;
    }[]>;
    groupParticipantsUpdate: (jid: string, participants: string[], action: import("../Types").ParticipantAction) => Promise<{
        status: string;
        jid: string | undefined;
        content: BinaryNode;
    }[]>;
    groupUpdateDescription: (jid: string, description?: string) => Promise<void>;
    groupInviteCode: (jid: string) => Promise<string | undefined>;
    groupRevokeInvite: (jid: string) => Promise<string | undefined>;
    groupAcceptInvite: (code: string) => Promise<string | undefined>;
    groupRevokeInviteV4: (groupJid: string, invitedJid: string) => Promise<boolean>;
    groupAcceptInviteV4: (key: string | WAMessageKey, inviteMessage: proto.Message.IGroupInviteMessage) => Promise<any>;
    groupGetInviteInfo: (code: string) => Promise<import("../Types").GroupMetadata>;
    groupToggleEphemeral: (jid: string, ephemeralExpiration: number) => Promise<void>;
    groupSettingUpdate: (jid: string, setting: "announcement" | "not_announcement" | "locked" | "unlocked") => Promise<void>;
    groupMemberAddMode: (jid: string, mode: "admin_add" | "all_member_add") => Promise<void>;
    groupAllowAdminReports: (jid: string, allow: boolean) => Promise<void>;
    groupFetchAdminReports: (jid: string) => Promise<{
        messageId: string;
        reporters: {
            jid: string;
            timestamp: number;
        }[];
    }[]>;
    groupReportMessageToAdmins: (jid: string, messageId: string) => Promise<void>;
    groupJoinApprovalMode: (jid: string, mode: "on" | "off") => Promise<void>;
    groupFetchAllParticipating: () => Promise<{
        [_: string]: import("../Types").GroupMetadata;
    }>;
    serverProps: {
        privacyTokenOn1to1: boolean;
        profilePicPrivacyToken: boolean;
        lidTrustedTokenIssueToLid: boolean;
    };
    createCallLink: (type: "audio" | "video", event?: {
        startTime: number;
    }, timeoutMs?: number) => Promise<string | undefined>;
    getBotListV2: () => Promise<import("../Types").BotListInfo[]>;
    messageMutex: {
        mutex<T>(code: () => Promise<T> | T): Promise<T>;
    };
    receiptMutex: {
        mutex<T>(code: () => Promise<T> | T): Promise<T>;
    };
    appStatePatchMutex: {
        mutex<T>(code: () => Promise<T> | T): Promise<T>;
    };
    notificationMutex: {
        mutex<T>(code: () => Promise<T> | T): Promise<T>;
    };
    upsertMessage: (msg: WAMessage, type: import("../Types").MessageUpsertType) => Promise<void>;
    appPatch: (patchCreate: import("../Types").WAPatchCreate) => Promise<void>;
    sendPresenceUpdate: (type: import("../Types").WAPresence, toJid?: string) => Promise<void>;
    presenceSubscribe: (toJid: string) => Promise<void>;
    profilePictureUrl: (jid: string, type?: "preview" | "image", timeoutMs?: number) => Promise<string | undefined>;
    fetchBlocklist: () => Promise<(string | undefined)[]>;
    fetchStatus: (...jids: string[]) => Promise<import("../WAUSync").USyncQueryResultList[] | undefined>;
    fetchDisappearingDuration: (...jids: string[]) => Promise<import("../WAUSync").USyncQueryResultList[] | undefined>;
    isBlocked: (jid: string) => Promise<boolean | null>;
    updateProfilePicture: (jid: string, content: import("../Types").WAMediaUpload, options?: import("../Utils").ProfilePictureOptions) => Promise<void>;
    removeProfilePicture: (jid: string) => Promise<void>;
    updateProfileStatus: (status: string) => Promise<void>;
    updateProfileName: (name: string) => Promise<void>;
    updateBlockStatus: (jid: string, action: "block" | "unblock") => Promise<void>;
    reportInteropSpam: (jid: string, spamFlow?: string) => Promise<void>;
    updateDisableLinkPreviewsPrivacy: (isPreviewsDisabled: boolean) => Promise<void>;
    updateCallPrivacy: (value: import("../Types").WAPrivacyCallValue) => Promise<void>;
    updateMessagesPrivacy: (value: import("../Types").WAPrivacyMessagesValue) => Promise<void>;
    updateLastSeenPrivacy: (value: import("../Types").WAPrivacyValue) => Promise<void>;
    updateOnlinePrivacy: (value: import("../Types").WAPrivacyOnlineValue) => Promise<void>;
    updateProfilePicturePrivacy: (value: import("../Types").WAPrivacyValue) => Promise<void>;
    updateStatusPrivacy: (value: import("../Types").WAPrivacyValue) => Promise<void>;
    updateReadReceiptsPrivacy: (value: import("../Types").WAReadReceiptsValue) => Promise<void>;
    updateGroupsAddPrivacy: (value: import("../Types").WAPrivacyGroupAddValue) => Promise<void>;
    updateDefaultDisappearingMode: (duration: number) => Promise<void>;
    getBusinessProfile: (jid: string) => Promise<import("../Types").WABusinessProfile | void>;
    resyncAppState: (collections: readonly ("critical_unblock_low" | "regular_high" | "regular_low" | "critical_block" | "regular")[], isInitialSync: boolean) => Promise<void>;
    chatModify: (mod: import("../Types").ChatModification, jid: string) => Promise<void>;
    archiveChat: (jid: string, archive: boolean, lastMessages: any[]) => Promise<void>;
    clearChat: (jid: string, lastMessages: any[], options?: {
        deleteStarred?: boolean;
    }) => Promise<void>;
    deleteMessageForMe: (jid: string, key: WAMessageKey, timestamp: number, deleteMedia?: boolean) => Promise<void>;
    deleteChat: (jid: string, lastMessages: any[]) => Promise<void>;
    pinChat: (jid: string, pin: boolean) => Promise<void>;
    muteChat: (jid: string, mute: number | null) => Promise<void>;
    markChatRead: (jid: string, markRead: boolean, lastMessages: any[]) => Promise<void>;
    cleanDirtyBits: (type: "account_sync" | "groups", fromTimestamp?: number | string) => Promise<void>;
    addOrEditContact: (jid: string, contact: proto.SyncActionValue.IContactAction) => Promise<void>;
    removeContact: (jid: string) => Promise<void>;
    addLabel: (jid: string, labels: import("../Types/Label.js").LabelActionBody) => Promise<void>;
    addChatLabel: (jid: string, labelId: string) => Promise<void>;
    removeChatLabel: (jid: string, labelId: string) => Promise<void>;
    addMessageLabel: (jid: string, messageId: string, labelId: string) => Promise<void>;
    removeMessageLabel: (jid: string, messageId: string, labelId: string) => Promise<void>;
    star: (jid: string, messages: {
        id: string;
        fromMe?: boolean;
        participant?: string | null;
    }[], star: boolean) => Promise<void>;
    addOrEditQuickReply: (quickReply: import("../Types/Bussines.js").QuickReplyAction) => Promise<void>;
    removeQuickReply: (timestamp: string) => Promise<void>;
    type: "md";
    ws: import("./Client/websocket.js").WebSocketClient;
    ev: import("../Types").BaileysEventEmitter & {
        process(handler: (events: Partial<import("../Types").BaileysEventMap>) => void | Promise<void>): () => void;
        buffer(): void;
        createBufferedFunction<A extends any[], T>(work: (...args: A) => Promise<T>): (...args: A) => Promise<T>;
        flush(): boolean;
        isBuffering(): boolean;
        destroy(): void;
    };
    authState: {
        creds: import("../Types").AuthenticationCreds;
        keys: import("../Types").SignalKeyStoreWithTransaction;
    };
    signalRepository: import("../Types").SignalRepositoryWithLIDStore;
    user: import("../Types").Contact | undefined;
    generateMessageTag: () => string;
    query: (node: BinaryNode, timeoutMs?: number) => Promise<any>;
    waitForMessage: <T>(msgId: string, timeoutMs?: number | undefined) => Promise<T | undefined>;
    waitForSocketOpen: () => Promise<void>;
    sendRawMessage: (data: Uint8Array | Buffer) => Promise<void>;
    sendNode: (frame: BinaryNode) => Promise<void>;
    logout: (msg?: string) => Promise<void>;
    end: (error: Error | undefined) => Promise<void>;
    registerSocketEndHandler: (handler: (error: Error | undefined) => void | Promise<void>) => void;
    onUnexpectedError: (err: Error | Boom, msg: string) => void;
    uploadPreKeys: (count?: number) => Promise<void>;
    uploadPreKeysToServerIfRequired: () => Promise<void>;
    digestKeyBundle: () => Promise<void>;
    rotateSignedPreKey: () => Promise<void>;
    requestPairingCode: (phoneNumber: string, customPairingCode?: string) => Promise<string>;
    updateServerTimeOffset: ({ attrs }: BinaryNode) => void;
    sendUnifiedSession: () => Promise<void>;
    wamBuffer: import("../index.js").BinaryInfo;
    waitForConnectionUpdate: (check: (u: Partial<import("../Types").ConnectionState>) => Promise<boolean | undefined>, timeoutMs?: number) => Promise<void>;
    sendWAMBuffer: (wamBuffer: Buffer) => Promise<any>;
    executeUSyncQuery: (usyncQuery: USyncQuery) => Promise<import("../WAUSync").USyncQueryResult | undefined>;
    onWhatsApp: (...phoneNumber: string[]) => Promise<{
        jid: string;
        exists: boolean;
        lid?: string;
    }[]>;
    fetchAccountReachoutTimelock: () => Promise<import("../Types").ReachoutTimelockState>;
    fetchNewChatMessageCap: () => Promise<import("../Types").NewChatMessageCapInfo>;
    offlineResume: {
        attachQueue(q: {
            pendingCount: number;
            receivedCount: number;
            processedCount: number;
            failedCount: number;
            isIdle: () => boolean;
            waitForIdle: () => Promise<void>;
            onStanzaProcessed?: (fn: () => void) => () => void;
        }): void;
        begin(): void;
        handlePreview(count: number | string | undefined): void;
        noteReceived(): void;
        handleTerminal(count: number | string | undefined): void;
        isActive(): boolean;
        isFinalized(): boolean;
        metrics: () => import("../Utils").OfflineResumeMetrics;
        dispose(): void;
    };
};
//# sourceMappingURL=messages-send.d.ts.map