import React, { useState } from 'react';
import {
  X,
  CalendarDays,
  Plus,
  Trash2,
  MapPin,
  Shirt,
  Clock,
  Sparkles,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import {
  CalendarEvent,
  CalendarEventCategory,
  GirlfriendPersona,
  RealWorldContext,
} from '../types';
import {
  CALENDAR_CATEGORY_META,
  formatFrenchLongDate,
  getRelativeCountdownLabel,
  getTodayIsoFallback,
  partitionCalendarEvents,
} from '../services/calendarService';

interface CalendarModalProps {
  isOpen: boolean;
  onClose: () => void;
  girlfriend: GirlfriendPersona;
  context: RealWorldContext;
  events: CalendarEvent[];
  onAddEvent: (ev: Omit<CalendarEvent, 'id' | 'source' | 'createdAt'>) => void;
  onDeleteEvent: (id: string) => void;
  onSyncCalendarAI?: () => Promise<void>;
  onAdaptOutfitNow?: () => Promise<void>;
  isSyncingAI?: boolean;
  isAdaptingOutfit?: boolean;
  syncFeedback?: { ok: boolean; text: string } | null;
}

const CATEGORY_ORDER: CalendarEventCategory[] = [
  'meeting',
  'date',
  'trip',
  'birthday',
  'milestone',
  'secret',
  'daily',
];

export const CalendarModal: React.FC<CalendarModalProps> = ({
  isOpen,
  onClose,
  girlfriend,
  context,
  events,
  onAddEvent,
  onDeleteEvent,
  onSyncCalendarAI,
  onAdaptOutfitNow,
  isSyncingAI = false,
  isAdaptingOutfit = false,
  syncFeedback = null,
}) => {
  const todayIso = context.localDateKey || getTodayIsoFallback();
  const [date, setDate] = useState(todayIso);
  const [time, setTime] = useState('');
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<CalendarEventCategory>('date');
  const [location, setLocation] = useState('');
  const [outfitHint, setOutfitHint] = useState('');
  const [showPast, setShowPast] = useState(false);

  if (!isOpen) return null;

  const { todayEvents, upcomingEvents, pastEvents } = partitionCalendarEvents(events, todayIso);
  const nextMilestone = todayEvents[0] || upcomingEvents[0] || null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!date || !title.trim()) return;
    onAddEvent({
      date,
      time: time.trim() || undefined,
      title: title.trim(),
      category,
      location: location.trim() || undefined,
      outfitHint: outfitHint.trim() || undefined,
    });
    setTitle('');
    setTime('');
    setLocation('');
    setOutfitHint('');
  };

  const renderEventRow = (ev: CalendarEvent, isPast = false) => {
    const meta = CALENDAR_CATEGORY_META[ev.category] || CALENDAR_CATEGORY_META.date;
    const countdown = getRelativeCountdownLabel(ev.date, todayIso);
    const isToday = countdown === "Aujourd'hui";

    return (
      <div
        key={ev.id}
        className={`p-3.5 rounded-2xl border flex items-start justify-between gap-3 transition ${
          isToday
            ? 'bg-rose-950/25 border-rose-500/40'
            : isPast
            ? 'bg-slate-900/45 border-slate-800/70 opacity-80'
            : 'bg-slate-900/75 border-slate-800'
        }`}
      >
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-center gap-2 text-[11px] text-slate-400 flex-wrap tabular-nums">
            <span className={`font-semibold ${isToday ? 'text-rose-300' : isPast ? 'text-slate-400' : 'text-amber-300'}`}>
              {countdown}
            </span>
            <span aria-hidden="true">·</span>
            <span>{meta.shortLabel}</span>
            {ev.time && (
              <>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1 text-slate-300">
                  <Clock className="w-3 h-3 text-slate-400" />
                  {ev.time}
                </span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span className="text-slate-500">{ev.source === 'ai' ? 'Détecté par IA' : 'Ajout manuel'}</span>
          </div>

          <h4 className="text-sm font-semibold text-white leading-snug">{ev.title}</h4>

          {(ev.location || ev.outfitHint) && (
            <div className="flex items-center gap-3 text-[11px] text-slate-400 flex-wrap pt-0.5">
              {ev.location && (
                <span className="inline-flex items-center gap-1">
                  <MapPin className="w-3 h-3 text-rose-400 shrink-0" />
                  <span>{ev.location}</span>
                </span>
              )}
              {ev.outfitHint && (
                <span className="inline-flex items-center gap-1 text-rose-200/90">
                  <Shirt className="w-3 h-3 text-rose-400 shrink-0" />
                  <span>{ev.outfitHint}</span>
                </span>
              )}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => onDeleteEvent(ev.id)}
          aria-label={`Supprimer ${ev.title}`}
          className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:text-rose-400 hover:bg-slate-800/70 transition shrink-0 cursor-pointer"
        >
          <Trash2 className="w-4 h-4" />
        </button>
      </div>
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/80 backdrop-blur-md">
      <div className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-3xl bg-[#0f111a] border border-slate-800 shadow-2xl overflow-hidden text-slate-100">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800 bg-[#131622]/85 shrink-0 gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-400 shrink-0">
              <CalendarDays className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-white truncate">
                Calendrier Relationnel de {girlfriend.name}
              </h2>
              <p className="text-xs text-slate-400 truncate tabular-nums">
                {formatFrenchLongDate(todayIso)} · {context.city} ({upcomingEvents.length + todayEvents.length} à venir)
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer le calendrier"
            className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-slate-400 hover:text-white hover:bg-slate-800 transition shrink-0 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="p-5 sm:p-6 overflow-y-auto space-y-6 flex-1 text-slate-200">
          {/* Next Countdown Spotlight */}
          {nextMilestone && (
            <div className="p-4 rounded-2xl bg-[#141827] border border-slate-800 flex items-center justify-between gap-4 flex-wrap">
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="text-[11px] font-medium text-amber-300 tabular-nums">
                  Prochaine échéance · {getRelativeCountdownLabel(nextMilestone.date, todayIso)}
                </div>
                <div className="text-sm font-semibold text-white truncate">
                  {nextMilestone.title}
                </div>
                {nextMilestone.location && (
                  <div className="text-xs text-slate-400">{nextMilestone.location}</div>
                )}
              </div>

              {todayEvents.length > 0 && onAdaptOutfitNow && (
                <button
                  type="button"
                  onClick={() => onAdaptOutfitNow()}
                  disabled={isAdaptingOutfit}
                  className="px-4 py-2 min-h-[44px] rounded-xl bg-rose-600/25 hover:bg-rose-600/35 border border-rose-500/40 text-xs font-semibold text-rose-200 flex items-center gap-2 transition whitespace-nowrap shrink-0 disabled:opacity-50 cursor-pointer"
                >
                  {isAdaptingOutfit ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5" />
                  )}
                  <span>Adapter sa tenue à aujourd’hui</span>
                </button>
              )}
            </div>
          )}

          {/* Add New Dated Event Form */}
          <form onSubmit={handleSubmit} className="p-4 rounded-2xl bg-slate-900/60 border border-slate-800 space-y-3">
            <h3 className="text-xs font-semibold text-white">Ajouter une date ou un rendez-vous</h3>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Date</label>
                <input
                  type="date"
                  value={date}
                  onChange={e => setDate(e.target.value)}
                  required
                  className="w-full min-h-[44px] text-xs bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-100 focus:outline-none focus:border-rose-500 tabular-nums"
                />
              </div>

              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Heure (optionnel)</label>
                <input
                  type="time"
                  value={time}
                  onChange={e => setTime(e.target.value)}
                  className="w-full min-h-[44px] text-xs bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-100 focus:outline-none focus:border-rose-500 tabular-nums"
                />
              </div>

              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Catégorie</label>
                <select
                  value={category}
                  onChange={e => setCategory(e.target.value as CalendarEventCategory)}
                  className="w-full min-h-[44px] text-xs bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-100 focus:outline-none focus:border-rose-500"
                >
                  {CATEGORY_ORDER.map(cat => (
                    <option key={cat} value={cat}>
                      {CALENDAR_CATEGORY_META[cat].label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <input
              type="text"
              value={title}
              onChange={e => setTitle(e.target.value)}
              placeholder="Ex : Arrivée à Paris, Dîner romantique, Anniversaire..."
              required
              maxLength={80}
              className="w-full min-h-[44px] text-xs bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-100 focus:outline-none focus:border-rose-500"
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="text"
                value={location}
                onChange={e => setLocation(e.target.value)}
                placeholder="Lieu (ex : Paris, Restaurant Le Jules...)"
                maxLength={50}
                className="w-full min-h-[44px] text-xs bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-100 focus:outline-none focus:border-rose-500"
              />
              <input
                type="text"
                value={outfitHint}
                onChange={e => setOutfitHint(e.target.value)}
                placeholder="Tenue conseillée (ex : Robe noire chic)"
                maxLength={70}
                className="w-full min-h-[44px] text-xs bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-100 focus:outline-none focus:border-rose-500"
              />
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                className="px-4 py-2 min-h-[44px] rounded-xl bg-gradient-to-r from-rose-500 to-pink-600 hover:from-rose-600 hover:to-pink-700 text-xs font-semibold text-white flex items-center gap-1.5 transition whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Ajouter au calendrier</span>
              </button>
            </div>
          </form>

          {/* Today Events */}
          {todayEvents.length > 0 && (
            <section className="space-y-2.5">
              <h3 className="text-xs font-semibold text-rose-300">Aujourd’hui ({todayEvents.length})</h3>
              <div className="space-y-2">{todayEvents.map(ev => renderEventRow(ev, false))}</div>
            </section>
          )}

          {/* Upcoming Events */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-semibold text-white">
              Événements à venir ({upcomingEvents.length})
            </h3>
            {upcomingEvents.length === 0 ? (
              <p className="text-xs text-slate-500 py-2">
                Aucun événement futur daté pour l’instant. Mentionne un projet daté dans le chat (ex : « dans 3 semaines », « ce vendredi soir ») ou ajoute une date ci-dessus.
              </p>
            ) : (
              <div className="space-y-2">{upcomingEvents.map(ev => renderEventRow(ev, false))}</div>
            )}
          </section>

          {/* Past Events */}
          {pastEvents.length > 0 && (
            <section className="space-y-2.5 pt-2 border-t border-slate-800/80">
              <button
                type="button"
                onClick={() => setShowPast(prev => !prev)}
                className="text-xs font-medium text-slate-400 hover:text-slate-200 transition min-h-[40px] flex items-center gap-2 cursor-pointer"
              >
                <span>{showPast ? 'Masquer' : 'Afficher'} les dates passées ({pastEvents.length})</span>
              </button>
              {showPast && <div className="space-y-2">{pastEvents.map(ev => renderEventRow(ev, true))}</div>}
            </section>
          )}
        </div>

        {/* Feedback banner */}
        {syncFeedback && (
          <div
            className={`mx-6 mb-3 px-3.5 py-2 rounded-xl border text-xs shrink-0 ${
              syncFeedback.ok
                ? 'bg-emerald-950/50 border-emerald-500/40 text-emerald-200'
                : 'bg-amber-950/50 border-amber-500/40 text-amber-200'
            }`}
          >
            {syncFeedback.text}
          </div>
        )}

        {/* Footer */}
        <div className="px-6 py-4 border-t border-slate-800 bg-[#131622]/90 flex flex-wrap items-center justify-between gap-3 shrink-0">
          {onSyncCalendarAI ? (
            <button
              type="button"
              onClick={() => onSyncCalendarAI()}
              disabled={isSyncingAI}
              className="px-4 py-2 min-h-[44px] rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-white flex items-center gap-2 transition whitespace-nowrap shrink-0 disabled:opacity-50 cursor-pointer"
            >
              {isSyncingAI ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5 text-amber-300" />}
              <span>{isSyncingAI ? 'Analyse en cours...' : 'Extraire les dates des 50 derniers msgs'}</span>
            </button>
          ) : (
            <span className="text-xs text-slate-500">Décompte automatique injecté dans chaque réponse</span>
          )}
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 min-h-[44px] rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-white transition whitespace-nowrap shrink-0 cursor-pointer"
          >
            Fermer
          </button>
        </div>
      </div>
    </div>
  );
};
