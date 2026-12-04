import type { NotificationView, OutboundMessage, PlatformAction, ReplyManagementView } from "../../core/types.js";
import type { PlatformAdapter } from "../../core/ports.js";
export declare function renderNotificationCard(view: NotificationView): OutboundMessage;
export declare function renderApprovalCard(view: Parameters<PlatformAdapter["renderApproval"]>[0]): OutboundMessage;
export declare function renderReplyManagementCard(view: ReplyManagementView): OutboundMessage;
export declare function renderCancelConfirmCard(input: {
    taskId: string;
    planHash: string;
    draft?: string;
}): OutboundMessage;
export declare function renderPermissionCard(view: Parameters<NonNullable<PlatformAdapter["renderPermissionRequest"]>>[0]): OutboundMessage;
export declare function parseCardAction(raw: any): PlatformAction | undefined;
