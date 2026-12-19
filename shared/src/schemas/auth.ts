import { z } from "zod";
import { normalizePkPhone } from "../phone";

export const emailSchema = z.string().trim().toLowerCase().email().max(254);

export const pkPhoneSchema = z
  .string()
  .transform((v, ctx) => {
    const n = normalizePkPhone(v);
    if (!n) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Enter a valid Pakistani mobile number" });
    return n ?? v;
  });

export const registerSchema = z
  .object({
    name: z.string().trim().min(2).max(80),
    email: emailSchema,
    // An empty box means "no phone", not an invalid one.
    phone: z.union([z.literal("").transform(() => undefined), pkPhoneSchema]).optional(),
    password: z.string().min(8, "Use at least 8 characters").max(128),
    locale: z.enum(["en", "ur"]).default("en"),
    /** USER rents equipment; OWNER also lists it. */
    accountType: z.enum(["USER", "OWNER"]).default("USER"),
  })
  .strict();
export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.object({ email: emailSchema, password: z.string().min(1).max(128) }).strict();
export type LoginInput = z.infer<typeof loginSchema>;

const token = z.string().min(20).max(200);
export const passwordSchema = z.string().min(8, "Use at least 8 characters").max(128);

export const recoverSchema = z.object({ email: emailSchema }).strict();
export const resetPasswordSchema = z.object({ token, password: passwordSchema }).strict();
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;

/** Signed in: the current password proves it is you, so no email code is needed. */
export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, "Enter your current password").max(128),
    newPassword: passwordSchema,
    confirmPassword: z.string().min(1, "Type the new password again").max(128),
  })
  .strict()
  .refine((v) => v.newPassword === v.confirmPassword, { path: ["confirmPassword"], message: "The two new passwords don't match" })
  .refine((v) => v.newPassword !== v.currentPassword, { path: ["newPassword"], message: "Choose a password that's different from your current one" });
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

export const PROFILE_AND_LISTING_PHOTO_MAX_BYTES = 2_000_000;

export const updateProfileSchema = z
  .object({
    name: z.string().trim().min(2).max(80).optional(),
    locale: z.enum(["en", "ur"]).optional(),
    profileAddress: z.string().trim().max(300).nullable().optional(),
    location: z.string().trim().max(100).nullable().optional(),
    avatar: z.string().max(4 * Math.ceil(PROFILE_AND_LISTING_PHOTO_MAX_BYTES / 3) + 23, "Profile photos must be 2 MB or smaller").regex(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/).nullable().optional(),
  })
  .strict();

/** Shape returned by GET /me. */
export interface MeResponse {
  avatar?: string | null;
  profileAddress?: string | null;
  location?: string | null;
  id: string;
  email: string;
  name: string;
  locale: "en" | "ur";
  status: "ACTIVE" | "SUSPENDED" | "DELETED";
  accountType: "USER" | "OWNER";
  platformRoles: ("SUPPORT" | "FINANCE" | "ADMIN")[];
  memberships: { organizationId: string; organizationName: string; role: "OWNER" | "BRANCH_STAFF"; branchIds: string[]; approvalStatus: string }[];
}
