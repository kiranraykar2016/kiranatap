import { FormEvent, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import { BOOTSTRAPPED_OWNER_EMAIL } from '../firebase';
import type { StaffAccessRecord } from '../types';

interface StaffAccessManagerProps {
  staffMembers: StaffAccessRecord[];
  canManageStaff: boolean;
  signedInEmail?: string | null;
  onAddStaff: (input: {
    email: string;
    displayName: string;
    role: 'admin' | 'staff';
  }) => Promise<{ ok: boolean; error?: string }>;
  onRemoveStaff: (record: StaffAccessRecord) => Promise<{ ok: boolean; error?: string }>;
}

export function StaffAccessManager({
  staffMembers,
  canManageStaff,
  signedInEmail,
  onAddStaff,
  onRemoveStaff,
}: StaffAccessManagerProps) {
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [role, setRole] = useState<'staff' | 'admin'>('staff');
  const [isSaving, setIsSaving] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!canManageStaff || isSaving) return;
    setFeedback(null);
    setIsSaving(true);
    try {
      const result = await onAddStaff({
        email: email.trim(),
        displayName: displayName.trim(),
        role,
      });
      if (result.ok) {
        setFeedback({
          type: 'success',
          text: `${displayName.trim()} (${email.trim().toLowerCase()}) can now sign in with Google as ${
            role === 'admin' ? 'Owner / Admin' : 'Shop Staff'
          }.`,
        });
        setEmail('');
        setDisplayName('');
        setRole('staff');
      } else {
        setFeedback({
          type: 'error',
          text: result.error || 'Could not save staff access.',
        });
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleRemove = async (record: StaffAccessRecord) => {
    if (!canManageStaff || removingId) return;
    setFeedback(null);
    setRemovingId(`${record.collectionName}:${record.id}`);
    try {
      const result = await onRemoveStaff(record);
      if (result.ok) {
        setFeedback({
          type: 'success',
          text: `Removed access for ${record.displayName} (${record.email}).`,
        });
      } else {
        setFeedback({
          type: 'error',
          text: result.error || 'Could not remove staff member.',
        });
      }
    } finally {
      setRemovingId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Privacy & Access Summary Banner */}
      <div className="bg-white border border-black/10 rounded-xl p-4 sm:p-5 flex items-start gap-3">
        <div className="w-10 h-10 rounded-xl bg-[#E7F6F2] text-[#008069] flex items-center justify-center shrink-0">
          <ShieldCheck className="w-5 h-5" aria-hidden="true" />
        </div>
        <div className="min-w-0 space-y-1">
          <h3 className="text-sm sm:text-base font-semibold text-[#111b21]">
            Authorized Shop Owners &amp; Staff
          </h3>
          <p className="text-xs sm:text-sm text-[#54656f] leading-relaxed">
            Anyone listed below can sign in with Google to approve or edit customer orders and
            manage shop inventory. Staff emails and roles are strictly internal and never appear in
            customer messages or receipts.
          </p>
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          role={feedback.type === 'error' ? 'alert' : 'status'}
          className={`rounded-xl px-4 py-3 text-xs sm:text-sm flex items-start gap-2.5 border ${
            feedback.type === 'success'
              ? 'bg-[#ECFDF5] border-[#A7F3D0] text-[#065F46]'
              : 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Add Staff by Google Email Form (Admins / Primary Owner only) */}
      {canManageStaff ? (
        <form
          onSubmit={handleSubmit}
          className="bg-white border border-black/10 rounded-xl p-4 sm:p-5 space-y-4"
        >
          <div className="flex items-center gap-2">
            <UserPlus className="w-4 h-4 text-[#008069]" aria-hidden="true" />
            <h4 className="text-sm font-semibold text-[#111b21]">
              Add Staff or Co-Owner by Google Email
            </h4>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="space-y-1 text-xs font-medium text-[#54656f]">
              <span>Google Email</span>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="staff.member@example.com"
                className="w-full rounded-lg border border-black/15 bg-[#F7F8FA] px-3 py-2 min-h-[40px] text-sm text-[#111b21] placeholder:text-[#8696A0] focus:outline-none focus:bg-white focus:border-[#008069] focus:ring-2 focus:ring-[#008069]/20"
              />
            </label>

            <label className="space-y-1 text-xs font-medium text-[#54656f]">
              <span>Staff Name &amp; Role</span>
              <input
                type="text"
                required
                maxLength={100}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="e.g. Karthik R. - Counter Staff"
                className="w-full rounded-lg border border-black/15 bg-[#F7F8FA] px-3 py-2 min-h-[40px] text-sm text-[#111b21] placeholder:text-[#8696A0] focus:outline-none focus:bg-white focus:border-[#008069] focus:ring-2 focus:ring-[#008069]/20"
              />
            </label>

            <label className="space-y-1 text-xs font-medium text-[#54656f]">
              <span>Permission Level</span>
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as 'staff' | 'admin')}
                className="w-full rounded-lg border border-black/15 bg-[#F7F8FA] px-3 py-2 min-h-[40px] text-sm text-[#111b21] focus:outline-none focus:bg-white focus:border-[#008069] focus:ring-2 focus:ring-[#008069]/20"
              >
                <option value="staff">Shop Staff (Orders &amp; Inventory)</option>
                <option value="admin">Owner / Admin (Full + Manage Staff)</option>
              </select>
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <p className="text-xs text-[#667781]">
              Access activates immediately when the staff member signs in with that verified Google
              account.
            </p>
            <button
              type="submit"
              disabled={isSaving || !email.trim() || !displayName.trim()}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 min-h-[40px] rounded-lg bg-[#008069] hover:bg-[#006B58] disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs sm:text-sm font-semibold transition-colors cursor-pointer"
            >
              {isSaving ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <UserPlus className="w-4 h-4" aria-hidden="true" />
              )}
              <span>{isSaving ? 'Saving...' : 'Grant Access'}</span>
            </button>
          </div>
        </form>
      ) : (
        <div className="bg-[#FFFBEB] border border-[#FDE68A] rounded-xl px-4 py-3 text-xs sm:text-sm text-[#92400E]">
          You are signed in as Shop Staff. Only the Primary Owner or an Admin can add or remove
          staff access.
        </div>
      )}

      {/* Active Access Roster */}
      <div className="bg-white border border-black/10 rounded-xl overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 border-b border-black/8 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-[#008069]" aria-hidden="true" />
            <h4 className="text-sm font-semibold text-[#111b21]">Active Access List</h4>
          </div>
          <span className="text-xs text-[#667781] tabular-nums">
            {1 + staffMembers.length} authorized
          </span>
        </div>

        <div className="divide-y divide-black/6">
          {/* Primary Owner Row (Permanently protected in Firestore rules) */}
          <div className="px-4 sm:px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 bg-[#F9FAFB]">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-sm font-semibold text-[#111b21]">Primary Shop Owner</span>
                <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-[#E7F6F2] text-[#006B58]">
                  Primary Owner
                </span>
                {signedInEmail?.toLowerCase() === BOOTSTRAPPED_OWNER_EMAIL.toLowerCase() && (
                  <span className="text-[11px] font-medium text-[#54656f]">(You)</span>
                )}
              </div>
              <p className="text-xs font-mono text-[#54656f] mt-0.5 break-all">
                {BOOTSTRAPPED_OWNER_EMAIL}
              </p>
            </div>
            <span className="text-xs text-[#667781]">Protected</span>
          </div>

          {staffMembers.length === 0 ? (
            <div className="px-4 sm:px-5 py-6 text-center text-xs sm:text-sm text-[#667781]">
              No additional staff or co-owner emails added yet.
            </div>
          ) : (
            staffMembers.map((member) => {
              const rowKey = `${member.collectionName}:${member.id}`;
              const isRemoving = removingId === rowKey;
              const isSelf =
                Boolean(signedInEmail) &&
                signedInEmail!.toLowerCase() === member.email.toLowerCase();

              return (
                <div
                  key={rowKey}
                  className="px-4 sm:px-5 py-3.5 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-semibold text-[#111b21]">
                        {member.displayName}
                      </span>
                      <span
                        className={`text-[11px] font-semibold px-2 py-0.5 rounded ${
                          member.collectionName === 'admins'
                            ? 'bg-[#EEF2FF] text-[#3730A3]'
                            : 'bg-[#F0F2F5] text-[#3B4A54]'
                        }`}
                      >
                        {member.collectionName === 'admins' ? 'Owner / Admin' : 'Shop Staff'}
                      </span>
                      {isSelf && (
                        <span className="text-[11px] font-medium text-[#54656f]">(You)</span>
                      )}
                    </div>
                    <p className="text-xs font-mono text-[#54656f] mt-0.5 break-all">
                      {member.email}
                    </p>
                    {(member.addedByEmail || member.createdAtDisplay) && (
                      <p className="text-[11px] text-[#8696A0] mt-0.5">
                        {member.addedByEmail ? `Added by ${member.addedByEmail}` : 'Added'}
                        {member.createdAtDisplay ? ` · ${member.createdAtDisplay}` : ''}
                      </p>
                    )}
                  </div>

                  {canManageStaff && (
                    <button
                      type="button"
                      disabled={isRemoving}
                      onClick={() => handleRemove(member)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] rounded-lg border border-black/12 bg-white hover:bg-[#FEF2F2] hover:border-[#FCA5A5] hover:text-[#991B1B] text-xs font-medium text-[#54656f] transition-colors disabled:opacity-50 cursor-pointer"
                    >
                      {isRemoving ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      <span>Remove</span>
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
