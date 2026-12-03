import React from 'react';
import { X, BookHeart, Calendar, Feather, Sparkles, Loader2, Layers, CheckCircle2 } from 'lucide-react';
import { GirlfriendPersona, DiaryEntry } from '../types';

interface DiaryModalProps {
  isOpen: boolean;
  onClose: () => void;
  girlfriend: GirlfriendPersona;
  entries: DiaryEntry[];
  masterSummary?: string;
  lastDigestAt?: string;
  digestedIds?: string[];
  injectedDiaryTokens?: number;
  maxDiaryTokensBudget?: number;
  onAddNote?: (entry: Omit<DiaryEntry, 'id'>) => void;
  onGenerateAIDiary?: () => Promise<void>;
  onConsolidateDiary?: () => Promise<void>;
  onOpenCalendar?: () => void;
  isGeneratingDiary?: boolean;
  isConsolidatingDiary?: boolean;
  syncFeedback?: { ok: boolean; text: string } | null;
}

export const DiaryModal: React.FC<DiaryModalProps> = ({
  isOpen,
  onClose,
  girlfriend,
  entries,
  masterSummary,
  lastDigestAt,
  digestedIds = [],
  injectedDiaryTokens = 0,
  maxDiaryTokensBudget = 1210,
  onGenerateAIDiary,
  onConsolidateDiary,
  onOpenCalendar,
  isGeneratingDiary = false,
  isConsolidatingDiary = false,
  syncFeedback = null,
}) => {
  if (!isOpen) return null;

  const digestedSet = new Set(digestedIds);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/80 backdrop-blur-md">
      <div className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-3xl bg-[#0f111a] border border-slate-800 shadow-2xl overflow-hidden text-slate-100">
        
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800 bg-[#131622]/80 shrink-0 gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-pink-500/20 border border-pink-500/30 flex items-center justify-center text-pink-400">
              <BookHeart className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-white">Le Journal Intime de {girlfriend.name}</h2>
              <p className="text-xs text-slate-400">
                Plafond strict dans les prompts : ~{injectedDiaryTokens} / ~{maxDiaryTokensBudget} tokens max
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="w-9 h-9 rounded-xl flex items-center justify-center text-slate-400 hover:text-white hover:bg-slate-800 transition shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="p-6 overflow-y-auto space-y-4 flex-1 text-slate-200">
          {/* Consolidated Master Chronicle Card */}
          <div className="p-4 rounded-2xl bg-gradient-to-br from-purple-950/35 via-slate-900/90 to-rose-950/25 border border-purple-500/30 space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <Layers className="w-4 h-4 text-purple-300" />
                <span className="text-xs font-semibold text-white">
                  Chronique Globale Consolidée (Anti-saturation tokens)
                </span>
              </div>
              {lastDigestAt && (
                <span className="text-[10px] text-purple-300/80">
                  Compacté à {lastDigestAt}
                </span>
              )}
            </div>

            {masterSummary ? (
              <p className="text-xs text-purple-100/90 leading-relaxed italic bg-black/25 p-3 rounded-xl border border-purple-500/20">
                "{masterSummary}"
              </p>
            ) : (
              <p className="text-[11px] text-slate-400 leading-relaxed">
                Les 3 pages les plus récentes (jusqu’à 2 200 car.) sont injectées intégralement. Dès que le journal dépasse 8+ pages (ou 7 000 car.), les plus anciennes sont automatiquement fusionnées ici en une chronique riche et fidèle (~630 tokens max).
              </p>
            )}

            {onConsolidateDiary && entries.length >= 4 && (
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => onConsolidateDiary()}
                  disabled={isConsolidatingDiary || isGeneratingDiary}
                  className="px-3 py-1.5 rounded-xl bg-purple-500/20 hover:bg-purple-500/30 border border-purple-400/35 text-[11px] font-semibold text-purple-200 flex items-center gap-1.5 transition disabled:opacity-50 cursor-pointer"
                >
                  {isConsolidatingDiary ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Layers className="w-3.5 h-3.5" />}
                  <span>{isConsolidatingDiary ? 'Compression IA...' : 'Compacter les anciennes pages'}</span>
                </button>
              </div>
            )}
          </div>

          {entries.map((entry, idx) => {
            const isInjectedDirectly = idx < 3;
            const isDigested = digestedSet.has(entry.id);
            return (
              <div
                key={entry.id}
                className="p-5 rounded-2xl bg-gradient-to-br from-slate-900/90 to-[#141220]/80 border border-slate-800 shadow-sm relative overflow-hidden"
              >
                <div className="flex items-center justify-between text-xs text-slate-400 mb-2 gap-2 flex-wrap">
                  <div className="flex items-center gap-1.5 font-medium text-rose-300">
                    <Calendar className="w-3.5 h-3.5 text-rose-400" />
                    <span>{entry.date} · {entry.time}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {isInjectedDirectly ? (
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                        Active en contexte
                      </span>
                    ) : isDigested ? (
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-purple-500/15 text-purple-300 border border-purple-500/30 flex items-center gap-1">
                        <CheckCircle2 className="w-2.5 h-2.5" />
                        Dans la chronique
                      </span>
                    ) : null}
                    <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-rose-500/10 text-rose-300 border border-rose-500/20">
                      {entry.mood}
                    </span>
                  </div>
                </div>

                <h3 className="text-sm font-semibold text-white mb-2 flex items-center gap-1.5 font-display">
                  <Feather className="w-3.5 h-3.5 text-rose-400" />
                  <span>{entry.title}</span>
                </h3>

                <p className="text-xs text-slate-300 leading-relaxed italic bg-black/20 p-3.5 rounded-xl border border-slate-800/60">
                  "{entry.content}"
                </p>
              </div>
            );
          })}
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
          {onGenerateAIDiary ? (
            <button
              type="button"
              onClick={() => onGenerateAIDiary()}
              disabled={isGeneratingDiary || isConsolidatingDiary}
              className="px-4 py-2 rounded-xl bg-gradient-to-r from-rose-600/80 to-purple-600/80 hover:from-rose-500 hover:to-purple-500 text-xs font-semibold text-white flex items-center gap-1.5 transition active:scale-95 disabled:opacity-60 shadow-md shadow-rose-950/30 cursor-pointer"
            >
              {isGeneratingDiary ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
              <span>{isGeneratingDiary ? 'Rédaction en cours...' : 'Résumer les 50 derniers msgs avec l’IA'}</span>
            </button>
          ) : (
            <span className="text-[11px] text-slate-500">
              {girlfriend.name} écrit spontanément après vos conversations profondes
            </span>
          )}
          <div className="flex items-center gap-2">
            {onOpenCalendar && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenCalendar();
                }}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-amber-200 flex items-center gap-1.5 transition cursor-pointer"
              >
                <Calendar className="w-3.5 h-3.5 text-amber-300" />
                <span>Calendrier</span>
              </button>
            )}
            <button
              onClick={onClose}
              className="px-5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-white transition"
            >
              Fermer
            </button>
          </div>
        </div>

      </div>
    </div>
  );
};


