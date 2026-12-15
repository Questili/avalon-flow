import { KIN_WORK_HOME } from "@t3tools/client-runtime/kin/kinWorkHome";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { SearchIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "../../components/ui/button";
import { KinLazy } from "../KinLazy";
import { KinSearchDialog } from "../kinPlacePanels";
import { kinSearchHitPlace } from "../kinPlaces";
import { openKinSettings } from "../kinSettingsAddress";
import type { Kit } from "./kit";

/** The header's Search your work, for a home whose own list search stays on its page. */
export function SpaceSearchAll(props: { readonly target: Kit["target"] }) {
  const { target } = props;
  const navigate = useNavigate();
  const router = useRouter();
  const [searching, setSearching] = useState(false);
  return (
    <>
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label={KIN_WORK_HOME.search}
        onClick={() => setSearching(true)}
      >
        <SearchIcon />
      </Button>
      {searching ? (
        <KinLazy fallback={null} onDismiss={() => setSearching(false)}>
          <KinSearchDialog
            {...target}
            initialText=""
            onClose={() => setSearching(false)}
            onOpen={(hit) => {
              setSearching(false);
              const place = kinSearchHitPlace(hit);
              if (place === null) openKinSettings(router.history, "memory", hit.title);
              else
                void navigate({
                  ...place,
                  params: { environmentId: target.environmentId, orgId: target.orgId },
                  state: { kinRecordPushed: true },
                });
            }}
          />
        </KinLazy>
      ) : null}
    </>
  );
}
