import React, { useState } from 'react';
import { X, Zap, Brain, Plus, Trash2, Heart, Flame, CalendarClock, CalendarDays, Sparkles, Loader2, Camera, EyeOff } from 'lucide-react';
import { LightweightMemory, LLMConfig, EmotionCategory } from '../types';

const EMOTION_BADGES: Record<EmotionCategory, { label: string; badgeClass: string }> = {
  tendresse: { label: 'Tendresse', badgeClass: 'bg-rose-500/20 text-rose-200 border-rose-500/40' },
  amour_profond: { label: 'Amour profond', badgeClass: 'bg-pink-500/25 text-pink-200 border-pink-400/50' },
  joie_complicite: { label: 'Joie complice', badgeClass: 'bg-emerald-500/20 text-emerald-200 border-emerald-500/40' },
  desir_coquin: { label: 'Désir coquin', badgeClass: 'bg-amber-500/25 text-amber-200 border-amber-400/50' },
  jalousie: { label: 'Jalousie', badgeClass: 'bg-red-500/25 text-red-200 border-red-400/50' },
  colere: { label: 'Colère', badgeClass: 'bg-orange-600/25 text-orange-200 border-orange-500/50' },
  tristesse: { label: 'Tristesse', badgeClass: 'bg-sky-500/20 text-sky-200 border-sky-400/40' },
  embarras: { label: 'Embarras', badgeClass: 'bg-fuchsia-500/20 text-fuchsia-200 border-fuchsia-400/40' },
  honte: { label: 'Honte / Pudeur', badgeClass: 'bg-purple-500/20 text-purple-200 border-purple-400/40' },
  manque: { label: 'Manque', badgeClass: 'bg-indigo-500/20 text-indigo-200 border-indigo-400/40' },
};

interface TokenMemoryModalProps {
  isOpen: boolean;
  onClose: () => void;
  memory: LightweightMemory;
  onUpdateMemory: (updated: LightweightMemory) => void;
  config: LLMConfig;
  onUpdateConfig: (updated: LLMConfig) => void;
  activeTokens: number;
  tokensSaved: number;
  savingsPercent: number;
  onSyncMemoryAI?: () => Promise<void>;
  onOpenCalendar?: () => void;
  onOpenHiddenThoughts?: () => void;
  isSyncingMemory?: boolean;
  syncFeedback?: { ok: boolean; text: string } | null;
}

export const TokenMemoryModal: React.FC<TokenMemoryModalProps> = ({
  isOpen,
  onClose,
  memory,
  onUpdateMemory,
  config,
  onUpdateConfig,
  activeTokens,
  tokensSaved,
  savingsPercent,
  onSyncMemoryAI,
  onOpenCalendar,
  onOpenHiddenThoughts,
  isSyncingMemory = false,
  syncFeedback = null,
}) => {
  const [newFact, setNewFact] = useState('');
  const [newPlan, setNewPlan] = useState('');
  const [newInsideJoke, setNewInsideJoke] = useState('');

  if (!isOpen) return null;

  const activePlans = memory.activePlans || [];
  const autoSpicyEnabled = memory.autoSpicyEnabled !== false;

  const handleAddFact = () => {
    if (newFact.trim()) {
      onUpdateMemory({
        ...memory,
        factsAboutUser: [...memory.factsAboutUser, newFact.trim()]
      });
      setNewFact('');
    }
  };

  const handleRemoveFact = (index: number) => {
    onUpdateMemory({
      ...memory,
      factsAboutUser: memory.factsAboutUser.filter((_, i) => i !== index)
    });
  };

  const handleAddPlan = () => {
    if (newPlan.trim()) {
      onUpdateMemory({
        ...memory,
        activePlans: [...activePlans, newPlan.trim()]
      });
      setNewPlan('');
    }
  };

  const handleRemovePlan = (index: number) => {
    onUpdateMemory({
      ...memory,
      activePlans: activePlans.filter((_, i) => i !== index)
    });
  };

  const handleAddJoke = () => {
    if (newInsideJoke.trim()) {
      onUpdateMemory({
        ...memory,
        insideJokes: [...memory.insideJokes, newInsideJoke.trim()]
      });
      setNewInsideJoke('');
    }
  };

  const handleRemoveJoke = (index: number) => {
    onUpdateMemory({
      ...memory,
      insideJokes: memory.insideJokes.filter((_, i) => i !== index)
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/80 backdrop-blur-md">
      <div className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-3xl bg-[#0f111a] border border-slate-800 shadow-2xl overflow-hidden text-slate-100">
        
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800 bg-[#131622]/80 shrink-0 gap-2">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-purple-500/20 border border-purple-500/30 flex items-center justify-center text-purple-400">
              <Brain className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-white">Mémoire Long Terme & Émotions IA</h2>
              <p className="text-xs text-slate-400">Extraction intelligente sur 50 messages, projets actifs & continuité émotionnelle</p>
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
        <div className="p-6 overflow-y-auto space-y-6 flex-1 text-slate-200">
          
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="p-3.5 rounded-2xl bg-slate-900/80 border border-slate-800">
              <span className="text-[11px] text-slate-400 font-medium block">Tokens Actifs par Tour</span>
              <div className="text-xl font-bold font-mono text-emerald-400 mt-1 tabular-nums">
                ~{activeTokens} <span className="text-xs font-normal text-slate-400">tokens</span>
              </div>
              <span className="text-[10px] text-slate-500 mt-0.5 block">Fenêtre active : {config.maxContextMessages} msgs</span>
            </div>

            <div className="p-3.5 rounded-2xl bg-slate-900/80 border border-slate-800">
              <span className="text-[11px] text-slate-400 font-medium block">Vs Historique Brut</span>
              <div className="text-xl font-bold font-mono text-rose-400 line-through mt-1 tabular-nums">
                ~{activeTokens + tokensSaved} <span className="text-xs font-normal text-slate-400">tokens</span>
              </div>
              <span className="text-[10px] text-slate-500 mt-0.5 block">Compression JSON intelligente</span>
            </div>

            <div className="p-3.5 rounded-2xl bg-gradient-to-br from-emerald-950/40 to-teal-950/30 border border-emerald-500/30">
              <span className="text-[11px] text-emerald-300 font-medium block flex items-center gap-1">
                <Zap className="w-3.5 h-3.5 text-emerald-400" /> Économie Réalisée
              </span>
              <div className="text-xl font-bold font-mono text-emerald-300 mt-1 tabular-nums">
                -{savingsPercent}%
              </div>
              <span className="text-[10px] text-emerald-400/80 mt-0.5 block">{tokensSaved} tokens épargnés</span>
            </div>
          </div>

          {/* Intimacy, Live Emotional State & Internal Thought */}
          <div className="p-4 rounded-2xl bg-slate-900/60 border border-slate-800 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Heart className="w-4 h-4 text-rose-400" />
                <span className="text-xs font-semibold text-white">Affection & État Émotionnel Réel</span>
              </div>
              <span className="text-xs font-mono font-bold text-rose-400 tabular-nums">
                {memory.affectionScore}/100
              </span>
            </div>
            <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden">
              <div 
                className="h-full bg-gradient-to-r from-rose-500 to-pink-500 rounded-full transition-all duration-500"
                style={{ width: `${Math.min(100, memory.affectionScore)}%` }}
              />
            </div>

            {memory.emotionalState && (
              <div className="space-y-1.5 pt-1">
                {memory.emotionalState.emotionCategory && EMOTION_BADGES[memory.emotionalState.emotionCategory] && (
                  <div className="flex items-center justify-between gap-2 pb-1 flex-wrap">
                    <span className="text-[11px] text-slate-400">Émotion dominante :</span>
                    <span className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${EMOTION_BADGES[memory.emotionalState.emotionCategory].badgeClass}`}>
                      {EMOTION_BADGES[memory.emotionalState.emotionCategory].label}
                    </span>
                  </div>
                )}
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-amber-300 flex items-center gap-1 font-medium">
                    <Flame className="w-3.5 h-3.5 text-amber-400" />
                    Tension & Désir : {memory.emotionalState.desireLevel}/100
                  </span>
                  <span className="text-slate-400">Intensité : {memory.emotionalState.intensity}/10</span>
                </div>
                <div className="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-amber-500 to-rose-600 rounded-full transition-all duration-500"
                    style={{ width: `${Math.min(100, memory.emotionalState.desireLevel)}%` }}
                  />
                </div>
                {memory.emotionalState.internalThought && (
                  <div className="mt-2 p-2.5 rounded-xl bg-black/30 border border-rose-500/20 text-[11px] text-rose-200/90 italic leading-relaxed">
                    💭 Pensée intime actuelle : "{memory.emotionalState.internalThought}"
                  </div>
                )}
              </div>
            )}

            <div className="text-[11px] text-slate-400 flex items-center justify-between gap-2 flex-wrap">
              <span>Humeur actuelle : <strong className="text-rose-300">{memory.currentMood}</strong></span>
              {onOpenHiddenThoughts && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenHiddenThoughts();
                  }}
                  className="inline-flex items-center gap-1.5 text-[11px] font-medium text-fuchsia-300 hover:text-fuchsia-200 transition cursor-pointer"
                >
                  <EyeOff className="w-3.5 h-3.5" />
                  <span>
                    Pensées cachées ({(memory.hiddenThoughts || []).filter(t => t.status === 'hidden').length})
                  </span>
                </button>
              )}
            </div>
          </div>

          {/* Autonomous Mode Coquin Switch + AI Sync Button */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="p-3.5 rounded-2xl bg-slate-900/60 border border-slate-800 flex items-center justify-between gap-3 cursor-pointer hover:border-amber-500/40 transition">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400 shrink-0">
                  <Flame className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <span className="text-xs font-semibold text-white block truncate">Mode Coquin autonome</span>
                  <span className="text-[10px] text-slate-400 block leading-tight">
                    Elle bascule d'elle-même en Mode Coquin si le désir monte
                  </span>
                </div>
              </div>
              <input
                type="checkbox"
                checked={autoSpicyEnabled}
                onChange={(e) => onUpdateMemory({ ...memory, autoSpicyEnabled: e.target.checked })}
                className="w-4 h-4 accent-amber-500 shrink-0 cursor-pointer"
              />
            </label>

            {onSyncMemoryAI && (
              <button
                type="button"
                onClick={() => onSyncMemoryAI()}
                disabled={isSyncingMemory}
                className="p-3.5 rounded-2xl bg-gradient-to-r from-purple-950/60 to-rose-950/50 border border-purple-500/35 hover:border-purple-400/60 text-left flex items-center gap-2.5 transition active:scale-[0.99] disabled:opacity-60 cursor-pointer"
              >
                <div className="w-8 h-8 rounded-xl bg-purple-500/20 border border-purple-400/30 flex items-center justify-center text-purple-300 shrink-0">
                  {isSyncingMemory ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                </div>
                <div className="min-w-0">
                  <span className="text-xs font-semibold text-white block truncate">
                    {isSyncingMemory ? 'Analyse IA en cours...' : 'Analyser les 50 derniers msgs'}
                  </span>
                  <span className="text-[10px] text-purple-200/70 block leading-tight">
                    Extraire faits, blagues, photos &amp; journal
                  </span>
                </div>
              </button>
            )}
          </div>

          {syncFeedback && (
            <div
              className={`px-3.5 py-2.5 rounded-xl border text-xs ${
                syncFeedback.ok
                  ? 'bg-emerald-950/50 border-emerald-500/40 text-emerald-200'
                  : 'bg-amber-950/50 border-amber-500/40 text-amber-200'
              }`}
            >
              {syncFeedback.text}
            </div>
          )}

          {/* Active Plans, Trips, Promises & Secrets */}
          <div>
            <div className="flex items-center justify-between mb-2 gap-2 flex-wrap">
              <h3 className="text-xs font-semibold text-white flex items-center gap-1.5">
                <CalendarClock className="w-3.5 h-3.5 text-amber-400" />
                <span>Projets, Promesses & Secrets actifs ({activePlans.length})</span>
              </h3>
              {onOpenCalendar ? (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenCalendar();
                  }}
                  className="text-[11px] font-medium text-amber-300 hover:text-amber-200 inline-flex items-center gap-1 transition cursor-pointer"
                >
                  <CalendarDays className="w-3.5 h-3.5" />
                  <span>Ouvrir le calendrier daté ({(memory.calendarEvents || []).length})</span>
                </button>
              ) : (
                <span className="text-[10px] text-amber-300/80">Priorité absolue anti-oubli</span>
              )}
            </div>

            <div className="space-y-1.5 mb-2.5">
              {activePlans.length === 0 ? (
                <div className="p-2.5 rounded-xl bg-slate-900/50 border border-slate-800/70 text-[11px] text-slate-500 italic">
                  Aucun projet/secret enregistré pour l'instant (détecté automatiquement ou ajoute-le ci-dessous).
                </div>
              ) : (
                activePlans.map((plan, index) => (
                  <div
                    key={index}
                    className="flex items-center justify-between p-2 rounded-xl bg-amber-950/20 border border-amber-500/25 text-xs text-amber-100"
                  >
                    <span className="pr-2">📌 {plan}</span>
                    <button
                      onClick={() => handleRemovePlan(index)}
                      className="text-slate-400 hover:text-rose-400 p-1 transition shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>

            <div className="flex gap-2">
              <input
                type="text"
                value={newPlan}
                onChange={(e) => setNewPlan(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleAddPlan()}
                placeholder="Ex: Elle vient me rejoindre à Paris dans 3 semaines (petit secret)..."
                className="flex-1 text-xs bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-slate-200 focus:outline-none focus:border-amber-500"
              />
              <button
                onClick={handleAddPlan}
                className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-medium text-white flex items-center gap-1 transition"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Ajouter</span>
              </button>
            </div>
          </div>

          {/* Facts about User */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-xs font-semibold text-white">
                Ce qu'elle a retenu sur toi ({memory.factsAboutUser.length} faits)
              </h3>
              <span className="text-[10px] text-slate-500">Jusqu'à 24 faits injectés</span>
            </div>

            <div className="space-y-1.5 mb-2.5">
              {memory.factsAboutUser.map((fact, index) => (
                <div 
                  key={index} 
                  className="flex items-center justify-between p-2 rounded-xl bg-slate-900/80 border border-slate-800 text-xs text-slate-200"
                >
                  <span className="pr-2">• {fact}</span>
                  <button
                    onClick={() => handleRemoveFact(index)}
                    className="text-slate-500 hover:text-rose-400 p-1 transition shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>

            <div className="flex gap-2">
              <input
                type="text"
                value={newFact}
                onChange={(e) => setNewFact(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleAddFact()}
                placeholder="Ajouter manuellement un fait (ex: Vit à Paris, rentier, a une assistante)..."
                className="flex-1 text-xs bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-slate-200 focus:outline-none focus:border-rose-500"
              />
              <button
                onClick={handleAddFact}
                className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-medium text-white flex items-center gap-1 transition"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Ajouter</span>
              </button>
            </div>
          </div>

          {/* Inside Jokes */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-xs font-semibold text-white">
                Délires & Inside Jokes partagés ({memory.insideJokes.length})
              </h3>
            </div>

            <div className="space-y-1.5 mb-2.5">
              {memory.insideJokes.map((joke, index) => (
                <div 
                  key={index} 
                  className="flex items-center justify-between p-2 rounded-xl bg-slate-900/80 border border-slate-800 text-xs text-slate-200"
                >
                  <span className="pr-2">✨ {joke}</span>
                  <button
                    onClick={() => handleRemoveJoke(index)}
                    className="text-slate-500 hover:text-rose-400 p-1 transition shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>

            <div className="flex gap-2">
              <input
                type="text"
                value={newInsideJoke}
                onChange={(e) => setNewInsideJoke(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleAddJoke()}
                placeholder="Ajouter une private joke..."
                className="flex-1 text-xs bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-slate-200 focus:outline-none focus:border-rose-500"
              />
              <button
                onClick={handleAddJoke}
                className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-medium text-white flex items-center gap-1 transition"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Ajouter</span>
              </button>
            </div>
          </div>

          {/* Exchanged Vision Photos & Selfies Memory */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-xs font-semibold text-white flex items-center gap-1.5">
                <Camera className="w-3.5 h-3.5 text-purple-400" />
                <span>Mémoire Visuelle des Photos Échangées ({(memory.visionMemories || []).length})</span>
              </h3>
              <span className="text-[10px] text-slate-500">Jusqu'à 10 résumés vision</span>
            </div>

            {(memory.visionMemories || []).length === 0 ? (
              <div className="p-2.5 rounded-xl bg-slate-900/50 border border-slate-800/70 text-[11px] text-slate-500 italic">
                Aucune photo analysée pour l'instant (envoi d'une photo ou d'un selfie pour mémorisation visuelle).
              </div>
            ) : (
              <div className="space-y-1.5">
                {(memory.visionMemories || []).map((vm, index) => (
                  <div
                    key={index}
                    className="flex items-center justify-between p-2 rounded-xl bg-purple-950/20 border border-purple-500/25 text-xs text-purple-100"
                  >
                    <span className="pr-2">{vm}</span>
                    <button
                      onClick={() =>
                        onUpdateMemory({
                          ...memory,
                          visionMemories: (memory.visionMemories || []).filter((_, i) => i !== index),
                        })
                      }
                      className="text-slate-400 hover:text-rose-400 p-1 transition shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Sliding Window Size Control (Expanded 4 - 30) */}
          <div className="p-4 rounded-2xl bg-slate-900/40 border border-slate-800">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-semibold text-white">Taille de la fenêtre glissante (Historique réinjecté)</span>
              <span className="text-xs font-mono font-bold text-rose-400">{config.maxContextMessages} messages</span>
            </div>
            <input
              type="range"
              min={4}
              max={30}
              value={config.maxContextMessages}
              onChange={(e) => onUpdateConfig({ ...config, maxContextMessages: parseInt(e.target.value) })}
              className="w-full accent-rose-500 cursor-pointer"
            />
            <div className="flex justify-between text-[10px] text-slate-500 mt-1">
              <span>Économique (4 msgs)</span>
              <span>Équilibré (12–16 msgs)</span>
              <span>Mémoire profonde (30 msgs)</span>
            </div>
          </div>

        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-slate-800 bg-[#131622]/90 flex items-center justify-end shrink-0">
          <button
            onClick={onClose}
            className="px-5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-white transition"
          >
            Fermer
          </button>
        </div>

      </div>
    </div>
  );
};

