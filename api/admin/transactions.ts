import type { VercelRequest, VercelResponse } from "@vercel/node";

import { queryLimit } from "../../server/admin-routes.js";
import { CreditError, listTransactions } from "../../server/credits.js";
import { getFirestore } from "../../server/firebase.js";
import { methodNotAllowed } from "../auth/_shared.js";
import { requireAdminRequest, sendAdminError } from "./_shared.js";

/** GET /api/admin/transactions — the credit ledger for one user. */
export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (req.method !== "GET") {
    methodNotAllowed(res, "GET");
    return;
  }
  res.setHeader("Cache-Control", "no-store");

  const admin = await requireAdminRequest(req, res);
  if (!admin) return;

  try {
    if (req.query.userId !== undefined && typeof req.query.userId !== "string") {
      throw new CreditError("userId must be a string.");
    }
    const transactions = await listTransactions(getFirestore(), {
      userId: req.query.userId || undefined,
      limit: queryLimit(req.query.limit),
    });
    res.status(200).json({ transactions });
  } catch (error) {
    sendAdminError(res, error);
  }
}
