/**
 * AI-influencer - single-process server
 *
 * Serves BOTH the frontend and the OpenRouter proxy, so `npm run dev` is the
 * only command you need. Running the app and the proxy separately is the
 * classic cause of "Failed to fetch": the Vite proxy returns an empty 500 when
 * nothing is listening on port 3001.
 *
 *   dev:  npm run dev        -> http://localhost:8080 (Vite middleware + proxy)
 *   prod: npm run build && npm start
 */

import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import fs from 'fs';
import { keyFingerprint, refreshEnvFile } from './server/provider-key.js';

dotenv.config();

const { registerGenerationRoutes } = await import('./server/generation.js');
const { registerSoundRoutes } = await import('./server/sound.js');
const { registerAuthRoutes, requireAuth } = await import('./server/auth-routes.js');
const { registerAdminRoutes } = await import('./server/admin-routes.js');
const { getFirebaseStatus, getFirestore, FirebaseConfigurationError } = await import('./server/firebase.js');
const { reserveCredits, settleCredits, refundCredits } = await import('./server/credits.js');
const { PricingError, estimateModelCostCents, usdToZarCents } = await import('./server/model-prices.js');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isProduction =
  process.env.NODE_ENV === 'production' || process.argv.includes('--prod');
const PREFERRED_PORT = Number(process.env.PORT) || (isProduction ? 3001 : 8080);
let PORT = PREFERRED_PORT;

/**
 * Loud crash reporting. A dev server that vanishes without a word is the
 * hardest failure to diagnose, so uncaught errors are printed with a banner
 * instead of disappearing into a closed terminal scrollback.
 */
process.on('unhandledRejection', (reason) => {
  console.error('');
  console.error('  !! Unhandled promise rejection - the server may be unstable !!');
  console.error('  ', reason instanceof Error ? reason.stack || reason.message : reason);
  console.error('');
});

process.on('uncaughtException', (error) => {
  console.error('');
  console.error('  !! Uncaught exception - stopping the server !!');
  console.error('  ', error.stack || error.message);
  console.error('');
  process.exit(1);
});

/**
 * Public HTTPS origin used to hand the driver video to OpenRouter.
 *
 * OpenRouter requires `input_references[].video_url.url` to be a real HTTPS
 * URL - base64 data URLs are rejected for video (images accept them, video
 * does not), and the Files API does not accept MP4 either. So true motion
 * transfer needs the clip to be fetchable from the public internet.
 *
 * Set this to your deployed origin, or any public HTTPS tunnel that forwards
 * to this server.
 */
const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/+$/, '');

const UPLOAD_DIR = path.join(__dirname, '.uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const OPENROUTER_ORIGIN = 'https://openrouter.ai';
const OPENROUTER_API_PREFIX = '/api/v1';

/** Values shipped in .env.example - never working keys. */
const PLACEHOLDER_KEYS = [
  'your_openrouter_api_key_here',
  'your_api_key',
  'sk-or-v1-',
];

const MISSING_KEY_MESSAGE =
  'OPENROUTER_API_KEY is missing or invalid. The administrator must set a fresh ' +
  'bare value (no quotes or spaces) in the server .env file and restart. ' +
  'Get a key from https://openrouter.ai/keys';

/**
 * Read and validate the API key.
 *
 * A key that is set but blank, whitespace-padded, quoted, or still the
 * placeholder is treated as missing. Forwarding `Bearer ` yields OpenRouter's
 * opaque "Missing Authentication header", which is very hard to debug.
 *
 * Admin BYOK: a key supplied by the administrator's browser (`x-openrouter-key`)
 * wins over the server's .env value. Tester requests always use the server key.
 * Both are sanitised the same way.
 */
function sanitizeKey(raw) {
  if (typeof raw !== 'string') return null;

  const key = raw.trim().replace(/^["']|["']$/g, '').trim();
  if (!key) return null;
  if (PLACEHOLDER_KEYS.includes(key)) return null;

  return key;
}

function readApiKey(req, user = req?.user) {
  refreshEnvFile();
  const allowByok = !user || user.role === 'admin';
  const fromHeader = allowByok ? sanitizeKey(req?.headers?.['x-openrouter-key']) : null;
  if (fromHeader) {
    return { key: fromHeader, source: 'byok' };
  }

  const fromEnv = sanitizeKey(process.env.OPENROUTER_API_KEY);
  if (fromEnv) {
    return { key: fromEnv, source: 'server' };
  }

  return { key: null, source: 'none' };
}

const app = express();

app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: '80mb' }));

/* Firebase Google auth registers before the protected API middleware. */
registerAuthRoutes(app, { isProduction });
registerAdminRoutes(app, { isProduction });

/* Every API except existing public media delivery requires a verified session.
   Upload file URLs must remain fetchable by OpenRouter, which does not
   have the browser's session cookie. Generation and provider routes are locked. */
app.use('/api', (req, res, next) => {
  const publicMediaRead =
    (req.method === 'GET' || req.method === 'HEAD') &&
    /^\/uploads\/(?:file|video)\/[^/]+\/?$/.test(req.path);
  if (publicMediaRead) return next();
  return requireAuth(req, res, next);
});

/* The studio: providers, async generation, uploads, content serving.
   REGISTER before any catch-all (added below for both modes). */
registerGenerationRoutes(app, {
  UPLOAD_DIR,
  GENERATED_DIR: path.join(UPLOAD_DIR, 'generated'),
  PUBLIC_URL,
  JOB_STORE: path.join(UPLOAD_DIR, 'jobs.json'),
});

/* Sound Studio — additive vision/script/audio endpoints for silent video uploads. */
registerSoundRoutes(app, { UPLOAD_DIR });

/** Liveness + config state, so the UI can explain itself before generating. */
app.get('/api/health', (req, res) => {
  const { key, source } = readApiKey(req);

  res.json({
    status: 'ok',
    service: 'ai-influencer',
    mode: isProduction ? 'production' : 'development',
    configured: !!key,
    // 'byok' when the caller supplied their own key, 'server' when .env did
    keySource: source,
    // When set, the driver video can be referenced by a real HTTPS URL
    publicUrl: PUBLIC_URL || null,
    canHostVideo: Boolean(PUBLIC_URL),
  });
});

/**
 * Accept a driver video so it can be served over HTTPS.
 * Raw body upload keeps this proxy-only - no third-party storage.
 */
app.post(
  '/api/uploads/video',
  express.raw({ type: ['video/*', 'application/octet-stream'], limit: '60mb' }),
  (req, res) => {
    const buffer = req.body;
    if (!buffer || !buffer.length) {
      return res.status(400).json({ error: 'Empty upload' });
    }

    const id = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
    const contentType = req.headers['content-type'] || 'video/mp4';
    const ext = contentType.includes('quicktime') ? 'mov' : contentType.includes('webm') ? 'webm' : 'mp4';
    const filename = `${id}.${ext}`;

    fs.writeFileSync(path.join(UPLOAD_DIR, filename), buffer);
    console.log(`[Upload] Stored ${filename} (${(buffer.length / 1048576).toFixed(2)}MB)`);

    res.json({
      id,
      size: buffer.length,
      contentType,
      // Without a public origin we can only hand back a relative path, which
      // OpenRouter will refuse. The client falls back to frame references.
      url: PUBLIC_URL ? `${PUBLIC_URL}/api/uploads/video/${id}` : null,
    });
  }
);

/** Serve an uploaded driver video. */
app.get('/api/uploads/video/:id', (req, res) => {
  const { id } = req.params;

  // Reject anything that is not a plain generated id
  if (!/^[a-z0-9-]+$/i.test(id)) {
    return res.status(400).json({ error: 'Invalid id' });
  }

  const match = fs
    .readdirSync(UPLOAD_DIR)
    .find((name) => name.startsWith(`${id}.`));

  if (!match) {
    return res.status(404).json({ error: 'Not found' });
  }

  const file = path.join(UPLOAD_DIR, match);
  const stat = fs.statSync(file);
  const contentType = match.endsWith('.webm')
    ? 'video/webm'
    : match.endsWith('.mov')
      ? 'video/quicktime'
      : 'video/mp4';

  // Range support: some fetchers stream rather than download in full
  const range = req.headers.range;
  if (range) {
    const matchRange = /bytes=(\d*)-(\d*)/.exec(range);
    if (matchRange) {
      const start = matchRange[1] ? parseInt(matchRange[1], 10) : 0;
      const end = matchRange[2] ? parseInt(matchRange[2], 10) : stat.size - 1;

      if (start < stat.size && end < stat.size && start <= end) {
        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
        res.setHeader('Content-Length', end - start + 1);
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Content-Type', contentType);
        return fs.createReadStream(file, { start, end }).pipe(res);
      }
    }
  }

  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Length', stat.size);
  res.setHeader('Accept-Ranges', 'bytes');
  fs.createReadStream(file).pipe(res);
});

/**
 * Proxy /api/openrouter/* to the OpenRouter API.
 * The client passes the upstream path as ?path=<path>.
 */
app.use('/api/openrouter', async (req, res) => {
  let accounting = null;
  try {
    const requestedKey = readApiKey(req);
    const adminCanUseByok = req.user.role === 'admin';
    const apiKey = adminCanUseByok
      ? requestedKey.key
      : sanitizeKey(process.env.OPENROUTER_API_KEY);
    const keySource = adminCanUseByok ? requestedKey.source : apiKey ? 'server' : 'none';
    if (!apiKey) {
      return res.status(500).json({
        error: 'API credentials not configured',
        message: MISSING_KEY_MESSAGE,
      });
    }

    const relativePath =
      String(req.query.path ?? '')
        .split('?')[0]
        .replace(/^\/+|\/+$/g, '') ||
      req.originalUrl
        .replace(/^\/api\/openrouter/, '')
        .split('?')[0]
        .replace(/^\/+|\/+$/g, '');

    if (!relativePath) {
      return res.status(400).json({
        error: 'Missing path',
        message:
          'Call this proxy with ?path=<upstream path>, e.g. ?path=videos/models',
      });
    }

    const method = String(req.method || 'GET').toUpperCase();
    const generationRequest =
      method === 'POST' && (relativePath === 'videos' || relativePath === 'images');
    const allowed =
      generationRequest ||
      (method === 'GET' &&
        (relativePath === 'models' ||
          relativePath === 'videos/models' ||
          /^videos\/[^/]+$/.test(relativePath) ||
          /^videos\/[^/]+\/content$/.test(relativePath)));
    if (!allowed) {
      return res.status(403).json({
        error: 'This OpenRouter proxy path is not available.',
      });
    }

    if (generationRequest) {
      const requestId = crypto.randomUUID();
      const surface = relativePath === 'images' ? 'image' : 'video';
      const costCents =
        req.user.role !== 'admin'
          ? estimateModelCostCents(req.body?.model, {
              duration: req.body?.duration,
              outputCount: req.body?.n ?? req.body?.num_outputs ?? 1,
              megapixelSeconds: req.body?.megapixel_seconds,
            }, { surface })
          : 0;
      const reservation = await reserveCredits(getFirestore(), {
        userId: req.user.uid,
        requestId,
        amountCents: costCents,
        provider: 'openrouter',
        providerModel: String(req.body?.model || ''),
        kind: surface,
        credentialSource: keySource,
        reason: 'Legacy motion generation reservation',
        metadata: { path: relativePath, estimatedCostCents: costCents },
      });
      accounting = { userId: req.user.uid, requestId };
      res.setHeader('X-Credits-Balance-Cents', String(reservation.user.balanceCents));
    }

    const upstreamPath = `${OPENROUTER_API_PREFIX}/${relativePath}`;
    const forward = new URLSearchParams(req.query);
    forward.delete('path');
    const queryString = forward.toString();
    const upstreamUrl = `${OPENROUTER_ORIGIN}${upstreamPath}${
      queryString ? `?${queryString}` : ''
    }`;
    const headers = {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    };

    if (process.env.OPENROUTER_SITE_URL) {
      headers['HTTP-Referer'] = process.env.OPENROUTER_SITE_URL;
    }
    if (process.env.OPENROUTER_APP_NAME) {
      headers['X-Title'] = process.env.OPENROUTER_APP_NAME;
    }

    const body =
      method !== 'GET' && method !== 'HEAD'
        ? JSON.stringify(req.body || {})
        : undefined;
    const response = await fetch(upstreamUrl, {
      method,
      headers,
      body,
    });
    const contentType = response.headers.get('content-type') || '';

    if (contentType.startsWith('video/') || contentType.startsWith('audio/')) {
      if (!response.ok) {
        if (accounting) {
          await refundCredits(getFirestore(), {
            ...accounting,
            reason: `Upstream returned ${response.status}`,
          });
          accounting = null;
        }
        return res.status(response.status).json({
          error: 'Upstream error',
          message: (await response.text()).substring(0, 500),
        });
      }

      const buffer = await response.arrayBuffer();
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'private, max-age=3600');
      return res.status(200).send(Buffer.from(buffer));
    }

    const responseText = await response.text();
    let data;
    try {
      data = JSON.parse(responseText);
    } catch {
      if (accounting) {
        await refundCredits(getFirestore(), {
          ...accounting,
          reason: 'OpenRouter returned an invalid JSON response',
        });
        accounting = null;
      }
      return res.status(response.status).json({
        error: 'Invalid JSON response from OpenRouter',
        raw: responseText.substring(0, 200),
      });
    }

    if (!response.ok) {
      if (accounting) {
        await refundCredits(getFirestore(), {
          ...accounting,
          reason: `Upstream returned ${response.status}`,
        });
        accounting = null;
      }
      return res.status(response.status).json(data);
    }

    if (accounting) {
      const reportedCost = Number(data?.usage?.cost);
      const actualCostCents =
        req.user.role !== 'admin' &&
        Number.isFinite(reportedCost) &&
        reportedCost >= 0
          ? usdToZarCents(reportedCost)
          : undefined;
      await settleCredits(getFirestore(), {
        ...accounting,
        costCents: actualCostCents,
        reason: 'Legacy motion generation accepted',
      });
      accounting = null;
    }

    return res.status(response.status).json(data);
  } catch (error) {
    if (accounting) {
      try {
        await refundCredits(getFirestore(), {
          ...accounting,
          reason: error instanceof Error ? error.message.slice(0, 1000) : 'Proxy request failed',
        });
      } catch (refundError) {
        console.error('[Credits] Could not refund legacy proxy request:', refundError.message);
      }
    }
    if (error instanceof FirebaseConfigurationError) {
      return res.status(503).json({ error: error.message });
    }
    if (error instanceof PricingError || error?.code) {
      return res.status(Number.isInteger(error.status) ? error.status : 400).json({
        error: error.message,
      });
    }
    console.error('[OpenRouter] Proxy error:', error);
    return res.status(502).json({
      error: 'Could not reach OpenRouter',
      message: error instanceof Error ? error.message : 'Unknown network error',
    });
  }
});

async function start() {
  if (isProduction) {
    const dist = path.join(__dirname, 'dist');
    if (!fs.existsSync(dist)) {
      console.error('dist/ not found. Run "npm run build" first.');
      process.exit(1);
    }
    app.use(express.static(dist));
    app.get(/.*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
  }

  // One HTTP server for everything: API routes, uploaded videos, the app,
  // and (in dev) Vite's HMR websocket. A second listener is exactly what
  // produced the old ERR_CONNECTION_REFUSED spam on port 24678.
  //
  // If the preferred port is taken (stale process, second terminal), walk
  // upward instead of exiting. The frontend uses relative URLs, so any port
  // works - the banner always prints the URL that is actually live.
  const httpServer = await listenWithFallback(PREFERRED_PORT);

  if (!isProduction) {
    // Run Vite in middleware mode behind the same server.
    //
    // hmr.server attaches Vite's websocket to OUR http server. Without it,
    // Vite opens a second listener on port 24678, which produces
    // ERR_CONNECTION_REFUSED spam in the console whenever that listener is
    // blocked, conflicted, or bound to a different loopback family.
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: {
        middlewareMode: true,
        hmr: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  printBanner();
}

/**
 * Bind to the preferred port, walking upward when it is taken.
 *
 * A taken port almost always means a stale copy of this server (or a second
 * terminal). Exiting forces the user to hunt PIDs; moving to the next free
 * port keeps them working, and the banner prints the live URL.
 */
function listenWithFallback(preferred, attempts = 10) {
  return new Promise((resolve, reject) => {
    const tryPort = (port, remaining) => {
      const server = app.listen(port, () => {
        if (port !== preferred) {
          console.log('');
          console.log(`  Port ${preferred} was busy - using ${port} instead.`);
          console.log('  Open the URL printed below, not the old tab.');
        }
        PORT = port;
        resolve(server);
      });

      server.on('error', (error) => {
        if (error.code === 'EADDRINUSE' && remaining > 0) {
          tryPort(port + 1, remaining - 1);
          return;
        }
        if (error.code === 'EADDRINUSE') {
          console.error('');
          console.error(
            `  Ports ${preferred}-${port} are all busy. Stop the other node ` +
              `processes and run "npm run dev" again.`
          );
          console.error('');
          process.exit(1);
        }
        reject(error);
      });
    };

    tryPort(preferred, attempts);
  });
}

function printBanner() {
  const { key, source } = readApiKey();
  console.log('');
  console.log(`  AI-influencer`);
  console.log(`  ------------------------------------------`);
  console.log(`  URL        http://localhost:${PORT}`);
  console.log(`  Mode       ${isProduction ? 'production' : 'development'}`);
  const firebase = getFirebaseStatus();
  console.log(
    `  Auth       ${
      firebase.configured
        ? `Firebase Google — ${firebase.projectId}`
        : 'NOT CONFIGURED — check secrets/serviceAccount.json'
    }`,
  );
  console.log(
    `  API key    ${
      key
        ? source === 'byok'
          ? 'supplied by the browser (BYOK)'
          : `configured in .env (${keyFingerprint(key) ?? 'no fingerprint'})`
        : 'MISSING - administrator must update .env'
    }`
  );
  console.log(`  Model      or-seedance-2-mini (480p, 4s, audio off)`);
  console.log(
    `  Providers  ${
      process.env.OPENROUTER_API_KEY
        ? 'OpenRouter — server key in .env'
        : 'none in .env; ask the administrator to configure one'
    }`,
  );
  console.log(
    `  Public URL ${PUBLIC_URL || 'not set - using frame-reference fallback'}`
  );
  if (!key) {
    console.log('');
    console.log(`  ${MISSING_KEY_MESSAGE}`);
  }
  if (!PUBLIC_URL) {
    console.log('');
    console.log('  Note: OpenRouter requires the driver video to be a public HTTPS');
    console.log('  URL. Without PUBLIC_URL the app samples frames from your video,');
    console.log('  which approximates motion instead of transferring it exactly.');
    console.log('');
    console.log('  For exact transfer, expose this server at a public HTTPS origin');
    console.log('  and set PUBLIC_URL to that origin.');
  }
  console.log('');
}

start();