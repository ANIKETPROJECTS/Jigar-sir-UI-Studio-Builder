---
name: Quote pricing rules
description: User-selected numbering, discount, and GST behavior for PRISM quotes.
---

For PRISM quotes, restart the quote sequence for each enquiry and include the enquiry number in the quote number so different enquiries do not share the same identifier. Per-service discounts are fixed rupee amounts. Apply applicable discounts before calculating GST.

**Why:** The user selected per-enquiry numbering and fixed rupee discounts, and requested separate 9% CGST and SGST in the quote.

**How to apply:** Keep revisions on the same quote number with a higher version number. Show line discounts, the taxable amount, the applicable tax components, and the tax-inclusive total in quote views and previews.

For new quotations, the user requested no GST when the company GST number is missing, 9% CGST plus 9% SGST for matching state prefixes or a missing client GST number, and 18% IGST for differing state prefixes. Preserve the tax treatment on existing saved quotes.

**Why:** The user requested automatic GST selection based on the company and client GST numbers. This is a business rule, not a guarantee of tax compliance.

**How to apply:** Obtain the company GST number from the company record and the client's from their client details; never guess between multiple companies. Use a saved tax snapshot for historical quotes, and have a tax adviser verify place-of-supply and other applicable tax rules.

When a quote discount is designated for the client's next project, it should be deferred rather than deducted both now and later. Apply the credit when a later project for the same client is won, without changing historical quotes.

**Why:** The user chose a single future-project discount instead of giving the same discount twice.

**How to apply:** Track credits and their allocation safely and transparently; do not treat the existing flag on historical quotes as proof that their earlier totals used deferred-discount semantics.

Quote discounts do not require internal approval, including discounts above the former percentage threshold.

**Why:** The user stated that quote approval is not required at all.

**How to apply:** Do not gate quote sending or client acceptance on discount percentage or an internal approval status. Continue calculating discounts and GST normally.

New quotations should leave the editable Terms field blank by default. Add default terms only when the user explicitly requests them.

**Why:** The user asked to remove the current standard advance-payment terms and defer any default terms until requested.

**How to apply:** Keep the Terms field and user-entered content available; only the initial value for a new quote stays empty.

Quotation Internal Remarks are private to the PRISM staff quotation area; Scope of Work is client-facing. Never include Internal Remarks in customer quotation previews, PDFs, or quote communications.

**Why:** The user requested a staff-only quotation remarks field separate from the Scope of Work shared with the client.

**How to apply:** Persist the two fields separately and expose Internal Remarks only in staff-facing quotation views.
