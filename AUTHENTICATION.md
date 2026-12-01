# Google authentication

OpenHiggsfield uses Firebase Authentication for **Sign in with Google**. The
provider key and generation UI are unchanged; authentication is an additive
layer around the existing app.

## Account flow

1. The browser signs in with Google through the Firebase web SDK.
2. The browser sends the resulting Firebase ID token to `POST /api/auth/google`.
3. The server verifies the token, requires a verified Google account, and
   creates or updates `users/{firebaseUid}` in Firestore.
4. The server issues a 14-day HttpOnly, SameSite=Lax session cookie.
5. Protected API requests verify that session and reject disabled accounts.
6. Signing out clears both the server session and the Firebase browser session.

New users start with `role: "user"`, `disabled: false`, and no administrator
access. `ADMIN_EMAIL` is server-controlled and defaults to
`ThabisoKeletsi@gmail.com`; that Google account receives `role: "admin"` on its
first successful sign-in.

## Configuration

The local `.env` and git-ignored `secrets/serviceAccount.json` have already been
configured from the existing Firebase project. The `VITE_FIREBASE_*` values are
public web-app identifiers. The service-account JSON is a server secret and must
never be given a `VITE_` prefix or committed to Git.

For another deployment, set:

```dotenv
VITE_FIREBASE_API_KEY=...
VITE_FIREBASE_AUTH_DOMAIN=your-project.firebaseapp.com
VITE_FIREBASE_PROJECT_ID=your-project-id
VITE_FIREBASE_APP_ID=...
VITE_FIREBASE_STORAGE_BUCKET=...
VITE_FIREBASE_MESSAGING_SENDER_ID=...
ADMIN_EMAIL=admin@example.com
FIREBASE_SERVICE_ACCOUNT=./secrets/serviceAccount.json
```

Hosted deployments can use `FIREBASE_SERVICE_ACCOUNT_JSON` instead of a local
file path.

## Firebase console checklist

1. Open **Authentication → Sign-in method** and enable **Google**.
2. Under **Authentication → Settings → Authorized domains**, add every deployed
   domain (for example, `openhiggsfield.com`). `localhost` is available by
   default for local development.
3. Keep the Firebase web API key restricted to the required Identity Toolkit
   APIs and authorized domains where supported.
4. Deploy the included rules with
   `npm run firebase:rules -- --project <project-id> --confirm` after reviewing
   `firestore.rules`.

## Firestore access

- The browser can read only its own `users/{uid}` profile.
- Administrators can read user profiles.
- Clients cannot create, edit, or delete profiles, roles, or account status.
- Profile mutations happen only through the verified server session.
- Generation job status, history, content, and recovery are owner-checked;
  legacy jobs without an owner are visible only to the administrator.
- All other collections, including the old `salons` collection, are denied by
  default.

## Current project status

The copied Firebase project (`sales-e3bda`) has Google sign-in enabled and an
existing Firestore Native database in `us-east4`. The authentication rules in
this repository have been deployed. Local development uses `localhost`, which
is already an authorized domain.

Credit billing is enabled separately in rand-denominated tester balances. See
[CREDITS.md](./CREDITS.md) for the admin dashboard and pricing rules.
