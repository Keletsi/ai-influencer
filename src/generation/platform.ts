import { credentialHeaders } from "./credentials";
import { emitCreditsUpdate } from "@/auth/credits";

export type GenerationKind = "image" | "video";

export type GenerationStatus = {
  requestId: string;
  status: string;
  /** Terminal images, or the single video — the shape the studio reads. */
  images?: Array<{ url: string }>;
  video?: { url: string };
  error?: string;
  /** Upstream job id at the provider, so the run can be looked up or resumed
      outside this studio. */
  providerJobId?: string;
  /** What the provider says the run cost, in US dollars. */
  costUsd?: number;
  usage?: Record<string, unknown>;
};

export type StatusResult =
  | { requestId: string; status: GenerationStatus }
  | { requestId: string; error: string };

export type QueuedGeneration = { requestId: string; provider: string };

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function stringField(value: Record<string, unknown>, key: string): string | undefined {
  const field = value[key];
  return typeof field === "string" ? field : undefined;
}

function attachmentsOf(value: unknown): Record<string, string[]> | undefined {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  const out: Record<string, string[]> = {};
  for (const [role, list] of Object.entries(value as Record<string, unknown>)) {
    if (!Array.isArray(list)) continue;
    const names = list.map((name) => String(name)).filter(Boolean);
    if (names.length) out[role] = names;
  }
  return Object.keys(out).length ? out : undefined;
}

function mapStatus(row: Record<string, unknown>, requestId: string): GenerationStatus {
  const urls = (Array.isArray(row.urls) ? row.urls : []).map((u) => String(u)).filter(Boolean);
  const kind = row.kind === "image" ? "image" : "video";
  const usage =
    row.usage !== null && typeof row.usage === "object" && !Array.isArray(row.usage)
      ? (row.usage as Record<string, unknown>)
      : undefined;
  return {
    requestId,
    status: stringField(row, "status") ?? "unknown",
    images: kind === "image" ? urls.map((url) => ({ url })) : [],
    video: kind === "video" && urls[0] ? { url: urls[0] } : undefined,
    ...(stringField(row, "error") ? { error: stringField(row, "error") } : {}),
    ...(stringField(row, "providerJobId") ? { providerJobId: stringField(row, "providerJobId") } : {}),
    ...(typeof row.costUsd === "number" ? { costUsd: row.costUsd } : {}),
    ...(usage ? { usage } : {}),
  };
}

export async function submitGeneration(plane: unknown): Promise<QueuedGeneration> {
  const response = await fetch("/api/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...credentialHeaders() },
    body: JSON.stringify(plane),
  });
  const data = asRecord(await response.json().catch(() => ({})));
  if (!response.ok || typeof data.requestId !== "string") {
    throw new Error(
      (data.error as string | undefined) ?? `Generation start failed (${response.status})`,
    );
  }
  if (typeof data.balanceCents === "number") {
    emitCreditsUpdate({
      balanceCents: data.balanceCents,
      ...(typeof data.reservedCents === "number" ? { reservedCents: data.reservedCents } : {}),
    });
  }
  return { requestId: data.requestId, provider: stringField(data, "provider") ?? "" };
}

export async function getGenerationStatuses(data: unknown): Promise<StatusResult[]> {
  const record = asRecord(data);
  const ids = (Array.isArray(record.requestIds) ? record.requestIds : [record.requestId])
    .map((id) => String(id))
    .filter(Boolean);
  if (ids.length === 0) throw new Error("Missing request ids");

  const response = await fetch(
    `/api/generate/status?requestIds=${encodeURIComponent(ids.join(","))}`,
    { headers: { ...credentialHeaders() } },
  );
  const payload = asRecord(await response.json().catch(() => ({})));
  if (!response.ok) {
    throw new Error(stringField(payload, "error") ?? `Status poll failed (${response.status})`);
  }

  const out: StatusResult[] = [];
  const statuses = Array.isArray(payload.statuses) ? payload.statuses : [];
  for (const row of statuses) {
    const record = asRecord(row);
    const requestId = stringField(record, "requestId") ?? "";
    const status = stringField(record, "status");
    if (!requestId) continue;
    if (status === "completed" || status === "failed") {
      out.push({ requestId, status: mapStatus(record, requestId) });
    } else if (stringField(record, "error")) {
      out.push({ requestId, error: stringField(record, "error")! });
    }
  }
  return out;
}

export type RecoveredRun = {
  /** Provider state at the moment of recovery ("completed", "failed", …). */
  state: string;
  /** True when the bytes were pulled down and the job is deliverable again. */
  recovered: boolean;
  job: GenerationStatus;
};

/** Ask the server to re-poll OpenRouter for a job whose delivery was lost.
    This never starts a new render — it only fetches a result already paid for. */
export async function recoverGeneration(requestId: string): Promise<RecoveredRun> {
  const response = await fetch(`/api/generate/recover/${encodeURIComponent(requestId)}`, {
    method: "POST",
    headers: { ...credentialHeaders() },
  });
  const payload = asRecord(await response.json().catch(() => ({})));
  if (!response.ok) {
    throw new Error(stringField(payload, "error") ?? `Recovery failed (${response.status})`);
  }
  const job = asRecord(payload.job);
  return {
    state: stringField(payload, "state") ?? "",
    recovered: payload.recovered === true,
    job: mapStatus(job, stringField(job, "requestId") ?? requestId),
  };
}

export type ServerRun = {
  requestId: string;
  status: string;
  kind?: GenerationKind;
  urls: string[];
  providerJobId?: string;
  costUsd?: number;
  model?: string;
  providerModel?: string;
  /** The prompt the job was submitted with, when the server logged it. */
  prompt?: string;
  /** Role → file names, recorded at submit time so "was it attached?" has an
      answer even after the browser's own store is cleared. */
  attachments?: Record<string, string[]>;
  createdAt?: number;
  finishedAt?: number;
};

/** The server's own job log. Unlike browser history it survives a cleared
    profile, so a completed render can be brought back into the gallery.
    `available` limits the list to runs whose file is already on disk. */
export async function getServerRuns(limit = 60, available = false): Promise<ServerRun[]> {
  const query = `limit=${encodeURIComponent(limit)}${available ? "&available=1" : ""}`;
  const response = await fetch(`/api/generate/runs?${query}`, {
    headers: { ...credentialHeaders() },
  });
  const payload = asRecord(await response.json().catch(() => ({})));
  if (!response.ok) {
    throw new Error(stringField(payload, "error") ?? `Run log failed (${response.status})`);
  }
  const rows = Array.isArray(payload.runs) ? payload.runs : [];
  return rows.map((row) => {
    const record = asRecord(row);
    const urls = (Array.isArray(record.urls) ? record.urls : []).map((u) => String(u)).filter(Boolean);
    const attachments = attachmentsOf(record.attachments);
    return {
      requestId: stringField(record, "requestId") ?? "",
      status: stringField(record, "status") ?? "unknown",
      kind: record.kind === "image" ? ("image" as const) : record.kind === "video" ? ("video" as const) : undefined,
      urls,
      ...(stringField(record, "providerJobId") ? { providerJobId: stringField(record, "providerJobId") } : {}),
      ...(typeof record.costUsd === "number" ? { costUsd: record.costUsd } : {}),
      ...(stringField(record, "model") ? { model: stringField(record, "model") } : {}),
      ...(stringField(record, "providerModel") ? { providerModel: stringField(record, "providerModel") } : {}),
      ...(stringField(record, "prompt") ? { prompt: stringField(record, "prompt") } : {}),
      ...(attachments ? { attachments } : {}),
      ...(typeof record.createdAt === "number" ? { createdAt: record.createdAt } : {}),
      ...(typeof record.finishedAt === "number" ? { finishedAt: record.finishedAt } : {}),
    };
  }).filter((run) => Boolean(run.requestId));
}
