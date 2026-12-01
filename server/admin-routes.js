import express from "express";

import { createRequireAdmin, createRequireAuth } from "./auth-routes.js";
import {
  CreditError,
  findUserByEmail,
  findUserByUid,
  grantCredits,
  isUuid,
  listTransactions,
  listUsers,
  setUserDisabled,
} from "./credits.js";
import { FirebaseConfigurationError, getFirestore } from "./firebase.js";

function noStore(res) {
  res.setHeader("Cache-Control", "no-store");
}

function sendError(res, status, error, code) {
  noStore(res);
  return res.status(status).json({ error, ...(code ? { code } : {}) });
}

export function errorResponse(res, error) {
  if (error instanceof FirebaseConfigurationError) {
    return sendError(res, 503, error.message, error.code);
  }
  if (error instanceof CreditError) {
    return sendError(res, error.status, error.message, error.code);
  }
  return sendError(res, 500, "The admin credit request could not be completed.");
}

export function optionalNote(value) {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string" || value.trim().length > 500) {
    throw new CreditError("note must be a string of at most 500 characters.");
  }
  return value.trim();
}

export function queryLimit(value) {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !/^\d+$/.test(value)) {
    throw new CreditError("limit must be an integer from 1 to 200.");
  }
  const limit = Number(value);
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
    throw new CreditError("limit must be an integer from 1 to 200.");
  }
  return limit;
}

export async function resolveTarget(db, value) {
  const emailOrUid = typeof value === "string" ? value.trim() : "";
  if (!emailOrUid || emailOrUid.length > 320) {
    throw new CreditError("emailOrUid is required.");
  }
  const user = emailOrUid.includes("@")
    ? await findUserByEmail(db, emailOrUid)
    : await findUserByUid(db, emailOrUid);
  if (!user) throw new CreditError("OpenHiggsfield user not found.", 404, "USER_NOT_FOUND");
  return user;
}

/** Register the server-only credit/access administration API at /api/admin. */
export function registerAdminRoutes(app, options = {}) {
  const router = express.Router();
  const requireAuth = options.requireAuth ?? createRequireAuth(options);
  const requireAdmin = options.requireAdmin ?? createRequireAdmin(options);
  let db;
  const getDb = () => {
    if (!db) db = options.db ?? getFirestore();
    return db;
  };

  router.use((req, res, next) => {
    noStore(res);
    next();
  });
  router.use(requireAuth, requireAdmin);

  router.get("/users", async (req, res) => {
    try {
      if (req.query.q !== undefined && typeof req.query.q !== "string") {
        throw new CreditError("q must be a string.");
      }
      const users = await listUsers(getDb(), {
        q: req.query.q ?? "",
        limit: queryLimit(req.query.limit),
      });
      return res.json({ users });
    } catch (error) {
      return errorResponse(res, error);
    }
  });

  router.post("/credits", async (req, res) => {
    try {
      const amountCents = req.body?.amountCents;
      if (!Number.isInteger(amountCents) || amountCents < 1 || amountCents > 100_000) {
        throw new CreditError("amountCents must be an integer from 1 to 100000.");
      }
      if (!isUuid(req.body?.requestId)) {
        throw new CreditError("requestId must be a UUID.");
      }
      const note = optionalNote(req.body?.note);
      const target = await resolveTarget(getDb(), req.body?.emailOrUid);
      const result = await grantCredits(getDb(), {
        userId: target.uid,
        actorId: req.user.uid,
        amountCents,
        requestId: req.body.requestId,
        reason: note,
        metadata: { source: "admin-route" },
      });
      return res.json({
        user: result.user,
        transaction: result.transaction,
        idempotent: result.idempotent,
      });
    } catch (error) {
      return errorResponse(res, error);
    }
  });

  router.post("/access", async (req, res) => {
    try {
      if (typeof req.body?.disabled !== "boolean") {
        throw new CreditError("disabled must be a boolean.");
      }
      const note = optionalNote(req.body?.note);
      const target = await resolveTarget(getDb(), req.body?.emailOrUid);
      const result = await setUserDisabled(getDb(), {
        userId: target.uid,
        actorId: req.user.uid,
        disabled: req.body.disabled,
        note,
      });
      return res.json({ user: result.user, changed: result.changed });
    } catch (error) {
      return errorResponse(res, error);
    }
  });

  router.get("/transactions", async (req, res) => {
    try {
      if (req.query.userId !== undefined && typeof req.query.userId !== "string") {
        throw new CreditError("userId must be a string.");
      }
      const transactions = await listTransactions(getDb(), {
        userId: req.query.userId || undefined,
        limit: queryLimit(req.query.limit),
      });
      return res.json({ transactions });
    } catch (error) {
      return errorResponse(res, error);
    }
  });

  app.use("/api/admin", router);
  return router;
}
