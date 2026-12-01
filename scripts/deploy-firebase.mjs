/**
 * Deploy only Firestore security rules. This script is intentionally opt-in:
 *
 *   node scripts/deploy-firebase.mjs --project <firebase-project-id> --confirm
 *
 * Without --confirm it prints the command and makes no network calls. It uses
 * the same sanitized Firebase Admin credential resolution as the server and
 * never deploys indexes or touches Firestore data.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import admin from "firebase-admin";

const sdk = admin.default;

import { getAdminApp, getFirebaseStatus } from "../server/firebase.js";

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const RULES_PATH = path.join(PROJECT_ROOT, "firestore.rules");

function argumentValue(name) {
  const index = process.argv.indexOf(name);
  if (index < 0) return null;
  const value = process.argv[index + 1];
  if (!value || value.startsWith("--")) throw new Error(`${name} requires a value.`);
  return value.trim();
}

async function main() {
  if (process.argv.includes("--help")) {
    console.log("Usage: node scripts/deploy-firebase.mjs --project <project-id> --confirm");
    console.log("Without --confirm, only the safe deployment command is printed.");
    return;
  }

  const status = getFirebaseStatus();
  if (!status.configured || !status.projectId) {
    throw new Error(
      "Firebase Admin is not configured. Set FIREBASE_SERVICE_ACCOUNT_JSON or FIREBASE_SERVICE_ACCOUNT before deploying rules.",
    );
  }

  const requestedProject = argumentValue("--project");
  if (requestedProject && requestedProject !== status.projectId) {
    throw new Error(
      `Refusing to deploy: --project ${requestedProject} does not match the service account project ${status.projectId}.`,
    );
  }

  const command = `node scripts/deploy-firebase.mjs --project ${status.projectId} --confirm`;
  if (!process.argv.includes("--confirm")) {
    console.log("Dry run: no rules were deployed. Review firestore.rules, then run:");
    console.log(command);
    return;
  }

  const source = await fs.readFile(RULES_PATH, "utf8");
  if (!source.trim()) throw new Error("firestore.rules is empty; refusing to deploy.");

  const rules = sdk.securityRules(getAdminApp());
  const released = await rules.releaseFirestoreRulesetFromSource(source);
  console.log(`Deployed Firestore ruleset ${released.name} to project ${status.projectId}.`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Firestore rules deployment failed.");
  process.exitCode = 1;
});
