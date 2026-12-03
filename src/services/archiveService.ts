import {
  ArchivedGirlfriendSnapshot,
  ArchivedGirlfriendSummary,
  ArchiveResetType,
  ChatMessage,
  ChatMode,
  GirlfriendPersona,
  LightweightMemory,
  RealWorldContext,
  SelfieItem,
  UserPersona,
} from '../types';

export interface ActiveStateSnapshotPayload {
  girlfriend: GirlfriendPersona;
  user: UserPersona;
  memory: LightweightMemory;
  selfies: SelfieItem[];
  messages: ChatMessage[];
  context?: RealWorldContext;
  chatMode?: ChatMode;
  isSpicyMode?: boolean;
}

export interface ArchivedPhotoEntry {
  id: string;
  url: string;
  kind: 'portrait' | 'selfie' | 'user_photo';
  title: string;
  caption?: string;
  timestamp?: string;
  outfitUsed?: string;
  isSpicy?: boolean;
}

export async function listArchives(): Promise<ArchivedGirlfriendSummary[]> {
  const res = await fetch('/api/archives');
  if (!res.ok) {
    throw new Error('Impossible de charger les archives.');
  }
  const data = await res.json();
  return Array.isArray(data.archives) ? data.archives : [];
}

export async function getArchiveDetail(archiveId: string): Promise<ArchivedGirlfriendSnapshot> {
  const res = await fetch(`/api/archives/${encodeURIComponent(archiveId)}`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Archive introuvable.');
  }
  const data = await res.json();
  if (!data.archive) {
    throw new Error('Archive invalide.');
  }
  return data.archive;
}

export async function createManualArchive(
  stateSnapshot: ActiveStateSnapshotPayload,
  resetType: ArchiveResetType = 'manual'
): Promise<ArchivedGirlfriendSummary> {
  const res = await fetch('/api/archives', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ stateSnapshot, resetType }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || "Impossible d'archiver cette compagne.");
  }
  const data = await res.json();
  return data.archive;
}

export async function restoreArchiveById(
  archiveId: string,
  options: {
    archiveCurrentFirst?: boolean;
    currentStateSnapshot?: ActiveStateSnapshotPayload;
  }
): Promise<{
  state: ActiveStateSnapshotPayload & Record<string, unknown>;
  archivedCurrentSummary?: ArchivedGirlfriendSummary | null;
}> {
  const res = await fetch(`/api/archives/${encodeURIComponent(archiveId)}/restore`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(options),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Impossible de restaurer cette archive.');
  }
  const data = await res.json();
  if (!data.state) {
    throw new Error('État restauré manquant.');
  }
  return {
    state: data.state,
    archivedCurrentSummary: data.archivedCurrentSummary || null,
  };
}

export async function deleteArchiveById(archiveId: string): Promise<void> {
  const res = await fetch(`/api/archives/${encodeURIComponent(archiveId)}`, {
    method: 'DELETE',
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || "Impossible de supprimer l'archive.");
  }
}

export function extractArchivePhotos(snapshot: ArchivedGirlfriendSnapshot): ArchivedPhotoEntry[] {
  const photos: ArchivedPhotoEntry[] = [];
  const seenUrls = new Set<string>();

  const pushPhoto = (entry: ArchivedPhotoEntry) => {
    const normalized = (entry.url || '').trim();
    if (!normalized || seenUrls.has(normalized)) return;
    seenUrls.add(normalized);
    photos.push(entry);
  };

  // 1. All selfies from album
  for (const s of snapshot.selfies || []) {
    pushPhoto({
      id: `selfie-${s.id}`,
      url: s.url,
      kind: 'selfie',
      title: s.scenarioTitle || 'Selfie',
      caption: s.caption,
      timestamp: s.timestamp,
      outfitUsed: s.outfitUsed,
      isSpicy: Boolean(s.isSpicy),
    });
  }

  // 2. Any selfies or user photos embedded inside chat messages (in case album missed one or was cleared)
  for (const m of snapshot.messages || []) {
    if (m.selfie?.url) {
      pushPhoto({
        id: `msg-selfie-${m.selfie.id || m.id}`,
        url: m.selfie.url,
        kind: 'selfie',
        title: m.selfie.scenarioTitle || 'Selfie en chat',
        caption: m.selfie.caption,
        timestamp: m.selfie.timestamp || m.timestamp,
        outfitUsed: m.selfie.outfitUsed,
        isSpicy: Boolean(m.selfie.isSpicy),
      });
    }
    if (m.userImage) {
      pushPhoto({
        id: `msg-user-${m.id}`,
        url: m.userImage,
        kind: 'user_photo',
        title: 'Photo envoyée dans le chat',
        caption: m.visionSummary || m.text || undefined,
        timestamp: m.timestamp,
      });
    }
  }

  // 3. Official Portrait Avatar
  if (snapshot.girlfriend?.appearance?.avatarUrl) {
    pushPhoto({
      id: 'portrait-avatar',
      url: snapshot.girlfriend.appearance.avatarUrl,
      kind: 'portrait',
      title: `Portrait officiel · ${snapshot.girlfriend.name}`,
      caption: snapshot.girlfriend.occupation || undefined,
      outfitUsed: snapshot.girlfriend.appearance.currentOutfitStyle,
    });
  }

  return photos;
}

export function formatArchiveDate(isoString: string): string {
  try {
    const dt = new Date(isoString);
    if (Number.isNaN(dt.getTime())) return isoString;
    return dt.toLocaleString('fr-FR', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return isoString;
  }
}
