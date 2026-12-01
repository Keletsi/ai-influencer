import type { VercelRequest, VercelResponse } from "@vercel/node";

import { optionalNote, resolveTarget } from "../../server/admin-routes.js";
import { CreditError, grantCredits, isUuid } from "../../server/credits.js";
import { getFirestore } from "../../server/firebase.js";
import { methodNotAllowed } from "../auth/_shared.js";
import { requireAdminRequest, sendAdminError } from "./_shared.js";

/** POST /api/admin/credits — idempotent credit grant to one user. */
export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (req.method !== "POST") {
    methodNotAllowed(res, "POST");
    return;
  }
  res.setHeader("Cache-Control", "no-store");

  const admin = await requireAdminRequest(req, res);
  if (!admin) return;

  try {
    const amountCents = req.body?.amountCents;
    if (!Number.isInteger(amountCents) || amountCents < 1 || amountCents > 100_000) {
      throw new CreditError("amountCents must be an integer from 1 to 100000.");
    }
    if (!isUuid(req.body?.requestId)) {
      throw new CreditError("requestId must be a UUID.");
    }
    const note = optionalNote(req.body?.note);
    const db = getFirestore();
    const target = await resolveTarget(db, req.body?.emailOrUid);
    const result = await grantCredits(db, {
      userId: target.uid,
      actorId: admin.uid,
      amountCents,
      requestId: req.body.requestId,
      reason: note,
      metadata: { source: "admin-route" },
    });
    res.status(200).json({
      user: result.user,
      transaction: result.transaction,
      idempotent: result.idempotent,
    });
  } catch (error) {
    sendAdminError(res, error);
  }
}
