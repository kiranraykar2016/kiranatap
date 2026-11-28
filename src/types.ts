export type LanguageName = 'Hindi' | 'Kannada' | 'Tamil' | 'English';

export type WorkspaceTab = 'chat' | 'owner';

export type CatalogProductName = string;

export type InventoryUnitKind = 'weight' | 'volume' | 'count';

export interface InventoryItem {
  id: string;
  name: string;
  hindi: string;
  kannada: string;
  tamil: string;
  unit: string;
  packQuantity: number;
  packUnit: 'g' | 'ml' | 'unit';
  kind: InventoryUnitKind;
  priceRs: number;
  quantity: number;
}

/**
 * Strict customer-facing in-stock product projection for /shop.
 * Out-of-stock items are excluded on the server, and exact stock quantities
 * are NEVER included — only a boolean lowStock flag (< 5 units).
 */
export interface ShopCatalogItem {
  id: string;
  name: string;
  hindi: string;
  kannada: string;
  tamil: string;
  unit: string;
  packQuantity: number;
  packUnit: 'g' | 'ml' | 'unit';
  kind: InventoryUnitKind;
  priceRs: number;
  lowStock: boolean;
}

export interface ShopFaq {
  id: string;
  question: string;
  answer: string;
  category: string;
  active: boolean;
  updatedAt: string;
}

export type StockLogAction =
  | 'Product Added'
  | 'Product Edited'
  | 'Product Deleted'
  | 'Price Updated'
  | 'Stock Received'
  | 'CSV Import (Added)'
  | 'CSV Import (Updated)'
  | 'Order Approved';

/**
 * Admin-only stock audit log entry.
 * NEVER passed to customer views, customer API responses, or AI prompts.
 */
export interface StockLogEntry {
  id: string;
  itemId: string;
  itemName: string;
  unit: string;
  action: StockLogAction;
  oldQuantity: number;
  newQuantity: number;
  oldPriceRs?: number;
  newPriceRs?: number;
  timestamp: string;
  staffMember: string;
  note?: string;
}

export interface OrderLineItem {
  name: CatalogProductName;
  localizedName: string;
  quantity: number;
  unit: string;
  catalogPack: string;
  catalogPriceRs: number;
  unitConversionNote?: string;
  lineTotalRs: number;
  formattedLineTotal: string;
}

export interface OrderQuote {
  orderId: string;
  language: LanguageName;
  quoteHeading: string;
  items: OrderLineItem[];
  unknownItems: string[];
  outOfStockItems?: string[];
  totalRs: number;
  formattedTotal: string;
  totalLabel: string;
  waitingLocalized: string;
  waitingEnglish: string;
  unknownNoticeLocalized?: string;
  outOfStockNoticeLocalized?: string;
}

export interface ApprovedOrderSummary {
  orderId: string;
  items: OrderLineItem[];
  totalRs: number;
  formattedTotal: string;
  language: LanguageName;
}

/**
 * Strict customer-facing projection of an order.
 * Intentionally excludes all internal staff/admin fields (decidedBy, approvedBy, ownerNote, confirmationOriginal)
 * so staff details can never leak into customer chat, order review, or payment screens.
 */
export interface CustomerOrderView {
  id: string;
  language: LanguageName;
  items: OrderLineItem[];
  totalRs: number;
  formattedTotal: string;
  createdAt: string;
  status: PendingOrderStatus;
  paymentStatus?: 'unpaid' | 'paid';
  paidAt?: string;
  receiptId?: string;
  decidedAt?: string;
}

export interface PaidReceiptInfo {
  orderId: string;
  receiptId: string;
  formattedTotal: string;
  paidAt: string;
  language: LanguageName;
}

export type MessageSender = 'customer' | 'ai' | 'owner' | 'receipt' | 'error';

export interface ChatMessage {
  id: string;
  sender: MessageSender;
  text: string;
  timestamp: string;
  language?: LanguageName;
  status?: 'FOUND' | 'NOT_FOUND' | 'ORDER_QUOTE' | 'PARTIAL_ORDER';
  ticketId?: string;
  orderId?: string;
  quote?: OrderQuote;
  orderDecision?: 'approved' | 'edited_approved' | 'rejected';
  approvedOrder?: ApprovedOrderSummary;
  paidReceipt?: PaidReceiptInfo;
  errorTitle?: string;
  failedPrompt?: string;
  failedLanguage?: LanguageName;
  audioUrl?: string;
  audioDurationSec?: number;
  heard?: string;
  isTranscribing?: boolean;
}

export interface OwnerTicket {
  id: string;
  sessionId?: string;
  customerMessage: string;
  requestedItem: string;
  language: LanguageName;
  aiNotifiedMessageId: string;
  createdAt: string;
  status: 'pending' | 'replied';
  ownerReplyOriginal?: string;
  ownerReplyTranslated?: string;
  repliedAt?: string;
}

export type PendingOrderStatus = 'pending' | 'approved' | 'edited_approved' | 'rejected';

export interface PendingOrder {
  id: string;
  sessionId?: string;
  source: 'text' | 'voice';
  transcript: string;
  language: LanguageName;
  items: OrderLineItem[];
  unknownItems: string[];
  totalRs: number;
  formattedTotal: string;
  createdAt: string;
  status: PendingOrderStatus;
  paymentStatus?: 'unpaid' | 'paid';
  paidAt?: string;
  receiptId?: string;
  receiptTranslated?: string;
  decidedBy?: string;
  decidedAt?: string;
  ownerNote?: string;
  confirmationOriginal?: string;
  confirmationTranslated?: string;
}

export interface ApprovalLogEntry {
  id: string;
  orderId: string;
  action: 'Approved' | 'Edited & Approved' | 'Rejected';
  approvedBy: string;
  timestamp: string;
  language: LanguageName;
  itemsSummary: string;
  totalFormatted: string;
  unknownItems: string[];
  paymentStatus?: 'unpaid' | 'paid';
  paidAt?: string;
  note?: string;
}

export type StaffAccessRole = 'owner' | 'admin' | 'staff';

/**
 * Admin-only staff & owner access record stored in /admins/{accessKey} or /staff/{accessKey}.
 * NEVER exposed to customer views or AI prompts.
 */
export interface StaffAccessRecord {
  id: string;
  collectionName: 'admins' | 'staff';
  email: string;
  displayName: string;
  role: StaffAccessRole;
  addedByEmail?: string;
  addedByUid?: string;
  createdAtDisplay?: string;
}

export type AuditLogCategory = 'order' | 'inventory' | 'faq' | 'staff';

/**
 * Admin-only unified audit log entry stored in /audit_logs/{logId}.
 * NEVER exposed to customer views or AI prompts.
 */
export interface AuditLogEntry {
  id: string;
  category: AuditLogCategory;
  action: string;
  targetId: string;
  summary: string;
  staffMember: string;
  actorEmail?: string;
  timestamp: string;
}
