import type { VercelRequest, VercelResponse } from '@vercel/node';

import {
  configuredAdminEmail,
  getBearerToken,
  getSessionCookie,
  getUserProfile,
  isAdminEmail,
  isInvalidSessionError,
  isMutationOriginAllowed,
} from '../server/auth-routes.js';
import {
  FirebaseConfigurationError,
  getFirebaseAuth,
  getFirestore,
} from '../server/firebase.js';

const OPENROUTER_ORIGIN = 'https://openrouter.ai';
const OPENROUTER_API_PREFIX = '/api/v1';

/** Value shipped in .env.example - never a working key. */
const PLACEHOLDER_KEYS = [
  'your_openrouter_api_key_here',
  'your_api_key',
  'sk-or-v1-',
];

/**
 * Read and validate the API key.
 *
 * A key that is set but blank, whitespace-padded, quoted, or still the
 * placeholder must fail here. Forwarding `Bearer ` produces OpenRouter's
 * opaque "Missing Authentication header", which is far harder to diagnose.
 *
 * BYOK: only the configured admin may override the deployment key from the
 * browser (`x-openrouter-key`), matching the Express proxy. Every other
 * signed-in visitor spends the server key, so a stolen browser key cannot
 * unlock someone else's credits and an unauthenticated caller cannot spend
 * the deployment's key at all.
 */
function sanitizeKey(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;

  // Undo accidental quoting and stray whitespace from .env editing
  const key = raw.trim().replace(/^["']|["']$/g, '').trim();

  if (!key) return null;
  if (PLACEHOLDER_KEYS.includes(key)) return null;

  return key;
}

function headerKey(req: VercelRequest): string | null {
  const header = req.headers['x-openrouter-key'];
  return sanitizeKey(Array.isArray(header) ? header[0] : header);
}

function readApiKey(
  req: VercelRequest,
  role: 'admin' | 'user'
): { key: string | null; source: 'byok' | 'server' | 'none' } {
  const fromHeader = role === 'admin' ? headerKey(req) : null;
  if (fromHeader) return { key: fromHeader, source: 'byok' };

  const fromEnv = sanitizeKey(process.env.OPENROUTER_API_KEY);
  if (fromEnv) return { key: fromEnv, source: 'server' };

  return { key: null, source: 'none' };
}

function missingKeyMessage(): string {
  return (
    'No OpenRouter API key found. Add your own key in Settings, or set ' +
    'OPENROUTER_API_KEY in the environment. Get a key from ' +
    'https://openrouter.ai/keys'
  );
}

function buildHeaders(apiKey: string): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${apiKey}`,
  };

  // Optional attribution headers (recommended by OpenRouter)
  if (process.env.OPENROUTER_SITE_URL) {
    headers['HTTP-Referer'] = process.env.OPENROUTER_SITE_URL;
  }
  if (process.env.OPENROUTER_APP_NAME) {
    headers['X-Title'] = process.env.OPENROUTER_APP_NAME;
  }

  return headers;
}

function applyCors(res: VercelResponse): void {
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version, Authorization, X-OpenRouter-Key'
  );
}

interface AuthedUser {
  uid: string;
  role: 'admin' | 'user';
}

/**
 * The proxy holds the deployment key, so it must not be usable anonymously.
 * Mirrors `requireAuth` in server.js: bearer token or session cookie, a live
 * (non-disabled) profile, and a same-origin check for cookie mutations.
 */
async function requireUser(req: VercelRequest, res: VercelResponse): Promise<AuthedUser | null> {
  const bearer = getBearerToken(req);
  const cookie = getSessionCookie(req);

  if (!bearer && !cookie) {
    res.status(401).json({ error: 'Authentication required.' });
    return null;
  }

  const method = String(req.method || 'GET').toUpperCase();
  if (cookie && !bearer && method !== 'GET' && method !== 'HEAD' && !isMutationOriginAllowed(req)) {
    res.status(403).json({ error: 'Cross-origin cookie requests are not allowed.' });
    return null;
  }

  try {
    const auth = getFirebaseAuth();
    const db = getFirestore();
    const decoded = bearer
      ? await auth.verifyIdToken(bearer, true)
      : await auth.verifySessionCookie(cookie ?? '', true);
    const profile = await getUserProfile(db, decoded?.uid);

    if (!profile) {
      res.status(401).json({ error: 'Authentication required.' });
      return null;
    }
    if (profile.disabled) {
      res.status(403).json({ error: 'This account is disabled.' });
      return null;
    }

    const role =
      profile.role === 'admin' && isAdminEmail(profile.email, configuredAdminEmail())
        ? 'admin'
        : 'user';

    return { uid: profile.uid, role };
  } catch (error) {
    if (error instanceof FirebaseConfigurationError) {
      res.status(503).json({ error: error.message });
      return null;
    }
    if (isInvalidSessionError(error)) {
      res.status(401).json({ error: 'Authentication required.' });
      return null;
    }
    // A profile-store outage is not a sign-out; the browser can retry.
    res.status(503).json({ error: 'Authentication is temporarily unavailable.' });
    return null;
  }
}

/**
 * Resolve the upstream path from the catch-all route params and reject
 * anything outside the endpoints this app actually uses. Without this list a
 * signed-in visitor could call any OpenRouter endpoint (including /key or a
 * management route) with the deployment's key.
 *
 * api/openrouter?path=videos             -> /api/v1/videos
 * api/openrouter?path=videos/models      -> /api/v1/videos/models
 * api/openrouter?path=videos/abc123      -> /api/v1/videos/abc123
 * api/openrouter?path=videos/abc/content -> /api/v1/videos/abc/content
 */
export function isAllowedRequest(method: string, relativePath: string): boolean {
  const upper = method.toUpperCase();
  if (relativePath === '' || relativePath.includes('..') || relativePath.includes('\\')) {
    return false;
  }
  if (upper === 'POST') {
    return relativePath === 'videos' || relativePath === 'images';
  }
  if (upper === 'GET' || upper === 'HEAD') {
    return (
      relativePath === 'models' ||
      relativePath === 'videos/models' ||
      /^videos\/[^/]+$/.test(relativePath) ||
      /^videos\/[^/]+\/content$/.test(relativePath)
    );
  }
  return false;
}

function relativeApiPath(pathParam: string | string[] | undefined): string {
  const raw = Array.isArray(pathParam) ? pathParam.join('/') : pathParam || '';
  return raw
    .replace(/^\/+|\/+$/g, '')
    .replace(/^api\/v1\//, '');
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  applyCors(res);

  if (req.method === 'OPTIONS') {
    res.status(200).end();
    return;
  }

  try {
    const user = await requireUser(req, res);
    if (!user) return;

    const { key: apiKey } = readApiKey(req, user.role);
    if (!apiKey) {
      return res.status(500).json({
        error: 'API credentials not configured',
        message: missingKeyMessage(),
      });
    }

    const relativePath = relativeApiPath(req.query.path as string | string[] | undefined);
    if (!isAllowedRequest(req.method ?? 'GET', relativePath)) {
      return res.status(403).json({
        error: 'This OpenRouter proxy path is not available.',
      });
    }

    const upstreamPath = `${OPENROUTER_API_PREFIX}/${relativePath}`;

    console.log(`[OpenRouter Proxy] ${req.method} ${upstreamPath}`);

    // Forward the remaining query params (e.g. index=0 on content downloads).
    const forward = new URLSearchParams();
    for (const [key, value] of Object.entries(req.query)) {
      if (key === 'path') continue;
      if (Array.isArray(value)) {
        for (const entry of value) forward.append(key, entry);
      } else if (typeof value === 'string') {
        forward.append(key, value);
      }
    }
    const queryString = forward.toString();
    const upstreamUrl = `${OPENROUTER_ORIGIN}${upstreamPath}${
      queryString ? `?${queryString}` : ''
    }`;

    const headers = buildHeaders(apiKey);
    let body: string | undefined;

    if (req.method !== 'GET' && req.method !== 'HEAD' && req.body) {
      body = typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
    }

    const response = await fetch(upstreamUrl, {
      method: req.method as string,
      headers,
      body,
    });

    const contentType = response.headers.get('content-type') || '';

    // Video content endpoint streams binary - pass it straight through so the
    // browser can play it without buffering the whole clip as JSON.
    if (contentType.startsWith('video/') || contentType.startsWith('audio/')) {
      if (!response.ok) {
        const errorText = await response.text();
        return res.status(response.status).json({
          error: 'Upstream error',
          message: errorText.substring(0, 500),
        });
      }

      const buffer = await response.arrayBuffer();
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'private, max-age=3600');
      return res.status(200).send(Buffer.from(buffer));
    }

    const responseText = await response.text();
    let data: unknown;

    if (contentType.includes('application/json') || responseText.trim().startsWith('{')) {
      try {
        data = JSON.parse(responseText);
      } catch {
        data = { error: 'Invalid JSON response', raw: responseText.substring(0, 200) };
      }
    } else {
      data = { error: 'Non-JSON response from API', raw: responseText.substring(0, 200) };
    }

    return res.status(response.status).json(data);
  } catch (error) {
    console.error('[OpenRouter Proxy] Error:', error);
    return res.status(500).json({
      error: 'Proxy error',
      message: error instanceof Error ? error.message : 'Unknown error',
    });
  }
}
