/**
 * The Pages drive client against `spec/conformance/vault-drive-protocol.json`
 * (ADR 0144): for every exchange, the client must send exactly the request
 * the spec records and read the recorded answer the way the protocol means
 * it. The daemon replays the same exchanges against its real router
 * (`crates/daemon/src/vault_drive_conformance_tests.rs`).
 */
import {
  type BoundaryValue,
  type JsonObject,
  asBufferSource,
  isJsonObject,
  isString,
  overlapCast,
} from "@opensesame/os-domain";
import { FILE_PART_BYTES } from "@opensesame/vault-core";
import { afterEach, describe, expect, it, vi } from "vitest";
import spec from "../../../../../spec/conformance/vault-drive-protocol.json" with {
  type: "json",
};
import {
  DriveError,
  driveClientSeams,
  readDrive,
  writeDrive,
} from "./client.js";
import { PAIRING_PREFIX, parsePairingCode } from "./pairing.js";
import { listDriveParts, readDrivePart, writeDrivePart } from "./parts.js";
import {
  DRIVE_SNAPSHOT_FORMAT,
  type DriveSnapshot,
  parseDriveSnapshot,
} from "./snapshot.js";

const original = driveClientSeams.fetch;
const pairing = {
  url: spec.pairing.url,
  slot: spec.pairing.slot,
  key: spec.pairing.key,
  label: spec.pairing.label,
};
const WRONG_KEY = "w".repeat(43);

const SNAPSHOTS: JsonObject = spec.snapshots;

/** `"$name"` → `snapshots[name]`, anywhere in a value. */
function resolve(value: BoundaryValue): BoundaryValue {
  if (isString(value) && value.startsWith("$")) {
    return SNAPSHOTS[value.slice(1)];
  }
  if (isJsonObject(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, inner]) => [key, resolve(inner)]),
    );
  }
  return value;
}

function replay(
  request: { method: string; key: string },
  path: string,
  status: number,
  body: BodyInit | null,
) {
  const key = request.key === "slot" ? pairing.key : WRONG_KEY;
  const send = vi.fn<typeof driveClientSeams.fetch>(
    async () => new Response(body, { status }),
  );
  driveClientSeams.fetch = send;
  return {
    as: { ...pairing, key },
    sentBody() {
      expect(send).toHaveBeenCalledTimes(1);
      const [url, init] = send.mock.calls[0] ?? [];
      expect(url).toBe(pairing.url + path.replace("{slot}", pairing.slot));
      expect(init?.method).toBe(request.method);
      expect(new Headers(init?.headers).get("authorization")).toBe(
        `Bearer ${key}`,
      );
      return init?.body;
    },
  };
}

afterEach(() => {
  driveClientSeams.fetch = original;
});

describe("drive protocol conformance", () => {
  it("reads the pairing code the daemon prints", () => {
    expect(PAIRING_PREFIX).toBe(spec.pairing.prefix);
    expect(parsePairingCode(spec.pairing.code)).toEqual(pairing);
  });

  it("agrees on the snapshot format, and every recorded snapshot parses", () => {
    expect(DRIVE_SNAPSHOT_FORMAT).toBe(spec.snapshotFormat);
    for (const snapshot of Object.values(spec.snapshots)) {
      expect(parseDriveSnapshot(snapshot)).toEqual(snapshot);
    }
  });

  for (const { name, request, response } of spec.exchanges) {
    it(name, async () => {
      const { as, sentBody } = replay(
        request,
        spec.path,
        response.status,
        JSON.stringify(resolve(response.body)),
      );
      const expected = "body" in request ? resolve(request.body) : undefined;
      const body = isJsonObject(expected) ? expected : undefined;
      const snapshot: DriveSnapshot = overlapCast(body?.snapshot);
      const call =
        request.method === "GET"
          ? readDrive(as)
          : writeDrive(as, Number(body?.expected_generation), snapshot);
      const outcome = await call.catch((error: DriveError) => error);

      const raw = sentBody();
      expect(raw === undefined ? undefined : JSON.parse(String(raw))).toEqual(
        body,
      );

      const answer: JsonObject = overlapCast(resolve(response.body));
      if (response.status === 200 && request.method === "GET") {
        expect(outcome).toEqual({
          generation: answer.generation,
          snapshot: answer.snapshot,
        });
      } else if (response.status === 200 || response.status === 409) {
        expect(outcome).toEqual({
          ok: response.status === 200,
          generation: answer.generation,
        });
      } else {
        expect(outcome).toBeInstanceOf(DriveError);
        const refused: DriveError = overlapCast(outcome);
        expect(refused.status).toBe(response.status);
      }
    });
  }
});

function bytesOf(b64: string): Uint8Array {
  const padded = b64.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
}

describe("the parts client, exchange by exchange", () => {
  for (const { name, request, response } of spec.parts.exchanges) {
    it(name, async () => {
      const { part, bytesB64 } = request;
      const path = spec.parts.path + (part ? `/${part}` : "");
      const body = response.bytesB64
        ? asBufferSource(bytesOf(response.bytesB64))
        : (JSON.stringify(response.body) ?? null);
      const { as, sentBody } = replay(request, path, response.status, body);
      const call = !part
        ? listDriveParts(as)
        : request.method === "PUT" && bytesB64
          ? writeDrivePart(as, part, bytesOf(bytesB64))
          : readDrivePart(as, part);
      const outcome = await call.catch((error: Error) => {
        if (error instanceof Error) return error;
        throw error;
      });
      const raw = sentBody();
      if (bytesB64) expect(raw).toEqual(bytesOf(bytesB64));
      if (response.status === 401) {
        expect(outcome).toBeInstanceOf(DriveError);
      } else if (response.bytesB64) {
        expect(outcome).toEqual(bytesOf(response.bytesB64));
      } else if (response.status === 404) {
        expect(outcome).toBeNull();
      } else if (response.body?.parts) {
        expect(outcome).toEqual(new Set(response.body.parts));
      } else {
        expect(outcome).toBeUndefined();
      }
    });
  }

  it("seals parts no larger than the drive accepts", () => {
    // A part is a chunk and its 16-byte GCM tag.
    expect(FILE_PART_BYTES + 16).toBeLessThanOrEqual(
      spec.parts.limits.maxPartBytes,
    );
  });
});
