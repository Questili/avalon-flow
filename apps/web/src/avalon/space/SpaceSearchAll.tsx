import { AVALON_WORK_HOME } from "@t3tools/client-runtime/avalon/avalonWorkHome";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { SearchIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "../../components/ui/button";
import { AvalonLazy } from "../AvalonLazy";
import { AvalonSearchDialog } from "../avalonPlacePanels";
import { avalonSearchHitPlace } from "../avalonPlaces";
import { openAvalonSettings } from "../avalonSettingsAddress";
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
        aria-label={AVALON_WORK_HOME.search}
        onClick={() => setSearching(true)}
      >
        <SearchIcon />
      </Button>
      {searching ? (
        <AvalonLazy fallback={null} onDismiss={() => setSearching(false)}>
          <AvalonSearchDialog
            {...target}
            initialText=""
            onClose={() => setSearching(false)}
            onOpen={(hit) => {
              setSearching(false);
              const place = avalonSearchHitPlace(hit);
              if (place === null) openAvalonSettings(router.history, "memory", hit.title);
              else
                void navigate({
                  ...place,
                  params: { environmentId: target.environmentId, orgId: target.orgId },
                  state: { avalonRecordPushed: true },
                });
            }}
          />
        </AvalonLazy>
      ) : null}
    </>
  );
}
