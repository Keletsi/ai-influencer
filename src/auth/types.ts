export type AuthRole = "admin" | "user" | (string & {});

/** Ledger fields included on current auth users once credit support is enabled. */
export interface AuthCreditFields {
  balanceCents: number;
  reservedCents: number;
  lifetimeGrantedCents: number;
  lifetimeSpentCents: number;
  creditUpdatedAt: number;
}

/** The user record returned by the same-origin session endpoints. */
export interface AuthUser extends Partial<AuthCreditFields> {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  role: AuthRole;
  disabled: boolean;
  createdAt: string;
  updatedAt: string;
  lastLoginAt: string | null;
}

export interface AuthUserResponse {
  user: AuthUser | null;
}
