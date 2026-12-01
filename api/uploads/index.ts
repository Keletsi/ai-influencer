import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import type { VercelRequest, VercelResponse } from "@vercel/node";

import { requireUser } from "../_auth.js";

const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;

/**
 * POST /api/uploads — issues a short-lived client token for a Blob upload.
 *
 * The browser posts the file straight to Vercel Blob, so a 10 MB reference
 * image or a 20 MB clip never has to fit inside a Function's 4.5 MB body
 * limit. Only a signed-in member of this app can mint a token.
 */
export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    res.status(405).json({ error: "Method not allowed." });
    return;
  }
  res.setHeader("Cache-Control", "no-store");

  const user = await requireUser(req, res);
  if (!user) return;

  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    res.status(503).json({ error: "Upload storage is not configured." });
    return;
  }

  const body = req.body as HandleUploadBody;
  try {
    const result = await handleUpload({
      body,
      request: req,
      onBeforeGenerateToken: async () => ({
        allowedContentTypes: [
          "image/*",
          "video/*",
          "audio/*",
          "application/octet-stream",
        ],
        maximumSizeInBytes: MAX_UPLOAD_BYTES,
        addRandomSuffix: true,
        tokenPayload: JSON.stringify({ uid: user.uid }),
      }),
    });
    res.status(200).json(result);
  } catch (error) {
    res.status(400).json({
      error: error instanceof Error ? error.message : "Upload could not be started.",
    });
  }
}
