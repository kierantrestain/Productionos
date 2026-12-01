/**
 * Workspace role model. Shared by server (enforcement) and client (visibility only — the client is
 * never trusted). Least privilege: anything not granted is denied.
 *
 *   platform administrator  — operator of a hosted installation (users.is_platform_admin). Not a
 *                             workspace role and never implied by any workspace role.
 *   owner      — administers the organisation: members, security, billing-relevant settings, every base.
 *   creator    — builds bases, apps, automations and agents; manages what they create.
 *   editor     — edits records in bases they can access.
 *   commenter  — reads and comments (free seat).
 *   reader     — reads (free seat).
 *   portal     — external client; only sees published portal apps scoped to their own records.
 */
export const WORKSPACE_ROLES = ["owner", "creator", "editor", "commenter", "reader", "portal"] as const;
export type WorkspaceRole = (typeof WORKSPACE_ROLES)[number];
/** Backwards-compatible alias used across the codebase. */
export type Role = WorkspaceRole;

export const ROLE_LABELS: Record<WorkspaceRole, string> = {
  owner: "Owner",
  creator: "Creator",
  editor: "Editor",
  commenter: "Commenter",
  reader: "Reader",
  portal: "Portal client",
};

export const ROLE_DESCRIPTIONS: Record<WorkspaceRole, string> = {
  owner: "Manages members, security, connectors and every base in the organisation.",
  creator: "Builds bases, apps, automations, agents and reports.",
  editor: "Adds and edits records in the bases they can access.",
  commenter: "Reads and comments. Free seat.",
  reader: "Read-only. Free seat.",
  portal: "External client. Sees only published portal apps, scoped to their own records.",
};

const RANKS: Record<string, number> = { owner: 5, creator: 4, editor: 3, commenter: 2, reader: 1, portal: 0, none: 0 };
export const roleRank = (r?: string | null) => (r ? RANKS[r] ?? 0 : 0);
export const isWorkspaceRole = (r: unknown): r is WorkspaceRole => typeof r === "string" && (WORKSPACE_ROLES as readonly string[]).includes(r);
export const atLeastRole = (role: string | null | undefined, min: WorkspaceRole) => roleRank(role) >= roleRank(min);
/** The lower of two roles (used to cap API/MCP tokens and automation capabilities). */
export const minRole = (a: string, b: string): WorkspaceRole => (roleRank(a) <= roleRank(b) ? a : b) as WorkspaceRole;

/** Workspace-level capabilities. */
export const CAPABILITIES = {
  "org.manage": "owner",
  "members.manage": "owner",
  "security.manage": "owner",
  "audit.read": "owner",
  "connectors.manage": "owner",
  "tokens.manage": "creator",
  "bases.create": "creator",
  "apps.create": "creator",
  "automations.manage": "creator",
  "agents.manage": "creator",
  "templates.publish": "creator",
  "reports.create": "editor",
  "workspace.read": "reader",
} as const satisfies Record<string, WorkspaceRole>;
export type Capability = keyof typeof CAPABILITIES;

export function can(role: string | null | undefined, cap: Capability) {
  if (role === "portal") return false;
  return atLeastRole(role, CAPABILITIES[cap]);
}
