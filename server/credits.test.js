import express from "express";
import http from "node:http";
import { once } from "node:events";

import { afterEach, describe, expect, it, vi } from "vitest";

import { registerAdminRoutes } from "./admin-routes.js";
import { ensureUserProfile, publicUserProfile } from "./auth-routes.js";
import {
  CreditError,
  InsufficientCreditsError,
  findUserByEmail,
  findUserByUid,
  grantCredits,
  listTransactions,
  listUsers,
  refundCredits,
  reserveCredits,
  setUserDisabled,
  settleCredits,
} from "./credits.js";

const NOW = "2026-02-03T04:05:06.000Z";
const GRANT_REQUEST = "11111111-1111-4111-8111-111111111111";
const RESERVE_REQUEST = "22222222-2222-4222-8222-222222222222";
const SETTLE_REQUEST = "33333333-3333-4333-8333-333333333333";
const REFUND_REQUEST = "44444444-4444-4444-8444-444444444444";
const SECOND_RESERVE_REQUEST = "55555555-5555-4555-8555-555555555555";
const ADMIN_REQUEST = "66666666-6666-4666-8666-666666666666";
const DISABLED_REQUEST = "77777777-7777-4777-8777-777777777777";
const servers = [];

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

class FakeFirestore {
  constructor(initial = {}) {
    this.docs = new Map(Object.entries(initial).map(([path, data]) => [path, clone(data)]));
    this.versions = new Map();
    this.queryLog = [];
  }

  doc(path) {
    const ref = {
      path,
      id: path.split("/").at(-1),
      get: async () => this.snapshot(path, ref),
    };
    return ref;
  }

  collection(name) {
    return new FakeQuery(this, name);
  }

  snapshot(path, ref = this.doc(path)) {
    const exists = this.docs.has(path);
    return {
      id: ref.id,
      ref,
      exists,
      data: () => (exists ? clone(this.docs.get(path)) : undefined),
    };
  }

  async getAll(...refs) {
    return refs.map((ref) => this.snapshot(ref.path, ref));
  }

  async runTransaction(callback) {
    for (let attempt = 0; attempt < 25; attempt += 1) {
      const reads = new Map();
      const writes = [];
      const transaction = {
        get: async (ref) => {
          reads.set(ref.path, this.versions.get(ref.path) ?? 0);
          return this.snapshot(ref.path, ref);
        },
        create: (ref, data) => writes.push({ kind: "create", path: ref.path, data: clone(data) }),
        set: (ref, data) => writes.push({ kind: "set", path: ref.path, data: clone(data) }),
        update: (ref, data) => writes.push({ kind: "update", path: ref.path, data: clone(data) }),
      };

      const result = await callback(transaction);
      const conflicted = [...reads].some(
        ([path, version]) => (this.versions.get(path) ?? 0) !== version,
      );
      if (conflicted) continue;

      for (const write of writes) {
        if (write.kind === "create" && this.docs.has(write.path)) {
          throw new Error(`Fake transaction create collision at ${write.path}`);
        }
        if (write.kind === "update" && !this.docs.has(write.path)) {
          throw new Error(`Fake transaction update missing document at ${write.path}`);
        }
        if (write.kind === "update") {
          this.docs.set(write.path, { ...this.docs.get(write.path), ...write.data });
        } else {
          this.docs.set(write.path, write.data);
        }
        this.versions.set(write.path, (this.versions.get(write.path) ?? 0) + 1);
      }
      return result;
    }
    throw new Error("Fake Firestore transaction retry limit exceeded");
  }
}

class FakeQuery {
  constructor(db, collection) {
    this.db = db;
    this.collection = collection;
    this.filters = [];
    this.order = null;
    this.max = null;
  }

  where(field, operator, value) {
    this.filters.push({ field, operator, value });
    return this;
  }

  orderBy(field, direction = "asc") {
    this.order = { field, direction };
    return this;
  }

  limit(value) {
    this.max = value;
    return this;
  }

  async get() {
    this.db.queryLog.push({
      collection: this.collection,
      filters: clone(this.filters),
      order: clone(this.order),
      limit: this.max,
    });
    const prefix = `${this.collection}/`;
    let docs = [...this.db.docs.entries()]
      .filter(([path]) => path.startsWith(prefix))
      .map(([path]) => this.db.snapshot(path))
      .filter((snapshot) =>
        this.filters.every(({ field, operator, value }) => {
          if (operator === "==") return snapshot.data()[field] === value;
          throw new Error(`Unsupported fake query operator: ${operator}`);
        }),
      );
    if (this.order) {
      const { field, direction } = this.order;
      docs.sort((left, right) => {
        const a = left.data()[field];
        const b = right.data()[field];
        const order = a < b ? -1 : a > b ? 1 : 0;
        return direction === "desc" ? -order : order;
      });
    }
    if (this.max !== null) docs = docs.slice(0, this.max);
    return { docs, size: docs.length };
  }
}

function user(uid, email, overrides = {}) {
  return {
    uid,
    email,
    displayName: uid,
    photoURL: "",
    role: "user",
    disabled: false,
    balanceCents: 0,
    reservedCents: 0,
    lifetimeGrantedCents: 0,
    lifetimeSpentCents: 0,
    creditUpdatedAt: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    lastLoginAt: "2026-01-01T00:00:00.000Z",
    authProvider: "google.com",
    ...overrides,
  };
}

function dbWith(users) {
  return new FakeFirestore(
    Object.fromEntries(users.map((profile) => [`users/${profile.uid}`, profile])),
  );
}

function ledgerDocs(db) {
  return [...db.docs.entries()].filter(([path]) => path.startsWith("creditTransactions/"));
}

function generationDocs(db) {
  return [...db.docs.entries()].filter(([path]) => path.startsWith("generations/"));
}

function claims(uid, email) {
  return {
    uid,
    email,
    email_verified: true,
    name: "Verified User",
    providers: ["google.com"],
    firebase: { sign_in_provider: "google.com" },
  };
}

function fakeAuth(tokens) {
  return {
    verifyIdToken: vi.fn(async (token, checkRevoked) => {
      expect(checkRevoked).toBe(true);
      if (!tokens[token]) throw new Error("invalid token");
      return tokens[token];
    }),
    verifySessionCookie: vi.fn(async (cookie, checkRevoked) => {
      expect(checkRevoked).toBe(true);
      const token = cookie.replace(/^session-for-/, "");
      if (!tokens[token]) throw new Error("invalid session");
      return tokens[token];
    }),
  };
}

async function startAdminHarness({ users, tokens }) {
  const auth = fakeAuth(tokens);
  const db = dbWith(users);
  const app = express();
  app.use(express.json());
  registerAdminRoutes(app, { auth, db, adminEmail: "admin@example.test" });
  const server = app.listen(0, "127.0.0.1");
  servers.push(server);
  await once(server, "listening");
  return { server, db, port: server.address().port };
}

function request(server, { method = "GET", path, headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port: server.address().port,
        path,
        method,
        headers: {
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
          ...headers,
        },
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: text ? JSON.parse(text) : null,
          });
        });
      },
    );
    req.on("error", reject);
    if (body !== undefined) req.write(JSON.stringify(body));
    req.end();
  });
}

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise((resolve, reject) => {
          server.close((error) => (error ? reject(error) : resolve()));
        }),
    ),
  );
});

describe("ZAR credit profile defaults", () => {
  it("exposes zero cent balances for legacy profiles and persists them on update", async () => {
    const legacy = user("legacy-oh", "legacy@example.test", {
      balanceCents: undefined,
      reservedCents: undefined,
      lifetimeGrantedCents: undefined,
      lifetimeSpentCents: undefined,
      creditUpdatedAt: undefined,
      role: "admin",
      untrusted: "strip me",
    });
    const db = dbWith([legacy]);

    expect(publicUserProfile(legacy)).toMatchObject({
      balanceCents: 0,
      reservedCents: 0,
      lifetimeGrantedCents: 0,
      lifetimeSpentCents: 0,
      creditUpdatedAt: null,
    });

    const updated = await ensureUserProfile(db, claims("legacy-oh", "legacy@example.test"), {
      adminEmail: "admin@example.test",
      now: () => NOW,
    });
    expect(updated).toMatchObject({
      role: "user",
      balanceCents: 0,
      reservedCents: 0,
      lifetimeGrantedCents: 0,
      lifetimeSpentCents: 0,
    });
    expect(db.docs.get("users/legacy-oh")).toMatchObject({
      authProvider: "google.com",
      balanceCents: 0,
      reservedCents: 0,
      lifetimeGrantedCents: 0,
      lifetimeSpentCents: 0,
    });
    expect(db.docs.get("users/legacy-oh").untrusted).toBeUndefined();
  });

  it("starts new ordinary users at zero and preserves existing cent balances", async () => {
    const db = dbWith([user("existing", "existing@example.test", { balanceCents: 250 })]);
    const existing = await ensureUserProfile(db, claims("existing", "existing@example.test"), {
      adminEmail: "admin@example.test",
      now: () => NOW,
    });
    const created = await ensureUserProfile(db, claims("new-user", "new@example.test"), {
      adminEmail: "admin@example.test",
      now: () => NOW,
    });

    expect(existing.balanceCents).toBe(250);
    expect(created).toMatchObject({
      role: "user",
      balanceCents: 0,
      reservedCents: 0,
      lifetimeGrantedCents: 0,
      lifetimeSpentCents: 0,
    });
  });
});

describe("credit grants", () => {
  it("grants once per UUID and keeps an append-only audit record", async () => {
    const db = dbWith([
      user("user-1", "user@example.test", {
        balanceCents: 500,
        lifetimeGrantedCents: 500,
      }),
    ]);
    const input = {
      userId: "user-1",
      actorId: "admin-1",
      amountCents: 100,
      requestId: GRANT_REQUEST,
      reason: "Manual goodwill grant",
      metadata: { source: "test" },
    };

    const first = await grantCredits(db, input, { now: () => NOW });
    const second = await grantCredits(db, input, { now: () => NOW });

    expect(first.idempotent).toBe(false);
    expect(second.idempotent).toBe(true);
    expect(second.user).toMatchObject({ balanceCents: 600, lifetimeGrantedCents: 600 });
    expect(db.docs.get("users/user-1")).toMatchObject({
      balanceCents: 600,
      reservedCents: 0,
      lifetimeGrantedCents: 600,
      lifetimeSpentCents: 0,
      creditUpdatedAt: NOW,
    });
    expect(ledgerDocs(db)).toHaveLength(1);
    expect(ledgerDocs(db)[0][1]).toEqual({
      userId: "user-1",
      actorId: "admin-1",
      type: "grant",
      amountCents: 100,
      balanceAfterCents: 600,
      reservedAfterCents: 0,
      requestId: GRANT_REQUEST,
      reason: "Manual goodwill grant",
      metadata: { source: "test" },
      createdAt: NOW,
    });
  });

  it("rejects a reused requestId with different terms without changing balances", async () => {
    const db = dbWith([user("user-1", "user@example.test")]);
    await expect(
      grantCredits(db, {
        userId: "user-1",
        actorId: "admin-1",
        amountCents: 0,
        requestId: GRANT_REQUEST,
      }),
    ).rejects.toMatchObject({ status: 400 });
    await grantCredits(
      db,
      { userId: "user-1", actorId: "admin-1", amountCents: 100, requestId: GRANT_REQUEST },
      { now: () => NOW },
    );

    await expect(
      grantCredits(
        db,
        { userId: "user-1", actorId: "admin-1", amountCents: 200, requestId: GRANT_REQUEST },
        { now: () => NOW },
      ),
    ).rejects.toMatchObject({ status: 409, code: "REQUEST_ID_CONFLICT" });
    expect(db.docs.get("users/user-1").balanceCents).toBe(100);
    expect(ledgerDocs(db)).toHaveLength(1);
  });
});

describe("reservations and settlements", () => {
  it("throws a typed HTTP 402 error when available cents are insufficient", async () => {
    const db = dbWith([user("user-1", "user@example.test", { balanceCents: 150 })]);

    const promise = reserveCredits(
      db,
      { userId: "user-1", amountCents: 200, requestId: RESERVE_REQUEST },
      { now: () => NOW },
    );
    await expect(promise).rejects.toBeInstanceOf(InsufficientCreditsError);
    await expect(promise).rejects.toMatchObject({
      status: 402,
      code: "INSUFFICIENT_CREDITS",
      details: { requiredCents: 200, availableCents: 150 },
    });
    expect(db.docs.get("users/user-1")).toMatchObject({ balanceCents: 150, reservedCents: 0 });
    expect(ledgerDocs(db)).toHaveLength(0);
    expect(generationDocs(db)).toHaveLength(0);
  });

  it("serializes competing reservations so available credit cannot go negative", async () => {
    const db = dbWith([user("user-1", "user@example.test", { balanceCents: 300 })]);
    const results = await Promise.allSettled([
      reserveCredits(
        db,
        { userId: "user-1", amountCents: 200, requestId: RESERVE_REQUEST },
        { now: () => NOW },
      ),
      reserveCredits(
        db,
        { userId: "user-1", amountCents: 200, requestId: SECOND_RESERVE_REQUEST },
        { now: () => NOW },
      ),
    ]);

    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    const failure = results.find(({ status }) => status === "rejected");
    expect(failure.reason).toBeInstanceOf(InsufficientCreditsError);
    expect(failure.reason.status).toBe(402);
    expect(db.docs.get("users/user-1")).toMatchObject({ balanceCents: 300, reservedCents: 200 });
    expect(ledgerDocs(db)).toHaveLength(1);
    expect(generationDocs(db)).toHaveLength(1);
  });

  it("settles the supplied rand-cent cost and returns the difference", async () => {
    const db = dbWith([
      user("user-1", "user@example.test", {
        balanceCents: 1_000,
        lifetimeGrantedCents: 1_000,
      }),
    ]);
    const reserved = await reserveCredits(
      db,
      {
        userId: "user-1",
        amountCents: 400,
        requestId: RESERVE_REQUEST,
        provider: "openrouter",
        providerModel: "provider/model",
        kind: "video",
        credentialSource: "server",
        metadata: { prompt: "test" },
      },
      { now: () => NOW },
    );
    expect(reserved.user).toMatchObject({ balanceCents: 1_000, reservedCents: 400 });
    expect(reserved.generation).toMatchObject({
      status: "reserved",
      reservedCents: 400,
      chargedCents: 0,
      actualCostCents: null,
    });
    expect(ledgerDocs(db)[0][1]).toMatchObject({
      type: "reservation",
      amountCents: 0,
      balanceAfterCents: 1_000,
      reservedAfterCents: 400,
    });

    const settled = await settleCredits(
      db,
      { userId: "user-1", requestId: RESERVE_REQUEST, costCents: 250 },
      { now: () => NOW },
    );
    expect(settled.user).toMatchObject({
      balanceCents: 750,
      reservedCents: 0,
      lifetimeSpentCents: 250,
    });
    expect(settled.generation).toMatchObject({
      status: "settled",
      reservedCents: 400,
      chargedCents: 250,
      actualCostCents: 250,
    });
    expect(settled.transaction).toMatchObject({
      type: "settlement",
      amountCents: -250,
      balanceAfterCents: 750,
      reservedAfterCents: 0,
    });

    const retry = await settleCredits(
      db,
      { userId: "user-1", requestId: RESERVE_REQUEST, costCents: 999 },
      { now: () => NOW },
    );
    expect(retry.idempotent).toBe(true);
    expect(retry.user.balanceCents).toBe(750);
    expect(ledgerDocs(db)).toHaveLength(2);
  });

  it("charges the full reservation when no provider cost is supplied", async () => {
    const db = dbWith([user("user-1", "user@example.test", { balanceCents: 500 })]);
    await reserveCredits(
      db,
      { userId: "user-1", amountCents: 200, requestId: RESERVE_REQUEST },
      { now: () => NOW },
    );
    const settled = await settleCredits(
      db,
      { userId: "user-1", requestId: RESERVE_REQUEST },
      { now: () => NOW },
    );

    expect(settled.user).toMatchObject({
      balanceCents: 300,
      reservedCents: 0,
      lifetimeSpentCents: 200,
    });
    expect(settled.generation).toMatchObject({ chargedCents: 200, actualCostCents: null });
    expect(settled.transaction.amountCents).toBe(-200);
  });

  it("finalizes provider-cost shortfalls as a negative balance and blocks future paid reservations", async () => {
    const db = dbWith([user("user-1", "user@example.test", { balanceCents: 1_000 })]);
    await reserveCredits(
      db,
      { userId: "user-1", amountCents: 600, requestId: RESERVE_REQUEST },
      { now: () => NOW },
    );
    const settled = await settleCredits(
      db,
      { userId: "user-1", requestId: RESERVE_REQUEST, costCents: 1_050 },
      { now: () => NOW },
    );

    expect(settled.user).toMatchObject({
      balanceCents: -50,
      reservedCents: 0,
      lifetimeSpentCents: 1_050,
    });
    expect(settled.generation).toMatchObject({ chargedCents: 1_050, actualCostCents: 1_050 });
    expect(settled.transaction.amountCents).toBe(-1_050);
    expect(publicUserProfile(db.docs.get("users/user-1")).balanceCents).toBe(-50);

    const retry = await settleCredits(
      db,
      { userId: "user-1", requestId: RESERVE_REQUEST, costCents: 1_050 },
      { now: () => NOW },
    );
    expect(retry.idempotent).toBe(true);
    expect(retry.user.balanceCents).toBe(-50);

    await expect(
      reserveCredits(
        db,
        { userId: "user-1", amountCents: 1, requestId: SECOND_RESERVE_REQUEST },
        { now: () => NOW },
      ),
    ).rejects.toMatchObject({
      status: 402,
      code: "INSUFFICIENT_CREDITS",
      details: { requiredCents: 1, availableCents: -50 },
    });
    expect(db.docs.get("users/user-1")).toMatchObject({ balanceCents: -50, reservedCents: 0 });
  });

  it("allows zero-cent BYOK reservations and still writes an audit record", async () => {
    const db = dbWith([user("user-1", "user@example.test", { balanceCents: -50 })]);
    const reserved = await reserveCredits(
      db,
      {
        userId: "user-1",
        amountCents: 0,
        requestId: RESERVE_REQUEST,
        provider: "openrouter",
        providerModel: "provider/model",
        kind: "video",
        credentialSource: "byok",
        metadata: { note: "No platform credits used" },
      },
      { now: () => NOW },
    );

    expect(reserved.user).toMatchObject({ balanceCents: -50, reservedCents: 0 });
    expect(reserved.generation).toMatchObject({
      userId: "user-1",
      provider: "openrouter",
      providerModel: "provider/model",
      kind: "video",
      credentialSource: "byok",
      status: "reserved",
      reservedCents: 0,
      chargedCents: 0,
    });
    expect(ledgerDocs(db)).toHaveLength(1);
    expect(ledgerDocs(db)[0][1]).toMatchObject({ type: "reservation", amountCents: 0 });
  });

  it("refunds the full reservation on failure exactly once", async () => {
    const db = dbWith([user("user-1", "user@example.test", { balanceCents: 500 })]);
    await reserveCredits(
      db,
      { userId: "user-1", amountCents: 300, requestId: REFUND_REQUEST },
      { now: () => NOW },
    );
    const refunded = await refundCredits(
      db,
      { userId: "user-1", requestId: REFUND_REQUEST, reason: "Provider failed" },
      { now: () => NOW },
    );
    const retry = await refundCredits(
      db,
      { userId: "user-1", requestId: REFUND_REQUEST, reason: "Provider failed" },
      { now: () => NOW },
    );

    expect(refunded.user).toMatchObject({
      balanceCents: 500,
      reservedCents: 0,
      lifetimeSpentCents: 0,
    });
    expect(refunded.generation).toMatchObject({ status: "refunded", chargedCents: 0 });
    expect(refunded.transaction).toMatchObject({ type: "refund", amountCents: 0 });
    expect(retry.idempotent).toBe(true);
    expect(ledgerDocs(db)).toHaveLength(2);
  });
});

describe("admin bypass and disabled users", () => {
  it("audits admin generations without changing admin balances", async () => {
    const db = dbWith([user("admin-1", "admin@example.test", { role: "admin" })]);
    const reserved = await reserveCredits(
      db,
      { userId: "admin-1", amountCents: 500, requestId: ADMIN_REQUEST, kind: "video" },
      { now: () => NOW },
    );
    expect(reserved.bypassed).toBe(true);
    expect(reserved.user).toMatchObject({ balanceCents: 0, reservedCents: 0 });
    expect(generationDocs(db)).toHaveLength(1);
    expect(ledgerDocs(db)).toHaveLength(0);

    const settled = await settleCredits(
      db,
      { userId: "admin-1", requestId: ADMIN_REQUEST, costCents: 321 },
      { now: () => NOW },
    );
    expect(settled.generation).toMatchObject({
      status: "settled",
      chargedCents: 321,
      actualCostCents: 321,
      bypassed: true,
    });
    expect(settled.user).toMatchObject({ balanceCents: 0, reservedCents: 0 });
    expect(ledgerDocs(db)).toHaveLength(0);
  });

  it("blocks disabled users before creating reservations and supports re-enabling", async () => {
    const db = dbWith([
      user("user-1", "user@example.test", { balanceCents: 500, disabled: true }),
    ]);
    await expect(
      reserveCredits(
        db,
        { userId: "user-1", amountCents: 100, requestId: DISABLED_REQUEST },
        { now: () => NOW },
      ),
    ).rejects.toMatchObject({ status: 403, code: "USER_DISABLED" });
    expect(generationDocs(db)).toHaveLength(0);

    const enabled = await setUserDisabled(
      db,
      { userId: "user-1", actorId: "admin-1", disabled: false },
      { now: () => NOW },
    );
    expect(enabled.changed).toBe(true);
    expect(enabled.user).toMatchObject({ role: "user", disabled: false, balanceCents: 500 });
    await reserveCredits(
      db,
      { userId: "user-1", amountCents: 100, requestId: DISABLED_REQUEST },
      { now: () => NOW },
    );
    expect(db.docs.get("users/user-1")).toMatchObject({ balanceCents: 500, reservedCents: 100 });
  });
});

describe("OpenHiggsfield profile filtering", () => {
  function filteredDb() {
    return new FakeFirestore({
      "users/oh-user": user("oh-user", "shared@example.test", {
        balanceCents: 100,
        untrusted: "do not expose",
      }),
      "users/legacy-superadmin": {
        uid: "legacy-superadmin",
        email: "shared@example.test",
        displayName: "Legacy Salon Admin",
        role: "superadmin",
        disabled: false,
        authProvider: "google",
        balanceCents: 999_999,
      },
      "users/salon-card": {
        uid: "salon-card",
        email: "salon@example.test",
        authProvider: "google",
        role: "superadmin",
      },
      "creditTransactions/oh-old": {
        userId: "oh-user",
        actorId: "admin-1",
        type: "grant",
        amountCents: 100,
        balanceAfterCents: 100,
        reservedAfterCents: 0,
        requestId: GRANT_REQUEST,
        reason: "old",
        metadata: {},
        createdAt: "2026-01-01T00:00:00.000Z",
      },
      "creditTransactions/oh-new": {
        userId: "oh-user",
        actorId: "admin-1",
        type: "grant",
        amountCents: 50,
        balanceAfterCents: 150,
        reservedAfterCents: 0,
        requestId: SECOND_RESERVE_REQUEST,
        reason: "new",
        metadata: {},
        createdAt: "2026-01-03T00:00:00.000Z",
      },
      "creditTransactions/legacy-newest": {
        userId: "legacy-superadmin",
        actorId: "legacy-superadmin",
        type: "grant",
        amountCents: 999,
        balanceAfterCents: 999,
        reservedAfterCents: 0,
        requestId: ADMIN_REQUEST,
        reason: "legacy",
        metadata: {},
        createdAt: "2026-01-04T00:00:00.000Z",
      },
    });
  }

  it("lists and resolves only google.com profiles, preferring the real email match", async () => {
    const db = filteredDb();
    const users = await listUsers(db);
    expect(users.map(({ uid }) => uid)).toEqual(["oh-user"]);
    expect(users[0]).toMatchObject({ balanceCents: 100, authProvider: "google.com" });
    expect(users[0].untrusted).toBeUndefined();

    expect((await findUserByEmail(db, " SHARED@example.test ")).uid).toBe("oh-user");
    expect(await findUserByUid(db, "legacy-superadmin")).toBeNull();
    await expect(
      grantCredits(db, {
        userId: "legacy-superadmin",
        actorId: "admin-1",
        amountCents: 100,
        requestId: GRANT_REQUEST,
      }),
    ).rejects.toMatchObject({ status: 404, code: "USER_NOT_FOUND" });
    expect(db.docs.get("users/legacy-superadmin").balanceCents).toBe(999_999);
  });

  it("filters legacy transaction owners and sorts a bounded userId query in memory", async () => {
    const db = filteredDb();
    const all = await listTransactions(db, { limit: 10 });
    expect(all.map(({ userId }) => userId)).toEqual(["oh-user", "oh-user"]);
    expect(all[0].createdAt).toBe("2026-01-03T00:00:00.000Z");

    const recent = await listTransactions(db, { userId: "oh-user", limit: 1 });
    expect(recent).toHaveLength(1);
    expect(recent[0].createdAt).toBe("2026-01-03T00:00:00.000Z");
    expect(await listTransactions(db, { userId: "legacy-superadmin" })).toEqual([]);

    const filteredQuery = db.queryLog.findLast(
      (entry) => entry.collection === "creditTransactions" && entry.filters.length,
    );
    expect(filteredQuery).toEqual({
      collection: "creditTransactions",
      filters: [{ field: "userId", operator: "==", value: "oh-user" }],
      order: null,
      limit: 200,
    });
  });
});

describe("admin routes", () => {
  const admin = user("admin-1", "admin@example.test", { role: "admin" });
  const ordinary = user("user-1", "user@example.test", { untrusted: "secret profile field" });
  const legacy = {
    uid: "legacy-superadmin",
    email: "user@example.test",
    role: "superadmin",
    authProvider: "google",
    balanceCents: 999_999,
  };
  const tokens = {
    "admin-token": claims("admin-1", "admin@example.test"),
    "user-token": claims("user-1", "user@example.test"),
  };

  it("requires admin access and returns sanitized users with cent fields", async () => {
    const { server } = await startAdminHarness({ users: [admin, ordinary, legacy], tokens });
    const denied = await request(server, {
      path: "/api/admin/users",
      headers: { Authorization: "Bearer user-token" },
    });
    expect(denied.status).toBe(403);

    const response = await request(server, {
      path: "/api/admin/users?q=user@example.test",
      headers: { Authorization: "Bearer admin-token" },
    });
    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body.users).toHaveLength(1);
    expect(response.body.users[0]).toMatchObject({
      uid: "user-1",
      balanceCents: 0,
      reservedCents: 0,
      lifetimeGrantedCents: 0,
      lifetimeSpentCents: 0,
    });
    expect(response.body.users[0].untrusted).toBeUndefined();
  });

  it("grants to the real email match idempotently and never to legacy salon profiles", async () => {
    const { server, db } = await startAdminHarness({ users: [admin, ordinary, legacy], tokens });
    const body = {
      emailOrUid: "user@example.test",
      amountCents: 100,
      note: "R1 test grant",
      requestId: GRANT_REQUEST,
      role: "admin",
      balanceCents: 999_999,
    };
    const headers = { Authorization: "Bearer admin-token" };
    const first = await request(server, {
      method: "POST",
      path: "/api/admin/credits",
      headers,
      body,
    });
    const retry = await request(server, {
      method: "POST",
      path: "/api/admin/credits",
      headers,
      body,
    });

    expect(first.status).toBe(200);
    expect(first.body.user).toMatchObject({
      uid: "user-1",
      role: "user",
      balanceCents: 100,
      lifetimeGrantedCents: 100,
    });
    expect(retry.body.idempotent).toBe(true);
    expect(db.docs.get("users/user-1").balanceCents).toBe(100);
    expect(db.docs.get("users/legacy-superadmin").balanceCents).toBe(999_999);
    expect(ledgerDocs(db)).toHaveLength(1);

    const legacyAttempt = await request(server, {
      method: "POST",
      path: "/api/admin/credits",
      headers,
      body: { ...body, emailOrUid: "legacy-superadmin", requestId: ADMIN_REQUEST },
    });
    expect(legacyAttempt.status).toBe(404);
    expect(legacyAttempt.body.code).toBe("USER_NOT_FOUND");
  });

  it("validates grant input, toggles access, and lists recent transactions", async () => {
    const { server, db } = await startAdminHarness({ users: [admin, ordinary, legacy], tokens });
    const headers = { Authorization: "Bearer admin-token" };
    const invalidId = await request(server, {
      method: "POST",
      path: "/api/admin/credits",
      headers,
      body: { emailOrUid: "user-1", amountCents: 100, requestId: "not-a-uuid" },
    });
    expect(invalidId.status).toBe(400);

    const invalidAmount = await request(server, {
      method: "POST",
      path: "/api/admin/credits",
      headers,
      body: { emailOrUid: "user-1", amountCents: 100_001, requestId: GRANT_REQUEST },
    });
    expect(invalidAmount.status).toBe(400);

    const grant = await request(server, {
      method: "POST",
      path: "/api/admin/credits",
      headers,
      body: {
        emailOrUid: "user-1",
        amountCents: 100,
        note: "Test",
        requestId: GRANT_REQUEST,
      },
    });
    expect(grant.status).toBe(200);

    const access = await request(server, {
      method: "POST",
      path: "/api/admin/access",
      headers,
      body: { emailOrUid: "user-1", disabled: true, note: "Policy review" },
    });
    expect(access.status).toBe(200);
    expect(access.body.user).toMatchObject({ uid: "user-1", disabled: true, balanceCents: 100 });

    const activity = await request(server, {
      path: "/api/admin/transactions?userId=user-1&limit=1",
      headers,
    });
    expect(activity.status).toBe(200);
    expect(activity.body.transactions).toHaveLength(1);
    expect(activity.body.transactions[0]).toMatchObject({
      userId: "user-1",
      type: "grant",
      amountCents: 100,
      balanceAfterCents: 100,
    });
  });
});

describe("credit validation", () => {
  it("rejects non-integer provider costs and malformed UUIDs", async () => {
    const db = dbWith([user("user-1", "user@example.test", { balanceCents: 500 })]);
    await expect(
      reserveCredits(db, { userId: "user-1", amountCents: 100, requestId: "bad" }),
    ).rejects.toBeInstanceOf(CreditError);
    await reserveCredits(
      db,
      { userId: "user-1", amountCents: 100, requestId: RESERVE_REQUEST },
      { now: () => NOW },
    );
    await expect(
      settleCredits(db, { userId: "user-1", requestId: RESERVE_REQUEST, costCents: 25.5 }),
    ).rejects.toMatchObject({ status: 400 });
    expect(db.docs.get(`generations/${RESERVE_REQUEST}`).status).toBe("reserved");
  });
});
