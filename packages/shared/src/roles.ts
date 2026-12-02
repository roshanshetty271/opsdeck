import { z } from "zod";

/** Staff roles, lowest to highest. A role switcher stands in for login in v0.1. */
export const Role = z.enum(["viewer", "operator", "approver", "admin"]);
export type Role = z.infer<typeof Role>;

const rank: Record<Role, number> = { viewer: 0, operator: 1, approver: 2, admin: 3 };

export const roleAtLeast = (role: Role, minimum: Role) => rank[role] >= rank[minimum];

export const User = z.object({
  id: z.string(),
  name: z.string(),
  role: Role,
  avatar: z.string().optional(),
});
export type User = z.infer<typeof User>;
