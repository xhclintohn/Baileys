// The upload handle belongs to the publish stanza and has no protobuf field.
// Key it by the media payload, which survives protobuf message wrapper creation.
export const newsletterMediaHandles = new WeakMap();
const uploadPaths = (payload) => ({
    directPath: 'directPath' in payload ? payload.directPath : undefined,
    url: 'url' in payload ? payload.url : undefined
});
export const registerNewsletterMediaHandle = (payload, handle) => {
    newsletterMediaHandles.set(payload, { handle, ...uploadPaths(payload) });
};
/** True when `payload` still points at the upload recorded in `entry`. */
export const isSameNewsletterUpload = (entry, payload) => {
    const { directPath, url } = uploadPaths(payload);
    // Both paths must match, so a path added or changed after the upload also drops the handle.
    return (!!(entry.directPath || entry.url) &&
        (entry.directPath ?? undefined) === (directPath ?? undefined) &&
        (entry.url ?? undefined) === (url ?? undefined));
};
//# sourceMappingURL=newsletter-media.js.map