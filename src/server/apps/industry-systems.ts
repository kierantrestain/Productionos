/**
 * Industry acceptance systems — Construction, Manufacturing and Recruitment agency. Each is a working
 * operational system (relational base, app, forms, workflows, dashboards) built only from platform features.
 * The template installs the base and app through the normal architect path; `after` then configures the parts
 * a name-based spec can't express (conditional counts, published choice views, relational public forms with
 * line items / nested creation, and automations with human approval steps) through the same services a
 * builder would use.
 *
 * ALL SAMPLE DATA IS FICTIONAL DEMO DATA ("(demo)" names, example.test emails).
 */
import type { Ctx } from "../auth/context";
import type { BaseSpec, SpecField, SpecTable } from "../platform/spec";
import type { AppSpec, NPage } from "./templates";

type NComp = NPage["components"][number];
const txt = (name: string): SpecField => ({ name, type: "singleLineText" });
const long = (name: string): SpecField => ({ name, type: "longText" });
const num = (name: string): SpecField => ({ name, type: "number" });
const money = (name: string, precision = 2): SpecField => ({ name, type: "currency", options: { precision } });
const date = (name: string): SpecField => ({ name, type: "date" });
const email = (name = "Email"): SpecField => ({ name, type: "email" });
const phone = (name = "Phone"): SpecField => ({ name, type: "phone" });
const file = (name: string): SpecField => ({ name, type: "attachment" });
const stars = (name: string): SpecField => ({ name, type: "rating", options: { max: 5 } });
const sel = (name: string, spec: string): SpecField => ({ name, type: "singleSelect", choices: spec.split("|").map((x) => { const [n, c] = x.split(":"); return c ? { name: n, color: c } : n; }) });
const link = (name: string, linkTo: string, inverseName: string, singleRecord = true): SpecField => ({ name, type: "link", linkTo, inverseName, singleRecord });
const rollup = (name: string, via: string, target: string, fn = "sum"): SpecField => ({ name, type: "rollup", via, target, fn });
const count = (name: string, via: string): SpecField => ({ name, type: "count", via });
const formula = (name: string, f: string): SpecField => ({ name, type: "formula", formula: f });
const tbl = (name: string, fields: SpecField[], records: Record<string, unknown>[] = [], views: SpecTable["views"] = []): SpecTable => ({ name, fields, records, views });
const kpi = (title: string, icon: string, table: string, o: { agg?: "count" | "sum"; field?: string; format?: "currency"; filter?: { field: string; op: string; value?: unknown }[] } = {}): NComp => ({ type: "kpi", w: 3, props: { title, icon, agg: o.agg ?? "count", field: o.field, format: o.format, data: { table, filter: o.filter } } });
const chart = (title: string, table: string, kind: "bar" | "donut" | "line", group: string, o: { agg?: "count" | "sum"; field?: string; format?: "currency" } = {}): NComp => ({ type: "chart", w: 6, props: { title, subtitle: "Demo data", chart: kind, agg: o.agg ?? "count", field: o.field, group, format: o.format, data: { table } } });
const grid = (title: string, table: string, fields: string[], o: { detail?: string; rel?: string } = {}): NComp => ({ type: "table", w: 12, props: { title, fields, limit: 100, detail: o.detail, showSearch: true, data: { table, rel: o.rel } } });
const board = (title: string, table: string, group: string, fields: string[], detail?: string): NComp => ({ type: "kanban", w: 12, props: { title, group, fields, allowMove: true, detail, data: { table } } });
const cal = (title: string, table: string, dateField: string, fields: string[]): NComp => ({ type: "calendar", w: 12, props: { title, date_field: dateField, fields, data: { table } } });
const record = (): NComp => ({ type: "record", w: 12, props: { allowEdit: true, showRelated: true, showComments: true } });

// ───────── Construction ─────────
const CONSTRUCTION_BASE: BaseSpec = { name: "Construction (demo)", description: "Fictional demo data: projects, sites, subcontractors, inspections and defects.", icon: "building", color: "orange", tables: [
  tbl("Projects", [txt("Project"), txt("Client"), sel("Status", "Planning:gray|Active:blue|Snagging:orange|Complete:green"), date("Start"), date("Handover"), money("Budget"), count("Sites", "Sites")], [
    { Project: "Riverside Apartments (demo)", Client: "Harbour Homes (demo)", Status: "Active", Start: "2026-09-01", Handover: "2027-06-30", Budget: 4200000 },
    { Project: "Northgate School Extension (demo)", Client: "Northgate Trust (demo)", Status: "Snagging", Start: "2026-03-01", Handover: "2026-12-20", Budget: 1800000 },
  ]),
  tbl("Sites", [txt("Site"), long("Address"), link("Project", "Projects", "Sites"), txt("Site manager"), count("Inspections", "Inspections"), count("All defects", "Defects")], [
    { Site: "Riverside Block A (demo)", Address: "1 River Way, Demo Town", Project: "Riverside Apartments (demo)", "Site manager": "Sam Carter" },
    { Site: "Riverside Block B (demo)", Address: "3 River Way, Demo Town", Project: "Riverside Apartments (demo)", "Site manager": "Sam Carter" },
    { Site: "Northgate East Wing (demo)", Address: "Northgate Road, Demo City", Project: "Northgate School Extension (demo)", "Site manager": "Priya Shah" },
  ]),
  tbl("Subcontractors", [txt("Company"), sel("Trade", "Groundworks|Electrical|Plumbing|Roofing|Joinery|Decorating"), email(), phone(), stars("Rating"), count("Defects assigned", "Defects")], [
    { Company: "Sparks Electrical (demo)", Trade: "Electrical", Email: "office@sparks.example.test", Rating: 4 },
    { Company: "Tidy Plumbing (demo)", Trade: "Plumbing", Email: "jobs@tidyplumbing.example.test", Rating: 3 },
    { Company: "TopRoof (demo)", Trade: "Roofing", Email: "hello@toproof.example.test", Rating: 5 },
  ]),
  tbl("Inspections", [txt("Inspection"), link("Site", "Sites", "Inspections"), txt("Inspector"), date("Date"), sel("Result", "Pending:gray|Pass:green|Fail:red"), long("Notes"), count("Defects found", "Defects")], [
    { Inspection: "Block A first fix (demo)", Site: "Riverside Block A (demo)", Inspector: "Alex Morgan", Date: "2026-11-20", Result: "Fail", Notes: "Two electrical issues." },
    { Inspection: "East Wing handover (demo)", Site: "Northgate East Wing (demo)", Inspector: "Alex Morgan", Date: "2026-11-25", Result: "Pass" },
  ]),
  tbl("Defects", [txt("Defect"), link("Inspection", "Inspections", "Defects"), link("Site", "Sites", "Defects"), link("Subcontractor", "Subcontractors", "Defects"), sel("Severity", "Low:gray|Medium:yellow|High:orange|Critical:red"), sel("Status", "Open:red|In progress:yellow|Fixed:blue|Verified:green"), date("Due"), file("Evidence")], [
    { Defect: "Exposed cable in stairwell (demo)", Inspection: "Block A first fix (demo)", Site: "Riverside Block A (demo)", Subcontractor: "Sparks Electrical (demo)", Severity: "High", Status: "Open", Due: "2026-12-05" },
    { Defect: "Missing socket cover (demo)", Inspection: "Block A first fix (demo)", Site: "Riverside Block A (demo)", Subcontractor: "Sparks Electrical (demo)", Severity: "Low", Status: "In progress", Due: "2026-12-10" },
    { Defect: "Leak under sink (demo)", Site: "Northgate East Wing (demo)", Subcontractor: "Tidy Plumbing (demo)", Severity: "Medium", Status: "Fixed", Due: "2026-11-30" },
  ]),
] };
const CONSTRUCTION_APP: AppSpec = { name: "Construction Ops", description: "Projects, sites, inspections and defects with evidence and subcontractor accountability.", home: "dashboard", pages: [
  { key: "dashboard", title: "Dashboard", heading: "Construction", subtitle: "Sites, inspections and defects · demo data", icon: "dashboard", components: [
    kpi("Open defects", "alert", "Defects", { filter: [{ field: "Status", op: "isAnyOf", value: ["Open", "In progress"] }] }),
    kpi("Critical", "alert", "Defects", { filter: [{ field: "Severity", op: "is", value: "Critical" }] }),
    kpi("Inspections", "check", "Inspections"), kpi("Active projects", "folder", "Projects", { filter: [{ field: "Status", op: "is", value: "Active" }] }),
    chart("Defects by severity", "Defects", "donut", "Severity"), chart("Defects by status", "Defects", "bar", "Status"),
  ] },
  { key: "defects", title: "Defects", icon: "alert", components: [board("Defect board", "Defects", "Status", ["Site", "Subcontractor", "Severity", "Due"], "defect")] },
  { key: "inspections", title: "Inspections", icon: "calendar", components: [cal("Inspection calendar", "Inspections", "Date", ["Site", "Result"]), grid("Inspections", "Inspections", ["Inspection", "Site", "Inspector", "Date", "Result", "Defects found"])] },
  { key: "sites", title: "Sites", icon: "map", components: [grid("Sites", "Sites", ["Site", "Project", "Site manager", "Inspections", "All defects"], { detail: "site" })] },
  { key: "subcontractors", title: "Subcontractors", icon: "users", components: [grid("Subcontractors", "Subcontractors", ["Company", "Trade", "Rating", "Defects assigned"])] },
  { key: "site", title: "Site", kind: "detail", table: "Sites", components: [record(), grid("Defects at this site", "Defects", ["Defect", "Severity", "Status", "Subcontractor", "Due"], { rel: "Site" })] },
  { key: "defect", title: "Defect", kind: "detail", table: "Defects", components: [record()] },
] };

// ───────── Manufacturing ─────────
const MANUFACTURING_BASE: BaseSpec = { name: "Manufacturing (demo)", description: "Fictional demo data: suppliers, products, purchase orders, line items and quality inspections.", icon: "factory", color: "blue", tables: [
  tbl("Suppliers", [txt("Supplier"), txt("Country"), email(), stars("Rating")], [
    { Supplier: "Steelworks Ltd (demo)", Country: "UK", Email: "orders@steelworks.example.test", Rating: 4 },
    { Supplier: "Polymer Co (demo)", Country: "DE", Email: "sales@polymer.example.test", Rating: 3 },
  ]),
  tbl("Products", [txt("Product"), txt("SKU"), link("Supplier", "Suppliers", "Products"), money("Unit cost"), num("Stock"), num("Reorder level"), formula("Needs reorder", 'IF({Stock} <= {Reorder level}, "Reorder", "OK")')], [
    { Product: "Steel bracket (demo)", SKU: "BR-100", Supplier: "Steelworks Ltd (demo)", "Unit cost": 4, Stock: 120, "Reorder level": 200 },
    { Product: "Steel plate (demo)", SKU: "PL-200", Supplier: "Steelworks Ltd (demo)", "Unit cost": 18, Stock: 600, "Reorder level": 150 },
    { Product: "Nylon washer (demo)", SKU: "WA-010", Supplier: "Polymer Co (demo)", "Unit cost": 0.2, Stock: 5000, "Reorder level": 2000 },
  ]),
  tbl("Purchase orders", [txt("PO"), link("Supplier", "Suppliers", "Purchase orders"), sel("Status", "Draft:gray|Submitted:yellow|Approved:blue|Received:green|Rejected:red"), date("Order date"), date("Expected"), long("Notes")], [
    { PO: "PO-1001 (demo)", Supplier: "Steelworks Ltd (demo)", Status: "Approved", "Order date": "2026-11-10", Expected: "2026-11-24" },
    { PO: "PO-1002 (demo)", Supplier: "Polymer Co (demo)", Status: "Received", "Order date": "2026-11-01", Expected: "2026-11-12" },
  ]),
  tbl("PO lines", [txt("Line"), link("Purchase order", "Purchase orders", "Lines"), link("Product", "Products", "PO lines"), num("Qty"), money("Unit price"), formula("Line total", "{Qty} * {Unit price}")], [
    { Line: "Brackets (demo)", "Purchase order": "PO-1001 (demo)", Product: "Steel bracket (demo)", Qty: 500, "Unit price": 4 },
    { Line: "Plates (demo)", "Purchase order": "PO-1001 (demo)", Product: "Steel plate (demo)", Qty: 50, "Unit price": 18 },
    { Line: "Washers (demo)", "Purchase order": "PO-1002 (demo)", Product: "Nylon washer (demo)", Qty: 10000, "Unit price": 0.2 },
  ]),
  tbl("Quality inspections", [txt("Inspection"), link("Product", "Products", "Inspections"), link("Purchase order", "Purchase orders", "Inspections"), sel("Result", "Pass:green|Fail:red"), num("Defects found"), date("Date")], [
    { Inspection: "Incoming washers (demo)", Product: "Nylon washer (demo)", "Purchase order": "PO-1002 (demo)", Result: "Fail", "Defects found": 37, Date: "2026-11-13" },
    { Inspection: "Incoming plates (demo)", Product: "Steel plate (demo)", "Purchase order": "PO-1001 (demo)", Result: "Pass", "Defects found": 0, Date: "2026-11-25" },
  ]),
] };
// Totals added after base creation (rollups over formulas in the same spec are ordered by the installer).
MANUFACTURING_BASE.tables[2].fields.push(rollup("Total", "Lines", "Line total"), count("Line count", "Lines"));
MANUFACTURING_BASE.tables[0].fields.push(rollup("Spend", "Purchase orders", "Total"), count("Orders", "Purchase orders"));
const MANUFACTURING_APP: AppSpec = { name: "Manufacturing Ops", description: "Suppliers, products, purchase orders with line items, inventory and quality inspections.", home: "dashboard", pages: [
  { key: "dashboard", title: "Dashboard", heading: "Manufacturing", subtitle: "Purchasing, stock and quality · demo data", icon: "dashboard", components: [
    kpi("Open orders", "file", "Purchase orders", { filter: [{ field: "Status", op: "isAnyOf", value: ["Draft", "Submitted", "Approved"] }] }),
    kpi("Supplier spend", "pound", "Suppliers", { agg: "sum", field: "Spend", format: "currency" }),
    kpi("Products to reorder", "alert", "Products", { filter: [{ field: "Needs reorder", op: "is", value: "Reorder" }] }),
    kpi("Failed inspections", "alert", "Quality inspections", { filter: [{ field: "Result", op: "is", value: "Fail" }] }),
    chart("Spend by supplier", "Suppliers", "bar", "Supplier", { agg: "sum", field: "Spend", format: "currency" }), chart("Orders by status", "Purchase orders", "donut", "Status"),
  ] },
  { key: "orders", title: "Purchase orders", icon: "file", components: [board("Order board", "Purchase orders", "Status", ["Supplier", "Total", "Expected"], "order")] },
  { key: "products", title: "Inventory", icon: "box", components: [grid("Products", "Products", ["Product", "SKU", "Supplier", "Stock", "Reorder level", "Needs reorder"])] },
  { key: "quality", title: "Quality", icon: "check", components: [grid("Inspections", "Quality inspections", ["Inspection", "Product", "Purchase order", "Result", "Defects found", "Date"])] },
  { key: "suppliers", title: "Suppliers", icon: "users", components: [grid("Suppliers", "Suppliers", ["Supplier", "Country", "Rating", "Orders", "Spend"])] },
  { key: "order", title: "Purchase order", kind: "detail", table: "Purchase orders", components: [record(), grid("Lines", "PO lines", ["Line", "Product", "Qty", "Unit price", "Line total"], { rel: "Purchase order" })] },
] };

// ───────── Recruitment agency ─────────
const RECRUITMENT_BASE: BaseSpec = { name: "Recruitment agency (demo)", description: "Fictional demo data: employers, vacancies, candidates, applications, interviews and placements.", icon: "users", color: "purple", tables: [
  tbl("Employers", [txt("Employer"), sel("Industry", "Technology|Healthcare|Finance|Retail|Construction"), email(), txt("Contact")], [
    { Employer: "BrightTech (demo)", Industry: "Technology", Email: "talent@brighttech.example.test", Contact: "Dana Hughes" },
    { Employer: "CareWell Clinics (demo)", Industry: "Healthcare", Email: "hr@carewell.example.test", Contact: "Leo Grant" },
  ]),
  tbl("Vacancies", [txt("Vacancy"), link("Employer", "Employers", "Vacancies"), sel("Status", "Open:green|On hold:gray|Filled:blue|Closed:gray"), money("Salary"), txt("Location"), num("Fee %")], [
    { Vacancy: "Backend Developer (demo)", Employer: "BrightTech (demo)", Status: "Open", Salary: 65000, Location: "Remote", "Fee %": 18 },
    { Vacancy: "Practice Nurse (demo)", Employer: "CareWell Clinics (demo)", Status: "Open", Salary: 38000, Location: "Demo City", "Fee %": 15 },
    { Vacancy: "Data Analyst (demo)", Employer: "BrightTech (demo)", Status: "Filled", Salary: 52000, Location: "Demo Town", "Fee %": 18 },
  ]),
  tbl("Candidates", [txt("Name"), email(), phone(), long("Skills"), file("CV")], [
    { Name: "Jamie Fox (demo)", Email: "jamie@example.test", Skills: "TypeScript, PostgreSQL" },
    { Name: "Morgan Reed (demo)", Email: "morgan@example.test", Skills: "Nursing, triage" },
    { Name: "Riley Park (demo)", Email: "riley@example.test", Skills: "SQL, dashboards" },
  ]),
  tbl("Applications", [txt("Application"), link("Candidate", "Candidates", "Applications"), link("Vacancy", "Vacancies", "Applications"), sel("Stage", "Applied:gray|Screening:yellow|Interview:blue|Offer:orange|Placed:green|Rejected:red"), long("Cover note")], [
    { Application: "Jamie → Backend (demo)", Candidate: "Jamie Fox (demo)", Vacancy: "Backend Developer (demo)", Stage: "Interview" },
    { Application: "Morgan → Nurse (demo)", Candidate: "Morgan Reed (demo)", Vacancy: "Practice Nurse (demo)", Stage: "Screening" },
    { Application: "Riley → Analyst (demo)", Candidate: "Riley Park (demo)", Vacancy: "Data Analyst (demo)", Stage: "Placed" },
  ]),
  tbl("Interviews", [txt("Interview"), link("Application", "Applications", "Interviews"), date("Date"), txt("Interviewer"), sel("Outcome", "Scheduled:gray|Passed:green|Failed:red")], [
    { Interview: "Jamie technical (demo)", Application: "Jamie → Backend (demo)", Date: "2026-12-08", Interviewer: "Dana Hughes", Outcome: "Scheduled" },
  ]),
  tbl("Placements", [txt("Placement"), link("Application", "Applications", "Placement"), date("Start date"), money("Fee")], [
    { Placement: "Riley at BrightTech (demo)", Application: "Riley → Analyst (demo)", "Start date": "2026-11-03", Fee: 9360 },
  ]),
] };
RECRUITMENT_BASE.tables[1].fields.push(count("Applications count", "Applications"));
const RECRUITMENT_APP: AppSpec = { name: "Recruitment Desk", description: "Employers, vacancies, candidates, applications, interviews and placements.", home: "dashboard", pages: [
  { key: "dashboard", title: "Dashboard", heading: "Recruitment", subtitle: "Pipeline and placements · demo data", icon: "dashboard", components: [
    kpi("Open vacancies", "briefcase", "Vacancies", { filter: [{ field: "Status", op: "is", value: "Open" }] }),
    kpi("Active applications", "users", "Applications", { filter: [{ field: "Stage", op: "isAnyOf", value: ["Applied", "Screening", "Interview", "Offer"] }] }),
    kpi("Placements", "check", "Placements"), kpi("Fees", "pound", "Placements", { agg: "sum", field: "Fee", format: "currency" }),
    chart("Applications by stage", "Applications", "bar", "Stage"), chart("Vacancies by status", "Vacancies", "donut", "Status"),
  ] },
  { key: "pipeline", title: "Pipeline", icon: "funnel", components: [board("Applications", "Applications", "Stage", ["Candidate", "Vacancy"], "application")] },
  { key: "vacancies", title: "Vacancies", icon: "briefcase", components: [grid("Vacancies", "Vacancies", ["Vacancy", "Employer", "Status", "Salary", "Location", "Applications count"], { detail: "vacancy" })] },
  { key: "candidates", title: "Candidates", icon: "users", components: [grid("Candidates", "Candidates", ["Name", "Email", "Skills"])] },
  { key: "interviews", title: "Interviews", icon: "calendar", components: [cal("Interview calendar", "Interviews", "Date", ["Application", "Outcome"])] },
  { key: "vacancy", title: "Vacancy", kind: "detail", table: "Vacancies", components: [record(), grid("Applicants", "Applications", ["Application", "Candidate", "Stage"], { rel: "Vacancy" })] },
  { key: "application", title: "Application", kind: "detail", table: "Applications", components: [record()] },
] };

// ───────── Post-install configuration (conditional counts, published views, relational forms, approvals) ─────────
async function configure(ctx: Ctx, baseId: string, plan: (h: Helpers) => Promise<void>) {
  const S = await import("../platform/schema");
  const st = await S.loadBaseStructure(ctx, baseId);
  const T = (n: string) => st.tables.find((t) => t.name === n)!.id;
  const F = (t: string, n: string) => st.fields.find((f) => f.tableId === T(t) && f.name === n)!.id;
  const choice = (t: string, n: string, c: string) => st.fields.find((f) => f.id === F(t, n))!.options.choices!.find((x) => x.name === c)!.id;
  const view = async (table: string, name: string, conditions: { fieldId: string; op: string; value?: unknown }[] = []) => {
    const v = await S.createView(ctx, T(table), { name, type: "grid" });
    if (conditions.length) await S.updateViewConfig(ctx, v.id, { filters: { conjunction: "and", conditions } } as never);
    return v.id;
  };
  const form = async (table: string, name: string, cfg: Record<string, unknown>) => {
    const v = await S.createView(ctx, T(table), { name, type: "form" });
    await S.updateViewConfig(ctx, v.id, { form: cfg } as never);
    const { publishForm } = await import("../platform/forms");
    await publishForm(ctx, v.id);
    await S.updateView(ctx, v.id, { share: true });
    return v.id;
  };
  const conditionalCount = (table: string, name: string, via: string, field: string, op: string, value: unknown) =>
    S.createField(ctx, T(table), { name, type: "count", options: { linkFieldId: F(table, via), conditions: { conjunction: "and", conditions: [{ fieldId: F(st.tables.find((x) => x.id === st.fields.find((f) => f.id === F(table, via))!.options.linkedTableId)!.name, field), op, value }] } } });
  const automation = async (name: string, trigger: Record<string, unknown>, actions: Record<string, unknown>[]) => {
    const { saveAutomation } = await import("../platform/automations");
    await saveAutomation(ctx, baseId, { name, isEnabled: true, trigger: trigger as never, actions: actions as never });
  };
  await plan({ T, F, choice, view, form, conditionalCount, automation });
}
type Helpers = {
  T: (n: string) => string; F: (t: string, n: string) => string; choice: (t: string, n: string, c: string) => string;
  view: (table: string, name: string, conditions?: { fieldId: string; op: string; value?: unknown }[]) => Promise<string>;
  form: (table: string, name: string, cfg: Record<string, unknown>) => Promise<string>;
  conditionalCount: (table: string, name: string, via: string, field: string, op: string, value: unknown) => Promise<unknown>;
  automation: (name: string, trigger: Record<string, unknown>, actions: Record<string, unknown>[]) => Promise<void>;
};

export const INDUSTRY_SYSTEMS: Record<string, { name: string; description: string; category: string; icon: string; color: string; base: () => BaseSpec; app: AppSpec; after: (ctx: Ctx, baseId: string) => Promise<void> }> = {
  construction: {
    name: "Construction", description: "Projects, sites, subcontractors, inspections and defects with photo evidence, a public defect report form, open-defect counts and a stop-work approval.", category: "Systems", icon: "building", color: "orange",
    base: () => structuredClone(CONSTRUCTION_BASE), app: CONSTRUCTION_APP,
    after: (ctx, baseId) => configure(ctx, baseId, async (h) => {
      const openIds = [h.choice("Defects", "Status", "Open"), h.choice("Defects", "Status", "In progress")];
      await h.conditionalCount("Sites", "Open defects", "Defects", "Status", "isAnyOf", openIds);
      await h.conditionalCount("Subcontractors", "Open defects", "Defects", "Status", "isAnyOf", openIds);
      const sites = await h.view("Sites", "Active sites");
      const subs = await h.view("Subcontractors", "Approved subcontractors");
      await h.form("Defects", "Report a defect", { title: "Report a defect", description: "Site teams and inspectors: record a defect with photo evidence.", items: [
        { fieldId: h.F("Defects", "Site"), required: true, link: { viewId: sites, displayFieldIds: [h.F("Sites", "Site manager")] } },
        { fieldId: h.F("Defects", "Defect"), required: true, label: "What's wrong?" },
        { fieldId: h.F("Defects", "Severity"), required: true, width: "half" },
        { fieldId: h.F("Defects", "Due"), width: "half" },
        { fieldId: h.F("Defects", "Subcontractor"), link: { viewId: subs, displayFieldIds: [h.F("Subcontractors", "Trade")] } },
        { fieldId: h.F("Defects", "Evidence"), help: "Photos or documents (up to 10 MB each)." },
      ], dedupe: { fieldIds: [h.F("Defects", "Defect")], message: "This defect has already been reported." } });
      await h.form("Inspections", "Inspection report", { title: "Inspection report", items: [
        { fieldId: h.F("Inspections", "Inspection"), required: true }, { fieldId: h.F("Inspections", "Site"), required: true, link: { viewId: sites } },
        { fieldId: h.F("Inspections", "Inspector"), width: "half" }, { fieldId: h.F("Inspections", "Date"), width: "half", default: "{today}" },
        { fieldId: h.F("Inspections", "Result"), required: true },
        { fieldId: "blk:defects", block: { type: "section", text: "Defects found" }, when: { fieldId: h.F("Inspections", "Result"), op: "is", value: h.choice("Inspections", "Result", "Fail") } },
        { fieldId: h.F("Inspections", "Defects"), lineItems: { min: 1, max: 30, addLabel: "Add a defect", fields: [{ fieldId: h.F("Defects", "Defect"), required: true }, { fieldId: h.F("Defects", "Severity"), required: true }, { fieldId: h.F("Defects", "Due") }] } },
      ] });
      await h.automation("Critical defect → stop-work approval", { type: "record_matches", tableId: h.T("Defects"), conditions: { conjunction: "and", conditions: [{ fieldId: h.F("Defects", "Severity"), op: "is", value: h.choice("Defects", "Severity", "Critical") }] } },
        [{ type: "add_comment", body: "Critical defect reported: {Defect}." }, { type: "request_approval", message: "Issue a stop-work notice for {Defect}?" }, { type: "update_record", values: { [h.F("Defects", "Status")]: h.choice("Defects", "Status", "In progress") } }, { type: "add_comment", body: "Stop-work notice approved." }]);
    }),
  },
  manufacturing: {
    name: "Manufacturing", description: "Suppliers, products, purchase orders with line items, inventory and quality inspections, with a PO form, spend roll-ups, failed-inspection counts and PO approval.", category: "Systems", icon: "factory", color: "blue",
    base: () => structuredClone(MANUFACTURING_BASE), app: MANUFACTURING_APP,
    after: (ctx, baseId) => configure(ctx, baseId, async (h) => {
      await h.conditionalCount("Purchase orders", "Failed inspections", "Inspections", "Result", "is", h.choice("Quality inspections", "Result", "Fail"));
      await h.conditionalCount("Products", "Failed inspections", "Inspections", "Result", "is", h.choice("Quality inspections", "Result", "Fail"));
      const suppliers = await h.view("Suppliers", "Approved suppliers");
      const catalogue = await h.view("Products", "Catalogue");
      await h.form("Purchase orders", "New purchase order", { title: "New purchase order", items: [
        { fieldId: h.F("Purchase orders", "PO"), required: true, label: "PO reference" },
        { fieldId: h.F("Purchase orders", "Supplier"), required: true, link: { viewId: suppliers, displayFieldIds: [h.F("Suppliers", "Country")] } },
        { fieldId: h.F("Purchase orders", "Expected"), default: "{today}" },
        { fieldId: h.F("Purchase orders", "Lines"), lineItems: { min: 1, max: 50, addLabel: "Add a line", fields: [{ fieldId: h.F("PO lines", "Line"), required: true }, { fieldId: h.F("PO lines", "Product"), required: true, viewId: catalogue } as never, { fieldId: h.F("PO lines", "Qty"), required: true }, { fieldId: h.F("PO lines", "Unit price"), required: true }] } },
        { fieldId: h.F("Purchase orders", "Notes") },
      ], access: { mode: "organisation" }, dedupe: { fieldIds: [h.F("Purchase orders", "PO")], message: "That PO reference already exists." } });
      await h.automation("Submitted PO → approval", { type: "record_matches", tableId: h.T("Purchase orders"), conditions: { conjunction: "and", conditions: [{ fieldId: h.F("Purchase orders", "Status"), op: "is", value: h.choice("Purchase orders", "Status", "Submitted") }] } },
        [{ type: "request_approval", message: "Approve {PO} ({Total})?" }, { type: "update_record", values: { [h.F("Purchase orders", "Status")]: h.choice("Purchase orders", "Status", "Approved") } }, { type: "add_comment", body: "Approved for ordering." }]);
    }),
  },
  "recruitment-agency": {
    name: "Recruitment Agency", description: "Employers, vacancies, candidates, applications, interviews and placements — with a public application form that creates the candidate, a hiring pipeline and offer approval.", category: "Systems", icon: "users", color: "purple",
    base: () => structuredClone(RECRUITMENT_BASE), app: RECRUITMENT_APP,
    after: (ctx, baseId) => configure(ctx, baseId, async (h) => {
      await h.conditionalCount("Vacancies", "In interview", "Applications", "Stage", "is", h.choice("Applications", "Stage", "Interview"));
      await h.conditionalCount("Employers", "Open vacancies", "Vacancies", "Status", "is", h.choice("Vacancies", "Status", "Open"));
      const open = await h.view("Vacancies", "Open vacancies", [{ fieldId: h.F("Vacancies", "Status"), op: "is", value: h.choice("Vacancies", "Status", "Open") }]);
      await h.form("Applications", "Apply for a role", { title: "Apply for a role", description: "Choose an open vacancy and tell us about yourself.", items: [
        { fieldId: h.F("Applications", "Vacancy"), required: true, label: "Role", link: { viewId: open, displayFieldIds: [h.F("Vacancies", "Location"), h.F("Vacancies", "Salary")] } },
        { fieldId: h.F("Applications", "Candidate"), required: true, label: "About you", link: { viewId: await h.view("Candidates", "Talent pool (not public)", [{ fieldId: h.F("Candidates", "Name"), op: "is", value: "__never__" }]), allowCreate: true, createFields: [h.F("Candidates", "Name"), h.F("Candidates", "Email"), h.F("Candidates", "Phone")] } },
        { fieldId: h.F("Applications", "Cover note"), validate: { maxLength: 4000 } },
        { fieldId: h.F("Applications", "Application"), hidden: true, default: "Web application {today}" },
      ], successMessage: "Thanks — we'll be in touch within 5 working days." });
      await h.automation("Offer → approval → placement", { type: "record_updated", tableId: h.T("Applications"), watchFieldIds: [h.F("Applications", "Stage")], conditions: { conjunction: "and", conditions: [{ fieldId: h.F("Applications", "Stage"), op: "is", value: h.choice("Applications", "Stage", "Offer") }] } },
        [{ type: "request_approval", message: "Approve the offer for {Application}?" }, { type: "update_record", values: { [h.F("Applications", "Stage")]: h.choice("Applications", "Stage", "Placed") } }, { type: "create_record", tableId: h.T("Placements"), linkFieldId: h.F("Placements", "Application"), values: { [h.F("Placements", "Placement")]: "Placement: {Application}" } }]);
    }),
  },
};
