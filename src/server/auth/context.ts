import type { WorkspaceRole } from "@/lib/permissions";
import type { OrgSettings } from "@/db/schema";

/** Authenticated request context. Every service call takes one; nothing trusts the client. */
export interface Ctx {
  userId: string;
  orgId: string;
  name: string;
  email: string;
  orgName: string;
  orgIsDemo: boolean;
  settings: OrgSettings;
  /** Workspace role in this organisation (owner | creator | editor | commenter | reader | portal). */
  platformRole: WorkspaceRole;
  /** Operator of the hosted installation. Grants access to /platform-admin only, never to tenant data. */
  isPlatformAdmin?: boolean;
  emailVerified?: boolean;
  /**
   * When set, the caller is a machine credential (API/MCP token) or an automation acting with a
   * capped role; base access is limited to these bases.
   */
  baseScope?: string[] | null;
  /** Ceiling on effective base roles (API/MCP tokens are capped at their configured role). */
  roleCap?: string | null;
  /** How the request was authenticated. */
  via?: "session" | "api_token" | "mcp_token" | "automation" | "system";
}
