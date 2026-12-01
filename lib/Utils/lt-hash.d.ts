declare class LTHashAntiTampering {
    salt: string;
    constructor(salt?: string);
    add(hash: Buffer | Uint8Array, items: Uint8Array[]): Uint8Array<ArrayBufferLike> | Buffer<ArrayBufferLike>;
    subtract(hash: Buffer | Uint8Array, items: Uint8Array[]): Uint8Array<ArrayBufferLike> | Buffer<ArrayBufferLike>;
    subtractThenAdd(hash: Buffer | Uint8Array, subItems: Uint8Array[], addItems: Uint8Array[]): Uint8Array<ArrayBufferLike> | Buffer<ArrayBufferLike>;
    _addSingle(hash: Buffer | Uint8Array, item: Uint8Array): Buffer<ArrayBuffer>;
    _subtractSingle(hash: Buffer | Uint8Array, item: Uint8Array): Buffer<ArrayBuffer>;
    performPointwiseWithOverflow(hash: Buffer | Uint8Array, other: Buffer | Uint8Array, op: (a: number, b: number) => number): Buffer<ArrayBuffer>;
}
export declare const LT_HASH_ANTI_TAMPERING: LTHashAntiTampering;
export {};
//# sourceMappingURL=lt-hash.d.ts.map