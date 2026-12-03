import React, { useState, useRef, useEffect } from 'react';
import { 
  Send, Camera, Volume2, VolumeX, Sparkles, Heart, ThumbsUp,
  Sun, Sunrise, Sunset, Zap, ChevronRight, Image as ImageIcon, X, Loader2, RotateCcw, Mic, Flame,
  RefreshCw, Trash2, Pencil, Check, CalendarDays, Archive, Moon, EyeOff, Plus, Smile
} from 'lucide-react';
import { GirlfriendPersona, UserPersona, ChatMessage, RealWorldContext, SelfieItem, VoiceConfig, LightweightMemory, ChatMode, SelfieConfig, LLMConfig } from '../types';
import { getCitySleepStatus, refreshContextClock } from '../services/contextService';
import { speakMessage, stopSpeaking } from '../services/speechService';
import { VoiceNoteBubble } from './VoiceNoteBubble';
import { UserPhotoModal } from './UserPhotoModal';

interface ChatViewProps {
  girlfriend: GirlfriendPersona;
  user: UserPersona;
  messages: ChatMessage[];
  memory?: LightweightMemory;
  chatMode: ChatMode;
  onToggleChatMode: (mode: ChatMode) => void;
  onSendMessage: (text: string, userImage?: string) => Promise<void>;
  onTriggerSelfie: (title: string, snippet: string, customOutfit?: string) => Promise<void>;
  onOpenPortrait: () => void;
  onOpenCustomSelfieModal: () => void;
  onOpenSpicySelfieModal?: () => void;
  onToggleMessageReaction?: (msgId: string, reaction: 'like' | 'heart') => void;
  onOpenCustomizer: () => void;
  onOpenGallery: () => void;
  onOpenMemory: () => void;
  onOpenHiddenThoughts?: () => void;
  hiddenThoughtsCount?: number;
  onOpenCalendar?: () => void;
  calendarBadgeLabel?: string | null;
  onOpenArchives?: () => void;
  archiveCount?: number;
  onOpenSettings: () => void;
  onOpenReset?: () => void;
  isTyping: boolean;
  isGeneratingSelfie?: boolean;
  context: RealWorldContext;
  activeTokens: number;
  tokensSaved: number;
  voiceConfig?: VoiceConfig;
  selfieConfig?: SelfieConfig;
  llmConfig?: LLMConfig;
  onUpdateGreeting?: (newGreeting: string) => void;
  onDeleteMessage?: (msgId: string) => void;
  onReloadMessage?: (msgId: string) => Promise<void>;
  onRefreshOutfit?: () => Promise<void>;
  isRefreshingOutfit?: boolean;
  isSpicyMode?: boolean;
  onToggleSpicyMode?: () => void;
  memorySaveBanner?: 'idle' | 'saving' | 'saved';
}

export const ChatView: React.FC<ChatViewProps> = ({
  girlfriend,
  user,
  messages,
  memory,
  chatMode,
  onToggleChatMode,
  onSendMessage,
  onTriggerSelfie,
  onOpenPortrait,
  onOpenCustomSelfieModal,
  onOpenSpicySelfieModal,
  onToggleMessageReaction,
  onOpenCustomizer,
  onOpenGallery,
  onOpenMemory,
  onOpenHiddenThoughts,
  hiddenThoughtsCount = 0,
  onOpenCalendar,
  calendarBadgeLabel,
  onOpenArchives,
  archiveCount = 0,
  onOpenSettings,
  onOpenReset,
  isTyping,
  isGeneratingSelfie = false,
  context,
  activeTokens,
  tokensSaved,
  voiceConfig,
  selfieConfig,
  llmConfig,
  onUpdateGreeting,
  onDeleteMessage,
  onReloadMessage,
  onRefreshOutfit,
  isRefreshingOutfit = false,
  isSpicyMode = false,
  onToggleSpicyMode,
  memorySaveBanner = 'idle',
}) => {
  const [inputText, setInputText] = useState('');
  const [selectedUserImage, setSelectedUserImage] = useState<string | null>(null);
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);
  const [reloadingMsgId, setReloadingMsgId] = useState<string | null>(null);
  const [enlargedPhoto, setEnlargedPhoto] = useState<SelfieItem | null>(null);
  const [enlargedUserPhoto, setEnlargedUserPhoto] = useState<string | null>(null);
  const [isGreetingModalOpen, setIsGreetingModalOpen] = useState(false);
  const [greetingDraft, setGreetingDraft] = useState('');
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isUserPhotoModalOpen, setIsUserPhotoModalOpen] = useState(false);
  const [isMobileActionsSheetOpen, setIsMobileActionsSheetOpen] = useState(false);
  const [isMobileEmojiTrayOpen, setIsMobileEmojiTrayOpen] = useState(false);
  const [isMobileIrlTrayOpen, setIsMobileIrlTrayOpen] = useState(false);
  const [clockTick, setClockTick] = useState<number>(() => Date.now());
  
  const fileInputRef = useRef<HTMLInputElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const timer = setInterval(() => {
      setClockTick(Date.now());
    }, 30_000);
    return () => clearInterval(timer);
  }, []);

  const scrollToBottom = (behavior: ScrollBehavior = 'smooth') => {
    messagesEndRef.current?.scrollIntoView({ behavior });
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages, isTyping, isGeneratingSelfie]);

  // Handle image file selection from user device
  const handleImageFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      if (file.size > 8 * 1024 * 1024) {
        setUploadError("L'image est trop volumineuse (maximum 8 Mo).");
        setTimeout(() => setUploadError(null), 4500);
        e.target.value = '';
        return;
      }
      setUploadError(null);
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          setSelectedUserImage(reader.result);
        }
      };
      reader.readAsDataURL(file);
    }
    // Reset file input value to allow selecting same file again
    e.target.value = '';
  };

  const handleSend = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if ((!inputText.trim() && !selectedUserImage) || isTyping) return;
    const text = inputText.trim();
    const imageToSend = selectedUserImage || undefined;
    setInputText('');
    setSelectedUserImage(null);
    await onSendMessage(text, imageToSend);
  };

  const handleToggleVoice = async (msg: ChatMessage) => {
    if (speakingMsgId === msg.id) {
      stopSpeaking();
      setSpeakingMsgId(null);
    } else {
      setSpeakingMsgId(msg.id);
      await speakMessage(
        msg.text,
        girlfriend,
        voiceConfig,
        () => setSpeakingMsgId(msg.id),
        () => setSpeakingMsgId(null)
      );
    }
  };

  // Format asterisk actions *sourit* into elegant italics with subtle pink glow
  const renderFormattedText = (text: string) => {
    const parts = text.split(/(\*[^*]+\*)/g);
    return parts.map((part, index) => {
      if (part.startsWith('*') && part.endsWith('*')) {
        const actionText = part.slice(1, -1);
        return (
          <em
            key={index}
            className={`font-normal not-italic block my-1 text-[12px] px-2.5 py-1 rounded-lg border w-fit ${
              isSpicyMode
                ? 'text-amber-200/95 bg-rose-500/15 border-amber-500/25'
                : 'text-rose-300/90 bg-rose-500/10 border-rose-500/15'
            }`}
          >
            * {actionText} *
          </em>
        );
      }
      return <span key={index}>{part}</span>;
    });
  };

  return (
    <div
      className={`flex-1 flex flex-col min-h-0 relative transition-colors duration-500 ${
        isSpicyMode
          ? 'bg-gradient-to-b from-[#170710] via-[#0f050a] to-[#16070f]'
          : 'bg-[#090a10]'
      }`}
    >
      {/* Ambient Intimate Candlelight Glow (Only in Spicy Mode) */}
      {isSpicyMode && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-0 bg-[radial-gradient(ellipse_at_top,_rgba(225,29,72,0.18),_transparent_58%),radial-gradient(ellipse_at_bottom,_rgba(245,158,11,0.12),_transparent_55%)]"
        />
      )}

      {/* Top Ambient Bar: Avatar + Local Clock + Mode Switch + Spicy Toggle */}
      <div
        className={`relative z-10 px-3 sm:px-4 py-1.5 sm:py-2 border-b flex items-center justify-between text-xs shrink-0 gap-1.5 sm:gap-2 flex-wrap transition-colors duration-500 ${
          isSpicyMode
            ? 'bg-[#1a0812]/90 border-rose-900/50'
            : 'bg-[#0e1018]/90 border-slate-800/60'
        }`}
      >
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={onOpenPortrait}
            className="flex items-center gap-2 group cursor-pointer hover:opacity-90 transition text-left"
            title="Cliquer pour afficher son portrait officiel en grand 📸"
          >
            <div className="w-7 h-7 rounded-full overflow-hidden border border-rose-500/40 group-hover:border-rose-400 group-hover:scale-105 transition shadow-sm bg-black">
              <img
                src={girlfriend.appearance.avatarUrl}
                alt={girlfriend.name}
                className="w-full h-full object-cover"
              />
            </div>
            <div className="flex items-center gap-1.5 flex-wrap">
              {(() => {
                const nowDate = new Date(clockTick);
                const sleepStatus = getCitySleepStatus(context, nowDate);
                const liveClock = refreshContextClock(context, nowDate);
                const isNightSleep = context.enableAutonomousBehavior !== false && sleepStatus.isNightSleepWindow;
                const periodLabel =
                  isNightSleep || liveClock.timeOfDay === 'night'
                    ? 'Nuit'
                    : liveClock.timeOfDay === 'morning'
                    ? 'Matin'
                    : liveClock.timeOfDay === 'afternoon'
                    ? 'Après-midi'
                    : 'Soir';

                const PeriodIcon =
                  isNightSleep || liveClock.timeOfDay === 'night'
                    ? Moon
                    : liveClock.timeOfDay === 'morning'
                    ? Sunrise
                    : liveClock.timeOfDay === 'afternoon'
                    ? Sun
                    : Sunset;

                const pillColors = isNightSleep
                  ? 'text-indigo-300/95 bg-indigo-950/55 border-indigo-500/30'
                  : liveClock.timeOfDay === 'morning'
                  ? 'text-amber-200/95 bg-amber-950/40 border-amber-500/25'
                  : liveClock.timeOfDay === 'afternoon'
                  ? 'text-sky-200/95 bg-sky-950/40 border-sky-500/25'
                  : liveClock.timeOfDay === 'evening'
                  ? 'text-orange-200/95 bg-orange-950/40 border-orange-500/25'
                  : 'text-indigo-300/95 bg-indigo-950/50 border-indigo-500/25';

                return (
                  <>
                    {isNightSleep ? (
                      <Moon className="w-3 h-3 text-indigo-400 shrink-0" />
                    ) : (
                      <div className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                    )}
                    <span className="text-slate-200 font-medium group-hover:text-rose-300 transition">
                      {girlfriend.name}
                    </span>
                    <span
                      title={
                        isNightSleep
                          ? `Plage de nuit chez elle à ${sleepStatus.city} (00h30–06h59) : 70% de chance qu'elle dorme, 30% qu'elle soit réveillée`
                          : `Heure locale actuelle chez ${girlfriend.name} (${sleepStatus.city})`
                      }
                      className={`inline-flex items-center gap-1 text-[10px] border px-1.5 py-0.5 rounded-md tabular-nums ${pillColors}`}
                    >
                      <PeriodIcon className="w-2.5 h-2.5 shrink-0" />
                      <span>
                        {periodLabel} · {sleepStatus.localTime} ({sleepStatus.city})
                      </span>
                    </span>
                  </>
                );
              })()}
            </div>
          </button>
          <div className="hidden md:flex items-center gap-1.5 text-slate-500">
            <span>· Tenue : <span className="text-rose-300">{girlfriend.appearance.currentOutfitStyle}</span></span>
            {onRefreshOutfit && (
              <button
                type="button"
                onClick={() => onRefreshOutfit()}
                disabled={isRefreshingOutfit || isTyping}
                title="Recalculer sa tenue selon l'heure, la météo et son style"
                aria-label="Rafraîchir la tenue"
                className="p-1 rounded-md text-slate-400 hover:text-rose-300 hover:bg-rose-500/10 border border-transparent hover:border-rose-500/25 transition disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
              >
                <RefreshCw className={`w-3 h-3 ${isRefreshingOutfit ? 'animate-spin text-rose-400' : ''}`} />
              </button>
            )}
          </div>
        </div>

        {/* Chat Mode Switch + Spicy Mode Toggle */}
        <div className="flex items-center justify-between md:justify-start gap-1.5 w-full md:w-auto">
          <div className="flex items-center bg-slate-900/90 border border-slate-800 p-0.5 rounded-xl shadow-inner">
            <button
              type="button"
              onClick={() => onToggleChatMode('message')}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition flex items-center gap-1.5 ${
                chatMode === 'message'
                  ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40 shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
              title="Mode SMS : style SMS/WhatsApp réaliste, sans astérisques d'actions"
            >
              <span>💬 SMS</span>
            </button>
            <button
              type="button"
              onClick={() => onToggleChatMode('irl')}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition flex items-center gap-1.5 ${
                chatMode === 'irl'
                  ? 'bg-pink-500/25 text-pink-200 border border-pink-500/40 shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
              title="Mode In Real Life : présence physique dans la pièce, gestes et regards décrits entre astérisques"
            >
              <Sparkles className="w-3 h-3 text-pink-400" />
              <span>In Real Life</span>
            </button>
          </div>

          {onToggleSpicyMode && (
            <button
              type="button"
              onClick={onToggleSpicyMode}
              aria-pressed={isSpicyMode}
              title={
                isSpicyMode
                  ? 'Mode Coquin & Intime actif : ambiance, chat et selfies passés en mode privé 18+. Cliquer pour revenir au mode classique.'
                  : 'Basculer en Mode Coquin & Intime (ambiance visuelle, dialogue séducteur & selfies coquins)'
              }
              className={`px-2.5 py-1 rounded-xl text-[11px] font-semibold border transition-all duration-300 flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
                isSpicyMode
                  ? 'bg-gradient-to-r from-rose-600/40 to-amber-500/35 text-amber-200 border-amber-400/65 shadow-md shadow-rose-950/50'
                  : 'bg-slate-900/90 text-slate-400 hover:text-amber-200 border-slate-800 hover:border-amber-500/40'
              }`}
            >
              <Flame className={`w-3.5 h-3.5 transition-transform duration-300 ${isSpicyMode ? 'text-amber-400 scale-110' : 'text-slate-500'}`} />
              <span>{isSpicyMode ? 'Coquin ON' : 'Mode Coquin'}</span>
            </button>
          )}
        </div>

        <div className="hidden md:flex items-center gap-1.5">
          {onOpenArchives && (
            <button
              type="button"
              onClick={onOpenArchives}
              title="Mes Ex & Archives (photos, échanges, restauration)"
              className="flex items-center gap-1.5 text-[11px] text-rose-200/95 bg-rose-950/35 border border-rose-500/25 px-2.5 py-1 rounded-lg hover:bg-rose-950/55 transition tabular-nums cursor-pointer whitespace-nowrap shrink-0"
            >
              <Archive className="w-3.5 h-3.5 text-rose-400" />
              <span className="hidden xs:inline">{archiveCount > 0 ? `Ex · ${archiveCount}` : 'Mes Ex'}</span>
            </button>
          )}
          {onOpenHiddenThoughts && (
            <button
              type="button"
              onClick={onOpenHiddenThoughts}
              title="Pensées cachées (floutées par défaut)"
              className="flex items-center gap-1.5 text-[11px] text-fuchsia-200/95 bg-fuchsia-950/35 border border-fuchsia-500/25 px-2.5 py-1 rounded-lg hover:bg-fuchsia-950/55 transition tabular-nums cursor-pointer whitespace-nowrap shrink-0"
            >
              <EyeOff className="w-3.5 h-3.5 text-fuchsia-400" />
              <span className="hidden xs:inline">{hiddenThoughtsCount > 0 ? `Pensées · ${hiddenThoughtsCount}` : 'Pensées'}</span>
            </button>
          )}
          {onOpenCalendar && (
            <button
              type="button"
              onClick={onOpenCalendar}
              title="Ouvrir le calendrier relationnel daté"
              className="flex items-center gap-1.5 text-[11px] text-amber-200/95 bg-amber-950/35 border border-amber-500/25 px-2.5 py-1 rounded-lg hover:bg-amber-950/55 transition tabular-nums cursor-pointer whitespace-nowrap shrink-0"
            >
              <CalendarDays className="w-3.5 h-3.5 text-amber-400" />
              <span className="hidden xs:inline">{calendarBadgeLabel || 'Calendrier'}</span>
            </button>
          )}
          <button
            onClick={onOpenMemory}
            className="flex items-center gap-1.5 text-[11px] text-emerald-400/90 bg-emerald-950/40 border border-emerald-500/20 px-2 py-1 rounded-lg hover:bg-emerald-950/60 transition tabular-nums"
          >
            <Zap className="w-3 h-3 text-emerald-400" />
            <span className="hidden xs:inline">{activeTokens} tok (~95% économisés)</span>
            <span className="xs:hidden">{activeTokens} tok</span>
          </button>
        </div>
      </div>

      {/* Farewell Long-Term Memory Save Visual Guard Banner */}
      {memorySaveBanner !== 'idle' && (
        <div
          role="status"
          aria-live="polite"
          className={`relative z-20 px-4 py-2.5 border-b flex items-center justify-center gap-2.5 text-xs font-medium shrink-0 transition-all duration-300 ${
            memorySaveBanner === 'saving'
              ? 'bg-gradient-to-r from-amber-950/90 via-purple-950/85 to-amber-950/90 border-amber-500/50 text-amber-200 shadow-lg shadow-amber-950/30'
              : 'bg-gradient-to-r from-emerald-950/90 via-teal-950/80 to-emerald-950/90 border-emerald-500/45 text-emerald-200'
          }`}
        >
          {memorySaveBanner === 'saving' ? (
            <>
              <Loader2 className="w-4 h-4 text-amber-300 animate-spin shrink-0" />
              <span>
                Sauvegarde de sa mémoire long terme &amp; du journal intime en cours...{' '}
                <strong className="text-white underline decoration-amber-400/70">Ne ferme pas la page !</strong>
              </span>
            </>
          ) : (
            <>
              <Check className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>
                Mémoire long terme &amp; Journal enregistrés ! Tu peux fermer la page tranquillement.
              </span>
            </>
          )}
        </div>
      )}

      {/* Messages Stream */}
      <div className="relative z-10 flex-1 overflow-y-auto px-4 py-5 space-y-4 max-w-4xl w-full mx-auto">
        
        {/* Dynamic Jealousy Alert Banner */}
        {memory?.jealousyState?.isJealous && (
          <div className="p-3.5 rounded-2xl bg-gradient-to-r from-red-950/70 via-rose-950/40 to-slate-900 border border-red-500/40 shadow-lg shadow-red-950/30 flex items-center justify-between gap-3 text-xs animate-in fade-in slide-in-from-top-1 mb-3">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-red-500/20 border border-red-500/30 flex items-center justify-center text-red-400 shrink-0">
                <Flame className="w-4 h-4 text-red-400 animate-pulse" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-red-200">
                    {girlfriend.name} est jalouse {memory.jealousyState.level === 'possessive' ? 'et possessive' : 'et piquée'} ! 🌶️
                  </span>
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-red-500/20 text-red-300 border border-red-500/30 font-medium">
                    Trigger : "{memory.jealousyState.triggerReason}"
                  </span>
                </div>
                <p className="text-[11px] text-slate-300 mt-0.5">
                  Elle a besoin de savoir que tu n'as d'yeux que pour elle. Rassure-la vite !
                </p>
              </div>
            </div>

            <button
              onClick={() => onSendMessage(`Ne sois pas jalouse mon amour, tu es la seule et l'unique pour moi 💕`)}
              className="text-[11px] font-semibold px-3 py-1.5 rounded-xl bg-gradient-to-r from-red-600 to-rose-600 hover:from-red-500 hover:to-rose-500 text-white shadow-md shadow-red-600/25 transition shrink-0 whitespace-nowrap active:scale-95 flex items-center gap-1"
            >
              <Heart className="w-3 h-3 fill-white" />
              <span>La rassurer</span>
            </button>
          </div>
        )}

        {/* Companion Welcome / Icebreaker Banner */}
        <div className="p-4 rounded-3xl bg-gradient-to-br from-slate-900/80 via-[#13111f]/70 to-[#0e0c17] border border-slate-800 text-center space-y-2 mb-2">
          <div 
            onClick={onOpenPortrait}
            className="w-16 h-16 rounded-full mx-auto p-0.5 bg-gradient-to-tr from-rose-500 to-pink-500 shadow-xl shadow-rose-500/20 cursor-pointer hover:scale-105 transition"
            title="Cliquer pour afficher son portrait officiel en grand 📸"
          >
            <img
              src={girlfriend.appearance.avatarUrl}
              alt={girlfriend.name}
              className="w-full h-full rounded-full object-cover"
            />
          </div>
          <div>
            <h1 className="text-sm font-semibold text-white font-display">
              {girlfriend.name}, {girlfriend.age} ans
            </h1>
            <p className="text-xs text-rose-300/90 font-medium">
              {girlfriend.relationshipStatus === 'girlfriend' ? 'Ta petite amie' : girlfriend.relationshipStatus} · {girlfriend.occupation}
            </p>
          </div>
          <p className="text-xs text-slate-400 max-w-md mx-auto leading-relaxed">
            "{girlfriend.bio.slice(0, 140)}..."
          </p>

          <div className="flex items-center justify-center gap-2 pt-1">
            <button
              onClick={onOpenCustomizer}
              className={`text-[11px] px-3 py-1.5 rounded-xl border transition flex items-center gap-1.5 font-medium ${
                girlfriend.appearance.avatarUrl.startsWith('data:image/svg+xml')
                  ? 'bg-gradient-to-r from-rose-500 to-purple-600 text-white border-transparent shadow-lg shadow-rose-500/25 animate-pulse'
                  : 'text-rose-300 hover:text-white bg-rose-500/10 border-rose-500/20'
              }`}
            >
              <span>{girlfriend.appearance.avatarUrl.startsWith('data:image/svg+xml') ? "📸 Générer son portrait officiel" : "Modifier ses traits & tenue"}</span>
              <ChevronRight className="w-3 h-3" />
            </button>
          </div>
        </div>

        {/* Message List */}
        {messages.map((msg, index) => {
          if (msg.isSystemDivider) {
            // Ne pas afficher de séparateur si l'utilisateur n'a jamais tapé de message avant,
            // ou si l'élément précédent était déjà un séparateur
            const hasUserMsgBefore = messages.slice(0, index).some(m => m.sender === 'user');
            const isDuplicate = index > 0 && messages[index - 1]?.isSystemDivider;
            if (!hasUserMsgBefore || isDuplicate) {
              return null;
            }

            const isSpicyDivider = msg.dividerKind === 'spicy_on' || msg.dividerKind === 'spicy_off' || msg.dividerKind === 'spicy_auto';
            const isSpicyOn = msg.dividerKind === 'spicy_on' || msg.dividerKind === 'spicy_auto';
            const isSpicyAuto = msg.dividerKind === 'spicy_auto';
            const isIrl = msg.chatMode === 'irl' || msg.text?.includes('Real Life') || msg.text?.includes('Présentiel');
            return (
              <div key={msg.id} className="py-2.5 flex items-center justify-center gap-3 my-2 select-none animate-in fade-in">
                <div className={`h-px flex-1 bg-gradient-to-r from-transparent ${isSpicyOn ? 'via-amber-500/50 to-rose-900/60' : 'via-slate-700/60 to-slate-800'}`} />
                <div className={`flex items-center gap-2 px-3.5 py-1 rounded-full border text-[11px] font-medium shadow-sm ${
                  isSpicyOn
                    ? 'bg-gradient-to-r from-rose-950/90 to-amber-950/80 border-amber-500/45'
                    : 'bg-slate-900/90 border-slate-800/90'
                }`}>
                  {isSpicyDivider ? (
                    isSpicyAuto ? (
                      <>
                        <Flame className="w-3.5 h-3.5 text-amber-400 animate-pulse" />
                        <span className="text-amber-200 font-semibold">{girlfriend.name} a basculé en Mode Coquin</span>
                        <span className="text-rose-300/80">· Tension & désir</span>
                      </>
                    ) : isSpicyOn ? (
                      <>
                        <Flame className="w-3.5 h-3.5 text-amber-400" />
                        <span className="text-amber-200 font-semibold">Mode Intime & Coquin</span>
                        <span className="text-rose-300/80">· Chat, ambiance & selfies privés</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-3.5 h-3.5 text-slate-400" />
                        <span className="text-slate-200 font-semibold">Mode Classique rétabli</span>
                      </>
                    )
                  ) : isIrl ? (
                    <>
                      <Sparkles className="w-3.5 h-3.5 text-pink-400" />
                      <span className="text-pink-300 font-semibold">Mode Présentiel (IRL)</span>
                      <span className="text-slate-500">· Gestes & immersion</span>
                    </>
                  ) : (
                    <>
                      <span>💬</span>
                      <span className="text-rose-300 font-semibold">Mode Messages SMS</span>
                      <span className="text-slate-500">· Textos complices</span>
                    </>
                  )}
                </div>
                <div className={`h-px flex-1 bg-gradient-to-r ${isSpicyOn ? 'from-rose-900/60 via-amber-500/50' : 'from-slate-800 via-slate-700/60'} to-transparent`} />
              </div>
            );
          }

          const isUser = msg.sender === 'user';
          return (
            <div
              key={msg.id}
              className={`flex items-end gap-2.5 ${isUser ? 'justify-end' : 'justify-start'}`}
            >
              {/* Girlfriend Avatar */}
              {!isUser && (
                <div 
                  onClick={onOpenPortrait}
                  className="w-8 h-8 rounded-full overflow-hidden shrink-0 border border-rose-500/30 cursor-pointer hover:scale-105 hover:border-rose-400 transition shadow-sm bg-black"
                  title="Cliquer pour afficher son portrait en grand 📸"
                >
                  <img
                    src={girlfriend.appearance.avatarUrl}
                    alt={girlfriend.name}
                    className="w-full h-full object-cover"
                  />
                </div>
              )}

              {/* Bubble Body */}
              <div
                className={`max-w-[85%] sm:max-w-[75%] rounded-3xl p-4 shadow-sm text-xs leading-relaxed space-y-2.5 transition-colors duration-500 ${
                  isUser
                    ? isSpicyMode
                      ? 'bg-gradient-to-r from-rose-700 via-red-700 to-amber-700 text-white rounded-br-sm shadow-md shadow-rose-950/40'
                      : 'bg-gradient-to-r from-rose-600 to-pink-600 text-white rounded-br-sm'
                    : isSpicyMode
                      ? 'bg-[#1d0b16]/95 border border-rose-800/50 text-rose-50 rounded-bl-sm shadow-md shadow-black/40'
                      : 'bg-[#141624] border border-slate-800 text-slate-200 rounded-bl-sm'
                }`}
              >
                {/* Photo sent by USER (Vision Feature) */}
                {msg.userImage && (
                  <div
                    onClick={() => setEnlargedUserPhoto(msg.userImage!)}
                    className="rounded-2xl overflow-hidden max-w-[240px] bg-black/40 border border-white/20 cursor-pointer group relative shadow-lg"
                  >
                    <img
                      src={msg.userImage}
                      alt="Photo envoyée"
                      className="w-full h-auto max-h-[220px] object-cover group-hover:scale-105 transition-transform duration-300"
                    />
                    <div className="absolute bottom-1 right-2 bg-black/60 px-1.5 py-0.5 rounded text-[9px] text-white">
                      Photo analysée 👁️
                    </div>
                  </div>
                )}

                {/* Selfie Card if message has one */}
                {msg.selfie && (
                  <div
                    onClick={() => setEnlargedPhoto(msg.selfie!)}
                    className={`w-[240px] sm:w-[260px] aspect-[9/16] rounded-2xl overflow-hidden bg-black/40 border cursor-pointer group relative shadow-lg shrink-0 my-1 ${
                      msg.selfie.isSpicy ? 'border-amber-500/50' : 'border-slate-700/60'
                    }`}
                  >
                    <img
                      src={msg.selfie.url}
                      alt={msg.selfie.scenarioTitle}
                      className="w-full h-full object-cover object-top block transition-transform duration-300 group-hover:scale-105"
                      loading="lazy"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent pointer-events-none" />
                    <div className="absolute bottom-2.5 left-2.5 right-2.5 text-white pointer-events-none">
                      <span className={`text-[11px] font-semibold block ${msg.selfie.isSpicy ? 'text-amber-300' : 'text-rose-300'}`}>
                        {msg.selfie.isSpicy ? '🔞 ' : ''}{msg.selfie.scenarioTitle}
                      </span>
                      <span className="text-[10px] text-slate-300 block">{msg.selfie.timestamp}</span>
                    </div>
                  </div>
                )}

                {/* Voice Note Bubble (WhatsApp style) */}
                {msg.voiceNote && (
                  <div className="my-1">
                    <VoiceNoteBubble
                      voiceNote={msg.voiceNote}
                      girlfriend={girlfriend}
                      voiceConfig={voiceConfig}
                    />
                  </div>
                )}

                {/* Text content (hidden if voiceNote already has transcript and no standalone text) */}
                {msg.text && !msg.voiceNote && (
                  <div className="whitespace-pre-wrap break-words">
                    {renderFormattedText(msg.text)}
                  </div>
                )}

                {/* Bottom metadata (timestamp + visual user reaction + audio/action buttons) */}
                <div className={`flex items-center justify-between gap-2 pt-1 text-[10px] flex-wrap ${
                  isUser ? 'text-rose-200/80' : 'text-slate-500'
                }`}>
                  <div className="flex items-center gap-2">
                    <span>{msg.timestamp}</span>
                    {!isUser && msg.isProactive && (
                      <span
                        className="text-[9px] px-1.5 py-0.5 rounded-md bg-rose-500/15 border border-rose-500/25 text-rose-300 font-medium"
                        title="Message envoyé spontanément de sa propre initiative"
                      >
                        {msg.wokeUpFromSleep ? '☀️ Réveil' : '✨ Message spontané'}
                      </span>
                    )}
                    {onToggleMessageReaction && (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onToggleMessageReaction(msg.id, 'like')}
                          aria-label="Pouce en l'air"
                          aria-pressed={msg.userReaction === 'like'}
                          title="Marquer d'un pouce (indicateur visuel)"
                          className={`inline-flex items-center justify-center px-1.5 py-0.5 rounded-md border transition cursor-pointer ${
                            msg.userReaction === 'like'
                              ? isUser
                                ? 'bg-white/25 text-white border-white/50 shadow-sm'
                                : 'bg-sky-500/20 text-sky-300 border-sky-500/40 shadow-sm'
                              : isUser
                                ? 'border-transparent text-rose-100/70 hover:text-white hover:bg-white/10'
                                : 'border-transparent text-slate-500 hover:text-sky-300 hover:bg-slate-800/80'
                          }`}
                        >
                          <ThumbsUp className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onToggleMessageReaction(msg.id, 'heart')}
                          aria-label="Cœur"
                          aria-pressed={msg.userReaction === 'heart'}
                          title="Marquer d'un cœur (indicateur visuel)"
                          className={`inline-flex items-center justify-center px-1.5 py-0.5 rounded-md border transition cursor-pointer ${
                            msg.userReaction === 'heart'
                              ? isUser
                                ? 'bg-white/25 text-white border-white/50 shadow-sm'
                                : 'bg-rose-500/25 text-rose-300 border-rose-500/40 shadow-sm'
                              : isUser
                                ? 'border-transparent text-rose-100/70 hover:text-white hover:bg-white/10'
                                : 'border-transparent text-slate-500 hover:text-rose-400 hover:bg-slate-800/80'
                          }`}
                        >
                          <Heart className={`w-3 h-3 ${msg.userReaction === 'heart' ? 'fill-current' : ''}`} />
                        </button>
                      </div>
                    )}
                  </div>

                  {!isUser && (() => {
                    const isWelcome = msg.id === 'msg-welcome' || msg.id.startsWith('msg-welcome');
                    let lastUserIdx = -1;
                    for (let i = messages.length - 1; i >= 0; i--) {
                      if (messages[i].sender === 'user') {
                        lastUserIdx = i;
                        break;
                      }
                    }
                    const lastMsg = messages[messages.length - 1];
                    const hasEarlierGfReplyAfterLastUser =
                      lastUserIdx !== -1 &&
                      messages.slice(lastUserIdx + 1, index).some(m => m.sender === 'girlfriend' && !m.isSystemDivider);
                    const canReload =
                      !isWelcome &&
                      lastUserIdx !== -1 &&
                      lastMsg?.id === msg.id &&
                      index > lastUserIdx &&
                      !hasEarlierGfReplyAfterLastUser;

                    return (
                      <div className="flex items-center gap-1.5 flex-wrap justify-end">
                        {isWelcome && onUpdateGreeting && (
                          <button
                            onClick={() => {
                              setGreetingDraft(msg.text);
                              setIsGreetingModalOpen(true);
                            }}
                            className="flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] text-pink-300 hover:text-white bg-pink-500/15 border border-pink-500/30 transition"
                            title="Modifier le premier message d'accueil directement"
                          >
                            <Pencil className="w-2.5 h-2.5" />
                            <span>Modifier</span>
                          </button>
                        )}
                        <button
                          onClick={() => handleToggleVoice(msg)}
                          className={`flex items-center gap-1 px-2 py-0.5 rounded-md transition ${
                            speakingMsgId === msg.id
                              ? 'bg-rose-500/30 text-rose-300 animate-pulse'
                              : 'hover:text-slate-300 hover:bg-slate-800'
                          }`}
                          title="Écouter la voix de la compagne"
                        >
                          {speakingMsgId === msg.id ? (
                            <>
                              <VolumeX className="w-3 h-3 text-rose-400" />
                              <span>Stop</span>
                            </>
                          ) : (
                            <>
                              <Volume2 className="w-3 h-3 text-rose-400" />
                              <span>Écouter</span>
                            </>
                          )}
                        </button>
                        {canReload && onReloadMessage && (
                          <button
                            onClick={async () => {
                              if (speakingMsgId === msg.id) {
                                stopSpeaking();
                                setSpeakingMsgId(null);
                              }
                              setReloadingMsgId(msg.id);
                              try {
                                await onReloadMessage(msg.id);
                              } finally {
                                setReloadingMsgId(null);
                              }
                            }}
                            disabled={isTyping || isGeneratingSelfie}
                            className="flex items-center gap-1 px-2 py-0.5 rounded-md hover:text-purple-300 hover:bg-purple-500/10 transition disabled:opacity-40 disabled:cursor-not-allowed"
                            title="Régénérer une nouvelle réponse au dernier message"
                          >
                            <RefreshCw className={`w-3 h-3 text-purple-400 ${reloadingMsgId === msg.id ? 'animate-spin' : ''}`} />
                            <span>Régénérer</span>
                          </button>
                        )}
                        {!isWelcome && onDeleteMessage && (
                          <button
                            onClick={() => {
                              if (speakingMsgId === msg.id) {
                                stopSpeaking();
                                setSpeakingMsgId(null);
                              }
                              onDeleteMessage(msg.id);
                            }}
                            disabled={isTyping || isGeneratingSelfie}
                            className="flex items-center gap-1 px-2 py-0.5 rounded-md hover:text-rose-300 hover:bg-rose-500/10 transition disabled:opacity-40 disabled:cursor-not-allowed"
                            title={msg.selfie ? "Supprimer cette réponse et l'image générée" : "Supprimer ce message"}
                          >
                            <Trash2 className="w-3 h-3 text-slate-400" />
                            <span>Supprimer</span>
                          </button>
                        )}
                      </div>
                    );
                  })()}
                </div>
              </div>

              {/* User Avatar ('Him') */}
              {isUser && (
                <div
                  onClick={onOpenCustomizer}
                  className="w-8 h-8 rounded-full overflow-hidden shrink-0 border border-slate-700/80 bg-slate-800 flex items-center justify-center cursor-pointer hover:border-rose-500/50 transition shadow-sm"
                  title="Ton profil ('Him') - Cliquer pour modifier"
                >
                  {user.avatarUrl ? (
                    <img
                      src={user.avatarUrl}
                      alt={user.name}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <span className="text-[11px] font-bold text-rose-300">
                      {user.name ? user.name.slice(0, 1).toUpperCase() : 'H'}
                    </span>
                  )}
                </div>
              )}
            </div>
          );
        })}

        {/* Typing or Selfie Generation indicator */}
        {(isTyping || isGeneratingSelfie) && (
          <div className="flex items-center gap-2 text-xs text-rose-300 pl-11">
            <div
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full border ${
                isGeneratingSelfie
                  ? 'bg-rose-950/50 border-rose-500/40 shadow-sm shadow-rose-500/10'
                  : 'bg-slate-900 border-slate-800'
              }`}
            >
              {isGeneratingSelfie ? (
                <>
                  <Camera className="w-3.5 h-3.5 text-rose-400 animate-pulse shrink-0" />
                  <span className="text-[11px] text-rose-200 font-medium">
                    {girlfriend.name} est en train de prendre une photo pour toi...
                  </span>
                  <Loader2 className="w-3 h-3 text-rose-400 animate-spin shrink-0 ml-0.5" />
                </>
              ) : (
                <>
                  <span className="w-1.5 h-1.5 rounded-full bg-rose-400 animate-bounce" style={{ animationDelay: '0ms' }} />
                  <span className="w-1.5 h-1.5 rounded-full bg-rose-400 animate-bounce" style={{ animationDelay: '150ms' }} />
                  <span className="w-1.5 h-1.5 rounded-full bg-rose-400 animate-bounce" style={{ animationDelay: '300ms' }} />
                  <span className="ml-1 text-[11px] text-slate-400">{girlfriend.name} regarde & écrit...</span>
                </>
              )}
            </div>
          </div>
        )}

        {/* Subtle sleeping indicator when user texts during her night and she's asleep */}
        {!isTyping && !isGeneratingSelfie && (() => {
          if (context.enableAutonomousBehavior === false) return null;
          const sleepStatus = getCitySleepStatus(context);
          if (!sleepStatus.isNightSleepWindow) return null;
          let lastReal: ChatMessage | null = null;
          for (let i = messages.length - 1; i >= 0; i--) {
            const m = messages[i];
            if (m && !m.isSystemDivider && !m.isError) {
              lastReal = m;
              break;
            }
          }
          if (!lastReal || lastReal.sender !== 'user') return null;
          return (
            <div className="flex justify-end pr-11">
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-indigo-950/50 border border-indigo-500/25 text-[11px] text-indigo-200/90">
                <Moon className="w-3 h-3 text-indigo-400 shrink-0" />
                <span>
                  {girlfriend.name} dort probablement ({sleepStatus.localTime} à {sleepStatus.city}) · Plus de 2 messages la réveilleront
                </span>
              </div>
            </div>
          );
        })()}

        <div ref={messagesEndRef} />
      </div>

      {/* Desktop Quick Action Chips (Hidden on mobile in favor of the non-scrolling Actions Bottom Sheet) */}
      <div
        className={`relative z-10 px-4 py-2 border-t hidden md:flex md:flex-wrap items-center gap-2 shrink-0 transition-colors duration-500 ${
          isSpicyMode
            ? 'bg-[#14070f]/90 border-rose-900/50'
            : 'bg-[#0b0c13]/80 border-slate-800/60'
        }`}
      >
        <button
          onClick={() => setIsUserPhotoModalOpen(true)}
          className="text-xs px-3 py-1.5 rounded-xl border border-purple-500/30 bg-purple-500/10 text-purple-200 hover:bg-purple-500/20 active:scale-95 transition whitespace-nowrap shrink-0 flex items-center gap-1.5"
        >
          <ImageIcon className="w-3.5 h-3.5 text-purple-400" />
          <span>Lui envoyer une photo 📷</span>
        </button>

        <button
          onClick={() => onSendMessage("Envoie-moi une note vocale mon amour, j'ai tellement envie d'entendre ta voix... 🎙️")}
          className="text-xs px-3 py-1.5 rounded-xl border border-rose-500/40 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25 active:scale-95 transition whitespace-nowrap shrink-0 flex items-center gap-1.5 font-medium shadow-sm shadow-rose-500/10"
        >
          <Mic className="w-3.5 h-3.5 text-rose-400" />
          <span>Note vocale WhatsApp 🎙️</span>
        </button>

        <button
          onClick={() => onTriggerSelfie('Sortie de douche & serviette', 'fresh out of warm shower, fluffy white towel wrapped around hair, glowing skin, playful selfie')}
          className="text-xs px-3 py-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-200 hover:bg-rose-500/20 active:scale-95 transition whitespace-nowrap shrink-0 flex items-center gap-1.5"
        >
          <Sparkles className="w-3.5 h-3.5 text-rose-300" />
          <span>Sortie de douche 🧖‍♀️</span>
        </button>

        <button
          onClick={() => onTriggerSelfie('Sous la couette au lit', 'cozy late night in bed under duvet, delicate silk camisole, messy wavy hair, bedside lamp')}
          className="text-xs px-3 py-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-200 hover:bg-rose-500/20 active:scale-95 transition whitespace-nowrap shrink-0 flex items-center gap-1.5"
        >
          <Heart className="w-3.5 h-3.5 text-pink-400" />
          <span>Sous la couette 🌙</span>
        </button>

        <button
          onClick={() => onSendMessage("J'ai croisé une collègue super sympa tout à l'heure, on a bu un café ensemble...")}
          className="text-xs px-3 py-1.5 rounded-xl border border-red-500/30 bg-red-500/10 text-red-200 hover:bg-red-500/20 active:scale-95 transition whitespace-nowrap shrink-0 flex items-center gap-1.5"
          title="Tester le détecteur de jalousie"
        >
          <Flame className="w-3.5 h-3.5 text-red-400" />
          <span>Tester la jalousie 🌶️</span>
        </button>

        <button
          type="button"
          onClick={onOpenCustomSelfieModal}
          className="text-xs px-3 py-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-200 hover:bg-rose-500/20 active:scale-95 transition whitespace-nowrap shrink-0 flex items-center gap-1.5 font-medium shadow-sm"
          title="Demander un selfie personnalisé avec ton propre prompt et décor"
        >
          <Camera className="w-3.5 h-3.5 text-rose-400" />
          <span>Autre selfie 📸</span>
        </button>

        {onOpenSpicySelfieModal && (
          <button
            type="button"
            onClick={onOpenSpicySelfieModal}
            className="text-xs px-3 py-1.5 rounded-xl border border-amber-500/40 bg-gradient-to-r from-rose-950/70 to-amber-950/50 text-amber-200 hover:border-amber-400/70 hover:text-white active:scale-95 transition whitespace-nowrap shrink-0 flex items-center gap-1.5 font-medium shadow-sm"
            title="Mode privé & sensuel : poses, angles et tenues coquines séparés des selfies classiques"
          >
            <Flame className="w-3.5 h-3.5 text-amber-400" />
            <span>Selfie Coquin 🔞</span>
          </button>
        )}

        {onOpenReset && (
          <button
            type="button"
            onClick={onOpenReset}
            className="text-xs px-3 py-1.5 rounded-xl border border-slate-800 bg-slate-900/60 text-slate-400 hover:text-rose-400 hover:border-slate-700 active:scale-95 transition whitespace-nowrap shrink-0 flex items-center gap-1.5"
            title="Options de réinitialisation (Soft & Hard)"
          >
            <RotateCcw className="w-3 h-3 text-slate-500" />
            <span>Reset / Vider</span>
          </button>
        )}
      </div>

      {/* Selected Image Attachment Preview Bar */}
      {selectedUserImage && (
        <div className="px-4 py-2 bg-slate-900/90 border-t border-slate-800 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="relative w-12 h-12 rounded-xl overflow-hidden border border-purple-500/50 bg-black">
              <img src={selectedUserImage} alt="Aperçu" className="w-full h-full object-cover" />
            </div>
            <div className="text-xs">
              <span className="text-purple-300 font-semibold block">Photo prête à envoyer</span>
              <span className="text-[10px] text-slate-400">Elle va l'analyser avec sa vision et s'en souvenir</span>
            </div>
          </div>
          <button
            onClick={() => setSelectedUserImage(null)}
            className="w-7 h-7 rounded-lg bg-slate-800 text-slate-400 hover:text-white flex items-center justify-center transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Hidden File Input for Image Upload / Camera */}
      <input
        type="file"
        ref={fileInputRef}
        onChange={handleImageFileChange}
        accept="image/*"
        className="hidden"
      />

      {/* Input Bar */}
      <form
        onSubmit={handleSend}
        className={`relative z-10 p-2 sm:p-3.5 border-t shrink-0 space-y-1.5 sm:space-y-2 transition-colors duration-500 ${
          isSpicyMode
            ? 'bg-[#160811]/95 border-rose-900/50'
            : 'bg-[#0e1018] border-slate-800/80'
        }`}
      >
        {/* IRL Actions Shortcut Bar (Desktop always inline; Mobile expandable wrapping grid without horizontal scroll) */}
        {chatMode === 'irl' && (
          <div className={`${isMobileIrlTrayOpen ? 'flex' : 'hidden'} md:flex flex-wrap items-center gap-1.5 max-w-4xl mx-auto px-1 pb-1`}>
            <span className="text-[10px] text-pink-400 font-semibold tracking-wider uppercase mr-1 shrink-0">Actions IRL :</span>
            {[
              { label: '✨ Sourire', text: ' *te sourit doucement* ' },
              { label: '🤝 Main', text: ' *prend ta main dans la sienne* ' },
              { label: '😳 Rougir', text: ' *rougit légèrement en baissant les yeux* ' },
              { label: '👀 Regard', text: ' *te regarde droit dans les yeux avec tendresse* ' },
              { label: '🫂 Câlin', text: ' *s\'approche pour un câlin chaleureux* ' },
            ].map((act) => (
              <button
                key={act.label}
                type="button"
                onClick={() => {
                  setInputText((prev) => prev ? `${prev}${act.text}` : act.text.trim());
                  setIsMobileIrlTrayOpen(false);
                }}
                className="text-[11px] px-2.5 py-1.5 md:py-1 rounded-lg bg-pink-500/10 hover:bg-pink-500/20 text-pink-200 border border-pink-500/30 transition whitespace-nowrap shrink-0 active:scale-95 shadow-sm"
                title={`Insérer l'action ${act.label}`}
              >
                {act.label}
              </button>
            ))}
          </div>
        )}

        {/* Quick Emojis Bar (Desktop inline; Mobile clean 4x2 grid when toggled so zero clutter & zero horizontal scroll) */}
        <div className={`${isMobileEmojiTrayOpen ? 'grid grid-cols-4 gap-2 p-2 rounded-2xl bg-slate-900/90 border border-slate-800' : 'hidden'} md:flex md:items-center md:gap-1.5 max-w-4xl mx-auto md:px-1`}>
          <span className="hidden md:inline text-[10px] text-slate-500 font-semibold tracking-wider uppercase mr-1 shrink-0">Émojis :</span>
          {[
            { emoji: '❤️', label: 'Cœur ❤️' },
            { emoji: '🥰', label: 'Amoureux 🥰' },
            { emoji: '😉', label: 'Clin d’œil 😉' },
            { emoji: '✨', label: 'Étincelles ✨' },
            { emoji: '🔥', label: 'Chaud 🔥' },
            { emoji: '😂', label: 'MDR 😂' },
            { emoji: '🔞', label: 'Coquin 18+ 🔞' },
            { emoji: '🥺', label: 'Supplie 🥺' },
          ].map(({ emoji, label }) => (
            <button
              key={emoji}
              type="button"
              onClick={() => setInputText((prev) => prev + emoji)}
              className="h-10 md:w-7 md:h-7 rounded-xl md:rounded-lg bg-slate-800/80 md:bg-slate-900/70 hover:bg-rose-500/20 text-base md:text-sm flex items-center justify-center transition active:scale-110 border border-slate-700/70 md:border-slate-800/80 hover:border-rose-500/40 shrink-0"
              title={`Ajouter ${label}`}
              aria-label={`Ajouter ${label}`}
            >
              {emoji}
            </button>
          ))}
        </div>

        {/* Inline upload error toast (no browser alert) */}
        {uploadError && (
          <div className="max-w-4xl mx-auto mb-2 px-3 py-1.5 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-300 text-xs flex items-center justify-between gap-2">
            <span>{uploadError}</span>
            <button
              type="button"
              onClick={() => setUploadError(null)}
              className="text-rose-300 hover:text-white transition"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <div className="flex items-center gap-1.5 sm:gap-2 max-w-4xl mx-auto">
          {/* Mobile: '+' opens full 2-column visual Actions Sheet (Photos, Note vocale, Selfies, Coquin...) */}
          <button
            type="button"
            onClick={() => {
              setIsMobileEmojiTrayOpen(false);
              setIsMobileIrlTrayOpen(false);
              setIsMobileActionsSheetOpen(true);
            }}
            aria-label="Ouvrir toutes les actions (photos, selfies, note vocale)"
            title="Photos, selfies, note vocale et actions rapides"
            className={`md:hidden min-w-[44px] h-11 rounded-2xl border flex items-center justify-center transition active:scale-95 shrink-0 ${
              isSpicyMode
                ? 'bg-rose-950/60 border-amber-500/40 text-amber-300'
                : 'bg-purple-500/15 border-purple-500/35 text-purple-300'
            }`}
          >
            <Plus className="w-5 h-5" />
          </button>

          {/* Mobile: compact Emoji tray toggle */}
          <button
            type="button"
            onClick={() => {
              setIsMobileIrlTrayOpen(false);
              setIsMobileEmojiTrayOpen(prev => !prev);
            }}
            aria-label="Afficher ou masquer les émojis"
            aria-pressed={isMobileEmojiTrayOpen}
            className={`md:hidden min-w-[40px] h-11 rounded-2xl border flex items-center justify-center transition active:scale-95 shrink-0 ${
              isMobileEmojiTrayOpen
                ? 'bg-rose-500/20 border-rose-500/45 text-rose-300'
                : 'bg-slate-900/90 border-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            <Smile className="w-4 h-4" />
          </button>

          {/* Mobile (IRL mode only): compact IRL gestures toggle */}
          {chatMode === 'irl' && (
            <button
              type="button"
              onClick={() => {
                setIsMobileEmojiTrayOpen(false);
                setIsMobileIrlTrayOpen(prev => !prev);
              }}
              aria-label="Actions In Real Life"
              aria-pressed={isMobileIrlTrayOpen}
              className={`md:hidden min-w-[40px] h-11 rounded-2xl border flex items-center justify-center transition active:scale-95 shrink-0 ${
                isMobileIrlTrayOpen
                  ? 'bg-pink-500/25 border-pink-500/50 text-pink-200'
                  : 'bg-slate-900/90 border-slate-800 text-pink-400'
              }`}
            >
              <Sparkles className="w-4 h-4" />
            </button>
          )}

          {/* Desktop: Send photo trigger */}
          <button
            type="button"
            onClick={() => setIsUserPhotoModalOpen(true)}
            className="hidden md:flex w-10 h-10 rounded-2xl items-center justify-center text-purple-400 hover:text-purple-300 hover:bg-purple-950/40 border border-purple-500/30 transition shrink-0"
            title="Lui envoyer une photo (importer ou générer avec ton portrait)"
          >
            <ImageIcon className="w-4 h-4" />
          </button>

          {/* Desktop: Selfie gallery trigger */}
          <button
            type="button"
            onClick={onOpenGallery}
            className="hidden md:flex w-10 h-10 rounded-2xl items-center justify-center text-slate-400 hover:text-rose-400 hover:bg-slate-900 border border-slate-800 transition shrink-0"
            title="Ouvrir la galerie selfies"
          >
            <Camera className="w-4 h-4" />
          </button>

          <textarea
            rows={1}
            value={inputText}
            onChange={(e) => {
              setInputText(e.target.value);
              e.target.style.height = 'auto';
              e.target.style.height = `${Math.min(e.target.scrollHeight, 120)}px`;
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSend();
              }
            }}
            placeholder={
              selectedUserImage
                ? "Ajoute un mot avec ta photo..."
                : isSpicyMode
                  ? `Écris à ${girlfriend.name} en mode intime 🔥...`
                  : `Écris à ${girlfriend.name}...`
            }
            className={`flex-1 min-w-0 text-xs sm:text-sm border rounded-2xl px-3.5 sm:px-4 py-2.5 sm:py-3 text-slate-100 focus:outline-none transition resize-none overflow-y-auto max-h-32 leading-relaxed ${
              isSpicyMode
                ? 'bg-[#210d19]/90 border-rose-900/60 placeholder:text-rose-200/40 focus:border-amber-500/80'
                : 'bg-slate-900/90 border-slate-800 placeholder:text-slate-500 focus:border-rose-500/85'
            }`}
          />

          {!inputText.trim() && !selectedUserImage ? (
            <button
              type="button"
              onClick={() => onSendMessage(
                isSpicyMode
                  ? "Envoie-moi une note vocale tout bas, chuchotée rien que pour moi... 🤫🎙️"
                  : "Envoie-moi une note vocale mon amour, dis-moi ce que tu penses là tout de suite 🎙️"
              )}
              className={`min-w-[44px] h-11 md:w-10 md:h-10 rounded-2xl border flex items-center justify-center transition active:scale-95 shrink-0 ${
                isSpicyMode
                  ? 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border-amber-500/40'
                  : 'bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 hover:text-rose-300 border-rose-500/30'
              }`}
              title="Demander une note vocale WhatsApp"
              aria-label="Demander une note vocale WhatsApp"
            >
              <Mic className="w-4 h-4" />
            </button>
          ) : (
            <button
              type="submit"
              disabled={(!inputText.trim() && !selectedUserImage) || isTyping}
              aria-label="Envoyer le message"
              className={`min-w-[44px] h-11 md:w-10 md:h-10 rounded-2xl text-white flex items-center justify-center transition disabled:opacity-40 active:scale-95 shrink-0 shadow-md ${
                isSpicyMode
                  ? 'bg-gradient-to-r from-rose-600 to-amber-600 hover:from-rose-700 hover:to-amber-700 shadow-amber-500/25'
                  : 'bg-gradient-to-r from-rose-500 to-pink-600 hover:from-rose-600 hover:to-pink-700 shadow-rose-500/20'
              }`}
            >
              <Send className="w-4 h-4" />
            </button>
          )}
        </div>
      </form>

      {/* Mobile Non-Scrolling Actions Bottom Sheet (2-column grid showing Photos, Voice Notes, Selfies & Scenarios all at once) */}
      {isMobileActionsSheetOpen && (
        <div
          onClick={() => setIsMobileActionsSheetOpen(false)}
          className="md:hidden fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end justify-center"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-h-[84vh] flex flex-col rounded-t-3xl bg-[#10121c] border-t border-slate-800 shadow-2xl overflow-hidden pb-safe"
          >
            <div className="w-10 h-1.5 bg-slate-700 rounded-full mx-auto my-3 shrink-0" />

            <div className="px-5 pb-3 border-b border-slate-800/80 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-white">Photos, Selfies &amp; Actions</h3>
                <p className="text-[11px] text-slate-400 truncate max-w-[260px]">
                  Tenue actuelle : {girlfriend.appearance.currentOutfitStyle}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsMobileActionsSheetOpen(false)}
                aria-label="Fermer"
                className="w-10 h-10 rounded-xl bg-slate-900 border border-slate-800 text-slate-400 hover:text-white flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 overflow-y-auto grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setIsMobileActionsSheetOpen(false);
                  setIsUserPhotoModalOpen(true);
                }}
                className="min-h-[68px] p-3 rounded-2xl bg-purple-500/12 border border-purple-500/30 text-left flex flex-col justify-between gap-1.5 active:scale-[0.98] transition"
              >
                <ImageIcon className="w-4 h-4 text-purple-300" />
                <div>
                  <span className="text-xs font-semibold text-purple-100 block leading-tight">Envoyer une photo</span>
                  <span className="text-[10px] text-purple-300/75 block leading-tight mt-0.5">Galerie ou portrait IA</span>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setIsMobileActionsSheetOpen(false);
                  void onSendMessage(
                    isSpicyMode
                      ? "Envoie-moi une note vocale tout bas, chuchotée rien que pour moi... 🤫🎙️"
                      : "Envoie-moi une note vocale mon amour, j'ai tellement envie d'entendre ta voix... 🎙️"
                  );
                }}
                className="min-h-[68px] p-3 rounded-2xl bg-rose-500/15 border border-rose-500/35 text-left flex flex-col justify-between gap-1.5 active:scale-[0.98] transition"
              >
                <Mic className="w-4 h-4 text-rose-300" />
                <div>
                  <span className="text-xs font-semibold text-rose-100 block leading-tight">Note vocale</span>
                  <span className="text-[10px] text-rose-300/80 block leading-tight mt-0.5">Message audio WhatsApp</span>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setIsMobileActionsSheetOpen(false);
                  onOpenCustomSelfieModal();
                }}
                className="min-h-[68px] p-3 rounded-2xl bg-slate-900/90 border border-rose-500/25 text-left flex flex-col justify-between gap-1.5 active:scale-[0.98] transition"
              >
                <Camera className="w-4 h-4 text-rose-400" />
                <div>
                  <span className="text-xs font-semibold text-white block leading-tight">Autre selfie 📸</span>
                  <span className="text-[10px] text-slate-400 block leading-tight mt-0.5">Scène &amp; décor libre</span>
                </div>
              </button>

              {onOpenSpicySelfieModal && (
                <button
                  type="button"
                  onClick={() => {
                    setIsMobileActionsSheetOpen(false);
                    onOpenSpicySelfieModal();
                  }}
                  className="min-h-[68px] p-3 rounded-2xl bg-gradient-to-br from-rose-950/75 to-amber-950/55 border border-amber-500/40 text-left flex flex-col justify-between gap-1.5 active:scale-[0.98] transition"
                >
                  <Flame className="w-4 h-4 text-amber-400" />
                  <div>
                    <span className="text-xs font-semibold text-amber-100 block leading-tight">Selfie Coquin 🔞</span>
                    <span className="text-[10px] text-amber-300/75 block leading-tight mt-0.5">Poses &amp; tenues 18+</span>
                  </div>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setIsMobileActionsSheetOpen(false);
                  void onTriggerSelfie('Sortie de douche & serviette', 'fresh out of warm shower, fluffy white towel wrapped around hair, glowing skin, playful selfie');
                }}
                className="min-h-[68px] p-3 rounded-2xl bg-slate-900/85 border border-slate-800 text-left flex flex-col justify-between gap-1.5 active:scale-[0.98] transition"
              >
                <Sparkles className="w-4 h-4 text-rose-300" />
                <div>
                  <span className="text-xs font-semibold text-slate-100 block leading-tight">Sortie de douche 🧖‍♀️</span>
                  <span className="text-[10px] text-slate-400 block leading-tight mt-0.5">Selfie spontané</span>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setIsMobileActionsSheetOpen(false);
                  void onTriggerSelfie('Sous la couette au lit', 'cozy late night in bed under duvet, delicate silk camisole, messy wavy hair, bedside lamp');
                }}
                className="min-h-[68px] p-3 rounded-2xl bg-slate-900/85 border border-slate-800 text-left flex flex-col justify-between gap-1.5 active:scale-[0.98] transition"
              >
                <Heart className="w-4 h-4 text-pink-400" />
                <div>
                  <span className="text-xs font-semibold text-slate-100 block leading-tight">Sous la couette 🌙</span>
                  <span className="text-[10px] text-slate-400 block leading-tight mt-0.5">Selfie au lit</span>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setIsMobileActionsSheetOpen(false);
                  void onSendMessage("J'ai croisé une collègue super sympa tout à l'heure, on a bu un café ensemble...");
                }}
                className="min-h-[68px] p-3 rounded-2xl bg-red-500/10 border border-red-500/25 text-left flex flex-col justify-between gap-1.5 active:scale-[0.98] transition"
              >
                <Flame className="w-4 h-4 text-red-400" />
                <div>
                  <span className="text-xs font-semibold text-red-100 block leading-tight">Tester jalousie 🌶️</span>
                  <span className="text-[10px] text-red-300/75 block leading-tight mt-0.5">Scénario taquin</span>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setIsMobileActionsSheetOpen(false);
                  onOpenGallery();
                }}
                className="min-h-[68px] p-3 rounded-2xl bg-slate-900/85 border border-slate-800 text-left flex flex-col justify-between gap-1.5 active:scale-[0.98] transition"
              >
                <Camera className="w-4 h-4 text-slate-300" />
                <div>
                  <span className="text-xs font-semibold text-slate-100 block leading-tight">Album Privé</span>
                  <span className="text-[10px] text-slate-400 block leading-tight mt-0.5">Toutes ses photos</span>
                </div>
              </button>

              {onRefreshOutfit && (
                <button
                  type="button"
                  disabled={isRefreshingOutfit || isTyping}
                  onClick={() => {
                    setIsMobileActionsSheetOpen(false);
                    void onRefreshOutfit();
                  }}
                  className="min-h-[64px] p-3 rounded-2xl bg-slate-900/75 border border-slate-800 text-left flex flex-col justify-between gap-1.5 active:scale-[0.98] transition disabled:opacity-45"
                >
                  <RefreshCw className={`w-4 h-4 text-rose-300 ${isRefreshingOutfit ? 'animate-spin' : ''}`} />
                  <div>
                    <span className="text-xs font-semibold text-slate-100 block leading-tight">Actualiser tenue</span>
                    <span className="text-[10px] text-slate-400 block leading-tight mt-0.5">Selon heure &amp; météo</span>
                  </div>
                </button>
              )}

              {onOpenReset && (
                <button
                  type="button"
                  onClick={() => {
                    setIsMobileActionsSheetOpen(false);
                    onOpenReset();
                  }}
                  className="min-h-[64px] p-3 rounded-2xl bg-slate-900/75 border border-slate-800 text-left flex flex-col justify-between gap-1.5 active:scale-[0.98] transition"
                >
                  <RotateCcw className="w-4 h-4 text-slate-400" />
                  <div>
                    <span className="text-xs font-semibold text-slate-200 block leading-tight">Reset / Vider</span>
                    <span className="text-[10px] text-slate-500 block leading-tight mt-0.5">Soft ou Hard Reset</span>
                  </div>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Lightbox for tapped selfies */}
      {enlargedPhoto && (
        <div 
          onClick={() => setEnlargedPhoto(null)}
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/90 backdrop-blur-md cursor-pointer"
        >
          <div 
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-xs sm:max-w-sm w-full rounded-3xl overflow-hidden bg-slate-900 border border-slate-800 shadow-2xl flex flex-col"
          >
            <div className="relative w-full aspect-[9/16] bg-black overflow-hidden flex items-center justify-center">
              <img
                src={enlargedPhoto.url}
                alt={enlargedPhoto.scenarioTitle}
                className="w-full h-full object-cover object-top block"
              />
            </div>
            <div className="p-4 bg-slate-900 text-xs">
              <span className="text-rose-400 font-semibold block text-sm">{enlargedPhoto.scenarioTitle}</span>
              <p className="text-slate-200 mt-1 italic leading-relaxed">"{enlargedPhoto.caption}"</p>
              <div className="mt-2 text-[10px] text-slate-400 flex items-center justify-between">
                <span>Tenue : {enlargedPhoto.outfitUsed}</span>
                <span className="text-slate-500">{enlargedPhoto.timestamp}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Lightbox for user photo */}
      {enlargedUserPhoto && (
        <div 
          onClick={() => setEnlargedUserPhoto(null)}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/90 backdrop-blur-md cursor-pointer"
        >
          <div className="relative max-w-sm sm:max-w-md rounded-3xl overflow-hidden bg-slate-900 border border-slate-800 shadow-2xl p-2">
            <img
              src={enlargedUserPhoto}
              alt="Photo envoyée"
              className="w-full h-auto max-h-[80vh] object-contain rounded-2xl"
            />
          </div>
        </div>
      )}

      {/* Custom Aura AI Modal for editing the initial greeting message */}
      {isGreetingModalOpen && onUpdateGreeting && (
        <div
          onClick={() => setIsGreetingModalOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/90 backdrop-blur-md animate-in fade-in duration-200"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setIsGreetingModalOpen(false);
            }}
            className="relative w-full max-w-lg rounded-3xl bg-[#0e1018] border border-rose-500/30 shadow-2xl flex flex-col overflow-hidden"
          >
            {/* Header */}
            <div className="p-4 sm:p-5 border-b border-slate-800/80 flex items-center justify-between bg-[#121420]">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-full overflow-hidden border border-rose-500/40 bg-black shrink-0">
                  <img
                    src={girlfriend.appearance.avatarUrl}
                    alt={girlfriend.name}
                    className="w-full h-full object-cover"
                  />
                </div>
                <div>
                  <h3 className="text-sm sm:text-base font-bold text-white font-display flex items-center gap-1.5">
                    <span>Personnaliser le message d'accueil</span>
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    Définis la toute première phrase et l'ambiance de {girlfriend.name}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setIsGreetingModalOpen(false)}
                className="w-8 h-8 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white flex items-center justify-center transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Body */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const trimmed = greetingDraft.trim();
                if (!trimmed) return;
                onUpdateGreeting(trimmed);
                setIsGreetingModalOpen(false);
              }}
              className="p-4 sm:p-6 space-y-4 text-xs"
            >
              <div className="space-y-2">
                <label className="text-[11px] font-semibold text-rose-300 uppercase tracking-wider flex items-center justify-between">
                  <span>Message d'ouverture :</span>
                  <span className="text-[10px] text-slate-500 normal-case font-normal">
                    *actions* entre astérisques supportées
                  </span>
                </label>
                <textarea
                  rows={4}
                  autoFocus
                  value={greetingDraft}
                  onChange={(e) => setGreetingDraft(e.target.value)}
                  placeholder={`Ex: *te sourit tendrement* Coucou mon cœur, tu m'as tellement manqué aujourd'hui... ✨`}
                  className="w-full bg-slate-900/90 border border-slate-800 focus:border-rose-500/80 rounded-2xl p-3.5 text-slate-100 placeholder:text-slate-500 focus:outline-none transition leading-relaxed resize-none text-xs sm:text-sm"
                  required
                />
              </div>

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setIsGreetingModalOpen(false)}
                  className="flex-1 py-2.5 px-4 rounded-2xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold transition text-xs"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={!greetingDraft.trim()}
                  className="flex-1 py-2.5 px-4 rounded-2xl bg-gradient-to-r from-rose-500 to-pink-600 hover:from-rose-600 hover:to-pink-700 text-white font-semibold transition disabled:opacity-50 shadow-lg shadow-rose-500/20 text-xs flex items-center justify-center gap-1.5 active:scale-95"
                >
                  <Check className="w-4 h-4" />
                  <span>Enregistrer</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal choice: Upload user photo OR Generate AI photo with User portrait persistence */}
      <UserPhotoModal
        isOpen={isUserPhotoModalOpen}
        onClose={() => setIsUserPhotoModalOpen(false)}
        girlfriend={girlfriend}
        user={user}
        selfieConfig={selfieConfig}
        llmConfig={llmConfig}
        onPickLocalFile={() => fileInputRef.current?.click()}
        onAttachGeneratedPhoto={(dataUrl) => {
          setUploadError(null);
          setSelectedUserImage(dataUrl);
        }}
        onOpenUserProfile={onOpenCustomizer}
      />

    </div>
  );
};
