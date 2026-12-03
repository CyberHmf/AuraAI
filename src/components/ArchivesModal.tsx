import React, { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  ArrowLeft,
  BookHeart,
  CalendarDays,
  Camera,
  CheckCircle2,
  Download,
  Flame,
  Heart,
  Loader2,
  MessageSquareHeart,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  User as UserIcon,
  X,
} from 'lucide-react';
import {
  ArchivedGirlfriendSnapshot,
  ArchivedGirlfriendSummary,
  GirlfriendPersona,
} from '../types';
import {
  ArchivedPhotoEntry,
  extractArchivePhotos,
  formatArchiveDate,
  getArchiveDetail,
} from '../services/archiveService';

interface ArchivesModalProps {
  isOpen: boolean;
  onClose: () => void;
  archives: ArchivedGirlfriendSummary[];
  isLoadingList: boolean;
  activeGirlfriend: GirlfriendPersona;
  canArchiveCurrent: boolean;
  onRefreshList: () => Promise<void>;
  onArchiveCurrentNow: () => Promise<ArchivedGirlfriendSummary | null>;
  onRestoreArchive: (archiveId: string, archiveCurrentFirst: boolean) => Promise<void>;
  onDeleteArchive: (archiveId: string) => Promise<void>;
}

const RELATIONSHIP_LABELS: Record<string, string> = {
  girlfriend: 'Petite amie',
  crush: 'Crush',
  fiancée: 'Fiancée',
  friend_with_benefits: 'Complicité intime',
};

const RESET_TYPE_LABELS: Record<string, string> = {
  soft: 'Reset Soft',
  hard: 'Reset Hard',
  manual: 'Archive manuelle',
};

export const ArchivesModal: React.FC<ArchivesModalProps> = ({
  isOpen,
  onClose,
  archives,
  isLoadingList,
  activeGirlfriend,
  canArchiveCurrent,
  onRefreshList,
  onArchiveCurrentNow,
  onRestoreArchive,
  onDeleteArchive,
}) => {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ArchivedGirlfriendSnapshot | null>(null);
  const [isLoadingDetail, setIsLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<'photos' | 'chat' | 'memory'>('photos');
  const [photoFilter, setPhotoFilter] = useState<'all' | 'selfie' | 'spicy' | 'user_photo'>('all');
  const [lightboxPhoto, setLightboxPhoto] = useState<ArchivedPhotoEntry | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [archiveCurrentBeforeRestore, setArchiveCurrentBeforeRestore] = useState(true);
  const [isRestoring, setIsRestoring] = useState(false);
  const [isArchivingNow, setIsArchivingNow] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [feedbackBanner, setFeedbackBanner] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setLightboxPhoto(null);
      setConfirmDeleteId(null);
      setDetailError(null);
      return;
    }
    setArchiveCurrentBeforeRestore(true);
    void onRefreshList();
  }, [isOpen, onRefreshList]);

  useEffect(() => {
    if (!isOpen) return;
    if (!selectedId) {
      setDetail(null);
      return;
    }

    let cancelled = false;
    setIsLoadingDetail(true);
    setDetailError(null);
    setConfirmDeleteId(null);

    getArchiveDetail(selectedId)
      .then(snapshot => {
        if (!cancelled) {
          setDetail(snapshot);
        }
      })
      .catch(err => {
        if (!cancelled) {
          setDetailError(err instanceof Error ? err.message : "Impossible de charger l'archive.");
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoadingDetail(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, selectedId]);

  const filteredArchives = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return archives;
    return archives.filter(
      a =>
        a.name.toLowerCase().includes(q) ||
        a.occupation.toLowerCase().includes(q) ||
        (a.lastMessagePreview || '').toLowerCase().includes(q)
    );
  }, [archives, searchQuery]);

  const allPhotos = useMemo(() => {
    if (!detail) return [];
    return extractArchivePhotos(detail);
  }, [detail]);

  const filteredPhotos = useMemo(() => {
    return allPhotos.filter(p => {
      if (photoFilter === 'spicy') return Boolean(p.isSpicy);
      if (photoFilter === 'selfie') return p.kind === 'selfie' || p.kind === 'portrait';
      if (photoFilter === 'user_photo') return p.kind === 'user_photo';
      return true;
    });
  }, [allPhotos, photoFilter]);

  const realMessages = useMemo(() => {
    if (!detail?.messages) return [];
    return detail.messages.filter(m => !m.isSystemDivider);
  }, [detail]);

  if (!isOpen) return null;

  const handleArchiveNow = async () => {
    if (isArchivingNow) return;
    setIsArchivingNow(true);
    setFeedbackBanner(null);
    try {
      const created = await onArchiveCurrentNow();
      if (created) {
        setSelectedId(created.id);
        setFeedbackBanner(`${created.name} archivée avec toutes ses photos et échanges.`);
      }
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : "Erreur lors de l'archivage.");
    } finally {
      setIsArchivingNow(false);
    }
  };

  const handleRestore = async () => {
    if (!detail || isRestoring) return;
    setIsRestoring(true);
    setDetailError(null);
    try {
      await onRestoreArchive(detail.id, canArchiveCurrent && archiveCurrentBeforeRestore);
      onClose();
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : 'Erreur lors de la restauration.');
    } finally {
      setIsRestoring(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (isDeleting) return;
    setIsDeleting(true);
    setDetailError(null);
    try {
      await onDeleteArchive(id);
      if (selectedId === id) {
        setSelectedId(null);
        setDetail(null);
      }
      setConfirmDeleteId(null);
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : 'Erreur lors de la suppression.');
    } finally {
      setIsDeleting(false);
    }
  };

  const renderFormattedMessageText = (text: string) => {
    const parts = (text || '').split(/(\*[^*]+\*)/g);
    return parts.map((part, idx) => {
      if (part.startsWith('*') && part.endsWith('*')) {
        return (
          <em key={idx} className="block my-1 text-[11px] text-rose-300/90 not-italic opacity-90">
            * {part.slice(1, -1)} *
          </em>
        );
      }
      return <span key={idx}>{part}</span>;
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-5 bg-black/85 backdrop-blur-md">
      <div className="w-full max-w-6xl h-[92dvh] flex flex-col rounded-3xl bg-[#0f111a] border border-slate-800 shadow-2xl overflow-hidden text-slate-100">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-4 sm:px-6 py-3.5 sm:py-4 border-b border-slate-800 bg-[#131622]/90 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-400 shrink-0">
              <Archive className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-semibold text-white truncate">
                Mes Ex & Archives Complètes
              </h2>
              <p className="text-xs text-slate-400 truncate tabular-nums">
                {archives.length} archive{archives.length > 1 ? 's' : ''} sauvegardée{archives.length > 1 ? 's' : ''} · Photos, échanges & souvenirs préservés
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {canArchiveCurrent && (
              <button
                type="button"
                onClick={handleArchiveNow}
                disabled={isArchivingNow}
                className="min-h-[40px] px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-200 transition flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                title={`Créer un point de sauvegarde immédiat de ${activeGirlfriend.name}`}
              >
                {isArchivingNow ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-rose-400" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5 text-rose-400" />
                )}
                <span className="hidden sm:inline">Archiver {activeGirlfriend.name}</span>
                <span className="sm:hidden">Archiver</span>
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              className="w-10 h-10 rounded-xl flex items-center justify-center text-slate-400 hover:text-white hover:bg-slate-800 transition cursor-pointer"
              aria-label="Fermer les archives"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {feedbackBanner && (
          <div className="px-4 sm:px-6 py-2 bg-emerald-950/60 border-b border-emerald-500/30 text-xs text-emerald-300 flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>{feedbackBanner}</span>
            </div>
            <button
              type="button"
              onClick={() => setFeedbackBanner(null)}
              className="text-emerald-400 hover:text-emerald-200 text-xs cursor-pointer"
            >
              OK
            </button>
          </div>
        )}

        {/* Body: Master-Detail */}
        <div className="flex-1 flex min-h-0 overflow-hidden">
          {/* Left Column: Archive List */}
          <aside
            className={`${
              selectedId ? 'hidden md:flex' : 'flex'
            } w-full md:w-80 lg:w-96 flex-col border-r border-slate-800/80 bg-[#0c0e15] min-h-0 shrink-0`}
          >
            {archives.length >= 3 && (
              <div className="p-3 border-b border-slate-800/70 shrink-0">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={e => setSearchQuery(e.target.value)}
                    placeholder="Rechercher une ex..."
                    className="w-full bg-slate-900 border border-slate-800 rounded-xl pl-8 pr-3 py-2 text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-rose-500/50"
                  />
                </div>
              </div>
            )}

            <div className="flex-1 overflow-y-auto p-3 space-y-2">
              {isLoadingList && archives.length === 0 ? (
                <div className="py-12 flex flex-col items-center justify-center gap-2 text-xs text-slate-400">
                  <Loader2 className="w-5 h-5 animate-spin text-rose-400" />
                  <span>Chargement des archives...</span>
                </div>
              ) : filteredArchives.length === 0 ? (
                <div className="py-12 px-4 text-center space-y-2.5">
                  <div className="w-12 h-12 rounded-2xl bg-slate-900 border border-slate-800 flex items-center justify-center mx-auto text-slate-500">
                    <Archive className="w-5 h-5" />
                  </div>
                  <p className="text-sm font-medium text-slate-300">
                    {archives.length === 0 ? 'Aucune archive pour le moment' : 'Aucun résultat'}
                  </p>
                  <p className="text-xs text-slate-500 leading-relaxed">
                    À chaque Reset (Soft ou Hard), l'intégralité de ta compagne (photos, selfies, conversations, journal intime et calendrier) est sauvegardée ici automatiquement.
                  </p>
                </div>
              ) : (
                filteredArchives.map(item => {
                  const isActive = selectedId === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setSelectedId(item.id);
                        setActiveTab('photos');
                        setPhotoFilter('all');
                      }}
                      className={`w-full text-left p-3 rounded-2xl border transition cursor-pointer flex items-start gap-3 ${
                        isActive
                          ? 'bg-rose-500/12 border-rose-500/45 shadow-sm'
                          : 'bg-slate-900/55 border-slate-800/80 hover:border-slate-700 hover:bg-slate-900'
                      }`}
                    >
                      <div className="w-12 h-12 rounded-xl overflow-hidden bg-slate-950 border border-slate-800 shrink-0">
                        {item.avatarUrl ? (
                          <img
                            src={item.avatarUrl}
                            alt={item.name}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-slate-600">
                            <UserIcon className="w-5 h-5" />
                          </div>
                        )}
                      </div>

                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-white truncate">
                            {item.name}
                            <span className="text-slate-400 font-normal"> · {item.age} ans</span>
                          </span>
                          <span className="text-[10px] font-medium text-rose-300 shrink-0 tabular-nums">
                            {item.affectionScore}%
                          </span>
                        </div>

                        <div className="mt-0.5 text-[11px] text-slate-400 tabular-nums truncate">
                          {item.photoCount} photo{item.photoCount > 1 ? 's' : ''} · {item.messageCount} msg · {RESET_TYPE_LABELS[item.resetType] || 'Archive'}
                        </div>

                        <div className="mt-1 text-[10px] text-slate-500 tabular-nums">
                          {formatArchiveDate(item.archivedAt)}
                        </div>

                        {item.lastMessagePreview && (
                          <p className="mt-1.5 text-[11px] text-slate-400/90 line-clamp-1 italic">
                            “{item.lastMessagePreview}”
                          </p>
                        )}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </aside>

          {/* Right Column: Detail View */}
          <section
            className={`${
              selectedId ? 'flex' : 'hidden md:flex'
            } flex-1 flex-col min-w-0 min-h-0 bg-[#090b12]`}
          >
            {!selectedId ? (
              <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-3">
                <div className="w-14 h-14 rounded-2xl bg-slate-900 border border-slate-800 flex items-center justify-center text-rose-400/80">
                  <Heart className="w-6 h-6" />
                </div>
                <h3 className="text-sm font-semibold text-slate-200">
                  Sélectionne une ancienne Girlfriend
                </h3>
                <p className="text-xs text-slate-400 max-w-sm leading-relaxed">
                  Parcours ses anciennes photos et selfies, relis vos conversations passées, son journal intime, ou restaure-la d'un simple clic pour reprendre votre histoire là où elle s'est arrêtée.
                </p>
              </div>
            ) : isLoadingDetail ? (
              <div className="flex-1 flex flex-col items-center justify-center gap-2 text-xs text-slate-400">
                <Loader2 className="w-6 h-6 animate-spin text-rose-400" />
                <span>Ouverture du dossier d'archive...</span>
              </div>
            ) : detailError && !detail ? (
              <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-3">
                <p className="text-sm text-rose-400">{detailError}</p>
                <button
                  type="button"
                  onClick={() => setSelectedId(null)}
                  className="px-4 py-2 rounded-xl bg-slate-800 text-xs text-slate-200 cursor-pointer"
                >
                  Retour à la liste
                </button>
              </div>
            ) : detail ? (
              <>
                {/* Profile & Actions Header */}
                <div className="p-4 sm:p-5 border-b border-slate-800/80 bg-[#10131e]/80 shrink-0 space-y-3">
                  <div className="flex items-start justify-between gap-3 flex-wrap">
                    <div className="flex items-center gap-3 min-w-0">
                      <button
                        type="button"
                        onClick={() => setSelectedId(null)}
                        className="md:hidden w-10 h-10 rounded-xl bg-slate-900 border border-slate-800 flex items-center justify-center text-slate-300 shrink-0 cursor-pointer"
                        aria-label="Retour aux archives"
                      >
                        <ArrowLeft className="w-4 h-4" />
                      </button>

                      <div className="w-14 h-14 rounded-2xl overflow-hidden bg-black border border-rose-500/35 shrink-0">
                        {detail.avatarUrl ? (
                          <img
                            src={detail.avatarUrl}
                            alt={detail.name}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-slate-600">
                            <UserIcon className="w-6 h-6" />
                          </div>
                        )}
                      </div>

                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="text-base font-semibold text-white">{detail.name}</h3>
                          <span className="text-xs text-slate-400">
                            {detail.age} ans · {RELATIONSHIP_LABELS[detail.relationshipStatus] || detail.relationshipStatus}
                          </span>
                        </div>
                        <p className="text-xs text-slate-400 mt-0.5 truncate">
                          {detail.occupation || 'Compagne archivée'} · Tenue : {detail.girlfriend?.appearance?.currentOutfitStyle || '—'}
                        </p>
                        <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                          Archivée le {formatArchiveDate(detail.archivedAt)} · {RESET_TYPE_LABELS[detail.resetType]} · Affection {detail.affectionScore}%
                        </p>
                      </div>
                    </div>

                    {/* Restore + Delete controls */}
                    <div className="flex items-center gap-2 flex-wrap">
                      {confirmDeleteId === detail.id ? (
                        <div className="flex items-center gap-1.5 bg-red-950/50 border border-red-500/40 rounded-xl px-2.5 py-1.5">
                          <span className="text-[11px] text-red-200">Supprimer ?</span>
                          <button
                            type="button"
                            disabled={isDeleting}
                            onClick={() => handleDelete(detail.id)}
                            className="px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                          >
                            {isDeleting ? '...' : 'Oui'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-2 py-1 rounded-lg text-[11px] text-slate-300 hover:text-white cursor-pointer"
                          >
                            Non
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(detail.id)}
                          className="min-h-[40px] px-3 py-2 rounded-xl bg-slate-900 hover:bg-red-950/40 border border-slate-800 hover:border-red-500/40 text-xs text-slate-400 hover:text-red-300 transition flex items-center gap-1.5 cursor-pointer"
                          title="Supprimer définitivement cette archive"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span className="hidden sm:inline">Supprimer</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={handleRestore}
                        disabled={isRestoring}
                        className="min-h-[40px] px-4 py-2 rounded-xl bg-gradient-to-r from-rose-500 to-pink-600 hover:from-rose-600 hover:to-pink-700 text-white text-xs font-semibold shadow-md shadow-rose-500/20 transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        {isRestoring ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <RotateCcw className="w-3.5 h-3.5" />
                        )}
                        <span>Restaurer {detail.name}</span>
                      </button>
                    </div>
                  </div>

                  {canArchiveCurrent && (
                    <label className="flex items-center gap-2 text-[11px] text-slate-400 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={archiveCurrentBeforeRestore}
                        onChange={e => setArchiveCurrentBeforeRestore(e.target.checked)}
                        className="rounded border-slate-700 bg-slate-900 text-rose-500 focus:ring-rose-500"
                      />
                      <span>
                        Archiver d'abord <strong>{activeGirlfriend.name}</strong> (profil actuel) avant de restaurer {detail.name}
                      </span>
                    </label>
                  )}

                  {detailError && (
                    <p className="text-xs text-rose-400">{detailError}</p>
                  )}

                  {/* Tabs */}
                  <div className="flex items-center gap-2 pt-1 overflow-x-auto">
                    <button
                      type="button"
                      onClick={() => setActiveTab('photos')}
                      className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-medium transition flex items-center gap-1.5 whitespace-nowrap cursor-pointer tabular-nums ${
                        activeTab === 'photos'
                          ? 'bg-rose-500/20 text-rose-200 border border-rose-500/40'
                          : 'bg-slate-900/70 text-slate-400 hover:text-slate-200 border border-slate-800'
                      }`}
                    >
                      <Camera className="w-3.5 h-3.5 text-rose-400" />
                      <span>Photos ({allPhotos.length})</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setActiveTab('chat')}
                      className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-medium transition flex items-center gap-1.5 whitespace-nowrap cursor-pointer tabular-nums ${
                        activeTab === 'chat'
                          ? 'bg-rose-500/20 text-rose-200 border border-rose-500/40'
                          : 'bg-slate-900/70 text-slate-400 hover:text-slate-200 border border-slate-800'
                      }`}
                    >
                      <MessageSquareHeart className="w-3.5 h-3.5 text-pink-400" />
                      <span>Échanges ({realMessages.length})</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setActiveTab('memory')}
                      className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-medium transition flex items-center gap-1.5 whitespace-nowrap cursor-pointer tabular-nums ${
                        activeTab === 'memory'
                          ? 'bg-rose-500/20 text-rose-200 border border-rose-500/40'
                          : 'bg-slate-900/70 text-slate-400 hover:text-slate-200 border border-slate-800'
                      }`}
                    >
                      <BookHeart className="w-3.5 h-3.5 text-purple-400" />
                      <span>Mémoire & Journal ({detail.diaryCount})</span>
                    </button>
                  </div>
                </div>

                {/* Tab Content */}
                <div className="flex-1 overflow-y-auto p-4 sm:p-5">
                  {/* TAB 1: PHOTOS */}
                  {activeTab === 'photos' && (
                    <div className="space-y-4">
                      {allPhotos.length > 0 && (
                        <div className="flex items-center gap-1.5 flex-wrap text-xs">
                          {(
                            [
                              ['all', `Toutes (${allPhotos.length})`],
                              ['selfie', 'Selfies & Portrait'],
                              ['spicy', 'Coquines 18+'],
                              ['user_photo', 'Photos envoyées'],
                            ] as const
                          ).map(([key, label]) => (
                            <button
                              key={key}
                              type="button"
                              onClick={() => setPhotoFilter(key)}
                              className={`px-3 py-1.5 rounded-xl border transition cursor-pointer ${
                                photoFilter === key
                                  ? 'bg-rose-500/20 border-rose-500/45 text-rose-200 font-medium'
                                  : 'bg-slate-900/70 border-slate-800 text-slate-400 hover:text-slate-200'
                              }`}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      )}

                      {filteredPhotos.length === 0 ? (
                        <div className="py-12 text-center text-xs text-slate-500">
                          Aucune photo dans cette catégorie pour {detail.name}.
                        </div>
                      ) : (
                        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                          {filteredPhotos.map(photo => (
                            <button
                              key={photo.id}
                              type="button"
                              onClick={() => setLightboxPhoto(photo)}
                              className="group relative aspect-[3/4] rounded-2xl overflow-hidden bg-slate-950 border border-slate-800 hover:border-rose-500/50 transition text-left cursor-pointer"
                            >
                              <img
                                src={photo.url}
                                alt={photo.title}
                                className="w-full h-full object-cover group-hover:scale-[1.03] transition duration-300"
                              />
                              <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/50 to-transparent p-2.5">
                                <div className="flex items-center gap-1">
                                  {photo.isSpicy && <Flame className="w-3 h-3 text-amber-400 shrink-0" />}
                                  <span className="text-[11px] font-medium text-white truncate">
                                    {photo.title}
                                  </span>
                                </div>
                                {photo.timestamp && (
                                  <span className="text-[10px] text-slate-300/80 block truncate">
                                    {photo.timestamp}
                                  </span>
                                )}
                              </div>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* TAB 2: CHAT REPLAY */}
                  {activeTab === 'chat' && (
                    <div className="space-y-3 max-w-3xl mx-auto">
                      {realMessages.length === 0 ? (
                        <p className="py-12 text-center text-xs text-slate-500">
                          Aucun message enregistré dans cette archive.
                        </p>
                      ) : (
                        realMessages.map(msg => {
                          const isUser = msg.sender === 'user';
                          return (
                            <div
                              key={msg.id}
                              className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                            >
                              <div
                                className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed border ${
                                  isUser
                                    ? 'bg-rose-600/20 border-rose-500/30 text-slate-100'
                                    : 'bg-slate-900/90 border-slate-800 text-slate-200'
                                }`}
                              >
                                {msg.userImage && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setLightboxPhoto({
                                        id: `chat-user-${msg.id}`,
                                        url: msg.userImage!,
                                        kind: 'user_photo',
                                        title: 'Photo envoyée dans le chat',
                                        caption: msg.visionSummary,
                                        timestamp: msg.timestamp,
                                      })
                                    }
                                    className="mb-2 block rounded-xl overflow-hidden border border-slate-700/70 max-w-[220px] cursor-pointer"
                                  >
                                    <img
                                      src={msg.userImage}
                                      alt="Photo partagée"
                                      className="w-full h-auto object-cover"
                                    />
                                  </button>
                                )}

                                {msg.selfie?.url && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setLightboxPhoto({
                                        id: `chat-selfie-${msg.selfie!.id || msg.id}`,
                                        url: msg.selfie!.url,
                                        kind: 'selfie',
                                        title: msg.selfie!.scenarioTitle || 'Selfie',
                                        caption: msg.selfie!.caption,
                                        timestamp: msg.selfie!.timestamp || msg.timestamp,
                                        outfitUsed: msg.selfie!.outfitUsed,
                                        isSpicy: Boolean(msg.selfie!.isSpicy),
                                      })
                                    }
                                    className="mb-2 block rounded-xl overflow-hidden border border-rose-500/30 max-w-[220px] cursor-pointer"
                                  >
                                    <img
                                      src={msg.selfie.url}
                                      alt={msg.selfie.scenarioTitle || 'Selfie'}
                                      className="w-full h-auto object-cover"
                                    />
                                  </button>
                                )}

                                <div className="whitespace-pre-wrap break-words">
                                  {renderFormattedMessageText(msg.text)}
                                </div>
                              </div>
                              <span className="text-[10px] text-slate-500 mt-1 px-1 tabular-nums">
                                {isUser ? detail.user?.nickname || 'Toi' : detail.name} · {msg.timestamp}
                              </span>
                            </div>
                          );
                        })
                      )}
                    </div>
                  )}

                  {/* TAB 3: MEMORY & DIARY */}
                  {activeTab === 'memory' && (
                    <div className="space-y-5 max-w-3xl mx-auto">
                      {/* Bio & Mood */}
                      <div className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800 space-y-2">
                        <div className="text-xs font-semibold text-white">Profil & État émotionnel</div>
                        {detail.girlfriend?.bio && (
                          <p className="text-xs text-slate-300 leading-relaxed">{detail.girlfriend.bio}</p>
                        )}
                        <p className="text-xs text-rose-300/90">
                          Dernière humeur : {detail.memory?.currentMood || '—'}
                        </p>
                      </div>

                      {/* Facts & Active Plans */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="p-4 rounded-2xl bg-slate-900/60 border border-slate-800 space-y-2">
                          <h4 className="text-xs font-semibold text-slate-200">
                            Ce qu'elle a retenu sur toi ({detail.memory?.factsAboutUser?.length || 0})
                          </h4>
                          {(detail.memory?.factsAboutUser || []).length === 0 ? (
                            <p className="text-xs text-slate-500">Aucun fait enregistré.</p>
                          ) : (
                            <ul className="space-y-1 text-xs text-slate-300 list-disc pl-4">
                              {detail.memory.factsAboutUser.map((f, i) => (
                                <li key={i}>{f}</li>
                              ))}
                            </ul>
                          )}
                        </div>

                        <div className="p-4 rounded-2xl bg-slate-900/60 border border-slate-800 space-y-2">
                          <h4 className="text-xs font-semibold text-slate-200">
                            Souvenirs, Projets & Délires
                          </h4>
                          <ul className="space-y-1 text-xs text-slate-300 list-disc pl-4">
                            {(detail.memory?.factsAboutUs || []).map((f, i) => (
                              <li key={`us-${i}`}>{f}</li>
                            ))}
                            {(detail.memory?.activePlans || []).map((p, i) => (
                              <li key={`plan-${i}`} className="text-amber-200/90">{p}</li>
                            ))}
                            {(detail.memory?.insideJokes || []).map((j, i) => (
                              <li key={`joke-${i}`} className="text-pink-200/90">{j}</li>
                            ))}
                          </ul>
                          {(detail.memory?.factsAboutUs?.length || 0) +
                            (detail.memory?.activePlans?.length || 0) +
                            (detail.memory?.insideJokes?.length || 0) ===
                            0 && <p className="text-xs text-slate-500">Aucun souvenir enregistré.</p>}
                        </div>
                      </div>

                      {/* Calendar events */}
                      {(detail.memory?.calendarEvents || []).length > 0 && (
                        <div className="p-4 rounded-2xl bg-slate-900/60 border border-slate-800 space-y-2">
                          <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-300">
                            <CalendarDays className="w-3.5 h-3.5" />
                            <span>Dates du calendrier ({detail.memory.calendarEvents!.length})</span>
                          </div>
                          <div className="space-y-1.5">
                            {detail.memory.calendarEvents!.map(ev => (
                              <div
                                key={ev.id}
                                className="text-xs text-slate-300 flex items-center justify-between gap-2 py-1 border-b border-slate-800/60 last:border-0 tabular-nums"
                              >
                                <span className="font-medium text-white">{ev.title}</span>
                                <span className="text-slate-400 shrink-0">
                                  {ev.date}
                                  {ev.time ? ` · ${ev.time}` : ''}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Diary Master Summary + Entries */}
                      <div className="space-y-2.5">
                        <h4 className="text-xs font-semibold text-slate-200">
                          Journal Intime ({detail.memory?.diaryEntries?.length || 0})
                        </h4>

                        {detail.memory?.diaryMasterSummary && (
                          <div className="p-4 rounded-2xl bg-purple-950/25 border border-purple-500/30 space-y-1">
                            <div className="text-[11px] font-semibold text-purple-300">
                              Chronique consolidée
                            </div>
                            <p className="text-xs text-slate-200 leading-relaxed whitespace-pre-wrap">
                              {detail.memory.diaryMasterSummary}
                            </p>
                          </div>
                        )}

                        {(detail.memory?.diaryEntries || []).map(entry => (
                          <div
                            key={entry.id}
                            className="p-4 rounded-2xl bg-slate-900/60 border border-slate-800 space-y-1.5"
                          >
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span className="font-semibold text-pink-200">{entry.title}</span>
                              <span className="text-[11px] text-slate-400 tabular-nums">
                                {entry.date} · {entry.time}
                              </span>
                            </div>
                            <p className="text-xs text-slate-300 leading-relaxed whitespace-pre-wrap">
                              {entry.content}
                            </p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </>
            ) : null}
          </section>
        </div>
      </div>

      {/* Lightbox for archived photos */}
      {lightboxPhoto && (
        <div
          className="fixed inset-0 z-[60] bg-black/95 flex items-center justify-center p-3 sm:p-6"
          onClick={() => setLightboxPhoto(null)}
        >
          <div
            className="max-w-3xl w-full max-h-[92dvh] flex flex-col items-center gap-3"
            onClick={e => e.stopPropagation()}
          >
            <div className="w-full flex items-center justify-between gap-3 text-white">
              <div className="min-w-0">
                <p className="text-sm font-semibold truncate">{lightboxPhoto.title}</p>
                <p className="text-xs text-slate-400 truncate">
                  {[lightboxPhoto.outfitUsed, lightboxPhoto.timestamp].filter(Boolean).join(' · ')}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={lightboxPhoto.url}
                  download={`${detail?.name || 'archive'}_${lightboxPhoto.id}.jpg`}
                  className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Télécharger</span>
                </a>
                <button
                  type="button"
                  onClick={() => setLightboxPhoto(null)}
                  className="w-10 h-10 rounded-xl bg-slate-800 hover:bg-slate-700 flex items-center justify-center text-slate-200 cursor-pointer"
                  aria-label="Fermer la photo"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <img
              src={lightboxPhoto.url}
              alt={lightboxPhoto.title}
              className="max-h-[75dvh] w-auto max-w-full rounded-2xl object-contain border border-slate-800 shadow-2xl"
            />

            {lightboxPhoto.caption && (
              <p className="text-xs text-slate-300 text-center max-w-xl bg-slate-900/80 border border-slate-800 rounded-xl px-4 py-2">
                {lightboxPhoto.caption}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
