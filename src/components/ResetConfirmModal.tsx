import React, { useState } from 'react';
import {
  X, RotateCcw, AlertTriangle, Trash2, CheckCircle2,
  Sparkles, ShieldAlert, MessageSquareOff, Archive, Loader2
} from 'lucide-react';
import { GirlfriendPersona } from '../types';

interface ResetConfirmModalProps {
  isOpen: boolean;
  onClose: () => void;
  girlfriend: GirlfriendPersona;
  messageCount?: number;
  photoCount?: number;
  archiveCount?: number;
  onOpenArchives?: () => void;
  onSoftReset: (archiveFirst?: boolean) => Promise<void> | void;
  onHardReset: (archiveFirst?: boolean) => Promise<void> | void;
}

export const ResetConfirmModal: React.FC<ResetConfirmModalProps> = ({
  isOpen,
  onClose,
  girlfriend,
  messageCount = 0,
  photoCount = 0,
  archiveCount = 0,
  onOpenArchives,
  onSoftReset,
  onHardReset,
}) => {
  const [hardConfirmationInput, setHardConfirmationInput] = useState('');
  const [activeStep, setActiveStep] = useState<'selection' | 'soft_done' | 'hard_confirm'>('selection');
  const [archiveFirst, setArchiveFirst] = useState(true);
  const [isProcessing, setIsProcessing] = useState(false);

  if (!isOpen) return null;

  const handleExecuteSoftReset = async () => {
    if (isProcessing) return;
    setIsProcessing(true);
    try {
      await onSoftReset(archiveFirst);
      setActiveStep('soft_done');
      setTimeout(() => {
        setActiveStep('selection');
        onClose();
      }, 1600);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleExecuteHardReset = async () => {
    if (isProcessing) return;
    if (hardConfirmationInput.trim().toUpperCase() === 'RESET') {
      setIsProcessing(true);
      try {
        await onHardReset(archiveFirst);
        setHardConfirmationInput('');
        setActiveStep('selection');
        onClose();
      } finally {
        setIsProcessing(false);
      }
    }
  };

  const handleClose = () => {
    if (isProcessing) return;
    setHardConfirmationInput('');
    setActiveStep('selection');
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/85 backdrop-blur-md">
      <div className="w-full max-w-xl max-h-[92dvh] flex flex-col rounded-3xl bg-[#0f111a] border border-slate-800 shadow-2xl overflow-hidden text-slate-100 animate-in fade-in zoom-in-95 duration-200">

        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800 bg-[#131622]/80 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-slate-800 flex items-center justify-center text-slate-300">
              <RotateCcw className="w-4 h-4 text-rose-400" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">Options de Réinitialisation</h2>
              <p className="text-xs text-slate-400">Archivage complet automatique · Nettoyage Soft ou Hard</p>
            </div>
          </div>

          <button
            onClick={handleClose}
            disabled={isProcessing}
            className="w-8 h-8 rounded-xl flex items-center justify-center text-slate-400 hover:text-white hover:bg-slate-800 transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-5 sm:p-6 space-y-4 overflow-y-auto flex-1">

          {/* AUTO ARCHIVE GUARANTEE BANNER */}
          {activeStep !== 'soft_done' && (
            <div className="p-3.5 rounded-2xl bg-emerald-950/30 border border-emerald-500/30 space-y-2">
              <label className="flex items-start gap-2.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={archiveFirst}
                  onChange={(e) => setArchiveFirst(e.target.checked)}
                  disabled={isProcessing}
                  className="mt-0.5 rounded border-emerald-600 bg-slate-900 text-emerald-500 focus:ring-emerald-500"
                />
                <div className="text-xs leading-relaxed">
                  <span className="font-semibold text-emerald-300">
                    Archiver automatiquement {girlfriend.name} dans « Mes Ex » avant le reset
                  </span>
                  <p className="text-[11px] text-slate-300/90 mt-0.5 tabular-nums">
                    Sauvegarde complète ({messageCount} msg · {photoCount} photo{photoCount > 1 ? 's' : ''} · journal & calendrier) pour pouvoir consulter ses photos ou la restaurer plus tard.
                  </p>
                </div>
              </label>

              {onOpenArchives && (
                <div className="pl-6">
                  <button
                    type="button"
                    onClick={() => {
                      handleClose();
                      onOpenArchives();
                    }}
                    className="inline-flex items-center gap-1.5 text-[11px] font-medium text-rose-300 hover:text-rose-200 transition cursor-pointer tabular-nums"
                  >
                    <Archive className="w-3.5 h-3.5" />
                    <span>Voir mes anciennes Girlfriends ({archiveCount})</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* SUCCESS MESSAGE AFTER SOFT RESET */}
          {activeStep === 'soft_done' && (
            <div className="py-8 flex flex-col items-center justify-center text-center space-y-3">
              <div className="w-14 h-14 rounded-full bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
                <CheckCircle2 className="w-7 h-7" />
              </div>
              <h3 className="text-base font-semibold text-white">Remise à zéro Soft effectuée !</h3>
              <p className="text-xs text-slate-400 max-w-sm">
                {archiveFirst
                  ? `L'histoire précédente de ${girlfriend.name} (échanges, photos et mémoire) a été archivée dans « Mes Ex », et vous repartez à neuf avec son profil intact.`
                  : `L'historique de discussion et la mémoire ont été réinitialisés. Le profil et le portrait de ${girlfriend.name} restent conservés.`}
              </p>
            </div>
          )}

          {/* MAIN SELECTION VIEW */}
          {activeStep === 'selection' && (
            <div className="space-y-4">

              {/* OPTION 1: SOFT RESET */}
              <div className="p-5 rounded-2xl bg-gradient-to-br from-slate-900 to-[#141824] border border-slate-800 hover:border-slate-700 transition">
                <div className="flex items-start justify-between gap-3 mb-2">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-xl bg-rose-500/10 border border-rose-500/20 flex items-center justify-center text-rose-400 shrink-0">
                      <MessageSquareOff className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-sm font-semibold text-white">1. Remise à zéro SOFT</h3>
                        <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                          Recommandé
                        </span>
                      </div>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Archive cette session puis remet à zéro le chat actif, l'album et la mémoire relationnelle.
                      </p>
                    </div>
                  </div>
                </div>

                <div className="p-3 my-3 rounded-xl bg-slate-950/70 border border-slate-800 text-[11px] text-slate-300 space-y-1">
                  <div className="flex items-center gap-1.5 text-emerald-400 font-medium">
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Préserve scrupuleusement :</span>
                  </div>
                  <p className="pl-5 text-slate-400">
                    • Le profil actif de <strong>{girlfriend.name}</strong> (nom, bio, personnalité, portrait d'origine)<br />
                    • Ton profil utilisateur ("Him") et tes configurations de modèle/TTS<br />
                    • L'archive complète de votre ancienne partie si l'archivage est coché
                  </p>
                </div>

                <button
                  onClick={handleExecuteSoftReset}
                  disabled={isProcessing}
                  className="w-full py-2.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 hover:text-white text-xs font-semibold text-slate-200 border border-slate-700/80 transition flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                >
                  {isProcessing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-rose-400" />
                  ) : (
                    <RotateCcw className="w-3.5 h-3.5 text-rose-400" />
                  )}
                  <span>{isProcessing ? 'Archivage et réinitialisation...' : 'Effectuer la remise à zéro SOFT'}</span>
                </button>
              </div>

              {/* OPTION 2: HARD RESET TRIGGER */}
              <div className="p-5 rounded-2xl bg-gradient-to-br from-red-950/20 to-slate-900 border border-red-900/30">
                <div className="flex items-start gap-3 mb-2">
                  <div className="w-9 h-9 rounded-xl bg-red-500/10 border border-red-500/20 flex items-center justify-center text-red-400 shrink-0">
                    <Trash2 className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-red-200">2. Remise à zéro COMPLÈTE (Hard)</h3>
                    <p className="text-xs text-red-300/70 mt-0.5">
                      Repartir de zéro avec une toute nouvelle compagne (tout en conservant {girlfriend.name} dans « Mes Ex » si coché).
                    </p>
                  </div>
                </div>

                <p className="text-[11px] text-slate-400 mb-3 pl-12">
                  Efface la session active pour créer une nouvelle compagne. Tes clés API serveur et toutes tes archives « Mes Ex » restent conservées.
                </p>

                <div className="pl-12">
                  <button
                    onClick={() => setActiveStep('hard_confirm')}
                    disabled={isProcessing}
                    className="py-2 px-3.5 rounded-xl bg-red-950/40 hover:bg-red-900/40 text-xs font-medium text-red-300 border border-red-800/50 transition flex items-center gap-1.5 cursor-pointer"
                  >
                    <AlertTriangle className="w-3.5 h-3.5 text-red-400" />
                    <span>Détails & confirmation de Hard Reset...</span>
                  </button>
                </div>
              </div>

            </div>
          )}

          {/* STEP: HARD RESET CONFIRMATION SCREEN */}
          {activeStep === 'hard_confirm' && (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl bg-red-950/40 border border-red-500/40 space-y-2">
                <div className="flex items-center gap-2 text-red-300 text-xs font-semibold">
                  <ShieldAlert className="w-4 h-4 text-red-400" />
                  <span>Confirmation de Hard Reset</span>
                </div>
                <p className="text-xs text-slate-300 leading-relaxed">
                  {archiveFirst
                    ? `Avant de tout remettre à zéro pour créer une nouvelle fille, ${girlfriend.name} (toutes ses photos, selfies, messages, journal et calendrier) sera archivée dans « Mes Ex » pour pouvoir être restaurée plus tard.`
                    : `Attention : l'archivage automatique est décoché. Tout sera supprimé définitivement pour la session de ${girlfriend.name}.`}
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Pour confirmer, tape le mot <span className="text-red-400 font-mono font-bold">RESET</span> ci-dessous :
                </label>
                <input
                  type="text"
                  value={hardConfirmationInput}
                  onChange={(e) => setHardConfirmationInput(e.target.value)}
                  placeholder="Tape RESET"
                  className="w-full text-xs font-mono bg-slate-900 border border-slate-700 rounded-xl px-3.5 py-2.5 text-white focus:outline-none focus:border-red-500 uppercase tracking-widest"
                />
              </div>

              <div className="flex items-center justify-between gap-3 pt-2">
                <button
                  onClick={() => setActiveStep('selection')}
                  disabled={isProcessing}
                  className="px-4 py-2 rounded-xl text-xs font-medium text-slate-400 hover:text-white transition cursor-pointer"
                >
                  Retour
                </button>
                <button
                  disabled={hardConfirmationInput.trim().toUpperCase() !== 'RESET' || isProcessing}
                  onClick={handleExecuteHardReset}
                  className={`px-5 py-2.5 rounded-xl text-xs font-semibold transition flex items-center gap-2 cursor-pointer ${
                    hardConfirmationInput.trim().toUpperCase() === 'RESET' && !isProcessing
                      ? 'bg-red-600 hover:bg-red-700 text-white shadow-lg shadow-red-600/30'
                      : 'bg-slate-800 text-slate-500 cursor-not-allowed border border-slate-700'
                  }`}
                >
                  {isProcessing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                  <span>{archiveFirst ? 'Archiver & Hard Reset' : 'Tout effacer définitivement'}</span>
                </button>
              </div>
            </div>
          )}

        </div>

        {/* Footer */}
        {activeStep === 'selection' && (
          <div className="px-6 py-3.5 border-t border-slate-800 bg-[#131622]/60 flex items-center justify-end shrink-0">
            <button
              onClick={handleClose}
              className="px-4 py-2 rounded-xl text-xs font-medium text-slate-400 hover:text-white transition cursor-pointer"
            >
              Fermer
            </button>
          </div>
        )}

      </div>
    </div>
  );
};
