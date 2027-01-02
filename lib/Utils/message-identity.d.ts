export type MessageIdentity = {
    remoteJid?: string | null;
    id?: string | null;
    fromMe?: boolean | null;
    participant?: string | null;
};
export declare const stringifyMessageIdentity: (key: MessageIdentity) => string;
//# sourceMappingURL=message-identity.d.ts.map