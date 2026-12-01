import { AuthApiError, authRequest } from "./api";
import type { AuthCreditFields, AuthRole, AuthUser } from "./types";

export const CREDITS_EVENT_NAME = "openhiggsfield:credits" as const;
export const CENTS_PER_RAND = 100;
export const DEFAULT_GRANT_AMOUNT_CENTS = 1_000;
export const MIN_GRANT_AMOUNT_CENTS = 1;
export const MAX_GRANT_AMOUNT_CENTS = 100_000;

const GRANT_AMOUNT_ERROR =
  "Enter an amount from R0.01 to R1,000.00 with no more than 2 decimal places.";

const randFormatter = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const dateFormatter = new Intl.DateTimeFormat("en-ZA", {
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

export interface CreditUser {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  role: AuthRole;
  disabled: boolean;
  balanceCents: number;
  reservedCents: number;
  lifetimeGrantedCents: number;
  lifetimeSpentCents: number;
  createdAt: string;
  updatedAt: string;
  lastLoginAt: string | null;
}

export interface CreditTransaction {
  id: string;
  userId: string;
  actorId: string | null;
  type: string;
  amountCents: number;
  balanceAfterCents: number;
  reservedAfterCents: number;
  requestId: string | null;
  reason: string | null;
  metadata: unknown;
  createdAt: string;
}

export interface CreditUsersResponse {
  users: CreditUser[];
}

export interface CreditUserResponse {
  user: CreditUser;
}

export interface CreditTransactionsResponse {
  transactions: CreditTransaction[];
}

export interface GrantCreditsInput {
  emailOrUid: string;
  amountCents?: number;
  note?: string;
  requestId: string;
}

export interface AdminAccessInput {
  emailOrUid: string;
  disabled: boolean;
  note?: string;
}

export type CreditsEventDetail = AuthUser | CreditUser | Partial<AuthCreditFields>;

export type GrantAmountValidation =
  | { ok: true; amountCents: number; error?: never }
  | { ok: false; amountCents: number; error: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function invalidGrantAmount(error = GRANT_AMOUNT_ERROR): GrantAmountValidation {
  return { ok: false, amountCents: DEFAULT_GRANT_AMOUNT_CENTS, error };
}

/** Format integer ZAR cents with a fixed R prefix and two decimal places. */
export function formatCredits(cents: number): string {
  const value = Number.isFinite(cents) ? Math.round(cents) : 0;
  const sign = value < 0 ? "-" : "";
  return `${sign}R${randFormatter.format(Math.abs(value) / CENTS_PER_RAND)}`;
}

/** Reserved credits are not spendable, even if a stale balance would go negative. */
export function getAvailableCents(balance: {
  balanceCents?: number;
  reservedCents?: number;
}): number {
  const current = Number.isFinite(balance.balanceCents) ? Number(balance.balanceCents) : 0;
  const reserved = Number.isFinite(balance.reservedCents) ? Number(balance.reservedCents) : 0;
  return Math.max(0, current - reserved);
}

export function formatCreditDelta(cents: number): string {
  if (!Number.isFinite(cents) || cents === 0) return formatCredits(0);
  const sign = cents > 0 ? "+" : "-";
  return `${sign}${formatCredits(Math.abs(cents))}`;
}

/** Validate the API's integer-cent range. Missing or blank values default to R10. */
export function validateGrantAmountCents(value: unknown): GrantAmountValidation {
  let amountCents = DEFAULT_GRANT_AMOUNT_CENTS;

  if (typeof value === "string" && !value.trim()) {
    return { ok: true, amountCents };
  }

  if (value !== undefined && value !== null && value !== "") {
    if (typeof value === "number") {
      amountCents = value;
    } else if (typeof value === "string" && /^\d+$/.test(value.trim())) {
      amountCents = Number(value.trim());
    } else {
      return invalidGrantAmount("Enter a whole number of cents from 1 to 100,000.");
    }
  }

  if (
    !Number.isSafeInteger(amountCents) ||
    amountCents < MIN_GRANT_AMOUNT_CENTS ||
    amountCents > MAX_GRANT_AMOUNT_CENTS
  ) {
    return invalidGrantAmount("Enter a whole number of cents from 1 to 100,000.");
  }

  return { ok: true, amountCents };
}

/** Parse the dashboard's rand input into the integer cents expected by the API. */
export function parseGrantAmountRand(input: string): GrantAmountValidation {
  const value = input.trim();
  if (!value) return validateGrantAmountCents(undefined);
  if (!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(value)) {
    return invalidGrantAmount();
  }

  const [whole = "", fraction = ""] = value.split(".");
  const amountCents =
    Number(whole || 0) * CENTS_PER_RAND + Number(fraction.padEnd(2, "0"));
  return validateGrantAmountCents(amountCents);
}

export function createCreditsRequestId(): string {
  if (typeof globalThis.crypto?.randomUUID !== "function") {
    throw new AuthApiError(
      "Secure request IDs are unavailable in this browser. Open the dashboard over HTTPS and try again.",
      0,
    );
  }
  return globalThis.crypto.randomUUID();
}

export function creditsErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) return error.message;
  if (typeof error === "string" && error.trim()) return error;
  return "The credits request could not be completed. Please try again.";
}

export function formatCreditDate(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return "Never";
  const normalized =
    typeof value === "number" && Math.abs(value) < 1_000_000_000_000 ? value * 1000 : value;
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) return "Unknown";
  return dateFormatter.format(date);
}

/** Notify AuthProvider after a successful ledger mutation. */
export function emitCreditsUpdate(detail: CreditsEventDetail): boolean {
  if (typeof window === "undefined" || typeof window.CustomEvent !== "function") {
    return false;
  }
  window.dispatchEvent(new window.CustomEvent(CREDITS_EVENT_NAME, { detail }));
  return true;
}

function requireUser(payload: CreditUserResponse | null): CreditUser {
  if (!payload?.user || typeof payload.user.uid !== "string" || !payload.user.uid) {
    throw new AuthApiError("The credits service returned an invalid user. Please try again.");
  }
  return payload.user;
}

export async function searchAdminUsers(query = ""): Promise<CreditUser[]> {
  const params = new URLSearchParams({ q: query.trim() });
  const payload = await authRequest<CreditUsersResponse | null>(`/api/admin/users?${params}`);
  if (!payload || !Array.isArray(payload.users)) {
    throw new AuthApiError("The credits service returned an invalid user list. Please try again.");
  }
  return payload.users;
}

export async function grantAdminCredits(input: GrantCreditsInput): Promise<CreditUser> {
  const validation = validateGrantAmountCents(input.amountCents);
  if (!validation.ok) {
    throw new AuthApiError(validation.error ?? GRANT_AMOUNT_ERROR, 400);
  }

  const emailOrUid = input.emailOrUid.trim();
  if (!emailOrUid) throw new AuthApiError("Choose a user before granting credits.", 400);
  if (!input.requestId.trim()) throw new AuthApiError("A grant request ID is required.", 400);

  const payload = await authRequest<CreditUserResponse>("/api/admin/credits", {
    method: "POST",
    body: JSON.stringify({
      emailOrUid,
      amountCents: validation.amountCents,
      note: input.note?.trim() ?? "",
      requestId: input.requestId,
    }),
  });
  return requireUser(payload);
}

export async function setAdminAccess(input: AdminAccessInput): Promise<CreditUser> {
  const emailOrUid = input.emailOrUid.trim();
  if (!emailOrUid) throw new AuthApiError("Choose a user before changing access.", 400);

  const payload = await authRequest<CreditUserResponse>("/api/admin/access", {
    method: "POST",
    body: JSON.stringify({
      emailOrUid,
      disabled: input.disabled,
      note: input.note?.trim() ?? "",
    }),
  });
  return requireUser(payload);
}

export async function getAdminTransactions(
  userId: string,
  limit = 50,
): Promise<CreditTransaction[]> {
  const safeLimit = Number.isFinite(limit) ? Math.min(50, Math.max(1, Math.trunc(limit))) : 50;
  const params = new URLSearchParams({ userId, limit: String(safeLimit) });
  const payload = await authRequest<CreditTransactionsResponse | null>(
    `/api/admin/transactions?${params}`,
  );
  if (!payload || !Array.isArray(payload.transactions)) {
    throw new AuthApiError("The credits service returned invalid transactions. Please try again.");
  }
  return payload.transactions;
}

export function isCreditEventDetail(value: unknown): value is CreditsEventDetail {
  return isRecord(value) && ("uid" in value || "balanceCents" in value);
}
