import type {
  AvalonEngineCommand,
  AvalonEnginePeople,
  AvalonEngineRole,
  AvalonEngineRoleChange,
  AvalonEngineRoleNeed,
} from "@t3tools/contracts/avalonEngine";
import type { M } from "gt-i18n";

import { formatConjunctionList } from "../../listFormat.ts";
import { AVALON_ENGINE_COPY as COPY } from "./copy.ts";

/** The versions whose words were on screen, sent back so nobody gives what they didn't read. */
export const avalonRolesRead = (people: AvalonEnginePeople) => {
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
export const avalonRoleIsEveryones = (role: AvalonEngineRole) =>
  role.everyone !== undefined && role.everyone.only === undefined;

/** Who this role could still be given to by name: nobody, once everyone has it. */
const avalonRoleCandidates = (people: AvalonEnginePeople, role: AvalonEngineRole) =>
  avalonRoleIsEveryones(role)
    ? []
    : people.team.filter(
        (one) => !role.people.some((had) => had.id === one.id && had.only === undefined),
      );

/**
 * The roles someone, or everyone when `person` is null, could still be given here, what a teammate
 * ordinarily gets first.
 */
export const avalonRolesLeft = (people: AvalonEnginePeople, person: string | null) =>
  people.roles
    .filter((role) =>
      person === null
        ? !avalonRoleIsEveryones(role)
        : avalonRoleCandidates(people, role).some((one) => one.id === person),
    )
    .sort((a, b) => Number(b.role === people.usual) - Number(a.role === people.usual));
/**
 * The role chosen before an owner picks one: only what a teammate ordinarily gets, or the one there
 * is. Null where that is held already or isn't clear, since any other may give more than people think.
 */
export const avalonRoleChosen = (
  people: AvalonEnginePeople,
  person: string | null,
): AvalonEngineRole | null =>
  avalonRolesLeft(people, person).find(
    (role) => role.role === people.usual || people.roles.length === 1,
  ) ?? null;
/** Who can still be let in further: whoever has a role left to be given. */
export const avalonPeopleLeft = (people: AvalonEnginePeople) =>
  people.team.filter((one) => avalonRolesLeft(people, one.id).length > 0);
/** Whether they can open it already, by a role of their own or everyone's. */
export const avalonHasRole = (people: AvalonEnginePeople, person: string | null) =>
  people.roles.some(
    (role) =>
      role.everyone !== undefined ||
      (person !== null && role.people.some((one) => one.id === person)),
  );
/** The Spaces a role is held in when it isn't all of them, by name. */
export const avalonRoleOnlyIn = (role: AvalonEngineRole, only: ReadonlyArray<string>) =>
  role.in.flatMap((part) => (only.includes(part.space) ? [part.name] : []));

/** This role given or taken in every Space it is given in here. */
export const avalonRoleChanges = (
  role: AvalonEngineRole,
  person: string | null,
  has: boolean,
): ReadonlyArray<AvalonEngineRoleChange> =>
  role.in.map((part) => ({ space: part.space, role: role.role, person, has }));

/** What this role can't show someone yet, or everyone when `person` is null. */
export const avalonRoleNeeds = (
  role: AvalonEngineRole,
  person: string | null,
): ReadonlyArray<AvalonEngineRoleNeed> =>
  role.in.flatMap((part) =>
    (part.needs ?? []).filter((need) =>
      person === null ? need.everyone : need.people.includes(person),
    ),
  );
/** Who a task was just given to, as it was added or as whose it is was changed; null for nobody. */
export const avalonTaskAssignee = (commands: ReadonlyArray<AvalonEngineCommand>): string | null => {
  for (const one of commands) {
    const gives =
      (one.do === "add" && one.kind === "tasks") ||
      (one.do === "edit" && one.id.startsWith("tasks:"));
    if (gives && typeof one.with.owner === "string") return one.with.owner;
  }
  return null;
};

/** Letting one teammate open a Space, ready for an owner to read and agree to. */
export interface AvalonAccessOffer {
  readonly person: AvalonEnginePeople["team"][number];
  /** The Space, by name. */
  readonly space: string;
  readonly role: AvalonEngineRole;
  /** What the role still wouldn't show them, because of another Space. */
  readonly needs: ReadonlyArray<AvalonEngineRoleNeed>;
  readonly read: ReturnType<typeof avalonRolesRead>;
  readonly changes: ReadonlyArray<AvalonEngineRoleChange>;
}
/**
 * The role a teammate who can't open this Space would ordinarily get. Null for anyone who isn't on
 * the team or can open it already, and where no role is clearly the one to give.
 */
export const avalonAccessOffer = (
  people: AvalonEnginePeople,
  personId: string,
): AvalonAccessOffer | null => {
  const person = people.team.find((one) => one.id === personId);
  if (person === undefined || avalonHasRole(people, personId)) return null;
  const role = avalonRoleChosen(people, personId);
  if (role === null) return null;
  return {
    person,
    space: people.name,
    role,
    needs: avalonRoleNeeds(role, personId),
    read: avalonRolesRead(people),
    changes: avalonRoleChanges(role, personId, true),
  };
};
export const avalonNeedSays = (need: AvalonEngineRoleNeed, name: string | null, m: M) => {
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
 * The role picked for each of these, by the Space that keeps it. Until someone picks: the one that
 * clearly gives least, where the role is no use without one, and none where it only shows less.
 */
export type AvalonNeedPicks = Readonly<Record<string, string | null>>;
export const avalonNeedPick = (need: AvalonEngineRoleNeed, picks: AvalonNeedPicks) => {
  const asked = picks[need.space];
  if (asked === null) return undefined;
  const works = need.none === undefined && need.add === undefined;
  const picked = need.roles.find((one) => one.role === asked);
  if (picked !== undefined || works) return picked;
  return need.roles.find((one) => one.role === need.usual || need.roles.length === 1);
};
export const avalonNeedChanges = (
  needs: ReadonlyArray<AvalonEngineRoleNeed>,
  picks: AvalonNeedPicks,
  person: string | null,
): ReadonlyArray<AvalonEngineRoleChange> => [
  ...new Map(
    needs.flatMap((need) => {
      const role = avalonNeedPick(need, picks)?.role;
      if (role === undefined) return [];
      return [[`${need.space}/${role}`, { space: need.space, role, person, has: true }] as const];
    }),
  ).values(),
];

/** What an owner has picked before giving any of it: by role, everyone or some people. */
export type AvalonRolePicks = Readonly<
  Record<string, { readonly everyone: boolean; readonly people: ReadonlyArray<string> }>
>;
const NONE = { everyone: false, people: [] };
/** Picks someone or everyone (null), or lets go of them. Everyone covers whoever was picked. */
export const avalonPickRole = (
  picks: AvalonRolePicks,
  role: string,
  person: string | null,
): AvalonRolePicks => {
  const had = picks[role] ?? NONE;
  if (person === null) return { ...picks, [role]: { everyone: !had.everyone, people: [] } };
  const people = had.people.includes(person)
    ? had.people.filter((one) => one !== person)
    : [...had.people, person];
  return { ...picks, [role]: { everyone: false, people } };
};
/** Who a role's picks would leave with nothing to see, once what else is picked is counted. */
export const avalonPickNeeds = (
  people: AvalonEnginePeople,
  role: AvalonEngineRole,
  picks: AvalonRolePicks,
) => {
  const picked = picks[role.role] ?? NONE;
  const gives = (need: AvalonEngineRoleNeed, person: string | null) =>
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
export const avalonRolePickChanges = (
  people: AvalonEnginePeople,
  picks: AvalonRolePicks,
  needPicks: AvalonNeedPicks,
): ReadonlyArray<AvalonEngineRoleChange> =>
  people.roles.flatMap((role) => {
    const { everyone, people: some } = picks[role.role] ?? NONE;
    return [
      ...(everyone ? [null] : some).flatMap((person) => avalonRoleChanges(role, person, true)),
      ...avalonPickNeeds(people, role, picks).flatMap(({ need, who }) =>
        who.flatMap((person) => avalonNeedChanges([need], needPicks, person)),
      ),
    ];
  });

/** Whoever was picked, by name: "Dev and Zoya"; null for everyone. */
export const avalonPickedNames = (
  read: AvalonEnginePeople,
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
