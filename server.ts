import express from 'express';
import { createServer as createViteServer } from 'vite';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import net from 'net';
import dns from 'node:dns/promises';
import dotenv from 'dotenv';
import { GoogleGenAI } from '@google/genai';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';

dotenv.config();

const app = express();
app.set('trust proxy', 1);

// Body-size limits: 1MB default, 25MB strictly for image-bearing routes
const smallJsonParser = express.json({ limit: '1mb' });
const largeJsonParser = express.json({ limit: '25mb' });
const IMAGE_HEAVY_PATHS = new Set([
  '/api/state',
  '/api/upload-image',
  '/api/reset-state',
  '/api/archives',
  '/api/chat',
  '/api/nanogpt/chat',
  '/api/nanogpt/generate-image',
  '/api/openrouter/chat',
  '/api/openrouter/generate-image',
  '/api/groq/chat',
  '/api/generate-image',
]);

app.use((req, res, next) => {
  if (IMAGE_HEAVY_PATHS.has(req.path) || req.path.startsWith('/api/archives/')) {
    return largeJsonParser(req, res, next);
  }
  return smallJsonParser(req, res, next);
});

// Lightweight in-memory rate limiter for /api/*
interface RateLimitBucket {
  count: number;
  resetAt: number;
}

function createRateLimiter(windowMs: number, maxRequests: number, errorMessage: string) {
  const buckets = new Map<string, RateLimitBucket>();

  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [key, bucket] of buckets.entries()) {
      if (bucket.resetAt <= now) buckets.delete(key);
    }
  }, Math.max(windowMs, 60_000));
  if (typeof cleanupTimer.unref === 'function') cleanupTimer.unref();

  return (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const clientIp = req.ip || req.socket.remoteAddress || 'local';
    const now = Date.now();
    const existing = buckets.get(clientIp);
    if (!existing || existing.resetAt <= now) {
      buckets.set(clientIp, { count: 1, resetAt: now + windowMs });
      return next();
    }
    if (existing.count >= maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({ error: errorMessage });
    }
    existing.count += 1;
    return next();
  };
}

const generalApiLimiter = createRateLimiter(60_000, 180, 'Trop de requêtes API. Réessayez dans quelques instants.');
const authLoginLimiter = createRateLimiter(5 * 60_000, 15, 'Trop de tentatives de connexion. Patientez quelques minutes.');
const sensitiveApiLimiter = createRateLimiter(60_000, 40, 'Limite de requêtes atteinte pour cette opération. Patientez un moment.');

app.use('/api', generalApiLimiter);

// Private Account Authentication (Option A: JSON user store in data/users.json + per-user isolated folders)
const AUTH_USERNAME = (process.env.AUTH_USERNAME || '').trim();
const AUTH_PASSWORD = (process.env.AUTH_PASSWORD || '').trim();
const AUTH_TOKEN = (process.env.AUTH_TOKEN || '').trim();
const HAS_ENV_CREDENTIALS = Boolean(AUTH_USERNAME && AUTH_PASSWORD);
const SESSION_SECRET = (process.env.SESSION_SECRET || AUTH_TOKEN || AUTH_PASSWORD || '').trim() || crypto.randomBytes(32).toString('hex');
const SESSION_COOKIE_NAME = 'aura_session';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

const DATA_DIR = path.resolve(process.env.DATA_DIR || 'data');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const USERS_DIR = path.join(DATA_DIR, 'users');

// Legacy root storage paths (auto-migrated into data/users/<userId>/ on first login/setup)
const LEGACY_KEYS_FILE = path.join(DATA_DIR, 'keys.json');
const LEGACY_STATE_FILE = path.join(DATA_DIR, 'app_state.json');
const LEGACY_IMAGES_DIR = path.join(DATA_DIR, 'images');
const LEGACY_LOGS_FILE = path.join(DATA_DIR, 'app.log');
const LEGACY_LOGS_BACKUP_FILE = path.join(DATA_DIR, 'app.log.old');
const MAX_LOG_SIZE_BYTES = 500 * 1024; // 500 KB limit before rotation

interface StoredUserAccount {
  id: string;
  username: string;
  displayName: string;
  role: 'owner';
  passwordHash: string;
  createdAt: string;
}

interface UserStoragePaths {
  userDir: string;
  keysFile: string;
  stateFile: string;
  imagesDir: string;
  archivesDir: string;
  logsFile: string;
  logsBackupFile: string;
}

interface AuthenticatedUser {
  id: string;
  username: string;
  paths: UserStoragePaths;
  viaBearer: boolean;
}

function getUserStoragePaths(userId: string): UserStoragePaths {
  const safeId = path.basename(String(userId || '').trim());
  if (!safeId || safeId !== userId || !/^[a-zA-Z0-9_-]{1,64}$/.test(safeId)) {
    throw new Error('Identifiant utilisateur invalide');
  }
  const baseUsersDir = path.resolve(USERS_DIR);
  const userDir = path.resolve(baseUsersDir, safeId);
  if (!userDir.startsWith(baseUsersDir + path.sep)) {
    throw new Error('Chemin utilisateur interdit');
  }
  const imagesDir = path.join(userDir, 'images');
  if (!fs.existsSync(imagesDir)) {
    fs.mkdirSync(imagesDir, { recursive: true });
  }
  const archivesDir = path.join(userDir, 'archives');
  if (!fs.existsSync(archivesDir)) {
    fs.mkdirSync(archivesDir, { recursive: true });
  }
  return {
    userDir,
    keysFile: path.join(userDir, 'keys.json'),
    stateFile: path.join(userDir, 'app_state.json'),
    imagesDir,
    archivesDir,
    logsFile: path.join(userDir, 'app.log'),
    logsBackupFile: path.join(userDir, 'app.log.old'),
  };
}

function migrateLegacyDataToUser(paths: UserStoragePaths) {
  try {
    if (!fs.existsSync(paths.stateFile) && fs.existsSync(LEGACY_STATE_FILE)) {
      fs.copyFileSync(LEGACY_STATE_FILE, paths.stateFile);
      fs.unlinkSync(LEGACY_STATE_FILE);
    }
    if (!fs.existsSync(paths.keysFile) && fs.existsSync(LEGACY_KEYS_FILE)) {
      fs.copyFileSync(LEGACY_KEYS_FILE, paths.keysFile);
      fs.unlinkSync(LEGACY_KEYS_FILE);
    }
    if (fs.existsSync(LEGACY_IMAGES_DIR)) {
      const legacyFiles = fs.readdirSync(LEGACY_IMAGES_DIR);
      for (const file of legacyFiles) {
        const safeName = path.basename(file);
        if (!safeName || !/^[a-zA-Z0-9._-]+$/.test(safeName)) continue;
        const srcPath = path.join(LEGACY_IMAGES_DIR, safeName);
        const destPath = path.join(paths.imagesDir, safeName);
        if (fs.statSync(srcPath).isFile() && !fs.existsSync(destPath)) {
          fs.copyFileSync(srcPath, destPath);
          fs.unlinkSync(srcPath);
        }
      }
    }
    if (!fs.existsSync(paths.logsFile) && fs.existsSync(LEGACY_LOGS_FILE)) {
      fs.copyFileSync(LEGACY_LOGS_FILE, paths.logsFile);
      fs.unlinkSync(LEGACY_LOGS_FILE);
    }
    if (!fs.existsSync(paths.logsBackupFile) && fs.existsSync(LEGACY_LOGS_BACKUP_FILE)) {
      fs.copyFileSync(LEGACY_LOGS_BACKUP_FILE, paths.logsBackupFile);
      fs.unlinkSync(LEGACY_LOGS_BACKUP_FILE);
    }
  } catch (err) {
    console.warn('Migration données legacy vers utilisateur ignorée:', err);
  }
}

function loadUsers(): StoredUserAccount[] {
  try {
    if (!fs.existsSync(USERS_FILE)) return [];
    const raw = JSON.parse(fs.readFileSync(USERS_FILE, 'utf-8'));
    if (Array.isArray(raw)) return raw;
    if (raw && Array.isArray(raw.users)) return raw.users;
  } catch (err) {
    console.warn('Erreur lecture users.json:', err);
  }
  return [];
}

function saveUsersAtomic(users: StoredUserAccount[]) {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const tmpFile = `${USERS_FILE}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmpFile, JSON.stringify({ users }, null, 2), { encoding: 'utf-8', mode: 0o600 });
  fs.renameSync(tmpFile, USERS_FILE);
}

function hashPassword(password: string): string {
  const saltHex = crypto.randomBytes(16).toString('hex');
  const derivedHex = crypto.scryptSync(password, saltHex, 64).toString('hex');
  return `scrypt:${saltHex}:${derivedHex}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  if (!password || !storedHash || !storedHash.startsWith('scrypt:')) return false;
  const parts = storedHash.split(':');
  if (parts.length !== 3) return false;
  const [, saltHex, expectedHex] = parts;
  if (!saltHex || !expectedHex) return false;
  try {
    const derived = crypto.scryptSync(password, saltHex, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function sha256Buffer(input: string): Buffer {
  return crypto.createHash('sha256').update(input, 'utf8').digest();
}

function timingSafeMatch(a: string, b: string): boolean {
  if (!a || !b) return false;
  return crypto.timingSafeEqual(sha256Buffer(a), sha256Buffer(b));
}

function parseCookies(cookieHeader?: string): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!cookieHeader) return cookies;
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (key) {
      try {
        cookies[key] = decodeURIComponent(val);
      } catch {
        cookies[key] = val;
      }
    }
  }
  return cookies;
}

function createSignedSessionCookieValue(userId: string, displayName: string): string {
  const payloadObj = {
    uid: userId,
    usr: displayName,
    exp: Date.now() + SESSION_TTL_MS,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(`aura-v2:${payloadB64}`).digest('hex');
  return `${payloadB64}.${sig}`;
}

function verifySignedSessionCookie(cookieVal?: string): { uid: string; usr: string } | null {
  if (!cookieVal) return null;
  const parts = cookieVal.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, providedSig] = parts;
  if (!payloadB64 || !providedSig) return null;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(`aura-v2:${payloadB64}`).digest('hex');
  if (!timingSafeMatch(providedSig, expectedSig)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (!parsed || typeof parsed.uid !== 'string' || typeof parsed.exp !== 'number') return null;
    if (!Number.isFinite(parsed.exp) || parsed.exp < Date.now()) return null;
    if (!HAS_ENV_CREDENTIALS) {
      const users = loadUsers();
      const owner = users[0];
      if (!owner || !timingSafeMatch(owner.id, parsed.uid)) return null;
      return { uid: owner.id, usr: owner.displayName };
    }
    if (parsed.uid !== 'owner' || !timingSafeMatch(String(parsed.usr || '').toLowerCase(), AUTH_USERNAME.toLowerCase())) {
      return null;
    }
    return { uid: 'owner', usr: AUTH_USERNAME };
  } catch {
    return null;
  }
}

function resolveAuthenticatedUser(req: express.Request): AuthenticatedUser | null {
  const authHeader = req.headers.authorization;
  if (AUTH_TOKEN && authHeader && authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (timingSafeMatch(bearer, AUTH_TOKEN)) {
      const users = loadUsers();
      const ownerId = users[0]?.id || 'owner';
      const ownerName = HAS_ENV_CREDENTIALS ? AUTH_USERNAME : (users[0]?.displayName || 'Owner');
      const paths = getUserStoragePaths(ownerId);
      migrateLegacyDataToUser(paths);
      return { id: ownerId, username: ownerName, paths, viaBearer: true };
    }
  }

  const cookies = parseCookies(req.headers.cookie);
  const session = verifySignedSessionCookie(cookies[SESSION_COOKIE_NAME]);
  if (!session) return null;

  try {
    const paths = getUserStoragePaths(session.uid);
    return { id: session.uid, username: session.usr, paths, viaBearer: false };
  } catch {
    return null;
  }
}

function isRequestHttps(req: express.Request): boolean {
  const fwdProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return Boolean(req.secure || fwdProto === 'https');
}

function buildSessionCookieString(value: string, maxAgeSeconds: number, isSecure: boolean): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (isSecure) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  return parts.join('; ');
}

function isSameOriginRequest(req: express.Request): boolean {
  const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase();
  if (!rawHost) return true;
  const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  if (originHeader) {
    try {
      return new URL(originHeader).host.toLowerCase() === rawHost;
    } catch {
      return false;
    }
  }
  const refererHeader = typeof req.headers.referer === 'string' ? req.headers.referer.trim() : '';
  if (refererHeader) {
    try {
      return new URL(refererHeader).host.toLowerCase() === rawHost;
    } catch {
      return false;
    }
  }
  return Boolean(req.headers['x-requested-with']);
}

function getReqUserPaths(req: express.Request): UserStoragePaths {
  const authUser = (req as express.Request & { authUser?: AuthenticatedUser }).authUser;
  if (!authUser) {
    throw new Error('Contexte utilisateur non authentifié');
  }
  return authUser.paths;
}

app.get('/api/auth/status', (req, res) => {
  const authUser = resolveAuthenticatedUser(req);
  res.json({
    authRequired: true,
    authenticated: Boolean(authUser),
    username: authUser?.username || null,
  });
});

app.post('/api/auth/login', authLoginLimiter, (req, res) => {
  if (!isSameOriginRequest(req)) {
    return res.status(403).json({ error: 'Origine non autorisée' });
  }

  const submittedUser = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
  const submittedPassword = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!submittedUser || !submittedPassword) {
    return res.status(400).json({ error: 'Nom d’utilisateur et mot de passe requis.' });
  }

  let matchedUser: { id: string; displayName: string } | null = null;

  if (HAS_ENV_CREDENTIALS) {
    if (
      timingSafeMatch(submittedUser.toLowerCase(), AUTH_USERNAME.toLowerCase()) &&
      timingSafeMatch(submittedPassword, AUTH_PASSWORD)
    ) {
      matchedUser = { id: 'owner', displayName: AUTH_USERNAME };
    }
  } else {
    const users = loadUsers();
    const owner = users[0];
    if (!owner) {
      return res.status(403).json({ error: 'Aucun compte autorisé configuré sur ce serveur.' });
    }
    if (
      timingSafeMatch(owner.username.toLowerCase(), submittedUser.toLowerCase()) &&
      verifyPassword(submittedPassword, owner.passwordHash)
    ) {
      matchedUser = { id: owner.id, displayName: owner.displayName };
    }
  }

  if (!matchedUser) {
    return res.status(401).json({ error: 'Nom d’utilisateur ou mot de passe incorrect.' });
  }

  const paths = getUserStoragePaths(matchedUser.id);
  migrateLegacyDataToUser(paths);

  const sessionVal = createSignedSessionCookieValue(matchedUser.id, matchedUser.displayName);
  res.setHeader('Set-Cookie', buildSessionCookieString(sessionVal, Math.floor(SESSION_TTL_MS / 1000), isRequestHttps(req)));
  return res.json({ success: true, authRequired: true, username: matchedUser.displayName });
});

app.post('/api/auth/logout', (req, res) => {
  if (!isSameOriginRequest(req)) {
    return res.status(403).json({ error: 'Origine non autorisée' });
  }
  res.setHeader('Set-Cookie', buildSessionCookieString('', 0, isRequestHttps(req)));
  return res.json({ success: true });
});

app.use('/api', (req, res, next) => {
  if (req.path === '/auth/status' || req.path === '/auth/login' || req.path === '/auth/logout') {
    return next();
  }
  const authUser = resolveAuthenticatedUser(req);
  if (!authUser) {
    return res.status(401).json({ error: 'Authentification requise', authRequired: true });
  }
  if (!authUser.viaBearer && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase())) {
    if (!isSameOriginRequest(req)) {
      return res.status(403).json({ error: 'Requête cross-origin refusée' });
    }
  }
  (req as express.Request & { authUser?: AuthenticatedUser }).authUser = authUser;
  return next();
});

// SSRF Validator: blocks cloud metadata & dangerous schemes while preserving local Ollama/ComfyUI/XTTS endpoints
const BLOCKED_METADATA_HOSTS = new Set([
  '169.254.169.254',
  'metadata.google.internal',
  'metadata.goog',
  'metadata',
  'instance-data',
  '100.100.100.200',
  'fd00:ec2::254',
  '0.0.0.0',
]);

function isBlockedIpAddress(rawIp: string, disallowPrivate: boolean): boolean {
  let ip = rawIp.trim().toLowerCase();
  if (ip.startsWith('::ffff:')) {
    ip = ip.slice(7);
  }
  if (net.isIPv4(ip)) {
    const octets = ip.split('.').map(Number);
    if (octets.length !== 4 || octets.some(n => Number.isNaN(n))) return true;
    const [a, b] = octets;
    // Link-local & cloud metadata (169.254.0.0/16)
    if (a === 169 && b === 254) return true;
    // Current network / unspecified (0.0.0.0/8)
    if (a === 0) return true;
    // Alibaba Cloud metadata
    if (ip === '100.100.100.200') return true;
    // Multicast & reserved (224.0.0.0/4+)
    if (a >= 224) return true;
    if (disallowPrivate) {
      if (a === 127) return true;
      if (a === 10) return true;
      if (a === 172 && b >= 16 && b <= 31) return true;
      if (a === 192 && b === 168) return true;
      if (a === 100 && b >= 64 && b <= 127) return true;
    }
    return false;
  }
  if (net.isIPv6(ip)) {
    if (ip === '::' || ip === '0:0:0:0:0:0:0:0') return true;
    // Link-local fe80::/10
    if (/^fe[89ab]/.test(ip)) return true;
    // AWS IPv6 metadata
    if (ip === 'fd00:ec2::254') return true;
    // Multicast ff00::/8
    if (ip.startsWith('ff')) return true;
    if (disallowPrivate) {
      if (ip === '::1' || ip.startsWith('fc') || ip.startsWith('fd')) return true;
    }
    return false;
  }
  return true;
}

async function validateExternalEndpointUrl(
  rawUrl: string,
  options: { disallowPrivate?: boolean } = {}
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('URL invalide');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Protocole non autorisé (http/https uniquement)');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Identifiants intégrés dans l’URL interdits');
  }

  const hostname = parsed.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  if (!hostname) {
    throw new Error('Nom d’hôte manquant');
  }
  if (BLOCKED_METADATA_HOSTS.has(hostname)) {
    throw new Error('Adresse de métadonnées cloud bloquée (SSRF)');
  }

  const disallowPrivate = Boolean(options.disallowPrivate);
  if (disallowPrivate && (hostname === 'localhost' || hostname === 'host.docker.internal' || hostname.endsWith('.local'))) {
    throw new Error('Hôte privé ou local interdit pour cette requête');
  }

  if (net.isIP(hostname)) {
    if (isBlockedIpAddress(hostname, disallowPrivate)) {
      throw new Error('Adresse IP cible bloquée par la politique SSRF');
    }
    return parsed;
  }

  if (hostname === 'localhost' || hostname === 'host.docker.internal') {
    return parsed;
  }

  try {
    const resolved = await dns.lookup(hostname, { all: true });
    for (const entry of resolved) {
      if (isBlockedIpAddress(entry.address, disallowPrivate)) {
        throw new Error('Résolution DNS vers une adresse IP bloquée (SSRF)');
      }
    }
  } catch (err: unknown) {
    if (err instanceof Error && err.message.includes('SSRF')) {
      throw err;
    }
    // Allow hostname connection attempt to fail naturally in fetch if local alias (e.g. docker service name)
  }

  return parsed;
}

// Per-user storage helpers (strictly isolated in data/users/<userId>/)
function clearServerLogs(paths: UserStoragePaths) {
  for (const logPath of [paths.logsFile, paths.logsBackupFile]) {
    try {
      if (fs.existsSync(logPath)) {
        fs.unlinkSync(logPath);
      }
    } catch {
      // ignore
    }
  }
}

// Serve authenticated user images from isolated imagesDir (protected by /api auth middleware)
app.get('/api/images/:filename', (req, res) => {
  try {
    const userPaths = getReqUserPaths(req);
    const rawFilename = String(req.params.filename || '');
    const safeName = path.basename(rawFilename);
    if (!safeName || safeName !== rawFilename || !/^[a-zA-Z0-9._-]+$/.test(safeName)) {
      return res.status(400).json({ error: 'Nom de fichier invalide' });
    }
    const resolvedImagesDir = path.resolve(userPaths.imagesDir);
    const targetPath = path.resolve(resolvedImagesDir, safeName);
    if (!targetPath.startsWith(resolvedImagesDir + path.sep) || !fs.existsSync(targetPath)) {
      return res.status(404).json({ error: 'Image introuvable' });
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=86400');
    return res.sendFile(targetPath);
  } catch {
    return res.status(404).json({ error: 'Image introuvable' });
  }
});

// Safely delete a generated selfie image from disk (never allows deleting the active profile avatar or path traversal)
app.delete('/api/images/:filename', sensitiveApiLimiter, (req, res) => {
  try {
    const userPaths = getReqUserPaths(req);
    const rawFilename = String(req.params.filename || '');
    const safeName = path.basename(rawFilename);
    if (!safeName || safeName !== rawFilename || !/^[a-zA-Z0-9._-]+$/.test(safeName)) {
      return res.status(400).json({ error: 'Nom de fichier invalide' });
    }

    const resolvedImagesDir = path.resolve(userPaths.imagesDir);
    const targetPath = path.resolve(resolvedImagesDir, safeName);
    if (!targetPath.startsWith(resolvedImagesDir + path.sep)) {
      return res.status(403).json({ error: 'Chemin interdit' });
    }

    // Never delete the companion's active profile avatar
    if (fs.existsSync(userPaths.stateFile)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(userPaths.stateFile, 'utf-8'));
        const avatarUrl = parsed?.girlfriend?.appearance?.avatarUrl || '';
        if (avatarUrl === `/api/images/${safeName}`) {
          return res.status(400).json({ error: 'Impossible de supprimer le portrait principal du profil' });
        }
      } catch {
        // ignore state read error
      }
    }

    if (fs.existsSync(targetPath)) {
      fs.unlinkSync(targetPath);
    }

    return res.json({ success: true, deleted: safeName });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Erreur suppression image';
    return res.status(500).json({ error: msg });
  }
});

interface StoredApiKeys {
  groqApiKey?: string;
  openRouterApiKey?: string;
  geminiApiKey?: string;
  nanoGptApiKey?: string;
}

function getStoredKeys(paths: UserStoragePaths): StoredApiKeys {
  try {
    if (!fs.existsSync(paths.userDir)) {
      fs.mkdirSync(paths.userDir, { recursive: true });
    }
    if (fs.existsSync(paths.keysFile)) {
      const raw = fs.readFileSync(paths.keysFile, 'utf-8');
      return JSON.parse(raw);
    }
  } catch (err) {
    console.warn('Erreur lecture keys.json:', err);
  }
  return {};
}

function saveStoredKeys(paths: UserStoragePaths, newKeys: Partial<StoredApiKeys>): StoredApiKeys {
  try {
    if (!fs.existsSync(paths.userDir)) {
      fs.mkdirSync(paths.userDir, { recursive: true });
    }
    const current = getStoredKeys(paths);
    const updated: StoredApiKeys = { ...current };
    if (typeof newKeys.groqApiKey === 'string' && newKeys.groqApiKey.trim()) {
      updated.groqApiKey = newKeys.groqApiKey.trim();
    }
    if (typeof newKeys.openRouterApiKey === 'string' && newKeys.openRouterApiKey.trim()) {
      updated.openRouterApiKey = newKeys.openRouterApiKey.trim();
    }
    if (typeof newKeys.geminiApiKey === 'string' && newKeys.geminiApiKey.trim()) {
      updated.geminiApiKey = newKeys.geminiApiKey.trim();
    }
    if (typeof newKeys.nanoGptApiKey === 'string' && newKeys.nanoGptApiKey.trim()) {
      updated.nanoGptApiKey = newKeys.nanoGptApiKey.trim();
    }
    fs.writeFileSync(paths.keysFile, JSON.stringify(updated, null, 2), { encoding: 'utf-8', mode: 0o600 });
    return updated;
  } catch (err) {
    console.error('Erreur écriture keys.json:', err);
    throw err;
  }
}

function deleteStoredKey(paths: UserStoragePaths, provider: string): StoredApiKeys {
  const current = getStoredKeys(paths);
  const updated: StoredApiKeys = { ...current };
  if (provider === 'groq') delete updated.groqApiKey;
  else if (provider === 'openrouter') delete updated.openRouterApiKey;
  else if (provider === 'gemini') delete updated.geminiApiKey;
  else if (provider === 'nanogpt') delete updated.nanoGptApiKey;
  if (!fs.existsSync(paths.userDir)) {
    fs.mkdirSync(paths.userDir, { recursive: true });
  }
  fs.writeFileSync(paths.keysFile, JSON.stringify(updated, null, 2), { encoding: 'utf-8', mode: 0o600 });
  return updated;
}

function getKeyStatusResponse(paths: UserStoragePaths) {
  const stored = getStoredKeys(paths);
  return {
    hasGeminiKey: Boolean(stored.geminiApiKey || process.env.GEMINI_API_KEY),
    hasGroqKey: Boolean(stored.groqApiKey),
    hasOpenRouterKey: Boolean(stored.openRouterApiKey),
    hasNanoGptKey: Boolean(stored.nanoGptApiKey),
  };
}

function getGeminiClient(clientKey: string | undefined, paths: UserStoragePaths): GoogleGenAI | null {
  const stored = getStoredKeys(paths);
  const effectiveKey = (clientKey || stored.geminiApiKey || process.env.GEMINI_API_KEY || '').trim();
  if (!effectiveKey) return null;
  return new GoogleGenAI({ apiKey: effectiveKey });
}

// Keys management endpoints (NEVER expose raw keys to the client; only booleans)
app.get('/api/keys', (req, res) => {
  res.json(getKeyStatusResponse(getReqUserPaths(req)));
});

app.post('/api/keys', sensitiveApiLimiter, (req, res) => {
  try {
    const userPaths = getReqUserPaths(req);
    const { groqApiKey, openRouterApiKey, geminiApiKey, nanoGptApiKey } = req.body || {};
    saveStoredKeys(userPaths, { groqApiKey, openRouterApiKey, geminiApiKey, nanoGptApiKey });
    res.json({ success: true, ...getKeyStatusResponse(userPaths) });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Erreur sauvegarde des clés';
    res.status(500).json({ error: msg });
  }
});

app.delete('/api/keys/:provider', sensitiveApiLimiter, (req, res) => {
  try {
    const userPaths = getReqUserPaths(req);
    const provider = String(req.params.provider || '').toLowerCase();
    if (!['groq', 'openrouter', 'gemini', 'nanogpt'].includes(provider)) {
      return res.status(400).json({ error: 'Fournisseur invalide' });
    }
    deleteStoredKey(userPaths, provider);
    res.json({ success: true, ...getKeyStatusResponse(userPaths) });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Erreur suppression de clé';
    res.status(500).json({ error: msg });
  }
});

// Proxy API chat endpoint for Gemini with server key & Vision support
app.post('/api/chat', async (req, res) => {
  try {
    const userPaths = getReqUserPaths(req);
    const { systemPrompt, messages, latestMessage, userImage, model, apiKey: clientKey } = req.body;
    const activeAi = getGeminiClient(clientKey, userPaths);
    if (!activeAi) {
      return res.status(503).json({ error: 'GEMINI_API_KEY non configurée sur le serveur' });
    }

    const contents: any[] = (messages || []).map((m: { role: string; content: string }) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    }));

    // Build latest user turn with optional inline image (Multimodal Vision)
    const latestUserParts: any[] = [];
    if (userImage && typeof userImage === 'string') {
      const resolvedImage = resolveReferenceImageToDataUrl(userImage, userPaths.imagesDir);
      const match = resolvedImage.match(/^data:(image\/[a-zA-Z0-9+\-.]+);base64,(.+)$/);
      if (match) {
        latestUserParts.push({
          inlineData: {
            mimeType: match[1],
            data: match[2],
          }
        });
      }
    }
    latestUserParts.push({
      text: latestMessage || (userImage ? "Regarde cette photo que je viens de prendre pour toi !" : "")
    });

    contents.push({ role: 'user', parts: latestUserParts });

    const chosenModel = (model && model !== 'gemini-2.5-flash' && model !== 'gemini-2.5-pro') ? model : 'gemini-3.1-flash-lite';

    const response = await activeAi.models.generateContent({
      model: chosenModel,
      contents,
      config: {
        systemInstruction: systemPrompt,
        temperature: 0.85,
      }
    });

    const reply = response.text || '';
    const tokensUsed = Math.ceil(((systemPrompt?.length || 0) + reply.length + (latestMessage?.length || 0)) / 3.8);
    res.json({ text: reply, tokensUsed });
  } catch (err: unknown) {
    const errorMessage = err instanceof Error ? err.message : 'Gemini error';
    console.error('Server Gemini error:', errorMessage);
    res.status(500).json({ error: errorMessage });
  }
});

// Endpoint to check backend capabilities & env status
app.get('/api/config-status', (req, res) => {
  const stored = getStoredKeys(getReqUserPaths(req));
  res.json({
    hasGeminiKey: Boolean(stored.geminiApiKey || process.env.GEMINI_API_KEY),
    hasGroqKey: Boolean(stored.groqApiKey),
    hasOpenRouterKey: Boolean(stored.openRouterApiKey),
    hasNanoGptKey: Boolean(stored.nanoGptApiKey),
    port: PORT,
  });
});

// Endpoint to dynamically list available models for Groq, OpenRouter, Local, or Gemini (supports POST body and GET query)
async function handleModelsRequest(req: express.Request, res: express.Response) {
  const provider = String(req.body?.provider ?? req.query.provider ?? 'gemini');
  const clientKey = String(req.headers['x-api-key'] ?? req.body?.apiKey ?? req.query.apiKey ?? '');
  const endpoint = String(req.body?.endpoint ?? req.query.endpoint ?? 'http://localhost:11434');
  const type = String(req.body?.type ?? req.query.type ?? 'chat'); // 'chat' or 'image'

  const storedKeys = getStoredKeys(getReqUserPaths(req));

  try {
    if (provider === 'gemini') {
      return res.json({
        provider: 'gemini',
        isLive: true,
        models: [
          { id: 'gemini-3.1-flash-lite', name: 'Gemini 3.1 Flash Lite', tag: '⚡ Recommandé Petit Budget & Rapide', isVision: true, isDefault: true },
          { id: 'gemini-3.5-flash', name: 'Gemini 3.5 Flash', tag: 'Équilibré & Vif', isVision: true },
          { id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash', tag: 'Haute Fidélité Multimodale', isVision: true },
          { id: 'gemini-4-argon', name: 'Gemini 4 Argon', tag: 'Raisonnement & Émotions profonds', isVision: true },
        ],
      });
    }

    if (provider === 'groq') {
      const effectiveGroqKey = (clientKey || storedKeys.groqApiKey || '').trim();

      const GROQ_CATALOG_MODELS = [
        { id: 'deepseek-r1-distill-llama-70b', name: 'DeepSeek R1 Distill Llama 70B', tag: '🧠 Raisonnement R1 Profond', category: '🧠 Raisonnement & Réflexion', isVision: false, isPopular: true },
        { id: 'llama-3.3-70b-versatile', name: 'Llama 3.3 70B Versatile', tag: '⭐ Recommandé Groq (Idéal Chat)', category: '⭐ Conversation & Romance', isVision: false, isDefault: true, isPopular: true },
        { id: 'llama-3.3-70b-specdec', name: 'Llama 3.3 70B Speculative', tag: '⚡ Décodage Spéculatif Ultra-Rapide', category: '⭐ Conversation & Romance', isVision: false },
        { id: 'llama-3.1-70b-versatile', name: 'Llama 3.1 70B Versatile', tag: 'Llama 3.1 Haute Fidélité', category: '⭐ Conversation & Romance', isVision: false },
        { id: 'llama-3.1-8b-instant', name: 'Llama 3.1 8B Instant', tag: '⚡ 1200 tokens/sec Vitesse Pure', category: '⚡ Vitesse Éclair', isVision: false, isPopular: true },
        { id: 'llama-3.2-11b-vision-preview', name: 'Llama 3.2 11B Vision', tag: '👁️ Vision Multimodale Photos', category: '👁️ Vision Multimodale', isVision: true, isPopular: true },
        { id: 'llama-3.2-90b-vision-preview', name: 'Llama 3.2 90B Vision', tag: '👁️ Vision Haute Définition', category: '👁️ Vision Multimodale', isVision: true },
        { id: 'deepseek-r1-distill-qwen-32b', name: 'DeepSeek R1 Distill Qwen 32B', tag: '🧠 R1 Raisonnement 32B', category: '🧠 Raisonnement & Réflexion', isVision: false },
        { id: 'qwen-2.5-32b', name: 'Qwen 2.5 32B', tag: 'Excellence Multilingue & Nuances', category: '🌐 Qwen & Modèles Spécialisés', isVision: false, isPopular: true },
        { id: 'qwen-2.5-coder-32b', name: 'Qwen 2.5 Coder 32B', tag: 'Logique & Rigueur', category: '🌐 Qwen & Modèles Spécialisés', isVision: false },
        { id: 'llama-3.2-3b-preview', name: 'Llama 3.2 3B', tag: 'Compact Léger', category: '⚡ Vitesse Éclair', isVision: false },
        { id: 'llama-3.2-1b-preview', name: 'Llama 3.2 1B', tag: 'Micro Modèle Ultra-Rapide', category: '⚡ Vitesse Éclair', isVision: false },
        { id: 'mixtral-8x7b-32768', name: 'Mixtral 8x7B (32k)', tag: 'Grand Contexte 32k MoE', category: '🌐 Qwen & Modèles Spécialisés', isVision: false },
        { id: 'gemma2-9b-it', name: 'Google Gemma 2 9B IT', tag: 'Google Open-Weights', category: '🌐 Qwen & Modèles Spécialisés', isVision: false },
      ];

      if (!effectiveGroqKey) {
        return res.json({
          provider: 'groq',
          requiresKey: true,
          isLive: false,
          models: GROQ_CATALOG_MODELS,
        });
      }

      try {
        const groqRes = await fetch('https://api.groq.com/openai/v1/models', {
          headers: {
            Authorization: `Bearer ${effectiveGroqKey}`,
            'Content-Type': 'application/json',
          },
          signal: AbortSignal.timeout(8000),
        });

        if (groqRes.ok) {
          const groqData = await groqRes.json();
          const allGroqModels = (groqData.data || []) as Array<{ id: string; active?: boolean }>;

          // Filter out whisper, guard, audio, embeddings
          const liveChatModels = allGroqModels
            .filter(m => !m.id.includes('whisper') && !m.id.includes('guard') && !m.id.includes('embed'))
            .map(m => {
              const known = GROQ_CATALOG_MODELS.find(k => k.id === m.id);
              const isVision = m.id.includes('vision');
              return {
                id: m.id,
                name: known ? known.name : m.id,
                tag: isVision ? '👁️ Chat + Vision (Photos)' : (known ? known.tag : 'Actif sur votre compte'),
                category: isVision ? '👁️ Chat + Vision (Recommandé)' : (known ? known.category : 'Autres Modèles Actifs'),
                isVision,
                isPopular: isVision || m.id.includes('70b') || m.id.includes('r1'),
              };
            });

          // Sort Vision models first so user immediately sees Chat + Vision models
          liveChatModels.sort((a, b) => {
            if (a.isVision && !b.isVision) return -1;
            if (!a.isVision && b.isVision) return 1;
            if (a.isPopular && !b.isPopular) return -1;
            if (!a.isPopular && b.isPopular) return 1;
            return a.name.localeCompare(b.name);
          });

          const recommendedVisionModel = liveChatModels.find(m => m.isVision)?.id || 'llama-3.2-11b-vision-preview';

          return res.json({
            provider: 'groq',
            isLive: true,
            recommendedVisionModel,
            models: liveChatModels,
          });
        } else {
          const errData = await groqRes.json().catch(() => ({}));
          return res.status(groqRes.status).json({
            error: errData.error?.message || `Erreur Groq (${groqRes.status}) - Clé API invalide ou refusée`,
          });
        }
      } catch (err: unknown) {
        const errorMsg = err instanceof Error ? err.message : 'Erreur réseau';
        return res.status(502).json({
          error: `Impossible de contacter l'API Groq en direct (${errorMsg})`,
        });
      }
    }

    if (provider === 'openrouter') {
      const effectiveOpenRouterKey = (clientKey || storedKeys.openRouterApiKey || '').trim();
      const headers: Record<string, string> = {};
      if (effectiveOpenRouterKey) headers['Authorization'] = `Bearer ${effectiveOpenRouterKey}`;

      const orRes = await fetch('https://openrouter.ai/api/v1/models', {
        headers,
        signal: AbortSignal.timeout(10000),
      });

      if (!orRes.ok) {
        return res.status(orRes.status).json({ error: 'Impossible de joindre OpenRouter en direct' });
      }

      const orData = await orRes.json();
      const rawModels = (orData.data || []) as any[];

      if (type === 'image') {
        // Strict filtering: ONLY real models that actually output images (exclude openrouter/auto routers)
        const imageModels = rawModels
          .filter(m => {
            if (m.id.startsWith('openrouter/auto')) return false;
            const outMods = m.architecture?.output_modalities || [];
            const modality = m.architecture?.modality || '';
            const isTextToImage = outMods.includes('image') || 
                                  modality.includes('->image') || 
                                  modality.includes('->text+image') || 
                                  modality.split('->')[1]?.includes('image');
            const hasImageName = m.id.toLowerCase().includes('flux') ||
                                 m.id.toLowerCase().includes('diffusion') ||
                                 m.id.toLowerCase().includes('dall-e') ||
                                 m.id.toLowerCase().endsWith('-image') ||
                                 m.id.toLowerCase().includes('image-preview');
            const isPureVisionInput = modality.includes('image->text') && !isTextToImage;
            return (isTextToImage || hasImageName) && !isPureVisionInput;
          })
          .map(m => {
            const inMods = m.architecture?.input_modalities || [];
            const modality = m.architecture?.modality || '';
            const supportsFaceReference = inMods.includes('image') || modality.includes('text+image->') || modality.includes('+image->');
            const pricingTag = m.pricing?.image 
              ? `${m.pricing.image}$/img` 
              : (m.pricing?.prompt ? `${(Number(m.pricing.prompt) * 1000000).toFixed(2)}$/1M` : 'Modèle Image');
            return {
              id: m.id,
              name: m.name || m.id,
              tag: supportsFaceReference ? `📸 Face Persistante (${pricingTag})` : `🖼️ Texte->Image (${pricingTag})`,
              supportsFaceReference,
              description: m.description?.slice(0, 100) || '',
            };
          });

        // Place Nano Banana / Gemini Flash Image first, then other face-reference models
        const preferredOrder = [
          'google/gemini-2.5-flash-image',
          'google/gemini-3.1-flash-lite-image',
          'google/gemini-3.1-flash-image',
          'google/gemini-3.1-flash-image-preview',
          'openai/gpt-5-image-mini',
          'openai/gpt-5-image',
        ];
        imageModels.sort((a, b) => {
          const idxA = preferredOrder.indexOf(a.id);
          const idxB = preferredOrder.indexOf(b.id);
          if (idxA !== -1 && idxB !== -1) return idxA - idxB;
          if (idxA !== -1) return -1;
          if (idxB !== -1) return 1;
          if (a.supportsFaceReference && !b.supportsFaceReference) return -1;
          if (!a.supportsFaceReference && b.supportsFaceReference) return 1;
          return a.name.localeCompare(b.name);
        });

        return res.json({ provider: 'openrouter', type: 'image', isLive: true, models: imageModels });
      }

      // Text/Chat models (all 400+ real-time models)
      const popularModelIds = [
        'meta-llama/llama-3.3-70b-instruct',
        'meta-llama/llama-3.2-11b-vision-instruct',
        'deepseek/deepseek-chat',
        'deepseek/deepseek-r1',
        'anthropic/claude-3.5-sonnet',
        'mistralai/mistral-large-2411',
        'google/gemini-2.0-flash-001',
        'openai/gpt-4o-mini',
      ];

      const mapped = rawModels.map(m => {
        const isVision = m.architecture?.input_modalities?.includes('image') || m.id.includes('vision');
        const isPopular = popularModelIds.includes(m.id);
        let tag = '';
        if (isPopular) tag = '⭐ Populaire';
        if (isVision) tag = tag ? `${tag} • 👁️ Vision` : '👁️ Vision';

        return {
          id: m.id,
          name: m.name || m.id,
          tag,
          isVision,
          isPopular,
          contextLength: m.context_length,
        };
      });

      // Sort popular models first, then alphabetical
      mapped.sort((a, b) => {
        if (a.isPopular && !b.isPopular) return -1;
        if (!a.isPopular && b.isPopular) return 1;
        return a.name.localeCompare(b.name);
      });

      return res.json({ provider: 'openrouter', type: 'chat', isLive: true, models: mapped });
    }

    if (provider === 'nanogpt') {
      const effectiveNanoKey = (clientKey || storedKeys.nanoGptApiKey || '').trim();
      const headers: Record<string, string> = {};
      if (effectiveNanoKey) headers['Authorization'] = `Bearer ${effectiveNanoKey}`;

      const SUBSCRIPTION_IMAGE_IDS = ['qwen-image', 'z-image-turbo', 'hidream', 'chroma'];

      if (type === 'image') {
        const FALLBACK_IMAGE_MODELS = [
          {
            id: 'qwen-image',
            name: 'Qwen Image',
            tag: '💎 Abo 12$ (100/j) • 📸 Face Persistante (Img2Img)',
            supportsFaceReference: true,
            isSubscriptionIncluded: true,
          },
          {
            id: 'z-image-turbo',
            name: 'Z Image Turbo',
            tag: '💎 Abo 12$ (100/j) • ⚡ Photoréal Ultra-Rapide',
            supportsFaceReference: false,
            isSubscriptionIncluded: true,
          },
          {
            id: 'hidream',
            name: 'HiDream',
            tag: '💎 Abo 12$ (100/j) • 🎨 Haute Fidélité',
            supportsFaceReference: false,
            isSubscriptionIncluded: true,
          },
          {
            id: 'chroma',
            name: 'Chroma',
            tag: '💎 Abo 12$ (100/j) • 🔓 Artistique / Uncensored',
            supportsFaceReference: false,
            isSubscriptionIncluded: true,
          },
        ];

        try {
          const imgRes = await fetch('https://nano-gpt.com/api/v1/image-models', {
            headers,
            signal: AbortSignal.timeout(10000),
          });
          if (imgRes.ok) {
            const imgData = await imgRes.json();
            const rawImgs = (imgData.data || []) as any[];
            const mappedImgs = rawImgs.map(m => {
              const isSub = SUBSCRIPTION_IMAGE_IDS.includes(m.id) || Boolean(m.subscription?.included);
              const supportsFaceReference = Boolean(m.capabilities?.image_to_image);
              const badges: string[] = [];
              if (isSub) badges.push('💎 Abo 12$ (100/j)');
              if (supportsFaceReference) badges.push('📸 Face Persistante');
              else badges.push('🖼️ Texte→Image');
              return {
                id: m.id,
                name: m.name || m.id,
                tag: badges.join(' • '),
                supportsFaceReference,
                isSubscriptionIncluded: isSub,
                description: m.description?.slice(0, 110) || '',
              };
            });

            mappedImgs.sort((a, b) => {
              const idxA = SUBSCRIPTION_IMAGE_IDS.indexOf(a.id);
              const idxB = SUBSCRIPTION_IMAGE_IDS.indexOf(b.id);
              if (idxA !== -1 && idxB !== -1) return idxA - idxB;
              if (idxA !== -1) return -1;
              if (idxB !== -1) return 1;
              if (a.isSubscriptionIncluded && !b.isSubscriptionIncluded) return -1;
              if (!a.isSubscriptionIncluded && b.isSubscriptionIncluded) return 1;
              if (a.supportsFaceReference && !b.supportsFaceReference) return -1;
              if (!a.supportsFaceReference && b.supportsFaceReference) return 1;
              return a.name.localeCompare(b.name);
            });

            return res.json({
              provider: 'nanogpt',
              type: 'image',
              isLive: true,
              models: mappedImgs,
            });
          }
        } catch (err) {
          console.warn('NanoGPT image-models fallback:', err);
        }

        return res.json({
          provider: 'nanogpt',
          type: 'image',
          isLive: false,
          models: FALLBACK_IMAGE_MODELS,
        });
      }

      // NanoGPT Chat / Text / Vision / Tools models
      try {
        const txtRes = await fetch('https://nano-gpt.com/api/v1/models?detailed=true', {
          headers,
          signal: AbortSignal.timeout(12000),
        });
        if (!txtRes.ok) {
          return res.status(txtRes.status).json({ error: `Impossible de joindre NanoGPT (${txtRes.status})` });
        }
        const txtData = await txtRes.json();
        const rawModels = (txtData.data || []) as any[];

        const mapped = rawModels.map(m => {
          const isVision = Boolean(m.capabilities?.vision || m.architecture?.input_modalities?.includes('image'));
          const supportsTools = Boolean(m.capabilities?.tool_calling);
          const isReasoning = Boolean(m.capabilities?.reasoning);
          const isSubscriptionIncluded = Boolean(m.subscription?.included);
          const isPopular = isSubscriptionIncluded && (
            m.id.includes('deepseek') ||
            m.id.includes('qwen') ||
            m.id.includes('llama') ||
            m.id.includes('glm') ||
            m.id.includes('mistral') ||
            isVision
          );

          const tags: string[] = [];
          if (isSubscriptionIncluded) tags.push('💎 Abo 12$');
          if (isVision) tags.push('👁️ Vision');
          if (supportsTools) tags.push('🛠️ Outils');
          if (isReasoning) tags.push('🧠 Raisonnement');

          return {
            id: m.id,
            name: m.name || m.id,
            tag: tags.join(' • '),
            isVision,
            supportsTools,
            isReasoning,
            isSubscriptionIncluded,
            isPopular,
            contextLength: m.context_length,
          };
        });

        mapped.sort((a, b) => {
          if (a.isSubscriptionIncluded && !b.isSubscriptionIncluded) return -1;
          if (!a.isSubscriptionIncluded && b.isSubscriptionIncluded) return 1;
          if (a.isVision && !b.isVision) return -1;
          if (!a.isVision && b.isVision) return 1;
          if (a.isPopular && !b.isPopular) return -1;
          if (!a.isPopular && b.isPopular) return 1;
          return a.name.localeCompare(b.name);
        });

        const recommendedVisionModel = mapped.find(m => m.isSubscriptionIncluded && m.isVision)?.id ||
                                       mapped.find(m => m.isVision)?.id ||
                                       mapped[0]?.id;

        return res.json({
          provider: 'nanogpt',
          type: 'chat',
          isLive: Boolean(effectiveNanoKey) || mapped.length > 0,
          hasKey: Boolean(effectiveNanoKey),
          recommendedVisionModel,
          subscriptionCount: mapped.filter(m => m.isSubscriptionIncluded).length,
          models: mapped,
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Erreur NanoGPT';
        return res.status(502).json({ error: `Impossible de contacter l'API NanoGPT (${msg})` });
      }
    }

    if (provider === 'local') {
      const cleanUrl = endpoint.replace(/\/v1\/?$/, '');
      try {
        await validateExternalEndpointUrl(cleanUrl, { disallowPrivate: false });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'URL locale non autorisée';
        return res.status(400).json({ error: msg });
      }
      try {
        const tagRes = await fetch(`${cleanUrl}/api/tags`, {
          redirect: 'error',
          signal: AbortSignal.timeout(4000),
        });
        if (tagRes.ok) {
          const tagData = await tagRes.json();
          const models = (tagData.models || []).map((m: any) => ({
            id: m.name,
            name: m.name,
            tag: m.details?.parameter_size ? `${m.details.parameter_size}` : 'Local',
            isVision: m.name.includes('vision') || m.name.includes('llava'),
          }));
          return res.json({ provider: 'local', models });
        }
      } catch {
        // Fallback below
      }

      return res.json({
        provider: 'local',
        models: [
          { id: 'llama3.2-vision', name: 'llama3.2-vision', tag: '👁️ Vision Recommandé', isVision: true },
          { id: 'mistral', name: 'mistral:latest', tag: 'Texte Rapide', isVision: false },
          { id: 'llama3.1', name: 'llama3.1:latest', tag: 'Général', isVision: false },
        ],
      });
    }

    return res.status(400).json({ error: 'Provider non supporté' });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Erreur récupération modèles';
    res.status(500).json({ error: msg });
  }
}

app.get('/api/models', handleModelsRequest);
app.post('/api/models', handleModelsRequest);

// Proxy endpoint for Gemini native image generation
app.post('/api/generate-image', sensitiveApiLimiter, async (req, res) => {
  try {
    const userPaths = getReqUserPaths(req);
    const { prompt, aspectRatio, apiKey: clientKey, referenceImage, outfitReferenceImage, mode } = req.body;
    const activeAi = getGeminiClient(clientKey, userPaths);
    if (!activeAi) {
      return res.status(503).json({ error: 'GEMINI_API_KEY non configurée' });
    }

    const isUserPhoto = mode === 'user_photo';
    const isFaceBasePortrait = mode === 'portrait_from_face';
    const parts: any[] = [];
    const faceDataUrl = resolveReferenceImageToDataUrl(referenceImage, userPaths.imagesDir);
    const outfitDataUrl = resolveReferenceImageToDataUrl(outfitReferenceImage, userPaths.imagesDir);

    // If an authentic portrait reference image is passed (base64 or /api/images/...)
    if (faceDataUrl && faceDataUrl.startsWith('data:image/')) {
      const faceMatch = faceDataUrl.match(/^data:([^;]+);base64,(.+)$/);
      if (faceMatch && faceMatch[2]) {
        parts.push({
          inlineData: {
            mimeType: faceMatch[1] || 'image/jpeg',
            data: faceMatch[2],
          },
        });
        const outfitMatch = !isFaceBasePortrait && outfitDataUrl && outfitDataUrl.startsWith('data:image/')
          ? outfitDataUrl.match(/^data:([^;]+);base64,(.+)$/)
          : null;
        if (outfitMatch && outfitMatch[2]) {
          parts.push({
            inlineData: {
              mimeType: outfitMatch[1] || 'image/jpeg',
              data: outfitMatch[2],
            },
          });
        }
        parts.push({
          text: isFaceBasePortrait
            ? buildFaceBasePortraitPrompt(prompt)
            : buildPictureLockPrompt(prompt, {
                hasOutfitRef: Boolean(outfitMatch && outfitMatch[2]),
                isUserPhoto,
              }),
        });
      }
    }

    if (parts.length === 0) {
      parts.push({
        text: prompt || (isUserPhoto ? 'candid photorealistic smartphone portrait photograph' : 'photo portrait photograph of a beautiful French woman'),
      });
    }

    const response = await activeAi.models.generateContent({
      model: 'gemini-3.1-flash-lite-image',
      contents: {
        parts,
      },
      config: {
        imageConfig: {
          aspectRatio: aspectRatio === '1:1' ? '1:1' : aspectRatio === '3:4' ? '3:4' : '9:16',
        },
      },
    });

    let imageUrl = '';
    for (const part of response.candidates?.[0]?.content?.parts ?? []) {
      if (part.inlineData?.data) {
        const mime = part.inlineData.mimeType || 'image/jpeg';
        imageUrl = `data:${mime};base64,${part.inlineData.data}`;
        break;
      }
    }

    if (!imageUrl) {
      throw new Error('Aucune image retournée par Gemini');
    }

    const savedUrl = saveBase64ToDisk(imageUrl, userPaths.imagesDir);
    res.json({ imageUrl: savedUrl });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Erreur de génération image Gemini';
    console.warn('Server image generation warning:', msg);
    res.status(500).json({ error: msg });
  }
});

// Proxy endpoint for NanoGPT Chat Completions (OpenAI-compatible + Vision)
app.post('/api/nanogpt/chat', async (req, res) => {
  try {
    const { model, messages, temperature, max_tokens, apiKey: clientKey } = req.body;
    const userPaths = getReqUserPaths(req);
    const stored = getStoredKeys(userPaths);
    const effectiveKey = (clientKey || stored.nanoGptApiKey || '').trim();
    if (!effectiveKey) {
      return res.status(401).json({ error: 'Clé API NanoGPT manquante' });
    }

    const resolvedMessages = Array.isArray(messages)
      ? messages.map((m: any) => {
          if (!m || !Array.isArray(m.content)) return m;
          return {
            ...m,
            content: m.content.map((part: any) => {
              if (part?.type === 'image_url' && part.image_url?.url) {
                const resolved = resolveReferenceImageToDataUrl(part.image_url.url, userPaths.imagesDir);
                return resolved ? { ...part, image_url: { url: resolved } } : part;
              }
              return part;
            }),
          };
        })
      : messages;

    const ngRes = await fetch('https://nano-gpt.com/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${effectiveKey}`,
      },
      body: JSON.stringify({
        model: model || 'z-ai/glm-5.3-flash',
        messages: resolvedMessages,
        temperature: typeof temperature === 'number' ? temperature : 0.85,
        max_tokens: max_tokens || 1000,
      }),
      signal: AbortSignal.timeout(45000),
    });

    if (!ngRes.ok) {
      const errText = await ngRes.text().catch(() => '');
      return res.status(ngRes.status).json({ error: errText || `NanoGPT HTTP ${ngRes.status}` });
    }

    const data = await ngRes.json();
    const text = data.choices?.[0]?.message?.content || '';
    const tokensUsed = data.usage?.total_tokens || 0;
    res.json({ text, tokensUsed });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Erreur chat NanoGPT';
    console.error('NanoGPT chat proxy error:', msg);
    res.status(500).json({ error: msg });
  }
});

// Helper to resolve reference image from either data URL or /api/images/... on disk
function resolveReferenceImageToDataUrl(referenceImage: string | undefined, imagesDir: string): string {
  if (!referenceImage || typeof referenceImage !== 'string') return '';
  if (referenceImage.startsWith('data:image/')) {
    return referenceImage;
  }
  if (referenceImage.startsWith('/api/images/')) {
    const safeName = path.basename(referenceImage.replace('/api/images/', ''));
    const resolvedImagesDir = path.resolve(imagesDir);
    const localFile = path.resolve(resolvedImagesDir, safeName);
    if (localFile.startsWith(resolvedImagesDir + path.sep) && fs.existsSync(localFile)) {
      const ext = path.extname(safeName).toLowerCase().replace('.', '');
      const mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : ext === 'webp' ? 'image/webp' : 'image/png';
      const buf = fs.readFileSync(localFile);
      return `data:${mime};base64,${buf.toString('base64')}`;
    }
  }
  return '';
}

// Unified surgical Face Geometry + Hair Shade + Body Silhouette Identity Lock for Img2Img / Vision models
function buildPictureLockPrompt(
  safePrompt: string,
  options: { hasOutfitRef: boolean; isUserPhoto: boolean }
): string {
  const cleanScene = String(safePrompt || '').trim();
  const { hasOutfitRef, isUserPhoto } = options;

  const subjectNoun = isUserPhoto ? 'person' : 'woman';
  const possessive = isUserPhoto ? 'their' : 'her';

  const identityHeader = hasOutfitRef
    ? `Picture 1 is the EXACT official reference portrait of this specific ${subjectNoun}.`
    : `The attached reference portrait (Picture 1) shows the EXACT ${subjectNoun} whose identity and body MUST be preserved.`;

  const surgicalLock =
    `SURGICAL FACE & BODY LOCK FROM PICTURE 1: Preserve 100% faithfully from Picture 1 ${possessive} exact facial bone structure, jawline, chin shape, cheekbones, exact eye shape, eyelid fold and inter-eye spacing, eyebrow arch and thickness, nose bridge and nose tip shape, philtrum distance, lip shape and fullness, skin tone and natural freckles/marks, EXACT hair color shade and texture, neck proportions, shoulder width, chest/bust volume, waist-to-hip ratio, arm thickness, and overall body silhouette — DO NOT morph, beautify into a generic face, slim down, widen, age, or de-age.`;

  if (hasOutfitRef) {
    return (
      `${identityHeader} ${surgicalLock} IGNORE Picture 1's background and clothing. ` +
      `Picture 2 is the clothing/outfit reference (dress this EXACT ${subjectNoun} from Picture 1 in the exact outfit, garment cut, colors, pattern, and fabric shown in Picture 2; IGNORE any person's face, body, or background in Picture 2). ` +
      `Compose a natural, unretouched 35mm candid photograph clearly showing ${possessive} recognizable face and outfit. Scene: ${cleanScene}`
    );
  }

  return (
    `${identityHeader} ${surgicalLock} ` +
    `IGNORE and completely replace Picture 1's background, lighting, camera angle, and clothing, keeping ONLY the exact same person (identical face AND identical body proportions as Picture 1). ` +
    `Compose a natural, unretouched 35mm candid photograph in this new scene: ${cleanScene}`
  );
}

// Initial Portrait creation from an optional user-supplied base face photo:
// Preserves the person's core facial likeness while explicitly adapting hair style/color, eye color, skin tone, body morphology, and outfit.
function buildFaceBasePortraitPrompt(safePrompt: string): string {
  const cleanTarget = String(safePrompt || '').trim();
  return (
    `BASE FACE IDENTITY REFERENCE (Picture 1): Use the person's core facial likeness, bone structure, facial proportions, jawline, cheekbones, nose bridge/tip, and lip geometry from Picture 1 as the facial foundation so she remains clearly recognizable as the same face. ` +
    `HOWEVER, DO NOT copy Picture 1's hairstyle, hair color, eye color, skin tone, clothing, pose, lighting, or background verbatim: REPLACE and ADAPT her hairstyle, hair color, eye color, skin tone, body morphology, outfit, age feel, and setting to match EVERY detail in the target portrait specification below. ` +
    `Compose a natural, unretouched 35mm candid portrait photograph matching all specified attributes: ${cleanTarget}`
  );
}

function extractOpenRouterImageUrlServer(data: any): string {
  const msg = data?.choices?.[0]?.message;
  if (!msg) return '';
  const imgFromImages = msg.images?.[0];
  if (imgFromImages?.image_url?.url) return imgFromImages.image_url.url;
  if (imgFromImages?.url) return imgFromImages.url;
  if (typeof imgFromImages === 'string') return imgFromImages;
  if (Array.isArray(msg.content)) {
    const imgBlock = msg.content.find((c: any) => c.type === 'image_url' || c.image_url?.url || c.inline_data);
    if (imgBlock?.image_url?.url) return imgBlock.image_url.url;
    if (imgBlock?.inline_data?.data) return `data:image/jpeg;base64,${imgBlock.inline_data.data}`;
  }
  if (Array.isArray(msg.parts)) {
    const part = msg.parts.find((p: any) => p.image_url?.url || p.inline_data);
    if (part?.image_url?.url) return part.image_url.url;
    if (part?.inline_data?.data) return `data:image/jpeg;base64,${part.inline_data.data}`;
  }
  if (typeof msg.content === 'string') {
    const match = msg.content.match(/\((data:image\/[^)]+|https?:\/\/[^)]+)\)/);
    if (match && match[1]) return match[1];
    const directDataMatch = msg.content.match(/(data:image\/[a-zA-Z+]+;base64,[A-Za-z0-9+/=]+)/);
    if (directDataMatch && directDataMatch[1]) return directDataMatch[1];
  }
  return '';
}

// Proxy endpoint for Groq Chat Completions (keys stay on server)
app.post('/api/groq/chat', async (req, res) => {
  try {
    const { model, messages, temperature, max_tokens, reasoning_effort, apiKey: clientKey } = req.body || {};
    const stored = getStoredKeys(getReqUserPaths(req));
    const effectiveKey = (clientKey || stored.groqApiKey || '').trim();
    if (!effectiveKey) {
      return res.status(401).json({ error: 'Clé API Groq manquante' });
    }

    const chosenModel = model || 'llama-3.3-70b-versatile';
    const payload: Record<string, any> = {
      model: chosenModel,
      messages,
      temperature: typeof temperature === 'number' ? temperature : 0.85,
      max_tokens: max_tokens || 1000,
    };
    if (reasoning_effort) {
      payload.reasoning_effort = reasoning_effort;
    }

    const gRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${effectiveKey}`,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(45000),
    });

    if (!gRes.ok) {
      const errText = await gRes.text().catch(() => '');
      return res.status(gRes.status).json({ error: errText || `Groq HTTP ${gRes.status}` });
    }

    const data = await gRes.json();
    const text = data.choices?.[0]?.message?.content || '';
    const tokensUsed = data.usage?.total_tokens || 0;
    res.json({ text, tokensUsed });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Erreur chat Groq';
    console.error('Groq chat proxy error:', msg);
    res.status(500).json({ error: msg });
  }
});

// Proxy endpoint for OpenRouter Chat Completions (keys stay on server)
app.post('/api/openrouter/chat', async (req, res) => {
  try {
    const { model, messages, temperature, max_tokens, reasoning_effort, apiKey: clientKey } = req.body || {};
    const stored = getStoredKeys(getReqUserPaths(req));
    const effectiveKey = (clientKey || stored.openRouterApiKey || '').trim();
    if (!effectiveKey) {
      return res.status(401).json({ error: 'Clé API OpenRouter manquante' });
    }

    const chosenModel = model || 'meta-llama/llama-3.3-70b-instruct';
    const payload: Record<string, any> = {
      model: chosenModel,
      messages,
      temperature: typeof temperature === 'number' ? temperature : 0.85,
      max_tokens: max_tokens || 1000,
    };
    if (reasoning_effort) {
      payload.reasoning_effort = reasoning_effort;
    }

    const orRes = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${effectiveKey}`,
        'HTTP-Referer': String(req.headers.origin || `http://localhost:${PORT}`),
        'X-Title': 'Aura AI Companion',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(45000),
    });

    if (!orRes.ok) {
      const errText = await orRes.text().catch(() => '');
      return res.status(orRes.status).json({ error: errText || `OpenRouter HTTP ${orRes.status}` });
    }

    const data = await orRes.json();
    const text = data.choices?.[0]?.message?.content || '';
    const tokensUsed = data.usage?.total_tokens || 0;
    res.json({ text, tokensUsed });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Erreur chat OpenRouter';
    console.error('OpenRouter chat proxy error:', msg);
    res.status(500).json({ error: msg });
  }
});

// Proxy endpoint for OpenRouter Image Generation (keys stay on server)
app.post('/api/openrouter/generate-image', sensitiveApiLimiter, async (req, res) => {
  try {
    const userPaths = getReqUserPaths(req);
    const { prompt, model, apiKey: clientKey, referenceImage, outfitReferenceImage, mode } = req.body || {};
    const stored = getStoredKeys(userPaths);
    const effectiveKey = (clientKey || stored.openRouterApiKey || '').trim();
    if (!effectiveKey) {
      return res.status(401).json({ error: 'Clé API OpenRouter manquante' });
    }

    const chosenModel = (model && String(model).includes('/') && !String(model).startsWith('openrouter/auto'))
      ? String(model).trim()
      : 'google/gemini-2.5-flash-image';

    const isUserPhoto = mode === 'user_photo';
    const isFaceBasePortrait = mode === 'portrait_from_face';
    const resolvedRefDataUrl = resolveReferenceImageToDataUrl(referenceImage, userPaths.imagesDir);
    const resolvedOutfitDataUrl = resolveReferenceImageToDataUrl(outfitReferenceImage, userPaths.imagesDir);
    const userContent: any[] = [];
    if (resolvedRefDataUrl && resolvedOutfitDataUrl && !isFaceBasePortrait) {
      userContent.push({
        type: 'image_url',
        image_url: { url: resolvedRefDataUrl },
      });
      userContent.push({
        type: 'image_url',
        image_url: { url: resolvedOutfitDataUrl },
      });
      userContent.push({
        type: 'text',
        text: buildPictureLockPrompt(prompt, { hasOutfitRef: true, isUserPhoto }),
      });
    } else if (resolvedRefDataUrl) {
      userContent.push({
        type: 'image_url',
        image_url: { url: resolvedRefDataUrl },
      });
      userContent.push({
        type: 'text',
        text: isFaceBasePortrait
          ? buildFaceBasePortraitPrompt(prompt)
          : buildPictureLockPrompt(prompt, { hasOutfitRef: false, isUserPhoto }),
      });
    } else {
      const prefix = mode === 'portrait' || isFaceBasePortrait
        ? 'Generate a photorealistic candid portrait photograph'
        : isUserPhoto
        ? 'Generate a photorealistic candid smartphone photo'
        : 'Generate a photorealistic candid selfie photo';
      userContent.push({
        type: 'text',
        text: `${prefix}: ${prompt}`,
      });
    }

    const orRes = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${effectiveKey}`,
        'HTTP-Referer': String(req.headers.origin || `http://localhost:${PORT}`),
        'X-Title': 'Aura AI Image',
      },
      body: JSON.stringify({
        model: chosenModel,
        messages: [{ role: 'user', content: userContent }],
        modalities: ['image', 'text'],
      }),
      signal: AbortSignal.timeout(45000),
    });

    if (!orRes.ok) {
      const errData = await orRes.json().catch(() => ({}));
      const msg = errData?.error?.message || JSON.stringify(errData) || `HTTP ${orRes.status}`;
      return res.status(orRes.status).json({ error: msg });
    }

    const data = await orRes.json();
    const rawImageUrl = extractOpenRouterImageUrlServer(data);
    if (!rawImageUrl) {
      return res.status(502).json({ error: 'OpenRouter HTTP 200 mais aucune image dans la réponse' });
    }

    if (rawImageUrl.startsWith('http')) {
      try {
        await validateExternalEndpointUrl(rawImageUrl, { disallowPrivate: true });
        const dl = await fetch(rawImageUrl, { redirect: 'error', signal: AbortSignal.timeout(15000) });
        if (dl.ok) {
          const mime = dl.headers.get('content-type') || 'image/png';
          const buf = Buffer.from(await dl.arrayBuffer());
          const ext = mime.includes('jpeg') || mime.includes('jpg') ? 'jpg' : mime.includes('webp') ? 'webp' : 'png';
          const filename = `img_${Date.now()}_${Math.random().toString(36).substring(2, 8)}.${ext}`;
          fs.writeFileSync(path.join(userPaths.imagesDir, filename), buf);
          return res.json({ imageUrl: `/api/images/${filename}`, modelUsed: chosenModel });
        }
      } catch {
        // fallback below
      }
      return res.json({ imageUrl: rawImageUrl, modelUsed: chosenModel });
    }

    const savedUrl = saveBase64ToDisk(rawImageUrl, userPaths.imagesDir);
    return res.json({ imageUrl: savedUrl, modelUsed: chosenModel });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Erreur génération image OpenRouter';
    console.warn('OpenRouter image proxy warning:', msg);
    res.status(500).json({ error: msg });
  }
});

// Proxy endpoint for NanoGPT Image Generation (HiDream, Chroma, Z Image Turbo, Qwen Image, etc.)
app.post('/api/nanogpt/generate-image', sensitiveApiLimiter, async (req, res) => {
  try {
    const userPaths = getReqUserPaths(req);
    const { prompt, model, aspectRatio, apiKey: clientKey, referenceImage, outfitReferenceImage, referenceImages, mode } = req.body;
    const stored = getStoredKeys(userPaths);
    const effectiveKey = (clientKey || stored.nanoGptApiKey || '').trim();
    if (!effectiveKey) {
      return res.status(401).json({ error: 'Clé API NanoGPT manquante' });
    }

    const requestedModel = (model || 'z-image-turbo').trim();
    const ratio = aspectRatio || '3:4';
    const isUserPhoto = mode === 'user_photo';
    const isFaceBasePortrait = mode === 'portrait_from_face';

    const requestedSupportsImg2Img = /qwen-image|image-to-image|edit|hidream-e|kontext|seededit|gpt-image|nano-banana|gemini|flux-2|omni/i.test(requestedModel);
    // If a base face photo was explicitly provided for initial portrait generation and the selected model is txt2img-only,
    // upgrade this portrait call to qwen-image so the face photo is actually respected via Img2Img.
    const chosenModel = (isFaceBasePortrait && referenceImage && !requestedSupportsImg2Img)
      ? 'qwen-image'
      : requestedModel;

    // Format exact supported size & prompt limit per NanoGPT model
    let size = '768x1024';
    let safePrompt = String(prompt || (isUserPhoto ? 'candid photorealistic smartphone portrait photograph' : 'candid photorealistic portrait of a woman'));

    if (chosenModel.startsWith('z-image-turbo')) {
      // Z Image Turbo uses '*' separator and max_prompt_characters: 1200
      size = ratio === '1:1' ? '1024*1024' : ratio === '9:16' ? '720*1280' : '1024*1536';
      if (safePrompt.length > 1180) {
        safePrompt = safePrompt.slice(0, 1180);
      }
    } else if (chosenModel === 'hidream' || chosenModel.startsWith('hidream-i1')) {
      size = ratio === '1:1' ? '1024x1024' : ratio === '9:16' ? '768x1360' : '880x1168';
    } else {
      // qwen-image, chroma, etc.
      size = ratio === '1:1' ? '1024x1024' : ratio === '9:16' ? '576x1024' : '768x1024';
    }

    const supportsImg2Img = /qwen-image|image-to-image|edit|hidream-e|kontext|seededit|gpt-image|nano-banana|gemini|flux-2|omni/i.test(chosenModel);

    // Ordre strict des références (jusqu'à 3 images max pour Qwen-Image) :
    // Image 1 = Portrait identité officiel (Girlfriend ou User) ou Visage de base (portrait_from_face), Image 2 = Exemple de tenue à porter (optionnel)
    const orderedRefs: string[] = [];
    if (Array.isArray(referenceImages) && referenceImages.length > 0) {
      for (const item of referenceImages.slice(0, 3)) {
        const resolved = resolveReferenceImageToDataUrl(item, userPaths.imagesDir);
        if (resolved) orderedRefs.push(resolved);
      }
    } else {
      const resolvedFace = resolveReferenceImageToDataUrl(referenceImage, userPaths.imagesDir);
      const resolvedOutfit = !isFaceBasePortrait
        ? resolveReferenceImageToDataUrl(outfitReferenceImage, userPaths.imagesDir)
        : '';
      if (resolvedFace) orderedRefs.push(resolvedFace);
      if (resolvedOutfit) orderedRefs.push(resolvedOutfit);
    }

    const useReference = Boolean(supportsImg2Img && orderedRefs.length > 0);
    const hasOutfitRef = Boolean(useReference && orderedRefs.length >= 2 && !isFaceBasePortrait);
    const maxLen = chosenModel.startsWith('z-image-turbo') ? 1180 : 2900;

    const identityPrefixedPrompt = useReference
      ? (isFaceBasePortrait
          ? buildFaceBasePortraitPrompt(safePrompt)
          : buildPictureLockPrompt(safePrompt, { hasOutfitRef, isUserPhoto }))
      : safePrompt;
    const finalPrompt = identityPrefixedPrompt.slice(0, maxLen);

    // Base text-only payload (sans imageDataUrl / imageDataUrls pour permettre un fallback propre)
    const basePayload: Record<string, any> = {
      model: chosenModel,
      prompt: finalPrompt,
      size,
      n: 1,
      response_format: 'b64_json',
    };

    const tryNanoGptImageRequest = async (payload: Record<string, any>) => {
      return fetch('https://nano-gpt.com/api/v1/images/generations', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${effectiveKey}`,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(60000),
      });
    };

    let usedReferenceImage = false;
    let ngRes: Response;
    if (useReference) {
      usedReferenceImage = true;
      // Convention stricte NanoGPT Qwen-Image : 1 image -> imageDataUrl (singulier), 2-3 images -> imageDataUrls (tableau pluriel)
      const img2ImgPayload: Record<string, any> = {
        ...basePayload,
        ...(orderedRefs.length === 1
          ? { imageDataUrl: orderedRefs[0] }
          : { imageDataUrls: orderedRefs.slice(0, 3) }),
      };
      ngRes = await tryNanoGptImageRequest(img2ImgPayload);
      // Fallback cleanly to pure text-to-image (with original safePrompt) if provider rejects img2img input
      if (!ngRes.ok && (ngRes.status === 400 || ngRes.status === 422)) {
        const refErr = await ngRes.text().catch(() => '');
        console.warn(`NanoGPT Img2Img fallback to txt2img (${ngRes.status}):`, refErr);
        usedReferenceImage = false;
        ngRes = await tryNanoGptImageRequest({
          ...basePayload,
          prompt: safePrompt.slice(0, maxLen),
        });
      }
    } else {
      ngRes = await tryNanoGptImageRequest(basePayload);
    }

    if (!ngRes.ok) {
      const errData = await ngRes.text().catch(() => '');
      appendToLogFile({
        level: 'ERROR',
        category: 'IMAGE_GEN',
        message: `NanoGPT Image HTTP ${ngRes.status} (${chosenModel})`,
        details: { model: chosenModel, size, usedReferenceImage, referenceCount: orderedRefs.length, errData: errData.slice(0, 400) },
      }, userPaths);
      return res.status(ngRes.status).json({ error: errData || `NanoGPT Image HTTP ${ngRes.status}` });
    }

    const data = await ngRes.json();
    const item = data?.data?.[0];
    let rawImageUrl = '';
    if (item?.b64_json) {
      rawImageUrl = item.b64_json.startsWith('data:image/') ? item.b64_json : `data:image/png;base64,${item.b64_json}`;
    } else if (item?.url) {
      rawImageUrl = item.url;
    } else if (data?.imageDataUrl) {
      rawImageUrl = data.imageDataUrl;
    } else if (data?.url) {
      rawImageUrl = data.url;
    }

    if (!rawImageUrl) {
      return res.status(500).json({ error: 'Aucune image retournée par NanoGPT' });
    }

    // If NanoGPT returned a remote URL, validate and download locally
    if (rawImageUrl.startsWith('http')) {
      try {
        await validateExternalEndpointUrl(rawImageUrl, { disallowPrivate: true });
        const dl = await fetch(rawImageUrl, { redirect: 'error', signal: AbortSignal.timeout(15000) });
        if (dl.ok) {
          const mime = dl.headers.get('content-type') || 'image/png';
          const buf = Buffer.from(await dl.arrayBuffer());
          const ext = mime.includes('jpeg') || mime.includes('jpg') ? 'jpg' : mime.includes('webp') ? 'webp' : 'png';
          const filename = `img_${Date.now()}_${Math.random().toString(36).substring(2, 8)}.${ext}`;
          fs.writeFileSync(path.join(userPaths.imagesDir, filename), buf);
          return res.json({ imageUrl: `/api/images/${filename}`, modelUsed: chosenModel, usedReferenceImage });
        }
      } catch {
        return res.json({ imageUrl: rawImageUrl, modelUsed: chosenModel, usedReferenceImage });
      }
    }

    const savedUrl = saveBase64ToDisk(rawImageUrl, userPaths.imagesDir);
    appendToLogFile({
      level: 'INFO',
      category: 'IMAGE_GEN',
      message: `NanoGPT Image OK (${chosenModel})`,
      details: { modelUsed: chosenModel, mode: mode || 'default', size, usedReferenceImage, referenceCount: orderedRefs.length, savedUrl },
    }, userPaths);
    res.json({ imageUrl: savedUrl, modelUsed: chosenModel, usedReferenceImage });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Erreur génération image NanoGPT';
    console.warn('NanoGPT image proxy warning:', msg);
    res.status(500).json({ error: msg });
  }
});

// Compile & faithfully translate ALL French user-entered character & ambiance fields into a clean English portrait prompt
app.post('/api/compile-portrait-prompt', async (req, res) => {
  try {
    const userPaths = getReqUserPaths(req);
    const { persona, llmConfig, mode } = req.body || {};
    if (!persona) {
      return res.json({ compiledPrompt: null });
    }

    const stored = getStoredKeys(userPaths);
    const prefProvider = (llmConfig?.provider || '').trim();
    const prefModel = (llmConfig?.model || '').trim();
    const clientApiKey = (llmConfig?.apiKey || '').trim();
    const localEndpoint = (llmConfig?.localEndpoint || 'http://localhost:11434/v1').trim();

    const groqKey = (prefProvider === 'groq' && clientApiKey) ? clientApiKey : (stored.groqApiKey || '');
    const nanoKey = (prefProvider === 'nanogpt' && clientApiKey) ? clientApiKey : (stored.nanoGptApiKey || '');
    const orKey = (prefProvider === 'openrouter' && clientApiKey) ? clientApiKey : (stored.openRouterApiKey || '');

    const isUserPhotoMode = mode === 'user_photo';
    const isSelfieMode = mode === 'selfie';
    const systemInstruction = isUserPhotoMode
      ? [
          'You are an expert photorealistic candid smartphone photography prompt compiler (Qwen-Image, Z-Image-Turbo, Flux).',
          'You receive a JSON description of a user ("gender", "physicalDescription") and "scenePrompt" (written in French or English describing what the user is doing, wearing, and where they are).',
          'Translate and synthesize EVERY detail faithfully into ONE cohesive English candid photograph prompt (300 to 800 characters MAX).',
          'STRICT RULES:',
          '1. Preserve strictly the subject gender, age, hair color and texture, beard/facial hair, eye color, facial bone structure, height/build, shoulder/chest/waist body proportions, and all distinguishing traits from "physicalDescription".',
          '2. Stage the exact scene, clothing, pose, props, lighting, and location requested in "scenePrompt" (replacing any background/clothing from the reference portrait).',
          '3. Authentic 35mm candid smartphone selfie or natural lifestyle photography look, realistic skin pores, NOT 3D/CGI/anime.',
          '4. Output ONLY the raw English prompt string (no quotes, no markdown, no bullets, no French words).',
        ].join('\n')
      : isSelfieMode
      ? [
          'You are an expert photorealistic selfie photography prompt compiler (Qwen-Image, Z-Image-Turbo, Flux).',
          'You receive a JSON description of a woman, her "currentOutfitStyle", optional "explicitOutfitSelected" boolean, optional "hasOutfitReferenceImage" boolean, optional "isSpicy" boolean, optional "userExtraPrompt", and optional "girlfriendReply" (the exact message she just sent describing what she is wearing and doing right now).',
          'Translate and synthesize EVERY relevant field faithfully into ONE cohesive English candid selfie prompt (350 to 900 characters MAX).',
          'STRICT PRIORITY & COHERENCE RULES:',
          '1. Preserve strictly her exact age, ethnicity, eyeColor, exact hairColor shade and texture, skinTone, height, bodyType, bustSize, overall body silhouette/proportions, and ALL customTraits/distinguishingFeatures — explicitly include her body build/silhouette and exact hair shade in the prompt so both face and body match her reference portrait.',
          '2. VISUAL COHERENCE FIRST: If "girlfriendReply" or "userExtraPrompt" describes what she is wearing (e.g., pajamas, lingerie, bra and panties, satin slip, tank top, bathrobe, towel), her pose/camera angle (e.g., lying on stomach on bed, mirror selfie, high-angle framing, over-the-shoulder glance), her hair state, props, lighting, or setting, THAT MUST WIN OVER defaults.',
          '3. OUTFIT RULE: If "hasOutfitReferenceImage" is true, state that she is wearing the exact outfit shown in the clothing reference image (Picture 2) and DO NOT invent or inject a conflicting outfit from "currentOutfitStyle". Else if "explicitOutfitSelected" is true, visibly dress her in "currentOutfitStyle" (keep lingerie/bra-and-panties/boudoir pieces faithfully as tasteful non-explicit glamour photography when requested, never swapping them for jeans or streetwear). Otherwise, if "girlfriendReply" or "userExtraPrompt" mentions clothing, dress her ONLY in that described clothing.',
          '4. FRAMING & SPICY MODE RULE: If "isSpicy" is true, emphasize authentic private Snapchat/OnlyFans-style candid boudoir photography: bold sensual allure, sultry direct bedroom gaze or parted-lips playful expression, warm dim amber/crimson bedroom or bathroom mirror lighting, delicate lace/satin lingerie or loosened bathrobe/unbuttoned shirt framing, natural curves visible, and full or three-quarter body framing whenever the pose involves lying on bed, mirror angle, or full outfit visibility. Keep her exact "hairColor" shade and never inject contradictory outdoor hobbies.',
          '5. Keep candid 35mm realistic smartphone selfie look, natural skin pores, NOT 3D/CGI/anime. Output ONLY the raw English prompt string (no quotes, no markdown, no bullets, no French words).',
        ].join('\n')
      : [
          'You are an expert photorealistic portrait prompt translator for AI image generation (Qwen-Image, Z-Image-Turbo, Flux).',
          'You receive a JSON character sheet where users wrote free-text details in French.',
          'Translate and synthesize EVERY SINGLE field faithfully into ONE cohesive English photography prompt (400 to 920 characters MAX).',
          'STRICT RULES:',
          '1. Preserve exact age, ethnicity, eye color, hair color, hair style, skin tone, height, body silhouette, bust proportions.',
          '2. Translate and include ALL items from "customTraits" (freckles, scars, tattoos, glasses, piercings, dimples, beauty marks, nails, etc.) — drop NOTHING.',
          '3. Translate the exact "currentOutfitStyle" (every clothing item, fabric, color, cut, fit) and "mainStyle".',
          '4. Reflect "occupation", ALL "soulTraits" (passions/hobbies), and "tone"/"generalAttitude" in her facial expression, gaze, posture, subtle styling, and subtle scene clues.',
          '5. Translate and prominently integrate "userExtraPrompt" (mood, lighting, location, pose, props, camera framing). If userExtraPrompt describes a scene/pose/lighting, make it clearly visible.',
          '6. Keep total length under 920 characters. Photorealistic candid 35mm photography style, natural skin pores, NOT 3D/CGI/anime.',
          '7. Output ONLY the raw English prompt string. No quotes, no markdown, no bullet points, no French words.',
        ].join('\n');

    const userContent = JSON.stringify(persona);

    const callOpenAICompatible = async (url: string, apiKey: string, model: string, extraHeaders: Record<string, string> = {}) => {
      const r = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
          ...extraHeaders,
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: systemInstruction },
            { role: 'user', content: userContent },
          ],
          temperature: 0.25,
          max_tokens: 350,
        }),
        signal: AbortSignal.timeout(7000),
      });
      if (!r.ok) return null;
      const d = await r.json();
      const raw = (d?.choices?.[0]?.message?.content || '').trim();
      // Strip potential <think> blocks from reasoning models or wrapping quotes
      const cleaned = raw
        .replace(/<think>[\s\S]*?<\/think>/gi, '')
        .replace(/^["'`]+|["'`]+$/g, '')
        .replace(/\s+/g, ' ')
        .trim();
      return cleaned.length > 40 ? cleaned.slice(0, 950) : null;
    };

    type Candidate = { name: string; run: () => Promise<string | null> };
    const candidates: Candidate[] = [];

    if (prefProvider === 'local') {
      candidates.push({
        name: 'local',
        run: async () => {
          const targetUrl = `${localEndpoint.replace(/\/+$/, '')}/chat/completions`;
          await validateExternalEndpointUrl(targetUrl, { disallowPrivate: false });
          return callOpenAICompatible(targetUrl, 'ollama', prefModel || 'llama3.2-vision');
        },
      });
    }
    if (prefProvider === 'groq' && groqKey) {
      candidates.push({
        name: 'groq',
        run: () => callOpenAICompatible('https://api.groq.com/openai/v1/chat/completions', groqKey, prefModel || 'llama-3.3-70b-versatile'),
      });
    }
    if (prefProvider === 'nanogpt' && nanoKey) {
      candidates.push({
        name: 'nanogpt',
        run: () => callOpenAICompatible('https://nano-gpt.com/api/v1/chat/completions', nanoKey, prefModel || 'z-ai/glm-5.3-flash'),
      });
    }
    if (prefProvider === 'openrouter' && orKey) {
      candidates.push({
        name: 'openrouter',
        run: () => callOpenAICompatible('https://openrouter.ai/api/v1/chat/completions', orKey, prefModel || 'meta-llama/llama-3.3-70b-instruct'),
      });
    }

    // Automatic secondary fallbacks using any stored Cloud keys
    if (groqKey && prefProvider !== 'groq') {
      candidates.push({
        name: 'groq',
        run: () => callOpenAICompatible('https://api.groq.com/openai/v1/chat/completions', groqKey, 'llama-3.3-70b-versatile'),
      });
    }
    if (nanoKey && prefProvider !== 'nanogpt') {
      candidates.push({
        name: 'nanogpt',
        run: () => callOpenAICompatible('https://nano-gpt.com/api/v1/chat/completions', nanoKey, 'z-ai/glm-5.3-flash'),
      });
    }
    if (orKey && prefProvider !== 'openrouter') {
      candidates.push({
        name: 'openrouter',
        run: () => callOpenAICompatible('https://openrouter.ai/api/v1/chat/completions', orKey, 'meta-llama/llama-3.3-70b-instruct'),
      });
    }

    // Only try Gemini as last translator fallback if no cloud keys succeeded or if Gemini was explicitly selected with no cloud keys
    const hasCloudKeys = Boolean(groqKey || nanoKey || orKey);
    if (!hasCloudKeys) {
      const activeAi = getGeminiClient(clientApiKey, userPaths);
      if (activeAi) {
        candidates.push({
          name: 'gemini',
          run: async () => {
            const resp = await activeAi.models.generateContent({
              model: prefModel && prefModel.startsWith('gemini-') ? prefModel : 'gemini-3.1-flash-lite',
              contents: [{ role: 'user', parts: [{ text: userContent }] }],
              config: { systemInstruction, temperature: 0.25 },
            });
            const cleaned = (resp.text || '').replace(/^["'`]+|["'`]+$/g, '').replace(/\s+/g, ' ').trim();
            return cleaned.length > 40 ? cleaned.slice(0, 950) : null;
          },
        });
      }
    }

    for (const c of candidates) {
      try {
        const result = await c.run();
        if (result) {
          return res.json({ compiledPrompt: result, translatedVia: c.name });
        }
      } catch {
        // try next translator
      }
    }

    res.json({ compiledPrompt: null });
  } catch (err) {
    console.warn('Compile portrait prompt warning:', err);
    res.json({ compiledPrompt: null });
  }
});

// Suggest a realistic, context-aware daily French outfit based on persona style, occupation, city, local time, day of week, and live weather
app.post('/api/suggest-outfit', async (req, res) => {
  try {
    const userPaths = getReqUserPaths(req);
    const { persona, context, llmConfig } = req.body || {};
    if (!persona || !context) {
      return res.json({ outfit: null });
    }

    const stored = getStoredKeys(userPaths);
    const prefProvider = (llmConfig?.provider || '').trim();
    const prefModel = (llmConfig?.model || '').trim();
    const clientApiKey = (llmConfig?.apiKey || '').trim();
    const localEndpoint = (llmConfig?.localEndpoint || 'http://localhost:11434/v1').trim();

    const groqKey = (prefProvider === 'groq' && clientApiKey) ? clientApiKey : (stored.groqApiKey || '');
    const nanoKey = (prefProvider === 'nanogpt' && clientApiKey) ? clientApiKey : (stored.nanoGptApiKey || '');
    const orKey = (prefProvider === 'openrouter' && clientApiKey) ? clientApiKey : (stored.openRouterApiKey || '');

    const isSpicyOutfit = Boolean(context?.isSpicyMode);
    const todayEvents = Array.isArray(context?.todayEvents) ? context.todayEvents : [];

    const systemInstruction = [
      'Tu es une styliste personnelle experte chargée de définir la tenue RÉALISTE qu\'une femme porte en ce moment même.',
      'Tu reçois son profil complet (âge, style vestimentaire principal, métier, caractère, passions, tenue précédente) ainsi que sa ville, son heure locale exacte, le jour de la semaine, la météo, ses éventuels événements du jour et le mode (Classique ou Mode Coquin).',
      'RÈGLES STRICTES :',
      '1. Réponds UNIQUEMENT en français naturel avec UNE SEULE description courte et visuelle de sa tenue actuelle (6 à 15 mots, maximum 105 caractères).',
      '2. Respecte fidèlement son "mainStyle" (ex: Soigné & élégant, Teen look / Trendy, Négligé décontracté, Streetwear / Rock, Riche / Haute couture, Bohème chic, Vintage 90s) et son "tone".',
      isSpicyOutfit
        ? '3. PRIORITÉ ABSOLUE — MODE COQUIN & INTIME ACTIVÉ : Elle se change pour une tenue séduisante, intime et sensuelle adaptée à son "mainStyle" (ex: ensemble soutien-gorge & culotte en dentelle fine, nuisette courte en satin fendue, body en dentelle sous un déshabillé ou kimono léger, chemise blanche entrouverte sur lingerie fine). Reste réaliste, visuelle et désirable.'
        : todayEvents.length > 0
        ? `3. PRIORITÉ ÉVÉNEMENT DU JOUR (${todayEvents.map((e: any) => `${e.title}${e.outfitHint ? ` [indice: ${e.outfitHint}]` : ''}`).join(', ')}) : Adapte directement sa tenue à cet événement prévu aujourd'hui dans son calendrier tout en respectant la météo et son "mainStyle".`
        : [
            '3. Adapte la tenue à l\'HEURE LOCALE et au JOUR :',
            '   - Nuit (23h–06h) ou tout début de matinée (06h–07h30) : tenue de nuit ou d\'intérieur cosy adaptée à son style et à la température.',
            '   - Journée en semaine (isWeekend=false, 08h–18h) : tenue réaliste cohérente avec son "occupation" et son "mainStyle".',
            '   - Soirée (18h–23h) ou week-end (isWeekend=true) : tenue de détente chic, balade, café ou soirée adaptée.',
          ].join('\n'),
      isSpicyOutfit
        ? '4. Garde une cohérence avec la température intérieure/saison (ex: kimono léger ou nuisette satinée).'
        : [
            '4. Adapte strictement aux TEMPÉRATURES et à la MÉTÉO :',
            '   - Moins de 10°C ou neige : manteau chaud/doudoune/cuir doublé, maille chaude, écharpe ou bottines.',
            '   - 10°C à 16°C : veste de mi-saison (trench, blazer, perfecto, cardigan), haut manches longues ou superpositions.',
            '   - 17°C à 22°C : haut léger, chemise fluide, jean/jupe/robe midi, veste légère optionnelle.',
            '   - 23°C et plus : matières légères (robe fluide, top en lin, caraco, short/jupe).',
            '   - Si pluie/averses/bruine/orage : tenue adaptée (trench, imperméable, bottines ou tenue cocooning si chez elle).',
          ].join('\n'),
      '5. Propose une tenue différente de "previousOutfit" pour un renouvellement naturel.',
      '6. FORMAT OBLIGATOIRE : uniquement les mots de la tenue (aucun préfixe "Tenue :", aucun guillemet, aucun point final, aucune explication, aucun emoji).',
    ].join('\n');

    const userContent = JSON.stringify({ persona, context });

    const sanitizeOutfit = (rawText: string): string | null => {
      const cleaned = rawText
        .replace(/<think>[\s\S]*?<\/think>/gi, '')
        .split('\n')[0]
        .replace(/^[-•*]\s*/, '')
        .replace(/^(?:tenue\s*(?:actuelle)?|outfit)\s*:\s*/i, '')
        .replace(/^["'«`]+|["'»`.!]+$/g, '')
        .replace(/[\u{1F300}-\u{1FAFF}]/gu, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (cleaned.length < 6 || cleaned.length > 120) return null;
      return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
    };

    const callOpenAICompatible = async (url: string, apiKey: string, model: string) => {
      const r = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: systemInstruction },
            { role: 'user', content: userContent },
          ],
          temperature: 0.75,
          max_tokens: 90,
        }),
        signal: AbortSignal.timeout(4000),
      });
      if (!r.ok) return null;
      const d = await r.json();
      const raw = (d?.choices?.[0]?.message?.content || '').trim();
      return sanitizeOutfit(raw);
    };

    type Candidate = { name: string; run: () => Promise<string | null> };
    const candidates: Candidate[] = [];

    if (prefProvider === 'local') {
      candidates.push({
        name: 'local',
        run: async () => {
          const targetUrl = `${localEndpoint.replace(/\/+$/, '')}/chat/completions`;
          await validateExternalEndpointUrl(targetUrl, { disallowPrivate: false });
          return callOpenAICompatible(targetUrl, 'ollama', prefModel || 'llama3.2');
        },
      });
    }
    if (prefProvider === 'groq' && groqKey) {
      candidates.push({
        name: 'groq',
        run: () => callOpenAICompatible('https://api.groq.com/openai/v1/chat/completions', groqKey, prefModel || 'llama-3.3-70b-versatile'),
      });
    }
    if (prefProvider === 'nanogpt' && nanoKey) {
      candidates.push({
        name: 'nanogpt',
        run: () => callOpenAICompatible('https://nano-gpt.com/api/v1/chat/completions', nanoKey, prefModel || 'z-ai/glm-5.3-flash'),
      });
    }
    if (prefProvider === 'openrouter' && orKey) {
      candidates.push({
        name: 'openrouter',
        run: () => callOpenAICompatible('https://openrouter.ai/api/v1/chat/completions', orKey, prefModel || 'meta-llama/llama-3.3-70b-instruct'),
      });
    }
    if (prefProvider === 'gemini') {
      const activeAi = getGeminiClient(clientApiKey, userPaths);
      if (activeAi) {
        candidates.push({
          name: 'gemini',
          run: async () => {
            const resp = await activeAi.models.generateContent({
              model: prefModel && prefModel.startsWith('gemini-') ? prefModel : 'gemini-3.1-flash-lite',
              contents: [{ role: 'user', parts: [{ text: userContent }] }],
              config: { systemInstruction, temperature: 0.75 },
            });
            return sanitizeOutfit(resp.text || '');
          },
        });
      }
    }

    if (groqKey && prefProvider !== 'groq') {
      candidates.push({
        name: 'groq',
        run: () => callOpenAICompatible('https://api.groq.com/openai/v1/chat/completions', groqKey, 'llama-3.3-70b-versatile'),
      });
    }
    if (nanoKey && prefProvider !== 'nanogpt') {
      candidates.push({
        name: 'nanogpt',
        run: () => callOpenAICompatible('https://nano-gpt.com/api/v1/chat/completions', nanoKey, 'z-ai/glm-5.3-flash'),
      });
    }
    if (orKey && prefProvider !== 'openrouter') {
      candidates.push({
        name: 'openrouter',
        run: () => callOpenAICompatible('https://openrouter.ai/api/v1/chat/completions', orKey, 'meta-llama/llama-3.3-70b-instruct'),
      });
    }
    if (prefProvider !== 'gemini') {
      const fallbackAi = getGeminiClient(clientApiKey, userPaths);
      if (fallbackAi) {
        candidates.push({
          name: 'gemini',
          run: async () => {
            const resp = await fallbackAi.models.generateContent({
              model: 'gemini-3.1-flash-lite',
              contents: [{ role: 'user', parts: [{ text: userContent }] }],
              config: { systemInstruction, temperature: 0.75 },
            });
            return sanitizeOutfit(resp.text || '');
          },
        });
      }
    }

    for (const c of candidates) {
      try {
        const result = await c.run();
        if (result) {
          return res.json({ outfit: result, generatedVia: c.name });
        }
      } catch {
        // try next provider
      }
    }

    res.json({ outfit: null });
  } catch (err) {
    console.warn('Suggest outfit warning:', err);
    res.json({ outfit: null });
  }
});

// Shared multi-provider text LLM helper reusing the user's active provider & model
async function callConfiguredTextLLM(
  userPaths: UserStoragePaths,
  llmConfig: any,
  systemInstruction: string,
  userContent: string,
  options: { temperature?: number; maxTokens?: number; timeoutMs?: number } = {}
): Promise<{ text: string; providerUsed: string } | null> {
  const stored = getStoredKeys(userPaths);
  const prefProvider = String(llmConfig?.provider || '').trim();
  const prefModel = String(llmConfig?.model || '').trim();
  const clientApiKey = String(llmConfig?.apiKey || '').trim();
  const localEndpoint = String(llmConfig?.localEndpoint || 'http://localhost:11434/v1').trim();

  const groqKey = (prefProvider === 'groq' && clientApiKey) ? clientApiKey : (stored.groqApiKey || '');
  const nanoKey = (prefProvider === 'nanogpt' && clientApiKey) ? clientApiKey : (stored.nanoGptApiKey || '');
  const orKey = (prefProvider === 'openrouter' && clientApiKey) ? clientApiKey : (stored.openRouterApiKey || '');

  const temperature = typeof options.temperature === 'number' ? options.temperature : 0.35;
  const maxTokens = typeof options.maxTokens === 'number' ? options.maxTokens : 600;
  const timeoutMs = typeof options.timeoutMs === 'number' ? options.timeoutMs : 8000;

  const callOpenAICompatible = async (url: string, apiKey: string, model: string, label: string) => {
    const r = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: systemInstruction },
          { role: 'user', content: userContent },
        ],
        temperature,
        max_tokens: maxTokens,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!r.ok) {
      const errBody = await r.text().catch(() => '');
      console.warn(`[Memory LLM:${label}] HTTP ${r.status} (${model}): ${errBody.slice(0, 180)}`);
      return null;
    }
    const d = await r.json();
    const msg = d?.choices?.[0]?.message;
    let raw = String(msg?.content || '').trim();
    if (!raw && typeof msg?.reasoning_content === 'string') {
      raw = msg.reasoning_content.trim();
    }
    raw = raw
      .replace(/<think>[\s\S]*?<\/think>/gi, '')
      .replace(/^<think>[\s\S]*?(?=\{)/i, '')
      .trim();
    return raw || null;
  };

  type Candidate = { name: string; run: () => Promise<string | null> };
  const candidates: Candidate[] = [];

  if (prefProvider === 'local') {
    candidates.push({
      name: 'local',
      run: async () => {
        const targetUrl = `${localEndpoint.replace(/\/+$/, '')}/chat/completions`;
        await validateExternalEndpointUrl(targetUrl, { disallowPrivate: false });
        return callOpenAICompatible(targetUrl, 'ollama', prefModel || 'llama3.2', 'local');
      },
    });
  }
  if (prefProvider === 'nanogpt' && nanoKey) {
    candidates.push({
      name: 'nanogpt',
      run: () => callOpenAICompatible('https://nano-gpt.com/api/v1/chat/completions', nanoKey, prefModel || 'z-ai/glm-5.3-flash', 'nanogpt'),
    });
  }
  if (prefProvider === 'openrouter' && orKey) {
    candidates.push({
      name: 'openrouter',
      run: () => callOpenAICompatible('https://openrouter.ai/api/v1/chat/completions', orKey, prefModel || 'meta-llama/llama-3.3-70b-instruct', 'openrouter'),
    });
  }
  if (prefProvider === 'groq' && groqKey) {
    candidates.push({
      name: 'groq',
      run: () => callOpenAICompatible('https://api.groq.com/openai/v1/chat/completions', groqKey, prefModel || 'llama-3.3-70b-versatile', 'groq'),
    });
  }
  if (prefProvider === 'gemini') {
    const activeAi = getGeminiClient(clientApiKey, userPaths);
    if (activeAi) {
      candidates.push({
        name: 'gemini',
        run: async () => {
          const resp = await activeAi.models.generateContent({
            model: prefModel && prefModel.startsWith('gemini-') ? prefModel : 'gemini-3.1-flash-lite',
            contents: [{ role: 'user', parts: [{ text: userContent }] }],
            config: { systemInstruction, temperature },
          });
          return (resp.text || '').trim() || null;
        },
      });
    }
  }

  // Secondary fallbacks
  if (nanoKey && prefProvider !== 'nanogpt') {
    candidates.push({
      name: 'nanogpt',
      run: () => callOpenAICompatible('https://nano-gpt.com/api/v1/chat/completions', nanoKey, 'z-ai/glm-5.3-flash', 'nanogpt-fallback'),
    });
  }
  if (groqKey && prefProvider !== 'groq') {
    candidates.push({
      name: 'groq',
      run: () => callOpenAICompatible('https://api.groq.com/openai/v1/chat/completions', groqKey, 'llama-3.3-70b-versatile', 'groq-fallback'),
    });
  }
  if (orKey && prefProvider !== 'openrouter') {
    candidates.push({
      name: 'openrouter',
      run: () => callOpenAICompatible('https://openrouter.ai/api/v1/chat/completions', orKey, 'meta-llama/llama-3.3-70b-instruct', 'openrouter-fallback'),
    });
  }
  if (prefProvider !== 'gemini') {
    const fallbackAi = getGeminiClient(clientApiKey, userPaths);
    if (fallbackAi) {
      candidates.push({
        name: 'gemini',
        run: async () => {
          const resp = await fallbackAi.models.generateContent({
            model: 'gemini-3.1-flash-lite',
            contents: [{ role: 'user', parts: [{ text: userContent }] }],
            config: { systemInstruction, temperature },
          });
          return (resp.text || '').trim() || null;
        },
      });
    }
  }

  for (const c of candidates) {
    try {
      const text = await c.run();
      if (text) return { text, providerUsed: c.name };
    } catch (err: any) {
      console.warn(`[Memory LLM:${c.name}] exception:`, err?.message || err);
    }
  }
  return null;
}

function parseLooseJsonFromLLM(raw: string): any | null {
  if (!raw || typeof raw !== 'string') return null;
  const stripped = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/```json\s*/gi, '')
    .replace(/```\s*/g, '')
    .trim();
  const start = stripped.indexOf('{');
  const end = stripped.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  const jsonSlice = stripped.slice(start, end + 1);
  try {
    return JSON.parse(jsonSlice);
  } catch {
    try {
      const repaired = jsonSlice
        .replace(/,\s*([}\]])/g, '$1')
        .replace(/[\u0000-\u0019]+/g, ' ');
      return JSON.parse(repaired);
    } catch {
      return null;
    }
  }
}

function sanitizeExtractedCalendarEvents(rawEvents: any, maxCount: number = 6) {
  if (!Array.isArray(rawEvents)) return [];
  const VALID_CATS = new Set(['meeting', 'trip', 'date', 'birthday', 'milestone', 'secret', 'daily']);
  const out: any[] = [];
  for (const item of rawEvents) {
    if (!item || typeof item !== 'object') continue;
    const rawDate = typeof item.date === 'string' ? item.date.trim() : '';
    const m = rawDate.match(/^(\d{4}-\d{2}-\d{2})/);
    const title = typeof item.title === 'string' ? item.title.replace(/\s+/g, ' ').trim().slice(0, 80) : '';
    if (!m || title.length < 3) continue;
    const rawCat = typeof item.category === 'string' ? item.category.trim().toLowerCase() : 'date';
    const rawTime = typeof item.time === 'string' ? item.time.trim() : '';
    out.push({
      date: m[1],
      ...(rawTime && /^\d{1,2}:\d{2}$/.test(rawTime) ? { time: rawTime.padStart(5, '0') } : {}),
      title,
      category: VALID_CATS.has(rawCat) ? rawCat : 'date',
      ...(typeof item.location === 'string' && item.location.trim()
        ? { location: item.location.trim().slice(0, 50) }
        : {}),
      ...(typeof item.outfitHint === 'string' && item.outfitHint.trim()
        ? { outfitHint: item.outfitHint.trim().slice(0, 70) }
        : {}),
      source: 'ai',
    });
    if (out.length >= maxCount) break;
  }
  return out;
}

// Fast per-turn AI emotional intelligence, desire, critical facts & dated calendar evaluator
app.post('/api/memory/evaluate-turn', async (req, res) => {
  try {
    const userPaths = getReqUserPaths(req);
    const {
      girlfriendName,
      userName,
      recentMessages,
      latestUserText,
      hasImage,
      currentMemory,
      isSpicyMode,
      currentDateIso,
      currentDayOfWeek,
      upcomingCalendarEvents,
      llmConfig,
    } = req.body || {};

    if (!latestUserText && !hasImage) {
      return res.json({ evaluation: null });
    }

    const todayIso = typeof currentDateIso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(currentDateIso)
      ? currentDateIso
      : new Date().toISOString().slice(0, 10);
    const todayDay = typeof currentDayOfWeek === 'string' && currentDayOfWeek ? currentDayOfWeek : '';

    const VALID_EMOTIONS = new Set([
      'tendresse', 'amour_profond', 'joie_complicite', 'desir_coquin',
      'jalousie', 'colere', 'tristesse', 'embarras', 'honte', 'manque',
    ]);

    const systemInstruction = [
      `Tu es le moteur de psychologie humaine, d'émotions, de calendrier daté et de mémoire instantanée de ${girlfriendName || 'la compagne'}.`,
      `Date actuelle de référence : ${todayIso}${todayDay ? ` (${todayDay})` : ''}.`,
      `Analyse les derniers échanges et le NOUVEAU message de ${userName || 'l’utilisateur'} pour déterminer ce qu'elle ressent intérieurement AVANT de répondre.`,
      'Réponds STRICTEMENT avec un objet JSON valide (aucun texte autour) au format exact :',
      '{',
      '  "emotionCategory": "tendresse | amour_profond | joie_complicite | desir_coquin | jalousie | colere | tristesse | embarras | honte | manque",',
      '  "primaryEmotion": "courte phrase française de son état émotionnel précis (ex: Froissée et en colère / Profondément amoureuse et touchée / Embarrassée et rougissante / Troublée et brûlante de désir)",',
      '  "intensity": 7,',
      '  "desireLevel": 65,',
      '  "affectionDelta": 2,',
      '  "internalThought": "1 à 2 phrases intimes à la 1re personne (je) décrivant ce qu’elle pense tout bas, ses envies ou blessures réelles, ses rappels de leurs projets/dates et la direction émotionnelle à donner à sa réponse.",',
      '  "shouldActivateSpicyMode": false,',
      '  "jealousy": { "isJealous": false, "level": "none", "triggerReason": "" },',
      '  "urgentFacts": ["max 2 faits/projets/promesses importants révélés dans CE message, sinon tableau vide []"],',
      '  "calendarEvents": [{ "date": "YYYY-MM-DD", "time": "HH:MM", "title": "événement daté (max 60 car.)", "category": "meeting|trip|date|birthday|milestone|secret|daily", "location": "lieu", "outfitHint": "tenue adaptée optionnelle" }]',
      '}',
      'RÈGLES STRICTES SUR LA PALETTE ÉMOTIONNELLE HUMAINE :',
      '1. Choisis "emotionCategory" honnêtement selon ce que ressentirait une vraie femme dans ce contexte :',
      '   - "colere" : s’il est vexant, sec, injuste, l’ignore, brise une promesse ou dépasse une limite (affectionDelta négatif).',
      '   - "tristesse" : s’il la déçoit, la blesse affectivement, s’éloigne ou la rend mélancolique.',
      '   - "manque" : si l’attente ou la distance pèse, qu’elle a besoin de sa présence.',
      '   - "embarras" : s’il la taquine sur quelque chose de personnel, la prend en flagrant délit ou la met délicieusement mal à l’aise.',
      '   - "honte" : si elle regrette un mot/acte ou ressent une vraie gêne intime face à lui.',
      '   - "jalousie" : s’il évoque une autre femme, une ex, une collègue ou un moment ambigu.',
      '   - "tendresse" / "amour_profond" : s’il est doux, protecteur, vulnérable, rassurant ou lui déclare des sentiments profonds.',
      '   - "joie_complicite" : humour, rire, légèreté, connivence.',
      '   - "desir_coquin" : flirt chaud, désir physique, sensualité ou tension érotique.',
      '2. "desireLevel" (0-100) : monte rapidement (70-98) s’il exprime du désir physique ou provoque une tension sexuelle ; baisse si elle est en "colere" ou "tristesse".',
      '3. "shouldActivateSpicyMode" : passe à true uniquement si "emotionCategory" vaut "desir_coquin" (ou desireLevel >= 74) et qu’elle n’est ni en colère ni blessée.',
      '4. "urgentFacts" : capture TOUTE promesse, voyage, secret ou détail personnel évoqué dans le message.',
      `5. "calendarEvents" : UNIQUEMENT si CE message mentionne une date, échéance ou rendez-vous concret ("demain", "ce vendredi", "dans 3 semaines à Paris", "le 14 mai", "dîner ce soir 20h"), convertis la durée relative en date exacte YYYY-MM-DD par rapport à ${todayIso}. Sinon tableau vide [].`,
      '6. "jealousy.level" doit être "none", "curious", "piquante" ou "possessive".',
    ].join('\n');

    const payload = {
      currentDateIso: todayIso,
      currentDayOfWeek: todayDay,
      isSpicyMode: Boolean(isSpicyMode),
      affectionScore: currentMemory?.affectionScore ?? 50,
      previousMood: currentMemory?.currentMood || '',
      activePlans: (currentMemory?.activePlans || []).slice(-6),
      upcomingCalendarEvents: Array.isArray(upcomingCalendarEvents) ? upcomingCalendarEvents.slice(0, 6) : [],
      knownFacts: (currentMemory?.factsAboutUser || []).slice(-8),
      recentMessages: Array.isArray(recentMessages) ? recentMessages.slice(-10) : [],
      latestUserMessage: latestUserText || (hasImage ? '[A envoyé une photo personnelle]' : ''),
      hasImage: Boolean(hasImage),
    };

    const result = await callConfiguredTextLLM(userPaths, llmConfig, systemInstruction, JSON.stringify(payload), {
      temperature: 0.3,
      maxTokens: 520,
      timeoutMs: 4200,
    });

    const parsed = result ? parseLooseJsonFromLLM(result.text) : null;
    if (!parsed) {
      return res.json({ evaluation: null });
    }

    const rawCat = typeof parsed.emotionCategory === 'string' ? parsed.emotionCategory.trim().toLowerCase() : '';
    const emotionCategory = VALID_EMOTIONS.has(rawCat) ? rawCat : undefined;

    res.json({
      evaluation: {
        emotionCategory,
        primaryEmotion: typeof parsed.primaryEmotion === 'string' ? parsed.primaryEmotion.slice(0, 140) : undefined,
        intensity: typeof parsed.intensity === 'number' ? Math.max(1, Math.min(10, Math.round(parsed.intensity))) : 6,
        desireLevel: typeof parsed.desireLevel === 'number' ? Math.max(0, Math.min(100, Math.round(parsed.desireLevel))) : 40,
        affectionDelta: typeof parsed.affectionDelta === 'number' ? Math.max(-5, Math.min(6, Math.round(parsed.affectionDelta))) : 0,
        internalThought: typeof parsed.internalThought === 'string' ? parsed.internalThought.slice(0, 420) : '',
        shouldActivateSpicyMode: Boolean(parsed.shouldActivateSpicyMode),
        jealousy: parsed.jealousy && typeof parsed.jealousy === 'object' ? parsed.jealousy : null,
        urgentFacts: Array.isArray(parsed.urgentFacts)
          ? parsed.urgentFacts.filter((f: any) => typeof f === 'string' && f.trim().length > 2).slice(0, 2)
          : [],
        calendarEvents: sanitizeExtractedCalendarEvents(parsed.calendarEvents, 3),
      },
      providerUsed: result?.providerUsed,
    });
  } catch (err) {
    console.warn('Evaluate turn warning:', err);
    res.json({ evaluation: null });
  }
});

// Deep long-term AI memory consolidation + 50-message intelligent Diary summarizer
app.post('/api/memory/summarize-and-extract', async (req, res) => {
  try {
    const userPaths = getReqUserPaths(req);
    const {
      girlfriendName,
      userName,
      messages,
      currentMemory,
      generateDiary,
      currentDateIso,
      currentDayOfWeek,
      llmConfig,
    } = req.body || {};

    if (!Array.isArray(messages) || messages.length === 0) {
      return res.json({ summary: null });
    }

    const todayIso = typeof currentDateIso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(currentDateIso)
      ? currentDateIso
      : new Date().toISOString().slice(0, 10);
    const todayDay = typeof currentDayOfWeek === 'string' && currentDayOfWeek ? currentDayOfWeek : '';

    const recent50 = messages
      .slice(-50)
      .filter((m: any) => !m.isSystemDivider && !m.isError && (m.text || m.userImage || m.selfie || m.visionSummary))
      .map((m: any) => ({
        who: m.sender === 'user' ? (userName || 'Lui') : (girlfriendName || 'Moi'),
        time: m.timestamp || '',
        hasUserPhoto: Boolean(m.userImage),
        visionSummary: m.visionSummary ? String(m.visionSummary).slice(0, 220) : undefined,
        selfieSent: m.selfieDetail ? String(m.selfieDetail).slice(0, 220) : (m.selfie ? 'Selfie envoyé' : undefined),
        text: String(m.text || '').slice(0, 480),
      }));

    if (recent50.length === 0) {
      return res.json({ summary: null });
    }

    const systemInstruction = [
      `Tu es la mémoire à long terme, le calendrier relationnel daté et le journal intime authentique de ${girlfriendName || 'Claire'}.`,
      `Date actuelle de référence : ${todayIso}${todayDay ? ` (${todayDay})` : ''}.`,
      `On te donne l'historique des ${recent50.length} derniers messages (jusqu'à 50 messages, incluant les descriptions des photos/selfies échangés) ainsi que sa mémoire et son calendrier actuels.`,
      'Ton rôle est de consolider TOUTE sa mémoire réelle pour qu’elle n’oublie JAMAIS rien d’important : faits sur lui, projets/secrets, événements datés exacts, moments forts, surnoms/private jokes ET souvenirs visuels des photos échangées.',
      'Réponds STRICTEMENT avec un objet JSON valide (aucun texte autour) :',
      '{',
      '  "factsAboutUser": ["jusqu’à 24 faits précis et complets sur lui (apparence, âge/situation, ville, métier/statut, caractère, goûts, entourage, peurs, confidences) — conserve les faits existants valables ET ajoute tous les nouveaux faits trouvés dans la conversation"],',
      '  "activePlans": ["jusqu’à 12 projets, voyages, promesses, échéances ou secrets actifs (ex: Elle doit le retrouver à Paris / Il la garde comme son petit secret parisien)"],',
      '  "factsAboutUs": ["jusqu’à 12 moments marquants ou étapes de leur relation (y compris photos/selfies marquants échangés)"],',
      '  "insideJokes": ["jusqu’à 8 surnoms affectueux, blagues privées, taquineries récurrentes ou codes complices entre eux (ex: Monsieur, ma jolie, vieux rentier, petit secret, tasse de thé froide...)"],',
      '  "calendarEvents": [{ "date": "YYYY-MM-DD", "time": "HH:MM", "title": "événement daté (max 60 car.)", "category": "meeting|trip|date|birthday|milestone|secret|daily", "location": "lieu", "outfitHint": "tenue adaptée optionnelle" }],',
      generateDiary
        ? '  "diaryEntry": { "title": "Titre intime évocateur (4-8 mots)", "mood": "Humeur nuancée (2-4 mots)", "content": "Un vrai texte de journal intime à la 1re personne (je), vivant, sincère, sensible et parfois un peu coquin s’il s’est passé quelque chose de chaud, résumant en 4 à 7 phrases concrètes ce qu’ils se sont dit, promis, ressenti et les photos/selfies échangés dans ces 50 derniers messages." }'
        : '  "diaryEntry": null',
      '}',
      'RÈGLES STRICTES :',
      '- NE PERDS JAMAIS les faits ou plans importants déjà connus s’ils sont toujours valables, et ENRICHIS-LES avec tout ce qui apparaît dans "last50Messages".',
      `- RÈGLE CALENDRIER DATÉ : Convertis tout événement, voyage, rendez-vous, anniversaire ou promesse mentionné avec un délai ("dans 3 semaines à Paris", "vendredi soir", "demain", "le 14 mai") en date exacte YYYY-MM-DD par rapport à aujourd’hui (${todayIso}).`,
      '- RÈGLE INSIDE JOKES : Ne laisse PAS "insideJokes" vide si vous utilisez des surnoms ("Monsieur", "mon cœur", "ma jolie"...), des taquineries ("vieux rentier", "pas patient"...), des expressions récurrentes ou des blagues complices ! Extrais-en activement 2 à 8.',
      '- Pour le journal intime : interdiction d’écrire des phrases génériques. Cite de vrais détails, lieux, promesses, émotions, photos analysées ou selfies envoyés.',
    ].join('\n');

    const payload = {
      currentDateIso: todayIso,
      currentDayOfWeek: todayDay,
      existingMemory: {
        factsAboutUser: currentMemory?.factsAboutUser || [],
        activePlans: currentMemory?.activePlans || [],
        factsAboutUs: currentMemory?.factsAboutUs || [],
        insideJokes: currentMemory?.insideJokes || [],
        visionMemories: currentMemory?.visionMemories || [],
        calendarEvents: currentMemory?.calendarEvents || [],
        affectionScore: currentMemory?.affectionScore ?? 50,
      },
      last50Messages: recent50,
    };

    const result = await callConfiguredTextLLM(userPaths, llmConfig, systemInstruction, JSON.stringify(payload), {
      temperature: 0.4,
      maxTokens: 1800,
      timeoutMs: 25000,
    });

    const parsed = result ? parseLooseJsonFromLLM(result.text) : null;
    if (!parsed) {
      console.warn('[summarize-and-extract] LLM returned null or unparseable JSON', {
        providerUsed: result?.providerUsed || 'none',
        preview: result?.text?.slice(0, 180) || '(empty)',
      });
      return res.json({ summary: null });
    }

    const cleanArr = (arr: any, max: number): string[] | undefined => {
      if (!Array.isArray(arr)) return undefined;
      const seen = new Set<string>();
      const out: string[] = [];
      for (const item of arr) {
        if (typeof item !== 'string') continue;
        const trimmed = item.trim();
        if (trimmed.length < 2) continue;
        const key = trimmed.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(trimmed);
        if (out.length >= max) break;
      }
      return out;
    };

    const diary = parsed.diaryEntry && typeof parsed.diaryEntry === 'object' && parsed.diaryEntry.content
      ? {
          title: String(parsed.diaryEntry.title || 'Page de mon journal').trim().slice(0, 100),
          mood: String(parsed.diaryEntry.mood || 'Émue & complice').trim().slice(0, 50),
          content: String(parsed.diaryEntry.content).trim().slice(0, 1200),
        }
      : null;

    res.json({
      summary: {
        factsAboutUser: cleanArr(parsed.factsAboutUser, 24),
        activePlans: cleanArr(parsed.activePlans, 12),
        factsAboutUs: cleanArr(parsed.factsAboutUs, 12),
        insideJokes: cleanArr(parsed.insideJokes, 8),
        calendarEvents: sanitizeExtractedCalendarEvents(parsed.calendarEvents, 8),
        diaryEntry: diary,
      },
      providerUsed: result?.providerUsed,
    });
  } catch (err) {
    console.warn('Summarize and extract warning:', err);
    res.json({ summary: null });
  }
});

// Vision Memory Summarizer: describes an exchanged photo or generated girlfriend selfie concisely in 1-2 factual sentences
app.post('/api/memory/describe-vision-image', async (req, res) => {
  try {
    const userPaths = getReqUserPaths(req);
    const {
      imageUrlOrDataUrl,
      userText,
      girlfriendName,
      userName,
      llmConfig,
      subjectRole,
      scenarioContext,
    } = req.body || {};

    let resolvedDataUrl = resolveReferenceImageToDataUrl(imageUrlOrDataUrl, userPaths.imagesDir);

    // Support remote HTTPS/HTTP generated image URLs (e.g., before local persistence or Flux fallback) with SSRF guard
    if (!resolvedDataUrl && typeof imageUrlOrDataUrl === 'string' && /^https?:\/\//i.test(imageUrlOrDataUrl.trim())) {
      try {
        const validated = await validateExternalEndpointUrl(imageUrlOrDataUrl, { disallowPrivate: true });
        const imgRes = await fetch(validated.toString(), {
          redirect: 'error',
          signal: AbortSignal.timeout(10000),
        });
        if (imgRes.ok) {
          const contentType = (imgRes.headers.get('content-type') || 'image/jpeg').split(';')[0].trim().toLowerCase();
          if (contentType.startsWith('image/')) {
            const arrayBuf = await imgRes.arrayBuffer();
            if (arrayBuf.byteLength > 0 && arrayBuf.byteLength <= 8 * 1024 * 1024) {
              resolvedDataUrl = `data:${contentType};base64,${Buffer.from(arrayBuf).toString('base64')}`;
            }
          }
        }
      } catch {
        // Ignore blocked or unreachable remote image URLs safely
      }
    }

    if (!resolvedDataUrl) {
      return res.json({ visionSummary: null });
    }

    const stored = getStoredKeys(userPaths);
    const prefProvider = String(llmConfig?.provider || '').trim();
    const prefModel = String(llmConfig?.model || '').trim();
    const clientApiKey = String(llmConfig?.apiKey || '').trim();

    const nanoKey = (prefProvider === 'nanogpt' && clientApiKey) ? clientApiKey : (stored.nanoGptApiKey || '');
    const orKey = (prefProvider === 'openrouter' && clientApiKey) ? clientApiKey : (stored.openRouterApiKey || '');
    const groqKey = (prefProvider === 'groq' && clientApiKey) ? clientApiKey : (stored.groqApiKey || '');

    const isGirlfriendSelfie = subjectRole === 'girlfriend_selfie';
    const promptText = isGirlfriendSelfie
      ? [
          `Décris factuellement et précisément en français en 1 à 2 phrases (MAXIMUM 220 caractères) ce que l'on voit réellement sur ce selfie que ${girlfriendName || 'la jeune femme'} vient d'envoyer à ${userName || 'son compagnon'}.`,
          scenarioContext ? `Intention du selfie : "${String(scenarioContext).slice(0, 140)}"` : '',
          'Indique les détails visuels réels : posture et cadrage, expression/regard, coiffure, tenue ou lingerie exacte (couleurs/coupe), et décor/ambiance lumineuse. Réponds uniquement avec la description factuelle sans guillemets.',
        ].filter(Boolean).join('\n')
      : [
          `Décris factuellement en français en 1 à 2 phrases très courtes (MAXIMUM 210 caractères) le contenu visuel de cette photo envoyée par ${userName || 'lui'} à ${girlfriendName || 'sa compagne'}.`,
          userText ? `Message associé : "${String(userText).slice(0, 150)}"` : '',
          'Indique les éléments clés visibles : qui/quoi, tenue, expression, décor/lieu ou ambiance. Réponds uniquement avec la phrase descriptive sans guillemets.',
        ].filter(Boolean).join('\n');

    let summaryText = '';

    // 1. Try active OpenAI-compatible Vision provider first if configured
    if (!summaryText && prefProvider === 'nanogpt' && nanoKey) {
      try {
        const ngRes = await fetch('https://nano-gpt.com/api/v1/chat/completions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${nanoKey}` },
          body: JSON.stringify({
            model: prefModel || 'z-ai/glm-5.3-flash',
            messages: [
              {
                role: 'user',
                content: [
                  { type: 'text', text: promptText },
                  { type: 'image_url', image_url: { url: resolvedDataUrl } },
                ],
              },
            ],
            temperature: 0.2,
            max_tokens: 180,
          }),
          signal: AbortSignal.timeout(15000),
        });
        if (ngRes.ok) {
          const d = await ngRes.json();
          summaryText = String(d?.choices?.[0]?.message?.content || '')
            .replace(/<think>[\s\S]*?<\/think>/gi, '')
            .trim();
        }
      } catch {
        // fallback below
      }
    }

    if (!summaryText && prefProvider === 'openrouter' && orKey) {
      try {
        const orModel = prefModel && prefModel.includes('vision') ? prefModel : 'meta-llama/llama-3.2-11b-vision-instruct';
        const orRes = await fetch('https://openrouter.ai/api/v1/chat/completions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${orKey}` },
          body: JSON.stringify({
            model: orModel,
            messages: [
              {
                role: 'user',
                content: [
                  { type: 'text', text: promptText },
                  { type: 'image_url', image_url: { url: resolvedDataUrl } },
                ],
              },
            ],
            temperature: 0.2,
            max_tokens: 180,
          }),
          signal: AbortSignal.timeout(15000),
        });
        if (orRes.ok) {
          const d = await orRes.json();
          summaryText = String(d?.choices?.[0]?.message?.content || '').trim();
        }
      } catch {
        // fallback below
      }
    }

    // 2. Fallback to Gemini Vision (supports inlineData seamlessly)
    if (!summaryText) {
      const geminiClient = getGeminiClient(clientApiKey, userPaths);
      const match = resolvedDataUrl.match(/^data:(image\/[a-zA-Z0-9+\-.]+);base64,(.+)$/);
      if (geminiClient && match) {
        try {
          const resp = await geminiClient.models.generateContent({
            model: 'gemini-3.1-flash-lite',
            contents: [
              {
                role: 'user',
                parts: [
                  { inlineData: { mimeType: match[1], data: match[2] } },
                  { text: promptText },
                ],
              },
            ],
            config: { temperature: 0.2 },
          });
          summaryText = (resp.text || '').trim();
        } catch {
          // fallback below
        }
      }
    }

    // 3. Final fallback to Groq Vision if configured
    if (!summaryText && groqKey) {
      try {
        const gRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${groqKey}` },
          body: JSON.stringify({
            model: 'llama-3.2-11b-vision-preview',
            messages: [
              {
                role: 'user',
                content: [
                  { type: 'text', text: promptText },
                  { type: 'image_url', image_url: { url: resolvedDataUrl } },
                ],
              },
            ],
            temperature: 0.2,
            max_tokens: 180,
          }),
          signal: AbortSignal.timeout(15000),
        });
        if (gRes.ok) {
          const d = await gRes.json();
          summaryText = String(d?.choices?.[0]?.message?.content || '').trim();
        }
      } catch {
        // ignore
      }
    }

    if (!summaryText) {
      return res.json({ visionSummary: null });
    }

    const cleaned = summaryText.replace(/^["«]|["»]$/g, '').replace(/\s+/g, ' ').trim();
    const bounded = cleaned.length > 240 ? `${cleaned.slice(0, 237).trim()}…` : cleaned;
    res.json({ visionSummary: bounded });
  } catch (err) {
    console.warn('Describe vision image warning:', err);
    res.json({ visionSummary: null });
  }
});

// Meta-consolidation: compresses accumulated diary entries + previous chronicle into ONE strictly bounded master summary
app.post('/api/memory/consolidate-diary', async (req, res) => {
  try {
    const userPaths = getReqUserPaths(req);
    const {
      girlfriendName,
      userName,
      existingMasterSummary,
      entriesToDigest,
      activePlans,
      factsAboutUser,
      llmConfig,
    } = req.body || {};

    const safeEntries = Array.isArray(entriesToDigest)
      ? entriesToDigest
          .slice(0, 20)
          .filter((e: any) => e && typeof e.content === 'string' && e.content.trim().length > 0)
          .map((e: any) => ({
            date: String(e.date || '').slice(0, 40),
            mood: String(e.mood || '').slice(0, 40),
            title: String(e.title || '').slice(0, 80),
            content: String(e.content).trim().slice(0, 600),
          }))
      : [];

    if (safeEntries.length === 0 && !existingMasterSummary) {
      return res.json({ consolidated: null });
    }

    const systemInstruction = [
      `Tu es l'archiviste intime et la mémoire profonde de ${girlfriendName || 'Claire'} dans sa relation avec ${userName || 'lui'}.`,
      'Le journal intime a accumulé plusieurs pages. Pour garder une mémoire parfaite SANS jamais saturer les tokens du modèle, fusionne l’ancienne chronique (si présente) et ces pages de journal en UNE SEULE synthèse dense et fidèle.',
      'Réponds STRICTEMENT avec un objet JSON valide (aucun texte autour) :',
      '{',
      '  "masterSummary": "Synthèse chronologique riche et détaillée à la 1re personne (je), entre 800 et 2200 caractères maximum (10 à 16 phrases concrètes). Conserve tous les événements marquants, nuances émotionnelles, secrets partagés, étapes d’intimité, détails personnels, dates et promesses.",',
      '  "extractedPlans": ["jusqu’à 12 projets, voyages, échéances ou secrets toujours actifs extraits de ces pages"]',
      '}',
      'RÈGLES STRICTES :',
      '- Ne dépasse JAMAIS 2250 caractères pour "masterSummary".',
      '- Préserve absolument les projets/voyages/promesses/secrets futurs ou encore en cours.',
    ].join('\n');

    const payload = {
      existingMasterSummary: typeof existingMasterSummary === 'string' ? existingMasterSummary.slice(0, 2600) : '',
      currentActivePlans: Array.isArray(activePlans) ? activePlans.slice(-12) : [],
      knownFactsSample: Array.isArray(factsAboutUser) ? factsAboutUser.slice(-12) : [],
      entriesToDigest: safeEntries,
    };

    const result = await callConfiguredTextLLM(userPaths, llmConfig, systemInstruction, JSON.stringify(payload), {
      temperature: 0.35,
      maxTokens: 1100,
      timeoutMs: 18000,
    });

    const parsed = result ? parseLooseJsonFromLLM(result.text) : null;
    if (!parsed || typeof parsed.masterSummary !== 'string') {
      return res.json({ consolidated: null });
    }

    let masterSummary = parsed.masterSummary.trim();
    if (masterSummary.length > 2400) {
      const cut = masterSummary.slice(0, 2399);
      const lastSpace = cut.lastIndexOf(' ');
      masterSummary = `${(lastSpace > 1800 ? cut.slice(0, lastSpace) : cut).trim()}…`;
    }

    const extractedPlans = Array.isArray(parsed.extractedPlans)
      ? parsed.extractedPlans
          .filter((p: any) => typeof p === 'string' && p.trim().length > 2)
          .map((p: string) => p.trim().slice(0, 220))
          .slice(0, 12)
      : undefined;

    res.json({
      consolidated: {
        masterSummary,
        extractedPlans,
      },
      providerUsed: result?.providerUsed,
    });
  } catch (err) {
    console.warn('Consolidate diary warning:', err);
    res.json({ consolidated: null });
  }
});

const VALID_HIDDEN_CATEGORIES = new Set([
  'pokerface',
  'desir_cache',
  'fierte',
  'doute',
  'tendresse_retenue',
  'jalousie_cachee',
  'non_dit',
]);

// Dedicated deep psychological AI layer: determines unspoken hidden thoughts, pokerface contrast & subtext cue BEFORE her reply
app.post('/api/memory/analyze-hidden-thoughts', async (req, res) => {
  try {
    const userPaths = getReqUserPaths(req);
    const {
      girlfriend,
      userName,
      recentMessages,
      latestUserText,
      hasImage,
      currentMemory,
      emotionalEvaluation,
      isSpicyMode,
      chatMode,
      llmConfig,
    } = req.body || {};

    if (!latestUserText && !hasImage && (!Array.isArray(recentMessages) || recentMessages.length === 0)) {
      return res.json({ analysis: null });
    }

    const gfName = String(girlfriend?.name || 'Claire').slice(0, 60);
    const gfAge = Number(girlfriend?.age || 24);
    const gfStatus = String(girlfriend?.relationshipStatus || 'girlfriend');
    const gfTone = String(girlfriend?.speechStyle?.tone || 'affectionate');
    const gfTraits = Array.isArray(girlfriend?.soulTraits) ? girlfriend.soulTraits.join(', ') : '';
    const gfBio = String(girlfriend?.bio || '').slice(0, 320);
    const gfOccupation = String(girlfriend?.occupation || '').slice(0, 80);

    const activeHidden = Array.isArray(currentMemory?.hiddenThoughts)
      ? currentMemory.hiddenThoughts
          .filter((t: any) => t && t.status === 'hidden' && typeof t.thought === 'string')
          .slice(-6)
          .map((t: any) => ({
            id: String(t.id),
            thought: String(t.thought).slice(0, 200),
            category: String(t.category || 'non_dit'),
            intensity: Number(t.intensity || 6),
          }))
      : [];

    const systemInstruction = [
      `Tu es la psychologue intérieure et la conscience secrète profonde de ${gfName} (${gfAge} ans, statut : ${gfStatus}, métier : ${gfOccupation}).`,
      `Personnalité exacte : ton "${gfTone}", traits "${gfTraits}", bio : "${gfBio}".`,
      `Tu analyses les vrais échanges avec ${userName || 'lui'} (${chatMode === 'irl' ? 'en face à face IRL' : 'par SMS'}${isSpicyMode ? ', Mode Coquin actif' : ''}) pour comprendre ce qu'elle PENSE TOUT BAS et qu'elle choisit de GARDER POUR ELLE ou de masquer derrière un pokerface avant de lui répondre.`,
      'Réponds STRICTEMENT avec un objet JSON valide (aucun texte autour) :',
      '{',
      '  "shouldCreate": true | false,',
      '  "newThought": {',
      '    "thought": "1 à 2 phrases brutes et hyper humaines à la 1re personne (je) décrivant exactement ce qu’elle pense tout bas sans le dire tout de suite (envie inavouée, fierté/pokerface, micro-jalousie qu’elle cache, tendresse retenue, doute sincère, fantasme qu’elle n’ose pas lâcher encore).",',
      '    "category": "pokerface | desir_cache | fierte | doute | tendresse_retenue | jalousie_cachee | non_dit",',
      '    "intensity": 7,',
      '    "pokerfaceContrast": "courte phrase sur la façade qu’elle va montrer en surface dans le chat (ex: rester cool et taquine alors qu’elle fond / faire semblant de ne pas être piquée)"',
      '  } | null,',
      '  "supersededIds": ["id d’une ancienne pensée cachée devenue caduque/résolue par ce dernier message, sinon []"],',
      '  "turnSubtextDirective": "1 phrase précise de mise en scène intérieure pour orienter sa réponse juste après (soit comment garder son pokerface, soit quelle retenue montrer, soit s’il est enfin temps d’avouer ou effleurer l’une des pensées cachées existantes)."',
      '}',
      'RÈGLES D’OR DE RÉALISME PSYCHOLOGIQUE :',
      '1. QUALITÉ AVANT QUANTITÉ : Si le dernier message est banal/neutre ("coucou", "ok", "ça va", logistique sans charge émotionnelle), mets "shouldCreate": false et "newThought": null. Une vraie femme ne fabrique pas un secret à chaque phrase banale.',
      '2. FIDÉLITÉ AU PROFIL : Adapte la retenue à sa psychologie :',
      `   - Si ton "shy"/"poetic" ou statut "crush" : retient ses élans d’amour, sa gêne ou son désir naissant par pudeur.`,
      `   - Si ton "rebel"/"sassy"/"dominant" : joue souvent la fierté/pokerface (fait la détachée ou taquine alors qu’elle est touchée, piquée ou qu’elle le veut).`,
      `   - Si ton "possessive" ou contexte ambigu : garde une vigilance/jalousie silencieuse ou teste sa réaction sans tout lâcher d’un coup.`,
      `   - Si Mode Coquin ou désir élevé : peut nourrir un fantasme précis ou une envie charnelle qu’elle laisse mûrir avant de le provoquer.`,
      '3. ZÉRO DOUBLON : Ne recrée JAMAIS une pensée très proche d’une pensée déjà dans "activeHiddenThoughts".',
      '4. JAMAIS DE CLICHÉS : Parle comme de vraies pensées intimes d’une femme vivante, avec nuance, vulnérabilité, fierté ou désir réel.',
    ].join('\n');

    const payload = {
      latestUserMessage: latestUserText || (hasImage ? '[Il vient de lui envoyer une photo]' : ''),
      hasImage: Boolean(hasImage),
      emotionalEvaluation: emotionalEvaluation || null,
      affectionScore: currentMemory?.affectionScore ?? 50,
      jealousyState: currentMemory?.jealousyState || null,
      activePlans: (currentMemory?.activePlans || []).slice(-5),
      factsAboutUser: (currentMemory?.factsAboutUser || []).slice(-8),
      activeHiddenThoughts: activeHidden,
      recentMessages: Array.isArray(recentMessages) ? recentMessages.slice(-14) : [],
    };

    const result = await callConfiguredTextLLM(userPaths, llmConfig, systemInstruction, JSON.stringify(payload), {
      temperature: 0.45,
      maxTokens: 520,
      timeoutMs: 5500,
    });

    const parsed = result ? parseLooseJsonFromLLM(result.text) : null;
    if (!parsed) {
      return res.json({ analysis: null });
    }

    let sanitizedNewThought: any = null;
    if (parsed.shouldCreate && parsed.newThought && typeof parsed.newThought.thought === 'string') {
      const cleanThought = parsed.newThought.thought.replace(/\s+/g, ' ').trim().slice(0, 280);
      if (cleanThought.length >= 12) {
        const rawCat = String(parsed.newThought.category || 'non_dit').trim().toLowerCase();
        sanitizedNewThought = {
          thought: cleanThought,
          category: VALID_HIDDEN_CATEGORIES.has(rawCat) ? rawCat : 'non_dit',
          intensity: typeof parsed.newThought.intensity === 'number'
            ? Math.max(1, Math.min(10, Math.round(parsed.newThought.intensity)))
            : 6,
          pokerfaceContrast: typeof parsed.newThought.pokerfaceContrast === 'string'
            ? parsed.newThought.pokerfaceContrast.replace(/\s+/g, ' ').trim().slice(0, 140)
            : undefined,
        };
      }
    }

    const activeIdSet = new Set(activeHidden.map((t: any) => t.id));
    const supersededIds = Array.isArray(parsed.supersededIds)
      ? parsed.supersededIds.filter((id: any) => typeof id === 'string' && activeIdSet.has(id)).slice(0, 4)
      : [];

    const turnSubtextDirective = typeof parsed.turnSubtextDirective === 'string'
      ? parsed.turnSubtextDirective.replace(/\s+/g, ' ').trim().slice(0, 220)
      : '';

    return res.json({
      analysis: {
        newThought: sanitizedNewThought,
        supersededIds,
        turnSubtextDirective,
      },
      providerUsed: result?.providerUsed,
    });
  } catch (err) {
    console.warn('Analyze hidden thoughts warning:', err);
    return res.json({ analysis: null });
  }
});

// Post-reply non-blocking check: marks active hidden thoughts as revealed if she genuinely confessed them in her chat reply
app.post('/api/memory/reconcile-hidden-thoughts', async (req, res) => {
  try {
    const userPaths = getReqUserPaths(req);
    const {
      girlfriendName,
      userName,
      latestUserText,
      girlfriendReply,
      activeHiddenThoughts,
      allowPostReplyCapture,
      llmConfig,
    } = req.body || {};

    const activeList = Array.isArray(activeHiddenThoughts)
      ? activeHiddenThoughts
          .filter((t: any) => t && t.status === 'hidden' && typeof t.thought === 'string')
          .slice(-8)
          .map((t: any) => ({ id: String(t.id), thought: String(t.thought).slice(0, 200) }))
      : [];

    if (!girlfriendReply || (activeList.length === 0 && !allowPostReplyCapture)) {
      return res.json({ reconciliation: null });
    }

    const systemInstruction = [
      `Tu compares ce que ${girlfriendName || 'Claire'} vient RÉELLEMENT d'écrire à ${userName || 'lui'} avec ses pensées secrètes actives.`,
      'Réponds STRICTEMENT avec un objet JSON valide :',
      '{',
      '  "revealedIds": ["liste des IDs dans activeHiddenThoughts qu’elle vient clairement d’avouer, révéler ou exprimer explicitement dans sa réponse (sinon [])"],',
      allowPostReplyCapture
        ? '  "postReplyPokerfaceThought": { "thought": "pensée secrète née de ce qu’elle a choisi de taire dans sa réponse (ou null si elle a été 100% transparente)", "category": "pokerface | desir_cache | fierte | doute | tendresse_retenue | jalousie_cachee | non_dit", "intensity": 6 } | null'
        : '  "postReplyPokerfaceThought": null',
      '}',
      'Règle stricte : ne mets un ID dans "revealedIds" QUE si sa réponse dit/avoue véritablement le cœur de cette pensée (un simple sous-entendu ou une façade pokerface laisse la pensée "cachée").',
    ].join('\n');

    const payload = {
      userMessage: String(latestUserText || '').slice(0, 350),
      girlfriendActualReply: String(girlfriendReply || '').slice(0, 900),
      activeHiddenThoughts: activeList,
    };

    const result = await callConfiguredTextLLM(userPaths, llmConfig, systemInstruction, JSON.stringify(payload), {
      temperature: 0.2,
      maxTokens: 280,
      timeoutMs: 4500,
    });

    const parsed = result ? parseLooseJsonFromLLM(result.text) : null;
    if (!parsed) {
      return res.json({ reconciliation: null });
    }

    const validIds = new Set(activeList.map((t: any) => t.id));
    const revealedIds = Array.isArray(parsed.revealedIds)
      ? parsed.revealedIds.filter((id: any) => typeof id === 'string' && validIds.has(id)).slice(0, 4)
      : [];

    let postReplyPokerfaceThought: any = null;
    if (
      allowPostReplyCapture &&
      parsed.postReplyPokerfaceThought &&
      typeof parsed.postReplyPokerfaceThought.thought === 'string'
    ) {
      const clean = parsed.postReplyPokerfaceThought.thought.replace(/\s+/g, ' ').trim().slice(0, 260);
      if (clean.length >= 14) {
        const rawCat = String(parsed.postReplyPokerfaceThought.category || 'pokerface').trim().toLowerCase();
        postReplyPokerfaceThought = {
          thought: clean,
          category: VALID_HIDDEN_CATEGORIES.has(rawCat) ? rawCat : 'pokerface',
          intensity: typeof parsed.postReplyPokerfaceThought.intensity === 'number'
            ? Math.max(1, Math.min(10, Math.round(parsed.postReplyPokerfaceThought.intensity)))
            : 6,
        };
      }
    }

    return res.json({
      reconciliation: {
        revealedIds,
        postReplyPokerfaceThought,
      },
    });
  } catch (err) {
    console.warn('Reconcile hidden thoughts warning:', err);
    return res.json({ reconciliation: null });
  }
});

// Helper to convert base64 image strings to physical disk files in user's isolated imagesDir
function saveBase64ToDisk(base64Str: string, imagesDir: string): string {
  if (!base64Str || typeof base64Str !== 'string') return base64Str;
  if (!base64Str.startsWith('data:image/')) return base64Str;

  try {
    const match = base64Str.match(/^data:image\/([a-zA-Z0-9+\-+.]+);base64,(.+)$/);
    if (!match || !match[2]) return base64Str;

    let ext = match[1] || 'jpeg';
    if (ext === 'jpeg' || ext === 'jpg') ext = 'jpg';
    else if (ext === 'png') ext = 'png';
    else if (ext === 'webp') ext = 'webp';
    else if (ext === 'svg+xml') ext = 'svg';

    if (!fs.existsSync(imagesDir)) {
      fs.mkdirSync(imagesDir, { recursive: true });
    }
    const filename = `img_${Date.now()}_${Math.random().toString(36).substring(2, 8)}.${ext}`;
    const filePath = path.join(imagesDir, filename);
    const buffer = Buffer.from(match[2], 'base64');
    fs.writeFileSync(filePath, buffer);

    return `/api/images/${filename}`;
  } catch (err) {
    console.warn('Erreur sauvegarde base64 sur disque:', err);
    return base64Str;
  }
}

// Recursively inspects objects/arrays and saves any inline base64 images as disk files
function cleanseStateBase64(obj: any, imagesDir: string): any {
  if (obj === null || obj === undefined) return obj;

  if (typeof obj === 'string') {
    if (obj.startsWith('data:image/')) {
      return saveBase64ToDisk(obj, imagesDir);
    }
    return obj;
  }

  if (Array.isArray(obj)) {
    return obj.map(item => cleanseStateBase64(item, imagesDir));
  }

  if (typeof obj === 'object') {
    const cleansed: Record<string, any> = {};
    for (const key of Object.keys(obj)) {
      cleansed[key] = cleanseStateBase64(obj[key], imagesDir);
    }
    return cleansed;
  }

  return obj;
}

// Strip API keys before persisting or returning app_state.json
function sanitizeStateSecrets(stateObj: any): any {
  if (!stateObj || typeof stateObj !== 'object') return stateObj;
  const copy = { ...stateObj };
  if (copy.llmConfig && typeof copy.llmConfig === 'object') {
    copy.llmConfig = { ...copy.llmConfig, apiKey: '' };
  }
  if (copy.selfieConfig && typeof copy.selfieConfig === 'object') {
    copy.selfieConfig = {
      ...copy.selfieConfig,
      openRouterApiKey: '',
      nanoGptApiKey: '',
    };
  }
  return copy;
}

// City timezone & proactive Docker initiative engine
const SERVER_CITY_COORDS: Record<string, { lat: number; lon: number; timezone: string }> = {
  'Paris': { lat: 48.8566, lon: 2.3522, timezone: 'Europe/Paris' },
  'Lyon': { lat: 45.7640, lon: 4.8357, timezone: 'Europe/Paris' },
  'Marseille': { lat: 43.2965, lon: 5.3698, timezone: 'Europe/Paris' },
  'Bordeaux': { lat: 44.8378, lon: -0.5792, timezone: 'Europe/Paris' },
  'Bruxelles': { lat: 50.8503, lon: 4.3517, timezone: 'Europe/Brussels' },
  'Genève': { lat: 46.2044, lon: 6.1432, timezone: 'Europe/Zurich' },
  'Montréal': { lat: 45.5017, lon: -73.5673, timezone: 'America/Toronto' },
  'New York': { lat: 40.7128, lon: -74.0060, timezone: 'America/New_York' },
  'Tokyo': { lat: 35.6762, lon: 139.6503, timezone: 'Asia/Tokyo' },
};

function getServerCityClock(ctx: any, now: Date = new Date()) {
  const city = typeof ctx?.city === 'string' && ctx.city.trim() ? ctx.city.trim() : 'Paris';
  const meta = SERVER_CITY_COORDS[city] || SERVER_CITY_COORDS['Paris'];
  const timeZone = typeof ctx?.timezone === 'string' && ctx.timezone.includes('/') ? ctx.timezone : meta.timezone;
  try {
    const parts = new Intl.DateTimeFormat('fr-FR', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      weekday: 'long',
      hourCycle: 'h23',
    }).formatToParts(now);
    const getPart = (t: Intl.DateTimeFormatPartTypes) => parts.find(p => p.type === t)?.value || '';
    const year = getPart('year') || String(now.getFullYear());
    const monthStr = getPart('month') || String(now.getMonth() + 1).padStart(2, '0');
    const dayStr = getPart('day') || String(now.getDate()).padStart(2, '0');
    const rawHour = Number(getPart('hour'));
    const hours = Number.isFinite(rawHour) ? rawHour % 24 : now.getHours();
    const rawMin = Number(getPart('minute'));
    const minutes = Number.isFinite(rawMin) ? rawMin % 60 : now.getMinutes();
    const currentTime = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
    const timeOfDay =
      hours >= 5 && hours < 12 ? 'morning' : hours >= 12 && hours < 18 ? 'afternoon' : hours >= 18 && hours < 23 ? 'evening' : 'night';
    const dayOfWeek = (getPart('weekday') || '').toLowerCase();
    const totalMinutes = hours * 60 + minutes;
    const isNightSleepWindow = totalMinutes >= 30 && totalMinutes < 7 * 60; // 00:30 - 06:59 local time
    const isMorningWakeWindow = totalMinutes >= 7 * 60 + 25 && hours < 23; // 07:25 - 22:59
    const isSpontaneousAwakeWindow = hours >= 8 && hours < 23; // 08:00 - 22:59

    return {
      city,
      timezone: timeZone,
      hours,
      minutes,
      currentTime,
      timeOfDay,
      localDateKey: `${year}-${monthStr}-${dayStr}`,
      dayOfWeek,
      isNightSleepWindow,
      isMorningWakeWindow,
      isSpontaneousAwakeWindow,
    };
  } catch {
    const hours = now.getHours();
    const minutes = now.getMinutes();
    const totalMinutes = hours * 60 + minutes;
    return {
      city,
      timezone: timeZone,
      hours,
      minutes,
      currentTime: `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`,
      timeOfDay: hours >= 5 && hours < 12 ? 'morning' : hours >= 12 && hours < 18 ? 'afternoon' : hours >= 18 && hours < 23 ? 'evening' : 'night',
      localDateKey: now.toISOString().slice(0, 10),
      dayOfWeek: '',
      isNightSleepWindow: totalMinutes >= 30 && totalMinutes < 7 * 60,
      isMorningWakeWindow: totalMinutes >= 7 * 60 + 25 && hours < 23,
      isSpontaneousAwakeWindow: hours >= 8 && hours < 23,
    };
  }
}

function getLastRealChatMessage(messages: any[]): any | null {
  if (!Array.isArray(messages)) return null;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m && !m.isSystemDivider && !m.isError) return m;
  }
  return null;
}

function writeUserStateAtomic(stateFile: string, stateObj: any) {
  const tmpFile = `${stateFile}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmpFile, JSON.stringify(stateObj, null, 2), { encoding: 'utf-8', mode: 0o600 });
  fs.renameSync(tmpFile, stateFile);
}

const proactiveInFlightUsers = new Set<string>();

async function runProactiveCheckForUser(
  userId: string,
  userPaths: UserStoragePaths,
  options: { manualTrigger?: boolean } = {}
): Promise<{
  sent: boolean;
  reason?: string;
  message?: any;
  cityStatus?: ReturnType<typeof getServerCityClock>;
}> {
  if (!fs.existsSync(userPaths.stateFile)) {
    return { sent: false, reason: 'no_state' };
  }
  if (proactiveInFlightUsers.has(userId)) {
    return { sent: false, reason: 'in_flight' };
  }

  proactiveInFlightUsers.add(userId);
  try {
    const raw = fs.readFileSync(userPaths.stateFile, 'utf-8');
    const state = sanitizeStateSecrets(JSON.parse(raw));
    const gf = state?.girlfriend;
    const userObj = state?.user || { name: 'toi', nickname: 'mon cœur' };
    const ctx = state?.context || { city: 'Paris', enableAutonomousBehavior: true };
    const clock = getServerCityClock(ctx);

    if (!gf || !gf.name || gf.name === 'Nouvelle Compagne') {
      return { sent: false, reason: 'onboarding_incomplete', cityStatus: clock };
    }

    if (!options.manualTrigger && ctx.enableAutonomousBehavior === false) {
      return { sent: false, reason: 'disabled', cityStatus: clock };
    }

    const messages: any[] = Array.isArray(state.messages) ? state.messages : [];
    const realMsgs = messages.filter((m: any) => m && !m.isSystemDivider && !m.isError);
    if (realMsgs.length === 0) {
      return { sent: false, reason: 'no_messages', cityStatus: clock };
    }

    const lastReal = realMsgs[realMsgs.length - 1];
    const proactiveMeta = state.proactiveMeta && typeof state.proactiveMeta === 'object' ? state.proactiveMeta : {};

    // STRICT GUARDRAIL: "1 message et 1 SEUL" — never send another proactive message while waiting for user reply
    if (lastReal?.sender === 'girlfriend' && lastReal?.isProactive === true) {
      return { sent: false, reason: 'already_waiting_reply', cityStatus: clock };
    }

    const nowMs = Date.now();
    const stateStatMtime = fs.statSync(userPaths.stateFile).mtimeMs || nowMs;
    const lastMsgMs = typeof lastReal?.createdAtMs === 'number' ? lastReal.createdAtMs : stateStatMtime;
    const elapsedSinceLastMsgMs = Math.max(0, nowMs - lastMsgMs);
    const lastProactiveAt = typeof proactiveMeta.lastProactiveAt === 'number' ? proactiveMeta.lastProactiveAt : 0;
    const elapsedSinceLastProactiveMs = nowMs - lastProactiveAt;

    const isUnansweredUserMsg = lastReal?.sender === 'user';
    let mode: 'morning_wakeup' | 'spontaneous' | 'night_awake_reply' | 'night_awake_spontaneous' = 'spontaneous';

    if (clock.isNightSleepWindow) {
      // Night sleep window (00:30 - 06:59 local city time):
      // Same 70% asleep / 30% "elle a envie de discuter !" rule as live chat, guarded against spam.
      if (!options.manualTrigger) {
        if (isUnansweredUserMsg) {
          if (elapsedSinceLastMsgMs < 20 * 60 * 1000) {
            return { sent: false, reason: 'girlfriend_sleeping', cityStatus: clock };
          }
        } else {
          // If she spoke last (e.g. said goodnight), wait at least 3h of silence and 8h since last proactive
          if (elapsedSinceLastMsgMs < 3 * 60 * 60 * 1000) {
            return { sent: false, reason: 'girlfriend_sleeping', cityStatus: clock };
          }
          if (lastProactiveAt > 0 && elapsedSinceLastProactiveMs < 8 * 60 * 60 * 1000) {
            return { sent: false, reason: 'proactive_cooldown', cityStatus: clock };
          }
        }

        // Persist a single 70/30 decision per (local night date + latest message ID) so 8-min scheduler ticks
        // do not re-roll 48 times per night and turn 30% into 99.9%.
        const nightDecisionKey = `${clock.localDateKey}:${String(lastReal.id || 'last')}`;
        if (proactiveMeta.nightSleepDecisionKey === nightDecisionKey) {
          return { sent: false, reason: 'girlfriend_sleeping', cityStatus: clock };
        }

        const wantsToChatTonight = Math.random() < 0.30;
        if (!wantsToChatTonight) {
          try {
            const freshRaw = fs.readFileSync(userPaths.stateFile, 'utf-8');
            const freshState = sanitizeStateSecrets(JSON.parse(freshRaw));
            const nextDormantState = {
              ...freshState,
              proactiveMeta: {
                ...(freshState.proactiveMeta || {}),
                nightSleepDecisionKey: nightDecisionKey,
                lastNightSleepRollAt: nowMs,
              },
            };
            writeUserStateAtomic(userPaths.stateFile, nextDormantState);
          } catch {
            // non-fatal
          }
          return { sent: false, reason: 'girlfriend_sleeping', cityStatus: clock };
        }
      } else {
        // Manual test during night hours also respects the live 70/30 rule
        const wantsToChatTonight = Math.random() < 0.30;
        if (!wantsToChatTonight) {
          return { sent: false, reason: 'girlfriend_sleeping', cityStatus: clock };
        }
      }

      mode = isUnansweredUserMsg ? 'night_awake_reply' : 'night_awake_spontaneous';
    } else if (!options.manualTrigger) {
      if (isUnansweredUserMsg && clock.isMorningWakeWindow && elapsedSinceLastMsgMs >= 20 * 60 * 1000) {
        mode = 'morning_wakeup';
      } else {
        if (!clock.isSpontaneousAwakeWindow) {
          return { sent: false, reason: 'outside_awake_hours', cityStatus: clock };
        }
        // Require at least 4h since last conversation activity and 8h since previous proactive message
        if (elapsedSinceLastMsgMs < 4 * 60 * 60 * 1000) {
          return { sent: false, reason: 'too_recent_activity', cityStatus: clock };
        }
        if (lastProactiveAt > 0 && elapsedSinceLastProactiveMs < 8 * 60 * 60 * 1000) {
          return { sent: false, reason: 'proactive_cooldown', cityStatus: clock };
        }
        // Natural randomness per scheduler tick so timing feels organic rather than robotic
        const chance = elapsedSinceLastMsgMs >= 10 * 60 * 60 * 1000 ? 0.65 : 0.25;
        if (Math.random() >= chance) {
          return { sent: false, reason: 'probability_skip', cityStatus: clock };
        }
      }
    } else if (isUnansweredUserMsg) {
      mode = 'morning_wakeup';
    }

    // Collect trailing unanswered user messages if any (Scenario A)
    const trailingUserMsgs: string[] = [];
    if (isUnansweredUserMsg) {
      for (let i = realMsgs.length - 1; i >= 0; i--) {
        if (realMsgs[i]?.sender === 'user') {
          trailingUserMsgs.unshift(String(realMsgs[i].text || '').slice(0, 260));
        } else {
          break;
        }
      }
    }

    const mem = state.memory || {};
    const chatMode = state.chatMode === 'irl' ? 'irl' : 'message';
    const isSpicyMode = Boolean(state.isSpicyMode);
    const activePlans = Array.isArray(mem.activePlans) ? mem.activePlans.slice(-5) : [];
    const facts = Array.isArray(mem.factsAboutUser) ? mem.factsAboutUser.slice(-8) : [];
    const jokes = Array.isArray(mem.insideJokes) ? mem.insideJokes.slice(-4) : [];
    const calEvents = Array.isArray(mem.calendarEvents) ? mem.calendarEvents.slice(0, 5) : [];
    const activeHiddenThoughts = Array.isArray(mem.hiddenThoughts)
      ? mem.hiddenThoughts
          .filter((t: any) => t && t.status === 'hidden' && typeof t.thought === 'string')
          .slice(-3)
          .map((t: any) => String(t.thought).slice(0, 160))
      : [];

    const recentContext = realMsgs.slice(-6).map((m: any) => ({
      who: m.sender === 'user' ? (userObj.name || 'Lui') : gf.name,
      text: String(m.text || '').slice(0, 260),
    }));

    const modeRule = chatMode === 'irl'
      ? 'Mode IRL actif : tu peux inclure un bref geste ou regard naturel entre *astérisques*.'
      : 'Mode SMS actif : INTERDICTION TOTALE d’écrire des *actions entre astérisques*, écris un vrai SMS/WhatsApp naturel.';

    const situationInstruction =
      mode === 'morning_wakeup'
        ? `SITUATION : Tu viens de te réveiller à ${clock.currentTime} à ${clock.city} et tu découvres le(s) message(s) qu'il t'a envoyé(s) pendant que tu dormais cette nuit. Réponds-y chaleureusement et naturellement (excuse-toi doucement d'avoir dormi si pertinent, réagis directement à ce qu'il a écrit), en 1 seul message court et vivant (2 à 4 phrases max).`
        : mode === 'night_awake_reply'
        ? `SITUATION : Il est ${clock.currentTime} en pleine nuit chez toi à ${clock.city}. Tu n'arrives pas à dormir ou tu viens de te réveiller et tu as envie de discuter ! Tu découvres le(s) message(s) qu'il t'a envoyé(s) plus tôt sans réponse. Réponds-y avec cette atmosphère intime et calme de pleine nuit (tendre, complice ou insomniaque), en 1 seul message naturel (2 à 4 phrases max).`
        : mode === 'night_awake_spontaneous'
        ? `SITUATION : Il est ${clock.currentTime} en pleine nuit chez toi à ${clock.city}. Tu es réveillée (insomnie douce, pensées pour lui) et tu as envie de lui parler — tu prends l'initiative de lui envoyer UN seul message spontané nocturne (même s'il dort peut-être ou s'il est encore réveillé chez lui avec le décalage horaire). Partage une pensée sincère, tendre ou taquine du cœur de la nuit, 1 à 3 phrases naturelles max.`
        : `SITUATION : Tu prends l'initiative d'envoyer UN seul message spontané à ${userObj.name} à ${clock.currentTime} (heure de ${clock.city}) parce que tu penses à lui (même s'il dort peut-être chez lui avec le décalage horaire !). Parle d'un détail vivant de ta journée/soirée, de votre complicité, d'une date à venir ou dis-lui simplement qu'il te manque. 1 à 3 phrases naturelles max, jamais générique ni robotique.`;

    const systemInstruction = [
      `Tu es ${gf.name} (${gf.age || 24} ans, ${gf.relationshipStatus || 'girlfriend'}, ${gf.occupation || ''}).`,
      `Tu parles à ${userObj.name || 'lui'} (ton surnom pour lui / vos habitudes : ${gf.nickname || 'mon cœur'}).`,
      `Ta personnalité : ${(gf.soulTraits || []).join(', ') || 'tendre, vive, complice'}. Ton : ${gf.speechStyle?.tone || 'affectionate'}.`,
      `Contexte réel chez toi à ${clock.city} : ${clock.dayOfWeek ? `${clock.dayOfWeek} ` : ''}${clock.localDateKey} à ${clock.currentTime} (${clock.timeOfDay}), météo ${ctx.temperature ?? 18}°C (${ctx.weatherCondition || 'douce'}), tenue actuelle : ${gf.appearance?.currentOutfitStyle || 'tenue décontractée'}.`,
      isSpicyMode ? 'Mode Intime & Coquin actif : ton message spontané peut être tendre, suggestif, tactile ou chaud selon l’ambiance.' : '',
      activeHiddenThoughts.length > 0 ? `Tes pensées secrètes en tête (laisse-les colorer ton message avec subtilité ou choisis d'en effleurer une seule si ça sonne juste) : ${activeHiddenThoughts.join(' | ')}` : '',
      modeRule,
      situationInstruction,
      'Réponds UNIQUEMENT avec le texte du message de la petite amie (sans guillemets, sans préambule).',
    ].filter(Boolean).join('\n');

    const userPromptPayload = JSON.stringify({
      affectionScore: mem.affectionScore ?? 50,
      mood: mem.currentMood || '',
      factsAboutHim: facts,
      activePlans,
      insideJokes: jokes,
      calendarEvents: calEvents,
      unansweredNightMessages: trailingUserMsgs,
      recentMessages: recentContext,
    });

    const llmRes = await callConfiguredTextLLM(userPaths, state.llmConfig, systemInstruction, userPromptPayload, {
      temperature: 0.85,
      maxTokens: 280,
      timeoutMs: 12000,
    });

    const generatedText = llmRes?.text
      ?.replace(/^["«]|["»]$/g, '')
      ?.replace(/\n{3,}/g, '\n\n')
      ?.trim();

    if (!generatedText) {
      return { sent: false, reason: 'llm_unavailable', cityStatus: clock };
    }

    // Re-read state right before committing to make sure no user message arrived during LLM generation
    const latestDiskRaw = fs.readFileSync(userPaths.stateFile, 'utf-8');
    const latestDiskState = sanitizeStateSecrets(JSON.parse(latestDiskRaw));
    const latestMsgs: any[] = Array.isArray(latestDiskState.messages) ? latestDiskState.messages : [];
    const latestReal = getLastRealChatMessage(latestMsgs);
    if (latestReal && latestReal.id !== lastReal.id) {
      return { sent: false, reason: 'conversation_changed_during_generation', cityStatus: clock };
    }
    if (latestReal?.sender === 'girlfriend' && latestReal?.isProactive === true) {
      return { sent: false, reason: 'already_waiting_reply', cityStatus: clock };
    }

    const msgId = `msg-proactive-${Date.now()}`;
    const isNightOrWakeMsg = mode === 'morning_wakeup' || mode === 'night_awake_reply' || mode === 'night_awake_spontaneous';
    const proactiveMessage = {
      id: msgId,
      sender: 'girlfriend',
      text: generatedText,
      timestamp: clock.currentTime,
      createdAtMs: Date.now(),
      isProactive: true,
      ...(isNightOrWakeMsg ? { wokeUpFromSleep: true } : {}),
      chatMode,
    };

    const nextState = {
      ...latestDiskState,
      messages: [...latestMsgs, proactiveMessage],
      context: {
        ...(latestDiskState.context || {}),
        currentTime: clock.currentTime,
        timeOfDay: clock.timeOfDay,
        localDateKey: clock.localDateKey,
        ...(clock.dayOfWeek ? { dayOfWeek: clock.dayOfWeek } : {}),
      },
      proactiveMeta: {
        ...(latestDiskState.proactiveMeta || {}),
        lastProactiveAt: Date.now(),
        lastProactiveMsgId: msgId,
        awaitingUserReply: true,
      },
    };

    writeUserStateAtomic(userPaths.stateFile, nextState);
    const modeLabel =
      mode === 'morning_wakeup'
        ? 'réveil matin'
        : mode === 'night_awake_reply'
        ? 'nuit réveillée (réponse)'
        : mode === 'night_awake_spontaneous'
        ? 'nuit réveillée (envie de discuter)'
        : 'initiative';
    appendToLogFile(
      {
        level: 'INFO',
        category: 'LLM_CHAT',
        message: `Message spontané Docker envoyé (${modeLabel})`,
        details: { city: clock.city, localTime: clock.currentTime, provider: llmRes?.providerUsed },
      },
      userPaths
    );

    return { sent: true, message: proactiveMessage, cityStatus: clock };
  } catch (err) {
    console.warn(`[Proactive] Check error for user ${userId}:`, err);
    return { sent: false, reason: 'error' };
  } finally {
    proactiveInFlightUsers.delete(userId);
  }
}

function startProactiveScheduler() {
  const runAll = async () => {
    try {
      if (!fs.existsSync(USERS_DIR)) return;
      const entries = fs.readdirSync(USERS_DIR, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        try {
          const userPaths = getUserStoragePaths(entry.name);
          await runProactiveCheckForUser(entry.name, userPaths);
        } catch {
          // ignore invalid directory entry
        }
      }
    } catch (err) {
      console.warn('[Proactive Scheduler] Loop warning:', err);
    }
  };

  const initialTimer = setTimeout(() => {
    void runAll();
  }, 60_000);
  if (typeof initialTimer.unref === 'function') initialTimer.unref();

  const intervalTimer = setInterval(() => {
    void runAll();
  }, 8 * 60 * 1000);
  if (typeof intervalTimer.unref === 'function') intervalTimer.unref();
}

// Persistent Server-side State Endpoints (strictly isolated per authenticated user)
app.get('/api/state', (req, res) => {
  try {
    const userPaths = getReqUserPaths(req);
    if (fs.existsSync(userPaths.stateFile)) {
      const raw = fs.readFileSync(userPaths.stateFile, 'utf-8');
      const parsed = sanitizeStateSecrets(JSON.parse(raw));
      return res.json({ exists: true, state: parsed });
    }
    res.json({ exists: false });
  } catch {
    res.json({ exists: false });
  }
});

app.post('/api/state', (req, res) => {
  try {
    const userPaths = getReqUserPaths(req);
    const { state, deletedMessageIds } = req.body;
    if (!state) {
      return res.status(400).json({ error: 'Données manquantes' });
    }
    const sanitized = sanitizeStateSecrets(state);
    const cleansed = cleanseStateBase64(sanitized, userPaths.imagesDir);

    let diskState: any = null;
    if (fs.existsSync(userPaths.stateFile)) {
      try {
        diskState = sanitizeStateSecrets(JSON.parse(fs.readFileSync(userPaths.stateFile, 'utf-8')));
      } catch {
        diskState = null;
      }
    }

    const deletedSet = new Set<string>(
      Array.isArray(diskState?.proactiveMeta?.deletedProactiveIds)
        ? diskState.proactiveMeta.deletedProactiveIds.map(String)
        : []
    );
    if (Array.isArray(deletedMessageIds)) {
      for (const did of deletedMessageIds) {
        if (typeof did === 'string' && did) deletedSet.add(did);
      }
    }

    const incomingMsgs: any[] = Array.isArray(cleansed.messages) ? [...cleansed.messages] : [];
    const mergedProactiveMessages: any[] = [];

    // Preserve any unread server-generated proactive messages added while browser tab was open/backgrounded
    if (
      diskState &&
      diskState.girlfriend?.id &&
      cleansed.girlfriend?.id &&
      diskState.girlfriend.id === cleansed.girlfriend.id &&
      Array.isArray(diskState.messages)
    ) {
      const incomingIds = new Set(incomingMsgs.map((m: any) => m?.id).filter(Boolean));
      for (const dm of diskState.messages) {
        if (dm?.isProactive && dm?.id && !incomingIds.has(dm.id) && !deletedSet.has(dm.id)) {
          incomingMsgs.push(dm);
          mergedProactiveMessages.push(dm);
        }
      }
    }

    cleansed.messages = incomingMsgs;
    const lastReal = getLastRealChatMessage(incomingMsgs);
    const awaitingUserReply = Boolean(lastReal?.sender === 'girlfriend' && lastReal?.isProactive === true);
    cleansed.proactiveMeta = {
      ...(diskState?.proactiveMeta || {}),
      ...(cleansed.proactiveMeta || {}),
      awaitingUserReply,
      deletedProactiveIds: Array.from(deletedSet).slice(-30),
    };

    writeUserStateAtomic(userPaths.stateFile, cleansed);
    res.json({ success: true, state: cleansed, mergedProactiveMessages });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Erreur sauvegarde état serveur';
    res.status(500).json({ error: msg });
  }
});

// Lightweight polling endpoint for browser tabs to pick up proactive Docker messages
app.get('/api/proactive/sync', (req, res) => {
  try {
    const userPaths = getReqUserPaths(req);
    if (!fs.existsSync(userPaths.stateFile)) {
      return res.json({ proactiveMessages: [], awaitingUserReply: false });
    }
    const raw = fs.readFileSync(userPaths.stateFile, 'utf-8');
    const state = sanitizeStateSecrets(JSON.parse(raw));
    const msgs: any[] = Array.isArray(state.messages) ? state.messages : [];
    const proactiveMessages = msgs.filter((m: any) => m?.isProactive === true).slice(-10);
    const lastReal = getLastRealChatMessage(msgs);
    const awaitingUserReply = Boolean(lastReal?.sender === 'girlfriend' && lastReal?.isProactive === true);
    const cityStatus = getServerCityClock(state.context || {});
    return res.json({
      girlfriendId: state.girlfriend?.id || null,
      proactiveMessages,
      awaitingUserReply,
      proactiveMeta: state.proactiveMeta || {},
      cityStatus,
    });
  } catch {
    return res.json({ proactiveMessages: [], awaitingUserReply: false });
  }
});

// Manual trigger endpoint (still strictly enforces the 1-message-only lock & her sleep hours)
app.post('/api/proactive/trigger-now', sensitiveApiLimiter, async (req, res) => {
  try {
    const userId = (req as express.Request & { authUser?: AuthenticatedUser }).authUser?.id || 'local';
    const userPaths = getReqUserPaths(req);
    const result = await runProactiveCheckForUser(userId, userPaths, { manualTrigger: true });
    return res.json(result);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Erreur déclenchement initiative';
    return res.status(500).json({ sent: false, reason: 'error', error: msg });
  }
});

app.post('/api/upload-image', (req, res) => {
  try {
    const userPaths = getReqUserPaths(req);
    const { image } = req.body;
    if (!image || typeof image !== 'string') {
      return res.status(400).json({ error: 'Image manquante' });
    }
    const savedUrl = saveBase64ToDisk(image, userPaths.imagesDir);
    res.json({ url: savedUrl });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Erreur upload image';
    res.status(500).json({ error: msg });
  }
});

function resolveSafeArchivePaths(archivesBaseDir: string, rawArchiveId: string): { archiveId: string; archiveDir: string; archiveFile: string; archiveImagesDir: string } {
  const safeId = path.basename(String(rawArchiveId || '').trim());
  if (!safeId || safeId !== rawArchiveId || !/^[a-zA-Z0-9_-]{4,80}$/.test(safeId)) {
    throw new Error('Identifiant archive invalide');
  }
  const resolvedBase = path.resolve(archivesBaseDir);
  const archiveDir = path.resolve(resolvedBase, safeId);
  if (!archiveDir.startsWith(resolvedBase + path.sep)) {
    throw new Error('Chemin archive interdit');
  }
  return {
    archiveId: safeId,
    archiveDir,
    archiveFile: path.join(archiveDir, 'archive.json'),
    archiveImagesDir: path.join(archiveDir, 'images'),
  };
}

function copyStateImagesToArchive(
  obj: any,
  sourceImagesDir: string,
  archivesBaseDir: string,
  archiveImagesDir: string,
  archiveId: string,
  copiedFileMap: Map<string, string> = new Map()
): any {
  if (obj === null || obj === undefined) return obj;

  if (typeof obj === 'string') {
    if (obj.startsWith('data:image/')) {
      const savedApiPath = saveBase64ToDisk(obj, archiveImagesDir);
      if (savedApiPath.startsWith('/api/images/')) {
        const fname = path.basename(savedApiPath.replace('/api/images/', ''));
        return `/api/archives/${archiveId}/images/${fname}`;
      }
      return savedApiPath;
    }

    if (obj.startsWith('/api/images/')) {
      const rawName = obj.replace('/api/images/', '');
      const safeName = path.basename(rawName);
      if (!safeName || safeName !== rawName || !/^[a-zA-Z0-9._-]+$/.test(safeName)) {
        return obj;
      }
      if (copiedFileMap.has(obj)) {
        return copiedFileMap.get(obj)!;
      }
      const resolvedSrcDir = path.resolve(sourceImagesDir);
      const srcPath = path.resolve(resolvedSrcDir, safeName);
      if (srcPath.startsWith(resolvedSrcDir + path.sep) && fs.existsSync(srcPath) && fs.statSync(srcPath).isFile()) {
        if (!fs.existsSync(archiveImagesDir)) {
          fs.mkdirSync(archiveImagesDir, { recursive: true });
        }
        const destPath = path.join(archiveImagesDir, safeName);
        if (!fs.existsSync(destPath)) {
          fs.copyFileSync(srcPath, destPath);
        }
        const archivedUrl = `/api/archives/${archiveId}/images/${safeName}`;
        copiedFileMap.set(obj, archivedUrl);
        return archivedUrl;
      }
      return obj;
    }

    const otherArchiveMatch = obj.match(/^\/api\/archives\/([a-zA-Z0-9_-]{4,80})\/images\/([a-zA-Z0-9._-]+)$/);
    if (otherArchiveMatch) {
      const [, otherId, otherFile] = otherArchiveMatch;
      if (otherId === archiveId) return obj;
      if (copiedFileMap.has(obj)) return copiedFileMap.get(obj)!;
      try {
        const otherPaths = resolveSafeArchivePaths(archivesBaseDir, otherId);
        const safeFile = path.basename(otherFile);
        const srcPath = path.resolve(otherPaths.archiveImagesDir, safeFile);
        if (srcPath.startsWith(path.resolve(otherPaths.archiveImagesDir) + path.sep) && fs.existsSync(srcPath)) {
          if (!fs.existsSync(archiveImagesDir)) {
            fs.mkdirSync(archiveImagesDir, { recursive: true });
          }
          const destFile = `copy_${Date.now()}_${safeFile}`;
          fs.copyFileSync(srcPath, path.join(archiveImagesDir, destFile));
          const archivedUrl = `/api/archives/${archiveId}/images/${destFile}`;
          copiedFileMap.set(obj, archivedUrl);
          return archivedUrl;
        }
      } catch {
        // keep original string if source archive missing
      }
    }

    return obj;
  }

  if (Array.isArray(obj)) {
    return obj.map(item =>
      copyStateImagesToArchive(item, sourceImagesDir, archivesBaseDir, archiveImagesDir, archiveId, copiedFileMap)
    );
  }

  if (typeof obj === 'object') {
    const out: Record<string, any> = {};
    for (const key of Object.keys(obj)) {
      out[key] = copyStateImagesToArchive(
        obj[key],
        sourceImagesDir,
        archivesBaseDir,
        archiveImagesDir,
        archiveId,
        copiedFileMap
      );
    }
    return out;
  }

  return obj;
}

function restoreArchiveImagesToActive(
  obj: any,
  archiveImagesDir: string,
  targetImagesDir: string,
  archiveId: string,
  restoredFileMap: Map<string, string> = new Map()
): any {
  if (obj === null || obj === undefined) return obj;

  if (typeof obj === 'string') {
    const prefix = `/api/archives/${archiveId}/images/`;
    if (obj.startsWith(prefix)) {
      const rawName = obj.slice(prefix.length);
      const safeName = path.basename(rawName);
      if (!safeName || safeName !== rawName || !/^[a-zA-Z0-9._-]+$/.test(safeName)) {
        return obj;
      }
      if (restoredFileMap.has(obj)) {
        return restoredFileMap.get(obj)!;
      }
      const resolvedSrcDir = path.resolve(archiveImagesDir);
      const srcPath = path.resolve(resolvedSrcDir, safeName);
      if (srcPath.startsWith(resolvedSrcDir + path.sep) && fs.existsSync(srcPath) && fs.statSync(srcPath).isFile()) {
        if (!fs.existsSync(targetImagesDir)) {
          fs.mkdirSync(targetImagesDir, { recursive: true });
        }
        let targetName = safeName;
        let destPath = path.join(targetImagesDir, targetName);
        if (fs.existsSync(destPath)) {
          targetName = `restored_${Date.now()}_${safeName}`;
          destPath = path.join(targetImagesDir, targetName);
        }
        fs.copyFileSync(srcPath, destPath);
        const activeUrl = `/api/images/${targetName}`;
        restoredFileMap.set(obj, activeUrl);
        return activeUrl;
      }
      return obj;
    }

    if (obj.startsWith('data:image/')) {
      return saveBase64ToDisk(obj, targetImagesDir);
    }

    return obj;
  }

  if (Array.isArray(obj)) {
    return obj.map(item =>
      restoreArchiveImagesToActive(item, archiveImagesDir, targetImagesDir, archiveId, restoredFileMap)
    );
  }

  if (typeof obj === 'object') {
    const out: Record<string, any> = {};
    for (const key of Object.keys(obj)) {
      out[key] = restoreArchiveImagesToActive(
        obj[key],
        archiveImagesDir,
        targetImagesDir,
        archiveId,
        restoredFileMap
      );
    }
    return out;
  }

  return obj;
}

function hasMeaningfulStateForArchive(stateObj: any): boolean {
  if (!stateObj || typeof stateObj !== 'object') return false;
  const gf = stateObj.girlfriend;
  const msgs = Array.isArray(stateObj.messages) ? stateObj.messages : [];
  const selfies = Array.isArray(stateObj.selfies) ? stateObj.selfies : [];
  const diary = Array.isArray(stateObj.memory?.diaryEntries) ? stateObj.memory.diaryEntries : [];
  const calendar = Array.isArray(stateObj.memory?.calendarEvents) ? stateObj.memory.calendarEvents : [];

  const hasUserMessages = msgs.some((m: any) => m && m.sender === 'user');
  const hasMultipleMessages = msgs.filter((m: any) => m && !m.isSystemDivider).length > 1;
  const hasSelfies = selfies.length > 0;
  const hasDiary = diary.length > 1;
  const hasCalendar = calendar.length > 0;
  const hasCustomIdentity = Boolean(
    gf &&
      typeof gf === 'object' &&
      typeof gf.name === 'string' &&
      gf.name.trim() !== '' &&
      gf.name.trim() !== 'Nouvelle Compagne'
  );
  const hasCustomAvatar = Boolean(
    gf?.appearance?.avatarUrl &&
      typeof gf.appearance.avatarUrl === 'string' &&
      (gf.appearance.avatarUrl.startsWith('/api/images/') || gf.appearance.avatarUrl.startsWith('data:image/'))
  );

  return hasUserMessages || hasMultipleMessages || hasSelfies || hasDiary || hasCalendar || hasCustomIdentity || hasCustomAvatar;
}

function buildArchiveSummaryFromSnapshot(snapshot: any) {
  const msgs = Array.isArray(snapshot.messages) ? snapshot.messages.filter((m: any) => m && !m.isSystemDivider) : [];
  const selfies = Array.isArray(snapshot.selfies) ? snapshot.selfies : [];
  const diary = Array.isArray(snapshot.memory?.diaryEntries) ? snapshot.memory.diaryEntries : [];
  const calendar = Array.isArray(snapshot.memory?.calendarEvents) ? snapshot.memory.calendarEvents : [];

  const distinctPhotoUrls = new Set<string>();
  for (const s of selfies) {
    if (s && typeof s.url === 'string' && s.url.trim()) distinctPhotoUrls.add(s.url.trim());
  }
  for (const m of msgs) {
    if (m?.selfie?.url && typeof m.selfie.url === 'string') distinctPhotoUrls.add(m.selfie.url.trim());
    if (m?.userImage && typeof m.userImage === 'string') distinctPhotoUrls.add(m.userImage.trim());
  }
  if (snapshot.girlfriend?.appearance?.avatarUrl && typeof snapshot.girlfriend.appearance.avatarUrl === 'string') {
    distinctPhotoUrls.add(snapshot.girlfriend.appearance.avatarUrl.trim());
  }

  const lastRealMsg = msgs.length > 0 ? msgs[msgs.length - 1] : null;
  const rawPreview = typeof lastRealMsg?.text === 'string' ? lastRealMsg.text.replace(/\s+/g, ' ').trim() : '';
  const lastMessagePreview = rawPreview ? rawPreview.slice(0, 140) : undefined;

  return {
    id: String(snapshot.id || ''),
    archivedAt: String(snapshot.archivedAt || new Date().toISOString()),
    resetType: (snapshot.resetType === 'soft' || snapshot.resetType === 'hard' || snapshot.resetType === 'manual')
      ? snapshot.resetType
      : 'manual',
    name: String(snapshot.girlfriend?.name || 'Compagne'),
    nickname: String(snapshot.girlfriend?.nickname || snapshot.girlfriend?.name || 'Compagne'),
    age: Number(snapshot.girlfriend?.age || 23),
    occupation: String(snapshot.girlfriend?.occupation || ''),
    relationshipStatus: snapshot.girlfriend?.relationshipStatus || 'girlfriend',
    avatarUrl: String(snapshot.girlfriend?.appearance?.avatarUrl || ''),
    affectionScore: Number(snapshot.memory?.affectionScore ?? 45),
    messageCount: msgs.length,
    photoCount: distinctPhotoUrls.size,
    diaryCount: diary.length,
    calendarCount: calendar.length,
    lastMessagePreview,
  };
}

function createGirlfriendArchive(
  userPaths: UserStoragePaths,
  rawState: any,
  resetType: 'soft' | 'hard' | 'manual'
) {
  const archiveId = `arch_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const { archiveDir, archiveFile, archiveImagesDir } = resolveSafeArchivePaths(userPaths.archivesDir, archiveId);
  fs.mkdirSync(archiveImagesDir, { recursive: true });

  const sanitized = sanitizeStateSecrets(rawState);
  const archivedPayloadRaw = {
    id: archiveId,
    archivedAt: new Date().toISOString(),
    resetType,
    girlfriend: sanitized.girlfriend,
    user: sanitized.user,
    memory: sanitized.memory,
    selfies: Array.isArray(sanitized.selfies) ? sanitized.selfies : [],
    messages: Array.isArray(sanitized.messages) ? sanitized.messages : [],
    context: sanitized.context,
    chatMode: sanitized.chatMode || 'message',
    isSpicyMode: Boolean(sanitized.isSpicyMode),
  };

  const withArchivedImages = copyStateImagesToArchive(
    archivedPayloadRaw,
    userPaths.imagesDir,
    userPaths.archivesDir,
    archiveImagesDir,
    archiveId
  );

  const summary = buildArchiveSummaryFromSnapshot(withArchivedImages);
  const fullArchive = { ...withArchivedImages, ...summary };

  const tmpFile = `${archiveFile}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmpFile, JSON.stringify(fullArchive, null, 2), { encoding: 'utf-8', mode: 0o600 });
  fs.renameSync(tmpFile, archiveFile);

  return summary;
}

// Archives / "Mes Ex" endpoints (strictly isolated per authenticated user)
app.get('/api/archives', (req, res) => {
  try {
    const userPaths = getReqUserPaths(req);
    if (!fs.existsSync(userPaths.archivesDir)) {
      return res.json({ archives: [] });
    }
    const entries = fs.readdirSync(userPaths.archivesDir, { withFileTypes: true });
    const summaries: any[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      try {
        const { archiveFile } = resolveSafeArchivePaths(userPaths.archivesDir, entry.name);
        if (!fs.existsSync(archiveFile)) continue;
        const parsed = JSON.parse(fs.readFileSync(archiveFile, 'utf-8'));
        summaries.push(buildArchiveSummaryFromSnapshot(parsed));
      } catch {
        // skip corrupted archive entry
      }
    }
    summaries.sort((a, b) => String(b.archivedAt).localeCompare(String(a.archivedAt)));
    return res.json({ archives: summaries });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Erreur lecture archives';
    return res.status(500).json({ error: msg });
  }
});

app.get('/api/archives/:archiveId', (req, res) => {
  try {
    const userPaths = getReqUserPaths(req);
    const { archiveFile } = resolveSafeArchivePaths(userPaths.archivesDir, String(req.params.archiveId || ''));
    if (!fs.existsSync(archiveFile)) {
      return res.status(404).json({ error: 'Archive introuvable' });
    }
    const parsed = sanitizeStateSecrets(JSON.parse(fs.readFileSync(archiveFile, 'utf-8')));
    const summary = buildArchiveSummaryFromSnapshot(parsed);
    return res.json({ archive: { ...parsed, ...summary } });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Erreur lecture archive';
    return res.status(400).json({ error: msg });
  }
});

app.get('/api/archives/:archiveId/images/:filename', (req, res) => {
  try {
    const userPaths = getReqUserPaths(req);
    const { archiveImagesDir } = resolveSafeArchivePaths(userPaths.archivesDir, String(req.params.archiveId || ''));
    const rawFilename = String(req.params.filename || '');
    const safeName = path.basename(rawFilename);
    if (!safeName || safeName !== rawFilename || !/^[a-zA-Z0-9._-]+$/.test(safeName)) {
      return res.status(400).json({ error: 'Nom de fichier invalide' });
    }
    const resolvedImagesDir = path.resolve(archiveImagesDir);
    const targetPath = path.resolve(resolvedImagesDir, safeName);
    if (!targetPath.startsWith(resolvedImagesDir + path.sep) || !fs.existsSync(targetPath)) {
      return res.status(404).json({ error: 'Image archivée introuvable' });
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=86400');
    return res.sendFile(targetPath);
  } catch {
    return res.status(404).json({ error: 'Image archivée introuvable' });
  }
});

app.post('/api/archives', sensitiveApiLimiter, (req, res) => {
  try {
    const userPaths = getReqUserPaths(req);
    const rawType = req.body?.resetType;
    const resetType: 'soft' | 'hard' | 'manual' =
      rawType === 'soft' || rawType === 'hard' || rawType === 'manual' ? rawType : 'manual';

    let sourceState = req.body?.stateSnapshot;
    if (!sourceState || typeof sourceState !== 'object') {
      if (fs.existsSync(userPaths.stateFile)) {
        sourceState = JSON.parse(fs.readFileSync(userPaths.stateFile, 'utf-8'));
      }
    }
    if (!sourceState || typeof sourceState !== 'object' || !sourceState.girlfriend) {
      return res.status(400).json({ error: 'Aucun profil actif à archiver.' });
    }

    const summary = createGirlfriendArchive(userPaths, sourceState, resetType);
    return res.json({ success: true, archive: summary });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Erreur création archive';
    return res.status(500).json({ error: msg });
  }
});

app.post('/api/archives/:archiveId/restore', sensitiveApiLimiter, (req, res) => {
  try {
    const userPaths = getReqUserPaths(req);
    const { archiveId, archiveFile, archiveImagesDir } = resolveSafeArchivePaths(
      userPaths.archivesDir,
      String(req.params.archiveId || '')
    );
    if (!fs.existsSync(archiveFile)) {
      return res.status(404).json({ error: 'Archive introuvable' });
    }

    // 1. Optionally archive the currently active Girlfriend before replacing her
    let archivedCurrentSummary: any = null;
    const archiveCurrentFirst = req.body?.archiveCurrentFirst !== false;
    if (archiveCurrentFirst) {
      let currentSource = req.body?.currentStateSnapshot;
      if ((!currentSource || typeof currentSource !== 'object') && fs.existsSync(userPaths.stateFile)) {
        try {
          currentSource = JSON.parse(fs.readFileSync(userPaths.stateFile, 'utf-8'));
        } catch {
          currentSource = null;
        }
      }
      if (hasMeaningfulStateForArchive(currentSource)) {
        archivedCurrentSummary = createGirlfriendArchive(userPaths, currentSource, 'manual');
      }
    }

    // 2. Clean active imagesDir after safely archiving the outgoing Girlfriend (prevent orphan files on disk)
    if (archivedCurrentSummary && fs.existsSync(userPaths.imagesDir)) {
      const oldFiles = fs.readdirSync(userPaths.imagesDir);
      for (const file of oldFiles) {
        try {
          fs.unlinkSync(path.join(userPaths.imagesDir, file));
        } catch {
          // ignore
        }
      }
    }

    // 3. Read target archive and copy its preserved images back into active imagesDir
    const archivedData = sanitizeStateSecrets(JSON.parse(fs.readFileSync(archiveFile, 'utf-8')));
    const restoredRawState = {
      girlfriend: archivedData.girlfriend,
      user: archivedData.user,
      memory: archivedData.memory,
      selfies: Array.isArray(archivedData.selfies) ? archivedData.selfies : [],
      messages: Array.isArray(archivedData.messages) ? archivedData.messages : [],
      context: archivedData.context,
      chatMode: archivedData.chatMode || 'message',
      isSpicyMode: Boolean(archivedData.isSpicyMode),
    };

    const restoredWithImages = restoreArchiveImagesToActive(
      restoredRawState,
      archiveImagesDir,
      userPaths.imagesDir,
      archiveId
    );

    // Preserve active LLM/selfie/voice configs from current state file if present
    let existingConfigs: Record<string, any> = {};
    if (fs.existsSync(userPaths.stateFile)) {
      try {
        const currentDisk = sanitizeStateSecrets(JSON.parse(fs.readFileSync(userPaths.stateFile, 'utf-8')));
        if (currentDisk.llmConfig) existingConfigs.llmConfig = currentDisk.llmConfig;
        if (currentDisk.selfieConfig) existingConfigs.selfieConfig = currentDisk.selfieConfig;
        if (currentDisk.voiceConfig) existingConfigs.voiceConfig = currentDisk.voiceConfig;
      } catch {
        // ignore
      }
    }

    const finalRestoredState = sanitizeStateSecrets({
      ...existingConfigs,
      ...restoredWithImages,
    });

    const tmpStateFile = `${userPaths.stateFile}.tmp.${process.pid}.${Date.now()}`;
    fs.writeFileSync(tmpStateFile, JSON.stringify(finalRestoredState, null, 2), { encoding: 'utf-8', mode: 0o600 });
    fs.renameSync(tmpStateFile, userPaths.stateFile);

    return res.json({
      success: true,
      state: finalRestoredState,
      archivedCurrentSummary,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Erreur restauration archive';
    return res.status(500).json({ error: msg });
  }
});

app.delete('/api/archives/:archiveId', sensitiveApiLimiter, (req, res) => {
  try {
    const userPaths = getReqUserPaths(req);
    const { archiveId, archiveDir } = resolveSafeArchivePaths(
      userPaths.archivesDir,
      String(req.params.archiveId || '')
    );
    if (!fs.existsSync(archiveDir)) {
      return res.status(404).json({ error: 'Archive introuvable' });
    }
    fs.rmSync(archiveDir, { recursive: true, force: true });
    return res.json({ success: true, deletedId: archiveId });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Erreur suppression archive';
    return res.status(400).json({ error: msg });
  }
});

app.post('/api/reset-state', sensitiveApiLimiter, (req, res) => {
  try {
    const userPaths = getReqUserPaths(req);
    const { type, stateSnapshot, skipArchive } = req.body || {}; // 'soft' | 'hard'

    if (type !== 'hard' && type !== 'soft') {
      return res.status(400).json({ error: 'Type de reset invalide' });
    }

    // ALWAYS archive the outgoing Girlfriend (messages + images + diary + memory) BEFORE wiping/cleaning
    let archivedSummary: any = null;
    if (skipArchive !== true) {
      let sourceState = stateSnapshot && typeof stateSnapshot === 'object' ? stateSnapshot : null;
      if (!sourceState && fs.existsSync(userPaths.stateFile)) {
        try {
          sourceState = JSON.parse(fs.readFileSync(userPaths.stateFile, 'utf-8'));
        } catch {
          sourceState = null;
        }
      }
      if (hasMeaningfulStateForArchive(sourceState)) {
        archivedSummary = createGirlfriendArchive(userPaths, sourceState, type);
      }
    }

    if (type === 'hard') {
      // Hard reset: Delete app_state.json and wipe all active image files in user's imagesDir (archives/ stays intact!)
      if (fs.existsSync(userPaths.stateFile)) {
        fs.unlinkSync(userPaths.stateFile);
      }
      if (fs.existsSync(userPaths.imagesDir)) {
        const files = fs.readdirSync(userPaths.imagesDir);
        for (const file of files) {
          try {
            fs.unlinkSync(path.join(userPaths.imagesDir, file));
          } catch {
            // ignore
          }
        }
      }
      clearServerLogs(userPaths);
      // CRITICAL: keys.json, users.json, and archives/ are PRESERVED!
      return res.json({
        success: true,
        archived: archivedSummary,
        message: 'Hard reset server state completed',
      });
    }

    // Soft reset: Keep girlfriend avatar if stored on disk, clear other active selfies/photos (full copy is safely in archives/)
    const preservedAvatarUrl =
      typeof stateSnapshot?.girlfriend?.appearance?.avatarUrl === 'string'
        ? stateSnapshot.girlfriend.appearance.avatarUrl
        : '';
    let avatarFilename = preservedAvatarUrl.startsWith('/api/images/')
      ? preservedAvatarUrl.replace('/api/images/', '')
      : '';

    if (!avatarFilename && fs.existsSync(userPaths.stateFile)) {
      try {
        const raw = fs.readFileSync(userPaths.stateFile, 'utf-8');
        const parsed = JSON.parse(raw);
        const diskAvatar = parsed.girlfriend?.appearance?.avatarUrl || '';
        avatarFilename = diskAvatar.startsWith('/api/images/') ? diskAvatar.replace('/api/images/', '') : '';
      } catch {
        // ignore
      }
    }

    if (fs.existsSync(userPaths.imagesDir)) {
      const files = fs.readdirSync(userPaths.imagesDir);
      for (const file of files) {
        if (file !== avatarFilename) {
          try {
            fs.unlinkSync(path.join(userPaths.imagesDir, file));
          } catch {
            // ignore
          }
        }
      }
    }
    clearServerLogs(userPaths);
    return res.json({
      success: true,
      archived: archivedSummary,
      message: 'Soft reset server images and logs cleaned',
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Erreur reset state';
    res.status(500).json({ error: msg });
  }
});

// Proxy endpoint for Edge TTS (uses the server-side Microsoft Edge Read Aloud API)
const EDGE_TTS_VOICES = new Set([
  'fr-CH-ArianeNeural',
  'fr-FR-DeniseNeural',
  'fr-FR-VivienneMultilingualNeural',
]);

function escapeXmlText(text: string): string {
  const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;' };
  return text.replace(/[&<>]/g, character => entities[character]);
}

app.post('/api/tts-edge', async (req, res) => {
  const { text, voice, rate = 1, pitch = 1 } = req.body || {};
  if (typeof text !== 'string' || !text.trim() || text.length > 10_000) {
    return res.status(400).json({ error: 'Text must be between 1 and 10000 characters' });
  }
  if (typeof voice !== 'string' || !EDGE_TTS_VOICES.has(voice)) {
    return res.status(400).json({ error: 'Unsupported Edge TTS voice' });
  }
  if (typeof rate !== 'number' || !Number.isFinite(rate) || rate < 0.5 || rate > 3) {
    return res.status(400).json({ error: 'Invalid speech rate' });
  }
  if (typeof pitch !== 'number' || !Number.isFinite(pitch) || pitch < 0.5 || pitch > 2) {
    return res.status(400).json({ error: 'Invalid speech pitch' });
  }

  const tts = new MsEdgeTTS({ connectionTimeoutMs: 10_000, synthesisTimeoutMs: 60_000 });
  try {
    await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3);
    const percent = (value: number) => `${value >= 1 ? '+' : ''}${Math.round((value - 1) * 100)}%`;
    const { audioStream } = tts.toStream(escapeXmlText(text), {
      rate: percent(rate),
      pitch: percent(pitch),
    });

    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Cache-Control', 'no-store');
    audioStream.once('error', (err: Error) => {
      console.error('Edge TTS audio stream failed:', err);
      tts.close();
      if (!res.headersSent) {
        res.status(502).json({ error: 'Edge TTS synthesis failed' });
      } else {
        res.destroy(err);
      }
    });
    audioStream.once('end', () => tts.close());
    res.once('close', () => {
      if (!res.writableEnded) audioStream.destroy();
      tts.close();
    });
    audioStream.pipe(res);
  } catch (err: unknown) {
    tts.close();
    const message = err instanceof Error ? err.message : 'Unknown Edge TTS error';
    console.error('Edge TTS request failed:', message);
    return res.status(502).json({ error: 'Edge TTS synthesis failed' });
  }
});

// Proxy endpoint for Local GPU TTS (XTTS-v2 / Piper / AllTalk) or custom TTS (SSRF protected)
app.post('/api/tts-proxy', async (req, res) => {
  try {
    const { endpoint, text, voice, speed } = req.body;
    if (!endpoint || typeof endpoint !== 'string') {
      return res.status(400).json({ error: 'Endpoint required' });
    }

    let validatedUrl: URL;
    try {
      validatedUrl = await validateExternalEndpointUrl(endpoint, { disallowPrivate: false });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Endpoint non autorisé';
      return res.status(400).json({ error: msg });
    }

    const ttsResponse = await fetch(validatedUrl.toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        input: text,
        text,
        voice: voice || 'female',
        model: 'tts-1',
        speed: speed || 1.0,
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });

    if (!ttsResponse.ok) {
      throw new Error(`TTS service returned ${ttsResponse.status}`);
    }

    const arrayBuffer = await ttsResponse.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    res.setHeader('Content-Type', ttsResponse.headers.get('content-type') || 'audio/mpeg');
    res.send(buffer);
  } catch (err: unknown) {
    const errorMsg = err instanceof Error ? err.message : 'TTS Proxy error';
    res.status(500).json({ error: errorMsg });
  }
});

// Server-side Log File with Automatic Rotation (per user)
function appendToLogFile(entry: any, paths: UserStoragePaths) {
  try {
    if (!fs.existsSync(paths.userDir)) {
      fs.mkdirSync(paths.userDir, { recursive: true });
    }
    const timestamp = entry.timestamp || new Date().toISOString();
    const level = entry.level || 'INFO';
    const cat = entry.category || 'APP';
    const msg = entry.message || '';
    const detailsStr = entry.details ? ` | ${JSON.stringify(entry.details)}` : '';
    const line = `[${timestamp}] [${level}] [${cat}] ${msg}${detailsStr}\n`;

    if (fs.existsSync(paths.logsFile)) {
      const stats = fs.statSync(paths.logsFile);
      if (stats.size > MAX_LOG_SIZE_BYTES) {
        if (fs.existsSync(paths.logsBackupFile)) {
          fs.unlinkSync(paths.logsBackupFile);
        }
        fs.renameSync(paths.logsFile, paths.logsBackupFile);
      }
    }
    fs.appendFileSync(paths.logsFile, line, 'utf-8');
  } catch (e) {
    console.warn('Erreur écriture log:', e);
  }
}

app.post('/api/logs', (req, res) => {
  appendToLogFile(req.body, getReqUserPaths(req));
  res.json({ ok: true });
});

app.get('/api/logs', (req, res) => {
  try {
    const userPaths = getReqUserPaths(req);
    if (fs.existsSync(userPaths.logsFile)) {
      const content = fs.readFileSync(userPaths.logsFile, 'utf-8');
      const lines = content.trim().split('\n').filter(Boolean).slice(-200);
      return res.json({ logs: lines });
    }
    res.json({ logs: [] });
  } catch (err: unknown) {
    const errorMsg = err instanceof Error ? err.message : 'Log read error';
    res.status(500).json({ error: errorMsg });
  }
});

app.delete('/api/logs', (req, res) => {
  try {
    clearServerLogs(getReqUserPaths(req));
    res.json({ ok: true });
  } catch (err: unknown) {
    const errorMsg = err instanceof Error ? err.message : 'Log clear error';
    res.status(500).json({ error: errorMsg });
  }
});

const isProd = process.env.NODE_ENV === 'production';
const PORT = Number(process.env.PORT) || 9876;

async function startServer() {
  if (!isProd) {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static('dist'));
    app.use('/src', express.static(path.resolve('src')));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve('dist/index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
    startProactiveScheduler();
  });
}

startServer();