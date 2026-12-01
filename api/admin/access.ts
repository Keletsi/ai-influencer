import type { VercelRequest, VercelResponse } from "@vercel/node";

import { optionalNote, resolveTarget } from "../../server/admin-routes.js";
import { CreditError, setUserDisabled } from "../../server/credits.js";
import { getFirestore } from "../../server/firebase.js";
import { methodNotAllowed } from "../auth/_shared.js";
import { requireAdminRequest, sendAdminError } from "./_shared.js";

/** POST /api/admin/access — disable or restore one user account. */
export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (req.method !== "POST") {
    methodNotAllowed(res, "POST");
    return;
  }
  res.setHeader("Cache-Control", "no-store");

  const admin = await requireAdminRequest(req, res);
  if (!admin) return;

  try {
    if (typeof req.body?.disabled !== "boolean") {
      throw new CreditError("disabled must be a boolean.");
    }
    const note = optionalNote(req.body?.note);
    const db = getFirestore();
    const target = await resolveTarget(db, req.body?.emailOrUid);
    const result = await setUserDisabled(db, {
      userId: target.uid,
      actorId: admin.uid,
      disabled: req.body.disabled,
      note,
    });
    res.status(200).json({ user: result.user, changed: result.changed });
  } catch (error) {
    sendAdminError(res, error);
  }
}
