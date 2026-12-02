<div align="center">

# OpenHiggsfield

**An AI video and image studio powered by OpenRouter, deployed on Vercel.**

Generate images, text-to-video, image-to-video and clip edits from one studio.  
Google sign-in, server-owned provider key, admin-granted credits, and a full run history.

[Live app](https://openhiggsfield-alpha.vercel.app) · [Structure map](docs/OpenHiggsfield-Deployed-Structure-Map.pdf) · [Authentication](AUTHENTICATION.md) · [Credits](CREDITS.md)

[![React](https://img.shields.io/badge/React-18-61dafb?logo=react&logoColor=white)](https://react.dev)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178c6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Vite](https://img.shields.io/badge/Vite-5-646cff?logo=vite&logoColor=white)](https://vite.dev)
[![Vercel](https://img.shields.io/badge/Deploy-Vercel-000?logo=vercel)](https://vercel.com)
[![Firebase](https://img.shields.io/badge/Auth-Firebase%20Google-ffca28?logo=firebase&logoColor=black)](https://firebase.google.com)
[![OpenRouter](https://img.shields.io/badge/Provider-OpenRouter-6d28d9)](https://openrouter.ai)

</div>

---

## What this is

OpenHiggsfield is a browser studio for OpenRouter's image and video models. It handles the full lifecycle of a paid generation:

- pick a model, prompt, settings and reference media;
- reserve a rand-denominated credit hold;
- submit to OpenRouter using the deployment's server key;
- poll the provider until the render is terminal;
- archive the result to Vercel Blob;
- settle the real provider cost, or refund the hold on failure;
- stream the result back through an authenticated content route.

The studio lives at `/`. The legacy motion-transfer page remains at `/motion`, and the Sound Studio UI at `/sound` is present but its hosted audio pipeline is deferred.

**Repository:** [Keletsi/ai-influencer](https://github.com/Keletsi/ai-influencer)  
**Production:** [openhiggsfield-alpha.vercel.app](https://openhiggsfield-alpha.vercel.app)

---

## Features

| Area | What it does |
| --- | --- |
| **Image generation** | Text-to-image and reference-guided images, with ZAR price estimates. |
| **Video generation** | Text-to-video and image-to-video across Seedance, Veo, Gemini Omni, Wan, Hailuo, Grok, Runway and FLUX models. |
| **Clip editing** | Video-to-video editing and upscaling, including Seedance source-following edits and FLUX Video Edit. |
| **Media workflow** | Browser uploads go directly to Vercel Blob; generated results are archived there and streamed back. |
| **History** | Gallery, favorites, downloads, prompt/settings reuse, and a server run log that restores finished runs. |
| **Recovery** | A failed delivery can be recovered by re-reading the provider instead of paying for a new render. |
| **Credits** | Admin-granted rand credits, per-user balances, reservation/settlement/refund ledger. |
| **Auth** | Google sign-in through Firebase, HTTP-only session cookies, disabled-account checks. |
| **Admin** | `/credits` dashboard for searching users, granting credits and reading the ledger. |
| **Provider key** | Server-side `OPENROUTER_API_KEY`; members never need a browser key. Admin BYOK is optional. |

---

## Stack

| Layer | Technology |
| --- | --- |
| Frontend | React 18, TypeScript, Vite 5, Tailwind CSS, Radix/shadcn UI, Zustand |
| Hosting | Vercel (static SPA + Vercel Functions) |
| Auth | Firebase Authentication (Google), Firebase Admin SDK |
| Data | Firestore (`users`, `generationJobs`, `generations`, `creditTransactions`) |
| Media | Vercel Blob (public HTTPS uploads and archived results) |
| Provider | OpenRouter (`/images`, `/videos`, `/videos/models`) |
| Local server | Express + Vite middleware (`server.js`) |
| Tests | Vitest |

---

## Architecture

```mermaid
flowchart LR
  B["Browser<br/>React + Vite"] -->|"session cookie"| V["Vercel Functions<br/>api/studio + admin/auth"]
  V -->|"jobs, credits, profiles"| F[("Firestore")]
  V -->|"server-side OpenRouter key"| O["OpenRouter<br/>images / videos"]
  B -->|"short-lived upload token"| L[("Vercel Blob<br/>public HTTPS")]
  V -->|"archive results"| L
  O -->|"fetch public source clip"| L
  V -->|"authenticated stream"| B
```

The illustrated version is a two-page A3 PDF:

**[OpenHiggsfield — Deployed Structure Map](docs/OpenHiggsfield-Deployed-Structure-Map.pdf)**

### Why the deployment looks like this

- **Vercel Functions freeze after responding.** There is no background worker, so jobs live in Firestore and the browser's status polls advance them.
- **Vercel Hobby allows 12 functions.** This deployment uses 10. The studio's public routes are rewritten into one `api/studio` dispatcher; new routes must be consolidated rather than added as separate files.
- **Vercel Blob gives OpenRouter the public HTTPS URL it requires.** Blob is public by design. The studio reads it back through `/api/generate/content/...`, which requires a signed-in owner (or admin).
- **The provider key never reaches the browser.** Members always spend the deployment key. Only the configured admin may use a browser-held BYOK key.

---

## How a run works

1. **Sign in** — Google → Firebase → HTTP-only session cookie; the profile is loaded from Firestore.
2. **Compose** — choose a model and settings; `assemblePlane()` builds the request and shows a ZAR estimate.
3. **Reserve** — `reserveCredits()` creates a hold. Admin runs bypass the ledger; member runs do not.
4. **Submit** — `POST /api/generate` validates the plane, creates a `generationJobs` document, and submits to OpenRouter.
5. **Poll** — `watchRequest()` batches status requests; the server claims a short lease and asks OpenRouter once per active job.
6. **Archive** — a completed provider output is downloaded into `results/` on Vercel Blob.
7. **Settle or refund** — actual provider usage is converted to ZAR cents and settled; failures and timeouts release the hold.
8. **View** — the authenticated content route streams the archived media to the gallery, viewer and download action.

Video edits follow the source clip: Seedance edits omit `aspect_ratio` and `duration` (source must be 4–30s); FLUX Video Edit preserves the source geometry and uses a flat video hold.

---

## Credits and admin access

- The admin dashboard is at **`/credits`**.
- New users start at **R0.00**. Only the configured `ADMIN_EMAIL` can grant credits.
- `available = balance - reserved` is what a member can spend.
- Admin generations are free and bypass the credit ledger.
- Provider billing is in USD; the app prices and charges in ZAR cents using `USD_TO_ZAR` (default `18.5`).
- Successful runs settle against the provider's reported cost. Failed runs refund the reservation.
- Source-following edits charge by the source clip's actual length, so a final charge can differ from the short-duration estimate.

See **[CREDITS.md](CREDITS.md)** for the full policy.

---

## Authentication

See **[AUTHENTICATION.md](AUTHENTICATION.md)** for the full flow and Firestore rules.

Required pieces:

- Firebase project with **Google** sign-in enabled.
- Firebase web config in `VITE_FIREBASE_*` (public identifiers, safe for the browser).
- Service account JSON for the server, either at `secrets/serviceAccount.json` (`FIREBASE_SERVICE_ACCOUNT`) or inline as `FIREBASE_SERVICE_ACCOUNT_JSON` on Vercel.
- `ADMIN_EMAIL` set to the administrator's Google account.

---

## Quick start

Requirements: **Node.js 20+**, a Firebase project with Google sign-in + Firestore, an OpenRouter key, and (for deployment) a Vercel account with Blob storage.

```bash
git clone https://github.com/Keletsi/ai-influencer.git
cd ai-influencer
npm install

cp .env.example .env
# Fill in OpenRouter, Firebase web config, admin email and service-account path.
# Put the Firebase service account at secrets/serviceAccount.json (gitignored).

npm run firebase:rules -- --project <firebase-project-id> --confirm
npm run dev
```

Open **http://localhost:8080**.

The local server runs the Express API and Vite middleware together. Do not start a separate proxy on another port.

### Local development notes

- Images and local uploads work through the Express server.
- **Video editing needs a public HTTPS source clip.** OpenRouter cannot reach `localhost`. Either test clip edits on the deployed app (Vercel Blob) or expose the local server through an HTTPS tunnel and set `PUBLIC_URL` to the tunnel origin.
- The deployed app uses Vercel Blob automatically; local development falls back to the Express upload store.
- The admin can generate with only `OPENROUTER_API_KEY` configured; no browser key is required.

---

## Environment variables

Copy `.env.example` to `.env` for local development. Never commit `.env` or `secrets/`.

| Variable | Scope | Required | Purpose |
| --- | --- | --- | --- |
| `OPENROUTER_API_KEY` | Server | Yes | Deployment key used by the generation API and proxy. |
| `OPENROUTER_SITE_URL` | Server | No | Optional OpenRouter attribution header. |
| `OPENROUTER_APP_NAME` | Server | No | Optional OpenRouter attribution header. |
| `VITE_OPENROUTER_API_BASE_URL` | Client | No | Proxy base; defaults to `/api/openrouter`. |
| `VITE_FIREBASE_API_KEY` | Client | Yes | Public Firebase web config. |
| `VITE_FIREBASE_AUTH_DOMAIN` | Client | Yes | Public Firebase web config. |
| `VITE_FIREBASE_PROJECT_ID` | Client | Yes | Public Firebase web config. |
| `VITE_FIREBASE_APP_ID` | Client | Yes | Public Firebase web config. |
| `VITE_FIREBASE_STORAGE_BUCKET` | Client | Yes | Public Firebase web config. |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | Client | Yes | Public Firebase web config. |
| `FIREBASE_SERVICE_ACCOUNT` | Server | Local | Path to the service-account JSON, e.g. `./secrets/serviceAccount.json`. |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | Server | Production | Inline service-account JSON for Vercel. |
| `BLOB_READ_WRITE_TOKEN` | Server | Production | Vercel Blob token. Created when the Blob store is linked. |
| `ADMIN_EMAIL` | Server | Yes | Google account allowed into `/credits` and admin APIs. |
| `USD_TO_ZAR` | Server | No | ZAR per USD for price labels and credit charges; default `18.5`. |
| `PUBLIC_URL` | Server | Local optional | Public HTTPS origin for locally served clips. |
| `PORT` | Server | No | Local server port; `8080` in development, `3001` with `npm start`. |

`VITE_` values are compiled into the browser bundle. They must only contain public identifiers — never provider keys, service-account JSON or Blob tokens.

---

## Deployment (Vercel)

1. **Import the repository** into Vercel. Vercel detects Vite.
2. **Build settings:** build command `npm run build`, output directory `dist`.
3. **Add environment variables** for Production:
   - `OPENROUTER_API_KEY`
   - `OPENROUTER_SITE_URL` / `OPENROUTER_APP_NAME` (optional)
   - `FIREBASE_SERVICE_ACCOUNT_JSON` (paste the service-account JSON)
   - `BLOB_READ_WRITE_TOKEN`
   - `ADMIN_EMAIL`
   - `USD_TO_ZAR`
   - all `VITE_FIREBASE_*` values
4. **Create a public Blob store** (if one is not linked yet):
   ```bash
   npx vercel blob create-store openhiggsfield-media --access public
   ```
   Link it to the project. Vercel adds `BLOB_READ_WRITE_TOKEN`.
5. **Deploy Firestore rules/indexes:**
   ```bash
   npm run firebase:rules -- --project <firebase-project-id> --confirm
   ```
6. **Deploy:**
   ```bash
   npx vercel deploy --prod
   ```

Environment changes only affect new deployments; redeploy after changing them.

### Routing and the function cap

`vercel.json` rewrites the studio's public API paths into one `api/studio` function and adds the SPA fallback. The current deployment has **10 Vercel Functions** (limit: 12 on Hobby):

```
api/health.ts
api/openrouter.ts
api/studio/index.ts          # submit, status, runs, recover, content, uploads, health
api/admin/access.ts
api/admin/credits.ts
api/admin/transactions.ts
api/admin/users.ts
api/auth/google.ts
api/auth/logout.ts
api/auth/me.ts
```

If you add a route, fold it into the existing dispatcher instead of creating another function.

---

## Project structure

```text
api/                    Vercel Functions
  _auth.ts              shared bearer/session verification
  _blob-store.ts        Vercel Blob helpers
  studio/index.ts       studio dispatcher (generate, status, runs, recover, content, uploads)
  admin/                admin users/credits/transactions/access endpoints
  auth/                 Google sign-in, logout, session profile
  health.ts             deployment health
  openrouter.ts         signed-in OpenRouter proxy

server/                 Express server + shared domain logic
  generation.js         local generation routes and job runner
  credits.js            reserve / settle / refund / grant ledger
  model-prices.js       USD → ZAR catalog pricing
  auth-routes.js        Firebase session helpers
  admin-routes.js       admin API logic
  firebase.js           Firebase Admin initialization
  video-body.js         OpenRouter video request builder
  sound.js              local Sound Studio routes (not hosted on Vercel)

src/
  studio/               studio UI: composer, gallery, settings, media tray, model picker
  generation/           catalog, platform client, polling, upload, credentials, stores
  auth/                 AuthProvider, Firebase client, credits events
  pages/                Studio, Motion transfer, Sound Studio, Credits
  components/           shared UI

tests/                  API tests (Vercel handlers, generation core, catalog)
docs/                   documentation and the structure-map PDF
server.js               local Express + Vite server
vercel.json             API rewrites + SPA fallback
```

---

## Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start the Express API + Vite middleware on `http://localhost:8080`. |
| `npm run build` | Build the production SPA into `dist/`. |
| `npm start` | Run the production Express server on port `3001`. |
| `npm run preview` | Preview the built Vite app. |
| `npm test` | Run the full Vitest suite. |
| `npm run test:watch` | Run Vitest in watch mode. |
| `npm run lint` | Run ESLint. |
| `npm run firebase:rules` | Deploy Firestore rules and indexes. |
| `npx vercel deploy --prod` | Deploy the current working tree to Vercel production. |

---

## Quality checks

```bash
npm test          # 170 tests at the time of writing
npm run lint      # 0 errors; a few UI fast-refresh warnings
npm run build     # production bundle
```

The suite covers auth/session handling, credit reservation and settlement, model pricing, generation validation, Seedance/Flux edit rules, media helpers, catalog constraints and the Vercel handlers.

---

## Security model

- Provider, Firebase Admin and Blob secrets are **server-only**.
- `VITE_*` values are public by definition; never put a secret behind a `VITE_` prefix.
- Session cookies are HTTP-only; cookie-backed mutations are same-origin checked.
- `/api/generate/content/...` checks job ownership (admins may read all runs).
- Vercel Blob is public because OpenRouter must fetch clips and results. Treat Blob URLs as public media, not as an access-control boundary.
- `.env`, `.env.local` and `secrets/` are gitignored. Never commit them.
- If you find a vulnerability, use GitHub's private vulnerability reporting rather than a public issue.

---

## Documentation

| Document | What it covers |
| --- | --- |
| [Deployed Structure Map (PDF)](docs/OpenHiggsfield-Deployed-Structure-Map.pdf) | Illustrated two-page map of the live stack and one generation journey. |
| [Authentication](AUTHENTICATION.md) | Google sign-in, session cookies, Firestore profiles and admin identity. |
| [Credits](CREDITS.md) | Granting credits, balances, reservation, settlement and refunds. |
| [Contributing](CONTRIBUTING.md) | Branch, test and pull-request workflow. |
| [License](LICENSE) | MIT terms. |

---

## Known limitations

- **Sound Studio** (`/sound`) is deferred: the audio pipeline needs Python and ffmpeg and is not part of the Vercel deployment.
- **Video edits** require a source clip of **4–30 seconds**. Seedance edits inherit the source ratio and duration; the composer hides ratio/duration for those runs. FLUX Video Edit preserves the source geometry.
- **FLUX Video Upscale** is admin-only until its input megapixel-seconds are measured for pricing.
- **Local video editing** needs a public HTTPS tunnel because OpenRouter cannot fetch `localhost`.
- **Model availability** is controlled by OpenRouter. A cataloged model that is not currently served will fail upstream and refund the hold.
- **Function cap:** the Hobby plan allows 12 functions; this repo uses 10. Consolidate new routes into `api/studio`.
- **Older docs:** `docs/DEPLOYMENT.md`, `docs/SETUP-GUIDE.md` and `docs/DATABASE.md` describe the earlier Kling/Supabase version and are kept only for reference. They do not describe the live Firebase/Firestore/Blob/OpenRouter stack.

---

## Contributing

1. Fork the repository and create a feature branch.
2. Run `npm test`, `npm run lint` and `npm run build` before opening a pull request.
3. Keep server secrets out of commits and screenshots.
4. See [CONTRIBUTING.md](CONTRIBUTING.md) and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

---

## License

MIT — see [LICENSE](LICENSE).

<div align="center">
  <sub>Built with React, Vite, Firebase, Vercel Blob and OpenRouter.</sub>
</div>
