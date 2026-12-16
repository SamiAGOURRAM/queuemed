/**
 * User-account profile types (the `profiles` table — account display info,
 * keyed by auth user id). Distinct from `Patient` (a clinical record) and
 * `clinic_staff` (an employment record); this is the person's account name.
 */

/** A user account's display name + reachable contact (team/staff views). */
export interface UserProfileContact {
  userId: string;
  fullName: string | null;
  email: string | null;
  phoneNumber: string | null;
}
