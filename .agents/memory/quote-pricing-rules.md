---
name: Quote pricing rules
description: User-selected numbering, discount, and GST behavior for PRISM quotes.
---

For PRISM quotes, restart the quote sequence for each enquiry and include the enquiry number in the quote number so different enquiries do not share the same identifier. Per-service discounts are fixed rupee amounts. Apply per-service and quote-level discounts before calculating CGST at 9% and SGST at 9%.

**Why:** The user selected per-enquiry numbering and fixed rupee discounts, and requested separate 9% CGST and SGST in the quote.

**How to apply:** Keep revisions on the same quote number with a higher version number. Show line discounts, the taxable amount, both tax components, and the tax-inclusive total in quote views and previews.

When a quote discount is designated for the client's next project, it should be deferred rather than deducted both now and later. Apply the credit when a later project for the same client is won, without changing historical quotes.

**Why:** The user chose a single future-project discount instead of giving the same discount twice.

**How to apply:** Track credits and their allocation safely and transparently; do not treat the existing flag on historical quotes as proof that their earlier totals used deferred-discount semantics.
