/**
 * One Nextcloud folder per WhatsApp number: <base>/<digits-of-display-number>/<year>/<month>/<type>/<id>.<ext>
 *
 * The folder is the phone number's digits ("+20 10 92750351" -> "201092750351"): it is stable
 * (unlike a display name that can be edited) and unique per number. Media that cannot be tied
 * to a number goes to "unassigned". This file must stay dependency-free and use only
 * erasable TypeScript so operational scripts can import it directly.
 */
export const UNASSIGNED_FOLDER = "unassigned";

export function numberFolderName(displayPhoneNumber?: string | null): string {
  const digits = (displayPhoneNumber ?? "").replace(/\D+/g, "");
  return digits.length >= 6 && digits.length <= 20 ? digits : UNASSIGNED_FOLDER;
}
