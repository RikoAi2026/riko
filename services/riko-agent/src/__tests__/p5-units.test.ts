import { describe, it, expect } from "vitest";
import { isRetriable } from "../loop";

describe("isRetriable — Bedrock/network transient classifier", () => {
  it("retries Bedrock throttle/capacity/timeout family", () => {
    for (const n of ["ThrottlingException", "TooManyRequestsException", "ServiceUnavailableException",
      "InternalServerException", "ModelTimeoutException", "ModelNotReadyException", "ModelErrorException"])
      expect(isRetriable(n)).toBe(true);
  });
  it("retries common socket/network errors", () => {
    for (const n of ["TimeoutError", "Error"]) expect(isRetriable(n, "socket hang up")).toBe(true);
    expect(isRetriable("Error", "read ECONNRESET")).toBe(true);
    expect(isRetriable("FetchError", "network error")).toBe(true);
  });
  it("does NOT retry hard errors (validation, access, unknown-model) → fall to next model", () => {
    for (const n of ["ValidationException", "AccessDeniedException", "ResourceNotFoundException", "SerializationException"])
      expect(isRetriable(n)).toBe(false);
  });
});
