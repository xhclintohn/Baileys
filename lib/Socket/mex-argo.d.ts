export type MexArgoError = {
    message: string;
    location: {
        line: number;
        column: number;
    }[] | null;
    path: number[] | null;
    extensions: unknown;
};
export type MexArgoResult = {
    data: unknown;
    errors: MexArgoError[];
    flags: number;
    selfDescribing: boolean;
    trailing: number;
    errorSectionError?: string;
};
type WireSchema = {
    type: 'NULLABLE';
    of: WireSchema;
} | {
    type: 'RECORD';
    fields: {
        name: string;
        of: WireSchema;
        omittable: boolean;
    }[];
} | {
    type: 'ARRAY';
    of: WireSchema;
} | {
    type: 'BLOCK';
    of: {
        type: 'STRING' | 'BYTES' | 'VARINT' | 'FLOAT64';
    };
    key: string;
    dedupe: boolean;
} | {
    type: 'STRING';
} | {
    type: 'VARINT';
} | {
    type: 'BOOLEAN';
} | {
    type: 'PATH';
} | {
    type: 'DESC';
};
export declare function decodeMexArgo(content: Buffer | Uint8Array | ArrayBuffer, queryId?: string): MexArgoResult;
export declare function formatArgoErrors(errors: MexArgoError[]): string;
export declare function isBinaryArgoPayload(content: unknown): boolean;
export declare const MEX_WIRE_SCHEMAS: Record<string, WireSchema>;
export declare function decodeMexArgoWithWire(content: Buffer | Uint8Array | ArrayBuffer, wire: WireSchema): MexArgoResult;
export {};
//# sourceMappingURL=mex-argo.d.ts.map