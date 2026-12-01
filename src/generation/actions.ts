import type { GenerationPlane } from "./catalog";
import { MissingCredentialsError, credentialHeaders, hasAnyCredentials } from "./credentials";
import { getGenerationStatuses, getServerRuns, recoverGeneration, submitGeneration } from "./platform";
import type { StatusResult } from "./platform";

export { MissingCredentialsError };
export async function submitGenerationGuarded(plane: GenerationPlane) {
  if (!hasAnyCredentials()) throw new MissingCredentialsError();
  return submitGeneration(plane);
}
export { submitGeneration, getGenerationStatuses, recoverGeneration, getServerRuns };
export async function getGenerationStatusesData(data: unknown): Promise<StatusResult[]> {
  return getGenerationStatuses(data);
}
export async function getProviderHealth(): Promise<Record<string, unknown>> {
  const response = await fetch("/api/providers/health", { headers: { ...credentialHeaders() } });
  if (!response.ok) throw new Error("Provider health check failed");
  return (await response.json()) as Record<string, unknown>;
}
export { saveCredentials, loadCredentials, hasAnyCredentials, clearCredentials } from "./credentials";
