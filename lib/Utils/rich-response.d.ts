import type { proto } from '../../WAProto/index.js';
export type MarkdownTableOptions = {
    title?: string;
};
export declare const parseMarkdownTables: (markdown: string, options?: MarkdownTableOptions) => proto.IAIRichResponseSubMessage[];
export declare const markdownToAIRichResponse: (markdown: string, options?: MarkdownTableOptions) => proto.IAIRichResponseMessage;
//# sourceMappingURL=rich-response.d.ts.map