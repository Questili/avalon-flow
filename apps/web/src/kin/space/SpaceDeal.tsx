import type { KinWorkDraft, KinWorkRef } from "@t3tools/client-runtime/kin/kinWork";
import type { KinRecordKey } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { kinClient } from "../kinClient";
import { KinLazy } from "../KinLazy";
import { KinLoadingLine } from "../KinPageLine";
import {
  KinDealNewDialog,
  KinDealPage,
  KinProjectDialog,
  KinWorkNewDialog,
} from "../kinPlacePanels";
import { kinRecordPlace } from "../kinPlaces";
import { KinWorkRowSkeletons } from "../KinWorkParts";
import { useKinOwnerLevel } from "../useKinOwnerLevel";
import { useKinWorkChoices, useKinWorkDirectory, type KinWorkTarget } from "../useKinWork";
import type { Kit } from "./kit";

type Adding =
  | { readonly type: "task"; readonly draft: KinWorkDraft }
  | { readonly type: "project"; readonly party: KinWorkRef }
  | null;

/** Opens a record where it lives, as a message link or a search hit does. */
function useOpenElsewhere(target: KinWorkTarget) {
  const navigate = useNavigate();
  return (kind: "task" | "client" | "project", key: KinRecordKey) =>
    void navigate({
      ...kinRecordPlace({ kind, key }),
      params: { environmentId: target.environmentId, orgId: target.orgId },
    });
}

/**
 * A deal's page in a space: the whole deal as Deals draws it, its stage and moves, Won and Lost,
 * value, history, people, notes, files and tasks. Every change goes through Deals' own calls,
 * so who may change what is exactly as there.
 */
export function SpaceDeal(props: { readonly kit: Kit; readonly dealKey: KinRecordKey }) {
  const { target } = props.kit;
  const elsewhere = useOpenElsewhere(target);
  const directory = useKinWorkDirectory(target, true);
  const ownerLevel = useKinOwnerLevel(target.environmentId);
  const canAddTask = useAtomValue(kinClient.workCreate.permissionAtom(target.environmentId));
  const canAddProject = useAtomValue(
    kinClient.workProjectCreate.permissionAtom(target.environmentId),
  );
  const [adding, setAdding] = useState<Adding>(null);
  const choices = useKinWorkChoices(target, adding !== null, adding?.type === "task");
  return (
    <>
      <KinLazy fallback={<KinWorkRowSkeletons />}>
        <KinDealPage
          key={props.dealKey}
          {...target}
          dealKey={props.dealKey}
          frame="pane"
          directory={directory}
          onOpenTask={(key) => elsewhere("task", key)}
          onOpenClient={(key) => elsewhere("client", key)}
          onStartProject={
            canAddProject && ownerLevel ? (party) => setAdding({ type: "project", party }) : null
          }
          onAddTask={canAddTask ? (draft) => setAdding({ type: "task", draft }) : null}
          onClose={() => props.kit.close?.()}
        />
      </KinLazy>
      <KinLazy line fallback={<KinLoadingLine />} onDismiss={() => setAdding(null)}>
        {adding?.type === "task" ? (
          <KinWorkNewDialog
            {...target}
            directory={directory}
            choices={choices}
            start={adding.draft}
            // Added from the deal, it shows on the deal: the page stays put.
            onAdded={() => setAdding(null)}
            onClose={() => setAdding(null)}
          />
        ) : adding?.type === "project" ? (
          <KinProjectDialog
            {...target}
            editing={null}
            party={adding.party}
            choices={choices}
            directory={directory}
            onSaved={(key) => {
              setAdding(null);
              elsewhere("project", key);
            }}
            onOpenExisting={(key) => {
              setAdding(null);
              elsewhere("project", key);
            }}
            onClose={() => setAdding(null)}
          />
        ) : null}
      </KinLazy>
    </>
  );
}

/**
 * An add over deals in a space: Deals' own new-deal form (what, for whom, how much, when, stage,
 * who looks after it, the first next step), so a deal is added one way. The new deal opens on the
 * space's deal page.
 */
export function SpaceNewDeal(props: {
  readonly kit: Kit;
  readonly label: string;
  readonly primary: boolean;
  /** At phone width only its plus, so the header keeps the page's name. */
  readonly compact: boolean;
  /** The space's page a deal opens on; none keeps the space as it is. */
  readonly opens: string | null;
}) {
  const { kit } = props;
  const [open, setOpen] = useState(false);
  const directory = useKinWorkDirectory(kit.target, open);
  const choices = useKinWorkChoices(kit.target, open);
  return (
    <>
      <Button
        size="sm"
        variant={props.primary ? "default" : "outline"}
        aria-label={props.compact ? props.label : undefined}
        onClick={() => setOpen(true)}
      >
        <PlusIcon />
        <span className={props.compact ? "max-sm:hidden" : undefined}>{props.label}</span>
      </Button>
      <KinLazy line fallback={<KinLoadingLine />} onDismiss={() => setOpen(false)}>
        {open ? (
          <KinDealNewDialog
            {...kit.target}
            party={null}
            choices={choices}
            directory={directory}
            onAdded={(key) => {
              setOpen(false);
              if (props.opens !== null) kit.open(props.opens, key);
            }}
            onClose={() => setOpen(false)}
          />
        ) : null}
      </KinLazy>
    </>
  );
}
