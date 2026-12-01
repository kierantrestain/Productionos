/**
 * Industry-neutral business system templates (base + app + automations) installed through the same
 * generic createSystem path as every other template — no AI needed. Each template is a configuration
 * of the platform, not hard-coded application logic.
 *
 * ALL SAMPLE DATA HERE IS FICTIONAL DEMO DATA: organisation and people names carry "(demo)" and emails
 * use the reserved example.test domain. Nothing here is, or is derived from, real customer data.
 */
import type { Agg, Format, Role } from "@/lib/apps/types";
import type { BaseSpec, SpecField, SpecTable } from "../platform/spec";
import type { AppSpec, NAutomation, NPage } from "./templates";

type NComp = NPage["components"][number];
type NCond = NonNullable<NAutomation["trigger"]["filter"]>[number];
export type SystemTemplate = { name: string; description: string; category: string; icon: string; color: string; base: () => BaseSpec; app: AppSpec };

// ───────── Field helpers ─────────
const txt = (name: string): SpecField => ({ name, type: "singleLineText" });
const long = (name: string): SpecField => ({ name, type: "longText" });
const num = (name: string): SpecField => ({ name, type: "number" });
const money = (name: string, precision = 0): SpecField => ({ name, type: "currency", options: { precision } });
const pct = (name: string): SpecField => ({ name, type: "percent" });
const date = (name: string): SpecField => ({ name, type: "date" });
const email = (name = "Email"): SpecField => ({ name, type: "email" });
const phone = (name = "Phone"): SpecField => ({ name, type: "phone" });
const tick = (name: string): SpecField => ({ name, type: "checkbox" });
const stars = (name: string): SpecField => ({ name, type: "rating", options: { max: 5 } });
const url = (name: string): SpecField => ({ name, type: "url" });
/** Single select from "Name:color|Name:color" (colour optional). */
const sel = (name: string, spec: string): SpecField => ({ name, type: "singleSelect", choices: spec.split("|").map((x) => { const [n, c] = x.split(":"); return c ? { name: n, color: c } : n; }) });
const link = (name: string, linkTo: string, inverseName: string, singleRecord = true): SpecField => ({ name, type: "link", linkTo, inverseName, singleRecord });
const rollup = (name: string, via: string, target: string, fn = "sum"): SpecField => ({ name, type: "rollup", via, target, fn });
const count = (name: string, via: string): SpecField => ({ name, type: "count", via });
const formula = (name: string, f: string): SpecField => ({ name, type: "formula", formula: f });
const tbl = (name: string, fields: SpecField[], records: Record<string, unknown>[] = [], views: SpecTable["views"] = []): SpecTable => ({ name, fields, records, views });

// ───────── Filter helpers ─────────
const is = (field: string, value: unknown): NCond => ({ field, op: "is", value });
const isNot = (field: string, value: unknown): NCond => ({ field, op: "isNot", value });
const anyOf = (field: string, value: string[]): NCond => ({ field, op: "isAnyOf", value });
const noneOf = (field: string, value: string[]): NCond => ({ field, op: "isNoneOf", value });

// ───────── Component helpers ─────────
type Opt = { w?: number; filter?: NCond[]; vis?: Role[] };
const kpi = (title: string, icon: string, table: string, o: Opt & { agg?: Agg; field?: string; format?: Format } = {}): NComp =>
  ({ type: "kpi", w: o.w ?? 3, visibleTo: o.vis, props: { title, icon, agg: o.agg ?? "count", field: o.field, format: o.format, data: { table, filter: o.filter } } });
const chart = (title: string, table: string, kind: "bar" | "line" | "donut", group: string, o: Opt & { agg?: Agg; field?: string; format?: Format; dateUnit?: "day" | "week" | "month"; subtitle?: string } = {}): NComp =>
  ({ type: "chart", w: o.w ?? 6, visibleTo: o.vis, props: { title, subtitle: o.subtitle ?? "Demo data", chart: kind, agg: o.agg ?? "count", field: o.field, group, format: o.format, dateUnit: o.dateUnit, data: { table, filter: o.filter } } });
const grid = (title: string, table: string, fields: string[], o: Opt & { detail?: string; rel?: string; sort?: string; dir?: "asc" | "desc"; limit?: number } = {}): NComp =>
  ({ type: "table", w: o.w ?? 12, visibleTo: o.vis, props: { title, fields, limit: o.limit ?? 100, detail: o.detail, showSearch: true, data: { table, filter: o.filter, rel: o.rel, sort: o.sort, dir: o.dir } } });
const board = (title: string, table: string, group: string, fields: string[], o: Opt & { detail?: string; rel?: string } = {}): NComp =>
  ({ type: "kanban", w: o.w ?? 12, visibleTo: o.vis, props: { title, group, fields, allowMove: true, detail: o.detail, data: { table, filter: o.filter, rel: o.rel } } });
const cal = (title: string, table: string, dateField: string, fields: string[], o: Opt & { detail?: string } = {}): NComp =>
  ({ type: "calendar", w: o.w ?? 12, visibleTo: o.vis, props: { title, date_field: dateField, fields, detail: o.detail, data: { table, filter: o.filter } } });
const feed = (title: string, table: string, titleField: string, subtitleField: string, o: Opt = {}): NComp =>
  ({ type: "activity", w: o.w ?? 4, visibleTo: o.vis, props: { title, title_field: titleField, subtitle_field: subtitleField, limit: 6, data: { table, dir: "desc" } } });
const form = (title: string, table: string, fields: string[], required: string[], o: Opt & { rel?: string; submit?: string; success?: string } = {}): NComp =>
  ({ type: "form", w: o.w ?? 6, visibleTo: o.vis ?? ["editor"], props: { title, fields, required, submitLabel: o.submit ?? "Save", successMessage: o.success ?? "Saved.", data: { table, rel: o.rel } } });
const record = (w = 12): NComp => ({ type: "record", w, props: { allowEdit: true, showRelated: true, showComments: true } });
const go = (label: string, page: string, vis: Role[] = ["editor"]): NComp => ({ type: "button", w: 3, visibleTo: vis, props: { label, action: { kind: "navigate", page } } });
const setTo = (label: string, values: Record<string, unknown>, confirm: string, vis: Role[] = ["editor"]): NComp => ({ type: "button", w: 3, visibleTo: vis, props: { label, action: { kind: "update_record", values, confirm } } });
const intro = (text: string): NComp => ({ type: "text", w: 12, props: { text } });

const DEMO = "Demo data — every organisation, person and figure in this system is fictional.";

// ═════════ 1. CRM ═════════
const CRM_BASE: BaseSpec = {
  name: "CRM", icon: "handshake", color: "blue", description: DEMO, tables: [
    tbl("Accounts", [
      txt("Account"), sel("Industry", "Technology|Retail|Manufacturing|Services|Healthcare"), sel("Tier", "Strategic:purple|Growth:blue|Standard:gray"),
      sel("Status", "Prospect:blue|Customer:green|Churned:gray"), url("Website"), txt("Owner"),
      rollup("Pipeline", "Opportunities", "Value"), count("Opportunity count", "Opportunities"), count("Contact count", "Contacts"),
    ], [
      { Account: "Northwind Traders (demo)", Industry: "Retail", Tier: "Strategic", Status: "Customer", Website: "https://northwind.example.test", Owner: "Avery Stone" },
      { Account: "Contoso Retail (demo)", Industry: "Retail", Tier: "Growth", Status: "Prospect", Website: "https://contoso.example.test", Owner: "Jordan Lee" },
      { Account: "Fabrikam Industries (demo)", Industry: "Manufacturing", Tier: "Strategic", Status: "Customer", Website: "https://fabrikam.example.test", Owner: "Avery Stone" },
      { Account: "Tailspin Health (demo)", Industry: "Healthcare", Tier: "Growth", Status: "Prospect", Website: "https://tailspin.example.test", Owner: "Sam Patel" },
      { Account: "Adventure Works (demo)", Industry: "Services", Tier: "Standard", Status: "Customer", Website: "https://adventure.example.test", Owner: "Jordan Lee" },
      { Account: "Litware Labs (demo)", Industry: "Technology", Tier: "Standard", Status: "Churned", Website: "https://litware.example.test", Owner: "Sam Patel" },
    ], [{ name: "By status", type: "kanban", kanbanBy: "Status" }]),
    tbl("Contacts", [txt("Name"), email(), phone(), txt("Job title"), link("Account", "Accounts", "Contacts"), sel("Preferred channel", "Email|Phone|Meeting")], [
      { Name: "Riley Chen (demo)", Email: "riley@northwind.example.test", Phone: "+44 20 0000 0001", "Job title": "Head of Operations", Account: "Northwind Traders (demo)", "Preferred channel": "Email" },
      { Name: "Morgan Diaz (demo)", Email: "morgan@contoso.example.test", Phone: "+44 20 0000 0002", "Job title": "Buyer", Account: "Contoso Retail (demo)", "Preferred channel": "Phone" },
      { Name: "Casey Brooks (demo)", Email: "casey@fabrikam.example.test", Phone: "+44 20 0000 0003", "Job title": "Plant Director", Account: "Fabrikam Industries (demo)", "Preferred channel": "Meeting" },
      { Name: "Taylor Okafor (demo)", Email: "taylor@tailspin.example.test", Phone: "+44 20 0000 0004", "Job title": "COO", Account: "Tailspin Health (demo)", "Preferred channel": "Email" },
      { Name: "Jamie Novak (demo)", Email: "jamie@adventure.example.test", Phone: "+44 20 0000 0005", "Job title": "Finance Manager", Account: "Adventure Works (demo)", "Preferred channel": "Email" },
    ]),
    tbl("Opportunities", [
      txt("Opportunity"), link("Account", "Accounts", "Opportunities"), money("Value"), pct("Probability"), formula("Weighted value", "{Value} * {Probability}"),
      sel("Stage", "Lead:gray|Qualified:blue|Proposal:yellow|Negotiation:orange|Won:green|Lost:red"), date("Close date"), txt("Owner"),
      sel("Source", "Inbound|Referral|Outbound|Partner"), count("Activity count", "Activities"),
    ], [
      { Opportunity: "Northwind renewal (demo)", Account: "Northwind Traders (demo)", Value: 24000, Probability: 0.8, Stage: "Negotiation", "Close date": "2026-12-18", Owner: "Avery Stone", Source: "Referral" },
      { Opportunity: "Contoso store rollout (demo)", Account: "Contoso Retail (demo)", Value: 38000, Probability: 0.4, Stage: "Proposal", "Close date": "2027-01-22", Owner: "Jordan Lee", Source: "Inbound" },
      { Opportunity: "Fabrikam line upgrade (demo)", Account: "Fabrikam Industries (demo)", Value: 52000, Probability: 1, Stage: "Won", "Close date": "2026-11-20", Owner: "Avery Stone", Source: "Outbound" },
      { Opportunity: "Tailspin pilot (demo)", Account: "Tailspin Health (demo)", Value: 12000, Probability: 0.2, Stage: "Qualified", "Close date": "2027-02-10", Owner: "Sam Patel", Source: "Partner" },
      { Opportunity: "Adventure Works add-on (demo)", Account: "Adventure Works (demo)", Value: 8000, Probability: 0.1, Stage: "Lead", "Close date": "2027-03-05", Owner: "Jordan Lee", Source: "Inbound" },
      { Opportunity: "Litware expansion (demo)", Account: "Litware Labs (demo)", Value: 15000, Probability: 0, Stage: "Lost", "Close date": "2026-11-02", Owner: "Sam Patel", Source: "Outbound" },
    ], [{ name: "Pipeline", type: "kanban", kanbanBy: "Stage" }, { name: "Close dates", type: "calendar", dateField: "Close date" }]),
    tbl("Activities", [
      txt("Activity"), sel("Type", "Call:blue|Email:cyan|Meeting:purple|Note:gray"), date("Date"),
      link("Opportunity", "Opportunities", "Activities"), link("Contact", "Contacts", "Activities"), txt("Outcome"), tick("Done"),
    ], [
      { Activity: "Discovery call (demo)", Type: "Call", Date: "2026-11-24", Opportunity: "Tailspin pilot (demo)", Contact: "Taylor Okafor (demo)", Outcome: "Agreed to pilot scope", Done: true },
      { Activity: "Send proposal (demo)", Type: "Email", Date: "2026-11-27", Opportunity: "Contoso store rollout (demo)", Contact: "Morgan Diaz (demo)", Outcome: "Proposal v2 sent", Done: true },
      { Activity: "Pricing workshop (demo)", Type: "Meeting", Date: "2026-12-04", Opportunity: "Northwind renewal (demo)", Contact: "Riley Chen (demo)", Done: false },
      { Activity: "Contract signed (demo)", Type: "Note", Date: "2026-11-20", Opportunity: "Fabrikam line upgrade (demo)", Contact: "Casey Brooks (demo)", Outcome: "Signed", Done: true },
    ], [{ name: "Calendar", type: "calendar", dateField: "Date" }]),
  ],
};
const CRM_OPEN = [noneOf("Stage", ["Won", "Lost"])];
const CRM_APP: AppSpec = {
  name: "CRM", description: "Accounts, contacts, opportunities and activities with a live pipeline.", home: "dashboard",
  pages: [
    { key: "dashboard", title: "Dashboard", heading: "CRM", subtitle: "Pipeline and customer activity · demo data", icon: "dashboard", components: [
      kpi("Open opportunities", "layers", "Opportunities", { filter: CRM_OPEN }),
      kpi("Pipeline value", "trend", "Opportunities", { agg: "sum", field: "Value", format: "currency", filter: CRM_OPEN }),
      kpi("Weighted pipeline", "gauge", "Opportunities", { agg: "sum", field: "Weighted value", format: "currency", filter: CRM_OPEN }),
      kpi("Won value", "check", "Opportunities", { agg: "sum", field: "Value", format: "currency", filter: [is("Stage", "Won")] }),
      chart("Pipeline by stage", "Opportunities", "bar", "Stage", { agg: "sum", field: "Value", format: "currency", w: 5, filter: [isNot("Stage", "Lost")] }),
      board("Pipeline", "Opportunities", "Stage", ["Account", "Value"], { w: 7, detail: "opportunity", filter: [isNot("Stage", "Lost")] }),
      grid("Closing soon", "Opportunities", ["Opportunity", "Account", "Value", "Stage", "Close date"], { w: 8, limit: 8, detail: "opportunity", filter: CRM_OPEN, sort: "Close date" }),
      feed("Recent activity", "Activities", "Activity", "Outcome"),
    ] },
    { key: "accounts", title: "Accounts", icon: "briefcase", components: [
      go("Add account", "new-account"),
      grid("Accounts", "Accounts", ["Account", "Industry", "Tier", "Status", "Pipeline", "Owner"], { detail: "account" }),
    ] },
    { key: "contacts", title: "Contacts", icon: "users", components: [grid("Contacts", "Contacts", ["Name", "Email", "Phone", "Job title", "Account"])] },
    { key: "pipeline", title: "Pipeline", icon: "funnel", components: [
      go("Add opportunity", "new-opportunity"),
      board("Opportunities by stage", "Opportunities", "Stage", ["Account", "Value", "Close date"], { detail: "opportunity" }),
    ] },
    { key: "activities", title: "Activities", icon: "calendar", components: [
      cal("Activity calendar", "Activities", "Date", ["Type", "Opportunity"]),
      grid("All activities", "Activities", ["Activity", "Type", "Date", "Opportunity", "Contact", "Done"], { sort: "Date", dir: "desc" }),
    ] },
    { key: "reports", title: "Reports", icon: "chart", visibleTo: ["commenter"], components: [
      chart("Pipeline by source", "Opportunities", "donut", "Source", { agg: "sum", field: "Value", format: "currency" }),
      chart("Value by close month", "Opportunities", "line", "Close date", { agg: "sum", field: "Value", format: "currency", dateUnit: "month" }),
      chart("Accounts by industry", "Accounts", "bar", "Industry"),
      chart("Activities by type", "Activities", "donut", "Type"),
    ] },
    { key: "account", title: "Account", kind: "detail", table: "Accounts", components: [
      record(),
      grid("Opportunities", "Opportunities", ["Opportunity", "Value", "Stage", "Close date"], { w: 6, rel: "Account", detail: "opportunity" }),
      grid("Contacts", "Contacts", ["Name", "Email", "Job title"], { w: 6, rel: "Account" }),
      form("Add contact", "Contacts", ["Name", "Email", "Phone", "Job title"], ["Name"], { rel: "Account", submit: "Add contact", success: "Contact added." }),
    ] },
    { key: "opportunity", title: "Opportunity", kind: "detail", table: "Opportunities", components: [
      setTo("Mark as won", { Stage: "Won", Probability: 1 }, "Mark this opportunity as won?"),
      record(8),
      form("Log activity", "Activities", ["Activity", "Type", "Date", "Outcome"], ["Activity"], { w: 4, rel: "Opportunity", submit: "Log", success: "Activity logged." }),
      grid("Activities", "Activities", ["Activity", "Type", "Date", "Done"], { rel: "Opportunity" }),
    ] },
    { key: "new-account", title: "New account", hidden: true, visibleTo: ["editor"], components: [form("Add an account", "Accounts", ["Account", "Industry", "Tier", "Status", "Website", "Owner"], ["Account"], { submit: "Add account", success: "Account added." })] },
    { key: "new-opportunity", title: "New opportunity", hidden: true, visibleTo: ["editor"], components: [form("Add an opportunity", "Opportunities", ["Opportunity", "Value", "Probability", "Stage", "Close date", "Owner", "Source"], ["Opportunity", "Value", "Stage"], { submit: "Add opportunity", success: "Opportunity added to the pipeline." })] },
  ],
  automations: [
    { key: "won", name: "Opportunity won → log activity", enabled: true, trigger: { type: "record_updated", table: "Opportunities", watch: ["Stage"], filter: [is("Stage", "Won")] }, actions: [{ type: "create_record", table: "Activities", link: "Opportunity", values: { Activity: "Won — {Opportunity} ({Value})", Type: "Note", Outcome: "Marked as won", Done: true } }] },
    { key: "new-opp", name: "New opportunity → follow-up note", trigger: { type: "record_created", table: "Opportunities" }, actions: [{ type: "add_comment", body: "New opportunity {Opportunity} — schedule a discovery call within 3 working days." }] },
  ],
};

// ═════════ 2. Project management ═════════
const PM_BASE: BaseSpec = {
  name: "Project Management", icon: "kanban", color: "purple", description: DEMO, tables: [
    tbl("Projects", [
      txt("Project"), txt("Client"), sel("Status", "Planning:gray|Active:blue|At risk:red|On hold:yellow|Complete:green"), sel("Priority", "Low:gray|Medium:yellow|High:red"),
      date("Start"), date("Due date"), money("Budget"), txt("Project lead"),
      count("Task count", "Tasks"), rollup("Done tasks", "Tasks", "Done"), formula("Progress", "IF({Task count} > 0, {Done tasks} / {Task count}, 0)"),
      rollup("Hours logged", "Time entries", "Hours"),
    ], [
      { Project: "Website relaunch (demo)", Client: "Northwind Traders (demo)", Status: "Active", Priority: "High", Start: "2026-10-01", "Due date": "2027-01-31", Budget: 40000, "Project lead": "Avery Stone" },
      { Project: "Office move (demo)", Client: "Internal", Status: "Planning", Priority: "Medium", Start: "2027-01-05", "Due date": "2027-03-31", Budget: 25000, "Project lead": "Jordan Lee" },
      { Project: "ERP migration (demo)", Client: "Fabrikam Industries (demo)", Status: "At risk", Priority: "High", Start: "2026-09-01", "Due date": "2026-12-20", Budget: 90000, "Project lead": "Sam Patel" },
      { Project: "Customer survey (demo)", Client: "Internal", Status: "Complete", Priority: "Low", Start: "2026-09-15", "Due date": "2026-11-15", Budget: 5000, "Project lead": "Riley Chen" },
    ], [{ name: "Board", type: "kanban", kanbanBy: "Status" }, { name: "Deadlines", type: "calendar", dateField: "Due date" }]),
    tbl("Milestones", [txt("Milestone"), link("Project", "Projects", "Milestones"), date("Due date"), sel("Status", "Upcoming:blue|Reached:green|Missed:red"), txt("Sign-off by")], [
      { Milestone: "Design approved (demo)", Project: "Website relaunch (demo)", "Due date": "2026-11-15", Status: "Reached", "Sign-off by": "Avery Stone" },
      { Milestone: "Beta live (demo)", Project: "Website relaunch (demo)", "Due date": "2026-12-15", Status: "Upcoming", "Sign-off by": "Avery Stone" },
      { Milestone: "Data cut-over (demo)", Project: "ERP migration (demo)", "Due date": "2026-12-10", Status: "Upcoming", "Sign-off by": "Sam Patel" },
      { Milestone: "Survey closed (demo)", Project: "Customer survey (demo)", "Due date": "2026-11-01", Status: "Reached", "Sign-off by": "Riley Chen" },
    ], [{ name: "Calendar", type: "calendar", dateField: "Due date" }]),
    tbl("Tasks", [
      txt("Task"), link("Project", "Projects", "Tasks"), link("Milestone", "Milestones", "Tasks"), link("Assignee", "Team", "Tasks"),
      sel("Status", "To do:gray|In progress:blue|Blocked:red|Done:green"), sel("Priority", "Low:gray|Medium:yellow|High:red"), date("Due date"), num("Estimate hours"), tick("Done"),
    ], [
      { Task: "Homepage wireframes (demo)", Project: "Website relaunch (demo)", Milestone: "Design approved (demo)", Assignee: "Casey Brooks (demo)", Status: "Done", Priority: "High", "Due date": "2026-11-10", "Estimate hours": 16, Done: true },
      { Task: "Build CMS templates (demo)", Project: "Website relaunch (demo)", Milestone: "Beta live (demo)", Assignee: "Taylor Okafor (demo)", Status: "In progress", Priority: "High", "Due date": "2026-12-08", "Estimate hours": 40 },
      { Task: "Content migration (demo)", Project: "Website relaunch (demo)", Milestone: "Beta live (demo)", Assignee: "Jamie Novak (demo)", Status: "To do", Priority: "Medium", "Due date": "2026-12-12", "Estimate hours": 24 },
      { Task: "Map legacy fields (demo)", Project: "ERP migration (demo)", Milestone: "Data cut-over (demo)", Assignee: "Jamie Novak (demo)", Status: "Blocked", Priority: "High", "Due date": "2026-12-03", "Estimate hours": 30 },
      { Task: "Floor plan options (demo)", Project: "Office move (demo)", Assignee: "Casey Brooks (demo)", Status: "To do", Priority: "Medium", "Due date": "2027-01-20", "Estimate hours": 12 },
      { Task: "Analyse responses (demo)", Project: "Customer survey (demo)", Milestone: "Survey closed (demo)", Assignee: "Taylor Okafor (demo)", Status: "Done", Priority: "Low", "Due date": "2026-11-12", "Estimate hours": 8, Done: true },
    ], [{ name: "Board", type: "kanban", kanbanBy: "Status" }, { name: "Due dates", type: "calendar", dateField: "Due date" }]),
    tbl("Time entries", [txt("Entry"), link("Task", "Tasks", "Time entries"), link("Project", "Projects", "Time entries"), link("Team member", "Team", "Time entries"), date("Date"), num("Hours"), tick("Billable")], [
      { Entry: "Wireframe session (demo)", Task: "Homepage wireframes (demo)", Project: "Website relaunch (demo)", "Team member": "Casey Brooks (demo)", Date: "2026-11-06", Hours: 6, Billable: true },
      { Entry: "Template build (demo)", Task: "Build CMS templates (demo)", Project: "Website relaunch (demo)", "Team member": "Taylor Okafor (demo)", Date: "2026-11-25", Hours: 7.5, Billable: true },
      { Entry: "Field mapping workshop (demo)", Task: "Map legacy fields (demo)", Project: "ERP migration (demo)", "Team member": "Jamie Novak (demo)", Date: "2026-11-26", Hours: 4, Billable: true },
      { Entry: "Survey analysis (demo)", Task: "Analyse responses (demo)", Project: "Customer survey (demo)", "Team member": "Taylor Okafor (demo)", Date: "2026-11-10", Hours: 5, Billable: false },
    ]),
    tbl("Team", [txt("Name"), email(), sel("Role", "Project manager|Designer|Engineer|Analyst"), num("Weekly capacity"), count("Assigned tasks", "Tasks"), rollup("Total hours", "Time entries", "Hours")], [
      { Name: "Casey Brooks (demo)", Email: "casey@example.test", Role: "Designer", "Weekly capacity": 37.5 },
      { Name: "Taylor Okafor (demo)", Email: "taylor@example.test", Role: "Engineer", "Weekly capacity": 37.5 },
      { Name: "Jamie Novak (demo)", Email: "jamie@example.test", Role: "Analyst", "Weekly capacity": 30 },
    ]),
  ],
};
const PM_APP: AppSpec = {
  name: "Project Management", description: "Projects, milestones, tasks, time and team capacity.", home: "dashboard",
  pages: [
    { key: "dashboard", title: "Dashboard", heading: "Project Management", subtitle: "Delivery at a glance · demo data", icon: "dashboard", components: [
      kpi("Active projects", "layers", "Projects", { filter: [anyOf("Status", ["Active", "At risk"])] }),
      kpi("At risk", "clock", "Projects", { filter: [is("Status", "At risk")] }),
      kpi("Open tasks", "check", "Tasks", { filter: [isNot("Status", "Done")] }),
      kpi("Hours logged", "activity", "Time entries", { agg: "sum", field: "Hours" }),
      chart("Tasks by status", "Tasks", "bar", "Status", { w: 5 }),
      board("Projects", "Projects", "Status", ["Project lead", "Due date"], { w: 7, detail: "project" }),
      grid("Due soon", "Tasks", ["Task", "Project", "Assignee", "Status", "Due date"], { w: 12, limit: 8, filter: [isNot("Status", "Done")], sort: "Due date" }),
    ] },
    { key: "projects", title: "Projects", icon: "folder", components: [
      go("New project", "new-project"),
      grid("All projects", "Projects", ["Project", "Client", "Status", "Priority", "Due date", "Budget", "Progress"], { detail: "project" }),
    ] },
    { key: "tasks", title: "Tasks", icon: "check", components: [board("Task board", "Tasks", "Status", ["Project", "Assignee", "Due date"])] },
    { key: "milestones", title: "Milestones", icon: "calendar", components: [
      cal("Milestone calendar", "Milestones", "Due date", ["Project", "Status"]),
      grid("Milestones", "Milestones", ["Milestone", "Project", "Due date", "Status"], { sort: "Due date" }),
    ] },
    { key: "time", title: "Time", icon: "list", components: [
      form("Log time", "Time entries", ["Entry", "Date", "Hours", "Billable"], ["Entry", "Hours"], { w: 4, submit: "Log time", success: "Time logged." }),
      grid("Time entries", "Time entries", ["Entry", "Project", "Team member", "Date", "Hours", "Billable"], { w: 8, sort: "Date", dir: "desc" }),
    ] },
    { key: "team", title: "Team", icon: "users", components: [grid("Team", "Team", ["Name", "Role", "Weekly capacity", "Assigned tasks", "Total hours"])] },
    { key: "reports", title: "Reports", icon: "chart", visibleTo: ["commenter"], components: [
      chart("Budget by project status", "Projects", "donut", "Status", { agg: "sum", field: "Budget", format: "currency" }),
      chart("Hours by month", "Time entries", "line", "Date", { agg: "sum", field: "Hours", dateUnit: "month" }),
      chart("Open tasks by priority", "Tasks", "bar", "Priority", { filter: [isNot("Status", "Done")] }),
    ] },
    { key: "project", title: "Project", kind: "detail", table: "Projects", components: [
      setTo("Mark complete", { Status: "Complete" }, "Mark this project as complete?"),
      record(),
      board("Tasks", "Tasks", "Status", ["Assignee", "Due date"], { rel: "Project", w: 8 }),
      form("Add task", "Tasks", ["Task", "Status", "Priority", "Due date", "Estimate hours"], ["Task"], { w: 4, rel: "Project", submit: "Add task", success: "Task added." }),
      grid("Milestones", "Milestones", ["Milestone", "Due date", "Status"], { rel: "Project" }),
    ] },
    { key: "new-project", title: "New project", hidden: true, visibleTo: ["editor"], components: [form("Start a project", "Projects", ["Project", "Client", "Status", "Priority", "Start", "Due date", "Budget", "Project lead"], ["Project"], { submit: "Create project", success: "Project created." })] },
  ],
  automations: [
    { key: "done", name: "Task moved to Done → tick Done", enabled: true, trigger: { type: "record_updated", table: "Tasks", watch: ["Status"], filter: [is("Status", "Done")] }, actions: [{ type: "update_record", values: { Done: true } }] },
    { key: "blocked", name: "Task blocked → flag for the project lead", trigger: { type: "record_updated", table: "Tasks", watch: ["Status"], filter: [is("Status", "Blocked")] }, actions: [{ type: "add_comment", body: "{Task} is blocked — project lead to review today." }] },
  ],
};

// ═════════ 3. Inventory ═════════
const INV_BASE: BaseSpec = {
  name: "Inventory", icon: "box", color: "orange", description: DEMO, tables: [
    tbl("Products", [
      txt("Product"), txt("SKU"), sel("Category", "Hardware|Consumables|Packaging|Spare parts"), money("Unit cost", 2), num("Reorder level"),
      link("Supplier", "Suppliers", "Products"), rollup("On hand", "Stock levels", "Quantity"),
      formula("Stock value", "{On hand} * {Unit cost}"), formula("Reorder status", "IF({On hand} <= {Reorder level}, \"Reorder\", \"OK\")"), tick("Active"),
    ], [
      { Product: "Steel bracket (demo)", SKU: "BR-100", Category: "Hardware", "Unit cost": 2.4, "Reorder level": 200, Supplier: "Acme Fixings (demo)", Active: true },
      { Product: "Shipping box medium (demo)", SKU: "PK-220", Category: "Packaging", "Unit cost": 0.85, "Reorder level": 500, Supplier: "Boxwell Packaging (demo)", Active: true },
      { Product: "Thermal labels (demo)", SKU: "CN-310", Category: "Consumables", "Unit cost": 12.5, "Reorder level": 40, Supplier: "Boxwell Packaging (demo)", Active: true },
      { Product: "Drive belt (demo)", SKU: "SP-415", Category: "Spare parts", "Unit cost": 18, "Reorder level": 10, Supplier: "Acme Fixings (demo)", Active: true },
      { Product: "Hex bolt M8 (demo)", SKU: "BR-120", Category: "Hardware", "Unit cost": 0.12, "Reorder level": 1000, Supplier: "Acme Fixings (demo)", Active: true },
    ]),
    tbl("Locations", [txt("Location"), sel("Type", "Warehouse:blue|Store:green|Van:orange"), txt("Address"), txt("Manager"), count("Stock lines", "Stock levels")], [
      { Location: "Central warehouse (demo)", Type: "Warehouse", Address: "1 Example Park", Manager: "Riley Chen" },
      { Location: "North store (demo)", Type: "Store", Address: "22 Sample Street", Manager: "Morgan Diaz" },
      { Location: "Service van 1 (demo)", Type: "Van", Address: "Mobile", Manager: "Casey Brooks" },
    ]),
    tbl("Stock levels", [txt("Stock line"), link("Product", "Products", "Stock levels"), link("Location", "Locations", "Stock levels"), num("Quantity"), txt("Bin"), date("Last counted")], [
      { "Stock line": "BR-100 @ Central", Product: "Steel bracket (demo)", Location: "Central warehouse (demo)", Quantity: 850, Bin: "A1-03", "Last counted": "2026-11-20" },
      { "Stock line": "BR-100 @ North", Product: "Steel bracket (demo)", Location: "North store (demo)", Quantity: 60, Bin: "S-02", "Last counted": "2026-11-18" },
      { "Stock line": "PK-220 @ Central", Product: "Shipping box medium (demo)", Location: "Central warehouse (demo)", Quantity: 320, Bin: "C4-01", "Last counted": "2026-11-21" },
      { "Stock line": "CN-310 @ Central", Product: "Thermal labels (demo)", Location: "Central warehouse (demo)", Quantity: 75, Bin: "B2-07", "Last counted": "2026-11-21" },
      { "Stock line": "SP-415 @ Van 1", Product: "Drive belt (demo)", Location: "Service van 1 (demo)", Quantity: 4, Bin: "Van tray", "Last counted": "2026-11-25" },
      { "Stock line": "BR-120 @ Central", Product: "Hex bolt M8 (demo)", Location: "Central warehouse (demo)", Quantity: 4200, Bin: "A1-09", "Last counted": "2026-11-20" },
    ]),
    tbl("Stock movements", [
      txt("Movement"), link("Product", "Products", "Movements"), link("Location", "Locations", "Movements"),
      sel("Type", "Receipt:green|Issue:orange|Transfer:blue|Adjustment:gray"), num("Quantity"), date("Date"), txt("Reference"), sel("Status", "Pending:yellow|Posted:green"),
    ], [
      { Movement: "GRN-5001 (demo)", Product: "Steel bracket (demo)", Location: "Central warehouse (demo)", Type: "Receipt", Quantity: 500, Date: "2026-11-19", Reference: "PO-7001", Status: "Posted" },
      { Movement: "ISS-3002 (demo)", Product: "Shipping box medium (demo)", Location: "Central warehouse (demo)", Type: "Issue", Quantity: -180, Date: "2026-11-24", Reference: "Order 1180", Status: "Posted" },
      { Movement: "TRF-2003 (demo)", Product: "Steel bracket (demo)", Location: "North store (demo)", Type: "Transfer", Quantity: 40, Date: "2026-11-26", Reference: "Replenishment", Status: "Pending" },
      { Movement: "ADJ-1004 (demo)", Product: "Drive belt (demo)", Location: "Service van 1 (demo)", Type: "Adjustment", Quantity: -1, Date: "2026-11-27", Reference: "Damaged", Status: "Pending" },
    ], [{ name: "By status", type: "kanban", kanbanBy: "Status" }, { name: "Calendar", type: "calendar", dateField: "Date" }]),
    tbl("Suppliers", [txt("Supplier"), email(), phone(), num("Lead time days"), stars("Rating"), count("Product count", "Products")], [
      { Supplier: "Acme Fixings (demo)", Email: "orders@acme.example.test", Phone: "+44 161 000 0001", "Lead time days": 5, Rating: 4 },
      { Supplier: "Boxwell Packaging (demo)", Email: "sales@boxwell.example.test", Phone: "+44 161 000 0002", "Lead time days": 3, Rating: 5 },
    ]),
  ],
};
const INV_APP: AppSpec = {
  name: "Inventory", description: "Products, stock by location, movements and suppliers with reorder alerts.", home: "dashboard",
  pages: [
    { key: "dashboard", title: "Dashboard", heading: "Inventory", subtitle: "Stock position and movements · demo data", icon: "dashboard", components: [
      kpi("Active products", "layers", "Products", { filter: [{ field: "Active", op: "isChecked" }] }),
      kpi("Units on hand", "gauge", "Stock levels", { agg: "sum", field: "Quantity" }),
      kpi("Pending movements", "clock", "Stock movements", { filter: [is("Status", "Pending")] }),
      kpi("Suppliers", "users", "Suppliers"),
      chart("Units by location", "Stock levels", "bar", "Location", { agg: "sum", field: "Quantity", w: 5 }),
      board("Movements", "Stock movements", "Status", ["Product", "Type", "Quantity"], { w: 7 }),
      grid("Products", "Products", ["Product", "SKU", "On hand", "Reorder level", "Reorder status", "Supplier"], { limit: 10, detail: "product" }),
    ] },
    { key: "products", title: "Products", icon: "package", components: [
      go("Add product", "new-product"),
      grid("All products", "Products", ["Product", "SKU", "Category", "Unit cost", "On hand", "Stock value", "Reorder status", "Supplier"], { detail: "product" }),
    ] },
    { key: "stock", title: "Stock levels", icon: "database", components: [grid("Stock by location", "Stock levels", ["Stock line", "Product", "Location", "Quantity", "Bin", "Last counted"])] },
    { key: "movements", title: "Movements", icon: "list", components: [
      form("Record movement", "Stock movements", ["Movement", "Type", "Quantity", "Date", "Reference", "Status"], ["Movement", "Type", "Quantity"], { w: 4, submit: "Record", success: "Movement recorded." }),
      grid("Movements", "Stock movements", ["Movement", "Product", "Location", "Type", "Quantity", "Date", "Status"], { w: 8, sort: "Date", dir: "desc" }),
    ] },
    { key: "locations", title: "Locations", icon: "map", components: [grid("Locations", "Locations", ["Location", "Type", "Address", "Manager", "Stock lines"])] },
    { key: "suppliers", title: "Suppliers", icon: "briefcase", components: [grid("Suppliers", "Suppliers", ["Supplier", "Email", "Phone", "Lead time days", "Rating", "Product count"])] },
    { key: "reports", title: "Reports", icon: "chart", visibleTo: ["commenter"], components: [
      chart("Products by category", "Products", "donut", "Category"),
      chart("Movements by type", "Stock movements", "bar", "Type", { agg: "sum", field: "Quantity" }),
      chart("Movements over time", "Stock movements", "line", "Date", { dateUnit: "week" }),
    ] },
    { key: "product", title: "Product", kind: "detail", table: "Products", components: [
      record(),
      grid("Stock levels", "Stock levels", ["Stock line", "Location", "Quantity", "Bin"], { w: 6, rel: "Product" }),
      grid("Movements", "Stock movements", ["Movement", "Type", "Quantity", "Date", "Status"], { w: 6, rel: "Product" }),
      form("Record movement", "Stock movements", ["Movement", "Type", "Quantity", "Date", "Reference"], ["Movement", "Type", "Quantity"], { rel: "Product", submit: "Record", success: "Movement recorded." }),
    ] },
    { key: "new-product", title: "New product", hidden: true, visibleTo: ["creator"], components: [form("Add a product", "Products", ["Product", "SKU", "Category", "Unit cost", "Reorder level", "Active"], ["Product", "SKU"], { vis: ["creator"], submit: "Add product", success: "Product added." })] },
  ],
  automations: [
    { key: "adj", name: "Stock adjustment → hold for review", enabled: true, trigger: { type: "record_created", table: "Stock movements", filter: [is("Type", "Adjustment")] }, actions: [{ type: "update_record", values: { Status: "Pending" } }, { type: "add_comment", body: "Adjustment {Movement} ({Quantity}) needs a manager's review before posting." }] },
    { key: "count", name: "Stock quantity changed → note", trigger: { type: "record_updated", table: "Stock levels", watch: ["Quantity"] }, actions: [{ type: "add_comment", body: "Quantity for {Stock line} changed to {Quantity}." }] },
  ],
};

// ═════════ 4. Procurement ═════════
const PROC_BASE: BaseSpec = {
  name: "Procurement", icon: "list", color: "teal", description: DEMO, tables: [
    tbl("Purchase requests", [
      txt("Request"), txt("Requested by"), sel("Department", "Operations|Finance|IT|Marketing|People"), link("Supplier", "Suppliers", "Requests"),
      money("Amount"), date("Needed by"), long("Justification"), sel("Status", "Draft:gray|Submitted:blue|Approved:green|Rejected:red|Ordered:purple"),
      count("Approval count", "Approvals"),
    ], [
      { Request: "Laptops for new starters (demo)", "Requested by": "Riley Chen", Department: "IT", Supplier: "Bytewise IT (demo)", Amount: 6400, "Needed by": "2027-01-04", Justification: "Four January hires.", Status: "Approved" },
      { Request: "Office chairs (demo)", "Requested by": "Morgan Diaz", Department: "Operations", Supplier: "Seatright Furniture (demo)", Amount: 2100, "Needed by": "2026-12-20", Justification: "Replace worn chairs.", Status: "Submitted" },
      { Request: "Trade show stand (demo)", "Requested by": "Casey Brooks", Department: "Marketing", Supplier: "Stagecraft Events (demo)", Amount: 8800, "Needed by": "2027-02-15", Justification: "Spring expo.", Status: "Draft" },
      { Request: "Cleaning contract Q1 (demo)", "Requested by": "Jamie Novak", Department: "Operations", Supplier: "Sparkle Services (demo)", Amount: 3600, "Needed by": "2027-01-01", Justification: "Renewal.", Status: "Ordered" },
      { Request: "Analytics licence (demo)", "Requested by": "Taylor Okafor", Department: "Finance", Supplier: "Bytewise IT (demo)", Amount: 1200, "Needed by": "2026-12-15", Justification: "Reporting.", Status: "Rejected" },
    ], [{ name: "Approval board", type: "kanban", kanbanBy: "Status" }, { name: "Needed by", type: "calendar", dateField: "Needed by" }]),
    tbl("Approvals", [txt("Approval"), link("Request", "Purchase requests", "Approvals"), txt("Approver"), sel("Decision", "Pending:yellow|Approved:green|Rejected:red"), date("Decided on"), long("Comment")], [
      { Approval: "Laptops — budget holder (demo)", Request: "Laptops for new starters (demo)", Approver: "Avery Stone", Decision: "Approved", "Decided on": "2026-11-22" },
      { Approval: "Chairs — budget holder (demo)", Request: "Office chairs (demo)", Approver: "Avery Stone", Decision: "Pending" },
      { Approval: "Licence — finance (demo)", Request: "Analytics licence (demo)", Approver: "Sam Patel", Decision: "Rejected", "Decided on": "2026-11-18", Comment: "Covered by existing tool." },
      { Approval: "Cleaning — budget holder (demo)", Request: "Cleaning contract Q1 (demo)", Approver: "Avery Stone", Decision: "Approved", "Decided on": "2026-11-10" },
    ]),
    tbl("Purchase orders", [
      txt("PO number"), link("Request", "Purchase requests", "Purchase orders"), link("Supplier", "Suppliers", "Purchase orders"), money("Order total"),
      date("Order date"), date("Expected delivery"), sel("Status", "Open:blue|Partially received:yellow|Received:green|Cancelled:gray"),
      rollup("Received value", "Receipts", "Value received"), formula("Outstanding", "{Order total} - {Received value}"),
    ], [
      { "PO number": "PO-7001 (demo)", Request: "Cleaning contract Q1 (demo)", Supplier: "Sparkle Services (demo)", "Order total": 3600, "Order date": "2026-11-12", "Expected delivery": "2027-01-01", Status: "Open" },
      { "PO number": "PO-7002 (demo)", Request: "Laptops for new starters (demo)", Supplier: "Bytewise IT (demo)", "Order total": 6400, "Order date": "2026-11-24", "Expected delivery": "2026-12-10", Status: "Partially received" },
    ], [{ name: "Deliveries", type: "calendar", dateField: "Expected delivery" }]),
    tbl("Suppliers", [
      txt("Supplier"), email(), sel("Category", "Office|IT|Facilities|Services"), sel("Payment terms", "Net 15|Net 30|Net 60"), tick("Preferred"),
      count("PO count", "Purchase orders"), rollup("Spend", "Purchase orders", "Order total"),
    ], [
      { Supplier: "Bytewise IT (demo)", Email: "sales@bytewise.example.test", Category: "IT", "Payment terms": "Net 30", Preferred: true },
      { Supplier: "Seatright Furniture (demo)", Email: "orders@seatright.example.test", Category: "Office", "Payment terms": "Net 30", Preferred: false },
      { Supplier: "Stagecraft Events (demo)", Email: "hello@stagecraft.example.test", Category: "Services", "Payment terms": "Net 15", Preferred: false },
      { Supplier: "Sparkle Services (demo)", Email: "contracts@sparkle.example.test", Category: "Facilities", "Payment terms": "Net 60", Preferred: true },
    ]),
    tbl("Receipts", [txt("Receipt"), link("Purchase order", "Purchase orders", "Receipts"), date("Received on"), money("Value received"), sel("Condition", "Good:green|Damaged:red|Partial:yellow"), txt("Received by")], [
      { Receipt: "GRN-9001 (demo)", "Purchase order": "PO-7002 (demo)", "Received on": "2026-11-28", "Value received": 3200, Condition: "Good", "Received by": "Riley Chen" },
    ]),
  ],
};
const PROC_APP: AppSpec = {
  name: "Procurement", description: "Purchase requests, approvals, purchase orders, suppliers and goods receipts.", home: "dashboard",
  pages: [
    { key: "dashboard", title: "Dashboard", heading: "Procurement", subtitle: "Requests to receipts · demo data", icon: "dashboard", components: [
      kpi("Awaiting approval", "clock", "Purchase requests", { filter: [is("Status", "Submitted")] }),
      kpi("Approved value", "check", "Purchase requests", { agg: "sum", field: "Amount", format: "currency", filter: [anyOf("Status", ["Approved", "Ordered"])] }),
      kpi("Open POs", "layers", "Purchase orders", { filter: [anyOf("Status", ["Open", "Partially received"])] }),
      kpi("PO value", "money", "Purchase orders", { agg: "sum", field: "Order total", format: "currency" }),
      chart("Requests by department", "Purchase requests", "bar", "Department", { agg: "sum", field: "Amount", format: "currency", w: 5 }),
      board("Request pipeline", "Purchase requests", "Status", ["Department", "Amount"], { w: 7, detail: "request" }),
    ] },
    { key: "requests", title: "Requests", icon: "file", components: [
      go("New request", "new-request"),
      grid("Purchase requests", "Purchase requests", ["Request", "Requested by", "Department", "Supplier", "Amount", "Needed by", "Status"], { detail: "request" }),
    ] },
    { key: "approvals", title: "Approvals", icon: "check", visibleTo: ["creator"], components: [
      intro("Approvers (creators and owners) review pending decisions here. Editors can raise requests but cannot see this page."),
      grid("Pending approvals", "Approvals", ["Approval", "Request", "Approver", "Decision"], { filter: [is("Decision", "Pending")] }),
      grid("Decided", "Approvals", ["Approval", "Request", "Approver", "Decision", "Decided on"], { filter: [isNot("Decision", "Pending")] }),
    ] },
    { key: "orders", title: "Purchase orders", icon: "receipt", components: [
      grid("Purchase orders", "Purchase orders", ["PO number", "Supplier", "Order total", "Received value", "Outstanding", "Expected delivery", "Status"], { detail: "order" }),
      cal("Expected deliveries", "Purchase orders", "Expected delivery", ["Supplier", "Status"]),
    ] },
    { key: "suppliers", title: "Suppliers", icon: "briefcase", components: [grid("Suppliers", "Suppliers", ["Supplier", "Email", "Category", "Payment terms", "Preferred", "PO count", "Spend"])] },
    { key: "reports", title: "Reports", icon: "chart", visibleTo: ["commenter"], components: [
      chart("Spend by supplier", "Purchase orders", "donut", "Supplier", { agg: "sum", field: "Order total", format: "currency" }),
      chart("Requests by status", "Purchase requests", "bar", "Status"),
      chart("Requested value by month needed", "Purchase requests", "line", "Needed by", { agg: "sum", field: "Amount", format: "currency", dateUnit: "month" }),
    ] },
    { key: "request", title: "Request", kind: "detail", table: "Purchase requests", components: [
      setTo("Submit for approval", { Status: "Submitted" }, "Submit this request for approval?"),
      setTo("Approve", { Status: "Approved" }, "Approve this request?", ["creator"]),
      setTo("Reject", { Status: "Rejected" }, "Reject this request?", ["creator"]),
      record(),
      grid("Approvals", "Approvals", ["Approval", "Approver", "Decision", "Decided on"], { w: 6, rel: "Request" }),
      grid("Purchase orders", "Purchase orders", ["PO number", "Order total", "Status"], { w: 6, rel: "Request", detail: "order" }),
    ] },
    { key: "order", title: "Purchase order", kind: "detail", table: "Purchase orders", components: [
      record(8),
      form("Record receipt", "Receipts", ["Receipt", "Received on", "Value received", "Condition", "Received by"], ["Receipt", "Value received"], { w: 4, rel: "Purchase order", submit: "Record receipt", success: "Receipt recorded." }),
      grid("Receipts", "Receipts", ["Receipt", "Received on", "Value received", "Condition"], { rel: "Purchase order" }),
    ] },
    { key: "new-request", title: "New request", hidden: true, visibleTo: ["editor"], components: [form("Raise a purchase request", "Purchase requests", ["Request", "Requested by", "Department", "Amount", "Needed by", "Justification"], ["Request", "Amount"], { submit: "Save draft", success: "Request saved as a draft." })] },
  ],
  automations: [
    { key: "submitted", name: "Request submitted → create approval", enabled: true, trigger: { type: "record_updated", table: "Purchase requests", watch: ["Status"], filter: [is("Status", "Submitted")] }, actions: [{ type: "create_record", table: "Approvals", link: "Request", values: { Approval: "Approval — {Request}", Decision: "Pending" } }] },
    { key: "approved", name: "Request approved → raise PO reminder", trigger: { type: "record_updated", table: "Purchase requests", watch: ["Status"], filter: [is("Status", "Approved")] }, actions: [{ type: "add_comment", body: "{Request} approved ({Amount}) — raise a purchase order." }] },
    { key: "damaged", name: "Damaged goods received → note", trigger: { type: "record_created", table: "Receipts", filter: [is("Condition", "Damaged")] }, actions: [{ type: "add_comment", body: "Damaged delivery on {Receipt} — contact the supplier." }] },
  ],
};

// ═════════ 5. Recruitment ═════════
const REC_BASE: BaseSpec = {
  name: "Recruitment", icon: "users", color: "pink", description: DEMO, tables: [
    tbl("Roles", [
      txt("Role"), sel("Department", "Operations|Finance|Engineering|Sales|People"), txt("Location"), txt("Hiring manager"), num("Openings"),
      sel("Status", "Draft:gray|Open:green|On hold:yellow|Filled:blue|Closed:gray"), money("Salary budget"), date("Target start"),
      count("Application count", "Applications"),
    ], [
      { Role: "Operations Analyst (demo)", Department: "Operations", Location: "Hybrid", "Hiring manager": "Avery Stone", Openings: 1, Status: "Open", "Salary budget": 42000, "Target start": "2027-02-01" },
      { Role: "Software Engineer (demo)", Department: "Engineering", Location: "Remote", "Hiring manager": "Sam Patel", Openings: 2, Status: "Open", "Salary budget": 65000, "Target start": "2027-01-15" },
      { Role: "Account Executive (demo)", Department: "Sales", Location: "Office", "Hiring manager": "Jordan Lee", Openings: 1, Status: "On hold", "Salary budget": 48000, "Target start": "2027-03-01" },
      { Role: "People Partner (demo)", Department: "People", Location: "Hybrid", "Hiring manager": "Riley Chen", Openings: 1, Status: "Filled", "Salary budget": 50000, "Target start": "2026-12-01" },
    ], [{ name: "By status", type: "kanban", kanbanBy: "Status" }]),
    tbl("Candidates", [txt("Candidate"), email(), phone(), sel("Source", "Referral|Job board|Careers site|Agency"), txt("Location"), count("Application count", "Applications")], [
      { Candidate: "Alex Rivera (demo)", Email: "alex.rivera@example.test", Phone: "+44 7700 900001", Source: "Careers site", Location: "Leeds" },
      { Candidate: "Blake Morgan (demo)", Email: "blake.morgan@example.test", Phone: "+44 7700 900002", Source: "Referral", Location: "Remote" },
      { Candidate: "Charlie Kim (demo)", Email: "charlie.kim@example.test", Phone: "+44 7700 900003", Source: "Job board", Location: "Bristol" },
      { Candidate: "Dana Singh (demo)", Email: "dana.singh@example.test", Phone: "+44 7700 900004", Source: "Agency", Location: "London" },
      { Candidate: "Eli Walker (demo)", Email: "eli.walker@example.test", Phone: "+44 7700 900005", Source: "Careers site", Location: "Remote" },
    ]),
    tbl("Applications", [
      txt("Application"), link("Candidate", "Candidates", "Applications"), link("Role", "Roles", "Applications"),
      sel("Stage", "Applied:gray|Screening:blue|Interview:purple|Offer:orange|Hired:green|Rejected:red"), date("Applied on"), stars("Score"), count("Interview count", "Interviews"),
    ], [
      { Application: "Alex Rivera — Ops Analyst (demo)", Candidate: "Alex Rivera (demo)", Role: "Operations Analyst (demo)", Stage: "Interview", "Applied on": "2026-11-05", Score: 4 },
      { Application: "Blake Morgan — Engineer (demo)", Candidate: "Blake Morgan (demo)", Role: "Software Engineer (demo)", Stage: "Offer", "Applied on": "2026-10-28", Score: 5 },
      { Application: "Charlie Kim — Engineer (demo)", Candidate: "Charlie Kim (demo)", Role: "Software Engineer (demo)", Stage: "Screening", "Applied on": "2026-11-20", Score: 3 },
      { Application: "Dana Singh — People Partner (demo)", Candidate: "Dana Singh (demo)", Role: "People Partner (demo)", Stage: "Hired", "Applied on": "2026-09-30", Score: 5 },
      { Application: "Eli Walker — Ops Analyst (demo)", Candidate: "Eli Walker (demo)", Role: "Operations Analyst (demo)", Stage: "Applied", "Applied on": "2026-11-27" },
      { Application: "Charlie Kim — Ops Analyst (demo)", Candidate: "Charlie Kim (demo)", Role: "Operations Analyst (demo)", Stage: "Rejected", "Applied on": "2026-11-02", Score: 2 },
    ], [{ name: "Hiring pipeline", type: "kanban", kanbanBy: "Stage" }]),
    tbl("Interviews", [txt("Interview"), link("Application", "Applications", "Interviews"), date("Date"), txt("Interviewer"), sel("Type", "Phone screen|Technical|Panel|Final"), sel("Outcome", "Scheduled:blue|Passed:green|Failed:red"), long("Feedback")], [
      { Interview: "Alex — panel (demo)", Application: "Alex Rivera — Ops Analyst (demo)", Date: "2026-12-03", Interviewer: "Avery Stone", Type: "Panel", Outcome: "Scheduled" },
      { Interview: "Blake — technical (demo)", Application: "Blake Morgan — Engineer (demo)", Date: "2026-11-14", Interviewer: "Sam Patel", Type: "Technical", Outcome: "Passed", Feedback: "Strong systems design." },
      { Interview: "Blake — final (demo)", Application: "Blake Morgan — Engineer (demo)", Date: "2026-11-21", Interviewer: "Sam Patel", Type: "Final", Outcome: "Passed" },
      { Interview: "Charlie — phone screen (demo)", Application: "Charlie Kim — Engineer (demo)", Date: "2026-12-02", Interviewer: "Taylor Okafor", Type: "Phone screen", Outcome: "Scheduled" },
    ], [{ name: "Calendar", type: "calendar", dateField: "Date" }]),
    tbl("Offers", [txt("Offer"), link("Application", "Applications", "Offers"), money("Salary"), date("Start date"), sel("Status", "Draft:gray|Sent:blue|Accepted:green|Declined:red"), date("Sent on")], [
      { Offer: "Offer — Blake Morgan (demo)", Application: "Blake Morgan — Engineer (demo)", Salary: 62000, "Start date": "2027-01-15", Status: "Sent", "Sent on": "2026-11-25" },
      { Offer: "Offer — Dana Singh (demo)", Application: "Dana Singh — People Partner (demo)", Salary: 49000, "Start date": "2026-12-01", Status: "Accepted", "Sent on": "2026-10-20" },
    ]),
  ],
};
const REC_APP: AppSpec = {
  name: "Recruitment", description: "Open roles, candidates, applications, interviews and offers.", home: "dashboard",
  pages: [
    { key: "dashboard", title: "Dashboard", heading: "Recruitment", subtitle: "Hiring pipeline · demo data", icon: "dashboard", components: [
      kpi("Open roles", "layers", "Roles", { filter: [is("Status", "Open")] }),
      kpi("Active applications", "users", "Applications", { filter: [noneOf("Stage", ["Hired", "Rejected"])] }),
      kpi("Interviews scheduled", "calendar", "Interviews", { filter: [is("Outcome", "Scheduled")] }),
      kpi("Offers out", "file", "Offers", { filter: [is("Status", "Sent")] }),
      chart("Applications by stage", "Applications", "bar", "Stage", { w: 5 }),
      board("Hiring pipeline", "Applications", "Stage", ["Role", "Score"], { w: 7, detail: "application" }),
      cal("Interview calendar", "Interviews", "Date", ["Interviewer", "Type"]),
    ] },
    { key: "roles", title: "Roles", icon: "briefcase", components: [
      go("Open a role", "new-role", ["creator"]),
      grid("Roles", "Roles", ["Role", "Department", "Hiring manager", "Openings", "Status", "Application count", "Target start"], { detail: "role" }),
    ] },
    { key: "candidates", title: "Candidates", icon: "users", components: [
      form("Add candidate", "Candidates", ["Candidate", "Email", "Phone", "Source", "Location"], ["Candidate", "Email"], { w: 4, submit: "Add", success: "Candidate added." }),
      grid("Candidates", "Candidates", ["Candidate", "Email", "Source", "Location", "Application count"], { w: 8 }),
    ] },
    { key: "pipeline", title: "Pipeline", icon: "funnel", components: [board("Applications", "Applications", "Stage", ["Candidate", "Role", "Score"], { detail: "application" })] },
    { key: "offers", title: "Offers", icon: "file", visibleTo: ["creator"], components: [grid("Offers", "Offers", ["Offer", "Application", "Salary", "Start date", "Status", "Sent on"])] },
    { key: "reports", title: "Reports", icon: "chart", visibleTo: ["commenter"], components: [
      chart("Candidates by source", "Candidates", "donut", "Source"),
      chart("Applications per month", "Applications", "line", "Applied on", { dateUnit: "month" }),
      chart("Interview outcomes", "Interviews", "bar", "Outcome"),
    ] },
    { key: "role", title: "Role", kind: "detail", table: "Roles", components: [
      record(),
      board("Applicants", "Applications", "Stage", ["Candidate", "Score"], { rel: "Role" }),
    ] },
    { key: "application", title: "Application", kind: "detail", table: "Applications", components: [
      setTo("Move to offer", { Stage: "Offer" }, "Move this application to offer?", ["creator"]),
      setTo("Reject", { Stage: "Rejected" }, "Reject this application?"),
      record(8),
      form("Schedule interview", "Interviews", ["Interview", "Date", "Interviewer", "Type"], ["Interview", "Date"], { w: 4, rel: "Application", submit: "Schedule", success: "Interview scheduled." }),
      grid("Interviews", "Interviews", ["Interview", "Date", "Type", "Outcome"], { w: 6, rel: "Application" }),
      grid("Offers", "Offers", ["Offer", "Salary", "Status"], { w: 6, rel: "Application", vis: ["creator"] }),
    ] },
    { key: "new-role", title: "New role", hidden: true, visibleTo: ["creator"], components: [form("Open a role", "Roles", ["Role", "Department", "Location", "Hiring manager", "Openings", "Status", "Salary budget", "Target start"], ["Role"], { vis: ["creator"], submit: "Create role", success: "Role created." })] },
  ],
  automations: [
    { key: "offer", name: "Application moved to Offer → draft offer", enabled: true, trigger: { type: "record_updated", table: "Applications", watch: ["Stage"], filter: [is("Stage", "Offer")] }, actions: [{ type: "create_record", table: "Offers", link: "Application", values: { Offer: "Offer — {Application}", Status: "Draft" } }] },
    { key: "new-app", name: "New application → screening reminder", trigger: { type: "record_created", table: "Applications" }, actions: [{ type: "add_comment", body: "New application {Application} — screen within 5 working days." }] },
  ],
};

// ═════════ 6. Employee onboarding ═════════
const ONB_BASE: BaseSpec = {
  name: "Employee Onboarding", icon: "rocket", color: "green", description: DEMO, tables: [
    tbl("New hires", [
      txt("New hire"), email(), txt("Job title"), sel("Department", "Operations|Finance|Engineering|Sales|People"), date("Start date"),
      link("Manager", "People", "Reports"), link("Buddy", "People", "Buddies"),
      sel("Status", "Pre-boarding:blue|First week:purple|In progress:yellow|Complete:green"),
      count("Checklist items", "Onboarding tasks"), rollup("Items done", "Onboarding tasks", "Done"), formula("Progress", "IF({Checklist items} > 0, {Items done} / {Checklist items}, 0)"),
    ], [
      { "New hire": "Alex Rivera (demo)", Email: "alex.rivera@example.test", "Job title": "Operations Analyst", Department: "Operations", "Start date": "2026-12-07", Manager: "Avery Stone (demo)", Buddy: "Morgan Diaz (demo)", Status: "Pre-boarding" },
      { "New hire": "Blake Morgan (demo)", Email: "blake.morgan@example.test", "Job title": "Software Engineer", Department: "Engineering", "Start date": "2026-11-30", Manager: "Sam Patel (demo)", Buddy: "Taylor Okafor (demo)", Status: "First week" },
      { "New hire": "Dana Singh (demo)", Email: "dana.singh@example.test", "Job title": "People Partner", Department: "People", "Start date": "2026-11-02", Manager: "Avery Stone (demo)", Buddy: "Morgan Diaz (demo)", Status: "In progress" },
    ], [{ name: "Board", type: "kanban", kanbanBy: "Status" }, { name: "Start dates", type: "calendar", dateField: "Start date" }]),
    tbl("Onboarding tasks", [
      txt("Task"), link("New hire", "New hires", "Onboarding tasks"), sel("Category", "Paperwork|IT setup|Training|Introductions"), txt("Owner"), date("Due date"),
      sel("Status", "To do:gray|In progress:blue|Done:green"), tick("Done"),
    ], [
      { Task: "Contract signed — Alex (demo)", "New hire": "Alex Rivera (demo)", Category: "Paperwork", Owner: "People team", "Due date": "2026-12-01", Status: "Done", Done: true },
      { Task: "Laptop ready — Alex (demo)", "New hire": "Alex Rivera (demo)", Category: "IT setup", Owner: "IT", "Due date": "2026-12-04", Status: "In progress" },
      { Task: "Meet the team — Blake (demo)", "New hire": "Blake Morgan (demo)", Category: "Introductions", Owner: "Manager", "Due date": "2026-11-30", Status: "Done", Done: true },
      { Task: "Security training — Blake (demo)", "New hire": "Blake Morgan (demo)", Category: "Training", Owner: "IT", "Due date": "2026-12-04", Status: "To do" },
      { Task: "30-day check-in — Dana (demo)", "New hire": "Dana Singh (demo)", Category: "Introductions", Owner: "Manager", "Due date": "2026-12-02", Status: "To do" },
      { Task: "Payroll details — Dana (demo)", "New hire": "Dana Singh (demo)", Category: "Paperwork", Owner: "People team", "Due date": "2026-11-03", Status: "Done", Done: true },
    ], [{ name: "Board", type: "kanban", kanbanBy: "Status" }, { name: "Due dates", type: "calendar", dateField: "Due date" }]),
    tbl("Checklist templates", [txt("Checklist item"), sel("Category", "Paperwork|IT setup|Training|Introductions"), num("Day offset"), sel("Owner role", "People team|IT|Manager|Buddy"), tick("Required")], [
      { "Checklist item": "Send contract (demo)", Category: "Paperwork", "Day offset": -14, "Owner role": "People team", Required: true },
      { "Checklist item": "Order laptop (demo)", Category: "IT setup", "Day offset": -10, "Owner role": "IT", Required: true },
      { "Checklist item": "Welcome lunch (demo)", Category: "Introductions", "Day offset": 1, "Owner role": "Buddy", Required: false },
      { "Checklist item": "Security training (demo)", Category: "Training", "Day offset": 5, "Owner role": "IT", Required: true },
    ]),
    tbl("Equipment", [txt("Item"), sel("Type", "Laptop|Monitor|Phone|Access badge|Headset"), txt("Serial number"), link("Assigned to", "New hires", "Equipment"), sel("Status", "Ordered:yellow|Ready:blue|Issued:green"), money("Cost")], [
      { Item: "Laptop 14in — Alex (demo)", Type: "Laptop", "Serial number": "DEMO-LT-001", "Assigned to": "Alex Rivera (demo)", Status: "Ordered", Cost: 1100 },
      { Item: "Laptop 16in — Blake (demo)", Type: "Laptop", "Serial number": "DEMO-LT-002", "Assigned to": "Blake Morgan (demo)", Status: "Issued", Cost: 1600 },
      { Item: "Access badge — Blake (demo)", Type: "Access badge", "Serial number": "DEMO-AB-017", "Assigned to": "Blake Morgan (demo)", Status: "Issued", Cost: 10 },
      { Item: "Monitor — Dana (demo)", Type: "Monitor", "Serial number": "DEMO-MN-004", "Assigned to": "Dana Singh (demo)", Status: "Issued", Cost: 220 },
    ]),
    tbl("People", [txt("Name"), email(), txt("Team"), sel("Role", "Manager|Buddy|Manager and buddy")], [
      { Name: "Avery Stone (demo)", Email: "avery@example.test", Team: "Operations", Role: "Manager" },
      { Name: "Sam Patel (demo)", Email: "sam@example.test", Team: "Engineering", Role: "Manager" },
      { Name: "Morgan Diaz (demo)", Email: "morgan@example.test", Team: "Operations", Role: "Buddy" },
      { Name: "Taylor Okafor (demo)", Email: "taylor@example.test", Team: "Engineering", Role: "Manager and buddy" },
    ]),
  ],
};
const ONB_APP: AppSpec = {
  name: "Employee Onboarding", description: "New hires, onboarding checklists, equipment, managers and buddies.", home: "dashboard",
  pages: [
    { key: "dashboard", title: "Dashboard", heading: "Employee Onboarding", subtitle: "Every new starter, ready on day one · demo data", icon: "dashboard", components: [
      kpi("Starting soon", "calendar", "New hires", { filter: [is("Status", "Pre-boarding")] }),
      kpi("Onboarding now", "users", "New hires", { filter: [anyOf("Status", ["First week", "In progress"])] }),
      kpi("Open checklist items", "check", "Onboarding tasks", { filter: [isNot("Status", "Done")] }),
      kpi("Equipment on order", "clock", "Equipment", { filter: [is("Status", "Ordered")] }),
      chart("Checklist by category", "Onboarding tasks", "bar", "Category", { w: 5, filter: [isNot("Status", "Done")] }),
      board("New hires", "New hires", "Status", ["Job title", "Start date", "Progress"], { w: 7, detail: "hire" }),
      grid("Due this week", "Onboarding tasks", ["Task", "New hire", "Owner", "Due date", "Status"], { limit: 10, filter: [isNot("Status", "Done")], sort: "Due date" }),
    ] },
    { key: "hires", title: "New hires", icon: "users", components: [
      go("Add new hire", "new-hire"),
      grid("New hires", "New hires", ["New hire", "Job title", "Department", "Start date", "Manager", "Buddy", "Status", "Progress"], { detail: "hire" }),
      cal("Start dates", "New hires", "Start date", ["Job title"]),
    ] },
    { key: "checklist", title: "Checklist", icon: "list", components: [board("Onboarding tasks", "Onboarding tasks", "Status", ["New hire", "Owner", "Due date"])] },
    { key: "equipment", title: "Equipment", icon: "package", components: [grid("Equipment", "Equipment", ["Item", "Type", "Serial number", "Assigned to", "Status", "Cost"])] },
    { key: "templates", title: "Checklist templates", icon: "settings", visibleTo: ["creator"], components: [
      intro("The standard checklist. Only creators and owners can change it."),
      grid("Checklist templates", "Checklist templates", ["Checklist item", "Category", "Day offset", "Owner role", "Required"], { sort: "Day offset" }),
    ] },
    { key: "people", title: "Managers & buddies", icon: "users", components: [grid("People", "People", ["Name", "Email", "Team", "Role"])] },
    { key: "reports", title: "Reports", icon: "chart", visibleTo: ["commenter"], components: [
      chart("New hires by department", "New hires", "donut", "Department"),
      chart("Starts by month", "New hires", "line", "Start date", { dateUnit: "month" }),
      chart("Equipment spend by type", "Equipment", "bar", "Type", { agg: "sum", field: "Cost", format: "currency" }),
    ] },
    { key: "hire", title: "New hire", kind: "detail", table: "New hires", components: [
      setTo("Mark onboarding complete", { Status: "Complete" }, "Mark onboarding as complete?"),
      record(),
      board("Checklist", "Onboarding tasks", "Status", ["Owner", "Due date"], { w: 8, rel: "New hire" }),
      form("Add checklist item", "Onboarding tasks", ["Task", "Category", "Owner", "Due date"], ["Task"], { w: 4, rel: "New hire", submit: "Add", success: "Added to the checklist." }),
      grid("Equipment", "Equipment", ["Item", "Type", "Status"], { rel: "Assigned to" }),
    ] },
    { key: "new-hire", title: "New hire form", hidden: true, visibleTo: ["editor"], components: [form("Add a new hire", "New hires", ["New hire", "Email", "Job title", "Department", "Start date", "Status"], ["New hire", "Start date"], { submit: "Add new hire", success: "New hire added." })] },
  ],
  automations: [
    { key: "done", name: "Checklist item done → tick Done", enabled: true, trigger: { type: "record_updated", table: "Onboarding tasks", watch: ["Status"], filter: [is("Status", "Done")] }, actions: [{ type: "update_record", values: { Done: true } }] },
    { key: "welcome", name: "New hire added → welcome-pack task", trigger: { type: "record_created", table: "New hires" }, actions: [{ type: "create_record", table: "Onboarding tasks", link: "New hire", values: { Task: "Send welcome pack — {New hire}", Category: "Paperwork", Owner: "People team", Status: "To do" } }] },
  ],
};

// ═════════ 7. Asset management ═════════
const ASSET_BASE: BaseSpec = {
  name: "Asset Management", icon: "database", color: "cyan", description: DEMO, tables: [
    tbl("Assets", [
      txt("Asset"), txt("Asset tag"), sel("Category", "Laptop|Vehicle|Machinery|Furniture|AV equipment"), link("Location", "Locations", "Assets"),
      sel("Status", "In use:green|In storage:blue|Under repair:orange|Retired:gray"), sel("Condition", "Good:green|Fair:yellow|Poor:red"),
      date("Purchase date"), money("Purchase cost"), date("Warranty expires"),
      rollup("Maintenance cost", "Maintenance", "Cost"), formula("Total cost of ownership", "{Purchase cost} + {Maintenance cost}"),
    ], [
      { Asset: "Laptop — design team (demo)", "Asset tag": "AT-0001", Category: "Laptop", Location: "Head office (demo)", Status: "In use", Condition: "Good", "Purchase date": "2025-03-10", "Purchase cost": 1500, "Warranty expires": "2028-03-10" },
      { Asset: "Delivery van (demo)", "Asset tag": "AT-0002", Category: "Vehicle", Location: "Depot (demo)", Status: "Under repair", Condition: "Fair", "Purchase date": "2023-06-01", "Purchase cost": 28000, "Warranty expires": "2026-06-01" },
      { Asset: "Forklift (demo)", "Asset tag": "AT-0003", Category: "Machinery", Location: "Depot (demo)", Status: "In use", Condition: "Good", "Purchase date": "2024-01-15", "Purchase cost": 18000, "Warranty expires": "2027-01-15" },
      { Asset: "Projector — boardroom (demo)", "Asset tag": "AT-0004", Category: "AV equipment", Location: "Head office (demo)", Status: "In storage", Condition: "Fair", "Purchase date": "2022-09-01", "Purchase cost": 900, "Warranty expires": "2024-09-01" },
      { Asset: "Standing desk (demo)", "Asset tag": "AT-0005", Category: "Furniture", Location: "Head office (demo)", Status: "In use", Condition: "Good", "Purchase date": "2025-11-20", "Purchase cost": 450, "Warranty expires": "2030-11-20" },
    ], [{ name: "By status", type: "kanban", kanbanBy: "Status" }, { name: "Warranty", type: "calendar", dateField: "Warranty expires" }]),
    tbl("Assignments", [txt("Assignment"), link("Asset", "Assets", "Assignments"), txt("Assigned to"), email(), date("Checked out"), date("Due back"), sel("Status", "Active:blue|Returned:green|Overdue:red")], [
      { Assignment: "Laptop → Casey Brooks (demo)", Asset: "Laptop — design team (demo)", "Assigned to": "Casey Brooks", Email: "casey@example.test", "Checked out": "2025-03-12", Status: "Active" },
      { Assignment: "Projector → Events team (demo)", Asset: "Projector — boardroom (demo)", "Assigned to": "Jordan Lee", Email: "jordan@example.test", "Checked out": "2026-11-10", "Due back": "2026-11-17", Status: "Returned" },
      { Assignment: "Forklift → Night shift (demo)", Asset: "Forklift (demo)", "Assigned to": "Riley Chen", Email: "riley@example.test", "Checked out": "2026-11-01", "Due back": "2026-11-28", Status: "Overdue" },
    ]),
    tbl("Maintenance", [txt("Job"), link("Asset", "Assets", "Maintenance"), sel("Type", "Preventive:blue|Repair:orange|Inspection:purple"), date("Scheduled"), sel("Status", "Scheduled:blue|In progress:yellow|Done:green"), money("Cost"), txt("Vendor")], [
      { Job: "Van gearbox repair (demo)", Asset: "Delivery van (demo)", Type: "Repair", Scheduled: "2026-11-29", Status: "In progress", Cost: 1200, Vendor: "Quickfix Garage (demo)" },
      { Job: "Forklift annual inspection (demo)", Asset: "Forklift (demo)", Type: "Inspection", Scheduled: "2026-12-14", Status: "Scheduled", Cost: 250, Vendor: "Liftsafe (demo)" },
      { Job: "Van service (demo)", Asset: "Delivery van (demo)", Type: "Preventive", Scheduled: "2026-06-02", Status: "Done", Cost: 380, Vendor: "Quickfix Garage (demo)" },
    ], [{ name: "Schedule", type: "calendar", dateField: "Scheduled" }, { name: "Board", type: "kanban", kanbanBy: "Status" }]),
    tbl("Locations", [txt("Location"), sel("Site type", "Office|Warehouse|Remote"), txt("Address"), count("Asset count", "Assets")], [
      { Location: "Head office (demo)", "Site type": "Office", Address: "10 Example Road" },
      { Location: "Depot (demo)", "Site type": "Warehouse", Address: "Unit 4, Sample Estate" },
    ]),
  ],
};
const ASSET_APP: AppSpec = {
  name: "Asset Management", description: "Asset register, assignments, maintenance and locations with lifetime cost.", home: "dashboard",
  pages: [
    { key: "dashboard", title: "Dashboard", heading: "Asset Management", subtitle: "Where everything is and what it costs · demo data", icon: "dashboard", components: [
      kpi("Assets in use", "layers", "Assets", { filter: [is("Status", "In use")] }),
      kpi("Asset value", "money", "Assets", { agg: "sum", field: "Purchase cost", format: "currency", filter: [isNot("Status", "Retired")] }),
      kpi("Under repair", "clock", "Assets", { filter: [is("Status", "Under repair")] }),
      kpi("Overdue returns", "activity", "Assignments", { filter: [is("Status", "Overdue")] }),
      chart("Assets by category", "Assets", "donut", "Category", { w: 5 }),
      board("Assets by status", "Assets", "Status", ["Asset tag", "Location"], { w: 7, detail: "asset" }),
      cal("Maintenance schedule", "Maintenance", "Scheduled", ["Asset", "Type"]),
    ] },
    { key: "assets", title: "Assets", icon: "package", components: [
      go("Register asset", "new-asset"),
      grid("Asset register", "Assets", ["Asset", "Asset tag", "Category", "Location", "Status", "Condition", "Purchase cost", "Total cost of ownership"], { detail: "asset" }),
    ] },
    { key: "assignments", title: "Assignments", icon: "users", components: [grid("Assignments", "Assignments", ["Assignment", "Asset", "Assigned to", "Checked out", "Due back", "Status"], { sort: "Checked out", dir: "desc" })] },
    { key: "maintenance", title: "Maintenance", icon: "settings", components: [
      board("Maintenance jobs", "Maintenance", "Status", ["Asset", "Type", "Scheduled"]),
      grid("All jobs", "Maintenance", ["Job", "Asset", "Type", "Scheduled", "Status", "Cost", "Vendor"], { sort: "Scheduled" }),
    ] },
    { key: "locations", title: "Locations", icon: "map", components: [grid("Locations", "Locations", ["Location", "Site type", "Address", "Asset count"])] },
    { key: "reports", title: "Reports", icon: "chart", visibleTo: ["commenter"], components: [
      chart("Purchase cost by category", "Assets", "bar", "Category", { agg: "sum", field: "Purchase cost", format: "currency" }),
      chart("Maintenance cost by type", "Maintenance", "donut", "Type", { agg: "sum", field: "Cost", format: "currency" }),
      chart("Purchases by year", "Assets", "line", "Purchase date", { agg: "sum", field: "Purchase cost", format: "currency", dateUnit: "month" }),
    ] },
    { key: "asset", title: "Asset", kind: "detail", table: "Assets", components: [
      setTo("Send for repair", { Status: "Under repair" }, "Send this asset for repair?"),
      setTo("Retire asset", { Status: "Retired" }, "Retire this asset?", ["creator"]),
      record(),
      grid("Assignments", "Assignments", ["Assignment", "Assigned to", "Checked out", "Status"], { w: 6, rel: "Asset" }),
      grid("Maintenance", "Maintenance", ["Job", "Type", "Scheduled", "Status", "Cost"], { w: 6, rel: "Asset" }),
      form("Check out", "Assignments", ["Assignment", "Assigned to", "Email", "Checked out", "Due back"], ["Assignment", "Assigned to"], { rel: "Asset", submit: "Check out", success: "Asset checked out." }),
    ] },
    { key: "new-asset", title: "New asset", hidden: true, visibleTo: ["editor"], components: [form("Register an asset", "Assets", ["Asset", "Asset tag", "Category", "Status", "Condition", "Purchase date", "Purchase cost", "Warranty expires"], ["Asset", "Asset tag"], { submit: "Register", success: "Asset registered." })] },
  ],
  automations: [
    { key: "repair", name: "Asset under repair → open maintenance job", enabled: true, trigger: { type: "record_updated", table: "Assets", watch: ["Status"], filter: [is("Status", "Under repair")] }, actions: [{ type: "create_record", table: "Maintenance", link: "Asset", values: { Job: "Repair — {Asset}", Type: "Repair", Status: "Scheduled" } }] },
    { key: "overdue", name: "Assignment overdue → chase", trigger: { type: "record_updated", table: "Assignments", watch: ["Status"], filter: [is("Status", "Overdue")] }, actions: [{ type: "add_comment", body: "{Assignment} is overdue — contact {Assigned to}." }] },
  ],
};

// ═════════ 8. Field operations ═════════
const FIELD_BASE: BaseSpec = {
  name: "Field Operations", icon: "map", color: "yellow", description: DEMO, tables: [
    tbl("Work orders", [
      txt("Work order"), link("Site", "Sites", "Work orders"), link("Technician", "Technicians", "Work orders"),
      sel("Type", "Installation|Repair|Inspection|Servicing"), sel("Priority", "Low:gray|Normal:blue|High:orange|Emergency:red"),
      sel("Status", "New:gray|Scheduled:blue|In progress:yellow|Completed:green|Cancelled:gray"), date("Scheduled date"), num("Estimated hours"), money("Quoted value"),
      count("Visit count", "Visits"), rollup("Labour hours", "Visits", "Hours"),
    ], [
      { "Work order": "WO-3101 Boiler service (demo)", Site: "Harbour Offices (demo)", Technician: "Casey Brooks (demo)", Type: "Servicing", Priority: "Normal", Status: "Scheduled", "Scheduled date": "2026-12-03", "Estimated hours": 3, "Quoted value": 240 },
      { "Work order": "WO-3102 No heating (demo)", Site: "Maple School (demo)", Technician: "Taylor Okafor (demo)", Type: "Repair", Priority: "Emergency", Status: "In progress", "Scheduled date": "2026-12-01", "Estimated hours": 4, "Quoted value": 480 },
      { "Work order": "WO-3103 New AC unit (demo)", Site: "Riverside Retail Park (demo)", Technician: "Jamie Novak (demo)", Type: "Installation", Priority: "High", Status: "New", "Scheduled date": "2026-12-09", "Estimated hours": 12, "Quoted value": 3800 },
      { "Work order": "WO-3104 Safety inspection (demo)", Site: "Harbour Offices (demo)", Technician: "Casey Brooks (demo)", Type: "Inspection", Priority: "Low", Status: "Completed", "Scheduled date": "2026-11-24", "Estimated hours": 2, "Quoted value": 150 },
      { "Work order": "WO-3105 Leak under sink (demo)", Site: "Maple School (demo)", Technician: "Jamie Novak (demo)", Type: "Repair", Priority: "Normal", Status: "Completed", "Scheduled date": "2026-11-20", "Estimated hours": 1.5, "Quoted value": 120 },
    ], [{ name: "Dispatch board", type: "kanban", kanbanBy: "Status" }, { name: "Schedule", type: "calendar", dateField: "Scheduled date" }]),
    tbl("Technicians", [txt("Technician"), email(), phone(), sel("Skill", "Electrical|HVAC|Plumbing|General"), sel("Region", "North|South|East|West"), tick("Available"), count("Job count", "Work orders")], [
      { Technician: "Casey Brooks (demo)", Email: "casey@example.test", Phone: "+44 7700 900101", Skill: "HVAC", Region: "North", Available: true },
      { Technician: "Taylor Okafor (demo)", Email: "taylor@example.test", Phone: "+44 7700 900102", Skill: "Plumbing", Region: "South", Available: false },
      { Technician: "Jamie Novak (demo)", Email: "jamie@example.test", Phone: "+44 7700 900103", Skill: "General", Region: "East", Available: true },
    ]),
    tbl("Sites", [txt("Site"), txt("Customer"), txt("Address"), sel("Region", "North|South|East|West"), email("Contact email"), count("Job count", "Work orders")], [
      { Site: "Harbour Offices (demo)", Customer: "Harbour Group (demo)", Address: "5 Quay Example", Region: "North", "Contact email": "facilities@harbour.example.test" },
      { Site: "Maple School (demo)", Customer: "Maple Trust (demo)", Address: "Maple Lane", Region: "South", "Contact email": "bursar@maple.example.test" },
      { Site: "Riverside Retail Park (demo)", Customer: "Riverside Estates (demo)", Address: "Riverside Way", Region: "East", "Contact email": "ops@riverside.example.test" },
    ]),
    tbl("Visits", [txt("Visit"), link("Work order", "Work orders", "Visits"), link("Technician", "Technicians", "Visits"), date("Date"), num("Hours"), sel("Outcome", "Completed:green|Follow-up needed:orange|No access:red"), long("Notes")], [
      { Visit: "Visit 1 — WO-3102 (demo)", "Work order": "WO-3102 No heating (demo)", Technician: "Taylor Okafor (demo)", Date: "2026-12-01", Hours: 2, Outcome: "Follow-up needed", Notes: "Part ordered." },
      { Visit: "Visit 1 — WO-3104 (demo)", "Work order": "WO-3104 Safety inspection (demo)", Technician: "Casey Brooks (demo)", Date: "2026-11-24", Hours: 2, Outcome: "Completed" },
      { Visit: "Visit 1 — WO-3105 (demo)", "Work order": "WO-3105 Leak under sink (demo)", Technician: "Jamie Novak (demo)", Date: "2026-11-20", Hours: 1, Outcome: "No access" },
      { Visit: "Visit 2 — WO-3105 (demo)", "Work order": "WO-3105 Leak under sink (demo)", Technician: "Jamie Novak (demo)", Date: "2026-11-21", Hours: 1.5, Outcome: "Completed" },
    ], [{ name: "Calendar", type: "calendar", dateField: "Date" }]),
  ],
};
const FIELD_OPEN = [noneOf("Status", ["Completed", "Cancelled"])];
const FIELD_APP: AppSpec = {
  name: "Field Operations", description: "Work orders, dispatch, technicians, sites and visit logs.", home: "dashboard",
  pages: [
    { key: "dashboard", title: "Dashboard", heading: "Field Operations", subtitle: "Jobs, crews and visits today · demo data", icon: "dashboard", components: [
      kpi("Open work orders", "layers", "Work orders", { filter: FIELD_OPEN }),
      kpi("Emergencies", "clock", "Work orders", { filter: [is("Priority", "Emergency"), ...FIELD_OPEN] }),
      kpi("Labour hours", "activity", "Visits", { agg: "sum", field: "Hours" }),
      kpi("Open quoted value", "money", "Work orders", { agg: "sum", field: "Quoted value", format: "currency", filter: FIELD_OPEN }),
      chart("Open jobs by priority", "Work orders", "bar", "Priority", { w: 5, filter: FIELD_OPEN }),
      board("Dispatch board", "Work orders", "Status", ["Site", "Technician", "Scheduled date"], { w: 7, detail: "work-order" }),
      cal("Schedule", "Work orders", "Scheduled date", ["Site", "Technician"], { detail: "work-order" }),
    ] },
    { key: "work-orders", title: "Work orders", icon: "list", components: [
      go("New work order", "new-work-order"),
      grid("Work orders", "Work orders", ["Work order", "Site", "Technician", "Type", "Priority", "Status", "Scheduled date"], { detail: "work-order", sort: "Scheduled date" }),
    ] },
    { key: "technicians", title: "Technicians", icon: "users", components: [grid("Technicians", "Technicians", ["Technician", "Skill", "Region", "Available", "Job count", "Phone"])] },
    { key: "sites", title: "Sites", icon: "map", components: [grid("Sites", "Sites", ["Site", "Customer", "Address", "Region", "Job count"], { detail: "site" })] },
    { key: "visits", title: "Visits", icon: "calendar", components: [grid("Visit log", "Visits", ["Visit", "Work order", "Technician", "Date", "Hours", "Outcome"], { sort: "Date", dir: "desc" })] },
    { key: "reports", title: "Reports", icon: "chart", visibleTo: ["commenter"], components: [
      chart("Jobs by type", "Work orders", "donut", "Type"),
      chart("Visit outcomes", "Visits", "bar", "Outcome"),
      chart("Hours by week", "Visits", "line", "Date", { agg: "sum", field: "Hours", dateUnit: "week" }),
      chart("Jobs by technician", "Work orders", "bar", "Technician"),
    ] },
    { key: "work-order", title: "Work order", kind: "detail", table: "Work orders", components: [
      setTo("Mark completed", { Status: "Completed" }, "Mark this work order as completed?"),
      setTo("Cancel", { Status: "Cancelled" }, "Cancel this work order?", ["creator"]),
      record(8),
      form("Log visit", "Visits", ["Visit", "Date", "Hours", "Outcome", "Notes"], ["Visit", "Date", "Hours"], { w: 4, rel: "Work order", submit: "Log visit", success: "Visit logged." }),
      grid("Visits", "Visits", ["Visit", "Technician", "Date", "Hours", "Outcome"], { rel: "Work order" }),
    ] },
    { key: "site", title: "Site", kind: "detail", table: "Sites", components: [
      record(),
      grid("Work orders", "Work orders", ["Work order", "Type", "Priority", "Status", "Scheduled date"], { rel: "Site", detail: "work-order" }),
    ] },
    { key: "new-work-order", title: "New work order", hidden: true, visibleTo: ["editor"], components: [form("Raise a work order", "Work orders", ["Work order", "Type", "Priority", "Status", "Scheduled date", "Estimated hours", "Quoted value"], ["Work order", "Priority"], { submit: "Raise", success: "Work order raised." })] },
  ],
  automations: [
    { key: "emergency", name: "Emergency job → dispatch alert", enabled: true, trigger: { type: "record_created", table: "Work orders", filter: [is("Priority", "Emergency")] }, actions: [{ type: "add_comment", body: "Emergency: {Work order} — dispatch a technician within 4 hours." }] },
    { key: "follow-up", name: "Visit needs follow-up → note", trigger: { type: "record_created", table: "Visits", filter: [is("Outcome", "Follow-up needed")] }, actions: [{ type: "add_comment", body: "{Visit} needs a follow-up visit — book it with the site." }] },
  ],
};

// ═════════ 9. Quality management ═════════
const QMS_BASE: BaseSpec = {
  name: "Quality Management", icon: "star", color: "red", description: DEMO, tables: [
    tbl("Inspections", [
      txt("Inspection"), link("Area", "Areas", "Inspections"), txt("Inspector"), date("Date"),
      sel("Result", "Scheduled:blue|Pass:green|Pass with notes:yellow|Fail:red"), pct("Score"), count("NC count", "Non-conformances"),
    ], [
      { Inspection: "Line 1 weekly check (demo)", Area: "Assembly (demo)", Inspector: "Riley Chen", Date: "2026-11-23", Result: "Pass", Score: 0.96 },
      { Inspection: "Goods-in sampling (demo)", Area: "Warehouse (demo)", Inspector: "Morgan Diaz", Date: "2026-11-25", Result: "Fail", Score: 0.62 },
      { Inspection: "Packing accuracy audit (demo)", Area: "Dispatch (demo)", Inspector: "Riley Chen", Date: "2026-11-27", Result: "Pass with notes", Score: 0.88 },
      { Inspection: "Line 1 weekly check 2 (demo)", Area: "Assembly (demo)", Inspector: "Riley Chen", Date: "2026-12-07", Result: "Scheduled" },
    ], [{ name: "Calendar", type: "calendar", dateField: "Date" }, { name: "By result", type: "kanban", kanbanBy: "Result" }]),
    tbl("Non-conformances", [
      txt("Non-conformance"), link("Inspection", "Inspections", "Non-conformances"), link("Audit", "Audits", "Non-conformances"),
      sel("Severity", "Minor:yellow|Major:orange|Critical:red"), sel("Status", "Open:red|Investigating:orange|Action planned:blue|Closed:green"), date("Raised on"), long("Root cause"),
      count("Action count", "Corrective actions"), rollup("Actions done", "Corrective actions", "Done"),
    ], [
      { "Non-conformance": "NC-201 Supplier batch out of tolerance (demo)", Inspection: "Goods-in sampling (demo)", Severity: "Major", Status: "Investigating", "Raised on": "2026-11-25" },
      { "Non-conformance": "NC-202 Mislabelled cartons (demo)", Inspection: "Packing accuracy audit (demo)", Severity: "Minor", Status: "Action planned", "Raised on": "2026-11-27", "Root cause": "Label template not updated." },
      { "Non-conformance": "NC-198 Missing calibration record (demo)", Audit: "ISO internal audit Q4 (demo)", Severity: "Major", Status: "Closed", "Raised on": "2026-10-14", "Root cause": "Calibration log not centralised." },
    ], [{ name: "Board", type: "kanban", kanbanBy: "Status" }]),
    tbl("Corrective actions", [txt("Action"), link("Non-conformance", "Non-conformances", "Corrective actions"), txt("Owner"), date("Due date"), sel("Status", "Open:gray|In progress:blue|Verified:green"), tick("Done")], [
      { Action: "Quarantine batch and notify supplier (demo)", "Non-conformance": "NC-201 Supplier batch out of tolerance (demo)", Owner: "Morgan Diaz", "Due date": "2026-11-28", Status: "Verified", Done: true },
      { Action: "Supplier 8D report (demo)", "Non-conformance": "NC-201 Supplier batch out of tolerance (demo)", Owner: "Avery Stone", "Due date": "2026-12-12", Status: "In progress" },
      { Action: "Update label template (demo)", "Non-conformance": "NC-202 Mislabelled cartons (demo)", Owner: "Casey Brooks", "Due date": "2026-12-05", Status: "Open" },
      { Action: "Central calibration log (demo)", "Non-conformance": "NC-198 Missing calibration record (demo)", Owner: "Riley Chen", "Due date": "2026-10-31", Status: "Verified", Done: true },
    ], [{ name: "Due dates", type: "calendar", dateField: "Due date" }]),
    tbl("Audits", [txt("Audit"), sel("Type", "Internal|Supplier|Certification"), link("Area", "Areas", "Audits"), txt("Lead auditor"), date("Date"), sel("Status", "Planned:blue|In progress:yellow|Complete:green"), count("Findings", "Non-conformances")], [
      { Audit: "ISO internal audit Q4 (demo)", Type: "Internal", Area: "Assembly (demo)", "Lead auditor": "Sam Patel", Date: "2026-10-14", Status: "Complete" },
      { Audit: "Supplier audit — Acme (demo)", Type: "Supplier", Area: "Warehouse (demo)", "Lead auditor": "Avery Stone", Date: "2027-01-20", Status: "Planned" },
      { Audit: "Certification surveillance (demo)", Type: "Certification", Area: "Dispatch (demo)", "Lead auditor": "External", Date: "2027-02-18", Status: "Planned" },
    ], [{ name: "Calendar", type: "calendar", dateField: "Date" }]),
    tbl("Areas", [txt("Area"), txt("Owner"), sel("Risk level", "Low:green|Medium:yellow|High:red")], [
      { Area: "Assembly (demo)", Owner: "Riley Chen", "Risk level": "High" },
      { Area: "Warehouse (demo)", Owner: "Morgan Diaz", "Risk level": "Medium" },
      { Area: "Dispatch (demo)", Owner: "Casey Brooks", "Risk level": "Low" },
    ]),
  ],
};
const QMS_APP: AppSpec = {
  name: "Quality Management", description: "Inspections, non-conformances, corrective actions and audits.", home: "dashboard",
  pages: [
    { key: "dashboard", title: "Dashboard", heading: "Quality Management", subtitle: "Inspections, issues and actions · demo data", icon: "dashboard", components: [
      kpi("Open NCs", "layers", "Non-conformances", { filter: [isNot("Status", "Closed")] }),
      kpi("Critical / major open", "clock", "Non-conformances", { filter: [isNot("Status", "Closed"), isNot("Severity", "Minor")] }),
      kpi("Average inspection score", "gauge", "Inspections", { agg: "avg", field: "Score", format: "percent", filter: [isNot("Result", "Scheduled")] }),
      kpi("Actions outstanding", "check", "Corrective actions", { filter: [isNot("Status", "Verified")] }),
      chart("Inspection results", "Inspections", "donut", "Result", { w: 5 }),
      board("Non-conformances", "Non-conformances", "Status", ["Severity", "Raised on"], { w: 7, detail: "nc" }),
      grid("Actions due", "Corrective actions", ["Action", "Non-conformance", "Owner", "Due date", "Status"], { limit: 10, filter: [isNot("Status", "Verified")], sort: "Due date" }),
    ] },
    { key: "inspections", title: "Inspections", icon: "check", components: [
      form("Record inspection", "Inspections", ["Inspection", "Inspector", "Date", "Result", "Score"], ["Inspection", "Date", "Result"], { w: 4, submit: "Record", success: "Inspection recorded." }),
      grid("Inspections", "Inspections", ["Inspection", "Area", "Inspector", "Date", "Result", "Score", "NC count"], { w: 8, sort: "Date", dir: "desc" }),
      cal("Inspection calendar", "Inspections", "Date", ["Area", "Result"]),
    ] },
    { key: "ncs", title: "Non-conformances", icon: "file", components: [grid("Non-conformances", "Non-conformances", ["Non-conformance", "Severity", "Status", "Raised on", "Action count", "Actions done"], { detail: "nc" })] },
    { key: "actions", title: "Corrective actions", icon: "list", components: [board("Corrective actions", "Corrective actions", "Status", ["Owner", "Due date"])] },
    { key: "audits", title: "Audits", icon: "calendar", visibleTo: ["creator"], components: [
      grid("Audit programme", "Audits", ["Audit", "Type", "Area", "Lead auditor", "Date", "Status", "Findings"], { sort: "Date" }),
      cal("Audit calendar", "Audits", "Date", ["Type", "Status"]),
    ] },
    { key: "reports", title: "Reports", icon: "chart", visibleTo: ["commenter"], components: [
      chart("NCs by severity", "Non-conformances", "bar", "Severity"),
      chart("NCs raised by month", "Non-conformances", "line", "Raised on", { dateUnit: "month" }),
      chart("Average score by area", "Inspections", "bar", "Area", { agg: "avg", field: "Score", format: "percent", filter: [isNot("Result", "Scheduled")] }),
    ] },
    { key: "nc", title: "Non-conformance", kind: "detail", table: "Non-conformances", components: [
      setTo("Close", { Status: "Closed" }, "Close this non-conformance?", ["creator"]),
      record(8),
      form("Add corrective action", "Corrective actions", ["Action", "Owner", "Due date"], ["Action", "Owner"], { w: 4, rel: "Non-conformance", submit: "Add action", success: "Action added." }),
      grid("Corrective actions", "Corrective actions", ["Action", "Owner", "Due date", "Status"], { rel: "Non-conformance" }),
    ] },
  ],
  automations: [
    { key: "fail", name: "Inspection failed → raise non-conformance", enabled: true, trigger: { type: "record_updated", table: "Inspections", watch: ["Result"], filter: [is("Result", "Fail")] }, actions: [{ type: "create_record", table: "Non-conformances", link: "Inspection", values: { "Non-conformance": "Failure — {Inspection}", Severity: "Major", Status: "Open" } }] },
    { key: "critical", name: "Critical NC → escalate", trigger: { type: "record_created", table: "Non-conformances", filter: [is("Severity", "Critical")] }, actions: [{ type: "add_comment", body: "Critical non-conformance {Non-conformance} — quality lead to respond within 24 hours." }] },
    { key: "verified", name: "Action verified → tick Done", trigger: { type: "record_updated", table: "Corrective actions", watch: ["Status"], filter: [is("Status", "Verified")] }, actions: [{ type: "update_record", values: { Done: true } }] },
  ],
};

// ═════════ 10. Customer support ═════════
const SUP_BASE: BaseSpec = {
  name: "Customer Support", icon: "heart", color: "blue", description: DEMO, tables: [
    tbl("Tickets", [
      txt("Ticket"), link("Customer", "Customers", "Tickets"), link("SLA policy", "SLA policies", "Tickets"),
      sel("Priority", "Low:gray|Normal:blue|High:orange|Urgent:red"), sel("Status", "New:blue|Open:yellow|Pending:purple|Solved:green|Closed:gray"),
      sel("Channel", "Email|Phone|Chat|Portal"), txt("Assignee"), date("Opened on"), date("Due by"), num("First response hours"), stars("Satisfaction"),
      link("Articles", "Knowledge articles", "Tickets", false),
    ], [
      { Ticket: "Cannot sign in (demo)", Customer: "Northwind Traders (demo)", "SLA policy": "Enterprise (demo)", Priority: "Urgent", Status: "Open", Channel: "Phone", Assignee: "Jordan Lee", "Opened on": "2026-11-30", "Due by": "2026-12-01", "First response hours": 0.5, Articles: ["Resetting your password (demo)"] },
      { Ticket: "Invoice shows wrong VAT (demo)", Customer: "Contoso Retail (demo)", "SLA policy": "Professional (demo)", Priority: "High", Status: "Pending", Channel: "Email", Assignee: "Sam Patel", "Opened on": "2026-11-27", "Due by": "2026-12-02", "First response hours": 3 },
      { Ticket: "How do I export data? (demo)", Customer: "Tailspin Health (demo)", "SLA policy": "Starter (demo)", Priority: "Low", Status: "Solved", Channel: "Chat", Assignee: "Jordan Lee", "Opened on": "2026-11-20", "Due by": "2026-11-25", "First response hours": 6, Satisfaction: 5, Articles: ["Exporting your data (demo)"] },
      { Ticket: "Report not loading (demo)", Customer: "Northwind Traders (demo)", "SLA policy": "Enterprise (demo)", Priority: "High", Status: "New", Channel: "Portal", Assignee: "Riley Chen", "Opened on": "2026-12-01", "Due by": "2026-12-02" },
      { Ticket: "Add a new user (demo)", Customer: "Adventure Works (demo)", "SLA policy": "Professional (demo)", Priority: "Normal", Status: "Closed", Channel: "Email", Assignee: "Sam Patel", "Opened on": "2026-11-12", "Due by": "2026-11-15", "First response hours": 2, Satisfaction: 4 },
      { Ticket: "Billing date change (demo)", Customer: "Contoso Retail (demo)", "SLA policy": "Professional (demo)", Priority: "Normal", Status: "Open", Channel: "Email", Assignee: "Riley Chen", "Opened on": "2026-11-29", "Due by": "2026-12-04", "First response hours": 4 },
    ], [{ name: "Queue", type: "kanban", kanbanBy: "Status" }, { name: "Due dates", type: "calendar", dateField: "Due by" }]),
    tbl("Customers", [txt("Customer"), email(), sel("Plan", "Starter:gray|Professional:blue|Enterprise:purple"), txt("Account owner"), count("Ticket count", "Tickets")], [
      { Customer: "Northwind Traders (demo)", Email: "support@northwind.example.test", Plan: "Enterprise", "Account owner": "Avery Stone" },
      { Customer: "Contoso Retail (demo)", Email: "it@contoso.example.test", Plan: "Professional", "Account owner": "Jordan Lee" },
      { Customer: "Tailspin Health (demo)", Email: "admin@tailspin.example.test", Plan: "Starter", "Account owner": "Sam Patel" },
      { Customer: "Adventure Works (demo)", Email: "ops@adventure.example.test", Plan: "Professional", "Account owner": "Jordan Lee" },
    ]),
    tbl("SLA policies", [txt("Policy"), num("First response target hours"), num("Resolution target hours"), sel("Applies to", "Starter|Professional|Enterprise"), count("Ticket count", "Tickets")], [
      { Policy: "Starter (demo)", "First response target hours": 24, "Resolution target hours": 120, "Applies to": "Starter" },
      { Policy: "Professional (demo)", "First response target hours": 8, "Resolution target hours": 72, "Applies to": "Professional" },
      { Policy: "Enterprise (demo)", "First response target hours": 1, "Resolution target hours": 24, "Applies to": "Enterprise" },
    ]),
    tbl("Knowledge articles", [txt("Article"), sel("Category", "Getting started|Billing|Troubleshooting|Account"), sel("Status", "Draft:gray|Published:green|Archived:gray"), txt("Author"), num("Views"), pct("Helpful"), count("Linked tickets", "Tickets")], [
      { Article: "Resetting your password (demo)", Category: "Account", Status: "Published", Author: "Jordan Lee", Views: 1240, Helpful: 0.91 },
      { Article: "Exporting your data (demo)", Category: "Getting started", Status: "Published", Author: "Riley Chen", Views: 860, Helpful: 0.84 },
      { Article: "Understanding your invoice (demo)", Category: "Billing", Status: "Published", Author: "Sam Patel", Views: 430, Helpful: 0.77 },
      { Article: "Fixing slow reports (demo)", Category: "Troubleshooting", Status: "Draft", Author: "Riley Chen", Views: 0 },
    ], [{ name: "By status", type: "kanban", kanbanBy: "Status" }]),
  ],
};
const SUP_OPEN = [noneOf("Status", ["Solved", "Closed"])];
const SUP_APP: AppSpec = {
  name: "Customer Support", description: "Tickets, customers, SLA policies and a knowledge base.", home: "dashboard",
  pages: [
    { key: "dashboard", title: "Dashboard", heading: "Customer Support", subtitle: "Queue health and service levels · demo data", icon: "dashboard", components: [
      kpi("Open tickets", "layers", "Tickets", { filter: SUP_OPEN }),
      kpi("Urgent", "clock", "Tickets", { filter: [is("Priority", "Urgent"), ...SUP_OPEN] }),
      kpi("Avg. first response", "activity", "Tickets", { agg: "avg", field: "First response hours" }),
      kpi("Avg. satisfaction", "gauge", "Tickets", { agg: "avg", field: "Satisfaction" }),
      chart("Open tickets by priority", "Tickets", "bar", "Priority", { w: 5, filter: SUP_OPEN }),
      board("Ticket queue", "Tickets", "Status", ["Customer", "Priority", "Due by"], { w: 7, detail: "ticket", filter: [isNot("Status", "Closed")] }),
      grid("Due next", "Tickets", ["Ticket", "Customer", "Priority", "Assignee", "Due by"], { limit: 8, filter: SUP_OPEN, sort: "Due by", detail: "ticket" }),
    ] },
    { key: "tickets", title: "Tickets", icon: "message", components: [
      go("New ticket", "new-ticket"),
      grid("All tickets", "Tickets", ["Ticket", "Customer", "Priority", "Status", "Channel", "Assignee", "Opened on", "Due by"], { detail: "ticket", sort: "Opened on", dir: "desc" }),
    ] },
    { key: "customers", title: "Customers", icon: "users", components: [grid("Customers", "Customers", ["Customer", "Email", "Plan", "Account owner", "Ticket count"], { detail: "customer" })] },
    { key: "knowledge", title: "Knowledge base", icon: "file", components: [
      grid("Published articles", "Knowledge articles", ["Article", "Category", "Views", "Helpful", "Linked tickets"], { filter: [is("Status", "Published")] }),
      grid("Drafts", "Knowledge articles", ["Article", "Category", "Author"], { filter: [is("Status", "Draft")], vis: ["editor"] }),
      form("Draft an article", "Knowledge articles", ["Article", "Category", "Author"], ["Article"], { submit: "Save draft", success: "Draft saved." }),
    ] },
    { key: "sla", title: "SLA policies", icon: "settings", visibleTo: ["creator"], components: [grid("SLA policies", "SLA policies", ["Policy", "Applies to", "First response target hours", "Resolution target hours", "Ticket count"])] },
    { key: "reports", title: "Reports", icon: "chart", visibleTo: ["commenter"], components: [
      chart("Tickets by channel", "Tickets", "donut", "Channel"),
      chart("Tickets opened per week", "Tickets", "line", "Opened on", { dateUnit: "week" }),
      chart("Avg. satisfaction by assignee", "Tickets", "bar", "Assignee", { agg: "avg", field: "Satisfaction" }),
      chart("Articles by category", "Knowledge articles", "bar", "Category", { agg: "sum", field: "Views" }),
    ] },
    { key: "ticket", title: "Ticket", kind: "detail", table: "Tickets", components: [
      setTo("Mark solved", { Status: "Solved" }, "Mark this ticket as solved?"),
      setTo("Escalate to urgent", { Priority: "Urgent" }, "Escalate this ticket?"),
      record(),
    ] },
    { key: "customer", title: "Customer", kind: "detail", table: "Customers", components: [
      record(),
      grid("Tickets", "Tickets", ["Ticket", "Priority", "Status", "Opened on"], { rel: "Customer", detail: "ticket" }),
      form("Log a ticket", "Tickets", ["Ticket", "Priority", "Channel", "Assignee", "Opened on", "Due by"], ["Ticket", "Priority"], { rel: "Customer", submit: "Log ticket", success: "Ticket logged." }),
    ] },
    { key: "new-ticket", title: "New ticket", hidden: true, visibleTo: ["editor"], components: [form("Log a ticket", "Tickets", ["Ticket", "Priority", "Status", "Channel", "Assignee", "Opened on", "Due by"], ["Ticket", "Priority"], { submit: "Log ticket", success: "Ticket logged." })] },
  ],
  automations: [
    { key: "urgent", name: "Urgent ticket → open and alert", enabled: true, trigger: { type: "record_created", table: "Tickets", filter: [is("Priority", "Urgent")] }, actions: [{ type: "update_record", values: { Status: "Open" } }, { type: "add_comment", body: "Urgent ticket {Ticket} — respond within the SLA first-response target." }] },
    { key: "solved", name: "Ticket solved → satisfaction reminder", trigger: { type: "record_updated", table: "Tickets", watch: ["Status"], filter: [is("Status", "Solved")] }, actions: [{ type: "add_comment", body: "{Ticket} solved — record the customer's satisfaction score." }] },
  ],
};

// ═════════ 11. Expense approvals ═════════
const EXP_BASE: BaseSpec = {
  name: "Expense Approvals", icon: "trending", color: "green", description: DEMO, tables: [
    tbl("Expense claims", [
      txt("Claim"), txt("Claimant"), email(), link("Cost centre", "Cost centres", "Claims"), link("Approver", "Approvers", "Claims"),
      date("Submitted on"), sel("Status", "Draft:gray|Submitted:blue|Approved:green|Rejected:red|Paid:purple"), long("Purpose"),
      rollup("Total", "Line items", "Amount"), count("Item count", "Line items"),
    ], [
      { Claim: "EXP-501 Client visit Leeds (demo)", Claimant: "Jordan Lee", Email: "jordan@example.test", "Cost centre": "Sales (demo)", Approver: "Avery Stone (demo)", "Submitted on": "2026-11-26", Status: "Submitted", Purpose: "Quarterly review with a customer." },
      { Claim: "EXP-502 Conference (demo)", Claimant: "Taylor Okafor", Email: "taylor@example.test", "Cost centre": "Engineering (demo)", Approver: "Sam Patel (demo)", "Submitted on": "2026-11-18", Status: "Approved", Purpose: "Industry conference." },
      { Claim: "EXP-503 Office supplies (demo)", Claimant: "Morgan Diaz", Email: "morgan@example.test", "Cost centre": "Operations (demo)", Approver: "Avery Stone (demo)", "Submitted on": "2026-11-10", Status: "Paid", Purpose: "Stationery restock." },
      { Claim: "EXP-504 Team lunch (demo)", Claimant: "Casey Brooks", Email: "casey@example.test", "Cost centre": "Operations (demo)", Approver: "Avery Stone (demo)", Status: "Draft", Purpose: "Project celebration." },
      { Claim: "EXP-505 Software trial (demo)", Claimant: "Jamie Novak", Email: "jamie@example.test", "Cost centre": "Engineering (demo)", Approver: "Sam Patel (demo)", "Submitted on": "2026-11-22", Status: "Rejected", Purpose: "Unapproved tool." },
    ], [{ name: "Approval board", type: "kanban", kanbanBy: "Status" }, { name: "Submitted", type: "calendar", dateField: "Submitted on" }]),
    tbl("Line items", [txt("Item"), link("Claim", "Expense claims", "Line items"), sel("Category", "Travel|Meals|Accommodation|Supplies|Software"), date("Date"), money("Amount", 2), tick("Receipt attached"), txt("Notes")], [
      { Item: "Train tickets (demo)", Claim: "EXP-501 Client visit Leeds (demo)", Category: "Travel", Date: "2026-11-24", Amount: 86.4, "Receipt attached": true },
      { Item: "Hotel one night (demo)", Claim: "EXP-501 Client visit Leeds (demo)", Category: "Accommodation", Date: "2026-11-24", Amount: 112, "Receipt attached": true },
      { Item: "Dinner (demo)", Claim: "EXP-501 Client visit Leeds (demo)", Category: "Meals", Date: "2026-11-24", Amount: 28.5, "Receipt attached": false },
      { Item: "Conference pass (demo)", Claim: "EXP-502 Conference (demo)", Category: "Travel", Date: "2026-11-14", Amount: 450, "Receipt attached": true },
      { Item: "Notebooks and pens (demo)", Claim: "EXP-503 Office supplies (demo)", Category: "Supplies", Date: "2026-11-08", Amount: 64.2, "Receipt attached": true },
      { Item: "Lunch for six (demo)", Claim: "EXP-504 Team lunch (demo)", Category: "Meals", Date: "2026-11-28", Amount: 96, "Receipt attached": true },
      { Item: "Monthly licence (demo)", Claim: "EXP-505 Software trial (demo)", Category: "Software", Date: "2026-11-20", Amount: 39, "Receipt attached": true },
    ]),
    tbl("Cost centres", [txt("Cost centre"), txt("Code"), money("Budget"), txt("Owner"), rollup("Claimed", "Claims", "Total"), formula("Remaining", "{Budget} - {Claimed}")], [
      { "Cost centre": "Sales (demo)", Code: "CC-100", Budget: 5000, Owner: "Avery Stone" },
      { "Cost centre": "Engineering (demo)", Code: "CC-200", Budget: 8000, Owner: "Sam Patel" },
      { "Cost centre": "Operations (demo)", Code: "CC-300", Budget: 3000, Owner: "Avery Stone" },
    ]),
    tbl("Approvers", [txt("Approver"), email(), money("Approval limit"), sel("Department", "Sales|Engineering|Operations|Finance"), count("Claims assigned", "Claims")], [
      { Approver: "Avery Stone (demo)", Email: "avery@example.test", "Approval limit": 2000, Department: "Operations" },
      { Approver: "Sam Patel (demo)", Email: "sam@example.test", "Approval limit": 1500, Department: "Engineering" },
    ]),
  ],
};
const EXP_APP: AppSpec = {
  name: "Expense Approvals", description: "Expense claims with line items, cost-centre budgets and approver sign-off.", home: "dashboard",
  pages: [
    { key: "dashboard", title: "Dashboard", heading: "Expense Approvals", subtitle: "Claims awaiting decision and budget use · demo data", icon: "dashboard", components: [
      kpi("Awaiting approval", "clock", "Expense claims", { filter: [is("Status", "Submitted")] }),
      kpi("Value awaiting", "money", "Expense claims", { agg: "sum", field: "Total", format: "currency", filter: [is("Status", "Submitted")] }),
      kpi("Approved to pay", "check", "Expense claims", { agg: "sum", field: "Total", format: "currency", filter: [is("Status", "Approved")] }),
      kpi("Budget remaining", "gauge", "Cost centres", { agg: "sum", field: "Remaining", format: "currency" }),
      chart("Spend by category", "Line items", "donut", "Category", { agg: "sum", field: "Amount", format: "currency", w: 5 }),
      board("Claims", "Expense claims", "Status", ["Claimant", "Total"], { w: 7, detail: "claim" }),
    ] },
    { key: "claims", title: "Claims", icon: "receipt", components: [
      go("New claim", "new-claim"),
      grid("All claims", "Expense claims", ["Claim", "Claimant", "Cost centre", "Approver", "Submitted on", "Status", "Total"], { detail: "claim", sort: "Submitted on", dir: "desc" }),
    ] },
    { key: "approvals", title: "Approvals", icon: "check", visibleTo: ["creator"], components: [
      intro("Approvers see claims waiting for their decision. Claimants (editors) cannot open this page or approve their own claims here."),
      grid("Waiting for decision", "Expense claims", ["Claim", "Claimant", "Cost centre", "Total", "Submitted on"], { filter: [is("Status", "Submitted")], detail: "claim" }),
    ] },
    { key: "cost-centres", title: "Cost centres", icon: "folder", components: [grid("Cost centres", "Cost centres", ["Cost centre", "Code", "Owner", "Budget", "Claimed", "Remaining"])] },
    { key: "approvers", title: "Approvers", icon: "users", visibleTo: ["creator"], components: [grid("Approvers", "Approvers", ["Approver", "Email", "Department", "Approval limit", "Claims assigned"])] },
    { key: "reports", title: "Reports", icon: "chart", visibleTo: ["commenter"], components: [
      chart("Claims by status", "Expense claims", "bar", "Status", { agg: "sum", field: "Total", format: "currency" }),
      chart("Spend by month", "Line items", "line", "Date", { agg: "sum", field: "Amount", format: "currency", dateUnit: "month" }),
      chart("Claimed by cost centre", "Expense claims", "bar", "Cost centre", { agg: "sum", field: "Total", format: "currency" }),
    ] },
    { key: "claim", title: "Claim", kind: "detail", table: "Expense claims", components: [
      setTo("Submit", { Status: "Submitted" }, "Submit this claim for approval?"),
      setTo("Approve", { Status: "Approved" }, "Approve this claim?", ["creator"]),
      setTo("Reject", { Status: "Rejected" }, "Reject this claim?", ["creator"]),
      record(8),
      form("Add line item", "Line items", ["Item", "Category", "Date", "Amount", "Receipt attached"], ["Item", "Amount"], { w: 4, rel: "Claim", submit: "Add item", success: "Line item added." }),
      grid("Line items", "Line items", ["Item", "Category", "Date", "Amount", "Receipt attached"], { rel: "Claim" }),
    ] },
    { key: "new-claim", title: "New claim", hidden: true, visibleTo: ["editor"], components: [form("Start a claim", "Expense claims", ["Claim", "Claimant", "Email", "Purpose"], ["Claim", "Claimant"], { submit: "Create draft", success: "Draft claim created — add line items next." })] },
  ],
  automations: [
    { key: "submitted", name: "Claim submitted → notify approver", enabled: true, trigger: { type: "record_updated", table: "Expense claims", watch: ["Status"], filter: [is("Status", "Submitted")] }, actions: [{ type: "add_comment", body: "{Claim} submitted by {Claimant} for {Total} — waiting for {Approver}." }] },
    { key: "rejected", name: "Claim rejected → note to claimant", trigger: { type: "record_updated", table: "Expense claims", watch: ["Status"], filter: [is("Status", "Rejected")] }, actions: [{ type: "add_comment", body: "{Claim} was rejected — see comments for the reason." }] },
  ],
};

// ───────── Registry ─────────
const sys = (name: string, description: string, base: BaseSpec, app: AppSpec): SystemTemplate =>
  ({ name, description, category: "Systems", icon: base.icon ?? "grid", color: base.color ?? "blue", base: () => structuredClone(base), app });

export const SYSTEM_TEMPLATES: Record<string, SystemTemplate> = {
  crm: sys("CRM", "Accounts, contacts, opportunities and activities — pipeline dashboard, account and opportunity pages, reports and a won-deal automation.", CRM_BASE, CRM_APP),
  "project-management": sys("Project Management", "Projects, milestones, tasks, time entries and team capacity with boards, calendars and progress roll-ups.", PM_BASE, PM_APP),
  inventory: sys("Inventory", "Products, stock levels by location, stock movements and suppliers with reorder status and stock value.", INV_BASE, INV_APP),
  procurement: sys("Procurement", "Purchase requests → approvals → purchase orders → receipts, with supplier spend and approver-only screens.", PROC_BASE, PROC_APP),
  recruitment: sys("Recruitment", "Roles, candidates, applications, interviews and offers with a hiring pipeline and interview calendar.", REC_BASE, REC_APP),
  "employee-onboarding": sys("Employee Onboarding", "New hires, onboarding checklists, equipment, managers and buddies with progress tracking.", ONB_BASE, ONB_APP),
  "asset-management": sys("Asset Management", "Asset register, assignments, maintenance and locations with total cost of ownership.", ASSET_BASE, ASSET_APP),
  "field-operations": sys("Field Operations", "Work orders, dispatch board, technicians, sites and visit logs with emergency alerts.", FIELD_BASE, FIELD_APP),
  "quality-management": sys("Quality Management", "Inspections, non-conformances, corrective actions and audits with failure-to-NC automation.", QMS_BASE, QMS_APP),
  "customer-support": sys("Customer Support", "Tickets, customers, SLA policies and a knowledge base with queue and satisfaction reporting.", SUP_BASE, SUP_APP),
  "expense-approvals": sys("Expense Approvals", "Expense claims with line items, cost-centre budgets and approver sign-off.", EXP_BASE, EXP_APP),
};
