# User Logins — roles and access levels (E&I MMS)

Ported from the Mechanical MMS "User Logins: access levels" feature and fitted to this app's
module access (17 modules, levels 0–4, per-login special cases set by the Super Admin).

## What the user sees

**User Logins → Logins**
- Role buttons in the Add / Edit form: **Team member**, **Guest**, **Assistant Manager**, **Engineer**,
  **Deputy Manager**, **Manager** (Manager only shown to the Manager).
- A summary box under the buttons lists what the chosen level allows (Full / Edit / Read & write / View / Hidden
  and the hidden pages).
- Changing the role of an existing login shows an orange warning: the login moves to the new level and its
  special cases (Access matrix) are cleared. The change is written to the login's access history.
- An older login with role *guest* and no level shows the note "Older **User** login" — it follows the **User** column.
- List columns **Role** and **Access level** (`· role` = follows the role's column, `+ special cases` = has its own grants).

**User Logins → Access matrix** — cell borders: **bold** = special case for that login, **thin** = from its access level,
**dashed** = role default.

**User Logins → Access level** (new tab, Manager and Deputy Manager)
- One column per level, one select per module: None / R / R+W / Edit / Full.
- Under modules with several pages, a Show / Hidden tick per page. A hidden page leaves the sidebar and its direct link
  shows "Not available for your role".
- **Save**, **Undo changes**, **Standard setting** (fills the standard values; nothing is saved until Save).
- Orange outline = changed, not saved. Each column header shows how many logins follow it.

## Levels

| Level | Role stored | Standard setting |
|---|---|---|
| Deputy Manager | deputy_manager | every module Full |
| Assistant Manager | shift_engineer | every module R+W; Finance and Reports R |
| Engineer | shift_engineer | same as the Engineer role default (Tasks, Jobs, Material, Tools, Spares, Load card, Safety, Outsource, Rental, Purchase R+W; Attendance R; rest none) |
| Team member | guest | Jobs, Material, Spares, Safety R+W; Tools, Outsource, Rental, Purchase, Attendance R; rest none |
| Guest | guest | every module R |
| User (older logins) | guest | Safety R; rest none |

- Manager and the Super Admin are not on a level: always full access.
- A login without its own level follows its role's column (deputy_manager → Deputy Manager, shift_engineer → Engineer,
  guest → User).
- A level only acts where its value **differs from the role default** — so the standard Engineer and Deputy columns
  change nothing compared with before.
- Special cases set by the Super Admin (Access matrix → Access) still sit on top of the level.
- Own requests (`POST /api/ppe/individual`, `POST /api/tool-self-audits`) are allowed with R.
- Approvals inside a module still follow the role (an Assistant Manager approves like an Engineer).

> **Heads-up after deploy:** older guest logins without a level fall into the **User** column, which by default only shows
> Safety. If they should keep seeing everything, set the User column to R everywhere (or give them the Guest role).

## Server

- `GET /api/access-levels` (Manager / Deputy): levels, standard setting, counts, modules.
- `PUT /api/access-levels {levels}`: cleans the values, saves, reads back and compares (500 if the database did not
  keep them), clears the access caches, writes the activity log with the list of changes.
- `PUT /api/users/:id/access-level {accessLevel, clearOverrides}`: moves a login to a level; the level must match the role.
- `POST /api/users` / `PUT /api/users/:id` take `accessLevel` (checked against the role).
- `/api/auth/login` and `/api/auth/me` return `accessLevel`, `hiddenPages` and `access` (level entries marked `byLevel`).
- Opening the login list links older logins whose full 17-module grants equal a level of their role to that level and
  clears the copied grants (logged in the access history).

## Files

- Backend: `config/accessLevels.ts`, `models/AccessLevelDef.ts`, `services/accessLevels.ts`, `routes/accessLevels.ts`,
  `models/User.ts` (`accessLevel`), `middleware/auth.ts` (levels in the access check), `routes/auth.ts`, `routes/users.ts`, `app.ts`.
- Frontend: `components/system/AccessLevels.tsx`, `pages/UserLogins.tsx`, `components/system/AccessEditor.tsx`,
  `config/modules.ts` (`MODULE_PAGES`, hidden pages), `config/access.ts`, `context/AuthContext.tsx`, `types/index.ts`.

No new environment variables. The levels are stored in one `accessleveldefs` document, created on the first Save
(until then the standard setting applies).

## Test checklist

1. Access level tab: change Team member → Tools R+W and hide Spare Requests → Save → reload: kept.
2. Team member login: Spare Requests gone from the sidebar, `/spare-requests` blocked, Spare Inventory still there.
3. Engineer without level: behaves exactly as before (no extra grants).
4. Older User login: only Safety in the sidebar; can still raise its own PPE request.
5. Edit a login, pick another role: orange warning; save → special cases cleared and logged.
6. Guest role with the Engineer level → refused (400).
7. Engineer / Team member cannot open or save `/api/access-levels` (403).
8. Phone width 390 px: tabs usable, no page side-scroll.
