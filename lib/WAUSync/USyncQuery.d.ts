import type { USyncQueryProtocol } from '../Types/USync.js';
import { type BinaryNode } from '../WABinary/index.js';
import { USyncUser } from './USyncUser.js';
export type USyncQueryResultList = {
    [protocol: string]: unknown;
    id: string;
    pn?: string;
};
export type USyncProtocolError = {
    code: number;
    text?: string;
    backoff?: number;
};
export type USyncQueryError = {
    id?: string;
    protocol?: string;
    code?: number;
    text?: string;
    backoff?: number;
};
export type USyncQueryResult = {
    list: USyncQueryResultList[];
    sideList: USyncQueryResultList[];
    errors: USyncQueryError[];
    refresh?: {
        [protocol: string]: number;
    };
};
export declare class USyncQuery {
    protocols: USyncQueryProtocol[];
    users: USyncUser[];
    context: string;
    mode: string;
    constructor();
    withMode(mode: string): this;
    withContext(context: string): this;
    withUser(user: USyncUser): this;
    parseUSyncQueryResult(result: BinaryNode | undefined): USyncQueryResult | undefined;
    withDeviceProtocol(): this;
    withContactProtocol(addressingMode?: 'pn' | 'lid'): this;
    withStatusProtocol(): this;
    withDisappearingModeProtocol(): this;
    withBotProfileProtocol(): this;
    withLIDProtocol(): this;
    withUsernameProtocol(): this;
    withPictureProtocol(type?: 'image' | 'preview'): this;
    withTextStatusProtocol(): this;
}
//# sourceMappingURL=USyncQuery.d.ts.map