import { useEffect, useState } from 'react';
import {
  ArrowRight,
  Check,
  Layers,
  Link2,
  Plus,
  Search,
  Users,
  X,
} from 'lucide-react';
import type { CommunitySummaryDTO, UserProfile } from '../shared/types.ts';
import { authFetch } from '../lib/firebase.ts';
import { Avatar } from './Avatar.tsx';

export function CreateGroupModal({
  open,
  communities,
  defaultCommunityId,
  onClose,
  onGroupCreated,
}: {
  open: boolean;
  communities: CommunitySummaryDTO[];
  defaultCommunityId?: number | null;
  onClose: () => void;
  onGroupCreated: (conversationId: number) => void;
}) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [communityId, setCommunityId] = useState<string>(
    defaultCommunityId ? String(defaultCommunityId) : '',
  );
  const [query, setQuery] = useState('');
  const [directory, setDirectory] = useState<UserProfile[]>([]);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setCommunityId(defaultCommunityId ? String(defaultCommunityId) : '');
  }, [defaultCommunityId, open]);

  useEffect(() => {
    if (!open) return;
    authFetch(`/api/users/search?q=${encodeURIComponent(query.trim())}`)
      .then((r) => (r.ok ? r.json() : { users: [] }))
      .then((data) => setDirectory(data.users ?? []))
      .catch(() => {});
  }, [open, query]);

  if (!open) return null;

  function toggleMember(uid: number) {
    setSelectedIds((prev) =>
      prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid],
    );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    setCreating(true);
    setError(null);
    try {
      const res = await authFetch('/api/groups', {
        method: 'POST',
        body: JSON.stringify({
          title: title.trim(),
          description: description.trim(),
          memberUserIds: selectedIds,
          communityId: communityId ? Number(communityId) : null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? 'Could not create group.');
        return;
      }
      setTitle('');
      setDescription('');
      setSelectedIds([]);
      onGroupCreated(data.conversationId);
      onClose();
    } catch {
      setError('Network error while creating group.');
    } finally {
      setCreating(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-lg bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-t-3xl sm:rounded-2xl overflow-hidden flex flex-col max-h-[88vh]"
      >
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <h3 className="font-display font-semibold text-base">New group</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Admin roles, polls, @mentions, and shareable invite links included
            </p>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 text-slate-400 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto flex-1">
          {error && (
            <div className="px-3.5 py-2 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Group name
            </label>
            <input
              type="text"
              required
              autoFocus
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Design Systems · Core"
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Description (optional)
            </label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Weekly updates, prototypes, and decisions"
              className="w-full px-3.5 py-2 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:border-indigo-500"
            />
          </div>

          {communities.length > 0 && (
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Community (optional)
              </label>
              <select
                value={communityId}
                onChange={(e) => setCommunityId(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:border-indigo-500"
              >
                <option value="">Standalone group</option>
                {communities.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-medium text-slate-600 dark:text-slate-400">
                Add initial members
              </label>
              <span className="text-xs font-mono tabular-nums text-slate-400">
                {selectedIds.length} selected
              </span>
            </div>
            <div className="relative mb-2">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter Pulse contacts…"
                className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-100/80 dark:bg-[#090E1A] text-sm focus:outline-none"
              />
            </div>

            <div className="max-h-44 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/70 rounded-xl border border-slate-200 dark:border-slate-800">
              {directory.length === 0 ? (
                <p className="p-3 text-xs text-slate-400 text-center">
                  You can create the group now and invite people later via invite link.
                </p>
              ) : (
                directory.map((person) => {
                  const checked = selectedIds.includes(person.id);
                  return (
                    <button
                      key={person.id}
                      type="button"
                      onClick={() => toggleMember(person.id)}
                      className="w-full px-3.5 py-2.5 flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/50 text-left cursor-pointer"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Avatar name={person.displayName} src={person.avatarUrl} size="xs" />
                        <div className="min-w-0">
                          <p className="text-xs font-medium truncate">{person.displayName}</p>
                          <p className="text-[11px] text-slate-400 truncate">
                            {person.username ? `@${person.username}` : person.email}
                          </p>
                        </div>
                      </div>
                      <span
                        className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 ${
                          checked
                            ? 'bg-indigo-600 border-indigo-600 text-white'
                            : 'border-slate-300 dark:border-slate-700'
                        }`}
                      >
                        {checked && <Check className="w-3 h-3" />}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>

        <div className="px-5 py-3.5 bg-slate-50 dark:bg-[#090E1A] border-t border-slate-200 dark:border-slate-800 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] px-4 rounded-xl text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={creating || !title.trim()}
            className="min-h-[40px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
          >
            <Users className="w-3.5 h-3.5" />
            <span>{creating ? 'Creating…' : 'Create group'}</span>
          </button>
        </div>
      </form>
    </div>
  );
}

export function JoinInviteModal({
  open,
  initialCode,
  onClose,
  onJoined,
}: {
  open: boolean;
  initialCode?: string;
  onClose: () => void;
  onJoined: (conversationId: number) => void;
}) {
  const [input, setInput] = useState(initialCode ?? '');
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (initialCode) setInput(initialCode);
  }, [initialCode]);

  if (!open) return null;

  async function handleJoin(e: React.FormEvent) {
    e.preventDefault();
    const raw = input.trim();
    if (!raw) return;
    // Extract invite code if user pasted full URL (?invite=CODE)
    const match = raw.match(/[?&]invite=([a-zA-Z0-9_-]+)/);
    const code = match ? match[1] : raw;

    setJoining(true);
    setError(null);
    try {
      const res = await authFetch(`/api/invites/${encodeURIComponent(code)}/join`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? 'Could not join group.');
        return;
      }
      setInput('');
      onJoined(data.conversationId);
      onClose();
    } catch {
      setError('Network error while joining group.');
    } finally {
      setJoining(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <form
        onSubmit={handleJoin}
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-md bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-t-3xl sm:rounded-2xl overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h3 className="font-display font-semibold text-base">Join group via invite</h3>
          <button type="button" onClick={onClose} className="p-1.5 text-slate-400 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3">
          {error && (
            <div className="px-3.5 py-2 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}
          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
            Invite link or code
          </label>
          <input
            type="text"
            required
            autoFocus
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Paste invite link or code…"
            className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 text-sm font-mono focus:outline-none focus:border-indigo-500"
          />
        </div>

        <div className="px-5 py-3.5 bg-slate-50 dark:bg-[#090E1A] border-t border-slate-200 dark:border-slate-800 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] px-4 rounded-xl text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={joining || !input.trim()}
            className="min-h-[40px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
          >
            <Link2 className="w-3.5 h-3.5" />
            <span>{joining ? 'Joining…' : 'Join group'}</span>
          </button>
        </div>
      </form>
    </div>
  );
}

export function CommunitiesModal({
  open,
  communities,
  onClose,
  onRefreshCommunities,
  onOpenGroup,
  onCreateGroupInCommunity,
}: {
  open: boolean;
  communities: CommunitySummaryDTO[];
  onClose: () => void;
  onRefreshCommunities: () => Promise<void>;
  onOpenGroup: (conversationId: number) => void;
  onCreateGroupInCommunity: (communityId: number) => void;
}) {
  const [creatingMode, setCreatingMode] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);

  if (!open) return null;

  async function handleCreateCommunity(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    try {
      const res = await authFetch('/api/communities', {
        method: 'POST',
        body: JSON.stringify({ name: name.trim(), description: description.trim() }),
      });
      if (res.ok) {
        setName('');
        setDescription('');
        setCreatingMode(false);
        await onRefreshCommunities();
      }
    } finally {
      setSaving(false);
    }
  }

  async function handleJoinAndOpen(communityId: number, groupId: number, isMember: boolean) {
    if (!isMember) {
      await authFetch(`/api/communities/${communityId}/groups/${groupId}/join`, { method: 'POST' });
      await onRefreshCommunities();
    }
    onOpenGroup(groupId);
    onClose();
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-t-3xl sm:rounded-2xl overflow-hidden flex flex-col max-h-[85vh]"
      >
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Layers className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
            <div>
              <h3 className="font-display font-semibold text-base">Communities</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Organize related groups under one hub with shared announcements
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 text-slate-400 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto flex-1 space-y-5">
          {!creatingMode ? (
            <button
              type="button"
              onClick={() => setCreatingMode(true)}
              className="w-full min-h-[44px] px-4 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 hover:border-indigo-500 text-xs font-medium text-indigo-600 dark:text-indigo-400 flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Create a new community</span>
            </button>
          ) : (
            <form
              onSubmit={handleCreateCommunity}
              className="p-4 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 space-y-3"
            >
              <p className="text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                New community
              </p>
              <input
                type="text"
                required
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Community name (e.g. Product Engineering)"
                className="w-full px-3.5 py-2 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:border-indigo-500"
              />
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Short description (optional)"
                className="w-full px-3.5 py-2 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:border-indigo-500"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setCreatingMode(false)}
                  className="px-3 py-1.5 rounded-lg text-xs text-slate-500 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving || !name.trim()}
                  className="px-4 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium cursor-pointer disabled:opacity-50"
                >
                  {saving ? 'Creating…' : 'Create'}
                </button>
              </div>
            </form>
          )}

          {communities.length === 0 ? (
            <div className="py-8 text-center">
              <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                No communities yet
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Create a community to bundle announcements and topic-based groups together.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {communities.map((comm) => (
                <div
                  key={comm.id}
                  className="rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden"
                >
                  <div className="px-4 py-3 bg-slate-50 dark:bg-[#090E1A] flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <h4 className="font-display font-semibold text-sm truncate">{comm.name}</h4>
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {comm.description || `${comm.groups.length} groups`} ·{' '}
                        <span className="font-mono tabular-nums">{comm.memberCount}</span>{' '}
                        {comm.memberCount === 1 ? 'member' : 'members'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onCreateGroupInCommunity(comm.id);
                      }}
                      className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700 text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:border-indigo-500 shrink-0 cursor-pointer"
                    >
                      + Add group
                    </button>
                  </div>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {comm.groups.map((g) => (
                      <button
                        key={g.id}
                        type="button"
                        onClick={() => handleJoinAndOpen(comm.id, g.id, g.isMember)}
                        className="w-full px-4 py-3 flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/50 text-left cursor-pointer"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-medium truncate">{g.title}</p>
                          <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                            {g.description || `${g.memberCount} members`}
                          </p>
                        </div>
                        <span className="text-xs font-medium text-indigo-600 dark:text-indigo-400 inline-flex items-center gap-1 shrink-0">
                          <span>{g.isMember ? 'Open' : 'Join'}</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
