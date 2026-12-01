# Relationships

## Cardinality
Every link field has a reverse field in the other table (except one-way links to shared datasets).
Each side can allow **one** or **many** records, giving one-to-one, one-to-many, many-to-one or
many-to-many. Limits are enforced on every change — grid edits, forms, API, MCP, automations and imports —
with row locks so two people can't both claim the same record. Making a side "one" is refused while records
link to several. Deleting and restoring records keeps both sides consistent.

Use **Relationships** (base header) to see tables, fields and relationships with their cardinality, what
depends on what (lookups, roll-ups, automations), and to create tables, relationships and **junction
tables** (many-to-many with their own details, e.g. Enrolments with a grade). Self-referencing links
(e.g. Employee → Manager) are supported.

## Choosing linked records
Link fields can limit choices to a view, show up to three extra fields, and filter by this record
(e.g. only contacts of this order's customer). The picker shows those details and lets editors create a
new linked record inline. Records show **related records** panels with their key columns and a
"New …" button that creates a record already linked back.

## Derived values
Lookups, roll-ups and counts can be **conditional** (only linked records matching conditions) and work across
multiple levels (e.g. supplier spend = sum of order totals = sum of line totals).

## Data quality
- **Find duplicates…** (table menu) and **merge** safely: the kept record keeps its values, empty fields are
  filled from the others, every link moves to it, and merged records go to the recycle bin.
- **Suggestions** (Relationships page) spot text fields that should be links (with a one-click fix that
  matches names), dates or numbers stored as text, near-duplicate options and isolated tables.
- Deleting a field shows everything that depends on it; deleted fields can be restored (**Deleted fields…**).

## Shared datasets across bases
A creator can share a table as an organisation **shared dataset** and choose which fields to publish
(table menu → Share as a dataset). Other bases link to it one-way and look up only the published fields;
people see them only if they can open the source base, and record rules there still apply. Links never cross
organisations.
