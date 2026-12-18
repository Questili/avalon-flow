import { useKinChatOpensIn } from "../kin/useKinChatOpensIn";
import { KinRecordKey, KinOrgId, type EnvironmentId } from "@t3tools/contracts";
import {
  createFileRoute,
  redirect,
  useLocation,
  useNavigate,
  useRouter,
} from "@tanstack/react-router";
import * as Schema from "effect/Schema";

import {
  KIN_PROSPECTS_SPACE,
  kinSpaceOwnerOf,
  kinSpaceOwnerParam,
  validatedSearch,
} from "../kin/kinPlaceSearch";
import { KinSpacePage } from "../kin/KinSpacePage";

const isKey = Schema.is(KinRecordKey);

export const Route = createFileRoute("/_chat/kin/$environmentId/$orgId/space/$space")({
  // The open record and whose deals it is narrowed to ride in the address, so either can be
  // linked to and Back closes the record.
  validateSearch: (
    search: Record<string, unknown>,
  ): {
    readonly page?: string;
    readonly open?: KinRecordKey;
    readonly who?: string;
    readonly form?: "new" | "invoice" | "expense";
  } =>
    validatedSearch(search, ["page", "open", "who", "form"], {
      ...(!search.open &&
      (search.form === "new" || search.form === "invoice" || search.form === "expense")
        ? { form: search.form }
        : {}),
      ...(isKey(search.open) &&
      typeof search.page === "string" &&
      /^[a-z][a-z0-9-]{0,39}$/.test(search.page)
        ? { page: search.page, open: search.open }
        : {}),
      ...(kinSpaceOwnerOf(search.who) === null ? {} : { who: search.who as string }),
    }),
  // A `who` that names no one, malformed or cut short, is no choice: the address drops it.
  beforeLoad: ({ location, params, search }) => {
    // Deals is no Space of its own; its pipeline is Prospects', as the old Deals tab forwards.
    if (params.space === "deals")
      throw redirect({
        to: "/kin/$environmentId/$orgId/space/$space",
        params: { ...params, space: KIN_PROSPECTS_SPACE },
        search,
        replace: true,
        state: location.state,
      });
    if (search.who !== undefined || !/[?&]who=/.test(location.searchStr)) return;
    throw redirect({
      to: "/kin/$environmentId/$orgId/space/$space",
      params,
      search:
        search.page === undefined || search.open === undefined
          ? {}
          : { page: search.page, open: search.open },
      replace: true,
      state: location.state,
    });
  },
  component: KinSpaceRoute,
});

function KinSpaceRoute() {
  const { environmentId, orgId, space } = Route.useParams();
  const { page, open, who, form } = Route.useSearch();
  const navigate = useNavigate();
  const router = useRouter();
  const pushed = useLocation({ select: (location) => location.state.kinDialogPushed === true });
  const params = { environmentId, orgId };
  const opensIn = useKinChatOpensIn({ environmentId: environmentId as EnvironmentId, orgId });
  const kept = who === undefined ? {} : { who };
  return (
    <KinSpacePage
      key={`${environmentId}:${orgId}:${space}`}
      environmentId={environmentId as EnvironmentId}
      orgId={KinOrgId.make(orgId)}
      space={space}
      opensIn={opensIn}
      form={form}
      openPage={page ?? null}
      openKey={open ?? null}
      owner={kinSpaceOwnerOf(who)}
      onOwner={(owner) =>
        void navigate({
          to: "/kin/$environmentId/$orgId/space/$space",
          params: { ...params, space },
          search: {
            ...(page === undefined || open === undefined ? {} : { page, open }),
            ...(owner === null ? {} : { who: kinSpaceOwnerParam(owner) }),
          },
          replace: true,
          state: (state) => state,
        })
      }
      onOpen={(to) => {
        // Closing a record this page opened is the browser's Back, so Back never reopens it.
        if (to === null && pushed) {
          router.history.back();
          return;
        }
        void navigate({
          to: "/kin/$environmentId/$orgId/space/$space",
          params: { ...params, space },
          search: to === null ? kept : { ...kept, page: to.page, open: to.key },
          replace: to === null || open !== undefined || form !== undefined,
          state: (state) => ({
            ...state,
            kinDialogPushed: to !== null && ((open === undefined && form === undefined) || pushed),
          }),
        });
      }}
    />
  );
}
