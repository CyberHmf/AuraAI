import { CalendarEvent, CalendarEventCategory } from '../types';

const VALID_CATEGORIES = new Set<CalendarEventCategory>([
  'meeting',
  'trip',
  'date',
  'birthday',
  'milestone',
  'secret',
  'daily',
]);

export const CALENDAR_CATEGORY_META: Record<
  CalendarEventCategory,
  { label: string; shortLabel: string; accentClass: string }
> = {
  meeting: {
    label: 'Retrouvailles',
    shortLabel: 'Retrouvailles',
    accentClass: 'text-rose-300 border-rose-500/35 bg-rose-500/10',
  },
  trip: {
    label: 'Voyage / Vol',
    shortLabel: 'Voyage',
    accentClass: 'text-sky-300 border-sky-500/35 bg-sky-500/10',
  },
  date: {
    label: 'Rendez-vous / Soirée',
    shortLabel: 'Rendez-vous',
    accentClass: 'text-pink-300 border-pink-500/35 bg-pink-500/10',
  },
  birthday: {
    label: 'Anniversaire',
    shortLabel: 'Anniversaire',
    accentClass: 'text-amber-300 border-amber-500/35 bg-amber-500/10',
  },
  milestone: {
    label: 'Étape clé',
    shortLabel: 'Étape clé',
    accentClass: 'text-purple-300 border-purple-500/35 bg-purple-500/10',
  },
  secret: {
    label: 'Petit secret',
    shortLabel: 'Secret',
    accentClass: 'text-fuchsia-300 border-fuchsia-500/35 bg-fuchsia-500/10',
  },
  daily: {
    label: 'Quotidien / Pro',
    shortLabel: 'Quotidien',
    accentClass: 'text-slate-300 border-slate-600/50 bg-slate-800/70',
  },
};

export function normalizeCalendarCategory(raw?: string): CalendarEventCategory {
  const lower = (raw || '').trim().toLowerCase() as CalendarEventCategory;
  return VALID_CATEGORIES.has(lower) ? lower : 'date';
}

/**
 * Validates and normalizes a YYYY-MM-DD calendar date string without timezone drift.
 */
export function normalizeIsoDate(raw?: string): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const match = raw.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (y < 1950 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const probe = new Date(Date.UTC(y, m - 1, d));
  if (
    probe.getUTCFullYear() !== y ||
    probe.getUTCMonth() !== m - 1 ||
    probe.getUTCDate() !== d
  ) {
    return null;
  }
  return `${match[1]}-${match[2]}-${match[3]}`;
}

export function getTodayIsoFallback(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Computes exact day difference (targetIso - todayIso) using pure UTC date math.
 */
export function diffDaysIso(targetIso: string, todayIso: string): number {
  const a = normalizeIsoDate(targetIso);
  const b = normalizeIsoDate(todayIso);
  if (!a || !b) return 0;
  const [ay, am, ad] = a.split('-').map(Number);
  const [by, bm, bd] = b.split('-').map(Number);
  const msA = Date.UTC(ay, am - 1, ad);
  const msB = Date.UTC(by, bm - 1, bd);
  return Math.round((msA - msB) / 86400000);
}

export function formatFrenchShortDate(isoDate: string): string {
  const norm = normalizeIsoDate(isoDate);
  if (!norm) return isoDate;
  const [y, m, d] = norm.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return new Intl.DateTimeFormat('fr-FR', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(dt);
}

export function formatFrenchLongDate(isoDate: string): string {
  const norm = normalizeIsoDate(isoDate);
  if (!norm) return isoDate;
  const [y, m, d] = norm.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return new Intl.DateTimeFormat('fr-FR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(dt);
}

export function getRelativeCountdownLabel(targetIso: string, todayIso: string): string {
  const delta = diffDaysIso(targetIso, todayIso);
  if (delta === 0) return "Aujourd'hui";
  if (delta === 1) return 'Demain · J-1';
  if (delta > 1 && delta <= 45) return `J-${delta} · ${formatFrenchShortDate(targetIso)}`;
  if (delta > 45) return `Dans ${delta} j · ${formatFrenchShortDate(targetIso)}`;
  if (delta === -1) return 'Hier';
  return `Il y a ${Math.abs(delta)} j · ${formatFrenchShortDate(targetIso)}`;
}

export function partitionCalendarEvents(
  events: CalendarEvent[] = [],
  todayIso: string
): {
  todayEvents: CalendarEvent[];
  upcomingEvents: CalendarEvent[];
  pastEvents: CalendarEvent[];
} {
  const valid = events.filter(e => normalizeIsoDate(e.date) && e.title?.trim());
  const todayEvents: CalendarEvent[] = [];
  const upcomingEvents: CalendarEvent[] = [];
  const pastEvents: CalendarEvent[] = [];

  for (const ev of valid) {
    const delta = diffDaysIso(ev.date, todayIso);
    if (delta === 0) todayEvents.push(ev);
    else if (delta > 0) upcomingEvents.push(ev);
    else pastEvents.push(ev);
  }

  const byDateAsc = (a: CalendarEvent, b: CalendarEvent) => {
    const cmp = a.date.localeCompare(b.date);
    if (cmp !== 0) return cmp;
    return (a.time || '').localeCompare(b.time || '');
  };

  todayEvents.sort(byDateAsc);
  upcomingEvents.sort(byDateAsc);
  pastEvents.sort((a, b) => b.date.localeCompare(a.date));

  return { todayEvents, upcomingEvents, pastEvents };
}

function normalizeTitleTokens(title: string): Set<string> {
  return new Set(
    title
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter(w => w.length >= 3)
  );
}

function titlesLookSimilar(a: string, b: string): boolean {
  const normA = a.trim().toLowerCase();
  const normB = b.trim().toLowerCase();
  if (normA === normB || normA.includes(normB) || normB.includes(normA)) return true;
  const setA = normalizeTitleTokens(a);
  const setB = normalizeTitleTokens(b);
  if (setA.size === 0 || setB.size === 0) return false;
  let overlap = 0;
  for (const t of setA) {
    if (setB.has(t)) overlap++;
  }
  return overlap >= Math.max(1, Math.min(setA.size, setB.size) - 1);
}

/**
 * Merges incoming AI-extracted or manual events into the stored calendar without duplicates.
 */
export function mergeCalendarEvents(
  existing: CalendarEvent[] = [],
  incoming: Array<Partial<CalendarEvent>> = [],
  todayIso: string
): CalendarEvent[] {
  const next = existing
    .map(ev => {
      const normDate = normalizeIsoDate(ev.date);
      if (!normDate || !ev.title?.trim()) return null;
      return {
        ...ev,
        date: normDate,
        category: normalizeCalendarCategory(ev.category),
      };
    })
    .filter((ev): ev is CalendarEvent => Boolean(ev));

  for (const raw of incoming) {
    const normDate = normalizeIsoDate(raw.date);
    const cleanTitle = typeof raw.title === 'string' ? raw.title.replace(/\s+/g, ' ').trim().slice(0, 80) : '';
    if (!normDate || cleanTitle.length < 3) continue;

    // Match existing event on same date or within 2 days with similar topic (e.g. approximate date refined)
    const existingIdx = next.findIndex(ev => {
      const dayGap = Math.abs(diffDaysIso(ev.date, normDate));
      return dayGap <= 2 && titlesLookSimilar(ev.title, cleanTitle);
    });

    const cleanTime = typeof raw.time === 'string' && /^\d{1,2}:\d{2}$/.test(raw.time.trim())
      ? raw.time.trim().padStart(5, '0')
      : undefined;

    if (existingIdx !== -1) {
      const current = next[existingIdx];
      // Preserve manual event date/title if user edited it manually; enrich missing details
      next[existingIdx] = {
        ...current,
        date: current.source === 'manual' ? current.date : normDate,
        time: current.time || cleanTime,
        location: current.location || (typeof raw.location === 'string' ? raw.location.trim().slice(0, 50) : undefined),
        outfitHint: current.outfitHint || (typeof raw.outfitHint === 'string' ? raw.outfitHint.trim().slice(0, 70) : undefined),
        notes: current.notes || (typeof raw.notes === 'string' ? raw.notes.trim().slice(0, 140) : undefined),
      };
    } else {
      next.push({
        id: raw.id || `cal-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        date: normDate,
        ...(cleanTime ? { time: cleanTime } : {}),
        title: cleanTitle,
        category: normalizeCalendarCategory(raw.category),
        ...(typeof raw.location === 'string' && raw.location.trim()
          ? { location: raw.location.trim().slice(0, 50) }
          : {}),
        ...(typeof raw.outfitHint === 'string' && raw.outfitHint.trim()
          ? { outfitHint: raw.outfitHint.trim().slice(0, 70) }
          : {}),
        ...(typeof raw.notes === 'string' && raw.notes.trim()
          ? { notes: raw.notes.trim().slice(0, 140) }
          : {}),
        source: raw.source || 'ai',
        createdAt: raw.createdAt || todayIso,
      });
    }
  }

  // Keep upcoming/today + most recent past milestones capped at 50 events
  const { todayEvents, upcomingEvents, pastEvents } = partitionCalendarEvents(next, todayIso);
  return [...todayEvents, ...upcomingEvents.slice(0, 32), ...pastEvents.slice(0, 15)].slice(0, 50);
}

/**
 * Builds an ultra-compact dated calendar summary (~40-100 tokens) for LLM prompts.
 */
export function buildBoundedCalendarInjection(
  events: CalendarEvent[] = [],
  todayIso: string
): string[] {
  const { todayEvents, upcomingEvents, pastEvents } = partitionCalendarEvents(events, todayIso);
  const recentPast = pastEvents.filter(e => diffDaysIso(e.date, todayIso) >= -14).slice(0, 2);

  const selected = [
    ...todayEvents.slice(0, 3),
    ...upcomingEvents.slice(0, 5),
    ...recentPast,
  ];

  return selected.map(ev => {
    const countdown = getRelativeCountdownLabel(ev.date, todayIso);
    const timePart = ev.time ? ` à ${ev.time}` : '';
    const locPart = ev.location ? ` @ ${ev.location}` : '';
    const outfitPart = ev.outfitHint ? ` (tenue : ${ev.outfitHint})` : '';
    return `[${countdown}${timePart} | ${ev.date}] ${ev.title}${locPart}${outfitPart}`;
  });
}
