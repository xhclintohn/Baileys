export type NewsletterMediaHandle = {
    handle: string;
    directPath?: string | null;
    url?: string | null;
};
export declare const newsletterMediaHandles: WeakMap<object, NewsletterMediaHandle>;
export declare const registerNewsletterMediaHandle: (payload: object, handle: string) => void;
/** True when `payload` still points at the upload recorded in `entry`. */
export declare const isSameNewsletterUpload: (entry: NewsletterMediaHandle, payload: object) => boolean;
//# sourceMappingURL=newsletter-media.d.ts.map