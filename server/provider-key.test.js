import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { keyFingerprint, refreshEnvFile } from "./provider-key.js";

const files = [];
const touched = [];

function tempEnv(name, contents) {
  const file = path.join(os.tmpdir(), `ohf-env-${name}-${Date.now()}-${files.length}.env`);
  fs.writeFileSync(file, contents);
  files.push(file);
  return file;
}

function setEnv(name, value) {
  touched.push(name);
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

/** Force a distinct mtime so the mtime-based cache cannot hide a rewrite. */
function rewrite(file, contents, seconds) {
  fs.writeFileSync(file, contents);
  const when = new Date(Date.now() + seconds * 1000);
  fs.utimesSync(file, when, when);
}

afterEach(() => {
  for (const name of touched.splice(0)) delete process.env[name];
  for (const file of files.splice(0)) {
    try {
      fs.unlinkSync(file);
    } catch {
      /* already gone */
    }
  }
});

describe("live .env refresh", () => {
  it("fills missing variables without clobbering in-process overrides", () => {
    setEnv("OHF_TEST_A", "from-process");
    setEnv("OHF_TEST_B", undefined);
    const file = tempEnv("baseline", "OHF_TEST_A=from-file\nOHF_TEST_B=also-from-file\n");

    refreshEnvFile(file);

    expect(process.env.OHF_TEST_A).toBe("from-process");
    expect(process.env.OHF_TEST_B).toBe("also-from-file");
  });

  it("applies a rotated value that originally came from the file", () => {
    setEnv("OHF_TEST_KEY", "old-key-000000000000");
    const file = tempEnv("rotate", "OHF_TEST_KEY=old-key-000000000000\n");
    expect(refreshEnvFile(file)).toBe(false);

    rewrite(file, "OHF_TEST_KEY=new-key-111111111111\n", 2);
    expect(refreshEnvFile(file)).toBe(true);

    expect(process.env.OHF_TEST_KEY).toBe("new-key-111111111111");
  });

  it("keeps an explicit in-process override across rotations", () => {
    setEnv("OHF_TEST_PIN", "pinned-key-0000000000");
    const file = tempEnv("override", "OHF_TEST_PIN=file-key-999999999999\n");
    refreshEnvFile(file);

    rewrite(file, "OHF_TEST_PIN=rotated-key-1111111111\n", 2);
    refreshEnvFile(file);

    expect(process.env.OHF_TEST_PIN).toBe("pinned-key-0000000000");
  });

  it("does nothing when the file has not changed", () => {
    setEnv("OHF_TEST_IDLE", "idle-key-000000000000");
    const file = tempEnv("idle", "OHF_TEST_IDLE=idle-key-000000000000\n");

    refreshEnvFile(file);

    expect(refreshEnvFile(file)).toBe(false);
  });
});

describe("key fingerprints", () => {
  it("shows enough to identify a key without revealing it", () => {
    // Fake placeholder key — never commit real provider keys, even in tests.
    expect(keyFingerprint("example-provider-key-0123456789abcdef0123456789abcdef")).toBe(
      "example-pr…cdef",
    );
    expect(keyFingerprint("short")).toBeNull();
    expect(keyFingerprint(undefined)).toBeNull();
  });
});
