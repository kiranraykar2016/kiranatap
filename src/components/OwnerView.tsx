import { FormEvent, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ClipboardList,
  Clock,
  Edit3,
  FileText,
  HelpCircle,
  Loader2,
  LogOut,
  MessageSquare,
  Package,
  Plus,
  QrCode,
  RefreshCw,
  Send,
  Trash2,
  UserCheck,
  XCircle,
} from 'lucide-react';
import {
  CsvImportRowInput,
  OWNER_PROFILES,
  formatRsClient,
  formatStockQuantity,
  getStockStatus,
  previewLineTotalClient,
} from '../constants/shopData';
import type {
  ApprovalLogEntry,
  AuditLogEntry,
  CatalogProductName,
  InventoryItem,
  OwnerTicket,
  PendingOrder,
  ShopFaq,
  StockLogEntry,
} from '../types';
import { CounterQrModal } from './CounterQrModal';
import { FaqManager } from './FaqManager';
import { InventoryManager } from './InventoryManager';

export interface EditableOrderItem {
  name: CatalogProductName;
  quantity: number;
  unit: string;
}

interface OwnerViewProps {
  orders: PendingOrder[];
  tickets: OwnerTicket[];
  faqs: ShopFaq[];
  approvalLog: ApprovalLogEntry[];
  auditLog: AuditLogEntry[];
  inventory: InventoryItem[];
  stockLog: StockLogEntry[];
  activeOwnerName: string;
  onActiveOwnerNameChange: (name: string) => void;
  onOrderDecision: (params: {
    orderId: string;
    action: 'approve' | 'edit_approve' | 'reject';
    items: EditableOrderItem[];
    ownerNote: string;
  }) => Promise<boolean>;
  processingOrderId: string | null;
  orderErrors: Record<string, string>;
  onSubmitOwnerReply: (ticketId: string, replyText: string) => Promise<void>;
  translatingTicketId: string | null;
  ticketErrors: Record<string, string>;
  onAddProduct: (input: {
    name: string;
    hindi: string;
    kannada: string;
    tamil: string;
    unit: string;
    price: number;
    quantity: number;
  }) => Promise<{ ok: boolean; error?: string }>;
  onEditProduct: (
    itemId: string,
    input: {
      name: string;
      hindi: string;
      kannada: string;
      tamil: string;
      unit: string;
      price: number;
      quantity: number;
    }
  ) => Promise<{ ok: boolean; error?: string }>;
  onDeleteProduct: (itemId: string) => Promise<{ ok: boolean; error?: string }>;
  onUpdatePrice: (
    itemId: string,
    newPrice: number
  ) => Promise<{ ok: boolean; error?: string }>;
  onReceiveStock: (
    itemId: string,
    quantityAdded: number,
    note?: string
  ) => Promise<{ ok: boolean; error?: string }>;
  onImportCsv: (
    rows: CsvImportRowInput[]
  ) => Promise<{ ok: boolean; addedCount?: number; updatedCount?: number; error?: string }>;
  onAddFaq: (input: {
    question: string;
    answer: string;
    category: string;
    active: boolean;
  }) => Promise<{ ok: boolean; error?: string }>;
  onUpdateFaq: (
    id: string,
    input: {
      question?: string;
      answer?: string;
      category?: string;
      active?: boolean;
    }
  ) => Promise<{ ok: boolean; error?: string }>;
  onDeleteFaq: (id: string) => Promise<{ ok: boolean; error?: string }>;
  onRefreshLogs: () => Promise<void>;
  onSignOut: () => void;
  demoLimitReached?: boolean;
  onGoToShop: () => void;
}

type FilterMode = 'all' | 'pending' | 'completed';
type OwnerSection = 'orders' | 'inventory' | 'faqs' | 'logs';
type LogTabMode = 'audit' | 'stock' | 'approvals';

const WEIGHT_UNITS = ['g', 'kg', 'pack'];
const VOLUME_UNITS = ['ml', 'L', 'pack'];
const COUNT_UNITS = ['pack'];

function findInventoryItem(
  inventory: InventoryItem[],
  productName: string
): InventoryItem | undefined {
  const target = productName.trim().toLowerCase();
  return inventory.find((item) => item.name.toLowerCase() === target);
}

function getUnitsForProduct(
  inventory: InventoryItem[],
  product: CatalogProductName
): string[] {
  const item = findInventoryItem(inventory, product);
  if (!item) return WEIGHT_UNITS;
  if (item.kind === 'volume') return VOLUME_UNITS;
  if (item.kind === 'count') return COUNT_UNITS;
  return WEIGHT_UNITS;
}

function getDefaultUnitForProduct(
  inventory: InventoryItem[],
  product: CatalogProductName
): string {
  const item = findInventoryItem(inventory, product);
  if (!item) return 'kg';
  if (item.kind === 'volume') return item.packQuantity >= 1000 ? 'L' : 'ml';
  if (item.kind === 'weight') return item.packQuantity >= 1000 ? 'kg' : 'g';
  return 'pack';
}

function getDefaultQtyForProduct(
  inventory: InventoryItem[],
  product: CatalogProductName
): number {
  const item = findInventoryItem(inventory, product);
  if (!item) return 1;
  if (item.kind === 'volume') {
    return item.packQuantity >= 1000 ? Number((item.packQuantity / 1000).toFixed(2)) : item.packQuantity;
  }
  if (item.kind === 'weight') {
    return item.packQuantity >= 1000 ? Number((item.packQuantity / 1000).toFixed(2)) : item.packQuantity;
  }
  return 1;
}

function normalizeEditUnit(
  inventory: InventoryItem[],
  product: CatalogProductName,
  unit: string
): string {
  const cleaned = unit.trim();
  if (cleaned.startsWith('pack')) return 'pack';
  const allowed = getUnitsForProduct(inventory, product);
  if (allowed.includes(cleaned)) return cleaned;
  return getDefaultUnitForProduct(inventory, product);
}

export function OwnerView({
  orders,
  tickets,
  faqs,
  approvalLog,
  auditLog,
  inventory,
  stockLog,
  activeOwnerName,
  onActiveOwnerNameChange,
  onOrderDecision,
  processingOrderId,
  orderErrors,
  onSubmitOwnerReply,
  translatingTicketId,
  ticketErrors,
  onAddProduct,
  onEditProduct,
  onDeleteProduct,
  onUpdatePrice,
  onReceiveStock,
  onImportCsv,
  onAddFaq,
  onUpdateFaq,
  onDeleteFaq,
  onRefreshLogs,
  onSignOut,
  demoLimitReached = false,
  onGoToShop,
}: OwnerViewProps) {
  const [ownerSection, setOwnerSection] = useState<OwnerSection>('orders');
  const [isQrModalOpen, setIsQrModalOpen] = useState(false);
  const [logTab, setLogTab] = useState<LogTabMode>('audit');
  const [isRefreshingLogs, setIsRefreshingLogs] = useState(false);
  const [filter, setFilter] = useState<FilterMode>('all');
  const [editingOrderId, setEditingOrderId] = useState<string | null>(null);
  const [editItems, setEditItems] = useState<EditableOrderItem[]>([]);
  const [editNote, setEditNote] = useState('');

  const [rejectingOrderId, setRejectingOrderId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  const [approveNotes, setApproveNotes] = useState<Record<string, string>>({});
  const [ticketDrafts, setTicketDrafts] = useState<Record<string, string>>({});

  const pendingOrdersCount = orders.filter((o) => o.status === 'pending').length;
  const pendingTicketsCount = tickets.filter((t) => t.status === 'pending').length;
  const lowOrOutCount = inventory.filter((item) => getStockStatus(item.quantity) !== 'ok').length;

  const filteredOrders = orders.filter((order) => {
    if (filter === 'pending') return order.status === 'pending';
    if (filter === 'completed') return order.status !== 'pending';
    return true;
  });

  const filteredTickets = tickets.filter((ticket) => {
    if (filter === 'pending') return ticket.status === 'pending';
    if (filter === 'completed') return ticket.status === 'replied';
    return true;
  });

  const beginEditOrder = (order: PendingOrder) => {
    setRejectingOrderId(null);
    setEditingOrderId(order.id);
    setEditItems(
      order.items.map((item) => ({
        name: item.name,
        quantity: item.quantity,
        unit: normalizeEditUnit(inventory, item.name, item.unit),
      }))
    );
    setEditNote(approveNotes[order.id] || '');
  };

  const cancelEditOrder = () => {
    setEditingOrderId(null);
    setEditItems([]);
    setEditNote('');
  };

  const handleSaveEditedOrder = async (e: FormEvent, order: PendingOrder) => {
    e.preventDefault();
    if (editItems.length === 0 || processingOrderId === order.id) return;
    const ok = await onOrderDecision({
      orderId: order.id,
      action: 'edit_approve',
      items: editItems,
      ownerNote: editNote.trim(),
    });
    if (ok) {
      cancelEditOrder();
    }
  };

  const handleQuickApprove = async (order: PendingOrder) => {
    if (processingOrderId === order.id) return;
    setRejectingOrderId(null);
    setEditingOrderId(null);
    await onOrderDecision({
      orderId: order.id,
      action: 'approve',
      items: order.items.map((item) => ({
        name: item.name,
        quantity: item.quantity,
        unit: normalizeEditUnit(inventory, item.name, item.unit),
      })),
      ownerNote: (approveNotes[order.id] || '').trim(),
    });
  };

  const handleConfirmReject = async (e: FormEvent, order: PendingOrder) => {
    e.preventDefault();
    if (processingOrderId === order.id) return;
    const ok = await onOrderDecision({
      orderId: order.id,
      action: 'reject',
      items: order.items.map((item) => ({
        name: item.name,
        quantity: item.quantity,
        unit: normalizeEditUnit(inventory, item.name, item.unit),
      })),
      ownerNote: rejectReason.trim(),
    });
    if (ok) {
      setRejectingOrderId(null);
      setRejectReason('');
    }
  };

  const handleTicketReplySubmit = async (e: FormEvent, ticket: OwnerTicket) => {
    e.preventDefault();
    const draft = (ticketDrafts[ticket.id] || '').trim();
    if (!draft || translatingTicketId === ticket.id) return;
    await onSubmitOwnerReply(ticket.id, draft);
  };

  const hasNothingInQueue = orders.length === 0 && tickets.length === 0;

  const handleManualRefreshLogs = async () => {
    setIsRefreshingLogs(true);
    try {
      await onRefreshLogs();
    } finally {
      setIsRefreshingLogs(false);
    }
  };

  return (
    <div className="flex flex-col h-full min-h-0 bg-[#F7F8FA]">
      {/* Owner Desk Header (hidden when printing Shop QR poster) */}
      <div className="no-print bg-white border-b border-black/8 px-4 sm:px-6 py-3 space-y-3 shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-[#111b21]">KiranaTap Owner Desk</h2>
            <p className="text-xs text-[#667781] tabular-nums">
              {pendingOrdersCount} pending orders · {inventory.length} products
              {lowOrOutCount > 0 ? ` · ${lowOrOutCount} low/out of stock` : ''} ·{' '}
              {pendingTicketsCount} unlisted inquiries
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
            <button
              type="button"
              onClick={() => setIsQrModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-lg border border-[#008069]/30 bg-[#E7F8F0] hover:bg-[#D5F2E4] text-xs font-semibold text-[#006B58] transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#008069]"
            >
              <QrCode className="w-3.5 h-3.5 text-[#008069]" aria-hidden="true" />
              <span>Counter QR Code</span>
            </button>

            {/* Active Approver Identity (Internal audit & stock log only — never shown to customers) */}
            <label className="flex items-center gap-2 text-xs text-[#54656f]">
              <UserCheck className="w-4 h-4 text-[#008069] shrink-0" aria-hidden="true" />
              <span className="whitespace-nowrap">Staff (audit only)</span>
              <select
                value={activeOwnerName}
                onChange={(e) => onActiveOwnerNameChange(e.target.value)}
                aria-label="Active shop owner or staff member for internal audit and stock log"
                className="bg-[#F7F8FA] border border-black/12 rounded-lg px-2.5 py-1.5 min-h-[36px] text-xs font-medium text-[#111b21] focus:outline-none focus:ring-2 focus:ring-[#008069]/30 focus:border-[#008069]"
              >
                {OWNER_PROFILES.map((profile) => (
                  <option key={profile} value={profile}>
                    {profile}
                  </option>
                ))}
              </select>
            </label>

            <div className="flex items-center gap-2 pl-2 border-l border-black/10">
              <button
                type="button"
                onClick={onSignOut}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[36px] rounded-lg border border-black/12 bg-white hover:bg-[#FEF2F2] hover:border-[#FCA5A5] hover:text-[#991B1B] text-xs font-medium text-[#54656f] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sign out</span>
              </button>
            </div>
          </div>
        </div>

        {/* Owner Sub-Navigation & Orders Filter Row */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div
            role="tablist"
            aria-label="Owner workspace sections"
            className="flex items-center gap-1 p-1 bg-[#F0F2F5] rounded-lg overflow-x-auto max-w-full no-scrollbar"
          >
            <button
              type="button"
              role="tab"
              aria-selected={ownerSection === 'orders'}
              onClick={() => setOwnerSection('orders')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                ownerSection === 'orders'
                  ? 'bg-white text-[#111b21] shadow-2xs'
                  : 'text-[#54656f] hover:text-[#111b21]'
              }`}
            >
              <ClipboardList className="w-3.5 h-3.5 text-[#008069]" aria-hidden="true" />
              <span>
                Orders
                {pendingOrdersCount + pendingTicketsCount > 0
                  ? ` (${pendingOrdersCount + pendingTicketsCount})`
                  : ''}
              </span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={ownerSection === 'inventory'}
              onClick={() => setOwnerSection('inventory')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                ownerSection === 'inventory'
                  ? 'bg-white text-[#111b21] shadow-2xs'
                  : 'text-[#54656f] hover:text-[#111b21]'
              }`}
            >
              <Package className="w-3.5 h-3.5 text-[#008069]" aria-hidden="true" />
              <span>Inventory</span>
              {lowOrOutCount > 0 && (
                <span className="text-[11px] font-semibold text-amber-800">
                  · {lowOrOutCount} low
                </span>
              )}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={ownerSection === 'faqs'}
              onClick={() => setOwnerSection('faqs')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                ownerSection === 'faqs'
                  ? 'bg-white text-[#111b21] shadow-2xs'
                  : 'text-[#54656f] hover:text-[#111b21]'
              }`}
            >
              <HelpCircle className="w-3.5 h-3.5 text-[#008069]" aria-hidden="true" />
              <span>FAQs ({faqs.length})</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={ownerSection === 'logs'}
              onClick={() => setOwnerSection('logs')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                ownerSection === 'logs'
                  ? 'bg-white text-[#111b21] shadow-2xs'
                  : 'text-[#54656f] hover:text-[#111b21]'
              }`}
            >
              <FileText className="w-3.5 h-3.5 text-[#008069]" aria-hidden="true" />
              <span>Audit &amp; Stock Logs</span>
            </button>
          </div>

          {ownerSection === 'orders' && (
            <div className="flex items-center gap-1 p-1 bg-[#F0F2F5] rounded-lg">
              {(['all', 'pending', 'completed'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setFilter(mode)}
                  className={`px-3 py-1.5 min-h-[34px] text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    filter === mode
                      ? 'bg-white text-[#111b21] shadow-2xs'
                      : 'text-[#54656f] hover:text-[#111b21]'
                  }`}
                >
                  {mode === 'all' ? 'All' : mode === 'pending' ? 'Pending' : 'Completed'}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Main Scrollable Content */}
      <div
        className={`flex-1 overflow-y-auto p-4 sm:p-6 space-y-8 ${isQrModalOpen ? 'no-print' : ''}`}
      >
        <div className="max-w-4xl mx-auto space-y-8">
          {ownerSection === 'inventory' ? (
            <InventoryManager
              inventory={inventory}
              stockLog={stockLog}
              activeStaffName={activeOwnerName}
              onAddProduct={onAddProduct}
              onEditProduct={onEditProduct}
              onDeleteProduct={onDeleteProduct}
              onUpdatePrice={onUpdatePrice}
              onReceiveStock={onReceiveStock}
              onImportCsv={onImportCsv}
            />
          ) : ownerSection === 'faqs' ? (
            <FaqManager
              faqs={faqs}
              onAddFaq={onAddFaq}
              onUpdateFaq={onUpdateFaq}
              onDeleteFaq={onDeleteFaq}
            />
          ) : ownerSection === 'logs' ? (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-[#111b21]">
                    Owner Audit &amp; Stock Logs
                  </h3>
                  <p className="text-xs text-[#667781] mt-0.5">
                    Server-enforced internal trail of every order decision, stock change, price update, CSV upload, and FAQ edit. Never accessible from /shop.
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <div className="flex items-center gap-1 p-1 bg-[#F0F2F5] rounded-lg">
                    {(
                      [
                        { id: 'audit', label: `Audit (${auditLog.length})` },
                        { id: 'stock', label: `Stock (${stockLog.length})` },
                        { id: 'approvals', label: `Orders (${approvalLog.length})` },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setLogTab(tab.id)}
                        className={`px-3 py-1.5 min-h-[34px] text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer tabular-nums ${
                          logTab === tab.id
                            ? 'bg-white text-[#111b21] shadow-2xs'
                            : 'text-[#54656f] hover:text-[#111b21]'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={handleManualRefreshLogs}
                    disabled={isRefreshingLogs}
                    aria-label="Refresh logs"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-lg border border-black/12 bg-white hover:bg-[#F5F6F6] text-xs font-medium text-[#111b21] cursor-pointer"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 text-[#008069] ${isRefreshingLogs ? 'animate-spin' : ''}`}
                    />
                    <span>Refresh</span>
                  </button>
                </div>
              </div>

              {logTab === 'audit' &&
                (auditLog.length === 0 ? (
                  <div className="bg-white border border-black/8 rounded-xl px-4 py-8 text-center text-xs text-[#667781]">
                    No audit entries recorded yet.
                  </div>
                ) : (
                  <div className="bg-white border border-black/10 rounded-xl overflow-hidden">
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-black/8 bg-[#FAFBFB] text-[#54656f]">
                            <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">Time</th>
                            <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">
                              Category
                            </th>
                            <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">
                              Action
                            </th>
                            <th className="py-2.5 px-3.5 font-semibold">Details</th>
                            <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">
                              Staff (Internal)
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-black/6">
                          {auditLog.map((entry) => (
                            <tr key={entry.id} className="hover:bg-[#FAFBFB]">
                              <td className="py-2.5 px-3.5 font-mono text-[#54656f] tabular-nums whitespace-nowrap">
                                {entry.timestamp}
                              </td>
                              <td className="py-2.5 px-3.5 capitalize font-medium text-[#008069] whitespace-nowrap">
                                {entry.category}
                              </td>
                              <td className="py-2.5 px-3.5 font-semibold text-[#111b21] whitespace-nowrap">
                                {entry.action}
                              </td>
                              <td className="py-2.5 px-3.5 text-[#111b21] min-w-[220px]">
                                {entry.summary}
                              </td>
                              <td className="py-2.5 px-3.5 font-medium text-[#54656f] whitespace-nowrap">
                                {entry.staffMember}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ))}

              {logTab === 'stock' &&
                (stockLog.length === 0 ? (
                  <div className="bg-white border border-black/8 rounded-xl px-4 py-8 text-center text-xs text-[#667781]">
                    No stock movements recorded yet.
                  </div>
                ) : (
                  <div className="bg-white border border-black/10 rounded-xl overflow-hidden">
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-black/8 bg-[#FAFBFB] text-[#54656f]">
                            <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">Time</th>
                            <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">Item</th>
                            <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">
                              Change
                            </th>
                            <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">
                              Old → New Qty
                            </th>
                            <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">
                              Staff (Internal)
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-black/6">
                          {stockLog.map((entry) => (
                            <tr key={entry.id} className="hover:bg-[#FAFBFB]">
                              <td className="py-2.5 px-3.5 font-mono text-[#54656f] tabular-nums whitespace-nowrap">
                                {entry.timestamp}
                              </td>
                              <td className="py-2.5 px-3.5 whitespace-nowrap">
                                <div className="font-semibold text-[#111b21]">{entry.itemName}</div>
                                <div className="text-[11px] text-[#667781] font-mono">
                                  {entry.unit}
                                </div>
                              </td>
                              <td className="py-2.5 px-3.5 min-w-[180px]">
                                <div className="font-medium text-[#111b21]">{entry.action}</div>
                                {entry.note && (
                                  <div className="text-[11px] text-[#667781]">{entry.note}</div>
                                )}
                              </td>
                              <td className="py-2.5 px-3.5 font-mono tabular-nums whitespace-nowrap">
                                <span className="text-[#667781]">
                                  {formatStockQuantity(entry.oldQuantity)}
                                </span>
                                <span className="mx-1 text-[#667781]">→</span>
                                <span className="font-semibold text-[#111b21]">
                                  {formatStockQuantity(entry.newQuantity)}
                                </span>
                              </td>
                              <td className="py-2.5 px-3.5 font-medium text-[#54656f] whitespace-nowrap">
                                {entry.staffMember}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ))}

              {logTab === 'approvals' &&
                (approvalLog.length === 0 ? (
                  <div className="bg-white border border-black/8 rounded-xl px-4 py-8 text-center text-xs text-[#667781]">
                    No order decisions logged yet.
                  </div>
                ) : (
                  <div className="bg-white border border-black/10 rounded-xl overflow-hidden">
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-black/8 bg-[#FAFBFB] text-[#54656f]">
                            <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">Time</th>
                            <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">Order</th>
                            <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">
                              Decision
                            </th>
                            <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">
                              Staff (Internal)
                            </th>
                            <th className="py-2.5 px-3.5 font-semibold">Items</th>
                            <th className="py-2.5 px-3.5 font-semibold text-right whitespace-nowrap">
                              Total
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-black/6">
                          {approvalLog.map((entry) => (
                            <tr key={entry.id} className="hover:bg-[#FAFBFB]">
                              <td className="py-2.5 px-3.5 font-mono text-[#54656f] tabular-nums whitespace-nowrap">
                                {entry.timestamp}
                              </td>
                              <td className="py-2.5 px-3.5 whitespace-nowrap">
                                <div className="font-mono font-semibold text-[#111b21]">
                                  {entry.orderId}
                                </div>
                                <div className="text-[11px] text-[#667781]">{entry.language}</div>
                              </td>
                              <td className="py-2.5 px-3.5 whitespace-nowrap font-semibold">
                                {entry.action === 'Rejected' ? (
                                  <span className="inline-flex items-center gap-1 text-[#991B1B]">
                                    <XCircle className="w-3.5 h-3.5 text-[#DC2626]" />
                                    <span>Rejected</span>
                                  </span>
                                ) : (
                                  <div className="space-y-0.5">
                                    <span className="inline-flex items-center gap-1 text-[#008069]">
                                      <CheckCircle2 className="w-3.5 h-3.5" />
                                      <span>{entry.action}</span>
                                    </span>
                                    {entry.paymentStatus === 'paid' && (
                                      <div className="text-[11px] font-semibold text-[#008069]">
                                        Paid · {entry.paidAt}
                                      </div>
                                    )}
                                  </div>
                                )}
                              </td>
                              <td className="py-2.5 px-3.5 font-medium text-[#111b21] whitespace-nowrap">
                                {entry.approvedBy}
                              </td>
                              <td className="py-2.5 px-3.5 text-[#111b21] min-w-[200px]">
                                <div>{entry.itemsSummary}</div>
                                {entry.note && (
                                  <div className="text-[11px] text-[#667781] mt-0.5">
                                    Note: {entry.note}
                                  </div>
                                )}
                              </td>
                              <td className="py-2.5 px-3.5 text-right font-mono font-semibold text-[#111b21] tabular-nums whitespace-nowrap">
                                {entry.totalFormatted}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ))}
            </div>
          ) : (
            <>
              {/* Empty State */}
              {hasNothingInQueue ? (
            <div className="max-w-lg mx-auto mt-4 bg-white border border-black/8 rounded-2xl p-6 text-center space-y-3">
              <div className="w-11 h-11 rounded-full bg-[#F0F2F5] text-[#008069] flex items-center justify-center mx-auto">
                <MessageSquare className="w-5 h-5" />
              </div>
              <h3 className="text-base font-semibold text-[#111b21]">
                No pending orders or inquiries yet
              </h3>
              <p className="text-sm text-[#54656f] leading-relaxed">
                When a customer scans your Shop QR code and taps items or sends a text/voice request
                at <span className="font-mono text-[#111b21]">/shop</span>, pending orders appear
                here for you to Approve, Edit, or Reject.
              </p>
              <div className="pt-2 flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsQrModalOpen(true)}
                  className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-lg border border-black/15 bg-white hover:bg-[#F5F6F6] text-[#111b21] text-sm font-medium transition-colors cursor-pointer"
                >
                  <QrCode className="w-4 h-4 text-[#008069]" />
                  <span>Counter QR Code</span>
                </button>
                <button
                  type="button"
                  onClick={onGoToShop}
                  className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-lg bg-[#008069] hover:bg-[#006c58] text-white text-sm font-medium transition-colors cursor-pointer"
                >
                  <span>Preview Customer /shop</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Pending & Processed Orders Section */}
              {filteredOrders.length > 0 && (
                <section className="space-y-3">
                  <div className="flex items-baseline justify-between">
                    <h3 className="text-sm font-semibold text-[#111b21]">
                      Customer Orders
                    </h3>
                    <span className="text-xs text-[#667781] tabular-nums">
                      {filteredOrders.length} shown
                    </span>
                  </div>

                  <div className="space-y-4">
                    {filteredOrders.map((order) => {
                      const isProcessing = processingOrderId === order.id;
                      const isEditing = editingOrderId === order.id;
                      const isRejecting = rejectingOrderId === order.id;
                      const errText = orderErrors[order.id];

                      const liveEditTotal = isEditing
                        ? editItems.reduce(
                            (sum, item) =>
                              sum +
                              previewLineTotalClient(
                                inventory,
                                item.name,
                                item.quantity,
                                item.unit
                              ),
                            0
                          )
                        : order.totalRs;

                      return (
                        <article
                          key={order.id}
                          className="bg-white border border-black/10 rounded-xl p-4 sm:p-5 space-y-4"
                        >
                          {/* Unboxed Metadata Row */}
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono font-semibold text-[#111b21]">
                                {order.id}
                              </span>
                              <span aria-hidden="true" className="text-black/25">
                                ·
                              </span>
                              {order.status === 'pending' && (
                                <span className="inline-flex items-center gap-1.5 font-semibold text-amber-800">
                                  <Clock className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                                  <span>Waiting for shop owner&apos;s confirmation</span>
                                </span>
                              )}
                              {(order.status === 'approved' ||
                                order.status === 'edited_approved') && (
                                <span className="inline-flex items-center gap-1.5 font-semibold text-[#008069]">
                                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                  <span>
                                    {order.status === 'edited_approved'
                                      ? 'Edited & Approved'
                                      : 'Approved'}{' '}
                                    by {order.decidedBy}
                                  </span>
                                </span>
                              )}
                              {order.paymentStatus === 'paid' && (
                                <>
                                  <span aria-hidden="true" className="text-black/25">
                                    ·
                                  </span>
                                  <span className="inline-flex items-center gap-1 font-semibold text-[#008069]">
                                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                    <span>Paid (Demo · {order.paidAt})</span>
                                  </span>
                                </>
                              )}
                              {order.status === 'rejected' && (
                                <span className="inline-flex items-center gap-1.5 font-semibold text-[#991B1B]">
                                  <XCircle className="w-3.5 h-3.5 text-[#DC2626] shrink-0" />
                                  <span>Rejected by {order.decidedBy}</span>
                                </span>
                              )}
                            </div>

                            <div className="text-[#667781] tabular-nums">
                              {order.source === 'voice' ? 'Voice note' : 'Text'} · {order.language}{' '}
                              · {order.createdAt}
                            </div>
                          </div>

                          {/* Transcript */}
                          <div className="bg-[#F7F8FA] border border-black/6 rounded-lg px-3.5 py-2.5 text-sm">
                            <span className="text-xs font-semibold text-[#54656f] mr-1.5">
                              {order.source === 'voice' ? 'Transcript (Heard):' : 'Customer:'}
                            </span>
                            <span className="text-[#111b21]">&ldquo;{order.transcript}&rdquo;</span>
                          </div>

                          {/* Items Table OR Inline Edit Form */}
                          {isEditing ? (
                            <form
                              onSubmit={(e) => handleSaveEditedOrder(e, order)}
                              className="space-y-3 border-t border-black/8 pt-3"
                            >
                              <div className="flex items-center justify-between">
                                <span className="text-xs font-semibold text-[#111b21]">
                                  Edit Order Items (server recalculates official total)
                                </span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    const firstItem = inventory[0];
                                    const defaultName = firstItem ? firstItem.name : 'Sugar';
                                    setEditItems((prev) => [
                                      ...prev,
                                      {
                                        name: defaultName,
                                        quantity: getDefaultQtyForProduct(inventory, defaultName),
                                        unit: getDefaultUnitForProduct(inventory, defaultName),
                                      },
                                    ]);
                                  }}
                                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#008069] hover:underline cursor-pointer"
                                >
                                  <Plus className="w-3.5 h-3.5" />
                                  <span>Add Item</span>
                                </button>
                              </div>

                              <div className="space-y-2">
                                {editItems.map((item, idx) => {
                                  const units = getUnitsForProduct(inventory, item.name);
                                  const previewLine = previewLineTotalClient(
                                    inventory,
                                    item.name,
                                    item.quantity,
                                    item.unit
                                  );
                                  return (
                                    <div
                                      key={`edit-row-${idx}`}
                                      className="grid grid-cols-1 sm:grid-cols-[1fr_84px_84px_82px_36px] gap-2 items-center"
                                    >
                                      <select
                                        value={item.name}
                                        onChange={(e) => {
                                          const nextName = e.target.value as CatalogProductName;
                                          setEditItems((prev) =>
                                            prev.map((row, rIdx) =>
                                              rIdx === idx
                                                ? {
                                                    name: nextName,
                                                    quantity: getDefaultQtyForProduct(
                                                      inventory,
                                                      nextName
                                                    ),
                                                    unit: getDefaultUnitForProduct(
                                                      inventory,
                                                      nextName
                                                    ),
                                                  }
                                                : row
                                            )
                                          );
                                        }}
                                        aria-label="Product"
                                        className="bg-white border border-black/15 rounded-lg px-2.5 py-2 text-sm text-[#111b21]"
                                      >
                                        {inventory.map((p) => (
                                          <option key={p.id} value={p.name}>
                                            {p.name} ({formatRsClient(p.priceRs)}/{p.unit} ·{' '}
                                            {formatStockQuantity(p.quantity)} in stock)
                                          </option>
                                        ))}
                                      </select>

                                      <input
                                        type="number"
                                        min="0.05"
                                        step="any"
                                        value={item.quantity}
                                        onChange={(e) => {
                                          const val = Number(e.target.value);
                                          setEditItems((prev) =>
                                            prev.map((row, rIdx) =>
                                              rIdx === idx
                                                ? { ...row, quantity: Number.isFinite(val) ? val : 0 }
                                                : row
                                            )
                                          );
                                        }}
                                        aria-label="Quantity"
                                        className="bg-white border border-black/15 rounded-lg px-2.5 py-2 text-sm font-mono tabular-nums text-[#111b21]"
                                      />

                                      <select
                                        value={item.unit}
                                        onChange={(e) => {
                                          const nextUnit = e.target.value;
                                          setEditItems((prev) =>
                                            prev.map((row, rIdx) =>
                                              rIdx === idx ? { ...row, unit: nextUnit } : row
                                            )
                                          );
                                        }}
                                        aria-label="Unit"
                                        className="bg-white border border-black/15 rounded-lg px-2 py-2 text-sm text-[#111b21]"
                                      >
                                        {units.map((u) => (
                                          <option key={u} value={u}>
                                            {u}
                                          </option>
                                        ))}
                                      </select>

                                      <div className="text-right font-mono text-sm font-semibold text-[#111b21] tabular-nums">
                                        {formatRsClient(previewLine)}
                                      </div>

                                      <button
                                        type="button"
                                        onClick={() =>
                                          setEditItems((prev) => prev.filter((_, rIdx) => rIdx !== idx))
                                        }
                                        aria-label="Remove item"
                                        className="w-9 h-9 rounded-lg text-[#991B1B] hover:bg-[#FEF2F2] flex items-center justify-center cursor-pointer"
                                      >
                                        <Trash2 className="w-4 h-4" />
                                      </button>
                                    </div>
                                  );
                                })}
                              </div>

                              <div className="flex items-center justify-between pt-2 border-t border-black/8">
                                <span className="text-xs font-semibold text-[#54656f]">
                                  Updated Total Preview
                                </span>
                                <span className="text-base font-bold font-mono text-[#008069] tabular-nums">
                                  {formatRsClient(liveEditTotal)}
                                </span>
                              </div>

                              <div>
                                <label
                                  htmlFor={`edit-note-${order.id}`}
                                  className="block text-xs font-medium text-[#54656f] mb-1"
                                >
                                  Optional note to customer (translated to {order.language})
                                </label>
                                <input
                                  id={`edit-note-${order.id}`}
                                  type="text"
                                  value={editNote}
                                  onChange={(e) => setEditNote(e.target.value)}
                                  placeholder="e.g. Adjusted sugar quantity; paneer is not available today."
                                  className="w-full rounded-lg border border-black/15 bg-white px-3 py-2 text-sm text-[#111b21]"
                                />
                              </div>

                              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                                <button
                                  type="button"
                                  onClick={cancelEditOrder}
                                  disabled={isProcessing}
                                  className="px-3.5 py-2 min-h-[40px] rounded-lg border border-black/12 bg-white text-xs font-medium text-[#54656f] hover:bg-[#F5F6F6] cursor-pointer"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="submit"
                                  disabled={isProcessing || editItems.length === 0 || demoLimitReached}
                                  className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg bg-[#008069] hover:bg-[#006c58] text-white text-xs font-semibold disabled:opacity-45 cursor-pointer"
                                >
                                  {isProcessing ? (
                                    <>
                                      <Loader2 className="w-4 h-4 animate-spin" />
                                      <span>Updating &amp; Translating...</span>
                                    </>
                                  ) : (
                                    <>
                                      <CheckCircle2 className="w-4 h-4" />
                                      <span>Save &amp; Approve</span>
                                    </>
                                  )}
                                </button>
                              </div>
                            </form>
                          ) : (
                            <div className="divide-y divide-black/6 border-y border-black/8">
                              {order.items.map((item, idx) => {
                                const invItem = findInventoryItem(inventory, item.name);
                                const stockStatus = invItem ? getStockStatus(invItem.quantity) : null;
                                return (
                                  <div
                                    key={`${order.id}-line-${idx}`}
                                    className="py-2 flex items-start justify-between gap-3 text-sm"
                                  >
                                    <div className="min-w-0">
                                      <div className="font-medium text-[#111b21] flex flex-wrap items-center gap-1.5">
                                        <span>{item.name}</span>
                                        <span className="font-normal text-[#54656f]">
                                          · {item.quantity}
                                          {item.unit.startsWith('pack') ? ` ${item.unit}` : item.unit}
                                        </span>
                                        {order.status === 'pending' && invItem && stockStatus === 'out' && (
                                          <span className="text-[11px] font-semibold text-[#991B1B]">
                                            · Out of stock
                                          </span>
                                        )}
                                        {order.status === 'pending' && invItem && stockStatus === 'low' && (
                                          <span className="text-[11px] font-semibold text-amber-800">
                                            · Low stock ({formatStockQuantity(invItem.quantity)} left)
                                          </span>
                                        )}
                                      </div>
                                      {item.unitConversionNote && (
                                        <div className="text-xs text-[#667781] font-mono tabular-nums">
                                          {item.unitConversionNote}
                                        </div>
                                      )}
                                    </div>
                                    <div className="font-mono font-semibold text-[#111b21] tabular-nums shrink-0">
                                      {item.formattedLineTotal}
                                    </div>
                                  </div>
                                );
                              })}
                              <div className="py-2.5 flex items-center justify-between">
                                <span className="text-sm font-semibold text-[#111b21]">
                                  Calculated Total
                                </span>
                                <span className="text-base font-bold font-mono text-[#008069] tabular-nums">
                                  {order.formattedTotal}
                                </span>
                              </div>
                            </div>
                          )}

                          {/* Unknown Items Notice (if present on this order) */}
                          {order.unknownItems.length > 0 && (
                            <div className="flex flex-wrap items-start gap-2 text-xs text-amber-900 bg-amber-50/70 border border-amber-200/80 rounded-lg px-3.5 py-2.5">
                              <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                              <div className="space-y-0.5">
                                <div className="font-semibold">
                                  Not in price list · Owner notified
                                </div>
                                <div>
                                  Unknown items requested:{' '}
                                  <span className="font-medium">
                                    {order.unknownItems.join(', ')}
                                  </span>
                                </div>
                              </div>
                            </div>
                          )}

                          {/* API Error Box */}
                          {errText && (
                            <div className="bg-[#FEF2F2] border border-[#FECACA] rounded-lg p-3 flex items-start gap-2 text-xs text-[#991B1B]">
                              <AlertTriangle className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
                              <div className="min-w-0">
                                <div className="font-semibold mb-0.5">
                                  Order Action Failed
                                </div>
                                <div className="font-mono break-words">{errText}</div>
                              </div>
                            </div>
                          )}

                          {/* Pending Action Controls */}
                          {order.status === 'pending' && !isEditing && (
                            <div className="space-y-3">
                              {isRejecting ? (
                                <form
                                  onSubmit={(e) => handleConfirmReject(e, order)}
                                  className="space-y-2.5 bg-[#FEF2F2]/60 border border-[#FECACA] rounded-lg p-3.5"
                                >
                                  <label
                                    htmlFor={`reject-${order.id}`}
                                    className="block text-xs font-semibold text-[#991B1B]"
                                  >
                                    Reason for rejecting {order.id} (translated to {order.language})
                                  </label>
                                  <input
                                    id={`reject-${order.id}`}
                                    type="text"
                                    value={rejectReason}
                                    onChange={(e) => setRejectReason(e.target.value)}
                                    placeholder="e.g. Milk is out of stock today, fresh stock arrives at 5 PM."
                                    className="w-full rounded-lg border border-[#FCA5A5] bg-white px-3 py-2 text-sm text-[#111b21]"
                                  />
                                  <div className="flex items-center justify-end gap-2">
                                    <button
                                      type="button"
                                      disabled={isProcessing}
                                      onClick={() => {
                                        setRejectingOrderId(null);
                                        setRejectReason('');
                                      }}
                                      className="px-3 py-2 min-h-[38px] rounded-lg bg-white border border-black/10 text-xs font-medium text-[#54656f] cursor-pointer"
                                    >
                                      Cancel
                                    </button>
                                    <button
                                      type="submit"
                                      disabled={isProcessing || demoLimitReached}
                                      className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded-lg bg-[#DC2626] hover:bg-[#B91C1C] text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
                                    >
                                      {isProcessing ? (
                                        <>
                                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                          <span>Sending Rejection...</span>
                                        </>
                                      ) : (
                                        <>
                                          <XCircle className="w-3.5 h-3.5" />
                                          <span>Confirm Reject</span>
                                        </>
                                      )}
                                    </button>
                                  </div>
                                </form>
                              ) : (
                                <>
                                  <input
                                    type="text"
                                    value={approveNotes[order.id] ?? ''}
                                    disabled={isProcessing}
                                    onChange={(e) =>
                                      setApproveNotes((prev) => ({
                                        ...prev,
                                        [order.id]: e.target.value,
                                      }))
                                    }
                                    placeholder={`Optional note to include with approval (translated to ${order.language})...`}
                                    className="w-full rounded-lg border border-black/12 bg-white px-3 py-2 text-sm text-[#111b21] placeholder:text-[#667781] focus:outline-none focus:ring-2 focus:ring-[#008069]/30 focus:border-[#008069]"
                                  />

                                  <div className="flex flex-wrap items-center justify-end gap-2">
                                    <button
                                      type="button"
                                      disabled={isProcessing || demoLimitReached}
                                      onClick={() => {
                                        setEditingOrderId(null);
                                        setRejectingOrderId(order.id);
                                      }}
                                      className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[42px] rounded-lg border border-[#FCA5A5] bg-white hover:bg-[#FEF2F2] text-[#991B1B] text-xs font-semibold transition-colors disabled:opacity-45 cursor-pointer"
                                    >
                                      <XCircle className="w-4 h-4" />
                                      <span>Reject</span>
                                    </button>

                                    <button
                                      type="button"
                                      disabled={isProcessing || demoLimitReached}
                                      onClick={() => beginEditOrder(order)}
                                      className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[42px] rounded-lg border border-black/15 bg-white hover:bg-[#F5F6F6] text-[#111b21] text-xs font-semibold transition-colors disabled:opacity-45 cursor-pointer"
                                    >
                                      <Edit3 className="w-4 h-4" />
                                      <span>Edit</span>
                                    </button>

                                    <button
                                      type="button"
                                      disabled={isProcessing || demoLimitReached}
                                      onClick={() => handleQuickApprove(order)}
                                      className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[42px] rounded-lg bg-[#008069] hover:bg-[#006c58] text-white text-xs font-semibold transition-colors disabled:opacity-45 cursor-pointer"
                                    >
                                      {isProcessing ? (
                                        <>
                                          <Loader2 className="w-4 h-4 animate-spin" />
                                          <span>Sending Confirmation...</span>
                                        </>
                                      ) : (
                                        <>
                                          <CheckCircle2 className="w-4 h-4" />
                                          <span>Approve</span>
                                        </>
                                      )}
                                    </button>
                                  </div>
                                </>
                              )}
                            </div>
                          )}

                          {/* Completed Decision Confirmation */}
                          {order.status !== 'pending' && order.confirmationTranslated && (
                            <div className="space-y-2.5 pt-1">
                              <div className="grid sm:grid-cols-2 gap-3 text-sm">
                                <div className="bg-[#F7F8FA] rounded-lg p-3 border border-black/6">
                                  <div className="text-[11px] font-medium text-[#667781] mb-1">
                                    Owner summary (admin only · {order.decidedBy} · {order.decidedAt})
                                  </div>
                                  <p className="text-[#111b21]">{order.confirmationOriginal}</p>
                                </div>
                                <div
                                  className={`rounded-lg p-3 border ${
                                    order.status === 'rejected'
                                      ? 'bg-[#FEF2F2]/60 border-[#FECACA]'
                                      : 'bg-[#E7F8F0] border-[#008069]/15'
                                  }`}
                                >
                                  <div
                                    className={`text-[11px] font-medium mb-1 ${
                                      order.status === 'rejected'
                                        ? 'text-[#991B1B]'
                                        : 'text-[#008069]'
                                    }`}
                                  >
                                    Sent to customer in {order.language}
                                  </div>
                                  <p className="text-[#111b21]">{order.confirmationTranslated}</p>
                                </div>
                              </div>

                              <div className="flex justify-end">
                                <button
                                  type="button"
                                  onClick={onGoToShop}
                                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#008069] hover:underline py-1 cursor-pointer"
                                >
                                  <span>Preview Customer /shop</span>
                                  <ArrowRight className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          )}
                        </article>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* Unlisted-Only Inquiries Section */}
              {filteredTickets.length > 0 && (
                <section className="space-y-3">
                  <div className="flex items-baseline justify-between">
                    <h3 className="text-sm font-semibold text-[#111b21]">
                      Unlisted Item Inquiries
                    </h3>
                    <span className="text-xs text-[#667781] tabular-nums">
                      {filteredTickets.length} shown
                    </span>
                  </div>

                  <div className="space-y-4">
                    {filteredTickets.map((ticket) => {
                      const isTranslating = translatingTicketId === ticket.id;
                      const errorText = ticketErrors[ticket.id];
                      const draftText = ticketDrafts[ticket.id] ?? '';

                      return (
                        <article
                          key={ticket.id}
                          className="bg-white border border-black/10 rounded-xl p-4 sm:p-5 space-y-3.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            {ticket.status === 'pending' ? (
                              <div className="inline-flex items-center gap-1.5 font-semibold text-amber-800">
                                <AlertCircle className="w-4 h-4 text-amber-700 shrink-0" />
                                <span>Not in price list · Owner notified</span>
                              </div>
                            ) : (
                              <div className="inline-flex items-center gap-1.5 font-semibold text-[#008069]">
                                <CheckCircle2 className="w-4 h-4 shrink-0" />
                                <span>Owner replied · Translated to {ticket.language}</span>
                              </div>
                            )}

                            <div className="text-[#667781] tabular-nums">
                              Customer language: {ticket.language} · {ticket.createdAt}
                            </div>
                          </div>

                          <div className="bg-[#F7F8FA] border border-black/6 rounded-lg p-3.5 space-y-1">
                            {ticket.requestedItem && (
                              <div className="text-xs font-medium text-[#54656f]">
                                Unlisted item asked: {ticket.requestedItem}
                              </div>
                            )}
                            <p className="text-[15px] text-[#111b21] leading-relaxed">
                              &ldquo;{ticket.customerMessage}&rdquo;
                            </p>
                          </div>

                          {ticket.status === 'pending' ? (
                            <form
                              onSubmit={(e) => handleTicketReplySubmit(e, ticket)}
                              className="space-y-3"
                            >
                              <div>
                                <label
                                  htmlFor={`reply-${ticket.id}`}
                                  className="block text-xs font-medium text-[#54656f] mb-1.5"
                                >
                                  Reply to customer (auto-translated to {ticket.language} using Rs)
                                </label>
                                <textarea
                                  id={`reply-${ticket.id}`}
                                  rows={2}
                                  value={draftText}
                                  disabled={isTranslating}
                                  onChange={(e) =>
                                    setTicketDrafts((prev) => ({
                                      ...prev,
                                      [ticket.id]: e.target.value,
                                    }))
                                  }
                                  placeholder="Example: Yes, available for Rs 90. Ready for pickup now."
                                  className="w-full rounded-lg border border-black/15 bg-white px-3.5 py-2.5 text-sm text-[#111b21] placeholder:text-[#667781] focus:outline-none focus:ring-2 focus:ring-[#008069]/30 focus:border-[#008069] disabled:opacity-60"
                                />
                              </div>

                              {errorText && (
                                <div className="bg-[#FEF2F2] border border-[#FECACA] rounded-lg p-3 flex items-start gap-2 text-xs text-[#991B1B]">
                                  <AlertTriangle className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
                                  <div className="min-w-0">
                                    <div className="font-semibold mb-0.5">
                                      AI Translation Error
                                    </div>
                                    <div className="font-mono break-words">{errorText}</div>
                                  </div>
                                </div>
                              )}

                              <div className="flex items-center justify-end">
                                <button
                                  type="submit"
                                  disabled={isTranslating || demoLimitReached || !draftText.trim()}
                                  className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[42px] rounded-lg bg-[#008069] hover:bg-[#006c58] text-white text-xs font-semibold transition-colors disabled:opacity-45 cursor-pointer"
                                >
                                  {isTranslating ? (
                                    <>
                                      <Loader2 className="w-4 h-4 animate-spin" />
                                      <span>Translating to {ticket.language}...</span>
                                    </>
                                  ) : (
                                    <>
                                      <Send className="w-4 h-4" />
                                      <span>Send &amp; Translate Reply</span>
                                    </>
                                  )}
                                </button>
                              </div>
                            </form>
                          ) : (
                            <div className="space-y-2.5 pt-1 border-t border-black/6">
                              <div className="grid sm:grid-cols-2 gap-3 text-sm">
                                <div className="bg-[#F7F8FA] rounded-lg p-3 border border-black/5">
                                  <div className="text-[11px] font-medium text-[#667781] mb-1">
                                    Your reply
                                  </div>
                                  <p className="text-[#111b21]">{ticket.ownerReplyOriginal}</p>
                                </div>
                                <div className="bg-[#E7F8F0] rounded-lg p-3 border border-[#008069]/15">
                                  <div className="text-[11px] font-medium text-[#008069] mb-1">
                                    Sent in {ticket.language}
                                  </div>
                                  <p className="text-[#111b21]">{ticket.ownerReplyTranslated}</p>
                                </div>
                              </div>

                              <div className="flex items-center justify-end">
                                <button
                                  type="button"
                                  onClick={onGoToShop}
                                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#008069] hover:underline py-1 cursor-pointer"
                                >
                                  <span>Preview Customer /shop</span>
                                  <ArrowRight className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          )}
                        </article>
                      );
                    })}
                  </div>
                </section>
              )}

              {filteredOrders.length === 0 && filteredTickets.length === 0 && (
                <div className="text-center py-6 text-sm text-[#667781]">
                  No {filter} orders or inquiries right now.
                </div>
              )}
            </>
          )}

          {/* Internal Staff Audit Log (Admin view only — never shown to customers) */}
          <section className="pt-2 border-t border-black/10 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="flex items-center gap-2">
                  <ClipboardList className="w-4 h-4 text-[#008069]" aria-hidden="true" />
                  <h3 className="text-sm font-semibold text-[#111b21]">
                    Internal Staff Audit Log
                  </h3>
                </div>
                <p className="text-[11px] text-[#667781] mt-0.5">
                  Admin view only · Staff names and roles are recorded here and never shown to customers.
                </p>
              </div>
              <span className="text-xs text-[#667781] tabular-nums">
                {approvalLog.length} {approvalLog.length === 1 ? 'entry' : 'entries'}
              </span>
            </div>

            {approvalLog.length === 0 ? (
              <div className="bg-white border border-black/8 rounded-xl px-4 py-5 text-xs text-[#667781] text-center">
                No approvals, edits, or rejections yet. Staff names, roles, and timestamps are logged here for internal tracking only.
              </div>
            ) : (
              <div className="bg-white border border-black/10 rounded-xl overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-black/8 bg-[#FAFBFB] text-[#54656f]">
                        <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">Time</th>
                        <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">Order</th>
                        <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">Decision</th>
                        <th className="py-2.5 px-3.5 font-semibold whitespace-nowrap">
                          Staff Member (Internal)
                        </th>
                        <th className="py-2.5 px-3.5 font-semibold">Items</th>
                        <th className="py-2.5 px-3.5 font-semibold text-right whitespace-nowrap">
                          Total
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-black/6">
                      {approvalLog.map((entry) => (
                        <tr key={entry.id} className="hover:bg-[#FAFBFB]">
                          <td className="py-2.5 px-3.5 font-mono text-[#54656f] tabular-nums whitespace-nowrap">
                            {entry.timestamp}
                          </td>
                          <td className="py-2.5 px-3.5 whitespace-nowrap">
                            <div className="font-mono font-semibold text-[#111b21]">
                              {entry.orderId}
                            </div>
                            <div className="text-[11px] text-[#667781]">{entry.language}</div>
                          </td>
                          <td className="py-2.5 px-3.5 whitespace-nowrap font-semibold">
                            {entry.action === 'Rejected' ? (
                              <span className="inline-flex items-center gap-1 text-[#991B1B]">
                                <XCircle className="w-3.5 h-3.5 text-[#DC2626]" />
                                <span>Rejected</span>
                              </span>
                            ) : (
                              <div className="space-y-0.5">
                                <span className="inline-flex items-center gap-1 text-[#008069]">
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  <span>{entry.action}</span>
                                </span>
                                {entry.paymentStatus === 'paid' && (
                                  <div className="text-[11px] font-semibold text-[#008069]">
                                    Paid · {entry.paidAt}
                                  </div>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3.5 font-medium text-[#111b21] whitespace-nowrap">
                            {entry.approvedBy}
                          </td>
                          <td className="py-2.5 px-3.5 text-[#111b21] min-w-[200px]">
                            <div>{entry.itemsSummary}</div>
                            {entry.unknownItems.length > 0 && (
                              <div className="text-[11px] text-amber-800 mt-0.5">
                                Unknown: {entry.unknownItems.join(', ')}
                              </div>
                            )}
                            {entry.note && (
                              <div className="text-[11px] text-[#667781] mt-0.5">
                                Note: {entry.note}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3.5 text-right font-mono font-semibold text-[#111b21] tabular-nums whitespace-nowrap">
                            {entry.totalFormatted}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>
            </>
          )}
        </div>
      </div>

      <CounterQrModal isOpen={isQrModalOpen} onClose={() => setIsQrModalOpen(false)} />
    </div>
  );
}
