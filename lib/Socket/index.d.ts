import type { UserFacingSocketConfig } from '../Types/index.js';
declare const makeWASocket: (config: UserFacingSocketConfig) => {
    fetchIntegrators: () => Promise<{
        id: number;
        name: string;
        status: "active" | "onboarding" | "removed";
        icon: string | undefined;
        identifierType: "email" | "pn" | "username";
        optedIn: boolean;
        features: {
            groupMessaging: boolean;
        };
    }[]>;
    acceptInteropTOS: () => Promise<void>;
    optInIntegrators: (integratorIds?: number[]) => Promise<void>;
    optOutIntegrators: (integratorIds?: number[]) => Promise<void>;
    resolveInteropUser: (externalId: string, integratorId: number) => Promise<{
        externalId: string;
        integratorId: number;
        error: {
            code: number;
            text: string;
        };
        jid?: undefined;
        normalizedExternalId?: undefined;
    } | {
        jid: string;
        externalId: string;
        normalizedExternalId: string;
        integratorId: number;
        error?: undefined;
    } | null>;
    resolveInteropUsers: (users: {
        externalId: string;
        integratorId: number;
    }[]) => Promise<({
        externalId: string;
        integratorId: number;
        error: {
            code: number;
            text: string;
        };
        jid?: undefined;
        normalizedExternalId?: undefined;
    } | {
        jid: string;
        externalId: string;
        normalizedExternalId: string;
        integratorId: number;
        error?: undefined;
    })[]>;
    getReachabilitySettings: () => Promise<{
        enabled: string | undefined;
        users: {
            externalId: string;
            integratorId: number;
            jid: string;
        }[];
    } | null>;
    setReachabilitySettings: (users: {
        externalId: string;
        integratorId: number;
    }[], enabled?: string) => Promise<void>;
    blockInteropUser: (jid: string) => Promise<void>;
    unblockInteropUser: (jid: string) => Promise<void>;
    reportInteropSpam: (jid: string, spamFlow?: string) => Promise<void>;
    trustInteropContact: (jid: string) => Promise<void>;
    initInterop: () => Promise<{
        id: number;
        name: string;
        status: "active" | "onboarding" | "removed";
        icon: string | undefined;
        identifierType: "email" | "pn" | "username";
        optedIn: boolean;
        features: {
            groupMessaging: boolean;
        };
    }[]>;
    INTEGRATOR_BIRDYCHAT: number;
    INTEGRATOR_HAIKET: number;
    aiGroupMetadata: (jid: string) => Promise<import("..").GroupMetadata>;
    aiGroupCreate: (subject: string, participants?: string[], options?: Record<string, any>) => Promise<import("..").GroupMetadata>;
    aiGroupAddBot: (jid: string, botUser?: string) => Promise<{
        status: string;
        jid: string | undefined;
    }[]>;
    aiGroupLeave: (id: string) => Promise<void>;
    aiGroupParticipantsUpdate: (jid: string, participants: string[], action: string) => Promise<{
        status: string;
        jid: string | undefined;
        content: import("..").BinaryNode;
    }[]>;
    aiGroupUpdateSubject: (jid: string, subject: string) => Promise<void>;
    aiGroupInviteCode: (jid: string) => Promise<string | undefined>;
    aiGroupRevokeInvite: (jid: string) => Promise<string | undefined>;
    aiGroupAcceptInvite: (code: string) => Promise<string | undefined>;
    aiGroupSettingUpdate: (jid: string, setting: string) => Promise<void>;
    aiGroupToggleEphemeral: (jid: string, ephemeralExpiration?: number) => Promise<void>;
    communityMetadata: (jid: string) => Promise<import("..").GroupMetadata>;
    communityCreate: (subject: string, body: string) => Promise<import("..").GroupMetadata | null>;
    communityCreateGroup: (subject: string, participants: string[], parentCommunityJid: string) => Promise<import("..").GroupMetadata | null>;
    communityLeave: (id: string) => Promise<void>;
    communityUpdateSubject: (jid: string, subject: string) => Promise<void>;
    communityLinkGroup: (groupJid: string, parentCommunityJid: string) => Promise<void>;
    communityUnlinkGroup: (groupJid: string, parentCommunityJid: string) => Promise<void>;
    communityFetchLinkedGroups: (jid: string) => Promise<{
        communityJid: string;
        isCommunity: boolean;
        linkedGroups: {
            id: string | undefined;
            subject: string;
            creation: number | undefined;
            owner: string | undefined;
            size: number | undefined;
        }[];
    }>;
    communityRequestParticipantsList: (jid: string) => Promise<{
        [key: string]: string;
    }[]>;
    communityRequestParticipantsUpdate: (jid: string, participants: string[], action: "approve" | "reject") => Promise<{
        status: string;
        jid: string | undefined;
    }[]>;
    communityParticipantsUpdate: (jid: string, participants: string[], action: import("..").ParticipantAction) => Promise<{
        status: string;
        jid: string | undefined;
        content: import("..").BinaryNode;
    }[]>;
    communityUpdateDescription: (jid: string, description?: string) => Promise<void>;
    communityInviteCode: (jid: string) => Promise<string | undefined>;
    communityRevokeInvite: (jid: string) => Promise<string | undefined>;
    communityAcceptInvite: (code: string) => Promise<string | undefined>;
    communityRevokeInviteV4: (communityJid: string, invitedJid: string) => Promise<boolean>;
    communityAcceptInviteV4: (key: string | import("..").WAMessageKey, inviteMessage: import("..").proto.Message.IGroupInviteMessage) => Promise<any>;
    communityGetInviteInfo: (code: string) => Promise<import("..").GroupMetadata>;
    communityToggleEphemeral: (jid: string, ephemeralExpiration: number) => Promise<void>;
    communitySettingUpdate: (jid: string, setting: "announcement" | "not_announcement" | "locked" | "unlocked") => Promise<void>;
    communityMemberAddMode: (jid: string, mode: "admin_add" | "all_member_add") => Promise<void>;
    communityJoinApprovalMode: (jid: string, mode: "on" | "off") => Promise<void>;
    communityFetchAllParticipating: () => Promise<{
        [_: string]: import("..").GroupMetadata;
    }>;
    logger: import("../Utils/logger").ILogger;
    getOrderDetails: (orderId: string, tokenBase64: string) => Promise<import("..").OrderDetails>;
    getCatalog: ({ jid, limit, cursor }: import("..").GetCatalogOptions) => Promise<{
        products: import("..").Product[];
        nextPageCursor: string | undefined;
    }>;
    getCollections: (jid?: string, limit?: number) => Promise<{
        collections: import("..").CatalogCollection[];
    }>;
    productCreate: (create: import("..").ProductCreate) => Promise<import("..").Product>;
    productDelete: (productIds: string[]) => Promise<{
        deleted: number;
    }>;
    productUpdate: (productId: string, update: import("..").ProductUpdate) => Promise<import("..").Product>;
    updateBussinesProfile: (args: import("../Types/Bussines").UpdateBussinesProfileProps) => Promise<any>;
    updateCoverPhoto: (photo: import("..").WAMediaUpload) => Promise<number>;
    removeCoverPhoto: (id: string) => Promise<any>;
    sendArticleCard: (jid: string, card: import("..").ArticleCardOptions) => Promise<import("..").WAMessage | undefined>;
    sendMessageAck: (node: import("..").BinaryNode, errorCode?: number) => Promise<void>;
    sendRetryRequest: (node: import("..").BinaryNode, forceIncludeKeys?: boolean) => Promise<void>;
    rejectCall: (callId: string, callFrom: string) => Promise<void>;
    acceptCall: (callId: string, callFrom: string) => Promise<void>;
    terminateCall: (callId: string, callFrom: string) => Promise<void>;
    fetchMessageHistory: (count: number, oldestMsgKey: import("..").WAMessageKey, oldestMsgTimestamp: number | import("long").default) => Promise<string>;
    requestPlaceholderResend: (messageKey: import("..").WAMessageKey, msgData?: Partial<import("..").WAMessage>) => Promise<string | undefined>;
    messageRetryManager: import("..").MessageRetryManager | null;
    issuePrivacyTokens: (jids: string[], timestamp?: number) => Promise<any>;
    assertSessions: (jids: string[], force?: boolean) => Promise<boolean>;
    relayMessage: (jid: string, message: import("..").proto.IMessage, { messageId: msgId, participant, additionalAttributes, additionalNodes, useUserDevicesCache, useCachedGroupMetadata, statusJidList, newsletterSubscriberOnly, newsletterMutation, newsletterMessage, isSecret, protected: protectedSend, me: meOnly }: import("..").MessageRelayOptions & {
        newsletterMutation?: "edit" | "revoke";
        newsletterMessage?: import("..").WAMessage;
    }) => Promise<string>;
    sendPollVote: (jid: string, pollCreationMessageKey: import("..").WAMessageKey, options: string | string[], pollInfo: {
        messageSecret: Uint8Array;
        creatorJid?: string;
    }) => Promise<import("..").WAMessage>;
    sendEventResponse: (jid: string, key: import("..").WAMessageKey, response: "going" | "notGoing" | "maybe", options?: {
        extraGuestCount?: number;
        messageSecret?: Uint8Array;
    }) => Promise<import("..").WAMessage>;
    pinMessage: (jid: string, key: import("..").WAMessageKey, duration?: 86400 | 604800 | 2592000) => Promise<import("..").WAMessage>;
    unpinMessage: (jid: string, key: import("..").WAMessageKey) => Promise<import("..").WAMessage>;
    sendReceipt: (jid: string, participant: string | undefined, messageIds: string[], type: import("..").MessageReceiptType) => Promise<void>;
    sendReceipts: (keys: import("..").WAMessageKey[], type: import("..").MessageReceiptType) => Promise<void>;
    readMessages: (keys: import("..").WAMessageKey[]) => Promise<void>;
    refreshMediaConn: (forceGet?: boolean) => Promise<import("..").MediaConnInfo>;
    waUploadToServer: import("..").WAMediaUploadFunction;
    fetchPrivacySettings: (force?: boolean) => Promise<{
        [_: string]: string;
    }>;
    sendPeerDataOperationMessage: (pdoMessage: import("..").proto.Message.IPeerDataOperationRequestMessage) => Promise<string>;
    sendPeerMessage: (protocolMessage: import("..").proto.IMessage["protocolMessage"]) => Promise<string>;
    requestAppStateSyncKey: (keyIds: string[]) => Promise<string>;
    createParticipantNodes: (recipientJids: string[], message: import("..").proto.IMessage, extraAttrs?: import("..").BinaryNode["attrs"], dsmMessage?: import("..").proto.IMessage) => Promise<{
        nodes: import("..").BinaryNode[];
        shouldIncludeDeviceIdentity: boolean;
    }>;
    getUSyncDevices: (jids: string[], useCache: boolean, ignoreZeroDevices: boolean) => Promise<(import("..").JidWithDevice & {
        jid: string;
    })[]>;
    updateMemberLabel: (jid: string, memberLabel: string) => Promise<string>;
    setChatTheme: (jid: string, theme: string | import("..").proto.Message.IChatThemeSetting, options?: import("..").MessageRelayOptions) => Promise<string>;
    setChatThemeColor: (jid: string, colorOptions?: import("..").ChatThemeColorOptions, options?: import("..").MessageRelayOptions) => Promise<string>;
    clearChatTheme: (jid: string, options?: import("..").MessageRelayOptions) => Promise<string>;
    setChatWallpaper: (jid: string, image: Buffer | {
        url: string;
    } | import("..").proto.Message.IChatCustomImageWallpaper, options?: import("..").ChatWallpaperOptions & import("..").MessageRelayOptions) => Promise<string>;
    toxicHandler: import("./groupStatus").ToxicHandler;
    userDevicesCache: import("..").PossiblyExtendedCacheStore | import("@cacheable/node-cache").NodeCache<import("..").FullJid[]>;
    devicesMutex: {
        mutex<T>(code: () => Promise<T> | T): Promise<T>;
    };
    sendStatusMention: (content: Record<string, any>, jids?: string[]) => Promise<import("..").WAMessage>;
    sendGroupStatus: (jid: string, content: import("..").AnyMessageContent, options?: import("./groupStatus").GroupStatusOptions) => Promise<import("..").WAMessage>;
    sendGroupMusicStatus: (jid: string, content: import("./groupStatus").GroupMusicStatusContent, options?: import("./groupStatus").GroupStatusOptions) => Promise<import("..").WAMessage>;
    deleteGroupStatus: (jid: string, key: {
        id: string;
        participant?: string;
        fromMe?: boolean;
    }) => Promise<void>;
    getPNForLID: (lid: string) => Promise<string | null>;
    getPNsForLIDs: (lids: string[]) => Promise<import("..").LIDMapping[] | null>;
    getLIDForPN: (pn: string) => Promise<string | null>;
    getLIDsForPNs: (pns: string[]) => Promise<import("..").LIDMapping[] | null>;
    deleteMessage: (jid: string, key: import("..").WAMessageKey) => Promise<import("..").WAMessage>;
    requestPayment: (jid: string, options: import("..").RequestPaymentOptions) => Promise<import("..").PaymentResult>;
    sendPayment: (jid: string, options: import("..").SendPaymentOptions) => Promise<import("..").PaymentResult>;
    declinePaymentRequest: (jid: string, key: import("..").WAMessageKey) => Promise<import("..").PaymentResult>;
    cancelPaymentRequest: (jid: string, key: import("..").WAMessageKey) => Promise<import("..").PaymentResult>;
    sendPaymentInvite: (jid: string, options?: import("..").PaymentInviteOptions) => Promise<import("..").PaymentResult>;
    sendStickerPack: (jid: string, pack: import("..").StickerPack) => Promise<import("..").StickerPackResult>;
    reportSpam: {
        (jid: string, options?: import("..").SpamReportOptions): ReturnType<typeof import("./report").reportTarget>;
        (messages: import("..").WAMessage[], options?: import("..").SpamReportOptions): ReturnType<typeof import("./report").reportSpam>;
    };
    reportTarget: (jid: string, options?: import("..").SpamReportOptions) => Promise<import("..").SpamReportTargetResult>;
    reportContact: (jid: string, messages: import("..").WAMessage[], options?: import("..").SpamReportOptions) => Promise<import("..").SpamReportResult[]>;
    reportGroup: (jid: string, messages: import("..").WAMessage[], options?: import("..").SpamReportOptions) => Promise<import("..").SpamReportResult[]>;
    reportStatus: (jid: string, messages: import("..").WAMessage[], options?: import("..").SpamReportOptions) => Promise<import("..").SpamReportResult[]>;
    reportNewsletter: (jid: string, messages: import("..").WAMessage[], options?: import("..").SpamReportOptions) => Promise<import("..").SpamReportResult[]>;
    reportChannelStatus: (jid: string, messages: import("..").WAMessage[], options?: import("..").SpamReportOptions) => Promise<import("..").SpamReportResult[]>;
    reportEvent: (jid: string, messages: import("..").WAMessage[], options?: import("..").SpamReportOptions) => Promise<import("..").SpamReportResult[]>;
    reportAndBlock: (jid: string, messages: import("..").WAMessage[], options?: import("..").SpamReportOptions) => Promise<import("..").SpamReportResult[]>;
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
    sendChannelStatus: (jid: string, content: import("..").AnyMessageContent, options?: import("./channelStatus").ChannelStatusOptions) => Promise<import("./channelStatus").ChannelStatusSent>;
    updateMediaMessage: (message: import("..").WAMessage) => Promise<import("..").WAMessage>;
    sendRichHtml: (jid: string, content: string | Record<string, any>, options?: import("..").MiscMessageGenerationOptions) => Promise<import("..").WAMessage>;
    sendRichHtmlMessage: (jid: string, content: string | Record<string, any>, options?: import("..").MiscMessageGenerationOptions) => Promise<import("..").WAMessage>;
    sendMessage: (jid: string, content: import("..").AnyMessageContent, options?: import("..").MiscMessageGenerationOptions) => Promise<import("..").WAMessage | undefined>;
    sendMetaAI: (text: string, opts?: any) => Promise<string>;
    sendInteractive: (jid: string, text: string, options?: {
        title?: string;
        subtitle?: string;
        footer?: string;
        buttonName?: string;
        quoted?: import("..").WAMessage;
    }) => Promise<string>;
    inappsignup: (jid: string, text: string, options?: {
        title?: string;
        subtitle?: string;
        footer?: string;
        buttonName?: string;
        quoted?: import("..").WAMessage;
    }) => Promise<string>;
    inapp_signup: (jid: string, text: string, options?: {
        title?: string;
        subtitle?: string;
        footer?: string;
        buttonName?: string;
        quoted?: import("..").WAMessage;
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
        contextInfo?: import("..").proto.IContextInfo;
    }) => Promise<import("..").WAMessage>;
    sendHtml: (jid: string, html?: string) => Promise<import("..").WAMessage>;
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
    fetchContactUsernames: (...jids: string[]) => Promise<import("..").USyncQueryResultList[]>;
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
    newsletterCreate: (name: string, description?: string) => Promise<import("..").NewsletterMetadata>;
    newsletterUpdate: (jid: string, updates: import("..").NewsletterUpdate) => Promise<unknown>;
    newsletterSubscribers: (jid: string) => Promise<{
        subscribers: number;
    }>;
    newsletterMetadata: (type: "invite" | "jid", key: string) => Promise<import("..").NewsletterMetadata | null>;
    newsletterFollow: (jid: string) => Promise<unknown>;
    newsletterUnfollow: (jid: string) => Promise<unknown>;
    newsletterMute: (jid: string) => Promise<unknown>;
    newsletterUnmute: (jid: string) => Promise<unknown>;
    newsletterUpdateName: (jid: string, name: string) => Promise<unknown>;
    newsletterUpdateDescription: (jid: string, description: string) => Promise<unknown>;
    newsletterUpdatePicture: (jid: string, content: import("..").WAMediaUpload) => Promise<unknown>;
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
    groupMetadata: (jid: string) => Promise<import("..").GroupMetadata>;
    groupCreate: (subject: string, participants: string[]) => Promise<import("..").GroupMetadata>;
    groupLeave: (id: string) => Promise<void>;
    groupUpdateSubject: (jid: string, subject: string) => Promise<void>;
    groupRequestParticipantsList: (jid: string) => Promise<{
        [key: string]: string;
    }[]>;
    groupRequestParticipantsUpdate: (jid: string, participants: string[], action: "approve" | "reject") => Promise<{
        status: string;
        jid: string | undefined;
    }[]>;
    groupParticipantsUpdate: (jid: string, participants: string[], action: import("..").ParticipantAction) => Promise<{
        status: string;
        jid: string | undefined;
        content: import("..").BinaryNode;
    }[]>;
    groupUpdateDescription: (jid: string, description?: string) => Promise<void>;
    groupInviteCode: (jid: string) => Promise<string | undefined>;
    groupRevokeInvite: (jid: string) => Promise<string | undefined>;
    groupAcceptInvite: (code: string) => Promise<string | undefined>;
    groupRevokeInviteV4: (groupJid: string, invitedJid: string) => Promise<boolean>;
    groupAcceptInviteV4: (key: string | import("..").WAMessageKey, inviteMessage: import("..").proto.Message.IGroupInviteMessage) => Promise<any>;
    groupGetInviteInfo: (code: string) => Promise<import("..").GroupMetadata>;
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
        [_: string]: import("..").GroupMetadata;
    }>;
    serverProps: {
        privacyTokenOn1to1: boolean;
        profilePicPrivacyToken: boolean;
        lidTrustedTokenIssueToLid: boolean;
    };
    createCallLink: (type: "audio" | "video", event?: {
        startTime: number;
    }, timeoutMs?: number) => Promise<string | undefined>;
    getBotListV2: () => Promise<import("..").BotListInfo[]>;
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
    upsertMessage: (msg: import("..").WAMessage, type: import("..").MessageUpsertType) => Promise<void>;
    appPatch: (patchCreate: import("..").WAPatchCreate) => Promise<void>;
    sendPresenceUpdate: (type: import("..").WAPresence, toJid?: string) => Promise<void>;
    presenceSubscribe: (toJid: string) => Promise<void>;
    profilePictureUrl: (jid: string, type?: "preview" | "image", timeoutMs?: number) => Promise<string | undefined>;
    fetchBlocklist: () => Promise<(string | undefined)[]>;
    fetchStatus: (...jids: string[]) => Promise<import("..").USyncQueryResultList[] | undefined>;
    fetchDisappearingDuration: (...jids: string[]) => Promise<import("..").USyncQueryResultList[] | undefined>;
    isBlocked: (jid: string) => Promise<boolean | null>;
    updateProfilePicture: (jid: string, content: import("..").WAMediaUpload, options?: import("..").ProfilePictureOptions) => Promise<void>;
    removeProfilePicture: (jid: string) => Promise<void>;
    updateProfileStatus: (status: string) => Promise<void>;
    updateProfileName: (name: string) => Promise<void>;
    updateBlockStatus: (jid: string, action: "block" | "unblock") => Promise<void>;
    updateDisableLinkPreviewsPrivacy: (isPreviewsDisabled: boolean) => Promise<void>;
    updateCallPrivacy: (value: import("..").WAPrivacyCallValue) => Promise<void>;
    updateMessagesPrivacy: (value: import("..").WAPrivacyMessagesValue) => Promise<void>;
    updateLastSeenPrivacy: (value: import("..").WAPrivacyValue) => Promise<void>;
    updateOnlinePrivacy: (value: import("..").WAPrivacyOnlineValue) => Promise<void>;
    updateProfilePicturePrivacy: (value: import("..").WAPrivacyValue) => Promise<void>;
    updateStatusPrivacy: (value: import("..").WAPrivacyValue) => Promise<void>;
    updateReadReceiptsPrivacy: (value: import("..").WAReadReceiptsValue) => Promise<void>;
    updateGroupsAddPrivacy: (value: import("..").WAPrivacyGroupAddValue) => Promise<void>;
    updateDefaultDisappearingMode: (duration: number) => Promise<void>;
    getBusinessProfile: (jid: string) => Promise<import("..").WABusinessProfile | void>;
    resyncAppState: (collections: readonly ("critical_unblock_low" | "regular_high" | "regular_low" | "critical_block" | "regular")[], isInitialSync: boolean) => Promise<void>;
    chatModify: (mod: import("..").ChatModification, jid: string) => Promise<void>;
    archiveChat: (jid: string, archive: boolean, lastMessages: any[]) => Promise<void>;
    clearChat: (jid: string, lastMessages: any[], options?: {
        deleteStarred?: boolean;
    }) => Promise<void>;
    deleteMessageForMe: (jid: string, key: import("..").WAMessageKey, timestamp: number, deleteMedia?: boolean) => Promise<void>;
    deleteChat: (jid: string, lastMessages: any[]) => Promise<void>;
    pinChat: (jid: string, pin: boolean) => Promise<void>;
    muteChat: (jid: string, mute: number | null) => Promise<void>;
    markChatRead: (jid: string, markRead: boolean, lastMessages: any[]) => Promise<void>;
    cleanDirtyBits: (type: "account_sync" | "groups", fromTimestamp?: number | string) => Promise<void>;
    addOrEditContact: (jid: string, contact: import("..").proto.SyncActionValue.IContactAction) => Promise<void>;
    removeContact: (jid: string) => Promise<void>;
    addLabel: (jid: string, labels: import("../Types/Label").LabelActionBody) => Promise<void>;
    addChatLabel: (jid: string, labelId: string) => Promise<void>;
    removeChatLabel: (jid: string, labelId: string) => Promise<void>;
    addMessageLabel: (jid: string, messageId: string, labelId: string) => Promise<void>;
    removeMessageLabel: (jid: string, messageId: string, labelId: string) => Promise<void>;
    star: (jid: string, messages: {
        id: string;
        fromMe?: boolean;
        participant?: string | null;
    }[], star: boolean) => Promise<void>;
    addOrEditQuickReply: (quickReply: import("../Types/Bussines").QuickReplyAction) => Promise<void>;
    removeQuickReply: (timestamp: string) => Promise<void>;
    type: "md";
    ws: import("./Client").WebSocketClient;
    ev: import("..").BaileysEventEmitter & {
        process(handler: (events: Partial<import("..").BaileysEventMap>) => void | Promise<void>): () => void;
        buffer(): void;
        createBufferedFunction<A extends any[], T>(work: (...args: A) => Promise<T>): (...args: A) => Promise<T>;
        flush(): boolean;
        isBuffering(): boolean;
        destroy(): void;
    };
    authState: {
        creds: import("..").AuthenticationCreds;
        keys: import("..").SignalKeyStoreWithTransaction;
    };
    signalRepository: import("..").SignalRepositoryWithLIDStore;
    user: import("..").Contact | undefined;
    generateMessageTag: () => string;
    query: (node: import("..").BinaryNode, timeoutMs?: number) => Promise<any>;
    waitForMessage: <T>(msgId: string, timeoutMs?: number | undefined) => Promise<T | undefined>;
    waitForSocketOpen: () => Promise<void>;
    sendRawMessage: (data: Uint8Array | Buffer) => Promise<void>;
    sendNode: (frame: import("..").BinaryNode) => Promise<void>;
    logout: (msg?: string) => Promise<void>;
    end: (error: Error | undefined) => Promise<void>;
    registerSocketEndHandler: (handler: (error: Error | undefined) => void | Promise<void>) => void;
    onUnexpectedError: (err: Error | import("@hapi/boom").Boom, msg: string) => void;
    uploadPreKeys: (count?: number) => Promise<void>;
    uploadPreKeysToServerIfRequired: () => Promise<void>;
    digestKeyBundle: () => Promise<void>;
    rotateSignedPreKey: () => Promise<void>;
    requestPairingCode: (phoneNumber: string, customPairingCode?: string) => Promise<string>;
    updateServerTimeOffset: ({ attrs }: import("..").BinaryNode) => void;
    sendUnifiedSession: () => Promise<void>;
    wamBuffer: import("..").BinaryInfo;
    waitForConnectionUpdate: (check: (u: Partial<import("..").ConnectionState>) => Promise<boolean | undefined>, timeoutMs?: number) => Promise<void>;
    sendWAMBuffer: (wamBuffer: Buffer) => Promise<any>;
    executeUSyncQuery: (usyncQuery: import("..").USyncQuery) => Promise<import("..").USyncQueryResult | undefined>;
    onWhatsApp: (...phoneNumber: string[]) => Promise<{
        jid: string;
        exists: boolean;
        lid?: string;
    }[]>;
    fetchAccountReachoutTimelock: () => Promise<import("..").ReachoutTimelockState>;
    fetchNewChatMessageCap: () => Promise<import("..").NewChatMessageCapInfo>;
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
        metrics: () => import("..").OfflineResumeMetrics;
        dispose(): void;
    };
};
export default makeWASocket;
//# sourceMappingURL=index.d.ts.map