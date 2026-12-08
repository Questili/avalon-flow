import { describe, expect, it } from "vite-plus/test";
import { providerAuthReturnUrl } from "./providerAuthReturnUrl.ts";

describe("provider auth return destinations the fork relies on", () => {
  it("returns to the dev build's Welcome and settings instance", () => {
    expect(providerAuthReturnUrl("t3code-dev://app/welcome?code=secret#agents:machine-id")).toBe(
      "t3code-dev://app/welcome#agents:machine-id",
    );
    expect(
      providerAuthReturnUrl("t3code-dev://app/settings/providers?instanceId=work&code=secret"),
    ).toBe("t3code-dev://app/settings/providers?instanceId=work");
  });

  it("returns to the upstream hosted client without leaking the code", () => {
    expect(
      providerAuthReturnUrl("https://app.t3.codes/settings/providers?instanceId=work&code=secret"),
    ).toBe("https://app.t3.codes/settings/providers?instanceId=work");
  });

  it.each([
    "http://app.t3.codes/welcome",
    "https://app.t3.codes.example/welcome",
    "https://user@app.t3.codes/welcome",
  ])("rejects %s", (url) => expect(providerAuthReturnUrl(url)).toBeUndefined());
});
