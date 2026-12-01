import { getFirestore } from "../../server/firebase.js";
import type { AuthedUser } from "../_auth.js";

/** A delivered output. Bytes either live in Firestore (`blob`) or upstream. */
export interface JobSource {
  kind: "blob" | "url" | "video";
  /** Firestore blob id when kind === "blob". */
  id?: string;
  /** Signed provider URL when kind === "url". */
  url?: string;
  contentType?: string;
}

export interface JobRecord {
  requestId: string;
  ownerId: string;
  /** True when the run spends the user's rand balance (server key, non-admin). */
  billable: boolean;
  provider: "openrouter";
  providerModel: string;
  model: string;
  surface: "image" | "video";
  prompt: string;
  attachments?: Record<string, string[]>;
  status: "queued" | "running" | "completed" | "failed";
  createdAt: number;
  finishedAt?: number;
  providerJobId?: string;
  providerUrls?: string[];
  providerUrlsExpireAt?: number | null;
  sources?: JobSource[];
  urls?: string[];
  costUsd?: number;
  chargedCents?: number;
  usage?: Record<string, unknown>;
  error?: string;
  settled?: boolean;
  origin?: string;
  /** Lease timestamp used to make status polling single-writer. */
  advancingAt?: number;
}

const COLLECTION = "generationJobs";
const MAX_SCAN = 200;

/** Firestore rejects `undefined`; drop it rather than teaching every caller. */
function compact<T>(value: T): T {
  if (Array.isArray(value)) return value.map(compact) as unknown as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (entry !== undefined) out[key] = compact(entry);
    }
    return out as T;
  }
  return value;
}

export function isRequestId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
  );
}

export async function createJob(job: JobRecord): Promise<void> {
  await getFirestore().doc(`${COLLECTION}/${job.requestId}`).set(compact(job));
}

export async function getJob(requestId: string): Promise<JobRecord | null> {
  if (!isRequestId(requestId)) return null;
  const snapshot = await getFirestore().doc(`${COLLECTION}/${requestId}`).get();
  if (!snapshot.exists) return null;
  return snapshot.data() as JobRecord;
}

export async function updateJob(requestId: string, patch: Partial<JobRecord>): Promise<void> {
  if (!isRequestId(requestId)) return;
  await getFirestore()
    .doc(`${COLLECTION}/${requestId}`)
    .set(compact(patch), { merge: true });
}

export async function listJobs(user: AuthedUser, limit: number): Promise<JobRecord[]> {
  const collection = getFirestore().collection(COLLECTION);
  if (user.role === "admin") {
    const snapshot = await collection.orderBy("createdAt", "desc").limit(limit).get();
    return snapshot.docs.map((doc: { data(): unknown }) => doc.data() as JobRecord);
  }
  // No composite index: fetch this owner's recent runs and order in memory.
  const snapshot = await collection.where("ownerId", "==", user.uid).limit(MAX_SCAN).get();
  return snapshot.docs
    .map((doc: { data(): unknown }) => doc.data() as JobRecord)
    .sort((a: JobRecord, b: JobRecord) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
    .slice(0, limit);
}
