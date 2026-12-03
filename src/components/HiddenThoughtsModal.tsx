import React, { useEffect, useState } from 'react';
import { X, Eye, EyeOff, Sparkles, Loader2, Trash2, Lock, CheckCircle2 } from 'lucide-react';
import { GirlfriendPersona, HiddenThought } from '../types';

interface HiddenThoughtsModalProps {
  isOpen: boolean;
  onClose: () => void;
  girlfriend: GirlfriendPersona;
  thoughts: HiddenThought[];
  onAnalyzeNow: () => Promise<void>;
  onDeleteThought: (id: string) => void;
  onClearRevealed: () => void;
  isAnalyzing?: boolean;
}

export const HiddenThoughtsModal: React.FC<HiddenThoughtsModalProps> = ({
  isOpen,
  onClose,
  girlfriend,
  thoughts,
  onAnalyzeNow,
  onDeleteThought,
  onClearRevealed,
  isAnalyzing = false,
}) => {
  // Toujours reflouté par défaut à chaque ouverture du modal
  const [isUnblurred, setIsUnblurred] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setIsUnblurred(false);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const activeHidden = [...thoughts]
    .filter(t => t.status === 'hidden')
    .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));

  const revealedHistory = [...thoughts]
    .filter(t => t.status === 'revealed')
    .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));

  const totalCount = activeHidden.length + revealedHistory.length;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/85 backdrop-blur-md">
      <div className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-3xl bg-[#0e1019] border border-fuchsia-500/25 shadow-2xl shadow-fuchsia-950/30 overflow-hidden text-slate-100">

        {/* Header */}
        <div className="flex items-center justify-between px-5 sm:px-6 py-4 border-b border-slate-800/90 bg-gradient-to-r from-[#171226] via-[#131420] to-[#17111e] shrink-0 gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-fuchsia-500/15 border border-fuchsia-500/35 flex items-center justify-center text-fuchsia-300 shrink-0">
              {isUnblurred ? <Eye className="w-5 h-5" /> : <EyeOff className="w-5 h-5" />}
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-white truncate">
                Pensées cachées de {girlfriend.name}
              </h2>
              <p className="text-xs text-slate-400 truncate">
                Ce qu’elle pense tout bas sans l’écrire directement dans le chat
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setIsUnblurred(prev => !prev)}
              className={`px-3 py-1.5 rounded-xl text-xs font-medium border flex items-center gap-1.5 transition cursor-pointer ${
                isUnblurred
                  ? 'bg-slate-800/90 hover:bg-slate-700 text-slate-200 border-slate-700'
                  : 'bg-fuchsia-500/20 hover:bg-fuchsia-500/30 text-fuchsia-200 border-fuchsia-400/45 shadow-sm shadow-fuchsia-950/40'
              }`}
            >
              {isUnblurred ? (
                <>
                  <EyeOff className="w-3.5 h-3.5" />
                  <span className="hidden xs:inline">Reflouter</span>
                </>
              ) : (
                <>
                  <Eye className="w-3.5 h-3.5" />
                  <span className="hidden xs:inline">Tout déflouter</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Fermer"
              className="w-9 h-9 rounded-xl flex items-center justify-center text-slate-400 hover:text-white hover:bg-slate-800 transition cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Action Strip */}
        <div className="px-5 sm:px-6 py-2.5 border-b border-slate-800/70 bg-[#11131d] flex items-center justify-between gap-2 flex-wrap text-[11px] shrink-0">
          <div className="flex items-center gap-2 text-slate-400">
            <span>
              {activeHidden.length === 0
                ? 'Aucun non-dit actif pour le moment'
                : `${activeHidden.length} pensée${activeHidden.length > 1 ? 's' : ''} gardée${activeHidden.length > 1 ? 's' : ''} pour elle`}
            </span>
            {revealedHistory.length > 0 && (
              <span className="text-slate-600">
                · {revealedHistory.length} déjà avouée{revealedHistory.length > 1 ? 's' : ''}
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={() => void onAnalyzeNow()}
            disabled={isAnalyzing}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-fuchsia-950/50 hover:bg-fuchsia-900/50 border border-fuchsia-500/30 text-fuchsia-200 transition disabled:opacity-50 cursor-pointer"
          >
            {isAnalyzing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-fuchsia-300" />
            ) : (
              <Sparkles className="w-3.5 h-3.5 text-fuchsia-300" />
            )}
            <span>{isAnalyzing ? 'Analyse psychologique...' : 'Analyser les derniers échanges'}</span>
          </button>
        </div>

        {/* Scrollable Body with Panel-Wide Blur Veil */}
        <div className="relative flex-1 overflow-y-auto p-5 sm:p-6">
          {/* Privacy Veil when blurred */}
          {!isUnblurred && (
            <div className="sticky top-0 z-20 flex items-center justify-center min-h-[260px] py-10 px-4">
              <div className="w-full max-w-sm rounded-2xl bg-[#121421]/92 border border-fuchsia-500/35 p-6 text-center shadow-2xl backdrop-blur-md">
                <div className="w-11 h-11 mx-auto mb-3 rounded-2xl bg-fuchsia-500/15 border border-fuchsia-400/35 flex items-center justify-center text-fuchsia-300">
                  <Lock className="w-5 h-5" />
                </div>
                <h3 className="text-sm font-semibold text-white mb-1.5">
                  Jardin secret flouté par défaut
                </h3>
                <p className="text-xs text-slate-400 leading-relaxed mb-4">
                  Ses pensées intimes influencent déjà ses réponses et son jeu de pokerface dans le chat. Défloute le panneau si tu veux lire dans son esprit.
                </p>
                <button
                  type="button"
                  onClick={() => setIsUnblurred(true)}
                  className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-fuchsia-600 to-rose-600 hover:from-fuchsia-500 hover:to-rose-500 text-xs font-semibold text-white shadow-lg shadow-fuchsia-950/50 inline-flex items-center justify-center gap-2 transition active:scale-[0.99] cursor-pointer"
                >
                  <Eye className="w-4 h-4" />
                  <span>Déflouter tout le panneau</span>
                </button>
              </div>
            </div>
          )}

          {/* Thoughts Panel Content */}
          <div
            className={`space-y-6 transition-all duration-300 ${
              !isUnblurred
                ? 'blur-md opacity-45 select-none pointer-events-none -mt-[220px]'
                : 'blur-0 opacity-100'
            }`}
            aria-hidden={!isUnblurred}
          >
            {totalCount === 0 ? (
              <div className="rounded-2xl bg-slate-900/60 border border-slate-800/80 p-8 text-center">
                <p className="text-sm text-slate-300 font-medium mb-1">
                  Son esprit est encore calme et transparent
                </p>
                <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
                  Au fil de vos conversations, {girlfriend.name} gardera ici ce qu’elle retient par fierté, pudeur, désir caché ou pokerface.
                </p>
              </div>
            ) : (
              <>
                {/* Active Unspoken Thoughts */}
                <section className="space-y-3">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-fuchsia-300/80">
                    Ce qu’elle garde pour elle ({activeHidden.length})
                  </h3>

                  {activeHidden.length === 0 ? (
                    <div className="rounded-2xl bg-slate-900/50 border border-slate-800/70 p-4 text-xs text-slate-400 italic">
                      Elle n’a aucun non-dit actif en ce moment — elle s’est déjà livrée à toi.
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {activeHidden.map((item) => (
                        <article
                          key={item.id}
                          className="group relative rounded-2xl bg-gradient-to-br from-[#181426] to-[#12131d] border border-fuchsia-500/20 p-4 shadow-sm"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <p className="text-sm text-slate-100 leading-relaxed italic">
                              “{item.thought}”
                            </p>
                            <button
                              type="button"
                              onClick={() => onDeleteThought(item.id)}
                              title="Supprimer cette pensée"
                              aria-label="Supprimer cette pensée"
                              className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 transition opacity-70 group-hover:opacity-100 shrink-0 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          <div className="mt-2.5 flex items-center justify-between gap-2 text-[11px] text-slate-500">
                            <span className="truncate">
                              {item.pokerfaceContrast
                                ? `En apparence : ${item.pokerfaceContrast}`
                                : 'Non exprimé dans le chat'}
                            </span>
                            <span className="shrink-0 font-mono text-[10px] text-slate-500">
                              {item.createdAt}
                            </span>
                          </div>
                        </article>
                      ))}
                    </div>
                  )}
                </section>

                {/* Already Revealed / Confessed Thoughts */}
                {revealedHistory.length > 0 && (
                  <section className="space-y-3 pt-2 border-t border-slate-800/70">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-emerald-300/75 flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400/80" />
                        <span>Déjà avouées dans le chat ({revealedHistory.length})</span>
                      </h3>
                      <button
                        type="button"
                        onClick={onClearRevealed}
                        className="text-[11px] text-slate-500 hover:text-slate-300 transition cursor-pointer"
                      >
                        Effacer l’historique
                      </button>
                    </div>

                    <div className="space-y-2">
                      {revealedHistory.map((item) => (
                        <div
                          key={item.id}
                          className="rounded-xl bg-slate-900/50 border border-slate-800/70 px-3.5 py-3 flex items-start justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <p className="text-xs text-slate-300 italic leading-relaxed">
                              “{item.thought}”
                            </p>
                            <span className="text-[10px] text-emerald-400/75 mt-1 block">
                              Avouée {item.revealedAt ? `à ${item.revealedAt}` : 'dans la conversation'}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => onDeleteThought(item.id)}
                            title="Supprimer"
                            aria-label="Supprimer"
                            className="p-1 text-slate-600 hover:text-rose-400 transition shrink-0 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </section>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
