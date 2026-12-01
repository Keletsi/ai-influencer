import { randomUUID } from "node:crypto";

import type { VercelRequest, VercelResponse } from "@vercel/node";

import { reserveCredits } from "../../server/credits.js";
import { estimateModelCostCents } from "../../server/model-prices.js";
import { getFirestore } from "../../server/firebase.js";
import { requestOrigin, requireUser, resolveOpenRouterKey } from "../_auth.js";
import { validatePlane } from "./_core.js";
import { submitJob } from "./_runner.js";
import { createJob } from "./_store.js";

function errorStatus(error: unknown): number {
  const status = (error as { status?: unknown })?.status;
  return typeof status === "number" && status >= 400 && status < 600 ? status : 400;
}

/** POST /api/generate — reserve credits, then submit upstream. */
export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    res.status(405).json({ error: "Method not allowed." });
    return;
  }
  res.setHeader("Cache-Control", "no-store");

  const user = await requireUser(req, res);
  if (!user) return;

  const { key, source } = resolveOpenRouterKey(req, user.role);
  if (!key) {
    res.status(503).json({
      error:
        "Generation is not configured yet. The administrator must set OPENROUTER_API_KEY on the deployment.",
    });
    return;
  }

  try {
    const plane = validatePlane(req.body);
    const requestId = randomUUID();
    const costCents =
      user.role === "admin"
        ? 0
        : estimateModelCostCents(plane.model.providerModel, plane.settings, {
            surface: plane.model.surface,
          });

    const db = getFirestore();
    const reservation = await reserveCredits(db, {
      userId: user.uid,
      requestId,
      amountCents: costCents,
      provider: plane.provider,
      providerModel: plane.model.providerModel,
      kind: plane.model.surface,
      credentialSource: source,
      reason: "AI generation reservation",
      metadata: {
        modelId: plane.model.id,
        duration: plane.settings.duration ?? null,
        resolution: plane.settings.resolution ?? null,
        estimatedCostCents: costCents,
      },
    });

    res.setHeader("X-Credits-Balance-Cents", String(reservation.user.balanceCents));

    const job = {
      requestId,
      ownerId: user.uid,
      billable: source === "server" && user.role !== "admin",
      provider: "openrouter" as const,
      providerModel: plane.model.providerModel,
      model: plane.model.id,
      surface: plane.model.surface,
      prompt: plane.prompt,
      status: "queued" as const,
      createdAt: Date.now(),
      origin: requestOrigin(req),
    };
    await createJob(job);

    try {
      await submitJob(job, plane, key);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      res.status(errorStatus(error)).json({ error: message });
      return;
    }

    res.status(200).json({
      requestId,
      provider: plane.provider,
      balanceCents: reservation.user.balanceCents,
      reservedCents: reservation.user.reservedCents,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    res.status(errorStatus(error)).json({ error: message });
  }
}
