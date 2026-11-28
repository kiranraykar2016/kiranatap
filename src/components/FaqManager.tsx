import { FormEvent, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Edit3,
  Eye,
  EyeOff,
  HelpCircle,
  Loader2,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import type { ShopFaq } from '../types';

interface FaqManagerProps {
  faqs: ShopFaq[];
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
}

const FAQ_CATEGORIES = ['General', 'Timings', 'Payment', 'Pickup', 'Products'];

export function FaqManager({ faqs, onAddFaq, onUpdateFaq, onDeleteFaq }: FaqManagerProps) {
  const [showAddForm, setShowAddForm] = useState(false);
  const [newQuestion, setNewQuestion] = useState('');
  const [newAnswer, setNewAnswer] = useState('');
  const [newCategory, setNewCategory] = useState('General');
  const [isAdding, setIsAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editQuestion, setEditQuestion] = useState('');
  const [editAnswer, setEditAnswer] = useState('');
  const [editCategory, setEditCategory] = useState('General');
  const [editActive, setEditActive] = useState(true);
  const [savingId, setSavingId] = useState<string | null>(null);

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const [rowError, setRowError] = useState<Record<string, string>>({});
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);

  const activeCount = faqs.filter((f) => f.active).length;

  const handleAddSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setAddError(null);
    setBannerSuccess(null);

    if (!newQuestion.trim() || !newAnswer.trim()) {
      setAddError('Both question and answer are required.');
      return;
    }

    setIsAdding(true);
    try {
      const res = await onAddFaq({
        question: newQuestion.trim(),
        answer: newAnswer.trim(),
        category: newCategory.trim() || 'General',
        active: true,
      });
      if (!res.ok) {
        setAddError(res.error || 'Could not add FAQ.');
        return;
      }
      setNewQuestion('');
      setNewAnswer('');
      setNewCategory('General');
      setShowAddForm(false);
      setBannerSuccess('FAQ added and synced to the customer shop assistant.');
    } finally {
      setIsAdding(false);
    }
  };

  const beginEdit = (faq: ShopFaq) => {
    setConfirmDeleteId(null);
    setEditingId(faq.id);
    setEditQuestion(faq.question);
    setEditAnswer(faq.answer);
    setEditCategory(faq.category || 'General');
    setEditActive(faq.active);
    setRowError((prev) => {
      const next = { ...prev };
      delete next[faq.id];
      return next;
    });
  };

  const handleSaveEdit = async (e: FormEvent, faqId: string) => {
    e.preventDefault();
    setBannerSuccess(null);
    if (!editQuestion.trim() || !editAnswer.trim()) {
      setRowError((prev) => ({
        ...prev,
        [faqId]: 'Both question and answer are required.',
      }));
      return;
    }

    setSavingId(faqId);
    try {
      const res = await onUpdateFaq(faqId, {
        question: editQuestion.trim(),
        answer: editAnswer.trim(),
        category: editCategory.trim() || 'General',
        active: editActive,
      });
      if (!res.ok) {
        setRowError((prev) => ({ ...prev, [faqId]: res.error || 'Failed to update FAQ.' }));
        return;
      }
      setEditingId(null);
      setBannerSuccess('FAQ updated.');
    } finally {
      setSavingId(null);
    }
  };

  const handleToggleActive = async (faq: ShopFaq) => {
    setSavingId(faq.id);
    setBannerSuccess(null);
    try {
      const res = await onUpdateFaq(faq.id, { active: !faq.active });
      if (!res.ok) {
        setRowError((prev) => ({ ...prev, [faq.id]: res.error || 'Failed to update FAQ.' }));
        return;
      }
      setBannerSuccess(
        !faq.active ? 'FAQ activated for customer assistant.' : 'FAQ hidden from customers.'
      );
    } finally {
      setSavingId(null);
    }
  };

  const handleConfirmDelete = async (faqId: string) => {
    setDeletingId(faqId);
    setBannerSuccess(null);
    try {
      const res = await onDeleteFaq(faqId);
      if (!res.ok) {
        setRowError((prev) => ({ ...prev, [faqId]: res.error || 'Failed to delete FAQ.' }));
        return;
      }
      setConfirmDeleteId(null);
      setBannerSuccess('FAQ deleted.');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <HelpCircle className="w-4 h-4 text-[#008069]" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-[#111b21]">
              Shop FAQs ({activeCount} active / {faqs.length} total)
            </h3>
          </div>
          <p className="text-xs text-[#667781] mt-0.5">
            Active FAQs guide the customer chat &amp; voice assistant in all 4 languages. Staff names and roles are automatically removed from customer replies.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setShowAddForm((prev) => !prev);
            setAddError(null);
          }}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg bg-[#008069] hover:bg-[#006c58] text-white text-xs font-semibold transition-colors cursor-pointer"
        >
          <Plus className="w-4 h-4" aria-hidden="true" />
          <span>Add FAQ</span>
        </button>
      </div>

      {bannerSuccess && (
        <div className="bg-[#E7F8F0] border border-[#008069]/25 rounded-xl px-4 py-2.5 flex items-center justify-between gap-2 text-xs font-medium text-[#008069]">
          <span className="inline-flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{bannerSuccess}</span>
          </span>
          <button
            type="button"
            onClick={() => setBannerSuccess(null)}
            aria-label="Dismiss notice"
            className="p-1 hover:bg-black/5 rounded cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Add FAQ Form */}
      {showAddForm && (
        <form
          onSubmit={handleAddSubmit}
          className="bg-white border border-[#008069]/30 rounded-xl p-4 sm:p-5 space-y-3.5 shadow-xs"
        >
          <div className="flex items-center justify-between gap-2 border-b border-black/6 pb-2.5">
            <h4 className="text-sm font-semibold text-[#111b21]">Add New Shop FAQ</h4>
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              aria-label="Close add FAQ form"
              className="p-1.5 text-[#54656f] hover:bg-black/5 rounded-lg cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid sm:grid-cols-[1fr_160px] gap-3">
            <div>
              <label className="block text-xs font-medium text-[#54656f] mb-1">
                Question *
              </label>
              <input
                type="text"
                required
                value={newQuestion}
                onChange={(e) => setNewQuestion(e.target.value)}
                placeholder="e.g. Do you offer home delivery?"
                className="w-full rounded-lg border border-black/15 bg-white px-3 py-2 text-sm text-[#111b21]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#54656f] mb-1">
                Category
              </label>
              <select
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value)}
                className="w-full rounded-lg border border-black/15 bg-white px-3 py-2 text-sm text-[#111b21]"
              >
                {FAQ_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#54656f] mb-1">
              Answer (use Rs for currency, no staff names) *
            </label>
            <textarea
              required
              rows={3}
              value={newAnswer}
              onChange={(e) => setNewAnswer(e.target.value)}
              placeholder="e.g. Orders are packed for counter pickup. Nearby delivery is available for orders above Rs 500."
              className="w-full rounded-lg border border-black/15 bg-white px-3 py-2 text-sm text-[#111b21]"
            />
          </div>

          {addError && (
            <div className="bg-[#FEF2F2] border border-[#FECACA] rounded-lg px-3 py-2 text-xs text-[#991B1B] flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-[#DC2626] shrink-0" />
              <span>{addError}</span>
            </div>
          )}

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="px-3.5 py-2 min-h-[40px] rounded-lg border border-black/12 bg-white text-xs font-medium text-[#54656f] hover:bg-[#F5F6F6] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isAdding}
              className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg bg-[#008069] hover:bg-[#006c58] text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
            >
              {isAdding ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Saving...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Save FAQ</span>
                </>
              )}
            </button>
          </div>
        </form>
      )}

      {/* FAQ List */}
      {faqs.length === 0 ? (
        <div className="bg-white border border-black/8 rounded-xl px-4 py-8 text-center text-xs text-[#667781]">
          No shop FAQs configured yet. Add common questions like shop timings, payment methods, or pickup rules.
        </div>
      ) : (
        <div className="space-y-3">
          {faqs.map((faq) => {
            const isEditing = editingId === faq.id;
            const isConfirmingDelete = confirmDeleteId === faq.id;
            const isBusy = savingId === faq.id || deletingId === faq.id;
            const err = rowError[faq.id];

            return (
              <article
                key={faq.id}
                className={`bg-white border rounded-xl p-4 space-y-3 shadow-2xs ${
                  faq.active ? 'border-black/10' : 'border-black/8 opacity-75'
                }`}
              >
                {isEditing ? (
                  <form onSubmit={(e) => handleSaveEdit(e, faq.id)} className="space-y-3">
                    <div className="grid sm:grid-cols-[1fr_150px] gap-3">
                      <div>
                        <label className="block text-[11px] font-medium text-[#54656f] mb-1">
                          Question *
                        </label>
                        <input
                          type="text"
                          required
                          value={editQuestion}
                          onChange={(e) => setEditQuestion(e.target.value)}
                          className="w-full rounded-lg border border-black/15 bg-white px-3 py-1.5 text-sm text-[#111b21]"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-[#54656f] mb-1">
                          Category
                        </label>
                        <select
                          value={editCategory}
                          onChange={(e) => setEditCategory(e.target.value)}
                          className="w-full rounded-lg border border-black/15 bg-white px-3 py-1.5 text-sm text-[#111b21]"
                        >
                          {FAQ_CATEGORIES.map((cat) => (
                            <option key={cat} value={cat}>
                              {cat}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-[#54656f] mb-1">
                        Answer *
                      </label>
                      <textarea
                        required
                        rows={3}
                        value={editAnswer}
                        onChange={(e) => setEditAnswer(e.target.value)}
                        className="w-full rounded-lg border border-black/15 bg-white px-3 py-1.5 text-sm text-[#111b21]"
                      />
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="inline-flex items-center gap-2 text-xs text-[#111b21] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={editActive}
                          onChange={(e) => setEditActive(e.target.checked)}
                          className="rounded border-black/20 text-[#008069] focus:ring-[#008069]"
                        />
                        <span>Active (used by customer shop assistant)</span>
                      </label>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="px-3 py-1.5 min-h-[36px] rounded-lg border border-black/12 bg-white text-xs font-medium text-[#54656f] cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={isBusy}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 min-h-[36px] rounded-lg bg-[#008069] hover:bg-[#006c58] text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
                        >
                          {savingId === faq.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          )}
                          <span>Save Changes</span>
                        </button>
                      </div>
                    </div>
                  </form>
                ) : (
                  <>
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-semibold text-[#008069]">
                            {faq.category || 'General'}
                          </span>
                          <span aria-hidden="true" className="text-black/20">
                            ·
                          </span>
                          <span
                            className={`font-medium ${
                              faq.active ? 'text-[#008069]' : 'text-[#667781]'
                            }`}
                          >
                            {faq.active ? 'Active' : 'Hidden'}
                          </span>
                          <span aria-hidden="true" className="text-black/20">
                            ·
                          </span>
                          <span className="text-[#667781] font-mono tabular-nums">
                            {faq.updatedAt}
                          </span>
                        </div>
                        <h4 className="text-sm font-semibold text-[#111b21]">{faq.question}</h4>
                        <p className="text-sm text-[#54656f] leading-relaxed">{faq.answer}</p>
                      </div>
                    </div>

                    {err && (
                      <div className="bg-[#FEF2F2] border border-[#FECACA] rounded-lg px-3 py-2 text-xs text-[#991B1B]">
                        {err}
                      </div>
                    )}

                    <div className="pt-2 border-t border-black/6 flex flex-wrap items-center justify-end gap-2">
                      {isConfirmingDelete ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-medium text-[#991B1B]">
                            Delete this FAQ?
                          </span>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-3 py-1.5 min-h-[34px] rounded-lg border border-black/12 bg-white text-xs font-medium text-[#54656f] cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleConfirmDelete(faq.id)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 min-h-[34px] rounded-lg bg-[#DC2626] hover:bg-[#B91C1C] text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
                          >
                            {deletingId === faq.id ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Trash2 className="w-3.5 h-3.5" />
                            )}
                            <span>Confirm Delete</span>
                          </button>
                        </div>
                      ) : (
                        <>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleToggleActive(faq)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-lg border border-black/12 bg-white hover:bg-[#F5F6F6] text-xs font-medium text-[#54656f] cursor-pointer"
                          >
                            {faq.active ? (
                              <>
                                <EyeOff className="w-3.5 h-3.5" />
                                <span>Hide</span>
                              </>
                            ) : (
                              <>
                                <Eye className="w-3.5 h-3.5 text-[#008069]" />
                                <span className="text-[#008069]">Activate</span>
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => beginEdit(faq)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-lg border border-black/12 bg-white hover:bg-[#F5F6F6] text-xs font-semibold text-[#111b21] cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5 text-[#54656f]" />
                            <span>Edit</span>
                          </button>

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => setConfirmDeleteId(faq.id)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-lg border border-[#FCA5A5] bg-white hover:bg-[#FEF2F2] text-xs font-semibold text-[#991B1B] cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Delete</span>
                          </button>
                        </>
                      )}
                    </div>
                  </>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
