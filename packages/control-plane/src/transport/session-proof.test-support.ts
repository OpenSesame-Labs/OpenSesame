/** What the session proofs in `spec/formal/auth` run against the Lean model. */
export { authMiddleware } from "../middleware/auth.js";
export type { Variables } from "../middleware/context.js";
export { DurableMap } from "../repos/durable-map.js";
export {
  legacyPrehashedRowId,
  rekeyKeys,
} from "../repos/durable-map-legacy.js";
export { decodeRecord, encodeRecord } from "../repos/durable-record.js";
export { mappingBindings } from "./__tests__/server-helpers.js";
export { loadTransportMaterial } from "./config.js";
export { createTransportListener, peerOf } from "./listener.js";
export { type AttestedPeer, attestPeer } from "./peer-evidence.js";
export {
  type ListenerProvenance,
  type RecordEvidenceInput,
  bindingPeerOf,
  recordRequestEvidence,
  requestEvidenceOf,
} from "./request-evidence.js";
export {
  EMPTY_BINDINGS,
  parseServiceBindings,
} from "./service-admission.js";
