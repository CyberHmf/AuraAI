import React, { useState, useEffect, useRef } from 'react';
import { X, Flame, Camera, Check, Loader2, Upload, Shirt, Sparkles, Lock } from 'lucide-react';
import { GirlfriendPersona } from '../types';
import { compressImageForVision } from '../services/imageUtils';

interface SpicySelfieModalProps {
  isOpen: boolean;
  onClose: () => void;
  girlfriend: GirlfriendPersona;
  onTriggerSelfie: (
    title: string,
    snippet: string,
    customOutfit?: string,
    outfitReferenceImage?: string,
    isSpicy?: boolean
  ) => Promise<void>;
}

const SPICY_POSES = [
  {
    title: '🛏️ À plat ventre sur le lit',
    prompt: 'lying playfully on her stomach on soft white bedsheets, elbows propped on pillow, feet playfully raised behind, looking up flirtatiously at smartphone camera, warm intimate bedroom lamp lighting',
    suggestedOutfit: 'Soutien-gorge & culotte en dentelle noire',
  },
  {
    title: '🪞 Miroir en lingerie',
    prompt: 'standing in front of a full-length bedroom mirror taking a candid three-quarter mirror selfie holding smartphone, confident alluring S-curve posture, soft warm vanity glow',
    suggestedOutfit: 'Soutien-gorge & culotte en dentelle noire',
  },
  {
    title: '📐 Angle plongeant canapé',
    prompt: 'candid high-angle smartphone selfie sitting relaxed on a cozy sofa looking up flirtatiously toward the lens, playful alluring smile, dim warm evening lighting',
    suggestedOutfit: 'Crop-top moulant & shorty cosy',
  },
  {
    title: '🛋️ Allongée sur le côté',
    prompt: 'lounging relaxed on her side on plush bed pillows, propped on one elbow, close intimate smartphone framing, tousled hair, soft warm bedside glow',
    suggestedOutfit: 'Nuisette en soie & dentelle',
  },
  {
    title: '🌅 Contre-jour matinal',
    prompt: 'standing near a sunlit bedroom window in warm golden morning light, looking back over her shoulder toward the camera with a teasing playful smile',
    suggestedOutfit: 'Chemise d’homme entrouverte sur lingerie',
  },
  {
    title: '🛁 Sortie de bain satin',
    prompt: 'candid bathroom mirror selfie wearing a soft satin robe worn loosely off one shoulder, glowing skin, damp tousled hair, warm dim lighting',
    suggestedOutfit: 'Peignoir satin entrouvert sur lingerie',
  },
];

const SPICY_OUTFITS = [
  'Soutien-gorge & culotte en dentelle noire',
  'Soutien-gorge & culotte en satin rouge',
  'Ensemble lingerie blanche délicate',
  'Nuisette en soie & dentelle',
  'Body en dentelle fine moulant',
  'Crop-top moulant & shorty cosy',
  'Chemise d’homme entrouverte sur lingerie',
  'Peignoir satin entrouvert sur lingerie',
];

export const SpicySelfieModal: React.FC<SpicySelfieModalProps> = ({
  isOpen,
  onClose,
  girlfriend,
  onTriggerSelfie,
}) => {
  const [customPrompt, setCustomPrompt] = useState(SPICY_POSES[0].prompt);
  const [selectedTitle, setSelectedTitle] = useState(SPICY_POSES[0].title);
  const [selectedOutfit, setSelectedOutfit] = useState(SPICY_OUTFITS[0]);
  const [customOutfitInput, setCustomOutfitInput] = useState('');
  const [outfitRefImage, setOutfitRefImage] = useState<string | null>(null);
  const [outfitUploadError, setOutfitUploadError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const outfitFileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen) {
      setCustomPrompt(SPICY_POSES[0].prompt);
      setSelectedTitle(SPICY_POSES[0].title);
      setSelectedOutfit(SPICY_OUTFITS[0]);
      setCustomOutfitInput('');
      setOutfitRefImage(null);
      setOutfitUploadError(null);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleOutfitFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) {
      setOutfitUploadError("L'image de tenue est trop volumineuse (max 8 Mo).");
      return;
    }
    setOutfitUploadError(null);
    const reader = new FileReader();
    reader.onload = async () => {
      if (typeof reader.result === 'string') {
        const compressed = await compressImageForVision(reader.result, 768, 0.85);
        setOutfitRefImage(compressed);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleApplyPose = (pose: typeof SPICY_POSES[0]) => {
    setCustomPrompt(pose.prompt);
    setSelectedTitle(pose.title);
    if (pose.suggestedOutfit) {
      setSelectedOutfit(pose.suggestedOutfit);
      setCustomOutfitInput('');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customPrompt.trim() && !outfitRefImage) return;

    setIsSubmitting(true);
    const trimmedPrompt =
      customPrompt.trim() ||
      'intimate candid boudoir mirror selfie wearing the exact lingerie or outfit shown in the reference image';
    const chosenOutfit = customOutfitInput.trim() || selectedOutfit;
    const effectiveCustomOutfit = outfitRefImage
      ? (customOutfitInput.trim() || undefined)
      : chosenOutfit;

    const title = selectedTitle || 'Selfie Coquin Privé';

    try {
      await onTriggerSelfie(title, trimmedPrompt, effectiveCustomOutfit, outfitRefImage || undefined, true);
      onClose();
    } catch (err) {
      console.error(err);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/90 backdrop-blur-md animate-in fade-in duration-200">
      <div className="relative w-full max-w-lg rounded-3xl bg-[#0e0b14] border border-amber-500/35 shadow-2xl shadow-rose-950/40 flex flex-col max-h-[92vh] overflow-hidden">

        {/* Header */}
        <div className="p-4 sm:p-5 border-b border-amber-500/20 flex items-center justify-between bg-gradient-to-r from-[#1a1019] to-[#12101c]">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-rose-600 to-amber-500 flex items-center justify-center text-white shadow-md shadow-amber-500/20">
              <Flame className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-1.5">
                <h3 className="text-sm sm:text-base font-bold text-white font-display">
                  Mode Selfie Coquin · {girlfriend.name}
                </h3>
                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30">
                  18+ Privé
                </span>
              </div>
              <p className="text-[11px] text-slate-400">
                Poses, cadrages privés et tenues sensuelles séparés des selfies classiques
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white flex items-center justify-center transition"
            aria-label="Fermer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <form onSubmit={handleSubmit} className="p-4 sm:p-6 overflow-y-auto space-y-5 text-xs flex-1">

          {/* Poses & Angles */}
          <div className="space-y-2">
            <label className="text-[11px] font-semibold text-amber-300 uppercase tracking-wider flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-amber-400" />
              <span>Poses & Prises de vue (style privé) :</span>
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              {SPICY_POSES.map((pose) => {
                const isSelected = customPrompt === pose.prompt;
                return (
                  <button
                    key={pose.title}
                    type="button"
                    onClick={() => handleApplyPose(pose)}
                    className={`px-3 py-2 rounded-xl text-[11px] border transition active:scale-95 text-left flex items-center justify-between ${
                      isSelected
                        ? 'bg-amber-500/15 border-amber-500/45 text-amber-200 font-medium'
                        : 'bg-slate-900/80 hover:bg-amber-500/10 border-slate-800 hover:border-amber-500/30 text-slate-300'
                    }`}
                  >
                    <span className="truncate">{pose.title}</span>
                    {isSelected && <Check className="w-3.5 h-3.5 text-amber-400 shrink-0 ml-1" />}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Custom pose / framing textarea */}
          <div className="space-y-2">
            <label className="text-[11px] font-semibold text-slate-200 uppercase tracking-wider flex items-center justify-between">
              <span>Angle, pose et ambiance :</span>
              <span className="text-[10px] text-slate-500 normal-case font-normal">Modifiable librement</span>
            </label>
            <textarea
              rows={3}
              value={customPrompt}
              onChange={(e) => {
                setCustomPrompt(e.target.value);
                setSelectedTitle('Selfie Coquin Privé');
              }}
              placeholder={`Décris la pose et le cadrage souhaités (ex: à plat ventre sur le lit, lumière tamisée, regard complice vers l'objectif)...`}
              className="w-full bg-slate-900/90 border border-slate-800 focus:border-amber-500/80 rounded-2xl p-3 text-slate-100 placeholder:text-slate-500 focus:outline-none transition leading-relaxed resize-none text-xs"
            />
          </div>

          {/* Dedicated Lingerie / Boudoir Outfits */}
          <div className="space-y-2.5">
            <label className="text-[11px] font-semibold text-slate-200 uppercase tracking-wider block">
              Tenue privée / Lingerie :
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {SPICY_OUTFITS.map((outfit) => {
                const isSelected = selectedOutfit === outfit && !customOutfitInput.trim();
                return (
                  <button
                    key={outfit}
                    type="button"
                    onClick={() => {
                      setSelectedOutfit(outfit);
                      setCustomOutfitInput('');
                    }}
                    className={`p-2.5 rounded-xl border text-left transition flex items-center justify-between ${
                      isSelected
                        ? 'bg-rose-500/15 border-amber-500/45 text-amber-200'
                        : 'bg-slate-900/60 border-slate-800 text-slate-300 hover:bg-slate-800/80'
                    }`}
                  >
                    <span className="truncate text-[11px]">{outfit}</span>
                    {isSelected && <Check className="w-3.5 h-3.5 text-amber-400 shrink-0 ml-1.5" />}
                  </button>
                );
              })}
            </div>

            <input
              type="text"
              value={customOutfitInput}
              onChange={(e) => setCustomOutfitInput(e.target.value)}
              placeholder="Ou décris une autre tenue (ex: soutien-gorge bordeaux & bas, nuisette noire)..."
              className="w-full bg-slate-900/70 border border-slate-800 focus:border-amber-500/70 rounded-xl px-3 py-2 text-slate-100 placeholder:text-slate-500 focus:outline-none transition text-xs mt-1"
            />

            {/* Optional Outfit Reference Image */}
            <div className="pt-1.5">
              <input
                ref={outfitFileInputRef}
                type="file"
                accept="image/*"
                onChange={handleOutfitFileChange}
                className="hidden"
              />
              {!outfitRefImage ? (
                <button
                  type="button"
                  onClick={() => outfitFileInputRef.current?.click()}
                  className="w-full p-2.5 rounded-xl border border-dashed border-slate-700/90 hover:border-amber-500/50 bg-slate-900/40 hover:bg-amber-500/5 transition flex items-center justify-between gap-3 text-left group"
                >
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-lg bg-amber-500/15 border border-amber-500/25 flex items-center justify-center text-amber-400 shrink-0">
                      <Shirt className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="text-[11px] font-medium text-slate-200 group-hover:text-amber-200 transition">
                        Ajouter une image exemple de tenue (optionnel)
                      </div>
                      <div className="text-[10px] text-slate-400">
                        Visage & corps de {girlfriend.name} + tenue exemple (multi-image)
                      </div>
                    </div>
                  </div>
                  <Upload className="w-4 h-4 text-slate-400 group-hover:text-amber-300 shrink-0" />
                </button>
              ) : (
                <div className="p-2.5 rounded-xl border border-amber-500/40 bg-amber-950/20 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="flex items-center gap-1 shrink-0">
                      <img
                        src={girlfriend.appearance.avatarUrl}
                        alt={girlfriend.name}
                        className="w-10 h-10 rounded-lg object-cover border border-emerald-500/40"
                      />
                      <span className="text-slate-500 text-[10px] font-bold">+</span>
                      <img
                        src={outfitRefImage}
                        alt="Tenue exemple"
                        className="w-10 h-10 rounded-lg object-cover border border-amber-500/50"
                      />
                    </div>
                    <div className="min-w-0">
                      <div className="text-[11px] font-semibold text-amber-200 truncate">
                        Tenue exemple chargée
                      </div>
                      <div className="text-[10px] text-slate-400 truncate">
                        Portrait {girlfriend.name} conservé + tenue appliquée
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setOutfitRefImage(null)}
                    className="w-7 h-7 rounded-lg bg-slate-800/80 hover:bg-red-500/20 text-slate-400 hover:text-red-300 flex items-center justify-center transition shrink-0"
                    title="Retirer l'image"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
              {outfitUploadError && (
                <p className="text-[11px] text-red-400 mt-1">{outfitUploadError}</p>
              )}
            </div>
          </div>

          {/* Separation notice */}
          <div className="p-3 rounded-2xl bg-slate-900/50 border border-slate-800/80 text-[11px] text-slate-400 flex items-start gap-2">
            <Lock className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              Ce mode privé ne modifie pas la tenue quotidienne de {girlfriend.name} dans le chat normal et reste séparé dans l’onglet <strong>Privé 🔥</strong> de l’album.
            </p>
          </div>

          {isSubmitting && (
            <div className="p-3 rounded-2xl bg-amber-950/40 border border-amber-500/30 flex items-center gap-2 text-xs text-amber-200 font-medium">
              <Loader2 className="w-4 h-4 animate-spin text-amber-400 shrink-0" />
              <span>{girlfriend.name} est en train de prendre une photo privée pour toi...</span>
            </div>
          )}

          <div className="pt-2 flex items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-3 px-4 rounded-2xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold transition text-xs"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={(!customPrompt.trim() && !outfitRefImage) || isSubmitting}
              className="flex-1 py-3 px-4 rounded-2xl bg-gradient-to-r from-rose-600 to-amber-600 hover:from-rose-700 hover:to-amber-700 text-white font-semibold transition disabled:opacity-50 shadow-lg shadow-amber-500/20 text-xs flex items-center justify-center gap-2 active:scale-95"
            >
              {isSubmitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Camera className="w-4 h-4" />}
              <span>{isSubmitting ? 'Prise de photo...' : 'Prendre ce selfie coquin 🔥'}</span>
            </button>
          </div>

        </form>
      </div>
    </div>
  );
};
