# Team member: Tools, Material Request and role names (E&I MMS)

Port of Mechanical MMS PRs #57–#62 (on top of `USER_LOGINS_ACCESS_LEVELS.md`).

**ownOnly** = login role `guest` and access level not `guest` → a **Team member** or an older **User** login.

## What the user sees
- **Tool Custody** — a Team member sees only their own tools, self-audits, damage slips and clearances. The first tab is **My tools**. **Report damaged tool** / **Damaged** work on their own tools (slip goes to Manager / Deputy).
- **Tools Log** — a Team member gets **Request a tool**: tool (greyed out if not in good condition or not available) or a typed name, quantity, return by (required), work location, purpose → **Send request**. Always for themselves, Temporary, **Pending**. On approval "Given by" is filled with the approver. They can cancel their own pending request.
- **Material Request** — the Team member gets **New Material Request**; the employee is themselves and locked. They can cancel (not edit) their own pending request.
- **Guest (view all)** sees everything, gets none of these buttons; the server refuses (403).
- **Role names** — header, sidebar and Settings → Profile → **Login role** show Team member, Guest, User, Assistant Manager, Engineer, Deputy Manager, Manager or Super Admin.
- **Designation "Technician" → "Team Member"** — stored profiles named exactly "Technician" are renamed when the employee list loads; Manpower, Org Chart summary, Org PDF and the attendance team list say Team Member. Assistant Manager sorts under Deputy Manager.
- **Employee Excel template** — Emirates ID, Passport No., Visa Expiry and Passport Expiry columns removed (confidential; enter them in the profile). An upload never clears those fields.
- **Settings** — this app had no Access Control tab; access stays in User Logins.

## E&I-specific fix
Inside a page, a login with **Read & Write** on the module was shown the Deputy Manager screens (Approve buttons the server refuses). Now: **Edit / Full** → Deputy Manager screens (same as the server); **Read & Write** for a guest login → Engineer screens. The login's own role stays available as `user.baseRole`.

## Server
- `middleware/auth.ts` `isOwnRequest`: `POST /tool-loans`, `/tool-self-audits`, `/tool-damage`, `/material-requests/:id/cancel`, `DELETE /tool-loans/:id` pass the access gates with **Read**; the routes check it is the user's own.
- `routes/tools.ts`: `ownOnly`, `isOwn`; own-only lists; guest tool request forced to self; damage only on own tool; "Given by" required only for a Manager's direct issue and filled at approval.
- `routes/materialRequests.ts`: guest request forced to self; Guest view-all 403.
- `routes/employees.ts`: Technician → Team Member on GET.

## Test checklist
1. Team member: request a tool for someone else → saved for themselves, Pending; Manager approves → Issued, given by the approver.
2. Team member: Tool Custody shows **My tools** only; damage on own tool OK, on another's 403.
3. Team member: Material Request for another employee → saved for themselves; cancel own works; no Approve buttons.
4. Guest (view all): no buttons; POST tool request / material request / damage / self-audit → 403.
5. Header / Settings show the picked role name.
6. Profile with designation "Technician" shows "Team Member" after the list reloads.
