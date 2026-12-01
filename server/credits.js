import { publicUserProfile } from "./auth-routes.js";

export const CENTS_PER_ZAR = 100;
export const CREDIT_TRANSACTION_TYPES = Object.freeze([
  "grant",
  "reservation",
  "settlement",
  "refund",
  "adjustment",
]);

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const USER_SCAN_LIMIT = 1_000;
const TRANSACTION_SCAN_LIMIT = 200;
const SENSITIVE_KEY = /(?:api[-_]?key|authorization|credential|password|secret|token)/i;

export class CreditError extends Error {
  constructor(message, status = 400, code = "CREDIT_ERROR", details = {}) {
    super(message);
    this.name = "CreditError";
    this.status = status;
    this.statusCode = status;
    this.code = code;
    this.details = details;
  }
}

export class InsufficientCreditsError extends CreditError {
  constructor({ requiredCents, availableCents, settlement = false }) {
    const action = settlement ? "Settling this generation requires" : "This request requires";
    super(
      `${action} ${formatRand(requiredCents)}, but only ${formatRand(availableCents)} is available. Add credits and try again.`,
      402,
      "INSUFFICIENT_CREDITS",
      { requiredCents, availableCents },
    );
    this.name = "InsufficientCreditsError";
  }
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validUid(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 128 && !value.includes("/");
}

function requireUid(value, field = "userId") {
  if (!validUid(value)) throw new CreditError(`${field} must be a valid user ID.`);
  return value;
}

function normalizeEmail(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

export function isUuid(value) {
  return typeof value === "string" && UUID_PATTERN.test(value.trim());
}

function requireUuid(value, field = "requestId") {
  if (!isUuid(value)) throw new CreditError(`${field} must be a UUID.`);
  return value.trim().toLowerCase();
}

function requirePositiveInteger(value, field) {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new CreditError(`${field} must be a positive integer.`);
  }
  return value;
}

function requireNonNegativeInteger(value, field) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new CreditError(`${field} must be a non-negative integer.`);
  }
  return value;
}

function requireCostCents(value) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new CreditError("costCents must be a non-negative integer.");
  }
  return value;
}

function nonNegativeInteger(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

function safeSum(left, right, field, { allowNegative = false } = {}) {
  const result = left + right;
  if (!Number.isSafeInteger(result) || (!allowNegative && result < 0)) {
    throw new CreditError(`${field} would exceed the supported credit range.`, 409, "CREDIT_RANGE");
  }
  return result;
}

function formatRand(cents) {
  return `R${(cents / CENTS_PER_ZAR).toFixed(2)}`;
}

function timestamp(value = new Date()) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new CreditError("Could not determine the ledger timestamp.");
  return date.toISOString();
}

function nowValue(options) {
  return timestamp(options.now ? options.now() : new Date());
}

function stringValue(value, maxLength = 200) {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

function sanitizeMetadata(value, depth = 0, seen = new WeakSet()) {
  if (!isRecord(value) || depth > 4 || seen.has(value)) return {};
  seen.add(value);
  const output = {};
  for (const [key, entry] of Object.entries(value).slice(0, 50)) {
    if (SENSITIVE_KEY.test(key)) {
      output[key] = "[REDACTED]";
      continue;
    }
    if (entry === null || typeof entry === "boolean") {
      output[key] = entry;
    } else if (typeof entry === "string") {
      output[key] = entry.slice(0, 4_000);
    } else if (typeof entry === "number" && Number.isFinite(entry)) {
      output[key] = entry;
    } else if (entry instanceof Date && !Number.isNaN(entry.getTime())) {
      output[key] = entry.toISOString();
    } else if (Array.isArray(entry) && depth < 4) {
      output[key] = entry.slice(0, 100).map((item) => {
        if (item === null || ["string", "number", "boolean"].includes(typeof item)) return item;
        if (isRecord(item)) return sanitizeMetadata(item, depth + 1, seen);
        return null;
      });
    } else if (isRecord(entry) && depth < 4) {
      output[key] = sanitizeMetadata(entry, depth + 1, seen);
    }
  }
  seen.delete(value);
  return output;
}

function isOpenHiggsfieldProfile(data, uid) {
  return (
    isRecord(data) &&
    data.authProvider === "google.com" &&
    validUid(data.uid) &&
    data.uid === uid
  );
}

function snapshotData(snapshot) {
  return snapshot?.exists && isRecord(snapshot.data()) ? snapshot.data() : null;
}

function snapshotId(snapshot, ref) {
  return snapshot?.id ?? ref?.id ?? String(ref?.path ?? "").split("/").at(-1);
}

function openProfileFromSnapshot(snapshot, ref, uid) {
  const data = snapshotData(snapshot);
  return isOpenHiggsfieldProfile(data, uid) ? data : null;
}

function requireOpenProfile(snapshot, ref, uid) {
  const profile = openProfileFromSnapshot(snapshot, ref, uid);
  if (!profile) throw new CreditError("OpenHiggsfield user not found.", 404, "USER_NOT_FOUND");
  return profile;
}

function creditState(profile) {
  const state = {
    balanceCents: Number.isSafeInteger(profile.balanceCents) ? profile.balanceCents : 0,
    reservedCents: nonNegativeInteger(profile.reservedCents),
    lifetimeGrantedCents: nonNegativeInteger(profile.lifetimeGrantedCents),
    lifetimeSpentCents: nonNegativeInteger(profile.lifetimeSpentCents),
  };
  if (state.reservedCents > Math.max(0, state.balanceCents)) {
    throw new CreditError(
      "This user's reserved credits exceed their balance. Correct the account before continuing.",
      409,
      "INVALID_CREDIT_STATE",
    );
  }
  return state;
}

function ledgerRecord({ type, userId, actorId, amountCents, balanceAfterCents, reservedAfterCents, requestId, reason, metadata, createdAt }) {
  return {
    userId,
    actorId,
    type,
    amountCents,
    balanceAfterCents,
    reservedAfterCents,
    requestId,
    reason,
    metadata: sanitizeMetadata(metadata),
    createdAt,
  };
}

function generationRecord({ userId, actorId, requestId, amountCents, provider, providerModel, kind, credentialSource, metadata, bypassed, createdAt }) {
  return {
    userId,
    actorId,
    requestId,
    provider,
    providerModel,
    kind,
    credentialSource,
    status: "reserved",
    reservedCents: amountCents,
    chargedCents: 0,
    actualCostCents: null,
    bypassed,
    metadata: sanitizeMetadata(bypassed ? { ...metadata, creditBypass: true } : metadata),
    createdAt,
    updatedAt: createdAt,
  };
}

function transactionWithId(snapshot, ref) {
  const data = snapshotData(snapshot);
  return data ? { id: snapshotId(snapshot, ref), ...data } : null;
}

function resultFor({ profile, generation, transaction = null, bypassed = false, idempotent = false }) {
  return {
    user: publicUserProfile(profile),
    generation,
    transaction,
    bypassed,
    idempotent,
  };
}

function generationResult(generation, profile, transaction = null, bypassed = false, idempotent = false) {
  return resultFor({ profile, generation, transaction, bypassed, idempotent });
}

function assertSameGeneration(existing, userId) {
  if (existing.userId !== userId) {
    throw new CreditError(
      "This requestId was already used for a different generation.",
      409,
      "REQUEST_ID_CONFLICT",
    );
  }
}

function requireReservedGeneration(generation) {
  if (!generation || generation.status !== "reserved") {
    throw new CreditError(
      generation?.status === "refunded"
        ? "This generation reservation has already been refunded."
        : "This generation has no active credit reservation.",
      409,
      "INVALID_RESERVATION_STATE",
    );
  }
}

/**
 * Atomically earmarks existing cents as a reservation and creates
 * generations/{requestId}. Server-owned admin roles bypass balances, but still
 * receive the same audit document. Existing requestIds are no-ops.
 */
export async function reserveCredits(db, input = {}, options = {}) {
  const userId = requireUid(input.userId);
  const requestId = requireUuid(input.requestId);
  const amountCents = requireNonNegativeInteger(input.amountCents, "amountCents");
  const actorId = input.actorId ? requireUid(input.actorId, "actorId") : userId;
  const reason = stringValue(input.reason, 1_000);
  const metadata = sanitizeMetadata(input.metadata);
  const userRef = db.doc(`users/${userId}`);
  const generationRef = db.doc(`generations/${requestId}`);
  const transactionRef = db.doc(`creditTransactions/reservation-${requestId}`);
  const createdAt = nowValue(options);

  return db.runTransaction(async (transaction) => {
    const userSnapshot = await transaction.get(userRef);
    const profile = requireOpenProfile(userSnapshot, userRef, userId);
    if (profile.disabled === true) {
      throw new CreditError("This account is disabled.", 403, "USER_DISABLED");
    }

    const generationSnapshot = await transaction.get(generationRef);
    const existingGeneration = snapshotData(generationSnapshot);
    if (existingGeneration) {
      assertSameGeneration(existingGeneration, userId);
      if (existingGeneration.reservedCents !== amountCents) {
        throw new CreditError(
          "This requestId was already used for a different reservation amount.",
          409,
          "REQUEST_ID_CONFLICT",
        );
      }
      const existingTransaction = await transaction.get(transactionRef);
      return generationResult(
        existingGeneration,
        profile,
        transactionWithId(existingTransaction, transactionRef),
        existingGeneration.bypassed === true,
        true,
      );
    }

    const markerSnapshot = await transaction.get(transactionRef);
    if (markerSnapshot.exists) {
      throw new CreditError(
        "This reservation marker exists without its generation audit record.",
        409,
        "INCONSISTENT_CREDIT_LEDGER",
      );
    }

    const generation = generationRecord({
      userId,
      actorId,
      requestId,
      amountCents,
      provider: stringValue(input.provider, 100),
      providerModel: stringValue(input.providerModel, 300),
      kind: stringValue(input.kind, 100),
      credentialSource: stringValue(input.credentialSource, 100),
      metadata,
      bypassed: profile.role === "admin",
      createdAt,
    });

    if (profile.role === "admin") {
      transaction.create(generationRef, generation);
      return generationResult(generation, profile, null, true, false);
    }

    const state = creditState(profile);
    const availableCents = state.balanceCents - state.reservedCents;
    if (amountCents > 0 && amountCents > availableCents) {
      throw new InsufficientCreditsError({ requiredCents: amountCents, availableCents });
    }

    const balanceAfterCents = state.balanceCents;
    const reservedAfterCents = state.reservedCents + amountCents;
    transaction.update(userRef, {
      reservedCents: reservedAfterCents,
      creditUpdatedAt: createdAt,
    });
    transaction.create(
      transactionRef,
      ledgerRecord({
        type: "reservation",
        userId,
        actorId,
        amountCents: 0,
        balanceAfterCents,
        reservedAfterCents,
        requestId,
        reason,
        metadata,
        createdAt,
      }),
    );
    transaction.create(generationRef, generation);
    return generationResult(
      generation,
      { ...profile, balanceCents: balanceAfterCents, reservedCents: reservedAfterCents },
      null,
      false,
      false,
    );
  });
}

/**
 * Settles an active reservation. Without costCents the full reservation is
 * charged. Otherwise the exact integer cent cost is charged and any difference
 * is returned to available balance. A provider-cost shortfall is finalized as
 * a negative safe-integer balance; future paid reservations are blocked.
 */
export async function settleCredits(db, input = {}, options = {}) {
  const userId = requireUid(input.userId);
  const requestId = requireUuid(input.requestId);
  const actorId = input.actorId ? requireUid(input.actorId, "actorId") : userId;
  const hasActualCost = input.costCents !== undefined && input.costCents !== null;
  const actualCostCents = hasActualCost ? requireCostCents(input.costCents) : null;
  const metadata = sanitizeMetadata(input.metadata);
  const userRef = db.doc(`users/${userId}`);
  const generationRef = db.doc(`generations/${requestId}`);
  const transactionRef = db.doc(`creditTransactions/settlement-${requestId}`);
  const updatedAt = nowValue(options);

  return db.runTransaction(async (transaction) => {
    const generationSnapshot = await transaction.get(generationRef);
    const generation = snapshotData(generationSnapshot);
    if (!generation) throw new CreditError("Generation reservation not found.", 404, "RESERVATION_NOT_FOUND");
    assertSameGeneration(generation, userId);

    const userSnapshot = await transaction.get(userRef);
    const profile = requireOpenProfile(userSnapshot, userRef, userId);
    if (generation.status === "settled") {
      const existingTransaction = await transaction.get(transactionRef);
      return generationResult(
        generation,
        profile,
        transactionWithId(existingTransaction, transactionRef),
        generation.bypassed === true,
        true,
      );
    }
    requireReservedGeneration(generation);

    const reservedCents = nonNegativeInteger(generation.reservedCents);
    const chargedCents = actualCostCents ?? reservedCents;
    const generationPatch = {
      status: "settled",
      chargedCents,
      actualCostCents,
      metadata: sanitizeMetadata({ ...generation.metadata, ...metadata }),
      updatedAt,
    };

    if (generation.bypassed === true) {
      transaction.update(generationRef, generationPatch);
      return generationResult({ ...generation, ...generationPatch }, profile, null, true, false);
    }

    const markerSnapshot = await transaction.get(transactionRef);
    if (markerSnapshot.exists) {
      throw new CreditError(
        "This settlement marker exists without a completed generation audit record.",
        409,
        "INCONSISTENT_CREDIT_LEDGER",
      );
    }

    const state = creditState(profile);
    if (state.reservedCents < reservedCents) {
      throw new CreditError(
        "The user's active reservation total is lower than this generation's hold.",
        409,
        "INCONSISTENT_CREDIT_LEDGER",
      );
    }
    const balanceAfterCents = safeSum(state.balanceCents, -chargedCents, "balanceCents", {
      allowNegative: true,
    });
    const reservedAfterCents = state.reservedCents - reservedCents;
    const lifetimeSpentCents = safeSum(state.lifetimeSpentCents, chargedCents, "lifetimeSpentCents");
    const record = ledgerRecord({
      type: "settlement",
      userId,
      actorId,
      amountCents: -chargedCents,
      balanceAfterCents,
      reservedAfterCents,
      requestId,
      reason: stringValue(input.reason, 1_000),
      metadata: { actualCostCents, ...metadata },
      createdAt: updatedAt,
    });

    transaction.update(userRef, {
      balanceCents: balanceAfterCents,
      reservedCents: reservedAfterCents,
      lifetimeSpentCents,
      creditUpdatedAt: updatedAt,
    });
    transaction.create(transactionRef, record);
    transaction.update(generationRef, generationPatch);
    return generationResult(
      { ...generation, ...generationPatch },
      { ...profile, balanceCents: balanceAfterCents, reservedCents: reservedAfterCents, lifetimeSpentCents },
      { id: transactionRef.id, ...record },
      false,
      false,
    );
  });
}

/** Releases the entire active reservation after a failed generation. */
export async function refundCredits(db, input = {}, options = {}) {
  const userId = requireUid(input.userId);
  const requestId = requireUuid(input.requestId);
  const actorId = input.actorId ? requireUid(input.actorId, "actorId") : userId;
  const reason = stringValue(input.reason, 1_000);
  const metadata = sanitizeMetadata(input.metadata);
  const userRef = db.doc(`users/${userId}`);
  const generationRef = db.doc(`generations/${requestId}`);
  const transactionRef = db.doc(`creditTransactions/refund-${requestId}`);
  const updatedAt = nowValue(options);

  return db.runTransaction(async (transaction) => {
    const generationSnapshot = await transaction.get(generationRef);
    const generation = snapshotData(generationSnapshot);
    if (!generation) throw new CreditError("Generation reservation not found.", 404, "RESERVATION_NOT_FOUND");
    assertSameGeneration(generation, userId);

    const userSnapshot = await transaction.get(userRef);
    const profile = requireOpenProfile(userSnapshot, userRef, userId);
    if (generation.status === "refunded") {
      const existingTransaction = await transaction.get(transactionRef);
      return generationResult(
        generation,
        profile,
        transactionWithId(existingTransaction, transactionRef),
        generation.bypassed === true,
        true,
      );
    }
    requireReservedGeneration(generation);

    const reservedCents = nonNegativeInteger(generation.reservedCents);
    const generationPatch = {
      status: "refunded",
      chargedCents: 0,
      actualCostCents: null,
      metadata: sanitizeMetadata({
        ...generation.metadata,
        ...metadata,
        ...(reason ? { refundReason: reason } : {}),
      }),
      updatedAt,
    };

    if (generation.bypassed === true) {
      transaction.update(generationRef, generationPatch);
      return generationResult({ ...generation, ...generationPatch }, profile, null, true, false);
    }

    const markerSnapshot = await transaction.get(transactionRef);
    if (markerSnapshot.exists) {
      throw new CreditError(
        "This refund marker exists without a completed generation audit record.",
        409,
        "INCONSISTENT_CREDIT_LEDGER",
      );
    }

    const state = creditState(profile);
    if (state.reservedCents < reservedCents) {
      throw new CreditError(
        "The user's active reservation total is lower than this generation's hold.",
        409,
        "INCONSISTENT_CREDIT_LEDGER",
      );
    }
    const balanceAfterCents = state.balanceCents;
    const reservedAfterCents = state.reservedCents - reservedCents;
    const record = ledgerRecord({
      type: "refund",
      userId,
      actorId,
      amountCents: 0,
      balanceAfterCents,
      reservedAfterCents,
      requestId,
      reason,
      metadata,
      createdAt: updatedAt,
    });

    transaction.update(userRef, {
      balanceCents: balanceAfterCents,
      reservedCents: reservedAfterCents,
      creditUpdatedAt: updatedAt,
    });
    transaction.create(transactionRef, record);
    transaction.update(generationRef, generationPatch);
    return generationResult(
      { ...generation, ...generationPatch },
      { ...profile, balanceCents: balanceAfterCents, reservedCents: reservedAfterCents },
      { id: transactionRef.id, ...record },
      false,
      false,
    );
  });
}

/** Grants positive rand cents. The UUID requestId is the idempotency key. */
export async function grantCredits(db, input = {}, options = {}) {
  const userId = requireUid(input.userId);
  const requestId = requireUuid(input.requestId);
  const amountCents = requirePositiveInteger(input.amountCents, "amountCents");
  const actorId = input.actorId ? requireUid(input.actorId, "actorId") : userId;
  const reason = stringValue(input.reason, 1_000);
  const metadata = sanitizeMetadata(input.metadata);
  const userRef = db.doc(`users/${userId}`);
  const transactionRef = db.doc(`creditTransactions/grant-${requestId}`);
  const createdAt = nowValue(options);

  return db.runTransaction(async (transaction) => {
    const markerSnapshot = await transaction.get(transactionRef);
    const existing = snapshotData(markerSnapshot);
    const userSnapshot = await transaction.get(userRef);
    const profile = requireOpenProfile(userSnapshot, userRef, userId);

    if (existing) {
      if (existing.type !== "grant" || existing.userId !== userId || existing.amountCents !== amountCents) {
        throw new CreditError(
          "This requestId was already used for a different grant.",
          409,
          "REQUEST_ID_CONFLICT",
        );
      }
      return resultFor({
        profile,
        generation: null,
        transaction: transactionWithId(markerSnapshot, transactionRef),
        idempotent: true,
      });
    }

    const state = creditState(profile);
    const balanceAfterCents = safeSum(state.balanceCents, amountCents, "balanceCents", {
      allowNegative: true,
    });
    const lifetimeGrantedCents = safeSum(
      state.lifetimeGrantedCents,
      amountCents,
      "lifetimeGrantedCents",
    );
    const record = ledgerRecord({
      type: "grant",
      userId,
      actorId,
      amountCents,
      balanceAfterCents,
      reservedAfterCents: state.reservedCents,
      requestId,
      reason,
      metadata,
      createdAt,
    });

    transaction.update(userRef, {
      balanceCents: balanceAfterCents,
      lifetimeGrantedCents,
      creditUpdatedAt: createdAt,
    });
    transaction.create(transactionRef, record);
    return resultFor({
      profile: { ...profile, balanceCents: balanceAfterCents, lifetimeGrantedCents },
      generation: null,
      transaction: { id: transactionRef.id, ...record },
      idempotent: false,
    });
  });
}

/** Server-only access toggle. Credit balances and roles are never modified. */
export async function setUserDisabled(db, input = {}, options = {}) {
  const userId = requireUid(input.userId);
  if (typeof input.disabled !== "boolean") {
    throw new CreditError("disabled must be a boolean.");
  }
  const actorId = input.actorId ? requireUid(input.actorId, "actorId") : userId;
  const userRef = db.doc(`users/${userId}`);
  const updatedAt = nowValue(options);

  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(userRef);
    const profile = requireOpenProfile(snapshot, userRef, userId);
    const changed = (profile.disabled === true) !== input.disabled;
    const next = { ...profile, disabled: input.disabled, updatedAt };
    transaction.update(userRef, { disabled: input.disabled, updatedAt });
    return { user: publicUserProfile(next), changed, actorId };
  });
}

/** Returns only OpenHiggsfield profiles, never legacy salon-card documents. */
export async function listUsers(db, input = {}) {
  const q = stringValue(input.q, 200).toLowerCase();
  const limit = input.limit === undefined ? 100 : input.limit;
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
    throw new CreditError("limit must be an integer from 1 to 200.");
  }

  const snapshot = await db.collection("users").limit(USER_SCAN_LIMIT).get();
  const users = snapshot.docs
    .map((doc) => openProfileFromSnapshot(doc, doc.ref, doc.ref?.id ?? String(doc.ref?.path ?? "").split("/").at(-1)))
    .filter(Boolean)
    .filter((profile) => {
      if (!q) return true;
      return [profile.uid, profile.email, profile.displayName]
        .filter((value) => typeof value === "string")
        .some((value) => value.toLowerCase().includes(q));
    })
    .sort((left, right) => {
      const emailOrder = normalizeEmail(left.email).localeCompare(normalizeEmail(right.email));
      return emailOrder || String(left.uid).localeCompare(String(right.uid));
    })
    .slice(0, limit);
  return users.map((profile) => publicUserProfile(profile));
}

/** Exact normalized email lookup, restricted to authProvider 'google.com'. */
export async function findUserByEmail(db, email) {
  const normalized = normalizeEmail(email);
  if (!normalized.includes("@")) throw new CreditError("A valid email address is required.");
  const snapshot = await db
    .collection("users")
    .where("email", "==", normalized)
    .limit(100)
    .get();
  const matches = snapshot.docs
    .map((doc) => openProfileFromSnapshot(doc, doc.ref, doc.ref?.id ?? String(doc.ref?.path ?? "").split("/").at(-1)))
    .filter(Boolean)
    .sort((left, right) => String(right.updatedAt ?? "").localeCompare(String(left.updatedAt ?? "")));
  return matches.length ? publicUserProfile(matches[0]) : null;
}

/** UID counterpart used by admin mutations; legacy profiles are rejected. */
export async function findUserByUid(db, uid) {
  const normalized = requireUid(uid, "emailOrUid");
  const ref = db.doc(`users/${normalized}`);
  const snapshot = await ref.get();
  const profile = openProfileFromSnapshot(snapshot, ref, normalized);
  return profile ? publicUserProfile(profile) : null;
}

function publicTransaction(id, data) {
  if (!isRecord(data) || !CREDIT_TRANSACTION_TYPES.includes(data.type)) return null;
  return {
    id,
    userId: stringValue(data.userId, 128),
    actorId: stringValue(data.actorId, 128),
    type: data.type,
    amountCents: Number.isSafeInteger(data.amountCents) ? data.amountCents : 0,
    balanceAfterCents: Number.isSafeInteger(data.balanceAfterCents) ? data.balanceAfterCents : 0,
    reservedAfterCents: nonNegativeInteger(data.reservedAfterCents),
    requestId: stringValue(data.requestId, 100),
    reason: stringValue(data.reason, 1_000),
    metadata: sanitizeMetadata(data.metadata),
    createdAt: typeof data.createdAt === "string" ? data.createdAt : null,
  };
}

function transactionTime(value) {
  const time = typeof value === "string" ? Date.parse(value) : Number.NaN;
  return Number.isFinite(time) ? time : 0;
}

/**
 * Filtered reads use only where(userId == uid).limit(200), requiring no
 * composite index. Ordering and the requested slice happen in memory.
 */
export async function listTransactions(db, input = {}) {
  const userId = input.userId ? requireUid(input.userId, "userId") : null;
  const limit = input.limit === undefined ? 50 : input.limit;
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
    throw new CreditError("limit must be an integer from 1 to 200.");
  }
  if (userId && !(await findUserByUid(db, userId))) return [];

  let query = db.collection("creditTransactions");
  if (userId) query = query.where("userId", "==", userId);
  else query = query.orderBy("createdAt", "desc");
  const snapshot = await query.limit(TRANSACTION_SCAN_LIMIT).get();
  let records = snapshot.docs.map((doc) => ({
    id: doc.id,
    data: isRecord(doc.data()) ? doc.data() : {},
  }));

  if (!userId && records.length) {
    const userIds = [...new Set(records.map(({ data }) => data.userId).filter(validUid))];
    const refs = userIds.map((uid) => db.doc(`users/${uid}`));
    const profiles = refs.length
      ? typeof db.getAll === "function"
        ? await db.getAll(...refs)
        : await Promise.all(refs.map((ref) => ref.get()))
      : [];
    const allowed = new Set(
      profiles
        .map((profile) => openProfileFromSnapshot(profile, profile.ref, snapshotId(profile, profile.ref)))
        .filter(Boolean)
        .map((profile) => profile.uid),
    );
    records = records.filter(({ data }) => allowed.has(data.userId));
  }

  return records
    .map(({ id, data }) => ({ raw: data, value: publicTransaction(id, data) }))
    .filter(({ value }) => value)
    .sort((left, right) => transactionTime(right.raw.createdAt) - transactionTime(left.raw.createdAt))
    .slice(0, limit)
    .map(({ value }) => value);
}
