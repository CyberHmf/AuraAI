export interface BodyProfile {
  ethnicity: string;
  height: 'petite' | 'moyenne' | 'grande';
  bodyType: 'fine' | 'petite' | 'athletique' | 'generouse' | 'pulpeuse' | 'sablier';
  bustSize: 'petite' | 'moyenne' | 'generouse' | 'voluptueuse';
  generalAttitude: string;
  mainStyle: string;
  customTraits: string;
}

export type RelationshipStatus = 'girlfriend' | 'crush' | 'fiancée' | 'friend_with_benefits';

export interface GirlfriendPersona {
  id: string;
  name: string;
  nickname: string;
  age: number;
  relationshipStatus: RelationshipStatus;
  occupation: string;
  bio: string;
  initialGreeting?: string;
  soulTraits: string[];
  speechStyle: {
    language: 'fr' | 'en';
    tone: 'affectionate' | 'teasing' | 'poetic' | 'sassy' | 'shy' | 'rebel' | 'gothic' | 'possessive' | 'dominant';
    useEmojis: boolean;
    useActionEmotes: boolean; // e.g. *te regarde avec tendresse*
    verbosity: 'concise' | 'balanced' | 'expressive';
  };
  appearance: {
    avatarUrl: string;
    faceAnchorPrompt: string; // Invariant facial description for all generated selfies
    eyeColor: string;
    hairStyle: string;
    hairColor: string;
    skinTone: string;
    distinguishingFeatures: string[];
    currentOutfitStyle: string;
    availableOutfits: string[];
    bodyProfile?: BodyProfile;
    faceSeed?: number; // Deterministic persistent seed for facial consistency without base64 token bloat
    lastAutoOutfitAt?: number;
    lastAutoOutfitDate?: string;
    lastAutoOutfitCity?: string;
    lastAutoOutfitSpicy?: boolean;
  };
  voice: {
    pitch: number;
    rate: number;
    lang: string;
    enabled: boolean;
  };
}

export interface UserPersona {
  name: string;
  nickname: string;
  gender: string;
  avatarUrl?: string; // Custom uploaded avatar photo for 'Him'
  physicalDescription?: string; // Physical traits (height, eyes, hair, style) for girlfriend immersion
  bio: string;
  interests: string[];
  relationshipNotes: string;
}

export interface DiaryEntry {
  id: string;
  date: string;
  time: string;
  title: string;
  content: string;
  mood: string;
  relatedTopic?: string;
}

export interface JealousyState {
  isJealous: boolean;
  level: 'none' | 'curious' | 'piquante' | 'possessive';
  triggerReason?: string;
  turnsRemaining: number;
  lastTriggeredAt?: string;
}

export type EmotionCategory =
  | 'tendresse'
  | 'amour_profond'
  | 'joie_complicite'
  | 'desir_coquin'
  | 'jalousie'
  | 'colere'
  | 'tristesse'
  | 'embarras'
  | 'honte'
  | 'manque';

export type HiddenThoughtCategory =
  | 'pokerface'
  | 'desir_cache'
  | 'fierte'
  | 'doute'
  | 'tendresse_retenue'
  | 'jalousie_cachee'
  | 'non_dit';

export interface HiddenThought {
  id: string;
  thought: string; // Raw 1st-person unspoken inner thought
  category: HiddenThoughtCategory; // Internal psychological category
  intensity: number; // 1-10 (internal)
  status: 'hidden' | 'revealed';
  createdAt: string;
  createdAtMs?: number;
  revealedAt?: string;
  pokerfaceContrast?: string; // Internal hint about outward facade vs inner feeling
}

export interface EmotionalState {
  emotionCategory?: EmotionCategory;
  primaryEmotion: string;
  intensity: number; // 1 to 10
  desireLevel: number; // 0 to 100
  internalThought?: string;
  updatedAt?: string;
}

export interface LightweightMemory {
  factsAboutUser: string[];
  factsAboutUs: string[];
  activePlans?: string[]; // Ongoing plans, upcoming dates/trips, promises & secrets
  insideJokes: string[];
  affectionScore: number; // 0 to 100
  currentMood: string;
  emotionalState?: EmotionalState;
  autoSpicyEnabled?: boolean; // Allows her to naturally switch into Mode Coquin herself
  jealousyState?: JealousyState;
  diaryEntries: DiaryEntry[];
  calendarEvents?: CalendarEvent[]; // Dated relationship events, countdowns & milestones
  visionMemories?: string[]; // Concise summaries of exchanged photos (user Vision + girlfriend selfies)
  hiddenThoughts?: HiddenThought[]; // Persistent unspoken inner thoughts (pokerface, hidden desires, doubts)
  diaryMasterSummary?: string; // Ultra-compact AI chronicle digesting older diary entries
  diaryDigestedIds?: string[]; // IDs of diary entries already consolidated into diaryMasterSummary
  lastDiaryDigestAt?: string;
  lastCompressedAt?: string;
  lastDiarySummaryMsgCount?: number;
  lastDeepMemoryMsgCount?: number;
}

export type CalendarEventCategory =
  | 'meeting'
  | 'trip'
  | 'date'
  | 'birthday'
  | 'milestone'
  | 'secret'
  | 'daily';

export interface CalendarEvent {
  id: string;
  date: string; // ISO YYYY-MM-DD
  time?: string; // Optional HH:MM
  title: string;
  category: CalendarEventCategory;
  location?: string;
  outfitHint?: string;
  notes?: string;
  source?: 'manual' | 'ai';
  createdAt?: string;
}

export interface RealWorldContext {
  city: string;
  temperature: number;
  weatherCondition: string;
  weatherCode: number;
  isDay: boolean;
  currentTime: string;
  timeOfDay: 'morning' | 'afternoon' | 'evening' | 'night';
  timezone?: string;
  localDateKey?: string;
  dayOfWeek?: string;
  isWeekend?: boolean;
  lastFetchedAt?: number;
  recentNewsHeadlines: string[];
  injectWeather: boolean;
  injectNews: boolean;
  injectTime: boolean;
  enableAutonomousBehavior?: boolean;
}

export type LLMProvider = 'gemini' | 'openrouter' | 'groq' | 'nanogpt' | 'local';

export interface LLMConfig {
  provider: LLMProvider;
  apiKey: string;
  model: string;
  localEndpoint: string;
  maxContextMessages: number; // Sliding window size (e.g. 6-10 messages to save tokens)
  temperature: number;
  memoryInjectionMode: 'compact_json' | 'bullet_points' | 'minimal';
}

export type ImageProvider = 'pollinations' | 'gemini' | 'comfyui' | 'openrouter' | 'nanogpt';

export interface SelfieConfig {
  provider: ImageProvider;
  comfyEndpoint: string;
  openRouterApiKey: string;
  nanoGptApiKey?: string;
  imageModel: string;
  aspectRatio: '9:16' | '1:1' | '3:4';
  enablePhotoRequests: boolean;
}

export interface SelfieItem {
  id: string;
  url: string;
  scenarioTitle: string;
  caption: string;
  timestamp: string;
  outfitUsed: string;
  location?: string;
  isFavorite: boolean;
  isSpicy?: boolean;
}

export type VoiceProvider = 'webspeech' | 'edge_tts' | 'local_gpu' | 'custom_api';

export interface VoiceConfig {
  provider: VoiceProvider;
  edgeVoice: string; // Edge TTS voice ShortName
  localGpuEndpoint: string; // e.g. 'http://localhost:8020/v1/audio/speech' (XTTS-v2 / Piper / AllTalk GPU)
  autoPlay: boolean;
  pitch: number;
  rate: number;
}

export interface VoiceNoteData {
  durationSeconds: number;
  transcript: string;
  waveform: number[];
  audioBlobUrl?: string;
  isWhisper?: boolean;
}

export type ChatMode = 'message' | 'irl';

export interface ChatMessage {
  id: string;
  sender: 'user' | 'girlfriend';
  text: string;
  timestamp: string;
  userImage?: string; // Base64 image or /api/images/... path sent by user for Vision analysis
  visionSummary?: string; // Concise factual Vision caption stored for long-term memory
  visionAnalyzed?: boolean; // True once the multimodal Vision model has inspected the actual pixels
  selfie?: SelfieItem;
  voiceNote?: VoiceNoteData;
  reactionMood?: 'jealous' | 'tender' | 'spicy' | 'playful';
  audioGenerated?: boolean;
  tokenCountEstimate?: number;
  isError?: boolean;
  isSystemDivider?: boolean;
  chatMode?: ChatMode;
  dividerKind?: 'chat_mode' | 'spicy_on' | 'spicy_off' | 'spicy_auto';
  userReaction?: 'like' | 'heart' | null;
  createdAtMs?: number;
  isProactive?: boolean;
  wokeUpFromSleep?: boolean;
}

export interface ProactiveMeta {
  lastProactiveAt?: number;
  lastProactiveMsgId?: string;
  awaitingUserReply?: boolean;
  deletedProactiveIds?: string[];
}

export type ArchiveResetType = 'soft' | 'hard' | 'manual';

export interface ArchivedGirlfriendSummary {
  id: string;
  archivedAt: string;
  resetType: ArchiveResetType;
  name: string;
  nickname: string;
  age: number;
  occupation: string;
  relationshipStatus: RelationshipStatus;
  avatarUrl: string;
  affectionScore: number;
  messageCount: number;
  photoCount: number;
  diaryCount: number;
  calendarCount: number;
  lastMessagePreview?: string;
}

export interface ArchivedGirlfriendSnapshot extends ArchivedGirlfriendSummary {
  girlfriend: GirlfriendPersona;
  user: UserPersona;
  memory: LightweightMemory;
  selfies: SelfieItem[];
  messages: ChatMessage[];
  context?: RealWorldContext;
  chatMode?: ChatMode;
  isSpicyMode?: boolean;
}

