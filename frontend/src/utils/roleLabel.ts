// The role as picked in User Logins (role + access level), for the header, sidebar and Settings.
// Before, a Team member showed as "Guest" and an Assistant Manager as "Shift Engineer".
export function roleLabel(u?: { role?: string; accessLevel?: string; isSuperAdmin?: boolean } | null): string {
  if (!u?.role) return '';
  if (u.isSuperAdmin) return 'Super Admin';
  if (u.role === 'manager') return 'Manager';
  if (u.role === 'deputy_manager') return 'Deputy Manager';
  if (u.role === 'shift_engineer') return u.accessLevel === 'asst_mgr' ? 'Assistant Manager' : 'Engineer';
  if (u.role === 'guest') return u.accessLevel === 'team' ? 'Team member' : u.accessLevel === 'guest' ? 'Guest' : 'User';
  return u.role.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}
