import type { Logger } from "../../core/logger.js";
import type { LarkClientLike } from "./adapter.js";
export interface FeishuDocumentReaderOptions {
    client: LarkClientLike;
    logger: Logger;
}
export declare class FeishuDocumentReader {
    private readonly options;
    constructor(options: FeishuDocumentReaderOptions);
    fetchDocumentText(url: string): Promise<{
        title?: string;
        text: string;
        url: string;
    } | undefined>;
    private readSpreadsheet;
    private readDocx;
    private readLegacyDoc;
}
