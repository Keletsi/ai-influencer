# Tester credits (ZAR)

The admin credit dashboard is at **`/credits`**. Administrators can also open it
from **Account menu → Credits dashboard**.

## Granting access

1. Sign in with the configured administrator Google account.
2. Open `/credits`.
3. Search for the tester's Google email, name, or Firebase UID.
4. Select the user.
5. Click **Grant R10** or enter a custom rand amount and optional note.
6. Confirm the grant.

New users start at **R0.00**. Credits are stored as integer rand cents, and the
admin grant is idempotent so a retried confirmation cannot grant twice.

## How generation charges work

- Balances and prices are shown in **rand**.
- The server reserves the model's displayed ZAR estimate before calling the
  provider. There is no markup.
- The exchange rate is `USD_TO_ZAR` (default **18.5**) and matches the studio's
  model-price labels.
- All priced OpenRouter catalog models with a computable ZAR estimate are
  supported, including Seedance, Wan, Hailuo, Veo, Grok, Runway, FLUX, HeyGen,
  and image models.
- Per-second models use the selected duration; image models use the output
  count. Models that require an unmeasured input size remain admin-only rather
  than receiving a guessed price.
- Successful runs settle against the provider's reported cost when available.
  Failed runs refund the reservation.
- Users cannot generate once their available balance is below the reservation.
  A provider-cost shortfall can make the balance negative until the admin tops
  it up.
- Non-admin testers always use the operator's backend provider key, even if a
  browser-saved key is present, so their ZAR balance is charged correctly.
- The configured administrator has unlimited credit access and may use BYOK.

## Rotating the provider key

Edit `OPENROUTER_API_KEY` in `.env` and save. The
server re-reads `.env` on the next provider request, so no restart is needed.
The startup banner and `/api/providers/health` show a key fingerprint such as
`sk-or-v1-8…e55b`; compare it with the key in your provider dashboard to confirm
the server is on the rotated key. Failed generations caused by a rejected key
are refunded automatically.

The Credits dashboard also shows available, reserved, lifetime granted, and
lifetime spent amounts, plus recent grants, reservations, settlements, and
refunds. Admins can suspend or restore access from the same page.

## Security

All balances, grants, roles, and ledger entries are server-owned. Firestore
rules deny direct browser writes. Users can read only their own profile,
ledger, and generation audit records; administrators can read all OpenHiggsfield
records. Legacy salon-cards profiles are excluded from this dashboard.
