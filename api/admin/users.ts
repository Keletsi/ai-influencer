import type { VercelRequest, VercelResponse } from "@vercel/node";

import { queryLimit } from "../../server/admin-routes.js";
import { CreditError, listUsers } from "../../server/credits.js";
import { getFirestore } from "../../server/firebase.js";
import { methodNotAllowed } from "../auth/_shared.js";
import { requireAdminRequest, sendAdminError } from "./_shared.js";

/** GET /api/admin/users — search the users a credit grant can target. */
export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (req.method !== "GET") {
    methodNotAllowed(res, "GET");
    return;
  }
  res.setHeader("Cache-Control", "no-store");

  const admin = await requireAdminRequest(req, res);
  if (!admin) return;

  try {
    if (req.query.q !== undefined && typeof req.query.q !== "string") {
      throw new CreditError("q must be a string.");
    }
    const users = await listUsers(getFirestore(), {
      q: req.query.q ?? "",
      limit: queryLimit(req.query.limit),
    });
    res.status(200).json({ users });
  } catch (error) {
    sendAdminError(res, error);
  }
}
