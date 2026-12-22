import type { SpaceEntryAdd } from "@t3tools/client-runtime/avalon/avalonSpaceEntry";
import { avalonSpaceBlocks, avalonSpaceRegisterId, type AvalonSpaceBody } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";

import type { Kit } from "./kit";
import { SpaceAddPlace, useSpaceAdd } from "./SpaceAdds";
import { SpaceEntryNewDialog } from "./SpaceEntryNew";

/**
 * Lists' Add entry for each team list the home shows, offered by the header's add button where
 * that list sits in the page. Each opens Lists' own new entry form.
 */
export function SpaceEntryAdds(props: {
  readonly kit: Kit;
  readonly body: AvalonSpaceBody;
  readonly home: AvalonSpaceBody["pages"][number] | undefined;
  readonly adds: ReadonlyArray<SpaceEntryAdd>;
}) {
  const blocks = avalonSpaceBlocks({ ...props.body, pages: props.home ? [props.home] : [] });
  return props.adds.map((add) => {
    const at = blocks.find(
      (block) => "source" in block && avalonSpaceRegisterId(block.source.list) === add.list,
    );
    return (
      <SpaceAddPlace key={add.list} block={at?.id ?? `entry:${add.list}`}>
        <EntryAdd kit={props.kit} add={add} />
      </SpaceAddPlace>
    );
  });
}

function EntryAdd(props: { readonly kit: Kit; readonly add: SpaceEntryAdd }) {
  const gt = useGT();
  const { kit, add } = props;
  const [adding, setAdding] = useState(false);
  useSpaceAdd({
    label: add.title === null ? gt`Add entry` : gt`Add to ${{ list: add.title }}`,
    run: () => setAdding(true),
    same: `entry:${add.list}`,
  });
  if (!adding) return null;
  return (
    <SpaceEntryNewDialog
      kit={kit}
      list={add.list}
      onClose={() => setAdding(false)}
      onAdded={(key) => {
        setAdding(false);
        if (add.opens !== null) kit.open(add.opens, key);
      }}
    />
  );
}
