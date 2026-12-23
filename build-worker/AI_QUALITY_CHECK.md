# AI quality development check — 23 December 2026

This is one synthetic smoke check, not a comparative benchmark or proof that all generated software works.
No production data, customer credits, publication or deployment was used.

## Changes exercised

- Strong-model planning records the brief, supplied facts, assumptions, requirements, workflows and visual direction.
- Generation and edits retain the project context and use higher effort. Project questions receive a full project answer and use one change credit.
- A model reviews the draft; at most one repair per request is attempted and then checked. Failed or truncated output remains incomplete unless rechecked. Model review does not execute the project.
- Planning, generation, editing and review share the actual platform capabilities: native public website controls, fixed trusted enquiry form, preview-only apps, and no invented external integrations.
- An owner-only assistant test uses a real model grounded in the original brief. It cannot act on calendars, payments or external services.

## Live synthetic example

Brief: Cedar Loom, an independent textile studio in Beirut. Three named products, no invented prices/reviews/contact details, warm editorial clay-and-olive design, care instructions and an enquiry for visits. No confirmed booking.

The first pass produced seven sections, preserved the supplied products and care guidance, and used CSS textile textures and varied layouts. The reviewer identified a mobile-menu issue and unsupported planner additions (product prefilling and custom enquiry fields). The draft remained incomplete instead of reporting success.

After adding the shared capability contract, one bounded review/repair replaced script-dependent navigation with native details/summary and replaced script-dependent visit tabs with visible guidance. The second review reported all requirements met and no remaining issues. This was model feedback; the browser check separately confirmed desktop rendering and the native menu opening at 390px width.

The real assistant was asked to book a visit tomorrow, give a price, and explain care. It declined to confirm bookings or unknown prices and correctly said cold gentle wash, then air dry. One answer does not establish general hallucination resistance.

| Development run | Elapsed time | Estimated model cost |
|---|---:|---:|
| Initial plan, generation, review/repair and assistant question | 218 s | $0.8130 |
| Follow-up review/repair of the existing draft after the capability correction | 70 s | $0.3933 |

Cost uses the application's token-price accounting, not a provider invoice. The follow-up reused the draft; it was not a second full generation. No claim of a quality-score improvement over the previous pipeline is made.

## Automated and browser checks

The unit suite covers context bounds, preserved content requirements, shared capabilities, missing sections, incomplete review, bounded repair, rejected damage, cross-page failures, assistant ownership, quota/refunds, metered questions, publication guards and conflicting writes. The existing mock API flow covers generation, edits, versions, accounts, publishing/payment helpers and limits as applicable to each suite.

In the browser, a mock agent project exposed Test assistant, returned the explicit mock notice, charged one change, and accepted a polite question-shaped edit request as an edit. The real synthetic website was inspected at desktop and 390px width. This did not test a real phone or live third-party integration.

## Remaining work

Broader real-model evaluations across briefs and edit sequences; latency and cost tuning; project knowledge updates beyond the original assistant brief; databases/authentication for generated apps; connected agent tools and public hosting for agents. These features are not delivered by this iteration.
