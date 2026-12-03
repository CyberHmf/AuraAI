/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { 
  ArchivedGirlfriendSummary, CalendarEvent, GirlfriendPersona, UserPersona, LightweightMemory, 
  RealWorldContext, LLMConfig, SelfieConfig, SelfieItem, ChatMessage, VoiceConfig, ChatMode 
} from './types';
import { 
  DEFAULT_USER, INITIAL_MEMORIES, INITIAL_SELFIES, createBlankCustomPersona, buildInitialMemory 
} from './data/presets';
import { fetchLiveContext, getCitySleepStatus, refreshContextClock } from './services/contextService';
import { 
  buildLightweightSystemPrompt, getSlidingWindowMessages, 
  calculateTokenOptimizationStats, analyzeAndExtractFacts,
  evaluateTurnWithAI, summarizeAndExtractMemoryWithAI,
  detectFarewellMemoryTrigger, consolidateDiaryWithAI,
  shouldConsolidateDiary, estimateInjectedDiaryTokens,
  describeVisionImageWithAI,
  analyzeHiddenThoughtsPreReply, reconcileHiddenThoughtsPostReply, mergeHiddenThoughts,
  TurnEvaluationResult,
  MEMORY_PROMPT_LIMITS
} from './services/memoryService';
import { sendChatMessage } from './services/llmService';
import { generateSelfie, detectChatSelfieRequest } from './services/selfieService';
import { speakMessage, stopSpeaking } from './services/speechService';
import { isBlankOnboardingPersona, shouldAutoUpdateOutfit, suggestAdaptiveOutfit } from './services/outfitService';
import {
  getRelativeCountdownLabel,
  getTodayIsoFallback,
  mergeCalendarEvents,
  partitionCalendarEvents,
} from './services/calendarService';

import {
  ActiveStateSnapshotPayload,
  createManualArchive,
  deleteArchiveById,
  listArchives,
  restoreArchiveById,
} from './services/archiveService';

import { TopBar } from './components/TopBar';
import { ChatView } from './components/ChatView';
import { BottomTabBar } from './components/BottomTabBar';
import { PersonaCustomizerModal } from './components/PersonaCustomizerModal';
import { SelfieGalleryModal } from './components/SelfieGalleryModal';
import { TokenMemoryModal } from './components/TokenMemoryModal';
import { DiaryModal } from './components/DiaryModal';
import { CalendarModal } from './components/CalendarModal';
import { ArchivesModal } from './components/ArchivesModal';
import { LLMSettingsModal } from './components/LLMSettingsModal';
import { ResetConfirmModal } from './components/ResetConfirmModal';
import { OfflineIndicator } from './components/OfflineIndicator';
import { OnboardingModal } from './components/OnboardingModal';
import { GirlfriendPortraitModal } from './components/GirlfriendPortraitModal';
import { CustomSelfieRequestModal } from './components/CustomSelfieRequestModal';
import { SpicySelfieModal } from './components/SpicySelfieModal';
import { HiddenThoughtsModal } from './components/HiddenThoughtsModal';
import { LogsModal } from './components/LogsModal';
import { AuthGate } from './components/AuthGate';
import { safeStorage } from './services/safeStorage';
import { logger } from './services/logger';

export default function App() {
  const [authState, setAuthState] = useState<{
    checking: boolean;
    authRequired: boolean;
    authenticated: boolean;
    username: string | null;
  }>({
    checking: true,
    authRequired: true,
    authenticated: false,
    username: null,
  });
  const [isStateHydrated, setIsStateHydrated] = useState(false);

  // 1. Core State with LocalStorage persistence
  const [girlfriend, setGirlfriend] = useState<GirlfriendPersona>(() => {
    const saved = localStorage.getItem('aura_girlfriend');
    return saved ? JSON.parse(saved) : createBlankCustomPersona();
  });

  const [user, setUser] = useState<UserPersona>(() => {
    const saved = localStorage.getItem('aura_user');
    return saved ? JSON.parse(saved) : DEFAULT_USER;
  });

  const [memory, setMemory] = useState<LightweightMemory>(() => {
    const saved = localStorage.getItem('aura_memory');
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch (e) {
        // fallback
      }
    }
    return buildInitialMemory(user);
  });

  const [selfies, setSelfies] = useState<SelfieItem[]>(() => {
    const saved = localStorage.getItem('aura_selfies');
    return saved ? JSON.parse(saved) : INITIAL_SELFIES;
  });

  const [llmConfig, setLlmConfig] = useState<LLMConfig>(() => {
    const saved = localStorage.getItem('aura_llm_config');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (parsed.provider === 'mock') {
          parsed.provider = 'gemini';
        }
        if (parsed.model === 'gemini-2.5-flash' || parsed.model === 'gemini-2.5-pro' || !parsed.model || parsed.model.includes('2.0') || parsed.model.includes('1.5')) {
          parsed.model = 'gemini-3.1-flash-lite';
        }
        parsed.apiKey = '';
        return parsed;
      } catch (e) {
        // fallback
      }
    }
    return {
      provider: 'gemini',
      apiKey: '',
      model: 'gemini-3.1-flash-lite',
      localEndpoint: 'http://localhost:11434/v1',
      maxContextMessages: 12,
      temperature: 0.85,
      memoryInjectionMode: 'compact_json',
    };
  });

  const [selfieConfig, setSelfieConfig] = useState<SelfieConfig>(() => {
    const saved = localStorage.getItem('aura_selfie_config');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (parsed.provider === 'gallery') {
          parsed.provider = 'pollinations';
        }
        parsed.openRouterApiKey = '';
        parsed.nanoGptApiKey = '';
        if (parsed.enablePhotoRequests === undefined) {
          parsed.enablePhotoRequests = true;
        }
        return parsed;
      } catch (e) {
        // fallback below
      }
    }
    return {
      provider: 'pollinations',
      comfyEndpoint: 'http://localhost:8188',
      openRouterApiKey: '',
      nanoGptApiKey: '',
      imageModel: 'flux',
      aspectRatio: '3:4',
      enablePhotoRequests: true,
    };
  });

  const [voiceConfig, setVoiceConfig] = useState<VoiceConfig>(() => {
    const saved = localStorage.getItem('aura_voice_config');
    return saved ? JSON.parse(saved) : {
      provider: 'webspeech',
      edgeVoice: 'fr-FR-VivienneMultilingualNeural',
      localGpuEndpoint: 'http://localhost:8020/v1/audio/speech',
      autoPlay: false,
      pitch: 1.05,
      rate: 0.95,
    };
  });

  // 2. Real-World Live Context (Weather, Time, News)
  const [context, setContext] = useState<RealWorldContext>(() => {
    const baseDefault: RealWorldContext = {
      city: 'Paris',
      temperature: 19,
      weatherCondition: 'Ciel doux et dégagé',
      weatherCode: 1,
      isDay: true,
      currentTime: '14:30',
      timeOfDay: 'afternoon',
      recentNewsHeadlines: [
        'Une exposition de photographie d\'art contemporain fait sensation à Paris',
        'Le festival du film d\'auteur démarre ce week-end'
      ],
      injectWeather: true,
      injectNews: true,
      injectTime: true,
    };
    const saved = localStorage.getItem('aura_context');
    if (saved) {
      try {
        return refreshContextClock({ ...baseDefault, ...JSON.parse(saved) });
      } catch {
        // fallback
      }
    }
    return refreshContextClock(baseDefault);
  });
  const autoOutfitInFlightRef = useRef<boolean>(false);

  // 3. Conversation Messages
  const [messages, setMessages] = useState<ChatMessage[]>(() => {
    const saved = localStorage.getItem('aura_chat_messages');
    if (saved) {
      try {
        const parsed: ChatMessage[] = JSON.parse(saved);
        const hasUserMsg = parsed.some(m => m.sender === 'user');
        if (!hasUserMsg) {
          // Si l'utilisateur n'a jamais envoyé de message, supprimer toutes les barres de séparation fantômes
          return parsed.filter(m => !m.isSystemDivider);
        }
        // Dédupliquer les séparateurs consécutifs
        const cleaned: ChatMessage[] = [];
        for (const msg of parsed) {
          if (msg.isSystemDivider && cleaned.length > 0 && cleaned[cleaned.length - 1].isSystemDivider) {
            cleaned[cleaned.length - 1] = msg;
          } else {
            cleaned.push(msg);
          }
        }
        return cleaned;
      } catch (e) {
        // fallback
      }
    }
    return [
      {
        id: 'msg-welcome',
        sender: 'girlfriend',
        text: girlfriend.initialGreeting || `*te sourit doucement en s'asseyant à côté de toi* Coucou mon cœur... Je suis tellement heureuse que tu sois là. Comment se passe ta journée ? Raconte-moi tout, et n'hésite pas à m'envoyer une photo si tu veux me montrer ce que tu fais ✨`,
        timestamp: 'À l\'instant',
      }
    ];
  });

  const [isTyping, setIsTyping] = useState(false);
  const [isGeneratingSelfie, setIsGeneratingSelfie] = useState(false);
  const [isRefreshingOutfit, setIsRefreshingOutfit] = useState(false);
  const [isSyncingMemory, setIsSyncingMemory] = useState(false);
  const [isConsolidatingDiary, setIsConsolidatingDiary] = useState(false);
  const [syncFeedback, setSyncFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const syncFeedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [memorySaveBanner, setMemorySaveBanner] = useState<'idle' | 'saving' | 'saved'>('idle');
  const memoryBannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const deepSyncInFlightRef = useRef<boolean>(false);
  const deletedMessageIdsRef = useRef<string[]>([]);

  // Warn user before closing tab while farewell long-term memory sync is in flight
  useEffect(() => {
    if (memorySaveBanner !== 'saving') return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [memorySaveBanner]);

  useEffect(() => {
    return () => {
      if (memoryBannerTimerRef.current) clearTimeout(memoryBannerTimerRef.current);
      if (syncFeedbackTimerRef.current) clearTimeout(syncFeedbackTimerRef.current);
    };
  }, []);

  // 4. Chat Mode (SMS vs IRL) & Global Spicy / Intimate Mode
  const [chatMode, setChatMode] = useState<ChatMode>(() => {
    const saved = localStorage.getItem('aura_chat_mode');
    return (saved === 'irl' || saved === 'message') ? saved : 'message';
  });
  const [isSpicyMode, setIsSpicyMode] = useState<boolean>(() => {
    return localStorage.getItem('aura_spicy_mode') === 'true';
  });

  const [isCustomizerOpen, setIsCustomizerOpen] = useState(false);
  const [isGalleryOpen, setIsGalleryOpen] = useState(false);
  const [isMemoryOpen, setIsMemoryOpen] = useState(false);
  const [isDiaryOpen, setIsDiaryOpen] = useState(false);
  const [isCalendarOpen, setIsCalendarOpen] = useState(false);
  const [isArchivesOpen, setIsArchivesOpen] = useState(false);
  const [archives, setArchives] = useState<ArchivedGirlfriendSummary[]>([]);
  const [isLoadingArchives, setIsLoadingArchives] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isResetModalOpen, setIsResetModalOpen] = useState(false);
  const [isOnboardingOpen, setIsOnboardingOpen] = useState(false);
  const [onboardingStep, setOnboardingStep] = useState<1 | 2>(1);
  const [isOnboardingPendingSettings, setIsOnboardingPendingSettings] = useState(false);
  const [isPortraitModalOpen, setIsPortraitModalOpen] = useState(false);
  const [isCustomSelfieModalOpen, setIsCustomSelfieModalOpen] = useState(false);
  const [isSpicySelfieModalOpen, setIsSpicySelfieModalOpen] = useState(false);
  const [isHiddenThoughtsOpen, setIsHiddenThoughtsOpen] = useState(false);
  const [isAnalyzingHiddenThoughts, setIsAnalyzingHiddenThoughts] = useState(false);
  const [isLogsOpen, setIsLogsOpen] = useState(false);
  const [settingsInitialSubTab, setSettingsInitialSubTab] = useState<'llm' | 'voice' | 'image' | 'context' | 'data'>('llm');
  const [isPortraitRedirect, setIsPortraitRedirect] = useState(false);
  const [retryPortraitTrigger, setRetryPortraitTrigger] = useState(0);
  const [retrySkipConfig, setRetrySkipConfig] = useState(false);
  const [mobileActiveView, setMobileActiveView] = useState<'chat' | 'gallery' | 'memory' | 'diary' | 'customizer'>('chat');

  // Handle Mode Switch between SMS and In Real Life
  const handleToggleChatMode = (newMode: ChatMode) => {
    if (newMode === chatMode) return;
    setChatMode(newMode);
    safeStorage.setItem('aura_chat_mode', newMode);

    setMessages(prev => {
      const hasUserMsg = prev.some(m => m.sender === 'user');

      // Si l'utilisateur n'a encore jamais tapé de message (juste le message d'accueil initial),
      // AUCUNE barre de séparation n'a lieu d'apparaître : le sélecteur d'en-tête suffit amplement !
      if (!hasUserMsg) {
        return prev.filter(m => !m.isSystemDivider);
      }

      // Si le dernier message était déjà un séparateur (l'utilisateur re-clique sans avoir écrit)
      const lastMsg = prev[prev.length - 1];
      if (lastMsg && lastMsg.isSystemDivider) {
        const nonDividers = prev.filter(m => !m.isSystemDivider);
        // Si l'utilisateur revient simplement au mode d'avant sans avoir rien écrit, on retire la barre
        const lastRealMsg = nonDividers[nonDividers.length - 1];
        if (lastRealMsg && lastRealMsg.chatMode === newMode) {
          return nonDividers;
        }
        // Sinon on remplace l'unique séparateur par le nouveau mode sans jamais les empiler
        const now = new Date();
        const timeStr = `${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}`;
        return [
          ...nonDividers,
          {
            id: `divider-${Date.now()}`,
            sender: 'girlfriend',
            text: newMode === 'irl' ? '── ✨ Mode Présentiel (IRL) ──' : '── 💬 Mode Messages SMS ──',
            timestamp: timeStr,
            isSystemDivider: true,
            chatMode: newMode,
          }
        ];
      }

      // Une vraie conversation a eu lieu : on insère la barre de séparation pour marquer la transition
      const now = new Date();
      const timeStr = `${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}`;
      const dividerMsg: ChatMessage = {
        id: `divider-${Date.now()}`,
        sender: 'girlfriend',
        text: newMode === 'irl' ? '── ✨ Mode Présentiel (IRL) ──' : '── 💬 Mode Messages SMS ──',
        timestamp: timeStr,
        isSystemDivider: true,
        chatMode: newMode,
      };
      return [...prev, dividerMsg];
    });
  };

  // Handle Global Mode Coquin / Intime Toggle
  const handleToggleSpicyMode = () => {
    const next = !isSpicyMode;
    setIsSpicyMode(next);
    safeStorage.setItem('aura_spicy_mode', String(next));

    setMessages(prev => {
      const hasUserMsg = prev.some(m => m.sender === 'user');
      if (!hasUserMsg) {
        return prev.filter(m => !m.isSystemDivider);
      }

      const now = new Date();
      const timeStr = `${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}`;
      const dividerMsg: ChatMessage = {
        id: `divider-spicy-${Date.now()}`,
        sender: 'girlfriend',
        text: next ? '── 🔥 Mode Coquin & Intime Activé ──' : '── 🕊️ Retour au Mode Classique ──',
        timestamp: timeStr,
        isSystemDivider: true,
        dividerKind: next ? 'spicy_on' : 'spicy_off',
      };

      const lastMsg = prev[prev.length - 1];
      if (lastMsg && lastMsg.isSystemDivider && (lastMsg.dividerKind === 'spicy_on' || lastMsg.dividerKind === 'spicy_off')) {
        const withoutLast = prev.slice(0, -1);
        const wasOnDivider = lastMsg.dividerKind === 'spicy_on';
        if ((wasOnDivider && !next) || (!wasOnDivider && next)) {
          return withoutLast;
        }
        return [...withoutLast, dividerMsg];
      }

      return [...prev, dividerMsg];
    });

    // Immediately adapt her outfit to Mode Coquin (or back to classic weather/calendar outfit)
    if (!isBlankOnboardingPersona(girlfriend)) {
      const syncedClock = refreshContextClock(context);
      void runAutoOutfitUpdate(girlfriend, syncedClock, llmConfig, true, next, memory.calendarEvents);
    }
  };

  // Check server auth status on mount
  useEffect(() => {
    const checkAuth = async () => {
      try {
        const res = await fetch('/api/auth/status');
        if (res.ok) {
          const data = await res.json();
          setAuthState({
            checking: false,
            authRequired: Boolean(data.authRequired ?? true),
            authenticated: Boolean(data.authenticated),
            username: typeof data.username === 'string' ? data.username : null,
          });
          return;
        }
      } catch {
        // fallback if auth endpoint unreachable
      }
      setAuthState({ checking: false, authRequired: false, authenticated: true, username: null });
    };
    checkAuth();
  }, []);

  // Check first launch, load server persistent state, and fetch backend config once authenticated
  useEffect(() => {
    if (authState.checking || !authState.authenticated) return;

    const hydrateStartup = async () => {
      let hasServerState = false;

      try {
        // 1. Charger l'état complet sauvegardé sur le serveur (data/users/<userId>/app_state.json)
        try {
          const stateRes = await fetch('/api/state');
          if (stateRes.ok) {
            const data = await stateRes.json();
            if (data.exists && data.state) {
              hasServerState = true;
              const s = data.state;
              if (s.girlfriend) setGirlfriend(s.girlfriend);
              if (s.user) setUser(s.user);
              if (s.memory) setMemory(s.memory);
              if (s.selfies) setSelfies(s.selfies);
              if (s.messages) setMessages(s.messages);
              if (s.llmConfig) {
                setLlmConfig({ ...s.llmConfig, apiKey: '' });
              }
              if (s.selfieConfig) {
                setSelfieConfig({ enablePhotoRequests: true, ...s.selfieConfig, openRouterApiKey: '', nanoGptApiKey: '' });
              }
              if (s.voiceConfig) setVoiceConfig(s.voiceConfig);
              if (s.chatMode) setChatMode(s.chatMode);
              if (typeof s.isSpicyMode === 'boolean') {
                setIsSpicyMode(s.isSpicyMode);
                safeStorage.setItem('aura_spicy_mode', String(s.isSpicyMode));
              }
              if (s.context) {
                setContext(prev => refreshContextClock({ ...prev, ...s.context }));
              }
              safeStorage.setItem('aura_onboarding_completed', 'true');
            }
          }
        } catch (err) {
          console.warn('Erreur chargement état serveur:', err);
        }

        if (!hasServerState && !localStorage.getItem('aura_onboarding_completed')) {
          setIsOnboardingOpen(true);
        }

        // 2. Config status (seulement si aucun état serveur/local n'existe)
        if (!hasServerState) {
          try {
            const cfgRes = await fetch('/api/config-status');
            if (cfgRes.ok) {
              const data = await cfgRes.json();
              if (data.hasGeminiKey) {
                if (!localStorage.getItem('aura_llm_config')) {
                  setLlmConfig(prev => ({ ...prev, provider: 'gemini' }));
                }
                if (!localStorage.getItem('aura_selfie_config')) {
                  setSelfieConfig(prev => ({ ...prev, provider: 'gemini' }));
                }
              }
            }
          } catch {
            // ignore
          }
        }

        // 3. Vérifier les booléens de clés persistées sur le serveur (aucune clé brute n'est exposée)
        try {
          const keysRes = await fetch('/api/keys');
          if (keysRes.ok) {
            const keys = await keysRes.json();
            if (keys.hasOpenRouterKey || keys.hasNanoGptKey) {
              setSelfieConfig(prev => {
                const isDefaultUnconfigured =
                  !hasServerState ||
                  ((prev.provider === 'pollinations' || prev.provider === 'gemini') && (!prev.imageModel || prev.imageModel === 'flux'));
                const nextProvider = isDefaultUnconfigured && keys.hasNanoGptKey
                  ? 'nanogpt'
                  : prev.provider;
                const nextImageModel = nextProvider === 'nanogpt' && (!prev.imageModel || prev.imageModel === 'flux' || prev.imageModel.includes('/') || prev.imageModel.startsWith('gemini-'))
                  ? 'qwen-image'
                  : prev.imageModel;
                return {
                  ...prev,
                  provider: nextProvider,
                  imageModel: nextImageModel,
                };
              });
            }
          }
        } catch {
          // ignore
        }
        // 4. Charger la liste des archives ("Mes Ex")
        try {
          const archivedList = await listArchives();
          setArchives(archivedList);
        } catch {
          // ignore
        }
      } finally {
        setIsStateHydrated(true);
      }
    };

    hydrateStartup();
  }, [authState.checking, authState.authenticated]);

  const refreshArchives = useCallback(async () => {
    setIsLoadingArchives(true);
    try {
      const list = await listArchives();
      setArchives(list);
    } catch (err) {
      console.warn('Erreur chargement archives:', err);
    } finally {
      setIsLoadingArchives(false);
    }
  }, []);

  const buildActiveArchiveSnapshot = (): ActiveStateSnapshotPayload => ({
    girlfriend,
    user,
    memory,
    selfies,
    messages,
    context,
    chatMode,
    isSpicyMode,
  });

  const handleArchiveCurrentNow = async (): Promise<ArchivedGirlfriendSummary | null> => {
    const created = await createManualArchive(buildActiveArchiveSnapshot(), 'manual');
    await refreshArchives();
    return created;
  };

  const handleRestoreArchive = async (archiveId: string, archiveCurrentFirst: boolean) => {
    stopSpeaking();
    const { state: restored } = await restoreArchiveById(archiveId, {
      archiveCurrentFirst,
      currentStateSnapshot: archiveCurrentFirst ? buildActiveArchiveSnapshot() : undefined,
    });

    if (restored.girlfriend) {
      setGirlfriend(restored.girlfriend);
      safeStorage.setItem('aura_girlfriend', JSON.stringify(restored.girlfriend));
    }
    if (restored.user) {
      setUser(restored.user);
      safeStorage.setItem('aura_user', JSON.stringify(restored.user));
    }
    if (restored.memory) {
      setMemory(restored.memory);
      safeStorage.setItem('aura_memory', JSON.stringify(restored.memory));
    }
    const restoredSelfies = Array.isArray(restored.selfies) ? restored.selfies : [];
    setSelfies(restoredSelfies);
    safeStorage.setItem('aura_selfies', JSON.stringify(restoredSelfies));

    const restoredMessages = Array.isArray(restored.messages) ? restored.messages : [];
    setMessages(restoredMessages);
    safeStorage.setItem('aura_chat_messages', JSON.stringify(restoredMessages));

    if (restored.chatMode === 'irl' || restored.chatMode === 'message') {
      setChatMode(restored.chatMode);
      safeStorage.setItem('aura_chat_mode', restored.chatMode);
    }
    if (typeof restored.isSpicyMode === 'boolean') {
      setIsSpicyMode(restored.isSpicyMode);
      safeStorage.setItem('aura_spicy_mode', String(restored.isSpicyMode));
    }
    if (restored.context) {
      const synced = refreshContextClock(restored.context);
      setContext(synced);
      safeStorage.setItem('aura_context', JSON.stringify(synced));
    }

    deletedMessageIdsRef.current = [];
    safeStorage.setItem('aura_onboarding_completed', 'true');
    setIsOnboardingOpen(false);
    await refreshArchives();
    logger.info('STORAGE', `Archive restaurée avec succès : ${restored.girlfriend?.name || archiveId}`);
  };

  const handleDeleteArchive = async (archiveId: string) => {
    await deleteArchiveById(archiveId);
    setArchives(prev => prev.filter(a => a.id !== archiveId));
  };

  // Sync automatique de l'état complet vers le serveur (data/app_state.json)
  // Conversion automatique des images base64 en fichiers physiques (/api/images/img_...)
  useEffect(() => {
    if (!authState.authenticated || !isStateHydrated) return;

    const timer = setTimeout(() => {
      const safeLlmConfig: LLMConfig = { ...llmConfig, apiKey: '' };
      const safeSelfieConfig: SelfieConfig = {
        ...selfieConfig,
        openRouterApiKey: '',
        nanoGptApiKey: '',
      };

      const fullState = {
        girlfriend,
        user,
        memory,
        selfies,
        messages,
        llmConfig: safeLlmConfig,
        selfieConfig: safeSelfieConfig,
        voiceConfig,
        chatMode,
        isSpicyMode,
        context,
      };

      fetch('/api/state', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          state: fullState,
          deletedMessageIds: deletedMessageIdsRef.current.slice(-30),
        }),
      })
        .then(r => r.json())
        .then(data => {
          if (data.success && data.state) {
            if (Array.isArray(data.mergedProactiveMessages) && data.mergedProactiveMessages.length > 0) {
              setMessages(prev => {
                const existingIds = new Set(prev.map(m => m.id));
                const additions = data.mergedProactiveMessages.filter(
                  (pm: ChatMessage) => pm?.id && !existingIds.has(pm.id) && !deletedMessageIdsRef.current.includes(pm.id)
                );
                return additions.length > 0 ? [...prev, ...additions] : prev;
              });
            }
            safeStorage.setItem('aura_girlfriend', JSON.stringify(data.state.girlfriend));
            safeStorage.setItem('aura_user', JSON.stringify(data.state.user));
            safeStorage.setItem('aura_memory', JSON.stringify(data.state.memory));
            safeStorage.setItem('aura_selfies', JSON.stringify(data.state.selfies));
            safeStorage.setItem('aura_chat_messages', JSON.stringify(data.state.messages));
            safeStorage.setItem('aura_llm_config', JSON.stringify(data.state.llmConfig));
            safeStorage.setItem('aura_selfie_config', JSON.stringify(data.state.selfieConfig));
            safeStorage.setItem('aura_voice_config', JSON.stringify(data.state.voiceConfig));
            safeStorage.setItem('aura_chat_mode', data.state.chatMode);
            if (typeof data.state.isSpicyMode === 'boolean') {
              safeStorage.setItem('aura_spicy_mode', String(data.state.isSpicyMode));
            }
            if (data.state.context) {
              safeStorage.setItem('aura_context', JSON.stringify(data.state.context));
            }
          }
        })
        .catch(err => console.warn('Erreur sync état serveur:', err));
    }, 600);

    return () => clearTimeout(timer);
  }, [authState.authenticated, isStateHydrated, girlfriend, user, memory, selfies, messages, llmConfig, selfieConfig, voiceConfig, chatMode, isSpicyMode, context]);

  // Background polling for Docker-initiated proactive messages (when user is away or tab is open)
  useEffect(() => {
    if (!authState.authenticated || !isStateHydrated) return;

    const syncProactiveMessages = async () => {
      try {
        const res = await fetch('/api/proactive/sync');
        if (!res.ok) return;
        const data = await res.json();
        if (!data || !Array.isArray(data.proactiveMessages) || data.proactiveMessages.length === 0) return;
        if (data.girlfriendId && data.girlfriendId !== girlfriend.id) return;

        setMessages(prev => {
          const existingIds = new Set(prev.map(m => m.id));
          const deletedSet = new Set(deletedMessageIdsRef.current);
          const fresh = (data.proactiveMessages as ChatMessage[]).filter(
            pm => pm?.id && !existingIds.has(pm.id) && !deletedSet.has(pm.id)
          );
          if (fresh.length === 0) return prev;
          const next = [...prev, ...fresh];
          safeStorage.setItem('aura_chat_messages', JSON.stringify(next));
          return next;
        });
      } catch {
        // ignore transient poll errors
      }
    };

    const intervalId = setInterval(() => {
      void syncProactiveMessages();
    }, 25_000);

    const handleWakeCheck = () => {
      if (document.visibilityState === 'visible') {
        void syncProactiveMessages();
      }
    };
    window.addEventListener('focus', handleWakeCheck);
    document.addEventListener('visibilitychange', handleWakeCheck);

    return () => {
      clearInterval(intervalId);
      window.removeEventListener('focus', handleWakeCheck);
      document.removeEventListener('visibilitychange', handleWakeCheck);
    };
  }, [authState.authenticated, isStateHydrated, girlfriend.id]);

  // Remise à zéro SOFT :
  // Archive d'abord la relation en cours (échanges + images + mémoire) dans "Mes Ex" si demandé,
  // puis efface les messages, photos du chat, selfies et mémoire conversationnelle
  // SANS JAMAIS toucher ou écraser le profil actif de la compagne (portrait avatar original, nom, bio, garde-robe intacts)
  const handleSoftReset = async (archiveFirst = true) => {
    logger.clear();
    deletedMessageIdsRef.current = [];
    try {
      await fetch('/api/reset-state', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'soft',
          stateSnapshot: archiveFirst ? buildActiveArchiveSnapshot() : undefined,
          skipArchive: !archiveFirst,
        }),
      });
    } catch (e) {
      console.warn('Erreur reset soft serveur:', e);
    }

    const welcomeGreeting = girlfriend.initialGreeting || (girlfriend.speechStyle.tone === 'gothic'
      ? `*laisse ses doigts effleurer les tiens dans la pénombre* Te revoilà... J'ai fait silence autour de nous. Dis-moi ce qui hante ton esprit mon cœur.`
      : girlfriend.speechStyle.tone === 'rebel'
      ? `*relève la tête avec un sourire en coin* Tiens, regarde qui passe enfin la porte ! Prêt pour une nouvelle aventure ? Dis-moi tout 🎸`
      : girlfriend.speechStyle.tone === 'possessive'
      ? `*te serre immédiatement dans ses bras* Enfin avec moi ! Tu m'as tellement manqué... Promets-moi de ne penser qu'à nous maintenant 💕`
      : `*te sourit doucement en s'asseyant à côté de toi* Coucou ${user.nickname}... Je suis tellement heureuse que tu sois là. Comment se passe ta journée ? Raconte-moi tout ✨`);

    const freshMessages: ChatMessage[] = [
      {
        id: `msg-welcome-${Date.now()}`,
        sender: 'girlfriend',
        text: welcomeGreeting,
        timestamp: 'À l\'instant',
      }
    ];
    setMessages(freshMessages);
    safeStorage.setItem('aura_chat_messages', JSON.stringify(freshMessages));

    const freshMemory: LightweightMemory = buildInitialMemory(user);
    freshMemory.affectionScore = 35;
    freshMemory.currentMood = `Complice et heureuse de redémarrer sur de nouvelles bases avec toi`;
    setMemory(freshMemory);
    safeStorage.setItem('aura_memory', JSON.stringify(freshMemory));

    // Vide l'album de photos et selfies échangés (tout en gardant le portrait de base dans girlfriend.appearance.avatarUrl)
    setSelfies([]);
    safeStorage.setItem('aura_selfies', JSON.stringify([]));
    await refreshArchives();
  };

  // Remise à zéro COMPLÈTE & HARD :
  // Archive d'abord l'ensemble de la compagne (messages, images, mémoire) dans "Mes Ex" si demandé,
  // puis efface la session active tout en préservant les clés API serveur et les archives.
  const handleHardReset = async (archiveFirst = true) => {
    logger.clear();
    deletedMessageIdsRef.current = [];
    try {
      await fetch('/api/reset-state', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'hard',
          stateSnapshot: archiveFirst ? buildActiveArchiveSnapshot() : undefined,
          skipArchive: !archiveFirst,
        }),
      });
    } catch (e) {
      console.warn('Erreur reset hard serveur:', e);
    }

    // Vérifier les clés stockées sur le serveur (booléens uniquement) pour restaurer les fournisseurs actifs
    let storedKeys: { hasGroqKey?: boolean; hasOpenRouterKey?: boolean; hasGeminiKey?: boolean; hasNanoGptKey?: boolean } = {};
    try {
      const res = await fetch('/api/keys');
      if (res.ok) storedKeys = await res.json();
    } catch {
      // fallback
    }

    localStorage.clear();
    setIsSpicyMode(false);

    const freshCustom = createBlankCustomPersona();
    setGirlfriend(freshCustom);
    setUser(DEFAULT_USER);
    setMemory(buildInitialMemory(DEFAULT_USER));
    setSelfies([]);
    setMessages([
      {
        id: `msg-welcome-${Date.now()}`,
        sender: 'girlfriend',
        text: `*te regarde avec curiosité et un doux sourire* Bonjour... C'est le tout début de notre histoire. Définissons ensemble qui je suis et commençons à discuter ✨`,
        timestamp: 'À l\'instant',
      }
    ]);

    // Rétablir le fournisseur actif selon les clés préservées sur le serveur (aucune clé brute côté client)
    const activeProvider = storedKeys.hasGroqKey
      ? 'groq'
      : storedKeys.hasOpenRouterKey
      ? 'openrouter'
      : storedKeys.hasNanoGptKey
      ? 'nanogpt'
      : 'gemini';
    const restoredLlm: LLMConfig = {
      provider: activeProvider,
      apiKey: '',
      model:
        activeProvider === 'groq'
          ? 'llama-3.3-70b-versatile'
          : activeProvider === 'openrouter'
          ? 'meta-llama/llama-3.3-70b-instruct'
          : activeProvider === 'nanogpt'
          ? 'z-ai/glm-5.3-flash'
          : 'gemini-3.1-flash-lite',
      localEndpoint: 'http://localhost:11434/v1',
      maxContextMessages: 8,
      temperature: 0.85,
      memoryInjectionMode: 'compact_json',
    };
    const restoredSelfie: SelfieConfig = {
      provider: storedKeys.hasNanoGptKey ? 'nanogpt' : 'pollinations',
      comfyEndpoint: 'http://localhost:8188',
      openRouterApiKey: '',
      nanoGptApiKey: '',
      imageModel: storedKeys.hasNanoGptKey ? 'qwen-image' : 'flux',
      aspectRatio: '3:4',
      enablePhotoRequests: true,
    };

    setLlmConfig(restoredLlm);
    setSelfieConfig(restoredSelfie);
    safeStorage.setItem('aura_llm_config', JSON.stringify(restoredLlm));
    safeStorage.setItem('aura_selfie_config', JSON.stringify(restoredSelfie));

    setIsResetModalOpen(false);
    setOnboardingStep(1);
    setIsOnboardingPendingSettings(false);
    setIsOnboardingOpen(true);
    await refreshArchives();
  };

  // Sync to safeStorage (Guaranteed Quota-Safe: never throws QuotaExceededError!)
  useEffect(() => {
    safeStorage.setItem('aura_girlfriend', JSON.stringify(girlfriend));
  }, [girlfriend]);

  useEffect(() => {
    safeStorage.setItem('aura_user', JSON.stringify(user));
  }, [user]);

  useEffect(() => {
    safeStorage.setItem('aura_memory', JSON.stringify(memory));
  }, [memory]);

  useEffect(() => {
    safeStorage.setItem('aura_selfies', JSON.stringify(selfies));
  }, [selfies]);

  useEffect(() => {
    safeStorage.setItem('aura_chat_messages', JSON.stringify(messages));
  }, [messages]);

  useEffect(() => {
    safeStorage.setItem('aura_llm_config', JSON.stringify(llmConfig));
  }, [llmConfig]);

  useEffect(() => {
    safeStorage.setItem('aura_selfie_config', JSON.stringify(selfieConfig));
  }, [selfieConfig]);

  useEffect(() => {
    safeStorage.setItem('aura_voice_config', JSON.stringify(voiceConfig));
  }, [voiceConfig]);

  const runAutoOutfitUpdate = async (
    targetGf: GirlfriendPersona,
    targetCtx: RealWorldContext,
    activeLlmConfig: LLMConfig,
    forceRefresh: boolean = false,
    overrideSpicy?: boolean,
    overrideCalendar?: CalendarEvent[]
  ): Promise<GirlfriendPersona> => {
    const effectiveSpicy = overrideSpicy ?? isSpicyMode;
    if (autoOutfitInFlightRef.current || isBlankOnboardingPersona(targetGf)) {
      return targetGf;
    }
    if (!forceRefresh && !shouldAutoUpdateOutfit(targetGf, targetCtx, Date.now(), effectiveSpicy)) {
      return targetGf;
    }
    autoOutfitInFlightRef.current = true;
    setIsRefreshingOutfit(true);
    try {
      const nowMs = Date.now();
      const syncedCtx = refreshContextClock(targetCtx, new Date(nowMs));
      const todayIso = syncedCtx.localDateKey || getTodayIsoFallback();
      const { todayEvents, upcomingEvents } = partitionCalendarEvents(
        overrideCalendar ?? (memory.calendarEvents || []),
        todayIso
      );
      const { outfit } = await suggestAdaptiveOutfit(targetGf, syncedCtx, activeLlmConfig, {
        isSpicyMode: effectiveSpicy,
        todayEvents,
        upcomingEvents,
      });
      const updatedGf: GirlfriendPersona = {
        ...targetGf,
        appearance: {
          ...targetGf.appearance,
          currentOutfitStyle: outfit,
          lastAutoOutfitAt: nowMs,
          lastAutoOutfitDate: syncedCtx.localDateKey,
          lastAutoOutfitCity: syncedCtx.city,
          lastAutoOutfitSpicy: effectiveSpicy,
        },
      };
      setGirlfriend(prev => ({
        ...prev,
        appearance: {
          ...prev.appearance,
          currentOutfitStyle: outfit,
          lastAutoOutfitAt: nowMs,
          lastAutoOutfitDate: syncedCtx.localDateKey,
          lastAutoOutfitCity: syncedCtx.city,
          lastAutoOutfitSpicy: effectiveSpicy,
        },
      }));
      safeStorage.setItem('aura_girlfriend', JSON.stringify(updatedGf));
      return updatedGf;
    } catch {
      return targetGf;
    } finally {
      autoOutfitInFlightRef.current = false;
      setIsRefreshingOutfit(false);
    }
  };

  const handleManualRefreshOutfit = async () => {
    if (autoOutfitInFlightRef.current || isBlankOnboardingPersona(girlfriend)) return;
    setIsRefreshingOutfit(true);
    try {
      let activeContext = refreshContextClock(context);
      try {
        const freshContext = await fetchLiveContext(activeContext.city);
        activeContext = {
          ...activeContext,
          ...freshContext,
          injectWeather: activeContext.injectWeather,
          injectNews: activeContext.injectNews,
          injectTime: activeContext.injectTime,
        };
        setContext(activeContext);
        safeStorage.setItem('aura_context', JSON.stringify(activeContext));
      } catch {
        // Keep current weather if offline; clock is still refreshed
      }
      await runAutoOutfitUpdate(girlfriend, activeContext, llmConfig, true, isSpicyMode, memory.calendarEvents);
    } finally {
      if (!autoOutfitInFlightRef.current) {
        setIsRefreshingOutfit(false);
      }
    }
  };

  // Load live weather & context after state hydration and on city change, then adapt outfit silently if needed
  useEffect(() => {
    if (!authState.authenticated || !isStateHydrated) return;
    let cancelled = false;
    fetchLiveContext(context.city).then(freshContext => {
      if (cancelled) return;
      const merged: RealWorldContext = {
        ...context,
        ...freshContext,
        injectWeather: context.injectWeather,
        injectNews: context.injectNews,
        injectTime: context.injectTime,
      };
      setContext(merged);
      safeStorage.setItem('aura_context', JSON.stringify(merged));
      if (shouldAutoUpdateOutfit(girlfriend, merged, Date.now(), isSpicyMode)) {
        void runAutoOutfitUpdate(girlfriend, merged, llmConfig, false, isSpicyMode, memory.calendarEvents);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [authState.authenticated, isStateHydrated, context.city]);

  // Token Optimization Statistics & Live Calendar Badge
  const activeClock = refreshContextClock(context);
  const todayIso = activeClock.localDateKey || getTodayIsoFallback();
  const { todayEvents: calTodayEvents, upcomingEvents: calUpcomingEvents } = partitionCalendarEvents(
    memory.calendarEvents || [],
    todayIso
  );
  const nextCalEvent = calTodayEvents[0] || calUpcomingEvents[0] || null;
  const calendarBadgeLabel = nextCalEvent
    ? getRelativeCountdownLabel(nextCalEvent.date, todayIso).split(' · ')[0]
    : null;

  const systemPrompt = buildLightweightSystemPrompt(girlfriend, user, memory, context, llmConfig, chatMode, isSpicyMode);
  const slidingHistory = getSlidingWindowMessages(messages, llmConfig.maxContextMessages);
  const tokenStats = calculateTokenOptimizationStats(systemPrompt, slidingHistory, messages);

  // Helper to upsert a photo/selfie summary in long-term visionMemories without duplicates
  const upsertVisionMemoryLine = (nextLine: string, replaceCandidate?: string) => {
    setMemory(prev => {
      const existing = [...(prev.visionMemories || [])];
      if (replaceCandidate) {
        const idx = existing.findIndex(v => v.toLowerCase() === replaceCandidate.toLowerCase());
        if (idx !== -1) {
          existing[idx] = nextLine;
          const updated = { ...prev, visionMemories: existing.slice(-10) };
          safeStorage.setItem('aura_memory', JSON.stringify(updated));
          return updated;
        }
      }
      if (existing.some(v => v.toLowerCase() === nextLine.toLowerCase())) return prev;
      const updated = {
        ...prev,
        visionMemories: [...existing, nextLine].slice(-10),
      };
      safeStorage.setItem('aura_memory', JSON.stringify(updated));
      return updated;
    });
  };

  // Analyzes the generated girlfriend selfie pixels via Vision so she genuinely sees and remembers what she sent
  const enrichGeneratedSelfieWithVision = (params: {
    msgId: string;
    selfie: SelfieItem;
    timeStr: string;
    gfName: string;
    usrName: string;
    snippet?: string;
    fallbackLine: string;
    activeLlmConfig: LLMConfig;
  }) => {
    void describeVisionImageWithAI({
      imageUrlOrDataUrl: params.selfie.url,
      subjectRole: 'girlfriend_selfie',
      scenarioContext: `${params.selfie.scenarioTitle} — tenue : ${params.selfie.outfitUsed}${params.snippet ? ` — ${params.snippet.slice(0, 90)}` : ''}`,
      girlfriendName: params.gfName,
      userName: params.usrName,
      llmConfig: params.activeLlmConfig,
    }).then((visionDesc) => {
      if (!visionDesc) return;
      const upgradedLine = `📸 Selfie de ${params.gfName} (${params.timeStr}) : ${visionDesc} (scène : ${params.selfie.scenarioTitle}, tenue : ${params.selfie.outfitUsed}${params.selfie.isSpicy ? ', intime 18+' : ''})`;
      setMessages(prev =>
        prev.map(m => (m.id === params.msgId ? { ...m, visionSummary: upgradedLine, visionAnalyzed: true } : m))
      );
      upsertVisionMemoryLine(upgradedLine, params.fallbackLine);
    });
  };

  // Trigger selfie generation
  const handleTriggerSelfie = async (
    scenarioTitle: string,
    snippet: string,
    customOutfit?: string,
    outfitReferenceImage?: string,
    isSpicy?: boolean
  ) => {
    setIsGeneratingSelfie(true);
    try {
      const effectiveSpicy = isSpicy ?? isSpicyMode;
      const generated = await generateSelfie(girlfriend, selfieConfig, {
        scenarioTitle,
        scenarioSnippet: snippet,
        customOutfit: outfitReferenceImage ? customOutfit : (customOutfit || girlfriend.appearance.currentOutfitStyle),
        outfitReferenceImage,
        isSpicy: effectiveSpicy,
      }, llmConfig);

      // Add to gallery
      setSelfies(prev => [generated, ...prev]);

      // Add to chat stream as message with image + immediate fallback context + live Vision pixel summary
      const now = new Date();
      const timeStr = `${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}`;
      const snippetShort = snippet ? ` (${snippet.replace(/\s+/g, ' ').trim().slice(0, 85)})` : '';
      const selfieMemLine = `📸 Selfie de ${girlfriend.name} (${timeStr}) : ${generated.scenarioTitle}${snippetShort} — tenue : ${generated.outfitUsed}${effectiveSpicy ? ' (intime 18+)' : ''}`;
      const msgId = `msg-${Date.now()}`;
      const selfieMsg: ChatMessage = {
        id: msgId,
        sender: 'girlfriend',
        text: generated.caption,
        timestamp: timeStr,
        selfie: generated,
        visionSummary: selfieMemLine,
        visionAnalyzed: false,
      };

      setMessages(prev => [...prev, selfieMsg]);
      upsertVisionMemoryLine(selfieMemLine);
      enrichGeneratedSelfieWithVision({
        msgId,
        selfie: generated,
        timeStr,
        gfName: girlfriend.name,
        usrName: user.name,
        snippet,
        fallbackLine: selfieMemLine,
        activeLlmConfig: llmConfig,
      });
    } catch (err) {
      console.error('Selfie generation error:', err);
    } finally {
      setIsGeneratingSelfie(false);
    }
  };

  // Visual-only thumbs/heart marker for user convenience (does not alter LLM context)
  const handleToggleMessageReaction = (msgId: string, reaction: 'like' | 'heart') => {
    setMessages(prev =>
      prev.map(m => {
        if (m.id !== msgId) return m;
        return {
          ...m,
          userReaction: m.userReaction === reaction ? null : reaction,
        };
      })
    );
  };

  // Supprime une image générée de l'Album Privé et du disque serveur (sans jamais toucher à l'avatar du profil)
  const removeSelfieFromGalleryAndDisk = (selfie?: SelfieItem) => {
    if (!selfie) return;
    setSelfies(prev => {
      const next = prev.filter(s => s.id !== selfie.id && s.url !== selfie.url);
      safeStorage.setItem('aura_selfies', JSON.stringify(next));
      return next;
    });
    if (selfie.url && selfie.url.startsWith('/api/images/') && selfie.url !== girlfriend.appearance.avatarUrl) {
      const filename = selfie.url.replace('/api/images/', '').split('?')[0];
      if (filename) {
        fetch(`/api/images/${encodeURIComponent(filename)}`, { method: 'DELETE' }).catch(() => {});
      }
    }
  };

  // Background & manual AI Long-Term Memory consolidation + 50-message Diary summarizer
  const runDeepMemoryAndDiarySync = async (
    allMessages: ChatMessage[],
    targetGf: GirlfriendPersona,
    targetUser: UserPersona,
    targetMemory: LightweightMemory,
    activeLlmConfig: LLMConfig,
    generateDiary: boolean,
    isManualTrigger: boolean = false,
    showGuardBanner: boolean = false
  ) => {
    if (deepSyncInFlightRef.current) return;
    const realMessages = allMessages.filter(m => !m.isSystemDivider && !m.isError && (m.text || m.userImage || m.selfie || m.visionSummary));
    if (realMessages.length < 2) {
      if (isManualTrigger) {
        setSyncFeedback({ ok: false, text: "Discute un peu plus (au moins 2 messages) avant de lancer l'analyse." });
      }
      return;
    }

    deepSyncInFlightRef.current = true;
    if (isManualTrigger) {
      setIsSyncingMemory(true);
      setSyncFeedback(null);
    }
    if (showGuardBanner) {
      if (memoryBannerTimerRef.current) clearTimeout(memoryBannerTimerRef.current);
      setMemorySaveBanner('saving');
    }
    let syncSucceeded = false;
    let feedbackMsg = '';
    try {
      // Pre-pass: ensure recent exchanged photos (user Vision + girlfriend selfies) have pixel-level Vision summaries
      let enrichedMessages = allMessages;
      let workingMemory = targetMemory;
      const newVisionEntries: string[] = [];
      const replacedVisionMap = new Map<string, string>();

      const recentSlice = allMessages.slice(-50);
      const userPhotosToDescribe = recentSlice
        .filter(m => !m.isError && m.userImage && !m.visionAnalyzed)
        .slice(-3);

      const selfiesToDescribe = recentSlice
        .filter(m => !m.isError && m.selfie && !m.visionAnalyzed)
        .slice(-3);

      const visionUpdatesById = new Map<string, { summary: string; analyzed: boolean }>();
      if (userPhotosToDescribe.length > 0) {
        const described = await Promise.all(
          userPhotosToDescribe.map(async (m) => {
            const desc = await describeVisionImageWithAI({
              imageUrlOrDataUrl: m.userImage!,
              subjectRole: 'user_photo',
              userText: m.text,
              girlfriendName: targetGf.name,
              userName: targetUser.name,
              llmConfig: activeLlmConfig,
            });
            return { id: m.id, timestamp: m.timestamp, desc, prevSummary: m.visionSummary };
          })
        );
        for (const item of described) {
          if (item.desc) {
            const line = `📷 Photo de ${targetUser.name} (${item.timestamp || 'récemment'}) : ${item.desc}`;
            visionUpdatesById.set(item.id, { summary: line, analyzed: true });
            if (item.prevSummary) replacedVisionMap.set(item.prevSummary.toLowerCase(), line);
            newVisionEntries.push(line);
          }
        }
      }

      if (selfiesToDescribe.length > 0) {
        const describedSelfies = await Promise.all(
          selfiesToDescribe.map(async (m) => {
            const desc = await describeVisionImageWithAI({
              imageUrlOrDataUrl: m.selfie!.url,
              subjectRole: 'girlfriend_selfie',
              scenarioContext: `${m.selfie!.scenarioTitle} — tenue : ${m.selfie!.outfitUsed}`,
              girlfriendName: targetGf.name,
              userName: targetUser.name,
              llmConfig: activeLlmConfig,
            });
            return { id: m.id, timestamp: m.timestamp, selfie: m.selfie!, desc, prevSummary: m.visionSummary };
          })
        );
        for (const item of describedSelfies) {
          if (item.desc) {
            const line = `📸 Selfie de ${targetGf.name} (${item.timestamp || 'récemment'}) : ${item.desc} (scène : ${item.selfie.scenarioTitle}, tenue : ${item.selfie.outfitUsed}${item.selfie.isSpicy ? ', intime 18+' : ''})`;
            visionUpdatesById.set(item.id, { summary: line, analyzed: true });
            if (item.prevSummary) replacedVisionMap.set(item.prevSummary.toLowerCase(), line);
            newVisionEntries.push(line);
          }
        }
      }

      for (const m of recentSlice) {
        if (m.selfie && !m.isError) {
          const resolvedUpdate = visionUpdatesById.get(m.id)?.summary;
          const selfieLine = resolvedUpdate || m.visionSummary || `📸 Selfie de ${targetGf.name} (${m.timestamp || 'récemment'}) : ${m.selfie.scenarioTitle} — tenue : ${m.selfie.outfitUsed}${m.selfie.isSpicy ? ' (intime 18+)' : ''}`;
          newVisionEntries.push(selfieLine);
        }
      }

      if (visionUpdatesById.size > 0) {
        enrichedMessages = allMessages.map(m => {
          const upd = visionUpdatesById.get(m.id);
          return upd ? { ...m, visionSummary: upd.summary, visionAnalyzed: upd.analyzed } : m;
        });
        setMessages(prev => prev.map(m => {
          const upd = visionUpdatesById.get(m.id);
          return upd ? { ...m, visionSummary: upd.summary, visionAnalyzed: upd.analyzed } : m;
        }));
      }

      if (newVisionEntries.length > 0) {
        const mergedVision = (workingMemory.visionMemories || []).map(v => replacedVisionMap.get(v.toLowerCase()) || v);
        const seenVision = new Set(mergedVision.map(v => v.toLowerCase()));
        for (const entry of newVisionEntries) {
          if (!seenVision.has(entry.toLowerCase())) {
            seenVision.add(entry.toLowerCase());
            mergedVision.push(entry);
          }
        }
        workingMemory = {
          ...workingMemory,
          visionMemories: mergedVision.slice(-10),
        };
      }

      const syncedClock = refreshContextClock(context);
      const syncTodayIso = syncedClock.localDateKey || getTodayIsoFallback();
      const summary = await summarizeAndExtractMemoryWithAI({
        girlfriendName: targetGf.name,
        userName: targetUser.name,
        messages: enrichedMessages,
        currentMemory: workingMemory,
        generateDiary,
        currentDateIso: syncTodayIso,
        currentDayOfWeek: syncedClock.dayOfWeek,
        llmConfig: activeLlmConfig,
      });
      if (!summary) {
        if (newVisionEntries.length > 0) {
          setMemory(prev => {
            const updated = { ...prev, visionMemories: workingMemory.visionMemories };
            safeStorage.setItem('aura_memory', JSON.stringify(updated));
            return updated;
          });
        }
        feedbackMsg = "L'analyse IA n'a pas pu aboutir (vérifie ta clé ou le modèle sélectionné dans Réglages).";
        return;
      }
      syncSucceeded = true;

      const realCount = realMessages.length;
      const mergeUnique = (existing: string[], incoming?: string[], maxLen: number = 16) => {
        if (!incoming || incoming.length === 0) return existing;
        const consolidatedSeen = new Set<string>();
        const prioritized: string[] = [];
        for (const item of [...incoming, ...existing]) {
          const trimmed = item.trim();
          if (!trimmed) continue;
          const key = trimmed.toLowerCase();
          if (consolidatedSeen.has(key)) continue;
          consolidatedSeen.add(key);
          prioritized.push(trimmed);
          if (prioritized.length >= maxLen) break;
        }
        return prioritized.length > 0 ? prioritized : existing.slice(-maxLen);
      };

      const applySummaryToMemory = (prev: LightweightMemory): LightweightMemory => {
        const nextDiaryEntries = summary.diaryEntry
          ? [
              {
                id: `entry-${Date.now()}`,
                date: 'Aujourd’hui',
                time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
                title: summary.diaryEntry.title,
                content: summary.diaryEntry.content,
                mood: summary.diaryEntry.mood,
              },
              ...(prev.diaryEntries || []),
            ].slice(0, 50)
          : prev.diaryEntries;

        const nextCalendarEvents = summary.calendarEvents?.length
          ? mergeCalendarEvents(prev.calendarEvents || [], summary.calendarEvents, syncTodayIso)
          : prev.calendarEvents;

        return {
          ...prev,
          factsAboutUser: mergeUnique(prev.factsAboutUser, summary.factsAboutUser, 24),
          activePlans: mergeUnique(prev.activePlans || [], summary.activePlans, 12),
          factsAboutUs: mergeUnique(prev.factsAboutUs, summary.factsAboutUs, 12),
          insideJokes: mergeUnique(prev.insideJokes, summary.insideJokes, 8),
          calendarEvents: nextCalendarEvents,
          visionMemories: workingMemory.visionMemories || prev.visionMemories,
          diaryEntries: nextDiaryEntries,
          lastCompressedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          lastDeepMemoryMsgCount: realCount,
          ...(summary.diaryEntry ? { lastDiarySummaryMsgCount: realCount } : {}),
        };
      };

      const snapshotAfterSummary = applySummaryToMemory(workingMemory);
      setMemory(prev => {
        const updated = applySummaryToMemory(prev);
        safeStorage.setItem('aura_memory', JSON.stringify(updated));
        return updated;
      });

      const factsTotal = snapshotAfterSummary.factsAboutUser.length;
      const jokesTotal = snapshotAfterSummary.insideJokes.length;
      const visionTotal = (snapshotAfterSummary.visionMemories || []).length;
      const calTotal = (snapshotAfterSummary.calendarEvents || []).length;
      feedbackMsg = `✅ Mémoire mise à jour : ${factsTotal} faits, ${calTotal} dates, ${jokesTotal} inside jokes, ${visionTotal} photos${summary.diaryEntry ? ' + 1 page de journal' : ''}.`;

      logger.info('LLM_CHAT', 'Mémoire long terme, Calendrier & Journal IA mis à jour sur les 50 derniers messages', {
        diaryGenerated: Boolean(summary.diaryEntry),
        factsCount: summary.factsAboutUser?.length ?? 0,
        calendarEventsCount: calTotal,
        insideJokesCount: summary.insideJokes?.length ?? 0,
        visionCount: visionTotal,
        plansCount: summary.activePlans?.length ?? 0,
      });

      // Automatic meta-consolidation if the diary exceeds safe size/entry limits
      const digestCheck = shouldConsolidateDiary(snapshotAfterSummary);
      if (digestCheck.needed) {
        const consolidated = await consolidateDiaryWithAI({
          girlfriendName: targetGf.name,
          userName: targetUser.name,
          entriesToDigest: digestCheck.olderEntriesToDigest,
          currentMemory: snapshotAfterSummary,
          llmConfig: activeLlmConfig,
        });
        if (consolidated && consolidated.masterSummary) {
          const digestedNowIds = digestCheck.olderEntriesToDigest.map(e => e.id);
          const digestTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
          setMemory(prev => {
            const mergedDigestedIds = Array.from(
              new Set([...(prev.diaryDigestedIds || []), ...digestedNowIds])
            ).slice(-80);
            const updated: LightweightMemory = {
              ...prev,
              diaryMasterSummary: consolidated.masterSummary,
              diaryDigestedIds: mergedDigestedIds,
              lastDiaryDigestAt: digestTime,
              activePlans: mergeUnique(prev.activePlans || [], consolidated.extractedPlans, 12),
            };
            safeStorage.setItem('aura_memory', JSON.stringify(updated));
            return updated;
          });
          logger.info('LLM_CHAT', 'Chronique globale du journal compactée automatiquement (plafond tokens préservé)', {
            digestedEntriesCount: digestedNowIds.length,
            masterLengthChars: consolidated.masterSummary.length,
          });
        }
      }
    } catch (err) {
      console.warn('Deep memory sync warning:', err);
      feedbackMsg = "Erreur réseau lors de l'analyse mémoire IA.";
    } finally {
      deepSyncInFlightRef.current = false;
      if (isManualTrigger) {
        setIsSyncingMemory(false);
        if (feedbackMsg) {
          if (syncFeedbackTimerRef.current) clearTimeout(syncFeedbackTimerRef.current);
          setSyncFeedback({ ok: syncSucceeded, text: feedbackMsg });
          syncFeedbackTimerRef.current = setTimeout(() => setSyncFeedback(null), 6500);
        }
      }
      if (showGuardBanner) {
        if (syncSucceeded) {
          setMemorySaveBanner('saved');
          memoryBannerTimerRef.current = setTimeout(() => {
            setMemorySaveBanner('idle');
          }, 4200);
        } else {
          setMemorySaveBanner('idle');
        }
      }
    }
  };

  // Manual trigger to compress older diary entries into the bounded master chronicle
  const handleConsolidateDiaryNow = async () => {
    if (isConsolidatingDiary || (memory.diaryEntries || []).length < 4) return;
    setIsConsolidatingDiary(true);
    try {
      const digestedSet = new Set(memory.diaryDigestedIds || []);
      const older = (memory.diaryEntries || []).slice(MEMORY_PROMPT_LIMITS.MAX_RECENT_DIARY_COUNT);
      const undigested = older.filter(e => !digestedSet.has(e.id));
      const targets = undigested.length > 0 ? undigested : older;
      if (targets.length === 0) return;

      const consolidated = await consolidateDiaryWithAI({
        girlfriendName: girlfriend.name,
        userName: user.name,
        entriesToDigest: targets,
        currentMemory: memory,
        llmConfig,
      });
      if (consolidated && consolidated.masterSummary) {
        const digestedNowIds = targets.map(e => e.id);
        const digestTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        setMemory(prev => {
          const mergedDigestedIds = Array.from(
            new Set([...(prev.diaryDigestedIds || []), ...digestedNowIds])
          ).slice(-80);
          const mergedPlans = consolidated.extractedPlans?.length
            ? Array.from(new Set([...(prev.activePlans || []), ...consolidated.extractedPlans])).slice(-12)
            : prev.activePlans;
          const updated: LightweightMemory = {
            ...prev,
            diaryMasterSummary: consolidated.masterSummary,
            diaryDigestedIds: mergedDigestedIds,
            lastDiaryDigestAt: digestTime,
            activePlans: mergedPlans,
          };
          safeStorage.setItem('aura_memory', JSON.stringify(updated));
          return updated;
        });
      }
    } catch (err) {
      console.warn('Manual diary consolidation warning:', err);
    } finally {
      setIsConsolidatingDiary(false);
    }
  };

  // Cœur partagé entre l'envoi normal et la régénération ("seconde passe") d'une réponse de la compagne
  const generateGirlfriendReply = async (
    userMsg: ChatMessage,
    historyBeforeUserMsg: ChatMessage[],
    currentMemory: LightweightMemory,
    allowAutoDiary: boolean,
    overrideGirlfriend?: GirlfriendPersona,
    overrideContext?: RealWorldContext,
    overrideSpicyMode?: boolean,
    nightWakeupDirective?: string,
    turnSubtextDirective?: string,
    hadPreReplyThought?: boolean
  ) => {
    const activeGirlfriend = overrideGirlfriend || girlfriend;
    const activeContext = overrideContext || refreshContextClock(context);
    const activeSpicyMode = overrideSpicyMode ?? isSpicyMode;
    const text = userMsg.text;
    const response = await sendChatMessage(
      text,
      historyBeforeUserMsg,
      activeGirlfriend,
      user,
      currentMemory,
      activeContext,
      llmConfig,
      userMsg.userImage,
      chatMode,
      activeSpicyMode,
      nightWakeupDirective,
      turnSubtextDirective
    );

    // Nettoyer d'éventuelles balises factices *selfie* / [selfie] si le LLM en a écrit AVANT de générer l'image
    const cleanedResponseText = response.text
      .replace(/(\*|\[\s*)\s*(?:selfie|photo|envoie\s+une?\s+(?:photo|selfie)|prend\s+un\s+selfie)\s*(\*|\])/gi, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim() || response.text;

    // Détection naturelle et fiable d'une demande explicite de photo / selfie / apparence dans le chat
    const normalizedText = text.trim();
    const isExplicitSelfieRequest = detectChatSelfieRequest(normalizedText, Boolean(userMsg.userImage));

    // 1. On attend la réponse de la Girlfriend pour injecter SA description (tenue, coiffure, décor, action) dans le prompt image !
    let selfieItem: SelfieItem | undefined = undefined;
    if (isExplicitSelfieRequest && selfieConfig.enablePhotoRequests !== false && !response.isError) {
      setIsGeneratingSelfie(true);
      try {
        selfieItem = await generateSelfie(activeGirlfriend, selfieConfig, {
          scenarioTitle: activeSpicyMode ? 'Selfie Intime sur demande' : 'Selfie sur demande',
          scenarioSnippet: `user asked: "${normalizedText}" — candid authentic selfie matching her exact current description`,
          girlfriendReply: cleanedResponseText,
          isSpicy: activeSpicyMode,
        }, llmConfig);
        setSelfies(prev => [selfieItem!, ...prev]);
      } catch (err) {
        console.warn('Erreur génération selfie sur demande:', err);
      } finally {
        setIsGeneratingSelfie(false);
      }
    }

    // Check if user requested a voice note, audio or whisper
    const wantsVoiceNote = /vocal|voix|audio|chuchote|murmure|note vocale|dis-le|entendre/i.test(text);
    let voiceNoteItem = undefined;
    if (wantsVoiceNote) {
      const waveform = Array.from({ length: 28 }, (_, i) => {
        return Math.floor(Math.sin(i * 0.45) * 35 + 50 + (Math.random() * 25));
      });

      voiceNoteItem = {
        durationSeconds: Math.min(25, Math.max(5, Math.round(cleanedResponseText.length / 15))),
        transcript: cleanedResponseText,
        waveform,
        isWhisper: /chuchote|murmure|secret|nuit|lit/i.test(text),
      };
    }

    const gfTimeStr = `${new Date().getHours().toString().padStart(2, '0')}:${new Date().getMinutes().toString().padStart(2, '0')}`;
    const selfieMemLine = selfieItem
      ? `📸 Selfie de ${activeGirlfriend.name} (${gfTimeStr}) : ${selfieItem.scenarioTitle} — tenue : ${selfieItem.outfitUsed}${selfieItem.isSpicy ? ' (intime 18+)' : ''}`
      : undefined;

    const gfMsgId = `msg-gf-${Date.now()}`;
    const gfMsg: ChatMessage = {
      id: gfMsgId,
      sender: 'girlfriend',
      text: cleanedResponseText,
      timestamp: gfTimeStr,
      createdAtMs: Date.now(),
      ...(nightWakeupDirective ? { wokeUpFromSleep: true } : {}),
      selfie: selfieItem,
      visionSummary: selfieMemLine,
      ...(selfieItem ? { visionAnalyzed: false } : {}),
      voiceNote: voiceNoteItem,
      reactionMood: currentMemory.jealousyState?.isJealous
        ? 'jealous'
        : activeSpicyMode || (currentMemory.emotionalState?.desireLevel ?? 0) >= 70
        ? 'spicy'
        : undefined,
      tokenCountEstimate: response.tokensUsedEstimate,
      isError: response.isError,
    };

    const nextMessagesSnapshot = [
      ...historyBeforeUserMsg,
      { ...userMsg, isError: Boolean(response.isError) },
      gfMsg,
    ];

    setMessages(prev => {
      const next = response.isError
        ? prev.map(m => (m.id === userMsg.id ? { ...m, isError: true } : m))
        : prev.map(m => (m.id === userMsg.id ? { ...m, isError: false } : m));
      return [...next, gfMsg];
    });

    if (selfieItem && selfieMemLine) {
      upsertVisionMemoryLine(selfieMemLine);
      enrichGeneratedSelfieWithVision({
        msgId: gfMsgId,
        selfie: selfieItem,
        timeStr: gfTimeStr,
        gfName: activeGirlfriend.name,
        usrName: user.name,
        snippet: normalizedText,
        fallbackLine: selfieMemLine,
        activeLlmConfig: llmConfig,
      });
    }

    // Background factual Vision summary when the user sent an image
    if (userMsg.userImage && !response.isError) {
      void describeVisionImageWithAI({
        imageUrlOrDataUrl: userMsg.userImage,
        subjectRole: 'user_photo',
        userText: text,
        girlfriendName: activeGirlfriend.name,
        userName: user.name,
        llmConfig,
      }).then((visionDesc) => {
        if (!visionDesc) return;
        const line = `📷 Photo de ${user.name} (${userMsg.timestamp}) : ${visionDesc}`;
        setMessages(prev => prev.map(m => (m.id === userMsg.id ? { ...m, visionSummary: line, visionAnalyzed: true } : m)));
        upsertVisionMemoryLine(line);
      });
    }

    // Intelligent background AI Long-Term Memory consolidation & 50-message Diary synthesis
    if (allowAutoDiary && !response.isError) {
      const realCount = nextMessagesSnapshot.filter(m => !m.isSystemDivider && !m.isError).length;
      const sinceLastDiary = realCount - (currentMemory.lastDiarySummaryMsgCount || 0);
      const sinceLastDeep = realCount - (currentMemory.lastDeepMemoryMsgCount || 0);
      const isFarewell = detectFarewellMemoryTrigger(text);
      if (isFarewell) {
        void runDeepMemoryAndDiarySync(nextMessagesSnapshot, activeGirlfriend, user, currentMemory, llmConfig, true, false, true);
      } else if (sinceLastDiary >= 12) {
        void runDeepMemoryAndDiarySync(nextMessagesSnapshot, activeGirlfriend, user, currentMemory, llmConfig, true, false);
      } else if (sinceLastDeep >= 4) {
        void runDeepMemoryAndDiarySync(nextMessagesSnapshot, activeGirlfriend, user, currentMemory, llmConfig, false, false);
      }
    }

    // Background post-reply reconciliation: detects if she confessed any active hidden thoughts in chat
    // or silently formed a pokerface reaction right after replying.
    if (!response.isError) {
      const activeThoughtsSnapshot = (currentMemory.hiddenThoughts || []).filter(t => t.status === 'hidden');
      void reconcileHiddenThoughtsPostReply({
        girlfriendName: activeGirlfriend.name,
        userName: user.name,
        latestUserText: text,
        girlfriendReply: cleanedResponseText,
        activeHiddenThoughts: activeThoughtsSnapshot,
        allowPostReplyCapture: !hadPreReplyThought,
        llmConfig,
      }).then((rec) => {
        if (!rec) return;
        const hasReveals = Array.isArray(rec.revealedIds) && rec.revealedIds.length > 0;
        const hasPostThought = Boolean(rec.postReplyPokerfaceThought?.thought);
        if (!hasReveals && !hasPostThought) return;
        setMemory(prev => {
          const nextHidden = mergeHiddenThoughts(prev.hiddenThoughts || [], {
            revealIds: rec.revealedIds || [],
            addThought: rec.postReplyPokerfaceThought || null,
            nowLabel: gfTimeStr,
          });
          const updated: LightweightMemory = { ...prev, hiddenThoughts: nextHidden };
          safeStorage.setItem('aura_memory', JSON.stringify(updated));
          return updated;
        });
      });
    }

    // Auto-play voice if configured
    if (voiceConfig.autoPlay && !response.isError) {
      speakMessage(response.text, activeGirlfriend, voiceConfig);
    }
  };

  // Send Chat Message Flow (with AI emotional intelligence, autonomous Mode Coquin & multimodal vision)
  const handleSendMessage = async (text: string, userImage?: string) => {
    const now = new Date();
    const timeStr = `${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}`;

    const userMsg: ChatMessage = {
      id: `msg-user-${Date.now()}`,
      sender: 'user',
      text,
      userImage,
      timestamp: timeStr,
      createdAtMs: now.getTime(),
    };

    let historyBeforeUserMsg = messages;
    setMessages([...historyBeforeUserMsg, userMsg]);
    setIsTyping(true);

    // 1. Instant local baseline extraction
    const extractedUpdates = analyzeAndExtractFacts(text, memory, Boolean(userImage));
    let currentMemory: LightweightMemory = extractedUpdates ? { ...memory, ...extractedUpdates } : memory;
    let effectiveSpicyMode = isSpicyMode;

    let activeContext = refreshContextClock(context);
    const evalTodayIso = activeContext.localDateKey || getTodayIsoFallback();

    // 2. Real-time AI emotional intelligence, critical-fact & dated calendar evaluator
    let lastAiEval: TurnEvaluationResult | null = null;
    try {
      const aiEval = await evaluateTurnWithAI({
        girlfriendName: girlfriend.name,
        userName: user.name,
        recentMessages: historyBeforeUserMsg,
        latestUserText: text,
        hasImage: Boolean(userImage),
        currentMemory,
        isSpicyMode,
        currentDateIso: evalTodayIso,
        currentDayOfWeek: activeContext.dayOfWeek,
        llmConfig,
      });
      lastAiEval = aiEval;

      if (aiEval) {
        const mergedPlans = [...(currentMemory.activePlans || [])];
        const mergedFacts = [...currentMemory.factsAboutUser];
        for (const uf of aiEval.urgentFacts || []) {
          const lower = uf.toLowerCase();
          const alreadyInPlans = mergedPlans.some(p => p.toLowerCase() === lower);
          const alreadyInFacts = mergedFacts.some(f => f.toLowerCase() === lower);
          if (!alreadyInPlans && !alreadyInFacts) {
            if (/(paris|voyage|semaine|mois|jour|demain|venir|rejoindre|secret|promet|promis|projet|rendez-vous|rencontr)/i.test(uf)) {
              mergedPlans.push(uf);
            } else {
              mergedFacts.push(uf);
            }
          }
        }

        const mergedCal = aiEval.calendarEvents?.length
          ? mergeCalendarEvents(currentMemory.calendarEvents || [], aiEval.calendarEvents, evalTodayIso)
          : currentMemory.calendarEvents;

        const nextJealousy = aiEval.jealousy
          ? aiEval.jealousy.isJealous
            ? {
                isJealous: true,
                level: (aiEval.jealousy.level === 'none' ? 'curious' : aiEval.jealousy.level) as 'curious' | 'piquante' | 'possessive',
                triggerReason: aiEval.jealousy.triggerReason || currentMemory.jealousyState?.triggerReason,
                turnsRemaining: 2,
                lastTriggeredAt: timeStr,
              }
            : currentMemory.jealousyState?.isJealous && aiEval.affectionDelta > 0
            ? { isJealous: false, level: 'none' as const, turnsRemaining: 0 }
            : currentMemory.jealousyState
          : currentMemory.jealousyState;

        currentMemory = {
          ...currentMemory,
          affectionScore: Math.max(0, Math.min(100, currentMemory.affectionScore + (aiEval.affectionDelta || 0))),
          currentMood: aiEval.primaryEmotion || currentMemory.currentMood,
          activePlans: mergedPlans.slice(-12),
          factsAboutUser: mergedFacts.slice(-24),
          calendarEvents: mergedCal,
          jealousyState: nextJealousy,
          emotionalState: {
            emotionCategory: aiEval.emotionCategory,
            primaryEmotion: aiEval.primaryEmotion || currentMemory.currentMood,
            intensity: aiEval.intensity,
            desireLevel: aiEval.desireLevel,
            internalThought: aiEval.internalThought,
            updatedAt: timeStr,
          },
        };

        // Autonomous Mode Coquin transition when desire / tension naturally surges
        if (currentMemory.autoSpicyEnabled !== false && aiEval.shouldActivateSpicyMode && !effectiveSpicyMode) {
          effectiveSpicyMode = true;
          setIsSpicyMode(true);
          safeStorage.setItem('aura_spicy_mode', 'true');
          const autoDivider: ChatMessage = {
            id: `divider-spicy-auto-${Date.now()}`,
            sender: 'girlfriend',
            text: `── 🔥 ${girlfriend.name} a basculé en Mode Coquin ──`,
            timestamp: timeStr,
            isSystemDivider: true,
            dividerKind: 'spicy_auto',
          };
          setMessages([...historyBeforeUserMsg, userMsg, autoDivider]);
        }
      }
    } catch {
      // Fail gracefully to baseline memory
    }

    setMemory(currentMemory);
    safeStorage.setItem('aura_memory', JSON.stringify(currentMemory));

    try {
      if (!activeContext.lastFetchedAt || Date.now() - activeContext.lastFetchedAt > 30 * 60 * 1000) {
        const freshContext = await fetchLiveContext(activeContext.city);
        activeContext = {
          ...activeContext,
          ...freshContext,
          injectWeather: activeContext.injectWeather,
          injectNews: activeContext.injectNews,
          injectTime: activeContext.injectTime,
        };
        setContext(activeContext);
        safeStorage.setItem('aura_context', JSON.stringify(activeContext));
      }

      let activeGirlfriend = girlfriend;
      if (shouldAutoUpdateOutfit(activeGirlfriend, activeContext, Date.now(), effectiveSpicyMode)) {
        activeGirlfriend = await runAutoOutfitUpdate(
          activeGirlfriend,
          activeContext,
          llmConfig,
          true,
          effectiveSpicyMode,
          currentMemory.calendarEvents
        );
      }

      // Girlfriend night-sleep realism (in HER chosen city's local timezone):
      // 70% chance she sleeps / 30% chance she wakes up for 1-2 consecutive messages;
      // >2 consecutive user messages (3rd+) ALWAYS wakes her up!
      let nightWakeupDirective: string | undefined;
      if (activeContext.enableAutonomousBehavior !== false) {
        const sleepStatus = getCitySleepStatus(activeContext, now);
        if (sleepStatus.isNightSleepWindow) {
          let trailingUserCount = 1;
          for (let i = historyBeforeUserMsg.length - 1; i >= 0; i--) {
            const hm = historyBeforeUserMsg[i];
            if (!hm || hm.isSystemDivider || hm.isError) continue;
            if (hm.sender === 'user') trailingUserCount += 1;
            else break;
          }

          if (trailingUserCount <= 2) {
            const isAwake = Math.random() < 0.30;
            if (!isAwake) {
              logger.info(
                'LLM_CHAT',
                `${activeGirlfriend.name} dort probablement (${sleepStatus.localTime} à ${sleepStatus.city}) — message #${trailingUserCount} laissé sans réponse immédiate`
              );
              return;
            }
            nightWakeupDirective = `Il est actuellement ${sleepStatus.localTime} en pleine nuit chez toi à ${sleepStatus.city}. Tu ne dormais pas encore ou tu as entrouvert un œil en voyant son message — glisse naturellement cette heure tardive.`;
          } else {
            nightWakeupDirective = `Il est ${sleepStatus.localTime} en pleine nuit chez toi à ${sleepStatus.city} et tu dormais profondément ! ${user.name} vient de t'envoyer ${trailingUserCount} messages d'affilée qui ont fait vibrer ton téléphone et t'ont réveillée. Réagis naturellement comme une vraie petite amie réveillée en sursaut en pleine nuit (un peu groggy, surprise, tendre ou taquine selon ton caractère et le contenu de ses messages).`;
          }
        }
      }

      // 2b. Dedicated Deep Psychological Inner-Mind Layer (creates realistic unspoken thoughts & pokerface subtext)
      let turnSubtextDirective: string | undefined;
      let hadPreReplyThought = false;
      try {
        const hiddenAnalysis = await analyzeHiddenThoughtsPreReply({
          girlfriend: activeGirlfriend,
          userName: user.name,
          recentMessages: historyBeforeUserMsg,
          latestUserText: text,
          hasImage: Boolean(userImage),
          currentMemory,
          emotionalEvaluation: lastAiEval,
          isSpicyMode: effectiveSpicyMode,
          chatMode,
          llmConfig,
        });

        if (hiddenAnalysis) {
          turnSubtextDirective = hiddenAnalysis.turnSubtextDirective;
          if (hiddenAnalysis.newThought || (hiddenAnalysis.supersededIds && hiddenAnalysis.supersededIds.length > 0)) {
            hadPreReplyThought = Boolean(hiddenAnalysis.newThought);
            const nextHidden = mergeHiddenThoughts(currentMemory.hiddenThoughts || [], {
              addThought: hiddenAnalysis.newThought || null,
              supersededIds: hiddenAnalysis.supersededIds || [],
              nowLabel: timeStr,
            });
            currentMemory = { ...currentMemory, hiddenThoughts: nextHidden };
            setMemory(currentMemory);
            safeStorage.setItem('aura_memory', JSON.stringify(currentMemory));
          }
        }
      } catch {
        // Non-blocking psychological layer fallback
      }

      await generateGirlfriendReply(
        userMsg,
        historyBeforeUserMsg,
        currentMemory,
        true,
        activeGirlfriend,
        activeContext,
        effectiveSpicyMode,
        nightWakeupDirective,
        turnSubtextDirective,
        hadPreReplyThought
      );
    } catch (err) {
      console.error('Chat error:', err);
    } finally {
      setIsTyping(false);
    }
  };

  // Manual hidden-thoughts deep scan & management handlers
  const handleAnalyzeHiddenThoughtsNow = async () => {
    if (isAnalyzingHiddenThoughts) return;
    const realMsgs = messages.filter(m => !m.isSystemDivider && !m.isError);
    if (realMsgs.length === 0) return;
    setIsAnalyzingHiddenThoughts(true);
    try {
      const lastUser = [...realMsgs].reverse().find(m => m.sender === 'user');
      const nowLabel = `${new Date().getHours().toString().padStart(2, '0')}:${new Date().getMinutes().toString().padStart(2, '0')}`;
      const res = await analyzeHiddenThoughtsPreReply({
        girlfriend,
        userName: user.name,
        recentMessages: realMsgs,
        latestUserText: lastUser?.text || realMsgs[realMsgs.length - 1]?.text || '',
        hasImage: Boolean(lastUser?.userImage),
        currentMemory: memory,
        isSpicyMode,
        chatMode,
        llmConfig,
      });
      if (res && (res.newThought || (res.supersededIds && res.supersededIds.length > 0))) {
        setMemory(prev => {
          const nextHidden = mergeHiddenThoughts(prev.hiddenThoughts || [], {
            addThought: res.newThought || null,
            supersededIds: res.supersededIds || [],
            nowLabel,
          });
          const updated = { ...prev, hiddenThoughts: nextHidden };
          safeStorage.setItem('aura_memory', JSON.stringify(updated));
          return updated;
        });
      }
    } finally {
      setIsAnalyzingHiddenThoughts(false);
    }
  };

  const handleDeleteHiddenThought = (thoughtId: string) => {
    setMemory(prev => {
      const nextHidden = (prev.hiddenThoughts || []).filter(t => t.id !== thoughtId);
      const updated = { ...prev, hiddenThoughts: nextHidden };
      safeStorage.setItem('aura_memory', JSON.stringify(updated));
      return updated;
    });
  };

  const handleClearRevealedThoughts = () => {
    setMemory(prev => {
      const nextHidden = (prev.hiddenThoughts || []).filter(t => t.status !== 'revealed');
      const updated = { ...prev, hiddenThoughts: nextHidden };
      safeStorage.setItem('aura_memory', JSON.stringify(updated));
      return updated;
    });
  };

  // Supprimer un message de l'AI Girlfriend (et son image générée si présente)
  const handleDeleteMessage = (msgId: string) => {
    const targetMsg = messages.find(m => m.id === msgId);
    if (!targetMsg || targetMsg.sender === 'user') return;

    stopSpeaking();
    if (targetMsg.selfie) {
      removeSelfieFromGalleryAndDisk(targetMsg.selfie);
    }
    if (!deletedMessageIdsRef.current.includes(msgId)) {
      deletedMessageIdsRef.current = [...deletedMessageIdsRef.current, msgId].slice(-30);
    }
    setMessages(prev => {
      const next = prev.filter(m => m.id !== msgId);
      safeStorage.setItem('aura_chat_messages', JSON.stringify(next));
      return next;
    });
    logger.info('LLM_CHAT', 'Message de la compagne supprimé', {
      msgId,
      hadSelfie: Boolean(targetMsg.selfie),
    });
  };

  // Seconde passe : supprime la réponse actuelle (et son image) et régénère une réponse au dernier message utilisateur
  const handleReloadMessage = async (msgId: string) => {
    if (isTyping || isGeneratingSelfie) return;
    const targetIdx = messages.findIndex(m => m.id === msgId);
    if (targetIdx === -1) return;
    const targetMsg = messages[targetIdx];
    if (targetMsg.sender !== 'girlfriend') return;

    let userIdx = -1;
    for (let i = targetIdx - 1; i >= 0; i--) {
      if (messages[i].sender === 'user') {
        userIdx = i;
        break;
      }
    }
    if (userIdx === -1) return;

    const lastUserMsg = messages[userIdx];
    const historyBeforeUserMsg = messages.slice(0, userIdx);

    stopSpeaking();
    if (targetMsg.selfie) {
      removeSelfieFromGalleryAndDisk(targetMsg.selfie);
    }
    if (!deletedMessageIdsRef.current.includes(msgId)) {
      deletedMessageIdsRef.current = [...deletedMessageIdsRef.current, msgId].slice(-30);
    }

    // Retire la réponse à régénérer immédiatement pour afficher l'indicateur de frappe
    const remainingMessages = messages.filter(m => m.id !== msgId);
    setMessages(remainingMessages);
    safeStorage.setItem('aura_chat_messages', JSON.stringify(remainingMessages));

    logger.info('LLM_CHAT', 'Seconde passe : régénération de la réponse au dernier message utilisateur', {
      replacedMsgId: msgId,
      hadSelfie: Boolean(targetMsg.selfie),
    });

    setIsTyping(true);
    try {
      await generateGirlfriendReply(lastUserMsg, historyBeforeUserMsg, memory, false);
    } catch (err) {
      console.error('Reload message error:', err);
    } finally {
      setIsTyping(false);
    }
  };

  const handleLogout = async () => {
    stopSpeaking();
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore network error and still lock local session view
    }
    logger.clear();
    const keysToClear = [
      'aura_girlfriend',
      'aura_user',
      'aura_memory',
      'aura_selfies',
      'aura_chat_messages',
      'aura_llm_config',
      'aura_selfie_config',
      'aura_voice_config',
      'aura_chat_mode',
      'aura_spicy_mode',
      'aura_context',
      'aura_onboarding_completed',
    ];
    for (const k of keysToClear) {
      localStorage.removeItem(k);
    }
    setIsSpicyMode(false);
    setIsStateHydrated(false);
    setGirlfriend(createBlankCustomPersona());
    setUser(DEFAULT_USER);
    setMemory(buildInitialMemory(DEFAULT_USER));
    setSelfies([]);
    setMessages([
      {
        id: `msg-welcome-${Date.now()}`,
        sender: 'girlfriend',
        text: `*te regarde avec curiosité et un doux sourire* Bonjour... C'est le tout début de notre histoire. Définissons ensemble qui je suis et commençons à discuter ✨`,
        timestamp: 'À l\'instant',
      },
    ]);
    setAuthState({
      checking: false,
      authRequired: true,
      authenticated: false,
      username: null,
    });
  };

  // Switch mobile views
  const handleSelectMobileView = (view: 'chat' | 'gallery' | 'memory' | 'diary' | 'customizer') => {
    setMobileActiveView(view);
    if (view === 'gallery') setIsGalleryOpen(true);
    if (view === 'memory') setIsMemoryOpen(true);
    if (view === 'diary') setIsDiaryOpen(true);
    if (view === 'customizer') setIsCustomizerOpen(true);
  };

  if (authState.checking) {
    return (
      <div className="flex items-center justify-center h-[100dvh] w-full bg-[#090a10] text-slate-400 text-xs">
        Initialisation d’Aura AI...
      </div>
    );
  }

  if (authState.authRequired && !authState.authenticated) {
    return (
      <AuthGate
        onAuthenticated={(loggedInUsername) => {
          setIsStateHydrated(false);
          setAuthState({
            checking: false,
            authRequired: true,
            authenticated: true,
            username: loggedInUsername || null,
          });
        }}
      />
    );
  }

  return (
    <div className={`flex flex-col h-[100dvh] w-full text-slate-100 overflow-hidden font-sans transition-colors duration-500 ${
      isSpicyMode ? 'bg-[#12060c]' : 'bg-[#090a10]'
    }`}>
      <OfflineIndicator />

      {/* Top Bar Navigation */}
      <TopBar
        girlfriend={girlfriend}
        context={context}
        onOpenCustomizer={() => setIsCustomizerOpen(true)}
        onOpenGallery={() => setIsGalleryOpen(true)}
        onOpenMemory={() => setIsMemoryOpen(true)}
        onOpenHiddenThoughts={() => setIsHiddenThoughtsOpen(true)}
        hiddenThoughtsCount={(memory.hiddenThoughts || []).filter(t => t.status === 'hidden').length}
        onOpenDiary={() => setIsDiaryOpen(true)}
        onOpenCalendar={() => setIsCalendarOpen(true)}
        calendarBadgeLabel={calendarBadgeLabel}
        onOpenArchives={() => setIsArchivesOpen(true)}
        archiveCount={archives.length}
        onOpenSettings={() => {
          setIsPortraitRedirect(false);
          setSettingsInitialSubTab('llm');
          setIsSettingsOpen(true);
        }}
        onOpenLogs={() => setIsLogsOpen(true)}
        onOpenReset={() => setIsResetModalOpen(true)}
        onOpenPortrait={() => setIsPortraitModalOpen(true)}
        onLogout={authState.authRequired ? handleLogout : undefined}
        username={authState.username}
        activeTokens={tokenStats.activeTurnTokens}
        isSpicyMode={isSpicyMode}
      />

      {/* Main Interactive Chat Area */}
      <main className="flex-1 flex flex-col min-h-0 relative">
        <ChatView
          girlfriend={girlfriend}
          user={user}
          messages={messages}
          memory={memory}
          chatMode={chatMode}
          onToggleChatMode={handleToggleChatMode}
          isSpicyMode={isSpicyMode}
          onToggleSpicyMode={handleToggleSpicyMode}
          onSendMessage={handleSendMessage}
          onTriggerSelfie={(title, snippet, outfit) => handleTriggerSelfie(title, snippet, outfit)}
          onOpenPortrait={() => setIsPortraitModalOpen(true)}
          onOpenCustomSelfieModal={() => setIsCustomSelfieModalOpen(true)}
          onOpenSpicySelfieModal={() => setIsSpicySelfieModalOpen(true)}
          onToggleMessageReaction={handleToggleMessageReaction}
          onOpenCustomizer={() => setIsCustomizerOpen(true)}
          onOpenGallery={() => setIsGalleryOpen(true)}
          onOpenMemory={() => setIsMemoryOpen(true)}
          onOpenHiddenThoughts={() => setIsHiddenThoughtsOpen(true)}
          hiddenThoughtsCount={(memory.hiddenThoughts || []).filter(t => t.status === 'hidden').length}
          onOpenCalendar={() => setIsCalendarOpen(true)}
          calendarBadgeLabel={calendarBadgeLabel}
          onOpenArchives={() => setIsArchivesOpen(true)}
          archiveCount={archives.length}
          onOpenSettings={() => {
            setIsPortraitRedirect(false);
            setSettingsInitialSubTab('llm');
            setIsSettingsOpen(true);
          }}
          onOpenReset={() => setIsResetModalOpen(true)}
          isTyping={isTyping}
          isGeneratingSelfie={isGeneratingSelfie}
          context={context}
          activeTokens={tokenStats.activeTurnTokens}
          tokensSaved={tokenStats.tokensSaved}
          voiceConfig={voiceConfig}
          selfieConfig={selfieConfig}
          llmConfig={llmConfig}
          onUpdateGreeting={(newGreeting) => {
            const updatedGf = { ...girlfriend, initialGreeting: newGreeting };
            setGirlfriend(updatedGf);
            safeStorage.setItem('aura_girlfriend', JSON.stringify(updatedGf));
            setMessages(prev => prev.map(m => (m.id === 'msg-welcome' || m.id.startsWith('msg-welcome')) ? { ...m, text: newGreeting } : m));
          }}
          onDeleteMessage={handleDeleteMessage}
          onReloadMessage={handleReloadMessage}
          onRefreshOutfit={handleManualRefreshOutfit}
          isRefreshingOutfit={isRefreshingOutfit}
          memorySaveBanner={memorySaveBanner}
        />
      </main>

      {/* Bottom Tab Bar for Mobile Navigation */}
      <BottomTabBar
        activeView={mobileActiveView}
        onSelectView={handleSelectMobileView}
        activeTokens={tokenStats.activeTurnTokens}
        isSpicyMode={isSpicyMode}
      />

      {/* Modals */}
      <PersonaCustomizerModal
        isOpen={isCustomizerOpen}
        onClose={() => {
          setIsCustomizerOpen(false);
          setMobileActiveView('chat');
        }}
        girlfriend={girlfriend}
        user={user}
        selfieConfig={selfieConfig}
        llmConfig={llmConfig}
        onSave={(updatedGf, updatedUsr) => {
          const outfitChangedManually =
            updatedGf.appearance.currentOutfitStyle !== girlfriend.appearance.currentOutfitStyle;
          const syncedClock = refreshContextClock(context);
          const gfToSave: GirlfriendPersona = outfitChangedManually
            ? {
                ...updatedGf,
                appearance: {
                  ...updatedGf.appearance,
                  lastAutoOutfitAt: Date.now(),
                  lastAutoOutfitDate: syncedClock.localDateKey,
                  lastAutoOutfitCity: syncedClock.city,
                },
              }
            : updatedGf;
          setGirlfriend(gfToSave);
          setUser(updatedUsr);
          safeStorage.setItem('aura_girlfriend', JSON.stringify(gfToSave));
          safeStorage.setItem('aura_user', JSON.stringify(updatedUsr));

          const newFacts: string[] = [];
          if (updatedUsr.physicalDescription) newFacts.push(updatedUsr.physicalDescription);
          if (updatedUsr.bio) newFacts.push(updatedUsr.bio);
          if (updatedUsr.interests && updatedUsr.interests.length > 0) {
            newFacts.push(`Centres d'intérêt : ${updatedUsr.interests.join(', ')}`);
          }
          if (newFacts.length === 0) newFacts.push('Au début de notre belle histoire');

          setMemory(prev => {
            const seen = new Set(newFacts.map(f => f.toLowerCase()));
            const preservedFacts = prev.factsAboutUser.filter(f => !seen.has(f.toLowerCase()));
            const updatedMemory = {
              ...prev,
              factsAboutUser: [...newFacts, ...preservedFacts].slice(0, 16),
              diaryEntries: prev.diaryEntries.map((entry, idx) => {
                if (idx === 0 && prev.diaryEntries.length === 1 && entry.title === 'Premières impressions') {
                  return {
                    ...entry,
                    content: `Je viens de faire la connaissance de ${updatedUsr.name || 'mon chéri'}. J'ai hâte qu'on apprenne à se connaître, de découvrir ce qu'il aime et de partager de beaux moments complices.`,
                  };
                }
                return entry;
              }),
            };
            safeStorage.setItem('aura_memory', JSON.stringify(updatedMemory));
            return updatedMemory;
          });
        }}
        onTestSelfieRequest={() => {
          setIsCustomizerOpen(false);
          handleTriggerSelfie('Test Ancre Visuelle', 'looking happily at camera', undefined, undefined, false);
        }}
        onRequestOpenRouterConfig={() => {
          setSelfieConfig(prev => {
            const currentModel = (prev.imageModel || '').trim();
            const preferNano = prev.provider === 'nanogpt' || llmConfig.provider === 'nanogpt' || (Boolean(prev.nanoGptApiKey) && !prev.openRouterApiKey);
            if (preferNano) {
              const isValidNano = Boolean(currentModel && currentModel !== 'flux' && !currentModel.startsWith('gemini-') && !currentModel.includes('/'));
              return {
                ...prev,
                provider: 'nanogpt',
                imageModel: isValidNano ? currentModel : 'qwen-image',
              };
            }
            const isValidOrModel = Boolean(currentModel && currentModel.includes('/') && !currentModel.startsWith('openrouter/auto'));
            return {
              ...prev,
              provider: 'openrouter',
              imageModel: isValidOrModel ? currentModel : 'google/gemini-2.5-flash-image',
            };
          });
          setSettingsInitialSubTab('image');
          setIsPortraitRedirect(true);
          setIsSettingsOpen(true);
        }}
        retryPortraitTrigger={retryPortraitTrigger}
        retrySkipConfig={retrySkipConfig}
      />

      <SelfieGalleryModal
        isOpen={isGalleryOpen}
        onClose={() => {
          setIsGalleryOpen(false);
          setMobileActiveView('chat');
        }}
        girlfriend={girlfriend}
        selfies={selfies}
        onTriggerSelfie={handleTriggerSelfie}
        onClearGallery={() => {
          setSelfies([]);
          safeStorage.setItem('aura_selfies', JSON.stringify([]));
        }}
        onOpenArchives={() => setIsArchivesOpen(true)}
        archiveCount={archives.length}
        isGenerating={isGeneratingSelfie}
      />

      <TokenMemoryModal
        isOpen={isMemoryOpen}
        onClose={() => {
          setIsMemoryOpen(false);
          setMobileActiveView('chat');
        }}
        memory={memory}
        onUpdateMemory={setMemory}
        config={llmConfig}
        onUpdateConfig={setLlmConfig}
        activeTokens={tokenStats.activeTurnTokens}
        tokensSaved={tokenStats.tokensSaved}
        savingsPercent={tokenStats.savingsPercent}
        onSyncMemoryAI={() => runDeepMemoryAndDiarySync(messages, girlfriend, user, memory, llmConfig, true, true)}
        onOpenCalendar={() => setIsCalendarOpen(true)}
        onOpenHiddenThoughts={() => setIsHiddenThoughtsOpen(true)}
        isSyncingMemory={isSyncingMemory}
        syncFeedback={syncFeedback}
      />

      <DiaryModal
        isOpen={isDiaryOpen}
        onClose={() => {
          setIsDiaryOpen(false);
          setMobileActiveView('chat');
        }}
        girlfriend={girlfriend}
        entries={memory.diaryEntries}
        masterSummary={memory.diaryMasterSummary}
        lastDigestAt={memory.lastDiaryDigestAt}
        digestedIds={memory.diaryDigestedIds}
        injectedDiaryTokens={estimateInjectedDiaryTokens(memory)}
        maxDiaryTokensBudget={Math.ceil((MEMORY_PROMPT_LIMITS.MAX_DIARY_MASTER_CHARS + MEMORY_PROMPT_LIMITS.MAX_RECENT_DIARY_TOTAL_CHARS) / 3.8)}
        onGenerateAIDiary={() => runDeepMemoryAndDiarySync(messages, girlfriend, user, memory, llmConfig, true, true)}
        onConsolidateDiary={handleConsolidateDiaryNow}
        onOpenCalendar={() => setIsCalendarOpen(true)}
        isGeneratingDiary={isSyncingMemory}
        isConsolidatingDiary={isConsolidatingDiary}
        syncFeedback={syncFeedback}
      />

      <CalendarModal
        isOpen={isCalendarOpen}
        onClose={() => setIsCalendarOpen(false)}
        girlfriend={girlfriend}
        context={activeClock}
        events={memory.calendarEvents || []}
        onAddEvent={(ev) => {
          const nextCal = mergeCalendarEvents(
            memory.calendarEvents || [],
            [{ ...ev, source: 'manual', createdAt: todayIso }],
            todayIso
          );
          const updatedMemory: LightweightMemory = { ...memory, calendarEvents: nextCal };
          setMemory(updatedMemory);
          safeStorage.setItem('aura_memory', JSON.stringify(updatedMemory));
          if (ev.date === todayIso && !isSpicyMode) {
            void runAutoOutfitUpdate(girlfriend, activeClock, llmConfig, true, isSpicyMode, nextCal);
          }
        }}
        onDeleteEvent={(id) => {
          const nextCal = (memory.calendarEvents || []).filter(e => e.id !== id);
          const updatedMemory: LightweightMemory = { ...memory, calendarEvents: nextCal };
          setMemory(updatedMemory);
          safeStorage.setItem('aura_memory', JSON.stringify(updatedMemory));
        }}
        onSyncCalendarAI={() => runDeepMemoryAndDiarySync(messages, girlfriend, user, memory, llmConfig, false, true)}
        onAdaptOutfitNow={handleManualRefreshOutfit}
        isSyncingAI={isSyncingMemory}
        isAdaptingOutfit={isRefreshingOutfit}
        syncFeedback={syncFeedback}
      />

      <LLMSettingsModal
        isOpen={isSettingsOpen}
        onClose={() => {
          setIsSettingsOpen(false);
          setIsPortraitRedirect(false);
          if (isOnboardingPendingSettings) {
            setIsOnboardingPendingSettings(false);
            setIsOnboardingOpen(true);
          }
        }}
        initialSubTab={settingsInitialSubTab}
        isPortraitRedirect={isPortraitRedirect}
        onSaveAndRetryPortrait={() => {
          setIsSettingsOpen(false);
          setIsPortraitRedirect(false);
          setRetrySkipConfig(false);
          setRetryPortraitTrigger(prev => prev + 1);
        }}
        onCancelPortraitRedirect={() => {
          setIsSettingsOpen(false);
          setIsPortraitRedirect(false);
          setRetrySkipConfig(true);
          setRetryPortraitTrigger(prev => prev + 1);
        }}
        llmConfig={llmConfig}
        onUpdateLLMConfig={setLlmConfig}
        selfieConfig={selfieConfig}
        onUpdateSelfieConfig={setSelfieConfig}
        voiceConfig={voiceConfig}
        onUpdateVoiceConfig={setVoiceConfig}
        context={context}
        onUpdateCity={(cityName) => {
          setContext(prev => refreshContextClock({ ...prev, city: cityName, timezone: undefined }));
        }}
        onToggleContextOption={(key, val) => {
          setContext(prev => ({ ...prev, [key]: val }));
        }}
        onTriggerProactiveNow={async () => {
          const res = await fetch('/api/proactive/trigger-now', { method: 'POST' });
          const data = await res.json();
          if (data?.sent && data.message) {
            setMessages(prev => {
              if (prev.some(m => m.id === data.message.id)) return prev;
              const next = [...prev, data.message];
              safeStorage.setItem('aura_chat_messages', JSON.stringify(next));
              return next;
            });
          }
          return data;
        }}
        girlfriend={girlfriend}
        onOpenReset={() => setIsResetModalOpen(true)}
        onOpenLogs={() => setIsLogsOpen(true)}
      />

      <ArchivesModal
        isOpen={isArchivesOpen}
        onClose={() => setIsArchivesOpen(false)}
        archives={archives}
        isLoadingList={isLoadingArchives}
        activeGirlfriend={girlfriend}
        canArchiveCurrent={
          !isBlankOnboardingPersona(girlfriend) ||
          messages.some(m => m.sender === 'user') ||
          selfies.length > 0
        }
        onRefreshList={refreshArchives}
        onArchiveCurrentNow={handleArchiveCurrentNow}
        onRestoreArchive={handleRestoreArchive}
        onDeleteArchive={handleDeleteArchive}
      />

      <ResetConfirmModal
        isOpen={isResetModalOpen}
        onClose={() => setIsResetModalOpen(false)}
        girlfriend={girlfriend}
        messageCount={messages.filter(m => !m.isSystemDivider).length}
        photoCount={
          new Set([
            ...selfies.map(s => s.url).filter(Boolean),
            ...messages.map(m => m.selfie?.url || m.userImage).filter((u): u is string => Boolean(u)),
          ]).size
        }
        archiveCount={archives.length}
        onOpenArchives={() => setIsArchivesOpen(true)}
        onSoftReset={handleSoftReset}
        onHardReset={handleHardReset}
      />

      <OnboardingModal
        isOpen={isOnboardingOpen}
        initialStep={onboardingStep}
        onClose={() => setIsOnboardingOpen(false)}
        llmConfig={llmConfig}
        selfieConfig={selfieConfig}
        onUpdateLLMConfig={(cfg) => {
          setLlmConfig(cfg);
          safeStorage.setItem('aura_llm_config', JSON.stringify(cfg));
        }}
        onUpdateSelfieConfig={(cfg) => {
          setSelfieConfig(cfg);
          safeStorage.setItem('aura_selfie_config', JSON.stringify(cfg));
        }}
        onSelectPersona={(persona) => {
          setGirlfriend(persona);
          safeStorage.setItem('aura_girlfriend', JSON.stringify(persona));
        }}
        onOpenCustomizer={() => setIsCustomizerOpen(true)}
        onOpenSettings={() => {
          setIsOnboardingOpen(false);
          setIsOnboardingPendingSettings(true);
          setIsPortraitRedirect(false);
          setSettingsInitialSubTab('llm');
          setIsSettingsOpen(true);
        }}
        onConfigureKeys={(provider) => {
          setOnboardingStep(2);
          setIsOnboardingOpen(false);
          setIsOnboardingPendingSettings(true);
          setIsPortraitRedirect(false);
          setSettingsInitialSubTab('llm');
          setIsSettingsOpen(true);
        }}
      />

      <GirlfriendPortraitModal
        isOpen={isPortraitModalOpen}
        onClose={() => setIsPortraitModalOpen(false)}
        girlfriend={girlfriend}
        onOpenCustomizer={() => setIsCustomizerOpen(true)}
      />

      <CustomSelfieRequestModal
        isOpen={isCustomSelfieModalOpen}
        onClose={() => setIsCustomSelfieModalOpen(false)}
        girlfriend={girlfriend}
        onTriggerSelfie={handleTriggerSelfie}
      />

      <SpicySelfieModal
        isOpen={isSpicySelfieModalOpen}
        onClose={() => setIsSpicySelfieModalOpen(false)}
        girlfriend={girlfriend}
        onTriggerSelfie={handleTriggerSelfie}
      />

      <HiddenThoughtsModal
        isOpen={isHiddenThoughtsOpen}
        onClose={() => setIsHiddenThoughtsOpen(false)}
        girlfriend={girlfriend}
        thoughts={memory.hiddenThoughts || []}
        onAnalyzeNow={handleAnalyzeHiddenThoughtsNow}
        onDeleteThought={handleDeleteHiddenThought}
        onClearRevealed={handleClearRevealedThoughts}
        isAnalyzing={isAnalyzingHiddenThoughts}
      />

      <LogsModal
        isOpen={isLogsOpen}
        onClose={() => setIsLogsOpen(false)}
      />
    </div>
  );
}
