# 💖 Aura AI — Lightweight AI Companion & Girlfriend PWA

> 🌐 **English (current)** · **[Version Française (README_FR.MD)](./README_FR.MD)**

<p align="center">
  <img src="./public/logo.png" alt="Aura AI Logo" width="112" />
</p>

<p align="center">
  <img src="./docs/demo-en.gif" alt="Aura AI demo: persona builder, chat, selfies, token memory, diary" width="800" />
</p>

**Aura AI** is a privacy-first, ultra-lightweight **AI Companion & Girlfriend Progressive Web App (PWA)** built with React, TypeScript, Tailwind CSS, and an Express/Node.js backend. A private username/password login protects the app and isolates the signed-in account's saved data.
It is engineered from the ground up to solve **massive token bloat** in roleplay/companion apps using a compact *JanitorAI / World-Info* JSON memory card architecture, while delivering **consistent facial identity across selfies**, **multimodal vision**, **dual SMS & In Real Life (IRL) chat modes**, **voice notes**, **live weather/time/news awareness**, and **full local or cloud BYOK (Bring Your Own Key) freedom**.

---

## ⚡ Why Aura AI? (Token & Architecture Efficiency)

| Criteria | Traditional Companion Apps | Aura AI |
| :--- | :--- | :--- |
| **Per-Turn Memory** | Full raw history + verbose logs | **Compact JanitorAI JSON card (~40 tokens)** |
| **Active Chat Window** | Unlimited / poorly truncated (5,000–15,000 tok) | **Configurable sliding window (4–16 messages)** |
| **Average Cost per Turn** | Grows with every message (the whole history is resent) | **Stays roughly flat: ~1,900 tokens in our sample chat (8-message window) vs ~3,500 for the raw history, about half — and the gap widens as the conversation grows** |
| **Model & API Freedom** | Vendor lock-in or expensive subscriptions | **100% BYOK: Ollama Local, Groq, OpenRouter, NanoGPT, Gemini** |
| **Image Consistency** | Random face on every generation | **Locked face & hair identity via Face Anchor + Img2Img crop** |
| **Data Persistence** | Browser-only or opaque cloud DB | **Local server disk persistence (`data/`) + safe client storage** |
| **Mobile Experience** | Desktop-oriented web UI | **Installable Full-Screen PWA (iOS & Android, zero Service Worker)** |

> 📊 Figures measured on a sample conversation with the default 8-message window. Your savings depend on your persona size, message length and chosen window.

---

## ✨ Complete Feature Overview

### 1. 🎭 Deep 4-Step Persona & User ("Him") Customization
- **Step 1 — Identity & Speech Style**: Name, pet name/nickname, age, relationship status (*Girlfriend*, *Fiancée*, *Crush*, *Friend with benefits*), occupation, **customizable initial greeting message** (also directly editable inline in the chat), emoji usage, action emotes, verbosity, and **9 distinct speech tones** (*Affectionate, Teasing, Poetic, Sassy, Shy, Rebel, Gothic, Possessive, Dominant*).
- **Step 2 — Soul & Personality**: Custom bio, selectable passions/interests, and free-form traits automatically synchronized into the compact JSON prompt.
- **Step 3 — Appearance, Body Profile & Official Portrait**:
  - Detailed physical traits: ethnicity, height, body type, bust size, attitude, clothing style, eye color, hair style, hair color, skin tone, distinguishing marks, and wardrobe/outfits.
  - **Automatic French-to-English Portrait Prompt Compiler** (`/api/compile-portrait-prompt`): Translates user-entered French physical traits and optional ambiance notes into clean, photographic English prompts.
  - **Smart Cloud Routing**: If a **NanoGPT** or **OpenRouter** key is configured, portrait generation routes directly to your selected provider without hitting exhausted fallback quotas; otherwise supports Gemini (`.env`), ComfyUI, or Pollinations Flux.
- **Step 4 — Your Profile ("Him")**: Upload your own avatar photo, set your name, gender, physical description, bio, interests, and relationship notes so your companion knows who she is talking to and naturally remembers your details.

### 2. 📸 Consistent Selfie Generation & Facial Persistence (Img2Img)
- **Strict Identity Preservation**: Generated selfies use an invariant `faceAnchorPrompt` combined with **automatic upper-center face-and-shoulders cropping** (`cropFaceAndShouldersForVision`) before sending the reference image to Img2Img models (such as **NanoGPT `qwen-image`**).
- **Reply-to-Image Visual Coherence**: When requesting a selfie in chat, Aura AI waits for her text reply first and injects her exact described outfit, hair state, props (e.g. coffee mug), and setting into the image prompt so text and photo always match.
- **Scene & Outfit Freedom**: Explicit prompt directives force the image model to discard the reference portrait's original background and clothes while preserving the exact face, eyes, and hairstyle.
- **Natural Chat Detection + Custom Selfie Modal**: Ask naturally in chat (*"Montre-moi à quoi tu ressembles"*, *"Envoie-moi un selfie devant le miroir"*) or pick/customize scenarios (*Fresh out of the shower, Cozy morning pajama & coffee, Cozy in bed, Mirror outfit check, Parisian café terrace, Candlelit gothic, Rock street, Sunset walk, Study night, Gym, Evening dress*), including a selectable **`Pyjama cosy & débardeur`** wardrobe option.
- **Private Selfie Album**: All generated photos are saved locally on disk (`data/images/`) and browsable in the **Private Album** modal with lightboxes and favorites.

### 3. 💬 Dual Chat Modes: SMS vs. In Real Life (IRL)
- **💬 SMS Mode**: Realistic smartphone texting style — strictly forbids asterisk roleplay gestures for authentic texting immersion.
- **✨ In Real Life (IRL) Mode**: Physical face-to-face immersion describing touches, glances, smiles, and body language inside `*asterisks*`.
- **Delete & Regenerate ("Second Pass")**: Every companion message includes inline **Regenerate** and **Delete** buttons next to *Listen* (automatically removing any attached generated image from the Private Album and server disk).
- **Inline Greeting Editor & Quick-Action Shortcuts**: Edit the initial greeting via a dedicated in-app modal, use one-tap IRL action shortcuts above the chat input, and type comfortably in the auto-expanding input bar (`Enter` to send, `Shift+Enter` for newline) with a quick emoji bar.

### 4. 🧠 Lightweight JSON Memory, Dynamic Diary & Jealousy Detector
- **Token Optimization Dashboard**: Real-time token counter showing active turn tokens vs. classic bloated history, plus a configurable sliding window slider (4 to 16 messages) and injection format selector (*Compact JSON*, *Bullet Points*, *Minimal*).
- **Real Profile Sync & Automatic Extraction**: Automatically syncs your "Him" profile details and extracts new likes/dislikes and shared photo moments from conversations.
- **Dynamic Affection Gauge**: Starts at **35/100** on fresh/soft-reset relationships and evolves dynamically through interactions, shared photos, and reassurance.
- **Secret Diary**: Initialized with your real profile name and **automatically adds new diary entries every 6 messages** reflecting your latest conversations and current mood.
- **🌶️ Semantic Jealousy Detector**: Mentioning a colleague, ex, or date triggers a playful/spicy jealousy state (*Curious*, *Piquante*, *Possessive*) with an alert banner and a *"La rassurer 💕"* quick-action button.
- **Hidden Thoughts & Emotional Subtext**: An additional AI layer tracks unspoken thoughts, hidden affection, doubts, pride, and concealed jealousy. These thoughts influence replies, are blurred by default in their dedicated panel, and can be analyzed on demand; thoughts she later admits are kept in a separate revealed-history list.

### 5. 👁️ Multimodal Vision, 👗 Real-Life Adaptive Outfits & 🌍 Live Context
- **Send Photo: Upload OR AI Photo Generation with User Portrait Persistence**: When sending her a photo, either upload an image from your device **or** generate an AI photo starring *you* in any custom scene while preserving your `"Him"` reference portrait. Compatible vision models analyze your photo and store the moment in memory.
- **👗 Automatic Real-Life Adaptive Outfit Engine**:
  - Uses each city's **true IANA local clock & weekday/weekend status** (*Paris, Geneva, Montreal, New York, Tokyo*, etc.) combined with live weather and temperature.
  - Automatically suggests realistic French outfits matching her **main clothing style**, occupation, personality tone, time of day (night/morning sleepwear, weekday workwear, weekend/evening wear), and weather/rain/cold — updating silently on the **first message of the day**, **every 6 hours**, on **city change**, or **on-demand via the refresh button** next to `Tenue : ...` (while respecting manual outfit selections).
- **WhatsApp-Style Voice Notes & TTS**: Animated audio waveform bubbles (`1x`, `1.5x`, `2x` speed + expandable transcript + whisper mode) powered by free **Edge TTS** (French Ariane, Denise, or Vivienne voices; online, no GPU), browser **Web Speech API**, or a local TTS server (**XTTS-v2 / Piper / AllTalk** via `/api/tts-proxy`).
- **Live Real-World Context**: Optional injection of local city time & weekday, live weather, and current cultural headlines.

### 6. 🧹 Dual Reset System & Live Debug Logs
- **Interactive Debug Logs Modal** (`/api/logs` + circular client rotation): Tracks `LLM_CHAT`, `VISION_INPUT`, `IMAGE_GEN`, `STORAGE`, and `RUNTIME` events with JSON inspection and `.txt` export.
- **Soft Reset**: Clears the active chat, photos, and relationship memory, resets affection to **35%**, and rebuilds the initial diary/memory — while preserving the active companion profile, original portrait, user profile, model settings, and API keys. Optionally archive the relationship first.
- **Hard Reset** (protected by `RESET` confirmation): Returns the active account to a fresh setup while preserving API keys. You can archive the current relationship before the reset; archives are kept separately from active state.

### 7. 🔐 Private Login & Per-Account Data
- **Username/password login screen**: The app opens behind a private sign-in page. There is no public sign-up form; configure the account on the server with `AUTH_USERNAME` and `AUTH_PASSWORD` in `.env`.
- **Isolated persistence**: The configured account's profile, chat, images, API keys, logs, and archives are stored in its own server-side folder under `data/users/`. Existing legacy data is migrated to the owner account on first login.
- **Signed session cookie**: Successful login sets an `HttpOnly` signed session cookie that expires after seven days. Set a long random `SESSION_SECRET` to keep sessions secure and stable across server restarts.

### 8. 📅 Relationship Calendar & AI Date Extraction
- **Dates from chat or manual entry**: Aura can pick up concrete dates, meetings, trips, birthdays, milestones, and secrets from conversations. Use the calendar's AI action to extract dates from the last 50 messages, or add events yourself with a date, optional time, category, location, and outfit hint.
- **Countdowns and plans in context**: Browse today's, upcoming, and past events; countdowns and relevant plans are supplied to the companion's replies. Events scheduled for today can also trigger a one-click outfit adaptation.
- **Weather- and event-aware outfits**: The calendar works with the real-world outfit engine so plans, location, and outfit hints can help shape what she wears.

### 9. 🗃️ Complete Girlfriend Archives & Restore
- **Automatic or manual snapshots**: Before a Soft or Hard Reset, choose whether to archive the current relationship. You can also create an archive at any time.
- **Preserve the whole story**: Archives include the companion profile, conversation, memory, diary, calendar, selfies, exchanged photos, and their image files.
- **Browse, search, restore, or delete**: Review archived profiles, filter their photos (including private selfies), read past chats, restore a relationship, or permanently delete an archive. Before restoring, you can archive the currently active companion as well.

### 10. 🔥 Spicy Mode & `SpicySelfie`
- **Separate private chat mode**: Switch to Spicy Mode for a more flirtatious tone and matching outfit suggestions; if enabled, the AI can also enter this mode naturally. It remains distinct from the regular chat mode.
- **Dedicated `SpicySelfie` modal**: Choose from preset poses and camera angles or write a custom prompt, select or describe lingerie/outfits, and optionally upload an outfit reference image.
- **Identity and album separation**: The companion's face reference is retained, private selfies are marked 18+ and stored in the album's separate **Private 🔥** tab. This does not change her everyday outfit in normal chat.

---

## 🛠️ Supported AI Providers (BYOK)

Configure everything directly in the **Moteurs & LLM** settings panel inside the app:

| Category | Supported Providers | Notes |
| :--- | :--- | :--- |
| **Chat & Vision LLMs** | **Ollama / LM Studio (Local)**, **Groq**, **OpenRouter**, **NanoGPT**, **Google Gemini** | Live model list fetching, Vision badge detection, and manual model ID override |
| **Image & Selfie Gen** | **NanoGPT** (`qwen-image`, `z-image-turbo`, `hidream`, `chroma`), **OpenRouter**, **Gemini**, **ComfyUI (Local)**, **Pollinations (Flux)** | Supports Img2Img face reference on NanoGPT (`qwen-image`) & Gemini |
| **Text-to-Speech (TTS)** | **Edge TTS** (online), **Web Speech API** (browser native), **Local TTS** (XTTS-v2 / Piper / AllTalk) | Free Edge neural voices without a GPU, browser synthesis, or local TTS proxy |

> 🔒 **API Key Security**: User-entered API keys are stored locally in the authenticated account's `data/users/<userId>/keys.json` (excluded from Git via `.gitignore`). **Raw keys are never returned to the browser** by `GET /api/keys` or `/api/state` (only `has*Key` booleans are exposed), and **all** cloud provider requests (Gemini, Groq, OpenRouter, NanoGPT) as well as local TTS/Ollama calls are proxied server-side through Express.

---

## 🔒 Security & Public Deployment

Aura AI is designed primarily as a **self-hosted private companion app**:
- **Localhost Binding by Default**: `docker-compose.yml` binds to `127.0.0.1:9876` so the container is not accidentally exposed to your LAN or the public internet.
- **Private Login Required**: Set `AUTH_USERNAME` and `AUTH_PASSWORD` in `.env` before first use. All `/api/*` routes are protected by the login session; there is no public account-registration page. Set a strong, persistent `SESSION_SECRET` for signed `HttpOnly` session cookies. `AUTH_TOKEN` is retained for programmatic Bearer access.
- **Per-Account Storage**: User state, API keys, logs, images, and archives are stored separately beneath `data/users/`. Back up this directory to preserve accounts and their data.
- **SSRF & Payload Hardening**: Local proxy endpoints (`/api/tts-proxy`, `/api/models`, `/api/compile-portrait-prompt`, image downloaders) restrict protocols to `http:`/`https:`, block cloud metadata & link-local IPs (`169.254.0.0/16`, `metadata.google.internal`, `100.100.100.200`, `fe80::/10`), and disable HTTP redirects, while still allowing `localhost`, `host.docker.internal`, and LAN hosts for Ollama/ComfyUI/XTTS-v2. Rate limiting and scoped body size limits (`1mb` default, `25mb` only on image-bearing endpoints) are enforced.
- ⚠️ **Never expose Aura AI directly to the public internet without protection**: If you host it on a VPS or custom domain, configure strong login credentials and a persistent `SESSION_SECRET`, then serve it behind an **HTTPS reverse proxy** (Caddy, Nginx, Traefik, or Cloudflare Tunnel) with access control. `AUTH_TOKEN` is for programmatic API access, not the web login.

---

## 🐳 Quick Start with Docker (Recommended)

### Method 1: Docker Compose
1. **Clone the repository**:
   ```bash
   git clone https://github.com/CyberHmf/AuraAI.git
   cd AuraAI
   ```
2. **Configure your private login and environment**:
   ```bash
   cp .env.example .env
   ```
   Edit `.env` and set a unique `AUTH_USERNAME`, a strong `AUTH_PASSWORD`, and a random `SESSION_SECRET`. Do not deploy with example credentials.
3. **Build and launch**:
   ```bash
   docker compose up -d --build
   ```
4. **Open in your browser**:  
   👉 **`http://localhost:9876`** (or the custom `PORT` you configured in `.env`).
5. **Stop the container**:
   ```bash
   docker compose down
   ```

### Method 2: Docker CLI
```bash
cp .env.example .env
# Set AUTH_USERNAME, AUTH_PASSWORD, and SESSION_SECRET in .env before continuing
# 1. Build the Docker image
docker build -t aura-ai .

# 2. Run on port 9876 (bound to localhost) with persistent local volume and host access
docker run -d \
  -p 127.0.0.1:9876:9876 \
  --env-file .env \
  -v $(pwd)/data:/app/data \
  --add-host=host.docker.internal:host-gateway \
  --name aura-ai \
  aura-ai
```

> 💡 **Connecting to Local Services (Ollama / ComfyUI / XTTS-v2) from Docker**:  
> Use `http://host.docker.internal:11434/v1` (Ollama), `http://host.docker.internal:8188` (ComfyUI), or `http://host.docker.internal:8020/v1/audio/speech` (Local TTS).

---

## 💻 Local Setup with Node.js (Without Docker)

### Prerequisites
- **Node.js** v20 or higher
- **npm** (or `bun`)

```bash
# 1. Install dependencies
npm ci

# 2. Copy the environment template and set AUTH_USERNAME, AUTH_PASSWORD, and SESSION_SECRET
cp .env.example .env

# 3. Start in development mode
npm run dev

# Or build and run in production mode:
npm run build
npm start
```

By default, the Express server listens on `PORT` (`9876` in `.env.example`, `Dockerfile`, and `docker-compose.yml`). Sign in with the credentials configured in `.env`.

---

## ⚙️ Environment Variables (`.env.example`)

Configure the private login before starting a fresh instance. Provider API keys remain optional because they can be entered in the in-app **Moteurs & LLM** modal:

| Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `9876` | HTTP port for the Express + Vite server |
| `AUTH_USERNAME` | — | Login username (required unless an account already exists in `data/users.json`) |
| `AUTH_PASSWORD` | — | Login password; store a strong secret in `.env` |
| `SESSION_SECRET` | generated if unset | Secret used to sign login sessions; set a stable random value |
| `AUTH_TOKEN` | `""` | Optional Bearer token for programmatic API access |
| `GEMINI_API_KEY` | `""` | Optional Google Gemini API key for server-side chat/vision/image calls |
| `DATA_DIR` | `./data` | Data directory; account data is stored in `users/` with separate state, keys, logs, images, and archives |
| `APP_URL` | `http://localhost:9876` | Optional base URL reference |

---

## 📱 Mobile PWA Installation

Aura AI includes a full Web App Manifest (`manifest.webmanifest`), adaptive icons, and mobile bottom tab navigation **without any intrusive Service Worker caching**:
- **iOS (Safari)**: Tap **Share** ⬆️ → **Add to Home Screen**.
- **Android (Chrome)**: Tap **Install App** (or use the in-app PWA install prompt).

---

## 📂 Project Architecture

```text
├── server.ts                  # Express backend: auth, isolated account storage, API proxies, archives, persistence & logs
├── index.html                 # HTML entry point & PWA/OpenGraph metadata
├── Dockerfile                 # Multi-purpose Node 20 Alpine production container
├── docker-compose.yml         # Ready-to-run Docker Compose stack with ./data volume
├── .env.example               # Environment configuration template
├── public/                    # Static assets, SVG/PNG logos, favicons, manifest.webmanifest
└── src/
    ├── App.tsx                # Core state management, server/localStorage sync, chat orchestration & resets
    ├── data/presets.ts        # Blank custom persona factory & dynamic initial memory builder
    ├── types/index.ts         # TypeScript domain models
    ├── services/
    │   ├── llmService.ts      # Multi-provider chat & multimodal vision client
    │   ├── selfieService.ts   # Portrait compiler & consistent Img2Img selfie pipeline
    │   ├── userPhotoService.ts# User ("Him") Img2Img scene generator preserving user portrait
    │   ├── outfitService.ts   # Adaptive real-life outfit engine (6h / daily / city / on-demand)
    │   ├── memoryService.ts   # Low-token prompts, emotional memory, hidden thoughts, facts & jealousy
    │   ├── archiveService.ts  # Archive list, snapshots, image preservation and restore
    │   ├── calendarService.ts # Relationship dates, event normalization and countdowns
    │   ├── imageUtils.ts      # Upper-center face & shoulders cropper for consistent Img2Img
    │   ├── contextService.ts  # City-accurate local timezone clock, live weather & news fetcher
    │   ├── speechService.ts   # Web Speech API & Local GPU TTS playback
    │   ├── safeStorage.ts     # Quota-safe localStorage wrapper with image pruning
    │   └── logger.ts          # Client/server circular trace logger
    └── components/            # UI: login, chat, archives, calendar, hidden thoughts, spicy selfies, settings, etc.
```

---

## 📄 License

Distributed under the **Apache-2.0 License**. See [`LICENSE`](./LICENSE) for details.
