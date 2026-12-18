import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  BadgeCheck,
  Bell,
  BellOff,
  CircleDashed,
  Eye,
  ImagePlus,
  Megaphone,
  Plus,
  Search,
  SendHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ChannelCategory,
  ChannelPostDTO,
  ChannelSummaryDTO,
  StatusAuthorGroupDTO,
  StatusStoryDTO,
  UserProfile,
} from '../shared/types.ts';
import { authFetch } from '../lib/firebase.ts';
import { getPulseSocket } from '../lib/socket.ts';
import { compressImageIfNeeded, uploadMediaResumable } from '../lib/mediaUpload.ts';
import { formatConversationDate } from '../lib/offlineQueue.ts';
import { formatStoryExpiry, t } from '../lib/i18n.ts';
import { Avatar } from './Avatar.tsx';
import {
  StatusComposerModal,
  StatusViewerModal,
  useAuthenticatedMediaUrl,
} from './StatusOverlays.tsx';
import { VerifiedBadge } from './VerifiedBadge.tsx';

const CHANNEL_CATEGORIES: ChannelCategory[] = [
  'General',
  'Tech',
  'Design',
  'News',
  'Sports',
  'Culture',
];

const QUICK_REACTIONS = ['👍', '❤️', '🔥', '🎉', '👀'];

function ChannelPostMedia({
  kind,
  mediaUrl,
  alt,
}: {
  kind: 'text' | 'image' | 'video';
  mediaUrl: string | null;
  alt: string;
}) {
  const blobUrl = useAuthenticatedMediaUrl(mediaUrl);
  if (kind === 'text' || !mediaUrl) return null;

  if (!blobUrl) {
    return (
      <div className="w-full h-48 rounded-xl bg-slate-100 dark:bg-slate-800/80 animate-pulse" />
    );
  }

  if (kind === 'video') {
    return (
      <video
        src={blobUrl}
        controls
        playsInline
        className="w-full max-h-80 rounded-xl bg-black object-contain"
      />
    );
  }

  return (
    <img
      src={blobUrl}
      alt={alt}
      referrerPolicy="no-referrer"
      className="w-full max-h-96 rounded-xl object-cover bg-slate-100 dark:bg-slate-800"
    />
  );
}

interface CreateChannelModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: (channel: ChannelSummaryDTO) => void;
}

function CreateChannelModal({ open, onClose, onCreated }: CreateChannelModalProps) {
  const [name, setName] = useState('');
  const [handle, setHandle] = useState('');
  const [handleTouched, setHandleTouched] = useState(false);
  const [category, setCategory] = useState<ChannelCategory>('General');
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  function handleNameChange(val: string) {
    setName(val);
    if (!handleTouched) {
      const slug = val
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 30);
      setHandle(slug);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await authFetch('/api/channels', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          handle: handle.trim(),
          category,
          description: description.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? 'Could not create channel.');
        return;
      }
      onCreated(data.channel);
      setName('');
      setHandle('');
      setHandleTouched(false);
      setDescription('');
      onClose();
    } catch {
      setError('Network error creating channel.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <h2 className="font-display font-semibold text-base text-[#0F172A] dark:text-[#F8FAFC]">
              Create broadcast channel
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              One-to-many announcements with emoji reactions
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {error && (
            <div className="px-3.5 py-2 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Channel name
            </label>
            <input
              type="text"
              required
              minLength={2}
              maxLength={80}
              value={name}
              onChange={(e) => handleNameChange(e.target.value)}
              placeholder="e.g. Nordic Design Dispatch"
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Handle
              </label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-mono text-slate-400">
                  @
                </span>
                <input
                  type="text"
                  required
                  minLength={3}
                  maxLength={32}
                  value={handle}
                  onChange={(e) => {
                    setHandleTouched(true);
                    setHandle(e.target.value);
                  }}
                  placeholder="nordic-design"
                  className="w-full pl-7 pr-3 py-2.5 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 text-sm font-mono focus:outline-none focus:border-indigo-500"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Category
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as ChannelCategory)}
                className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:border-indigo-500"
              >
                {CHANNEL_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Description
            </label>
            <textarea
              rows={3}
              maxLength={260}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="What updates will subscribers receive here?"
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 text-sm resize-none focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[42px] px-4 rounded-xl text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[42px] px-5 rounded-xl bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-600 disabled:opacity-50 text-white text-xs font-medium cursor-pointer"
            >
              {submitting ? 'Creating…' : 'Create channel'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface UpdatesViewProps {
  currentUser: UserProfile;
  myStories: StatusStoryDTO[];
  contactStatusGroups: StatusAuthorGroupDTO[];
  channels: ChannelSummaryDTO[];
  loading: boolean;
  onRefreshStatus: () => Promise<void>;
  onRefreshChannels: () => Promise<void>;
  onShowToast: (text: string) => void;
}

export function UpdatesView({
  currentUser,
  myStories,
  contactStatusGroups,
  channels,
  loading,
  onRefreshStatus,
  onRefreshChannels,
  onShowToast,
}: UpdatesViewProps) {
  const locale = currentUser.locale;
  const [composerOpen, setComposerOpen] = useState(false);
  const [createChannelOpen, setCreateChannelOpen] = useState(false);
  const [viewingGroup, setViewingGroup] = useState<StatusAuthorGroupDTO | null>(null);

  const [channelFilter, setChannelFilter] = useState<'following' | 'discover'>('following');
  const [channelSearch, setChannelSearch] = useState('');
  const [selectedChannelId, setSelectedChannelId] = useState<number | null>(null);

  const [posts, setPosts] = useState<ChannelPostDTO[]>([]);
  const [loadingPosts, setLoadingPosts] = useState(false);
  const [postDraft, setPostDraft] = useState('');
  const [postFile, setPostFile] = useState<File | null>(null);
  const [posting, setPosting] = useState(false);

  const postFileInputRef = useRef<HTMLInputElement | null>(null);
  const feedEndRef = useRef<HTMLDivElement | null>(null);

  const selectedChannel = channels.find((c) => c.id === selectedChannelId) ?? null;

  // Auto-select first channel on desktop if none selected
  useEffect(() => {
    if (
      selectedChannelId === null &&
      channels.length > 0 &&
      typeof window !== 'undefined' &&
      window.innerWidth >= 1024
    ) {
      const preferred = channels.find((c) => c.isSubscribed) ?? channels[0];
      setSelectedChannelId(preferred.id);
    }
  }, [channels, selectedChannelId]);

  // Load posts & subscribe to live Socket.IO channel room when selectedChannelId changes
  useEffect(() => {
    if (!selectedChannelId) {
      setPosts([]);
      return;
    }

    let active = true;
    setLoadingPosts(true);
    authFetch(`/api/channels/${selectedChannelId}/posts`)
      .then((res) => (res.ok ? res.json() : { posts: [] }))
      .then((data) => {
        if (active) setPosts(data.posts ?? []);
      })
      .finally(() => {
        if (active) setLoadingPosts(false);
      });

    const socket = getPulseSocket();
    if (socket?.connected) {
      socket.emit('channel:join', { channelId: selectedChannelId });
    }

    const onNewPost = (incoming: ChannelPostDTO) => {
      if (incoming.channelId !== selectedChannelId) return;
      setPosts((prev) => (prev.some((p) => p.id === incoming.id) ? prev : [...prev, incoming]));
    };

    const onPostDeleted = (payload: { channelId: number; postId: number }) => {
      if (payload.channelId !== selectedChannelId) return;
      setPosts((prev) => prev.filter((p) => p.id !== payload.postId));
    };

    const onReactionUpdated = (payload: { channelId: number; postId: number }) => {
      if (payload.channelId !== selectedChannelId) return;
      authFetch(`/api/channels/${selectedChannelId}/posts`)
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (active && data?.posts) setPosts(data.posts);
        })
        .catch(() => {});
    };

    socket?.on('channel:post', onNewPost);
    socket?.on('channel:post_deleted', onPostDeleted);
    socket?.on('channel:reaction', onReactionUpdated);

    return () => {
      active = false;
      socket?.emit('channel:leave', { channelId: selectedChannelId });
      socket?.off('channel:post', onNewPost);
      socket?.off('channel:post_deleted', onPostDeleted);
      socket?.off('channel:reaction', onReactionUpdated);
    };
  }, [selectedChannelId]);

  // Keep open own-status viewer synchronized if stories change
  useEffect(() => {
    if (viewingGroup?.isOwn) {
      if (myStories.length === 0) {
        setViewingGroup(null);
      } else {
        setViewingGroup({
          userId: currentUser.id,
          displayName: currentUser.displayName,
          username: currentUser.username,
          avatarUrl: currentUser.avatarUrl,
          isOwn: true,
          latestAt: myStories[myStories.length - 1].createdAt,
          unseenCount: 0,
          stories: myStories,
        });
      }
    }
  }, [myStories, currentUser.id, currentUser.displayName, currentUser.username, currentUser.avatarUrl, viewingGroup?.isOwn]);

  const myStatusGroup: StatusAuthorGroupDTO | null =
    myStories.length > 0
      ? {
          userId: currentUser.id,
          displayName: currentUser.displayName,
          username: currentUser.username,
          avatarUrl: currentUser.avatarUrl,
          isOwn: true,
          latestAt: myStories[myStories.length - 1].createdAt,
          unseenCount: 0,
          stories: myStories,
        }
      : null;

  const q = channelSearch.trim().toLowerCase();
  const filteredChannels = channels.filter((c) => {
    if (channelFilter === 'following' && !c.isSubscribed) return false;
    if (channelFilter === 'discover' && c.isSubscribed) return false;
    if (!q) return true;
    return (
      c.name.toLowerCase().includes(q) ||
      c.handle.toLowerCase().includes(q) ||
      c.category.toLowerCase().includes(q) ||
      c.description.toLowerCase().includes(q)
    );
  });

  async function handleFollowToggle(channel: ChannelSummaryDTO) {
    const method = channel.isSubscribed ? 'DELETE' : 'POST';
    const res = await authFetch(`/api/channels/${channel.id}/follow`, { method });
    if (res.ok) {
      await onRefreshChannels();
      onShowToast(channel.isSubscribed ? `Unfollowed ${channel.name}.` : `Following ${channel.name}.`);
    } else {
      const data = await res.json().catch(() => ({}));
      onShowToast(data.error ?? 'Could not update channel subscription.');
    }
  }

  async function handleMuteToggle(channel: ChannelSummaryDTO) {
    const res = await authFetch(`/api/channels/${channel.id}/mute`, {
      method: 'PATCH',
      body: JSON.stringify({ muted: !channel.muted }),
    });
    if (res.ok) {
      await onRefreshChannels();
      onShowToast(channel.muted ? 'Channel notifications unmuted.' : 'Channel muted.');
    }
  }

  async function handleDeleteChannel(channel: ChannelSummaryDTO) {
    const res = await authFetch(`/api/channels/${channel.id}`, { method: 'DELETE' });
    if (res.ok) {
      setSelectedChannelId(null);
      await onRefreshChannels();
      onShowToast('Channel deleted.');
    }
  }

  async function handlePublishBroadcast(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedChannel) return;
    if (!postDraft.trim() && !postFile) return;

    setPosting(true);
    try {
      let kind: 'text' | 'image' | 'video' = 'text';
      let mediaUploadId: string | null = null;

      if (postFile) {
        const isVideo = postFile.type.startsWith('video/');
        kind = isVideo ? 'video' : 'image';
        let uploadBlob: Blob = postFile;
        let fileName = postFile.name;
        let mimeType = postFile.type || 'image/jpeg';
        let width: number | null = null;
        let height: number | null = null;

        if (!isVideo) {
          const compressed = await compressImageIfNeeded(postFile);
          uploadBlob = compressed.blob;
          fileName = compressed.fileName;
          mimeType = compressed.mimeType;
          width = compressed.width;
          height = compressed.height;
        }

        const attachment = await uploadMediaResumable({
          blob: uploadBlob,
          fileName,
          mimeType,
          width,
          height,
        });
        mediaUploadId = attachment.uploadId;
      }

      const res = await authFetch(`/api/channels/${selectedChannel.id}/posts`, {
        method: 'POST',
        body: JSON.stringify({
          kind,
          body: postDraft.trim(),
          mediaUploadId,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        onShowToast(data.error ?? 'Could not publish broadcast.');
        return;
      }
      setPosts((prev) => (prev.some((p) => p.id === data.post.id) ? prev : [...prev, data.post]));
      setPostDraft('');
      setPostFile(null);
      onRefreshChannels();
      window.setTimeout(() => feedEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 60);
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Failed to publish broadcast.');
    } finally {
      setPosting(false);
    }
  }

  async function handleReactPost(postId: number, emoji: string) {
    const res = await authFetch(`/api/channels/posts/${postId}/react`, {
      method: 'POST',
      body: JSON.stringify({ emoji }),
    });
    if (res.ok) {
      const data = await res.json();
      setPosts((prev) =>
        prev.map((p) => (p.id === postId ? { ...p, reactions: data.reactions } : p)),
      );
    }
  }

  async function handleDeletePost(channelId: number, postId: number) {
    const res = await authFetch(`/api/channels/${channelId}/posts/${postId}`, {
      method: 'DELETE',
    });
    if (res.ok) {
      setPosts((prev) => prev.filter((p) => p.id !== postId));
      onRefreshChannels();
    }
  }

  async function handleDeleteStory(storyId: number) {
    const res = await authFetch(`/api/status/${storyId}`, { method: 'DELETE' });
    if (res.ok) {
      await onRefreshStatus();
      onShowToast('Status deleted.');
    }
  }

  const canPublishInSelected =
    selectedChannel?.myRole === 'owner' || selectedChannel?.myRole === 'admin';
  const mobileShowingFeed = selectedChannel !== null;

  return (
    <div className="flex-1 min-w-0 h-full flex bg-[#F8FAFC] dark:bg-[#090E1A] overflow-hidden">
      {/* Left Column: 24-Hour Status Strip + Broadcast Channels List */}
      <aside
        className={`${
          mobileShowingFeed ? 'hidden lg:flex' : 'flex'
        } w-full lg:w-[370px] xl:w-[400px] shrink-0 h-full bg-white dark:bg-[#111827] border-r border-slate-200 dark:border-slate-800 flex-col pb-mobile-nav lg:pb-0 animate-pulse-fade`}
      >
        {/* Header */}
        <header className="px-5 pt-5 pb-4 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h1 className="font-display text-xl font-bold tracking-tight text-[#0F172A] dark:text-[#F8FAFC]">
                {t(locale, 'updates.title')}
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {t(locale, 'updates.subtitle')}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setComposerOpen(true)}
              className="min-h-[40px] px-3.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-600 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{t(locale, 'updates.addStatus')}</span>
            </button>
          </div>
        </header>

        <div className="flex-1 overflow-y-auto">
          {/* 24-Hour Status Stories Rail */}
          <section className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                {t(locale, 'updates.recentUpdates')}
              </h2>
              <span className="text-[11px] font-mono tabular-nums text-slate-400">24h</span>
            </div>

            <div className="flex items-start gap-3.5 overflow-x-auto pb-1">
              {/* My Status Card */}
              <div className="flex flex-col items-center gap-1.5 w-16 shrink-0">
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => {
                      if (myStatusGroup) setViewingGroup(myStatusGroup);
                      else setComposerOpen(true);
                    }}
                    className={`rounded-full p-0.5 border-2 transition-transform active:scale-95 cursor-pointer ${
                      myStories.length > 0
                        ? 'border-indigo-600 dark:border-indigo-400'
                        : 'border-dashed border-slate-300 dark:border-slate-700'
                    }`}
                    aria-label={t(locale, 'updates.myStatus')}
                  >
                    <Avatar
                      name={currentUser.displayName}
                      src={currentUser.avatarUrl}
                      size="md"
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() => setComposerOpen(true)}
                    className="absolute -bottom-0.5 -right-0.5 w-5 h-5 rounded-full bg-indigo-600 text-white border-2 border-white dark:border-[#111827] flex items-center justify-center cursor-pointer"
                    aria-label="Add status"
                    title="Add status"
                  >
                    <Plus className="w-3 h-3" />
                  </button>
                </div>
                <span className="text-[11px] font-medium text-[#0F172A] dark:text-[#F8FAFC] w-full flex items-center justify-center gap-0.5">
                  <span className="truncate">{t(locale, 'updates.myStatus')}</span>
                  {currentUser.verified && <VerifiedBadge size="xs" />}
                </span>
                {myStories.length > 0 && (
                  <span className="text-[10px] font-mono tabular-nums text-slate-400 -mt-1">
                    {myStories.length} active
                  </span>
                )}
              </div>

              {/* Contacts' Active Status Groups */}
              {contactStatusGroups.map((group) => (
                <button
                  key={group.userId}
                  type="button"
                  onClick={() => setViewingGroup(group)}
                  className="flex flex-col items-center gap-1.5 w-16 shrink-0 cursor-pointer group"
                >
                  <div
                    className={`rounded-full p-0.5 border-2 transition-transform group-active:scale-95 ${
                      group.unseenCount > 0
                        ? 'border-indigo-600 dark:border-indigo-400'
                        : 'border-slate-300 dark:border-slate-700'
                    }`}
                  >
                    <Avatar name={group.displayName} src={group.avatarUrl} size="md" />
                  </div>
                  <span className="text-[11px] font-medium text-[#0F172A] dark:text-[#F8FAFC] w-full flex items-center justify-center gap-0.5">
                    <span className="truncate">{group.displayName.split(' ')[0]}</span>
                    {group.verified && <VerifiedBadge size="xs" />}
                  </span>
                  <span className="text-[10px] font-mono tabular-nums text-slate-400 -mt-1">
                    {formatStoryExpiry(group.stories[group.stories.length - 1].expiresAt)}
                  </span>
                </button>
              ))}

              {myStories.length === 0 && contactStatusGroups.length === 0 && !loading && (
                <div className="flex-1 py-2 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  {t(locale, 'updates.noStories')}
                </div>
              )}
            </div>
          </section>

          {/* Broadcast Channels List */}
          <section className="p-4 space-y-3">
            <div className="flex items-center justify-between gap-2 px-1">
              <h2 className="font-display font-semibold text-sm text-[#0F172A] dark:text-[#F8FAFC]">
                {t(locale, 'updates.channels')}
              </h2>
              <button
                type="button"
                onClick={() => setCreateChannelOpen(true)}
                className="min-h-[34px] px-2.5 rounded-lg text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-500/15 inline-flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{t(locale, 'updates.createChannel')}</span>
              </button>
            </div>

            {/* Search Input */}
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={channelSearch}
                onChange={(e) => setChannelSearch(e.target.value)}
                placeholder="Search channels or @handles…"
                className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-100/80 dark:bg-[#090E1A] border border-transparent focus:border-indigo-500 text-xs text-[#0F172A] dark:text-[#F8FAFC] placeholder:text-slate-400 focus:outline-none"
              />
            </div>

            {/* Segmented Filter */}
            <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#090E1A]">
              <button
                type="button"
                onClick={() => setChannelFilter('following')}
                className={`min-h-[36px] rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  channelFilter === 'following'
                    ? 'bg-white dark:bg-[#1E293B] text-[#0F172A] dark:text-white shadow-xs'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {t(locale, 'updates.following')} (
                <span className="tabular-nums">
                  {channels.filter((c) => c.isSubscribed).length}
                </span>
                )
              </button>
              <button
                type="button"
                onClick={() => setChannelFilter('discover')}
                className={`min-h-[36px] rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  channelFilter === 'discover'
                    ? 'bg-white dark:bg-[#1E293B] text-[#0F172A] dark:text-white shadow-xs'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {t(locale, 'updates.discoverChannels')} (
                <span className="tabular-nums">
                  {channels.filter((c) => !c.isSubscribed).length}
                </span>
                )
              </button>
            </div>

            {/* Channel Rows */}
            {loading ? (
              <div className="space-y-2 py-2">
                {[1, 2, 3].map((i) => (
                  <div
                    key={i}
                    className="h-16 rounded-xl bg-slate-100 dark:bg-slate-800/60 animate-pulse"
                  />
                ))}
              </div>
            ) : filteredChannels.length === 0 ? (
              <div className="py-8 px-3 text-center space-y-2">
                <Megaphone className="w-6 h-6 text-slate-300 dark:text-slate-600 mx-auto" />
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  {channelFilter === 'following'
                    ? t(locale, 'updates.noChannels')
                    : 'No other public channels match your search yet.'}
                </p>
                {channelFilter === 'following' && channels.some((c) => !c.isSubscribed) && (
                  <button
                    type="button"
                    onClick={() => setChannelFilter('discover')}
                    className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                  >
                    Browse discoverable channels
                  </button>
                )}
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {filteredChannels.map((chan) => {
                  const isSelected = chan.id === selectedChannelId;
                  return (
                    <div
                      key={chan.id}
                      className={`py-2.5 px-2.5 rounded-xl flex items-center justify-between gap-2.5 transition-colors ${
                        isSelected
                          ? 'bg-indigo-50/80 dark:bg-indigo-500/15'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedChannelId(chan.id)}
                        className="flex-1 min-w-0 flex items-center gap-3 text-left cursor-pointer"
                      >
                        <div className="w-10 h-10 rounded-xl bg-indigo-600/10 dark:bg-indigo-500/20 text-indigo-600 dark:text-indigo-300 flex items-center justify-center shrink-0">
                          <Megaphone className="w-4 h-4" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1">
                            <p className="text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC] truncate">
                              {chan.name}
                            </p>
                            {chan.verified && (
                              <BadgeCheck className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                            )}
                          </div>
                          <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                            {chan.lastPostPreview || `@${chan.handle} · ${chan.category}`}
                          </p>
                          <p className="text-[11px] text-slate-400 tabular-nums mt-0.5">
                            {chan.subscriberCount}{' '}
                            {chan.subscriberCount === 1 ? 'follower' : 'followers'} · {chan.category}
                          </p>
                        </div>
                      </button>

                      {!chan.isSubscribed && (
                        <button
                          type="button"
                          onClick={() => handleFollowToggle(chan)}
                          className="min-h-[36px] px-3 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium shrink-0 cursor-pointer"
                        >
                          {t(locale, 'updates.follow')}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </aside>

      {/* Right Column: Selected Broadcast Channel Feed */}
      <main
        className={`${
          mobileShowingFeed ? 'flex' : 'hidden lg:flex'
        } flex-1 min-w-0 h-full flex-col bg-[#F8FAFC] dark:bg-[#090E1A]`}
      >
        {selectedChannel ? (
          <>
            {/* Channel Header */}
            <header className="h-16 px-4 sm:px-6 bg-white dark:bg-[#111827] border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => setSelectedChannelId(null)}
                  className="lg:hidden min-h-[44px] min-w-[44px] -ml-1.5 rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  aria-label="Back to updates"
                >
                  <ArrowLeft className="w-5 h-5" />
                </button>
                <div className="w-9 h-9 rounded-xl bg-indigo-600/10 dark:bg-indigo-500/20 text-indigo-600 dark:text-indigo-300 flex items-center justify-center shrink-0">
                  <Megaphone className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <h2 className="font-display font-semibold text-[15px] text-[#0F172A] dark:text-[#F8FAFC] truncate">
                      {selectedChannel.name}
                    </h2>
                    {selectedChannel.verified && (
                      <BadgeCheck className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                    )}
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 truncate tabular-nums">
                    @{selectedChannel.handle} · {selectedChannel.subscriberCount}{' '}
                    {selectedChannel.subscriberCount === 1 ? 'follower' : 'followers'} ·{' '}
                    {selectedChannel.category}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {selectedChannel.isSubscribed && (
                  <button
                    type="button"
                    onClick={() => handleMuteToggle(selectedChannel)}
                    className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    aria-label={selectedChannel.muted ? 'Unmute channel' : 'Mute channel'}
                    title={selectedChannel.muted ? 'Unmute channel' : 'Mute channel'}
                  >
                    {selectedChannel.muted ? (
                      <BellOff className="w-4 h-4" />
                    ) : (
                      <Bell className="w-4 h-4" />
                    )}
                  </button>
                )}

                {selectedChannel.myRole === 'owner' ? (
                  <button
                    type="button"
                    onClick={() => handleDeleteChannel(selectedChannel)}
                    className="min-h-[40px] px-3 rounded-xl text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 inline-flex items-center gap-1.5 cursor-pointer"
                    title="Delete channel"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Delete</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleFollowToggle(selectedChannel)}
                    className={`min-h-[38px] px-4 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                      selectedChannel.isSubscribed
                        ? 'border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                        : 'bg-indigo-600 hover:bg-indigo-700 text-white'
                    }`}
                  >
                    {selectedChannel.isSubscribed
                      ? t(locale, 'updates.following')
                      : t(locale, 'updates.follow')}
                  </button>
                )}
              </div>
            </header>

            {/* Channel Description Strip */}
            {selectedChannel.description && (
              <div className="px-5 py-2.5 bg-white/80 dark:bg-[#111827]/70 border-b border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400">
                {selectedChannel.description}
              </div>
            )}

            {/* Posts Feed */}
            <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-6">
              <div className="max-w-2xl mx-auto space-y-4">
                {loadingPosts ? (
                  <div className="space-y-3">
                    {[1, 2].map((i) => (
                      <div
                        key={i}
                        className="h-32 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 animate-pulse"
                      />
                    ))}
                  </div>
                ) : posts.length === 0 ? (
                  <div className="py-16 text-center space-y-2">
                    <Megaphone className="w-8 h-8 text-slate-300 dark:text-slate-700 mx-auto" />
                    <h3 className="font-display text-base font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                      No broadcasts yet
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xs mx-auto leading-relaxed">
                      {canPublishInSelected
                        ? 'Publish your first text, photo, or video update below to notify followers.'
                        : 'Updates posted by channel admins will appear here in real time.'}
                    </p>
                  </div>
                ) : (
                  posts.map((post) => (
                    <article
                      key={post.id}
                      className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-3"
                    >
                      <ChannelPostMedia
                        kind={post.kind}
                        mediaUrl={post.mediaUrl}
                        alt={post.body || selectedChannel.name}
                      />

                      {post.body && (
                        <p className="text-sm text-[#0F172A] dark:text-[#F8FAFC] leading-relaxed whitespace-pre-wrap break-words">
                          {post.body}
                        </p>
                      )}

                      {/* Reactions + Metadata Footer */}
                      <div className="pt-2 border-t border-slate-100 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {QUICK_REACTIONS.map((emoji) => {
                            const agg = post.reactions.find((r) => r.emoji === emoji);
                            return (
                              <button
                                key={emoji}
                                type="button"
                                onClick={() => handleReactPost(post.id, emoji)}
                                className={`min-h-[32px] px-2 rounded-lg text-xs inline-flex items-center gap-1 transition-colors cursor-pointer ${
                                  agg?.reactedByMe
                                    ? 'bg-indigo-50 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-200 border border-indigo-200 dark:border-indigo-500/40'
                                    : 'bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 border border-transparent'
                                }`}
                              >
                                <span>{emoji}</span>
                                {agg && agg.count > 0 && (
                                  <span className="font-mono text-[11px] tabular-nums">
                                    {agg.count}
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>

                        <div className="flex items-center gap-2 text-[11px] text-slate-400 tabular-nums">
                          <span className="inline-flex items-center gap-1">
                            <Eye className="w-3.5 h-3.5" />
                            {post.viewCount}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{formatConversationDate(post.createdAt)}</span>
                          {canPublishInSelected && (
                            <button
                              type="button"
                              onClick={() => handleDeletePost(selectedChannel.id, post.id)}
                              className="p-1 text-slate-400 hover:text-rose-500 cursor-pointer"
                              aria-label="Delete broadcast"
                              title="Delete broadcast"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    </article>
                  ))
                )}
                <div ref={feedEndRef} />
              </div>
            </div>

            {/* Admin Broadcast Composer or Read-Only Notice */}
            <div className="px-4 sm:px-6 py-3 bg-white dark:bg-[#111827] border-t border-slate-200 dark:border-slate-800 shrink-0">
              {canPublishInSelected ? (
                <form onSubmit={handlePublishBroadcast} className="max-w-2xl mx-auto space-y-2">
                  {postFile && (
                    <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-indigo-50 dark:bg-indigo-500/15 text-xs text-indigo-700 dark:text-indigo-200">
                      <span className="truncate">Attached: {postFile.name}</span>
                      <button
                        type="button"
                        onClick={() => setPostFile(null)}
                        className="p-0.5 cursor-pointer"
                        aria-label="Remove attachment"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}

                  <div className="flex items-end gap-2">
                    <input
                      ref={postFileInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp,video/mp4,video/webm"
                      className="hidden"
                      onChange={(e) => {
                        setPostFile(e.target.files?.[0] ?? null);
                        e.target.value = '';
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => postFileInputRef.current?.click()}
                      className="min-h-[44px] min-w-[44px] rounded-xl text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center shrink-0 cursor-pointer"
                      aria-label="Attach photo or video"
                      title="Attach photo or video"
                    >
                      <ImagePlus className="w-4 h-4" />
                    </button>
                    <textarea
                      rows={1}
                      value={postDraft}
                      onChange={(e) => setPostDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          handlePublishBroadcast(e);
                        }
                      }}
                      placeholder={`Broadcast an update to ${selectedChannel.name}…`}
                      className="flex-1 min-h-[44px] max-h-32 px-3.5 py-2.5 rounded-xl bg-slate-100/80 dark:bg-[#090E1A] border border-transparent focus:border-indigo-500 text-sm text-[#0F172A] dark:text-[#F8FAFC] placeholder:text-slate-400 resize-none focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={posting || (!postDraft.trim() && !postFile)}
                      className="min-h-[44px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-600 disabled:opacity-40 text-white text-xs font-medium inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                    >
                      <SendHorizontal className="w-4 h-4" />
                      <span className="hidden sm:inline">{posting ? 'Posting…' : 'Broadcast'}</span>
                    </button>
                  </div>
                </form>
              ) : (
                <p className="text-center text-xs text-slate-500 dark:text-slate-400 py-1">
                  Broadcast channel · Only channel admins can post updates. Tap any reaction above to
                  respond.
                </p>
              )}
            </div>
          </>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
            <div className="w-12 h-12 rounded-2xl bg-indigo-50 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
              <CircleDashed className="w-6 h-6" />
            </div>
            <h2 className="mt-4 font-display text-xl font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
              24-Hour Status &amp; Broadcast Channels
            </h2>
            <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400 max-w-sm leading-relaxed">
              Post photo, video, or text stories that expire automatically after 24 hours, or follow
              and run one-to-many broadcast channels.
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => setComposerOpen(true)}
                className="min-h-[44px] px-5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium cursor-pointer"
              >
                {t(locale, 'updates.addStatus')}
              </button>
              <button
                type="button"
                onClick={() => setCreateChannelOpen(true)}
                className="min-h-[44px] px-5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-sm font-medium cursor-pointer"
              >
                {t(locale, 'updates.createChannel')}
              </button>
            </div>
          </div>
        )}
      </main>

      {/* Modals */}
      <StatusComposerModal
        open={composerOpen}
        onClose={() => setComposerOpen(false)}
        onPublished={() => {
          onRefreshStatus();
          onShowToast('Status published for 24 hours.');
        }}
      />

      <CreateChannelModal
        open={createChannelOpen}
        onClose={() => setCreateChannelOpen(false)}
        onCreated={async (created) => {
          await onRefreshChannels();
          setChannelFilter('following');
          setSelectedChannelId(created.id);
          onShowToast(`Channel "${created.name}" created.`);
        }}
      />

      <StatusViewerModal
        group={viewingGroup}
        onClose={() => setViewingGroup(null)}
        onStoryViewed={() => {
          onRefreshStatus();
        }}
        onDeleteStory={handleDeleteStory}
      />
    </div>
  );
}
