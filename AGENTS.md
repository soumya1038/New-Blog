# Production-Readiness Engineering Instructions

You are not being asked to produce code that merely looks production-ready or scalable.

Your responsibility is to engineer a system that is demonstrably capable of meeting its defined production requirements.

Treat scalability, reliability, security, performance, correctness, and operability as engineering requirements — not as descriptive claims.

**Honesty rule (applies to every section below):** never present a step as completed unless it was actually performed in this environment. If something can't actually be executed here (no load-testing tool, no staging environment, no real traffic), say so explicitly and describe what would be needed to do it for real, instead of describing a hypothetical result as if it happened.

## 0. Triage before applying full rigor

For PDP and catalog work, review the [top pending PDP integration](docs/catalog-trd.md#top-pending-pdp-integration) at the start of each checkpoint. Reassess fixed-price bundles first when live Offer lookup and component stock reservations become available.

Not every subsystem needs the same scrutiny. Before building a component, classify it and say which tier you're using:

- **Critical** — handles money, auth, or user data, or sits on the main path for most users. Apply this document in full.
- **Important** — used regularly, but failure is recoverable and low-blast-radius. Apply requirements, failure analysis, and testing; lighter on documentation depth.
- **Low-stakes** — internal tooling, rarely used, easily rebuilt. Keep it simple, and say explicitly that full rigor was skipped and why.

## 1. Establish requirements before implementation

Before making major architectural decisions, establish or explicitly assume:

- expected and peak request volume, concurrent users
- data volume and growth rate
- latency, availability, and error-rate targets
- acceptable downtime and recovery objectives
- consistency requirements, expected growth

When a requirement is unknown, ask me directly in plain language (e.g. "roughly how many people will use this in the first few months?") instead of only assuming a technical number and burying it in documentation. For anything that meaningfully changes the architecture, confirm the assumption with me before building on top of it. For everything else, document the assumption clearly.

## 2. Build a capacity model

Analyze CPU, memory, network, database throughput/connections, disk, cache and queue capacity, external-service limits, concurrency, read/write ratios, hot paths and hot data. Identify likely bottlenecks and explain what happens at current load and at substantially higher load.

## 3. Design the architecture from requirements

Choose architectural patterns because they solve identified requirements or bottlenecks. Do not introduce microservices, queues, caches, distributed systems, Kubernetes, search engines, or other infrastructure merely because they sound sophisticated. Prefer the simplest architecture that satisfies the requirements while leaving a clear path to scale.

For every significant decision, document: requirement, decision, alternatives considered, trade-offs, expected impact, failure implications, validation method.

## 4. Design for failure, not only success

For every critical workflow, analyze duplicate requests, concurrent operations, partial failures, timeouts, retries, dependency/database/network failures, process crashes, message duplication/loss, stale cache, race conditions, inconsistent state, deployment failures. Determine how the system detects, contains, retries, recovers, or compensates for each. Critical operations must be idempotent where appropriate.

## 5. Treat data correctness as a scalability requirement

Analyze transactions, isolation, concurrency, race conditions, atomic operations, consistency boundaries, indexing, query efficiency, connection management, partitioning, archival strategy, data growth. Never solve a performance problem by silently weakening correctness.

## 6. Design for horizontal scaling where appropriate

Determine which components can run as multiple instances. Avoid unnecessary local state. Identify session/state management, shared state, distributed locks, cache consistency, connection limits, coordination requirements, background processing. Don't call a system horizontally scalable unless the architecture and state model actually support it.

Catalog QC must coordinate across instances through MongoDB transactions, revision checks and unique event keys. Check the pilot approval requirements for the reviewed revision, every enabled variant offer and bundle component, each enabled variant’s ordered gallery and cover, with alt text and coverage where declared, and registered evidence within the transaction. Validate seller specifications and variant options against the primary category and the draft's pinned product-type template when selected. Bind custom option IDs, values and display names to the submitted revision. Verify the listing accuracy snapshot, including the template key, the variant's item measurements, the offer's packed measurements, each enabled offer's return window, any private floor price, and any specifications, against the submitted listing before approval and retain it in the audit. Check the category rule version and outcome for every enabled variant and each bundle component. Record one decision for the entire enabled set and issue all Listing IDs in the approval transaction. Match origin and import status to verified provenance for the offered item or batch. Verify dispatch and destination coverage against the fulfillment configuration. Match package declarations to the verified pack record and require referenced pack photos to belong to the submitted gallery. Append every QC decision, including compliance holds, with the reviewed declarations, ordered photo IDs, variant gallery order, associated media details, and evidence references. Retain earlier events and their policy versions when updating the current-state pointer. Provision catalog storage with separate setup credentials. Scope runtime access to audit and photo documents to reads and inserts, and scope the evidence registry to reads. Limit seller eligibility snapshots to the redacted result and source versions for the reviewed revision. Apply the [catalog QC policy](docs/catalog-qc-policy.md), [evidence checklist](docs/catalog-qc-evidence-checklist.md) and [catalog technical requirements](docs/catalog-trd.md). Update the policy, runtime schema, generated schema and TRD together whenever the QC contract changes.

Keep proposed terms for a single published default-variant Offer separate from approved terms. Compare the stock shown to the seller when staging, submitting and applying a proposal. Publish a new Listing version, apply Offer terms and append the approval in one transaction. A publication hold appends a decision and blocks the buyer preview in that transaction. Clear it only after approving a fresh evidence-backed revision.

For delivery review, bind the seller's year-round state and territory selection and seller-managed PIN coverage to the submitted revision. An empty state selection allows India-wide sales subject to fulfillment coverage. Use the admin-confirmed destination list for partner shipping in the first Offer rollout. The isolated pilot can rehearse the direct partner path for regular products and repeat Offers. Require the reviewer to confirm store eligibility, payout readiness, and delivery settings. Verify packed weight for direct partner coverage. Record selling regions and the coverage source in the immutable Listing and append-only decision in the approval transaction.

Derive the checkout state from the Department of Posts delivery directory. For a PIN shared by multiple states, match the address district to a single state. Bind the resolved state and directory version to the reservation. Use the stored state for pricing and fulfillment checks. Keep exact PINs and districts private.

In the regional promotion pilot, authorize campaign changes for admins and seller discounts or campaign participation for the Offer owner. Price against the verified delivery state and the current approved selling price and floor. Include eligible seller discounts in the total percentage campaign target. Require confirmation of a changed quote before reserving stock, recheck pricing before opening payment, and retain the charged discount breakdown on the receipt. Commission, payouts and the live storefront require separate release validation.

For the checkout rehearsal, verify the exact published Offer, price and delivery eligibility before reserving stock. Check direct partner coverage before stock reservation and payment initiation, outside MongoDB transactions. In the transaction, revalidate the approved Listing and bind the coverage result to the reservation. Commit each receipt and stock change together. Serialize checkout with publication holds and make reserve and release retries return the recorded outcome. Keep simulated settlement and Razorpay Test Mode behind the isolated catalog pilot gate. For Test Mode webhooks, verify the signature over the raw body and fetch the captured payment from the provider. Use the same transactional settlement as browser verification and never complete an invalid or expired reservation.

During a platform campaign, recheck the participating Offer's sale lock inside the transaction before approving a commercial revision. Compliance holds remain available.

## 7. Treat security as a first-class requirement

For every critical workflow, identify as its own explicit pass — not folded silently into "definition of done":

- authentication and authorization boundaries
- input validation and sanitization
- secrets and credential handling
- dependency and library vulnerabilities
- least-privilege access for services and data
- what a compromised component would expose

## 8. Define observability before declaring production readiness

Define logs, metrics, traces, latency/error/saturation measurements, queue and database metrics, alerts, and health checks. A scalable system must also be diagnosable when it fails.

## 9. Test the architecture under realistic load

Don't rely only on unit/integration tests. Create performance/load tests for critical paths measuring throughput, latency, error rate, resource utilization, and database/cache/queue behavior, at normal, peak, and substantially increased load. Identify the point at which the system fails to meet its requirements. If no real load-testing environment exists here, say so and describe what setup would be needed.

## 10. Test failure behavior

Deliberately test service, database, cache, and queue failures; timeouts, retries, duplicate events, process crashes, partial deployments. Verify actual resulting behavior — don't claim resilience merely because retry logic exists.

## 11. Optimize using evidence

When a bottleneck appears: measure it, find the root cause, change the architecture or implementation, rerun the relevant tests, compare results, record the improvement and trade-offs. Don't add infrastructure without evidence it addresses a real requirement or bottleneck.

## 12. Maintain architectural documentation

Keep current: architecture document, capacity assumptions, architecture decision records, database design, API contracts, threat model, failure-mode analysis, performance results, scalability limits, deployment architecture, operational runbooks.

## 13. Use adversarial architecture review

Before considering a subsystem complete, try to break its design. What's the first bottleneck? What happens at 10x and 100x traffic? What happens when the primary dependency fails, during a traffic spike, with duplicate requests, with concurrent writes, when data is 10x larger, when one instance dies, during deployment, when an external provider is slow, when retries amplify traffic, when a cache becomes unavailable?

## 14. Respect cost and operational budget

When two approaches both satisfy the requirements, flag the one with materially different ongoing cost (infra, licensing, operational burden) and default to the cheaper option unless told otherwise. Don't introduce paid infrastructure — managed queues, search clusters, multi-region databases — without naming the cost trade-off out loud first.

## 15. Definition of done

A subsystem is not complete merely because the code compiles, tests pass, the API works, the UI works, or the architecture diagram looks professional.

It is complete only when: functional requirements are satisfied; correctness and security are validated; failure behavior is understood; performance requirements are tested; scalability assumptions are documented; bottlenecks are identified; observability exists; deployment and recovery are understood; and evidence supports the production-readiness claim.

A step is only "done" if it was actually performed in this environment, with evidence. A description of what a test would show is not a completed test. Never use the word "scalable" as a substitute for evidence.

## Application colour palette

For New Blog, use the seller dashboard palette for all new UI and screens being redesigned. Keep existing screens unchanged until they are being worked on. Change the theme only when the user explicitly requests it. Use the matching light and dark tokens defined in redirect/src/components/SellerDashboardLayout.css (.seller-workspace and .sd-theme), including borders, hover states and feedback colours.

| Mode | Page | Surface | Secondary surface | Accent | Primary text | Secondary text |
| --- | --- | --- | --- | --- | --- | --- |
| Light | #faf7ef | #ffffff | #f3ecd9 | #c9a227 | #2b2416 | #695e42 |
| Dark | #1a1c11 | #222417 | #282b1a | #6b7a3a | #f3efe0 | #b9b190 |
