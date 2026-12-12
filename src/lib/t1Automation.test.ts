import { describe, expect, it } from "vitest";

import { parseT1OpenProjectId } from "./t1Automation";

describe("parseT1OpenProjectId", () => {
  it("accepts canonical project ids", () => {
    expect(parseT1OpenProjectId("proj_1800936f37dd4910ab890f53c1d3c303")).toBe(
      "proj_1800936f37dd4910ab890f53c1d3c303",
    );
    expect(parseT1OpenProjectId("  proj_abc123  ")).toBe("proj_abc123");
  });

  it("rejects routes and garbage", () => {
    expect(parseT1OpenProjectId("home")).toBeNull();
    expect(parseT1OpenProjectId("project/foo")).toBeNull();
    expect(parseT1OpenProjectId("")).toBeNull();
  });
});