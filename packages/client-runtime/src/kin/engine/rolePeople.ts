import type {
  KinEnginePeople,
  KinEngineRole,
  KinEngineRoleChange,
  KinEngineRoleNeed,
} from "@t3tools/contracts";
import type { M } from "gt-i18n";

import { formatConjunctionList } from "../../listFormat.ts";
import { KIN_ENGINE_COPY as COPY } from "./copy.ts";

/** The versions whose words were on screen, sent back so nobody gives what they didn't read. */
export const kinRolesRead = (people: KinEnginePeople) => {
  const read = new Map(
    people.roles.flatMap((role) =>
      role.in.flatMap((part) => [
        [part.space, part.version] as const,
        ...(part.needs ?? []).map((need) => [need.space, need.version] as const),
      ]),
    ),
  );
  return [...read].map(([space, version]) => ({ space, version }));
};

/** Whether everyone on the team has this role, in every Space it is given in here. */
export const kinRoleIsEveryones = (role: KinEngineRole) =>
  role.everyone !== undefined && role.everyone.only === undefined;

/** Who this role could still be given to by name: nobody, once everyone has it. */
export const kinRoleCandidates = (people: KinEnginePeople, role: KinEngineRole) =>
  kinRoleIsEveryones(role)
    ? []
    : people.team.filter(
        (one) => !role.people.some((had) => had.id === one.id && had.only === undefined),
      );

/** The Spaces a role is held in when it isn't all of them, by name. */
export const kinRoleOnlyIn = (role: KinEngineRole, only: ReadonlyArray<string>) =>
  role.in.flatMap((part) => (only.includes(part.space) ? [part.name] : []));

/** This role given or taken in every Space it is given in here. */
export const kinRoleChanges = (
  role: KinEngineRole,
  person: string | null,
  has: boolean,
): ReadonlyArray<KinEngineRoleChange> =>
  role.in.map((part) => ({ space: part.space, role: role.role, person, has }));

/** What this role can't show someone yet, or everyone when `person` is null. */
export const kinRoleNeeds = (
  role: KinEngineRole,
  person: string | null,
): ReadonlyArray<KinEngineRoleNeed> =>
  role.in.flatMap((part) =>
    (part.needs ?? []).filter((need) =>
      person === null ? need.everyone : need.people.includes(person),
    ),
  );
export const kinNeedSays = (need: KinEngineRoleNeed, name: string | null, m: M) => {
  const { follow, none, some = "", add } = need;
  if (none === undefined && some === "" && add !== undefined)
    return m(name === null ? COPY.needsAddAll(follow, add) : COPY.needsAdd(name, follow, add));
  if (none === undefined)
    return m(name === null ? COPY.needsSomeAll(follow, some) : COPY.needsSome(name, follow, some));
  if (some === "")
    return m(name === null ? COPY.needsNoneAll(follow, none) : COPY.needsNone(name, follow, none));
  return m(
    name === null
      ? COPY.needsBothAll(follow, none, some)
      : COPY.needsBoth(name, follow, none, some),
  );
};
/**
 * The role picked for each of these, by the Space that keeps it. Until someone picks: the first, which
 * opens least, where the role is no use without one, and none where it only shows less.
 */
export type KinNeedPicks = Readonly<Record<string, string | null>>;
export const kinNeedPick = (need: KinEngineRoleNeed, picks: KinNeedPicks) => {
  const asked = picks[need.space];
  if (asked === null) return undefined;
  const works = need.none === undefined && need.add === undefined;
  return need.roles.find((one) => one.role === asked) ?? (works ? undefined : need.roles[0]);
};
export const kinNeedChanges = (
  needs: ReadonlyArray<KinEngineRoleNeed>,
  picks: KinNeedPicks,
  person: string | null,
): ReadonlyArray<KinEngineRoleChange> => [
  ...new Map(
    needs.flatMap((need) => {
      const role = kinNeedPick(need, picks)?.role;
      if (role === undefined) return [];
      return [[`${need.space}/${role}`, { space: need.space, role, person, has: true }] as const];
    }),
  ).values(),
];

/** What an owner has picked before giving any of it: by role, everyone or some people. */
export type KinRolePicks = Readonly<
  Record<string, { readonly everyone: boolean; readonly people: ReadonlyArray<string> }>
>;
const NONE = { everyone: false, people: [] };
/** Picks someone or everyone (null), or lets go of them. Everyone covers whoever was picked. */
export const kinPickRole = (
  picks: KinRolePicks,
  role: string,
  person: string | null,
): KinRolePicks => {
  const had = picks[role] ?? NONE;
  if (person === null) return { ...picks, [role]: { everyone: !had.everyone, people: [] } };
  const people = had.people.includes(person)
    ? had.people.filter((one) => one !== person)
    : [...had.people, person];
  return { ...picks, [role]: { everyone: false, people } };
};
/** Who a role's picks would leave with nothing to see, once what else is picked is counted. */
export const kinPickNeeds = (people: KinEnginePeople, role: KinEngineRole, picks: KinRolePicks) => {
  const picked = picks[role.role] ?? NONE;
  const gives = (need: KinEngineRoleNeed, person: string | null) =>
    people.roles.some(
      (one) =>
        need.roles.some((fit) => fit.role === one.role) &&
        one.in.some((part) => part.space === need.space) &&
        (picks[one.role]?.everyone === true ||
          (person !== null && picks[one.role]?.people.includes(person) === true)),
    );
  const all = role.in.flatMap((part) => part.needs ?? []);
  return all.flatMap((need) => {
    const who: ReadonlyArray<string | null> = picked.everyone
      ? need.everyone && !gives(need, null)
        ? [null]
        : []
      : picked.people.filter((one) => need.people.includes(one) && !gives(need, one));
    return who.length === 0 ? [] : [{ need, who }];
  });
};
export const kinRolePickChanges = (
  people: KinEnginePeople,
  picks: KinRolePicks,
  needPicks: KinNeedPicks,
): ReadonlyArray<KinEngineRoleChange> =>
  people.roles.flatMap((role) => {
    const { everyone, people: some } = picks[role.role] ?? NONE;
    return [
      ...(everyone ? [null] : some).flatMap((person) => kinRoleChanges(role, person, true)),
      ...kinPickNeeds(people, role, picks).flatMap(({ need, who }) =>
        who.flatMap((person) => kinNeedChanges([need], needPicks, person)),
      ),
    ];
  });

/** Whoever was picked, by name: "Dev and Zoya"; null for everyone. */
export const kinPickedNames = (
  read: KinEnginePeople,
  who: ReadonlyArray<string | null>,
  locale: string,
  resolve: M,
) =>
  who.includes(null)
    ? null
    : formatConjunctionList(
        read.team.filter((one) => who.includes(one.id)).map((one) => one.name),
        locale,
        resolve,
      );
