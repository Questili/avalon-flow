import { useAtomValue } from "@effect/atom-react";
import {
  createAvalonPeopleFaces,
  avalonPersonSeed,
  type AvalonPersonFace,
} from "@t3tools/client-runtime/avalon/avalonProfiles";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type {
  AvalonPersonProfile,
  AvalonPeopleProfilesResult,
} from "@t3tools/contracts/avalonPeople";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useEffect, useSyncExternalStore } from "react";

import { useAssetUrls } from "../assets/assetUrls";
import { avalonClient } from "./avalonClient";
import { useAvalonHost } from "./useAvalonHost";

const noTeamProfilesAtom: Atom.Atom<AsyncResult.AsyncResult<AvalonPeopleProfilesResult, unknown>> =
  Atom.make(AsyncResult.initial());

export function useAvalonProfiles(environmentId: EnvironmentId | null, orgId: AvalonOrgId | null) {
  return useAtomValue(
    environmentId === null || orgId === null
      ? noTeamProfilesAtom
      : avalonClient.profiles({ environmentId, input: { orgId } }),
  );
}

/** People's names and chosen pictures, by avatar seed. `AvalonPicturesHost` keeps it current. */
const avalonPeopleFaces = createAvalonPeopleFaces();

export function useAvalonPersonFace(seed: string): AvalonPersonFace | undefined {
  return useSyncExternalStore(avalonPeopleFaces.subscribe, () => avalonPeopleFaces.get(seed));
}

/** Reads everyone's name and picture once for the Avalon host, so every avatar slot can show it. */
export function AvalonPicturesHost() {
  const host = useAvalonHost();
  const ready = host._tag === "host" && host.probe._tag === "ready" ? host : null;
  const orgId =
    ready !== null && ready.probe._tag === "ready" ? (ready.probe.orgs.me[0]?.orgId ?? null) : null;
  const result = useAvalonProfiles(ready?.environmentId ?? null, orgId);
  const profiles =
    result === null ? [] : (Option.getOrNull(AsyncResult.value(result))?.profiles ?? []);
  if (ready === null) return null;
  return <PictureUrls environmentId={ready.environmentId} profiles={profiles} />;
}

function PictureUrls(props: {
  readonly environmentId: EnvironmentId;
  readonly profiles: ReadonlyArray<AvalonPersonProfile>;
}) {
  const pictured = props.profiles.filter((profile) => profile.pictureId !== null);
  const urls = useAssetUrls(
    props.environmentId,
    pictured.map((profile) => ({
      _tag: "attachment" as const,
      attachmentId: profile.pictureId ?? "",
      fileName: "picture",
    })),
  );
  const pictures = new Map(pictured.map((profile, index) => [profile.personId, urls[index]]));
  const faces = props.profiles.map(
    (profile) =>
      [
        avalonPersonSeed(profile.personId),
        { name: profile.displayName, picture: pictures.get(profile.personId) ?? null },
      ] as const,
  );
  const key = JSON.stringify(faces);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes names and signed picture URLs to the avatar store every avatar slot reads
  useEffect(() => {
    avalonPeopleFaces.set(new Map(JSON.parse(key) as Array<[string, AvalonPersonFace]>));
  }, [key]);
  return null;
}
