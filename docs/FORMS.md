# Forms Studio

One forms engine (`src/server/platform/forms.ts`) serves every form: form views in a base, share links,
published apps and client portals. Design forms in a table's **Form** view: library on the left (questions
and layout blocks), the form outline in the middle (drag to reorder, Alt+↑/↓ on the keyboard), the inspector
on the right, and an optional live preview.

## What a form can do
- **Layout**: headings, text, images, dividers, conditional sections, half-width questions, pages with a
  progress bar, branding (accent colour, logo, cover image).
- **Logic**: show a question or a whole section when nested AND/OR conditions on earlier answers are met.
  The server re-checks logic, so answers to hidden questions are discarded and their "required" doesn't apply.
- **Validation**: required, min/max, length, pattern and custom messages, plus every field constraint
  (unique, required, validation rules) enforced on save.
- **Defaults and hidden questions**: literal values or `{today}`, `{now}`, `{user.email}`, `{user.name}`.
- **Calculated display values**: a "Calculated value" block, e.g. `Total: {{ {Quantity} * {Unit price} }}`.
- **Related records** (link fields) — choose one of:
  - *Choose existing*: respondents search records of a view you choose (the **published view**), see the
    display fields you pick, and can be limited to records matching an earlier answer (e.g. products of the
    chosen supplier). Optionally let them **create a new record** with fields you list (nested form).
  - *Line items*: repeating rows; each becomes a new record in the linked table, linked to the response.
    Line-item link columns choose from their own published view.
- **People** questions offer only the members you list (names only).
- **Files and signatures**: uploads (PDF, images, Office, CSV, text; 10 MB each) and drawn signatures.

## Access
Anyone with the link · anyone signed in · members of this organisation · invitation only (personal signed
links) · link + password. Respondents never get access to the base: they can submit the form and choose
from what you published, nothing else.

## Signed links (Share tab)
Pre-fill (and lock) answers, invite one person, or **update an existing record**. Links are signed,
expire, can be single-use, and act only within the access of the person who created them. Plain
`?prefill_Field+name=value` URLs still work for ordinary questions but can never set related records, people,
files or hidden answers.

## Publishing, limits and responses
- Edits save to a **draft**; respondents see the **published** version until you click Publish. Older
  versions can be loaded back into the draft.
- Duplicate prevention by chosen fields, idempotent re-submits (double clicks don't duplicate), maximum
  responses, one response per signed-in person, scheduled closing.
- The Responses tab lists accepted responses (with any related records created) and rejected attempts with
  the reason. Choose members to notify (in-app and email).
- Share as a link, embed with `<iframe src="…/form/<token>?embed=1">`, or download a QR code.

## Security model (summary)
- Linked-record choices are returned as signed references bound to the form and question; ids can't be
  guessed, enumerated or swapped, and submitted choices are re-checked against the published view.
- Large published lists require typing at least two characters; searches are rate-limited.
- A response, its line items and any nested records are written in one transaction with the file claims
  and the submission log — all or nothing.
- Uploads are bound to the browser session that made them, type-checked against their content, limited per
  response and deleted after 24 hours if never submitted.

## Form templates

Open a form and choose **Templates**:
- **Save this form as a template.** Saves the questions, layout blocks, logic and settings, referring to fields by name. Saving the same name again creates a new version.
- **What a template never contains:** responses, record ids, published choice lists (link `viewId`), people lists, password hashes, notification recipients, redirect URLs or branding images. A password-protected form is saved as organisation-only.
- **Gallery.** Shows your organisation's saved templates (latest version) plus built-in starters: Contact request, Feedback and Internal request. Saved templates are private to the organisation and are not listed among app templates.
- **Preview.** Lists the template's questions and checks it against the current table.
  - A question matches a field with the same name and a compatible type. The compatible groups are text/email/URL/phone, number/currency/percent/rating/duration, and date/date-time; select fields match only other select fields of the same type.
  - Select options are matched by name, and line-item fields are matched in the table linked through the same link field.
- **Install.** Creates a new form view (creator access required) containing the matched questions.
  - Questions and conditions whose field is missing are left out and listed.
  - A table with none of the fields is refused.
  - Linked-record questions start with no published choice list; choose one before publishing.

Tests: `tests/integration/form-templates.test.ts` (real PostgreSQL).
