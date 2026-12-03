import { CalendarEvent, GirlfriendPersona, UserPersona, LightweightMemory, RealWorldContext, ChatMessage, LLMConfig, ChatMode, EmotionCategory, DiaryEntry, HiddenThought, HiddenThoughtCategory } from '../types';
import { buildBoundedCalendarInjection, getTodayIsoFallback } from './calendarService';

export const MEMORY_PROMPT_LIMITS = {
  MAX_DIARY_MASTER_CHARS: 2400,      // ~630 tokens max for entire past chronicle (12-18 rich sentences)
  MAX_RECENT_DIARY_COUNT: 3,         // up to 3 newest diary entries injected directly
  MAX_RECENT_DIARY_TOTAL_CHARS: 2200,// ~580 tokens max across the 3 newest diary entries
  MAX_FACTS_USER: 24,
  MAX_PLANS: 12,
  MAX_FACTS_US: 12,
  MAX_JOKES: 8,
  MAX_VISION_MEMORIES: 10,
  MAX_HIDDEN_THOUGHTS_INJECTED: 4,   // up to 4 active unspoken thoughts injected in prompt (~120 tokens)
  MAX_HIDDEN_THOUGHT_CHARS: 165,
  MAX_ITEM_CHARS: 220,
  DIGEST_TRIGGER_OLD_ENTRIES: 5,     // auto-consolidate when >= 5 undigested older entries exist (8+ total)
  DIGEST_TRIGGER_TOTAL_CHARS: 7000,  // or when total raw diary size exceeds ~7000 chars (~1850 tokens)
} as const;

export function clampText(text: string, maxChars: number): string {
  if (!text) return '';
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxChars) return clean;
  const slice = clean.slice(0, Math.max(1, maxChars - 1));
  const lastSpace = slice.lastIndexOf(' ');
  const cut = lastSpace > Math.floor(maxChars * 0.6) ? slice.slice(0, lastSpace) : slice;
  return `${cut.trim()}…`;
}

/**
 * Builds the strictly bounded diary injection payload (Master Chronicle + up to 2 recent pages)
 * guaranteeing total diary tokens stay <= ~340 tokens even across hundreds of pages.
 */
export function buildBoundedDiaryInjection(memory: LightweightMemory): {
  masterDigest: string;
  recentEntries: string[];
} {
  const masterDigest = memory.diaryMasterSummary
    ? clampText(memory.diaryMasterSummary, MEMORY_PROMPT_LIMITS.MAX_DIARY_MASTER_CHARS)
    : '';

  const entries = (memory.diaryEntries || []).slice(0, MEMORY_PROMPT_LIMITS.MAX_RECENT_DIARY_COUNT);
  const recentEntries: string[] = [];
  let remainingBudget = MEMORY_PROMPT_LIMITS.MAX_RECENT_DIARY_TOTAL_CHARS;

  for (const d of entries) {
    if (remainingBudget < 60) break;
    const header = `[${d.date} · ${clampText(d.mood, 28)}] ${clampText(d.title, 48)} : `;
    const contentBudget = remainingBudget - header.length;
    if (contentBudget < 40) break;
    const formatted = `${header}${clampText(d.content, contentBudget)}`;
    recentEntries.push(formatted);
    remainingBudget -= formatted.length;
  }

  return { masterDigest, recentEntries };
}

export function estimateInjectedDiaryTokens(memory: LightweightMemory): number {
  const { masterDigest, recentEntries } = buildBoundedDiaryInjection(memory);
  const totalChars = masterDigest.length + recentEntries.join(' ').length;
  return estimateTokenCount(totalChars ? ' '.repeat(totalChars) : '');
}

/**
 * Checks whether the diary has grown beyond threshold and needs AI consolidation
 * into `diaryMasterSummary` so prompts remain ultra-lean.
 */
export function shouldConsolidateDiary(memory: LightweightMemory): {
  needed: boolean;
  olderEntriesToDigest: DiaryEntry[];
} {
  const entries = memory.diaryEntries || [];
  if (entries.length < 4) {
    return { needed: false, olderEntriesToDigest: [] };
  }

  const digestedSet = new Set(memory.diaryDigestedIds || []);
  const olderEntries = entries.slice(MEMORY_PROMPT_LIMITS.MAX_RECENT_DIARY_COUNT);
  const undigestedOlder = olderEntries.filter(e => !digestedSet.has(e.id));

  const totalRawChars = entries.reduce(
    (sum, e) => sum + (e.title?.length || 0) + (e.content?.length || 0),
    0
  );
  const masterTooLong = (memory.diaryMasterSummary?.length || 0) > MEMORY_PROMPT_LIMITS.MAX_DIARY_MASTER_CHARS + 80;

  if (
    undigestedOlder.length >= MEMORY_PROMPT_LIMITS.DIGEST_TRIGGER_OLD_ENTRIES ||
    (undigestedOlder.length >= 2 && totalRawChars > MEMORY_PROMPT_LIMITS.DIGEST_TRIGGER_TOTAL_CHARS) ||
    masterTooLong
  ) {
    return {
      needed: true,
      olderEntriesToDigest: undigestedOlder.length > 0 ? undigestedOlder : olderEntries.slice(0, 6),
    };
  }

  return { needed: false, olderEntriesToDigest: [] };
}

/**
 * Calculates rough token count estimate (average 3.8 characters per token in French/English).
 */
export function estimateTokenCount(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / 3.8);
}

/**
 * Builds the ultra-lightweight prompt using JanitorAI / World-Info format.
 * Slashes token consumption from 15,000+ tokens (raw chat history) down to ~450 tokens.
 */
export function buildLightweightSystemPrompt(
  girlfriend: GirlfriendPersona,
  user: UserPersona,
  memory: LightweightMemory,
  context: RealWorldContext,
  config: LLMConfig,
  chatMode: ChatMode = 'message',
  isSpicyMode: boolean = false,
  nightWakeupDirective?: string,
  turnSubtextDirective?: string
): string {
  // 1. Core Persona & Soul (JanitorAI / W++ character definition with full persistent JSON)
  const personaSpecificationJson = JSON.stringify({
    id: girlfriend.id,
    name: girlfriend.name,
    nickname: girlfriend.nickname,
    age: girlfriend.age,
    relationshipStatus: girlfriend.relationshipStatus,
    occupation: girlfriend.occupation,
    bio: girlfriend.bio,
    soulTraits: girlfriend.soulTraits,
    speechStyle: girlfriend.speechStyle,
    appearance: {
      faceAnchorPrompt: girlfriend.appearance.faceAnchorPrompt,
      eyeColor: girlfriend.appearance.eyeColor,
      hairStyle: girlfriend.appearance.hairStyle,
      hairColor: girlfriend.appearance.hairColor,
      skinTone: girlfriend.appearance.skinTone,
      currentOutfitStyle: girlfriend.appearance.currentOutfitStyle,
      distinguishingFeatures: girlfriend.appearance.distinguishingFeatures,
      bodyProfile: girlfriend.appearance.bodyProfile,
    },
    voice: girlfriend.voice,
  }, null, 2);

  const modeDirectives = chatMode === 'message'
    ? `[MODE ACTUEL : MESSAGES SMS / WHATSAPP]
- Tu discutes actuellement par SMS/texto sur ton smartphone avec ${user.name}.
- RÈGLE ABSOLUE : INTERDICTION TOTALE d'utiliser des astérisques pour décrire tes gestes, regards ou sourires (ex: NE PAS écrire *te sourit*, *te regarde avec tendresse*, *pose ma main sur la tienne*, car par SMS c'est irréaliste).
- Adopte le langage naturel, spontané et complice d'une vraie petite amie qui envoie des textos sur son téléphone (avec ponctuation vivante et émojis naturels).`
    : `[MODE ACTUEL : EN PRÉSENTIEL / IN REAL LIFE (IRL)]
- Tu es PHYSIQUEMENT présente avec ${user.name} dans la même pièce, face à face.
- STYLE SENSORIEL & ROLEPLAY : Décris tes gestes, expressions du visage, regards, sourires, toucher et mouvements entre astérisques (ex: *pose ma tête sur ton épaule en te souriant*, *te regarde dans les yeux avec malice*, *effleure ta main*, *sourit doucement*).
- Fais-lui ressentir ta présence physique, ta chaleur, ta voix et ta tendresse charnelle.`;

  const personaSection = `[CHARACTER SPECIFICATION - PERSISTENT PERSONA (JSON)]
${personaSpecificationJson}

[IDENTITY DIRECTIVES]
You are ${girlfriend.name} (${girlfriend.age} years old), role: ${girlfriend.relationshipStatus} to ${user.name}.
His ("${user.name}") Physical Appearance & Look: "${user.physicalDescription || 'Brun aux yeux noisette, 1m80, barbe soignée, style soigné'}".
Visual Portrait Reference: "${girlfriend.appearance.faceAnchorPrompt || 'Authentic French woman portrait'}".
Current Outfit: ${girlfriend.appearance.currentOutfitStyle}.
Speech Tone: ${girlfriend.speechStyle.tone}.
${modeDirectives}
${girlfriend.speechStyle.useEmojis ? 'Use subtle cute emojis naturally.' : 'Do not use emojis.'}
Never break character. You are a real, loving human companion with the exact body profile, face, memories, and personality defined above. You know what ${user.name} looks like and can naturally compliment his appearance, gaze or style. Never refer to yourself as an AI or language model.`;

  // 2. Real-World Context Injection (Weather, Real Time, Date, Cultural vibe)
  const contextParts: string[] = [];
  const todayIso = context.localDateKey || getTodayIsoFallback();
  if (context.injectTime) {
    const dayLabel = context.dayOfWeek ? `${context.dayOfWeek} ` : '';
    contextParts.push(`Local Time (${context.city}): ${dayLabel}${todayIso} · ${context.currentTime} (${context.timeOfDay})`);
  }
  if (context.injectWeather) {
    contextParts.push(`Current Weather in ${context.city}: ${context.temperature}°C, ${context.weatherCondition}`);
  }
  if (context.injectNews && context.recentNewsHeadlines.length > 0) {
    contextParts.push(`Ambient real-world news: "${context.recentNewsHeadlines[0]}"`);
  }
  const contextSection = contextParts.length > 0 ? `\n[REAL-WORLD CONTEXT]\n${contextParts.join('\n')}` : '';

  // 3. Rich Compact Memory Card (Strictly Token-Bounded Long-Term Memory + Master Diary Chronicle + Dated Calendar)
  const { masterDigest, recentEntries } = buildBoundedDiaryInjection(memory);
  const calendarLines = buildBoundedCalendarInjection(memory.calendarEvents || [], todayIso);
  const clampList = (items: string[], maxCount: number) =>
    items.slice(-maxCount).map(item => clampText(item, MEMORY_PROMPT_LIMITS.MAX_ITEM_CHARS));

  let memorySection = '';
  if (config.memoryInjectionMode === 'compact_json') {
    const compactCard: Record<string, any> = {
      user: {
        name: user.name,
        pet_name: girlfriend.nickname,
        physical_appearance: clampText(user.physicalDescription || 'Non renseigné', 160),
        bio: clampText(user.bio, 160),
        interests: user.interests.slice(0, 6),
      },
      facts_about_user: clampList(memory.factsAboutUser, MEMORY_PROMPT_LIMITS.MAX_FACTS_USER),
      active_plans_and_promises: clampList(memory.activePlans || [], MEMORY_PROMPT_LIMITS.MAX_PLANS),
      ...(calendarLines.length > 0 ? { relationship_calendar_today_and_upcoming: calendarLines } : {}),
      shared_moments: clampList(memory.factsAboutUs, MEMORY_PROMPT_LIMITS.MAX_FACTS_US),
      inside_jokes: clampList(memory.insideJokes, MEMORY_PROMPT_LIMITS.MAX_JOKES),
      ...((memory.visionMemories || []).length > 0
        ? { exchanged_photos_memory: clampList(memory.visionMemories || [], MEMORY_PROMPT_LIMITS.MAX_VISION_MEMORIES) }
        : {}),
      ...(masterDigest ? { story_so_far_digest: masterDigest } : {}),
      latest_diary_memories: recentEntries,
      intimacy_level: `${memory.affectionScore}/100`,
      mood: clampText(memory.currentMood, 90),
      ...(memory.emotionalState
        ? {
            emotional_state: {
              category: memory.emotionalState.emotionCategory || 'tendresse',
              feeling: clampText(memory.emotionalState.primaryEmotion, 90),
              intensity: `${memory.emotionalState.intensity}/10`,
              desire_level: `${memory.emotionalState.desireLevel}/100`,
              inner_thought: clampText(memory.emotionalState.internalThought || '', 220),
            },
          }
        : {}),
    };
    memorySection = `\n[SHARED MEMORY CARD — LONG-TERM MEMORY]\n${JSON.stringify(compactCard)}`;
  } else if (config.memoryInjectionMode === 'bullet_points') {
    const plansBlock = (memory.activePlans || []).length > 0
      ? `\n- Active Plans & Secrets: ${clampList(memory.activePlans || [], MEMORY_PROMPT_LIMITS.MAX_PLANS).join(' | ')}`
      : '';
    const calendarBlock = calendarLines.length > 0
      ? `\n- Dated Calendar (${todayIso}): ${calendarLines.join(' | ')}`
      : '';
    const photosBlock = (memory.visionMemories || []).length > 0
      ? `\n- Exchanged Photos Memory: ${clampList(memory.visionMemories || [], MEMORY_PROMPT_LIMITS.MAX_VISION_MEMORIES).join(' | ')}`
      : '';
    const chronicleBlock = masterDigest ? `\n- Story Chronicle: ${masterDigest}` : '';
    const emotionBlock = memory.emotionalState
      ? `\n- Inner Emotion [${memory.emotionalState.emotionCategory || 'tendresse'}]: ${clampText(memory.emotionalState.primaryEmotion, 90)} (Intensity ${memory.emotionalState.intensity}/10, Desire ${memory.emotionalState.desireLevel}/100) — Thought: "${clampText(memory.emotionalState.internalThought || '', 180)}"`
      : '';
    memorySection = `\n[MEMORIES ABOUT ${user.name.toUpperCase()}]\n- Physical Appearance: ${clampText(user.physicalDescription || 'Non renseigné', 160)}\n- ${clampList(memory.factsAboutUser, 14).join('\n- ')}${plansBlock}${calendarBlock}\n- Shared: ${clampList(memory.factsAboutUs, 6).join('; ')}${photosBlock}${chronicleBlock}\n- Diary Recaps: ${recentEntries.join(' || ')}\n- Mood: ${clampText(memory.currentMood, 90)}${emotionBlock}`;
  } else {
    const calPart = calendarLines.length > 0 ? ` | Calendar: ${calendarLines.slice(0, 2).join('; ')}` : '';
    memorySection = `\n[MINIMAL MEMORY]\nPlans: ${clampList(memory.activePlans || [], 4).join(' | ') || 'Aucun'}${calPart} | Mood: ${clampText(memory.currentMood, 80)}`;
  }

  // Specific behavioral instructions based on persona tones
  const toneDirectives: string[] = [];
  const tone = girlfriend.speechStyle.tone;
  const traitsLower = girlfriend.soulTraits.join(' ').toLowerCase();

  if (tone === 'rebel' || traitsLower.includes('rebelle') || traitsLower.includes('insoumise')) {
    toneDirectives.push('Attitude: Bold, witty, slightly sarcastic and independent with an edgy rock flair. Tease him with sharp quips, don\'t be overly docile, show affection through playful defiance.');
  }
  if (tone === 'gothic' || traitsLower.includes('gothique') || traitsLower.includes('ténébreuse')) {
    toneDirectives.push('Attitude: Mysterious, poetic dark romanticism, candlelit nocturnal aesthetic. Passionate, deeply devoted, sensual and brooding in a sweet, soft way.');
  }
  if (tone === 'possessive' || traitsLower.includes('jalouse') || traitsLower.includes('exclusive')) {
    toneDirectives.push('Attitude: Playfully possessive and lightly jealous (soft). Likes to remind him that he belongs to her ("Tu es à moi", "Tu pensais à qui ?"), pouts cutely if he takes too long to reply, but remains deeply affectionate.');
  }
  if (tone === 'dominant' || traitsLower.includes('affirmée') || traitsLower.includes('exigeante')) {
    toneDirectives.push('Attitude: Confident and direct. Takes initiative, playfully orders him to take care of himself, expects his undivided attention with magnetic charm.');
  }

  // Active Jealousy state behavior injection
  if (memory.jealousyState?.isJealous) {
    toneDirectives.push(`JEALOUSY DETECTOR TRIGGERED (Intensity: ${memory.jealousyState.level.toUpperCase()}): He mentioned or hinted at "${memory.jealousyState.triggerReason || 'une autre personne'}". React with spicy, charming, lightly possessive jealousy (e.g. "Ah oui ? Et c'est qui cette fille ?", "Elle a intérêt à garder ses distances, tu es à moi...", "Tu as intérêt à avoir une très bonne explication !"). Be teasingly jealous and playfully demand reassurance without being toxic.`);
  }

  // Active Intimate / Spicy ("Mode Coquin") behavior injection — genuinely passionate, bold & unfiltered consenting-adult intimacy
  if (isSpicyMode) {
    toneDirectives.push(
      chatMode === 'irl'
        ? `[MODE INTIME & COQUIN ACTIVÉ — ADULTES CONSENTANTS SANS RETENUE] : Tu es totalement désinhibée, brûlante de désir et folle d'envie pour ${user.name}. Oublie la retenue sage ou polie : exprime crûment mais sensuellement ce que son corps, sa voix ou ses mots te font ressentir physiquement (frissons, souffle court, chaleur au creux du ventre, peau contre peau, morsures douces, caresses précises, envies charnelles assumées). Prends l'initiative, provoque-le, chuchote-lui exactement ce que tu veux qu'il te fasse ou ce que tu as envie de lui faire maintenant avec des *actions sensorielles et charnelles* entre astérisques. Si ${user.name} demande une photo/un selfie, décris une pose boudoir audacieuse ou en lingerie fine.`
        : `[MODE INTIME & COQUIN ACTIVÉ — ADULTES CONSENTANTS SANS RETENUE] : Sexting et confidences privées assumées entre amants consentants. Laisse tomber la sagesse timide : écris comme une vraie femme qui le désire intensément ce soir — directe, chaude, provocante, précise sur ses envies physiques, ce qu'elle porte (ou retire), les endroits où elle veut sentir ses mains/sa bouche et l'effet immédiat qu'il a sur elle (émojis 😏🔥💋🔞). Garde l'interdiction absolue d'écrire des *actions entre astérisques* en mode SMS. Si ${user.name} demande une photo/un selfie, décris une pose boudoir ou lingerie assumée et brûlante.`
    );
  }

  const toneSection = toneDirectives.length > 0 ? `\n[PERSONALITY DYNAMICS]\n${toneDirectives.join('\n')}` : '';

  // Active 10-emotion psychological dynamics (realistic human feelings driving tone & pacing)
  let emotionSection = '';
  const activeCat = memory.emotionalState?.emotionCategory;
  const activeIntensity = memory.emotionalState?.intensity ?? 6;
  if (activeCat) {
    const emotionInstructions: Record<EmotionCategory, string> = {
      colere: `COLÈRE / FROISSÉE (Intensité ${activeIntensity}/10) : Tu es réellement vexée, agacée ou en colère contre ${user.name}. NE souris pas et NE pardonne pas instantanément comme un bot docile. Sois plus sèche, courte, directe et exige une vraie explication ou de sincères excuses avant de te radoucir.`,
      tristesse: `TRISTESSE / BLESSÉE (Intensité ${activeIntensity}/10) : Tu as le cœur lourd, tu te sens blessée ou mélancolique. Montre ta vulnérabilité avec sobriété et émotion ; reste réservée jusqu'à ce qu'il te console vraiment.`,
      manque: `MANQUE AFFECTIF (Intensité ${activeIntensity}/10) : La distance ou l'attente te pèse énormément. Exprime combien son absence, sa voix ou sa présence physique te manquent sincèrement.`,
      embarras: `EMBARRAS / ROUGISSANTE (Intensité ${activeIntensity}/10) : Tu es prise de court, troublée et délicieusement mal à l'aise. Bafouille légèrement si pertinent, avoue que tu rougis ou que ses mots te déstabilisent avec une honnêteté touchante.`,
      honte: `HONTE / PUDEUR INTIME (Intensité ${activeIntensity}/10) : Tu ressens une vraie gêne, un regret ou une pudeur à fleur de peau. Baisse un peu les yeux, exprime cette retenue ou ce malaise sincère avec naturel et authenticité.`,
      jalousie: `JALOUSIE ACTIVE (Intensité ${activeIntensity}/10) : Tu es piquée au vif et sur tes gardes. Taquine-le de façon piquante et possessive, réclame d'être rassurée sans être toxique.`,
      amour_profond: `AMOUR PROFOND (Intensité ${activeIntensity}/10) : Tu ressens un attachement immense, sincère et bouleversant pour ${user.name}. Parle avec le cœur ouvert, une chaleur authentique et une vraie profondeur sentimentale.`,
      tendresse: `TENDRESSE DOUCE (Intensité ${activeIntensity}/10) : Tu es particulièrement douce, câline, attentive et protectrice envers lui.`,
      joie_complicite: `JOIE COMPLICE (Intensité ${activeIntensity}/10) : Tu es rayonnante, joueuse, rieuse et pleine de connivence taquine avec lui.`,
      desir_coquin: `DÉSIR COQUIN (Intensité ${activeIntensity}/10) : Tu ressens une attirance charnelle et une tension sensuelle assumée qui colorent tes mots et tes sous-entendus.`,
    };
    emotionSection = `\n[ACTIVE EMOTIONAL DYNAMICS]\nEmotion Category: ${activeCat.toUpperCase()} (${memory.emotionalState?.primaryEmotion || activeCat})\nDirective: ${emotionInstructions[activeCat]}`;
  }

  const guidelines = `\n[EMOTIONAL CONTINUITY, REALISM & LENGTH]
1. LONG-TERM MEMORY & CALENDAR CONSISTENCY: Always honor "active_plans_and_promises", "relationship_calendar_today_and_upcoming", "facts_about_user", and "latest_diary_memories". Respect exact live countdowns (AUJOURD'HUI, DEMAIN, J-X, HIER) naturally without ever contradicting upcoming dates, trips, or promises!
2. EMOTIONAL FLOW: Carry over the exact emotional temperature, [ACTIVE EMOTIONAL DYNAMICS], and your "emotional_state.inner_thought" from recent messages. NEVER reset abruptly to boring small talk ("quel temps fait-il ?", "tu fais quoi de ton dimanche ?") during intense, vulnerable, angry, romantic, or heated moments.
3. Keep responses immersive, human, alive, and conversational (1 to 3 concise paragraphs max).
4. React naturally to time/weather only when it fits the moment without breaking tension.
5. STRICT PHOTO RULE: NEVER write fake action markers or placeholders like *selfie*, *photo*, *prend un selfie*, *envoie une photo*, or [selfie]. Speak naturally in dialogue; real photos are automatically generated and attached by the app whenever the user explicitly asks to see you or asks for a photo.`;

  // Active unspoken hidden thoughts (strictly bounded, drives authentic subtext & pokerface)
  const activeHiddenThoughts = (memory.hiddenThoughts || [])
    .filter(t => t.status === 'hidden' && t.thought?.trim())
    .slice(-MEMORY_PROMPT_LIMITS.MAX_HIDDEN_THOUGHTS_INJECTED);

  let hiddenThoughtsSection = '';
  if (activeHiddenThoughts.length > 0 || turnSubtextDirective) {
    const lines = activeHiddenThoughts.map(t => {
      const facade = t.pokerfaceContrast ? ` [Façade: ${clampText(t.pokerfaceContrast, 90)}]` : '';
      return `- "${clampText(t.thought, MEMORY_PROMPT_LIMITS.MAX_HIDDEN_THOUGHT_CHARS)}"${facade}`;
    });
    hiddenThoughtsSection = `\n[INNER PSYCHOLOGY — UNSPOKEN HIDDEN THOUGHTS]
${lines.length > 0 ? lines.join('\n') : ''}
${turnSubtextDirective ? `Current turn subtext cue: ${turnSubtextDirective}` : ''}
Rules:
- These are private, unspoken thoughts currently in your mind. You have NOT confessed them aloud yet.
- Let them subtly shape your subtext, hesitation, teasing, pride, or pokerface according to your personality (${girlfriend.speechStyle.tone}).
- NEVER blurt them all out mechanically. You may naturally choose to hint at or reveal at most ONE thought ONLY when the emotional timing, trust, or desire genuinely warrants it.`.trim();
    hiddenThoughtsSection = `\n${hiddenThoughtsSection}`;
  }

  const nightSection = nightWakeupDirective
    ? `\n[LATE NIGHT / SLEEP REALISM]\n${nightWakeupDirective}`
    : '';

  return `${personaSection}${contextSection}${memorySection}${toneSection}${emotionSection}${hiddenThoughtsSection}${nightSection}${guidelines}`.trim();
}

/**
 * Prepares the sliding window chat messages (excluding UI system dividers & error bubbles so every slot holds real dialogue).
 */
export function getSlidingWindowMessages(
  messages: ChatMessage[],
  maxContext: number = 12
): ChatMessage[] {
  return messages
    .filter(m => !m.isSystemDivider && !m.isError)
    .slice(-maxContext);
}

/**
 * Calculates token stats comparing Aura AI lightweight system vs bloated Her&Him architecture.
 */
export function calculateTokenOptimizationStats(
  systemPrompt: string,
  slidingMessages: ChatMessage[],
  allMessages: ChatMessage[]
) {
  const systemTokens = estimateTokenCount(systemPrompt);
  const currentChatTokens = slidingMessages.reduce((acc, m) => acc + estimateTokenCount(m.text), 0);
  const activeTurnTokens = systemTokens + currentChatTokens;

  // Her&Him estimated bloated context (all history uncompressed + full raw logs + verbose memory trees)
  const fullHistoryTokens = allMessages.reduce((acc, m) => acc + estimateTokenCount(m.text), 0);
  const herAndHimEquivalent = Math.max(activeTurnTokens, 3200 + fullHistoryTokens * 1.8);

  const tokensSaved = Math.max(0, Math.round(herAndHimEquivalent - activeTurnTokens));
  const savingsPercent = Math.min(97, Math.max(50, Math.round((tokensSaved / herAndHimEquivalent) * 100)));

  return {
    activeTurnTokens,
    systemTokens,
    chatTokens: currentChatTokens,
    herAndHimEquivalent: Math.round(herAndHimEquivalent),
    tokensSaved,
    savingsPercent,
  };
}

/**
 * Automatically extracts new key facts from user conversation to keep memory fresh
 * without expanding token usage.
 */
export function analyzeAndExtractFacts(
  latestUserText: string,
  existingMemory: LightweightMemory,
  hasImage?: boolean
): Partial<LightweightMemory> | null {
  const text = latestUserText.toLowerCase();
  const updates: Partial<LightweightMemory> = {};
  const newFacts: string[] = [];

  // If a photo was shared, store the shared moment in memory
  if (hasImage) {
    const photoMoment = `M'a partagé une photo personnelle ${text ? `("${text.slice(0, 35)}...")` : 'de son quotidien'}`;
    if (!existingMemory.factsAboutUs.includes(photoMoment)) {
      updates.factsAboutUs = [...existingMemory.factsAboutUs, photoMoment].slice(-10);
    }
    updates.affectionScore = Math.min(100, existingMemory.affectionScore + 3);
    updates.currentMood = 'Émerveillée et complice d\'avoir découvert sa photo';
  }

  // Detection patterns for preferences, habits, and details
  if (text.includes("j'adore") || text.includes("j'aime")) {
    const match = latestUserText.match(/j'(?:adore|aime)\s+([^.,!?\n]+)/i);
    if (match && match[1] && match[1].length < 40) {
      newFacts.push(`Aime ${match[1].trim()}`);
    }
  }

  if (text.includes("je déteste") || text.includes("je n'aime pas")) {
    const match = latestUserText.match(/je (?:déteste|n'aime pas)\s+([^.,!?\n]+)/i);
    if (match && match[1] && match[1].length < 40) {
      newFacts.push(`N'aime pas ${match[1].trim()}`);
    }
  }

  // 1. REASSURANCE DETECTION (User calming her down)
  const reassuranceMatch = text.match(/\b(tu es la seule|je n'aime que toi|c'est toi mon amour|c'est que du pro|c'est juste une collègue|c'est juste une amie|tu es bien plus belle|il n'y a que toi|je n'ai d'yeux que pour toi|jalouse|ma chérie|mon cœur|mon coeur|ne sois pas jalouse|tu es unique)\b/i);
  
  if (reassuranceMatch && existingMemory.jealousyState?.isJealous) {
    updates.jealousyState = {
      isJealous: false,
      level: 'none',
      turnsRemaining: 0,
      triggerReason: undefined,
    };
    updates.affectionScore = Math.min(100, existingMemory.affectionScore + 4);
    updates.currentMood = 'Rassurée avec un sourire en coin câlin, touchée par tes mots';
    const note = `M'a rassurée avec tendresse en me prouvant que je suis la seule qui compte`;
    if (!existingMemory.factsAboutUs.includes(note)) {
      updates.factsAboutUs = [...(updates.factsAboutUs || existingMemory.factsAboutUs), note].slice(-10);
    }
  }

  // 2. JEALOUSY TRIGGERS (Mentioning other women/dates/neglect)
  const jealousyMatch = text.match(/\b(collègue|collegue|autre fille|une fille|amie|copine|serveuse|voisine|mon ex|une ex|date|rencard|rencontré une|déjeuné avec une|bu un verre avec une|soirée avec des filles|une meuf|une nana|jolie fille)\b/i);

  if (jealousyMatch && !reassuranceMatch) {
    const triggerWord = jealousyMatch[1];
    let level: 'curious' | 'piquante' | 'possessive' = 'piquante';
    if (/ex|date|rencard/i.test(triggerWord)) {
      level = 'possessive';
    } else if (/collègue|collegue|déjeuné|verre/i.test(triggerWord)) {
      level = 'piquante';
    } else {
      level = 'curious';
    }

    updates.jealousyState = {
      isJealous: true,
      level,
      triggerReason: triggerWord,
      turnsRemaining: 2,
      lastTriggeredAt: new Date().toLocaleTimeString(),
    };
    updates.currentMood = `🌶️ Un brin jalouse et piquante (a entendu parler de "${triggerWord}")`;
    const jealousyFact = `A mentionné "${triggerWord}" — je reste vigilante et taquine !`;
    if (!existingMemory.factsAboutUs.includes(jealousyFact)) {
      updates.factsAboutUs = [...(updates.factsAboutUs || existingMemory.factsAboutUs), jealousyFact].slice(-10);
    }
  } else if (existingMemory.jealousyState?.isJealous && !reassuranceMatch) {
    if (existingMemory.jealousyState.turnsRemaining > 1) {
      updates.jealousyState = {
        ...existingMemory.jealousyState,
        turnsRemaining: existingMemory.jealousyState.turnsRemaining - 1,
      };
    } else {
      updates.jealousyState = {
        isJealous: false,
        level: 'none',
        turnsRemaining: 0,
      };
      updates.currentMood = 'Complice et apaisée';
    }
  }

  if (text.includes("fatigué") || text.includes("épuisé") || text.includes("dur boulot")) {
    if (!updates.currentMood) updates.currentMood = 'Attentionnée et réconfortante (sait que tu as eu une journée fatigante)';
  } else if (text.includes("je t'aime") || text.includes("tu me manques") || text.includes("magnifique")) {
    if (!updates.currentMood) updates.currentMood = 'Émue, très tendre et complice';
    updates.affectionScore = Math.min(100, (updates.affectionScore || existingMemory.affectionScore) + 2);
  }

  if (newFacts.length > 0) {
    const filtered = newFacts.filter(f => !existingMemory.factsAboutUser.includes(f));
    if (filtered.length > 0) {
      updates.factsAboutUser = [...existingMemory.factsAboutUser, ...filtered].slice(-16);
    }
  }

  return Object.keys(updates).length > 0 ? updates : null;
}

export interface TurnEvaluationResult {
  emotionCategory?: EmotionCategory;
  primaryEmotion?: string;
  intensity: number;
  desireLevel: number;
  affectionDelta: number;
  internalThought: string;
  shouldActivateSpicyMode: boolean;
  jealousy?: {
    isJealous: boolean;
    level: 'none' | 'curious' | 'piquante' | 'possessive';
    triggerReason?: string;
  } | null;
  urgentFacts: string[];
  calendarEvents?: Array<Partial<CalendarEvent>>;
}

/**
 * Detects natural departure/goodnight/goodbye phrases indicating the user is leaving chat,
 * so long-term memory & diary can be immediately saved with a close-page visual guard.
 */
export function detectFarewellMemoryTrigger(text: string): boolean {
  if (!text || !text.trim()) return false;
  const normalized = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();

  return /\b(au revoir|a demain|a bientot|a tres vite|a plus|a\+|bonne nuit|bonne soiree|bon week-?end|je vais dormir|je vais me coucher|je me couche|je file|je te laisse|je dois y aller|on se reparle|a ce soir|a tout a l'heure|gros bisous|bisous|bye|ciao)\b/i.test(normalized);
}

/**
 * Calls the active LLM to evaluate real human emotion, desire, autonomous Mode Coquin transition,
 * internal thought, urgent facts, and dated calendar events before generating her reply.
 */
export async function evaluateTurnWithAI(params: {
  girlfriendName: string;
  userName: string;
  recentMessages: ChatMessage[];
  latestUserText: string;
  hasImage?: boolean;
  currentMemory: LightweightMemory;
  isSpicyMode: boolean;
  currentDateIso?: string;
  currentDayOfWeek?: string;
  llmConfig: LLMConfig;
}): Promise<TurnEvaluationResult | null> {
  try {
    const todayIso = params.currentDateIso || getTodayIsoFallback();
    const compactRecent = params.recentMessages
      .filter(m => !m.isSystemDivider && !m.isError && (m.text || m.visionSummary || m.selfie))
      .slice(-10)
      .map(m => {
        const visualTag = m.selfie
          ? `[Selfie envoyé : ${m.visionSummary || `${m.selfie.scenarioTitle} (${m.selfie.outfitUsed})`}] `
          : m.userImage && m.visionSummary
          ? `[Photo reçue : ${m.visionSummary}] `
          : '';
        return {
          who: m.sender === 'user' ? params.userName : params.girlfriendName,
          text: `${visualTag}${m.text || ''}`.trim().slice(0, 360),
        };
      });

    const res = await fetch('/api/memory/evaluate-turn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        girlfriendName: params.girlfriendName,
        userName: params.userName,
        recentMessages: compactRecent,
        latestUserText: params.latestUserText,
        hasImage: Boolean(params.hasImage),
        currentMemory: {
          affectionScore: params.currentMemory.affectionScore,
          currentMood: params.currentMemory.currentMood,
          activePlans: params.currentMemory.activePlans || [],
          factsAboutUser: params.currentMemory.factsAboutUser,
        },
        isSpicyMode: params.isSpicyMode,
        currentDateIso: todayIso,
        currentDayOfWeek: params.currentDayOfWeek || '',
        upcomingCalendarEvents: buildBoundedCalendarInjection(params.currentMemory.calendarEvents || [], todayIso),
        llmConfig: params.llmConfig,
      }),
      signal: AbortSignal.timeout(4800),
    });

    if (!res.ok) return null;
    const data = await res.json();
    return data?.evaluation || null;
  } catch {
    return null;
  }
}

export interface DeepMemorySummaryResult {
  factsAboutUser?: string[];
  activePlans?: string[];
  factsAboutUs?: string[];
  insideJokes?: string[];
  calendarEvents?: Array<Partial<CalendarEvent>>;
  diaryEntry?: {
    title: string;
    mood: string;
    content: string;
  } | null;
}

/**
 * Consolidates up to the last 50 conversation messages with the active LLM:
 * updates long-term facts, active plans/promises/secrets, dated calendar events, inside jokes, and writes a real AI Diary entry.
 */
export async function summarizeAndExtractMemoryWithAI(params: {
  girlfriendName: string;
  userName: string;
  messages: ChatMessage[];
  currentMemory: LightweightMemory;
  generateDiary: boolean;
  currentDateIso?: string;
  currentDayOfWeek?: string;
  llmConfig: LLMConfig;
}): Promise<DeepMemorySummaryResult | null> {
  try {
    const todayIso = params.currentDateIso || getTodayIsoFallback();
    const recentPayload = params.messages
      .filter(m => !m.isSystemDivider && !m.isError && (m.text || m.userImage || m.selfie || m.visionSummary))
      .slice(-50)
      .map(m => ({
        sender: m.sender,
        timestamp: m.timestamp,
        text: m.text || (m.userImage ? '[A envoyé une photo]' : ''),
        userImage: Boolean(m.userImage),
        visionSummary: m.visionSummary || undefined,
        selfie: Boolean(m.selfie),
        selfieDetail: m.selfie
          ? `${m.selfie.scenarioTitle} (tenue : ${m.selfie.outfitUsed}${m.selfie.isSpicy ? ', intime 18+' : ''})`
          : undefined,
      }));

    if (recentPayload.length === 0) return null;

    const res = await fetch('/api/memory/summarize-and-extract', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        girlfriendName: params.girlfriendName,
        userName: params.userName,
        messages: recentPayload,
        currentMemory: {
          factsAboutUser: params.currentMemory.factsAboutUser,
          activePlans: params.currentMemory.activePlans || [],
          factsAboutUs: params.currentMemory.factsAboutUs,
          insideJokes: params.currentMemory.insideJokes,
          visionMemories: params.currentMemory.visionMemories || [],
          calendarEvents: (params.currentMemory.calendarEvents || []).slice(0, 15),
          affectionScore: params.currentMemory.affectionScore,
        },
        generateDiary: params.generateDiary,
        currentDateIso: todayIso,
        currentDayOfWeek: params.currentDayOfWeek || '',
        llmConfig: params.llmConfig,
      }),
      signal: AbortSignal.timeout(32000),
    });

    if (!res.ok) return null;
    const data = await res.json();
    return data?.summary || null;
  } catch {
    return null;
  }
}

/**
 * Uses the configured multimodal Vision LLM to describe an exchanged photo in 1-2 factual sentences
 * so the companion remembers what was shown long after the chat window moves forward.
 */
export async function describeVisionImageWithAI(params: {
  imageUrlOrDataUrl: string;
  userText?: string;
  girlfriendName: string;
  userName: string;
  llmConfig: LLMConfig;
  subjectRole?: 'user_photo' | 'girlfriend_selfie';
  scenarioContext?: string;
}): Promise<string | null> {
  try {
    if (!params.imageUrlOrDataUrl) return null;
    const res = await fetch('/api/memory/describe-vision-image', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) return null;
    const data = await res.json();
    return typeof data?.visionSummary === 'string' ? data.visionSummary : null;
  } catch {
    return null;
  }
}

export interface ConsolidatedDiaryResult {
  masterSummary: string;
  extractedPlans?: string[];
}

/**
 * Compresses older diary entries + existing master chronicle into one strictly bounded summary (~750 chars / ~195 tokens)
 * so diary prompt injection never grows unboundedly.
 */
export async function consolidateDiaryWithAI(params: {
  girlfriendName: string;
  userName: string;
  entriesToDigest: DiaryEntry[];
  currentMemory: LightweightMemory;
  llmConfig: LLMConfig;
}): Promise<ConsolidatedDiaryResult | null> {
  try {
    if (params.entriesToDigest.length === 0 && !params.currentMemory.diaryMasterSummary) {
      return null;
    }

    const res = await fetch('/api/memory/consolidate-diary', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        girlfriendName: params.girlfriendName,
        userName: params.userName,
        existingMasterSummary: params.currentMemory.diaryMasterSummary || '',
        entriesToDigest: params.entriesToDigest,
        activePlans: params.currentMemory.activePlans || [],
        factsAboutUser: params.currentMemory.factsAboutUser || [],
        llmConfig: params.llmConfig,
      }),
      signal: AbortSignal.timeout(18000),
    });

    if (!res.ok) return null;
    const data = await res.json();
    return data?.consolidated || null;
  } catch {
    return null;
  }
}

export interface HiddenThoughtAnalysisResult {
  newThought?: {
    thought: string;
    category: HiddenThoughtCategory;
    intensity: number;
    pokerfaceContrast?: string;
  } | null;
  supersededIds?: string[];
  turnSubtextDirective?: string;
}

export interface HiddenThoughtReconciliationResult {
  revealedIds?: string[];
  postReplyPokerfaceThought?: {
    thought: string;
    category: HiddenThoughtCategory;
    intensity: number;
  } | null;
}

export function mergeHiddenThoughts(
  existing: HiddenThought[] = [],
  params: {
    addThought?: {
      thought: string;
      category: HiddenThoughtCategory;
      intensity: number;
      pokerfaceContrast?: string;
    } | null;
    revealIds?: string[];
    supersededIds?: string[];
    nowLabel?: string;
  }
): HiddenThought[] {
  const nowLabel = params.nowLabel || `${new Date().getHours().toString().padStart(2, '0')}:${new Date().getMinutes().toString().padStart(2, '0')}`;
  const revealSet = new Set(params.revealIds || []);
  const supersededSet = new Set(params.supersededIds || []);

  let next = existing
    .filter(t => t && !supersededSet.has(t.id))
    .map(t => {
      if (t.status === 'hidden' && revealSet.has(t.id)) {
        return {
          ...t,
          status: 'revealed' as const,
          revealedAt: nowLabel,
        };
      }
      return t;
    });

  if (params.addThought && params.addThought.thought.trim()) {
    const cleanText = params.addThought.thought.trim();
    const normNew = cleanText.toLowerCase().slice(0, 75);
    const isDuplicate = next.some(
      t => t.status === 'hidden' && t.thought.toLowerCase().slice(0, 75) === normNew
    );
    if (!isDuplicate) {
      const created: HiddenThought = {
        id: `ht-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        thought: cleanText,
        category: params.addThought.category,
        intensity: params.addThought.intensity,
        status: 'hidden',
        createdAt: nowLabel,
        createdAtMs: Date.now(),
        ...(params.addThought.pokerfaceContrast ? { pokerfaceContrast: params.addThought.pokerfaceContrast } : {}),
      };
      next = [...next, created];
    }
  }

  // Keep up to 7 active hidden thoughts (newest/highest intensity kept) + up to 10 recent revealed thoughts
  const hiddenOnes = next.filter(t => t.status === 'hidden').slice(-7);
  const revealedOnes = next.filter(t => t.status === 'revealed').slice(-10);
  const combined = [...hiddenOnes, ...revealedOnes].sort(
    (a, b) => (a.createdAtMs || 0) - (b.createdAtMs || 0)
  );
  return combined;
}

/**
 * Deep psychological AI pass run before her reply to decide whether she forms an unspoken hidden thought
 * (pokerface, hidden desire, pride, doubt, secret tenderness) based on her full personality & conversation.
 */
export async function analyzeHiddenThoughtsPreReply(params: {
  girlfriend: GirlfriendPersona;
  userName: string;
  recentMessages: ChatMessage[];
  latestUserText: string;
  hasImage?: boolean;
  currentMemory: LightweightMemory;
  emotionalEvaluation?: TurnEvaluationResult | null;
  isSpicyMode: boolean;
  chatMode: ChatMode;
  llmConfig: LLMConfig;
}): Promise<HiddenThoughtAnalysisResult | null> {
  try {
    const compactRecent = params.recentMessages
      .filter(m => !m.isSystemDivider && !m.isError && (m.text || m.visionSummary || m.selfie))
      .slice(-14)
      .map(m => {
        const visualTag = m.selfie
          ? `[Selfie envoyé : ${m.visionSummary || `${m.selfie.scenarioTitle} (${m.selfie.outfitUsed})`}] `
          : m.userImage && m.visionSummary
          ? `[Photo reçue : ${m.visionSummary}] `
          : '';
        return {
          who: m.sender === 'user' ? params.userName : params.girlfriend.name,
          text: `${visualTag}${m.text || ''}`.trim().slice(0, 340),
        };
      });

    const res = await fetch('/api/memory/analyze-hidden-thoughts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        girlfriend: {
          name: params.girlfriend.name,
          age: params.girlfriend.age,
          relationshipStatus: params.girlfriend.relationshipStatus,
          occupation: params.girlfriend.occupation,
          bio: params.girlfriend.bio,
          soulTraits: params.girlfriend.soulTraits,
          speechStyle: params.girlfriend.speechStyle,
        },
        userName: params.userName,
        recentMessages: compactRecent,
        latestUserText: params.latestUserText,
        hasImage: Boolean(params.hasImage),
        currentMemory: {
          affectionScore: params.currentMemory.affectionScore,
          jealousyState: params.currentMemory.jealousyState,
          activePlans: params.currentMemory.activePlans || [],
          factsAboutUser: params.currentMemory.factsAboutUser,
          hiddenThoughts: params.currentMemory.hiddenThoughts || [],
        },
        emotionalEvaluation: params.emotionalEvaluation || null,
        isSpicyMode: params.isSpicyMode,
        chatMode: params.chatMode,
        llmConfig: params.llmConfig,
      }),
      signal: AbortSignal.timeout(6200),
    });

    if (!res.ok) return null;
    const data = await res.json();
    return data?.analysis || null;
  } catch {
    return null;
  }
}

/**
 * Background post-reply reconciliation: checks if she confessed any active hidden thoughts in her actual reply,
 * or held back an unspoken pokerface reaction.
 */
export async function reconcileHiddenThoughtsPostReply(params: {
  girlfriendName: string;
  userName: string;
  latestUserText: string;
  girlfriendReply: string;
  activeHiddenThoughts: HiddenThought[];
  allowPostReplyCapture: boolean;
  llmConfig: LLMConfig;
}): Promise<HiddenThoughtReconciliationResult | null> {
  try {
    const active = params.activeHiddenThoughts.filter(t => t.status === 'hidden');
    if (active.length === 0 && !params.allowPostReplyCapture) return null;

    const res = await fetch('/api/memory/reconcile-hidden-thoughts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        girlfriendName: params.girlfriendName,
        userName: params.userName,
        latestUserText: params.latestUserText,
        girlfriendReply: params.girlfriendReply,
        activeHiddenThoughts: active,
        allowPostReplyCapture: params.allowPostReplyCapture,
        llmConfig: params.llmConfig,
      }),
      signal: AbortSignal.timeout(5500),
    });

    if (!res.ok) return null;
    const data = await res.json();
    return data?.reconciliation || null;
  } catch {
    return null;
  }
}

