import { proto } from '../../WAProto/index.js';
export declare const messageAssociationTypes: {
    /** A child with an unspecified relationship. WhatsApp Web receives this type only. */
    UNKNOWN: proto.MessageAssociation.AssociationType;
    /** An image or video belonging to an album. WhatsApp Web sends this type. */
    MEDIA_ALBUM: proto.MessageAssociation.AssociationType;
    /** A plugin message linked to a bot message. WhatsApp Web sends this type. */
    BOT_PLUGIN: proto.MessageAssociation.AssociationType;
    /** A cover image for an event. This type is absent from WhatsApp Web's client association enum. */
    EVENT_COVER_IMAGE: proto.MessageAssociation.AssociationType;
    /** A poll linked to a status. This type is absent from WhatsApp Web's client association enum. */
    STATUS_POLL: proto.MessageAssociation.AssociationType;
    /** An HD copy of a video. WhatsApp Web receives this type only. */
    HD_VIDEO_DUAL_UPLOAD: proto.MessageAssociation.AssociationType;
    /** An external reshare linked to a status. This type is absent from WhatsApp Web's client association enum. */
    STATUS_EXTERNAL_RESHARE: proto.MessageAssociation.AssociationType;
    /** An image for a poll option. Use the option name as its caption. */
    MEDIA_POLL: proto.MessageAssociation.AssociationType;
    /** An Add Yours prompt linked to a status. This type is absent from WhatsApp Web's client association enum. */
    STATUS_ADD_YOURS: proto.MessageAssociation.AssociationType;
    /** A notification linked to a status. This type is absent from WhatsApp Web's client association enum. */
    STATUS_NOTIFICATION: proto.MessageAssociation.AssociationType;
    /** An HD copy of an image. WhatsApp Web sends this type. */
    HD_IMAGE_DUAL_UPLOAD: proto.MessageAssociation.AssociationType;
    /** A sticker annotating or reacting to a message. WhatsApp Web receives this type only. */
    STICKER_ANNOTATION: proto.MessageAssociation.AssociationType;
    /** The motion component of a photo. This type is absent from WhatsApp Web's client association enum. */
    MOTION_PHOTO: proto.MessageAssociation.AssociationType;
    /** A link action tied to a status. This type is absent from WhatsApp Web's client association enum. */
    STATUS_LINK_ACTION: proto.MessageAssociation.AssociationType;
    /** A message linked to the parent for viewing all replies. This type is absent from WhatsApp Web's client association enum. */
    VIEW_ALL_REPLIES: proto.MessageAssociation.AssociationType;
    /** An AI Imagine Add Yours prompt linked to a status. This type is absent from WhatsApp Web's client association enum. */
    STATUS_ADD_YOURS_AI_IMAGINE: proto.MessageAssociation.AssociationType;
    /** A question linked to a status. This type is absent from WhatsApp Web's client association enum. */
    STATUS_QUESTION: proto.MessageAssociation.AssociationType;
    /** A Diwali Add Yours prompt linked to a status. This type is absent from WhatsApp Web's client association enum. */
    STATUS_ADD_YOURS_DIWALI: proto.MessageAssociation.AssociationType;
    /** A reaction to a status. This type is absent from WhatsApp Web's client association enum. */
    STATUS_REACTION: proto.MessageAssociation.AssociationType;
    /** An HEVC-encoded copy of a video. WhatsApp Web receives this type only. */
    HEVC_VIDEO_DUAL_UPLOAD: proto.MessageAssociation.AssociationType;
    /** A new option for an existing poll. WhatsApp Web receives this type only. */
    POLL_ADD_OPTION: number;
    /** An AV1-encoded copy of a video. WhatsApp Web receives this type only. */
    AV1_VIDEO_DUAL_UPLOAD: number;
    /** An HD copy of a video prepared for streaming. WhatsApp Web recognizes the name on receive. */
    STREAMED_HD_VIDEO_DUAL_UPLOAD: number;
    /** The original-quality copy of a video. WhatsApp Web receives this type only. */
    ORIGINAL_VIDEO_DUAL_UPLOAD: number;
    /** The original-quality copy of an image. WhatsApp Web receives this type only. */
    ORIGINAL_IMAGE_DUAL_UPLOAD: number;
    /** An HEVC copy of a video prepared for streaming. WhatsApp Web recognizes the name on receive. */
    STREAMED_HEVC_VIDEO_DUAL_UPLOAD: number;
};
/**
 * WhatsApp association names. `HD` is a shortcut for an HD image or video copy.
 */
export type WAMessageAssociationType = keyof typeof messageAssociationTypes | 'HD';
//# sourceMappingURL=MessageAssociation.d.ts.map