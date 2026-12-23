import type { KinEnginePeople, KinEngineRole, KinEngineRoleChange } from "@t3tools/contracts";

/** The versions whose words were on screen, sent back so nobody gives what they didn't read. */
export const kinRolesRead = (people: KinEnginePeople) => {
  const read = new Map(
    people.roles.flatMap((role) => role.in.map((part) => [part.space, part.version] as const)),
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
export const kinRolePickChanges = (picks: KinRolePicks): ReadonlyArray<KinEngineRoleChange> =>
  Object.entries(picks).flatMap(([role, { everyone, people }]) =>
    (everyone ? [null] : people).map((person) => ({ role, person, has: true })),
  );
