export const PLATFORM_ROLES = ["SUPPORT", "FINANCE", "ADMIN"] as const;
export type PlatformRole = (typeof PLATFORM_ROLES)[number];

export const MEMBERSHIP_ROLES = ["OWNER", "BRANCH_STAFF"] as const;
export type MembershipRole = (typeof MEMBERSHIP_ROLES)[number];
