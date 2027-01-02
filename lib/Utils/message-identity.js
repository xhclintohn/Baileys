import { jidNormalizedUser } from '../WABinary/index.js';
export const stringifyMessageIdentity = (key) => JSON.stringify([
    jidNormalizedUser(key.remoteJid ?? undefined),
    key.id ?? '',
    key.fromMe ? 1 : 0,
    jidNormalizedUser(key.participant ?? undefined)
]);
//# sourceMappingURL=message-identity.js.map