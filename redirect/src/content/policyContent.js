export const POLICY_REVIEW_DATE = 'June 24, 2026';

export const POLICY_PUBLICATION_STATES = ['published', 'draft-review'];

export const POLICY_REQUIRED_APPROVALS = [
  'Product behavior verified',
  'Owner approval recorded',
  'Legal or specialist review recorded',
  'Effective date assigned',
];

export const POLICY_PUBLICATION_RULES = {
  published: {
    state: 'published',
    status: 'Published',
    isBinding: true,
    publicLabel: 'Published policy',
    actionLabel: 'Read published policy',
    notice:
      'This policy is currently published. Read the linked policy page for the binding text.',
  },
  'draft-review': {
    state: 'draft-review',
    status: 'Draft for product and specialist review',
    isBinding: false,
    publicLabel: 'Draft in review',
    actionLabel: 'Review non-effective draft',
    effectiveDate: 'Not yet effective',
    notice:
      'This draft is provided for transparency only. It is not binding and is not effective until required approvals and an effective date are recorded.',
  },
};

const publishedPolicy = ({ slug, title, summary, href, owners, effectiveDate, lastReviewed }) => ({
  slug,
  title,
  summary,
  owners,
  ...POLICY_PUBLICATION_RULES.published,
  effectiveDate,
  lastReviewed,
  href,
  approvalRequirements: [],
  blockingDecisionIds: [],
  sections: [],
});

const draftPolicy = ({
  slug,
  title,
  summary,
  owners,
  blockingDecisionIds = [],
  approvalRequirements = POLICY_REQUIRED_APPROVALS,
  sections,
}) => ({
  slug,
  title,
  summary,
  owners,
  ...POLICY_PUBLICATION_RULES['draft-review'],
  lastReviewed: POLICY_REVIEW_DATE,
  href: '',
  approvalRequirements,
  blockingDecisionIds,
  sections,
});

export const policyDocuments = [
  publishedPolicy({
    slug: 'terms',
    title: 'Terms of Service',
    summary: 'The currently published general terms for using Lekhon.',
    effectiveDate: 'May 23, 2026',
    lastReviewed: 'May 23, 2026',
    href: '/terms',
    owners: ['Legal', 'Product'],
  }),
  publishedPolicy({
    slug: 'privacy',
    title: 'Privacy Policy',
    summary: 'The currently published high-level information and privacy notice.',
    effectiveDate: 'May 23, 2026',
    lastReviewed: 'May 23, 2026',
    href: '/privacy',
    owners: ['Privacy', 'Legal'],
  }),
  draftPolicy({
    slug: 'messaging-cloud-history',
    title: 'Messaging and Cloud History Notice',
    summary:
      'How private and group messages, multi-device history, calls, and related technical records are intended to work.',
    owners: ['Privacy', 'Legal', 'Security', 'Product', 'Engineering'],
    blockingDecisionIds: ['D-004', 'D-017'],
    sections: [
      {
        heading: 'Scope and security boundary',
        paragraphs: [
          'This draft covers direct messages, group messages, attachments, reactions, delivery and read state, device synchronization, and technical records used to operate voice and video calls.',
          'Ordinary Lekhon chats are intended to use encrypted network connections and managed encryption at rest. They are cloud chats, not end-to-end encrypted or Secret Chats: Lekhon systems and authorized service providers can process message content when needed to deliver, synchronize, secure, support, or lawfully operate the service.',
          'Group topics follow the parent group’s membership and history rules, including when searching or acting on a message. Hidden topics remain available to eligible group owners and administrators, but are not included in new push notifications. Hiding a topic does not recall messages or notifications already received.',
        ],
      },
      {
        heading: 'Cloud history and retention',
        paragraphs: [
          'Cloud history is intended to remain available across signed-in devices until a user uses an applicable deletion control or an approved retention rule removes it. Deleting a local app, signing out, clearing device storage, muting, archiving, or blocking a person does not by itself delete server-stored message history.',
        ],
        bullets: [
          'Delete for me and delete for everyone must remain clearly separate controls wherever both are supported.',
          'An auto-delete setting applies only when the product displays its duration, scope, and effective point clearly.',
          'Deletion from active systems may not immediately remove limited backup, security, abuse-prevention, or legally preserved copies; access to such copies must remain restricted.',
          'During an approved migration, legacy conversations may temporarily follow the documented legacy retention fallback until their migration is verified.',
        ],
        unresolved:
          'D-017 must establish the final message-retention promise, backup deletion window, legal-hold exceptions, and behavior for unmigrated legacy chats before this notice can become effective.',
      },
      {
        heading: 'Devices, synchronization, and service providers',
        paragraphs: [
          'Lekhon intends to store conversation membership, ordered message events, delivery and read cursors, and limited device-session metadata so history and state can synchronize across devices. Device identifiers used by the sync system should be pseudonymous or cryptographically transformed where practical.',
          'Messaging may rely on database, cache and realtime, media storage, push notification, and call infrastructure providers. Those providers may process the minimum information required for their role under approved access, security, retention, residency, and subprocessor terms.',
        ],
        unresolved:
          'Privacy and Legal must approve the final data inventory, provider and subprocessor list, regional processing statement, notification previews, and device-session retention period.',
      },
      {
        heading: 'Push notifications and device badges',
        paragraphs: [
          'When a person deliberately enables chat notifications, Lekhon stores an encrypted device push token or browser subscription and sends a generic alert through the configured push provider. The provider payload is designed to say only that a new message is available; it does not include message text or the sender name.',
          'A generic notification still uses technical identifiers needed to open the correct conversation, update a badge, prevent duplicate delivery, and process an authenticated mark-as-read action inside Lekhon. Push providers and device operating systems may process and retain delivery metadata under their own approved terms.',
        ],
        bullets: [
          'Notification permission is requested only after the person selects Enable notifications and can be withdrawn in Lekhon and device or browser settings.',
          'Muting a conversation suppresses eligible push alerts for that account; a sender choosing silent delivery suppresses sound and push without changing cloud delivery, unread state, or in-app visibility.',
          'Invalid or disabled subscriptions are revoked, and push retry records must contain only the generic payload rather than message content or sender identity.',
        ],
        unresolved:
          'Privacy, Legal, Security, and Product must approve push providers, regional transfers, delivery-record and token retention, operating-system preview behavior, account-deletion handling, and final notification wording before production enablement.',
      },
      {
        heading: 'Contacts, locations, and polls',
        paragraphs: [
          'Contact cards, precise coordinates, live-location updates, poll choices, and quiz responses are message content. They may be stored in cloud history, synchronized to conversation participants, and processed under the same ordinary-cloud-chat boundary described above.',
          'Lekhon should request device location only after a person deliberately chooses a location-sharing control. Opening an attachment menu must not itself request location or address-book permission. People should review contact details and coordinates before sending and share another person’s details only when they have permission to do so.',
        ],
        bullets: [
          'Recipients may be able to copy, save, forward, or otherwise retain shared contact and location information even after the sender stops sharing or deletes their own copy.',
          'A live-location composer must show its duration and provide a stop control; static location sharing sends a fixed coordinate.',
          'Polls must identify whether voting is anonymous or visible and whether multiple answers or quiz scoring are enabled before a vote is submitted.',
        ],
        unresolved:
          'Privacy and Legal must approve final precise-location retention, live-location background behavior, poll-voter visibility, and contact-data wording before these features are enabled in production.',
      },
      {
        heading: 'Attachments and automated safety processing',
        paragraphs: [
          'Chat attachments may be held in a non-deliverable processing area while automated file-type and malware checks run. An attachment should not become available to conversation participants unless required checks report it ready.',
          'Files identified as malicious may be quarantined, blocked, and retained in limited form when necessary for security, abuse prevention, incident investigation, or legal obligations. Automated scanning reduces risk but cannot guarantee that every delivered file is safe; recipients should still use care with downloads and links.',
          'After a clean scan, Lekhon may create bounded image previews and compatible audio or video versions. These derivatives remain protected chat media: access requires current conversation authorization, and provider URLs are not intentionally exposed by the derivative proxy.',
        ],
        bullets: [
          'Abandoned uploads and failed processing records are removed after configured operational windows. Quarantined files follow a longer approved evidence-retention window and are not removed while an authorized preservation hold is active.',
          'Provider objects are deleted before a record is marked deleted; limited deletion evidence is then removed after its approved period.',
          'Chat derivative responses use private no-store behavior. Provider-side caches and backup copies remain governed by the final provider and retention approvals.',
        ],
        unresolved:
          'Security, Privacy, and Legal must approve scanner and transformation providers, quarantine access, malicious-file evidence retention, false-positive review, derivative/cache retention, deletion handling, preservation holds, and user notice before the secure media pipeline is enabled in production.',
      },
      {
        heading: 'Drafts, scheduling, and personal organization',
        paragraphs: [
          'When synchronized drafts are enabled, unfinished message text may be encrypted and stored in Lekhon cloud systems so it can appear on the person’s other signed-in devices. Clearing a draft removes the active draft record; backup and legally preserved copies remain subject to the approved retention decision.',
          'Scheduled messages, Saved Messages, archive state, folders, and personal pins are intended to be account-level cloud data. Archive, mute, folder, and pin choices do not delete the underlying conversation or change another participant’s copy.',
        ],
        bullets: [
          'A scheduled message must show its intended send time and remain editable or cancelable before durable dispatch begins.',
          'Silent delivery changes notification behavior only; it does not make a message hidden, unreadable, or exempt from normal cloud history.',
          'Saved Messages text, files, and albums are intended for the account owner and their signed-in devices. Files use the same private cloud storage and automated safety processing as other chat attachments. Saved Messages are not end-to-end encrypted personal storage.',
          'Eligible text forwarded to Saved Messages becomes a separate private cloud copy. Editing or deleting the original does not by itself change an accepted copy. Protected and explicitly auto-deleting messages cannot be saved by forwarding, and eligible legacy messages keep their existing expiry.',
          'If attachment forwarding is enabled, permitted files are stored as separate private copies and checked by the existing attachment safety process. Removing an original or a saved copy does not by itself remove the other, subject to the applicable retention and lawful-access rules.',
          'If forwarding attachments to another account is enabled, a permitted copy is sent to the selected recipient after current messaging and source restrictions are checked. The copy does not give the recipient access to the original chat, and removing the original does not by itself recall a delivered copy.',
          'If forwarding attachments to a group is enabled, an accepted copy becomes a group message. Group membership, history access and moderation rules govern who can open it. Forwarding does not grant access to the original chat or make the copy private to the person who forwarded it.',
          'If a group topic is available as a forwarding destination, the copy appears in the selected topic and follows the topic’s posting rules and the group’s history and retention rules.',
        ],
        unresolved:
          'Privacy, Legal, Product, and Engineering must approve draft retention, scheduled-message cancellation timing, Saved Messages limits, notification semantics, and account-deletion handling before production enablement.',
      },
      {
        heading: 'Message search',
        paragraphs: [
          'When cloud message search is enabled, Lekhon may derive keyed search tokens from message text and store those tokens with message, conversation, sender, and timestamp references. The search index is designed not to store plaintext message text, but derived tokens can still reveal limited patterns such as repeated terms and must be protected as message-related personal data.',
          'Search results and surrounding jump context are returned only after current conversation membership and message-deletion controls are checked. A message deleted for a person must not appear in that personâ€™s results; a message deleted for everyone or removed by retention must no longer remain searchable.',
        ],
        bullets: [
          'Search queries and plaintext result snippets must not be written to application logs or analytics by default.',
          'Search is an ordinary cloud-processing feature and does not create end-to-end encrypted or zero-knowledge search.',
          'Index creation, key rotation, deletion, backups, and migration must follow the approved message-retention and access-control decisions.',
          'Sender, date, and message-type filters are applied only after active conversation scope is established. Rich-message labels, captions, file names, and bounded string fields may contribute keyed tokens when those message types are searchable.',
        ],
        unresolved:
          'Security, Privacy, and Legal must approve derived-token leakage risk, key generation and rotation, index and backup deletion timelines, migration controls, and user-facing search wording before production enablement.',
      },
      {
        heading: 'Auto-delete, spoilers, and limited-view media',
        paragraphs: [
          'An auto-delete duration applies only to messages sent after the displayed setting change; it does not retroactively shorten existing messages. Expiry removes eligible active-system records through the media-aware cleanup process, while restricted backups, legal holds, safety evidence, and recipient copies remain subject to the approved retention decision.',
          'Spoiler formatting conceals text in the ordinary timeline until a participant chooses to reveal it. It is a presentation control, not additional encryption, and authorized Lekhon systems still process the text for delivery and keyed cloud search; search results conceal the matching spoiler text until the message is opened.',
          'View-once media permits one server-authorized access by each recipient account and uses a short-lived media URL. A no-download choice removes Lekhon download controls where supported, but neither control can prevent screenshots, screen recording, another camera, modified clients, operating-system capture, or a recipient retaining content by other means.',
        ],
        bullets: [
          'The sender can continue to access their own view-once item while it remains in their cloud history; recipient consumption is recorded as account-level synchronized state.',
          'Changing auto-delete, choosing view once, and disabling download must be deliberate actions with their scope shown before sending or saving.',
          'View receipts and expired-media cleanup must follow the approved access, retention, deletion, backup, and legal-hold rules.',
        ],
        unresolved:
          'Privacy, Legal, Security, and Product must approve timer choices, legacy and backup behavior, view-receipt retention, sender visibility, abuse-report evidence handling, and the no-capture limitation wording before production enablement.',
      },
      {
        heading: 'User controls, safety, and account deletion',
        bullets: [
          'People can use available block, mute, clear, delete, and safety-reporting controls without those controls being presented as equivalent actions.',
          'Reports may include selected messages and related technical context when a person deliberately submits them for safety review.',
          'Access to message content for support, safety, security, or legal work must be authorized, limited, and auditable.',
          'Voice and video call content is not intended to be recorded by Lekhon unless a future recording feature obtains explicit participant notice and approval; call metadata may still be retained for operation, security, and history.',
        ],
        unresolved:
          'D-004 must define account-deletion effects, participant-copy behavior, safety evidence, appeals, statutory preservation, and final erasure timelines.',
      },
    ],
  }),
  draftPolicy({
    slug: 'community-guidelines',
    title: 'Community Guidelines',
    summary: 'Rules for public content, comments, messages, groups, calls, stories, products, and reviews.',
    owners: ['Safety', 'Legal', 'Product'],
    blockingDecisionIds: ['D-002', 'D-003', 'D-020'],
    sections: [
      {
        heading: 'Purpose and scope',
        paragraphs: [
          'These draft guidelines describe the behavior Lekhon intends to require wherever people publish, communicate, review products, operate stores, or interact with another person.',
        ],
      },
      {
        heading: 'Expected behavior',
        bullets: [
          'Be truthful about identity, content, products, services, and transactions.',
          'Respect privacy, consent, intellectual property, and personal boundaries.',
          'Use comments, messages, groups, and calls for lawful, relevant communication.',
          'Disclose material commercial relationships and avoid manipulated reviews.',
        ],
      },
      {
        heading: 'Not allowed',
        bullets: [
          'Threats, targeted harassment, hate, exploitation, or encouragement of violence.',
          'Impersonation, fraud, scams, phishing, spam, or deceptive engagement.',
          'Non-consensual intimate material, sexual exploitation, or child sexual abuse material.',
          'Malware, credential theft, payment theft, or instructions designed to compromise accounts.',
          'Illegal goods, services, content, or conduct.',
        ],
      },
      {
        heading: 'Reporting and enforcement',
        paragraphs: [
          'Users can use the central report form while direct report controls are being added. Lekhon may restrict reach, remove content, limit features, suspend accounts, revoke seller access, or preserve information when required for safety or law.',
        ],
        unresolved:
          'Final report response standards, enforcement reason codes, and appeal timelines require approval.',
      },
    ],
  }),
  draftPolicy({
    slug: 'acceptable-use',
    title: 'Content and Acceptable Use Policy',
    summary: 'Detailed prohibited-use rules for accounts, content, messaging, uploads, APIs, and platform systems.',
    owners: ['Safety', 'Security', 'Legal'],
    blockingDecisionIds: ['D-002', 'D-020'],
    sections: [
      {
        heading: 'Platform integrity',
        bullets: [
          'Do not bypass access controls, probe systems without permission, or interfere with service operation.',
          'Do not automate abusive traffic, scrape protected information, or evade rate limits.',
          'Do not distribute malicious files, links, code, or deceptive authentication prompts.',
        ],
      },
      {
        heading: 'Content integrity',
        bullets: [
          'Do not publish unlawful, infringing, fraudulent, or deliberately misleading content.',
          'Do not artificially manipulate views, likes, follows, comments, reviews, sales, or recommendations.',
          "Do not expose another person's sensitive data without authorization.",
        ],
      },
      {
        heading: 'Commercial integrity',
        bullets: [
          'Do not list products or services you cannot legally provide.',
          'Do not misstate price, condition, origin, delivery, rights, or included work.',
          'Do not route buyers away from Lekhon to evade applicable rules when the listing uses Lekhon checkout.',
        ],
      },
      {
        heading: 'Required decisions',
        unresolved:
          'Final report categories, emergency escalation, impersonation handling, and illegal-content escalation standards require safety and legal approval.',
      },
    ],
  }),
  draftPolicy({
    slug: 'ai-usage',
    title: 'AI Usage Policy',
    summary: 'Rules and responsibilities for AI writing, summaries, chat assistance, and product listings.',
    owners: ['AI Product', 'Privacy', 'Legal', 'Safety'],
    blockingDecisionIds: ['D-018'],
    sections: [
      {
        heading: 'User responsibility',
        paragraphs: [
          'AI output is a draft. The user remains responsible for accuracy, rights, safety, product claims, prices, instructions, disclosures, and the decision to publish or send it.',
        ],
      },
      {
        heading: 'Sensitive information',
        bullets: [
          'Do not submit passwords, one-time codes, API keys, full payment credentials, or private authentication data.',
          'Do not submit confidential or personal information unless you are authorized and understand the processing involved.',
          'Do not use AI to infer or expose highly sensitive traits about another person.',
        ],
      },
      {
        heading: 'Prohibited AI uses',
        bullets: [
          'Fraud, impersonation, phishing, harassment, exploitation, or evasion of platform enforcement.',
          'Unsafe instructions intended to facilitate serious harm or illegal activity.',
          'Misleading product descriptions, fake reviews, fabricated evidence, or deceptive identity material.',
        ],
      },
      {
        heading: 'Provider processing',
        paragraphs: [
          'AI requests may be sent to configured model providers. The final policy must identify approved data categories, retention expectations, subprocessors, and user controls.',
        ],
        unresolved:
          'Provider-by-provider retention, training, regional processing, and generated-content disclosure rules require final review.',
      },
    ],
  }),
  draftPolicy({
    slug: 'marketplace-buyer-terms',
    title: 'Marketplace Buyer Terms',
    summary: 'Buyer responsibilities and the current product-type, checkout, order, delivery, and review model.',
    owners: ['Commerce', 'Legal', 'Product'],
    blockingDecisionIds: ['D-008', 'D-009', 'D-010', 'D-012', 'D-013'],
    sections: [
      {
        heading: 'Product types',
        bullets: [
          'Digital products use protected download access after qualifying payment.',
          'Physical products use stock, address, courier, tracking, and delivery states.',
          'Services use seller-defined delivery, revision, inclusion, exclusion, and requirement information.',
          'External products leave Lekhon and are governed by the external platform and seller.',
        ],
      },
      {
        heading: 'Checkout',
        paragraphs: [
          'Buyers must review the final price, quantity, discount, shipping, fee, and product details. Lekhon revalidates current listing information and stock during checkout.',
        ],
      },
      {
        heading: 'Orders and reviews',
        bullets: [
          'Buyers should keep the order number and payment reference.',
          'Verified-purchase reviews require a delivered or completed qualifying order.',
          "Reviews must describe the buyer's own experience and must not manipulate ratings.",
        ],
      },
      {
        heading: 'Disputes',
        unresolved:
          'Buyer protection, service acceptance, return eligibility, evidence, and dispute-resolution rules are not final.',
      },
    ],
  }),
  draftPolicy({
    slug: 'seller-terms',
    title: 'Seller Terms',
    summary: 'Draft rules for seller eligibility, listings, fulfillment, fees, payouts, and enforcement.',
    owners: ['Commerce', 'Finance', 'Legal', 'Safety'],
    blockingDecisionIds: ['D-010', 'D-011', 'D-012', 'D-014', 'D-015'],
    sections: [
      {
        heading: 'Eligibility and verification',
        bullets: [
          'Seller information, identity, contact, PAN, and payout details must be accurate and current.',
          'Approval is not guaranteed and may require manual or provider-assisted verification.',
          'Seller status can be reviewed or revoked for risk, fraud, non-fulfillment, or policy violations.',
        ],
      },
      {
        heading: 'Listings',
        bullets: [
          'A seller must own or have permission to sell every product, file, image, service, and claim.',
          'Descriptions, prices, stock, delivery, revisions, limitations, and external links must be accurate.',
          'Prohibited products, deceptive testimonials, fake scarcity, and manipulated reviews are not allowed.',
        ],
      },
      {
        heading: 'Fulfillment',
        bullets: [
          'Physical orders require valid shipment and tracking information.',
          'Services must be delivered according to the listing and buyer requirements.',
          'Digital files must remain usable, lawful, and available within the stated download terms.',
        ],
      },
      {
        heading: 'Fees and payouts',
        paragraphs: [
          'Current deployment defaults include a 0% platform commission, an estimated 2.36% gateway fee, a seven-day earnings hold, and a minimum INR 10 payout. Deployment configuration can change these values.',
        ],
        unresolved:
          'Fee-change notice, taxes, payout timing, failed payouts, chargebacks, reserves, and seller appeal standards require final approval.',
      },
    ],
  }),
  draftPolicy({
    slug: 'prohibited-products',
    title: 'Prohibited Products and Services Policy',
    summary: 'Categories that should not be listed or linked through Lekhon marketplace.',
    owners: ['Commerce', 'Safety', 'Legal'],
    blockingDecisionIds: ['D-020'],
    sections: [
      {
        heading: 'Always prohibited',
        bullets: [
          'Illegal goods or services.',
          'Stolen goods, credentials, financial information, or personal data.',
          'Malware, phishing kits, exploit services, or unauthorized access tools intended for abuse.',
          'Child sexual abuse material or exploitative sexual content.',
          'Non-consensual intimate material.',
          'Fraudulent documents, impersonation services, or fake reviews.',
        ],
      },
      {
        heading: 'Restricted categories',
        paragraphs: [
          'Regulated goods, financial products, medical claims, weapons, controlled substances, gambling, adult content, and age-restricted products require a jurisdiction-specific decision before they can be permitted.',
        ],
      },
      {
        heading: 'External links',
        paragraphs: [
          'A prohibited item cannot be listed as an external product merely because another platform hosts the checkout.',
        ],
      },
      {
        heading: 'Required decisions',
        unresolved:
          'Jurisdiction-specific restricted categories, escalation standards, and external-link responsibility rules require commerce, safety, and legal approval.',
      },
    ],
  }),
  draftPolicy({
    slug: 'cancellations-returns-refunds',
    title: 'Cancellation, Return, and Refund Policy',
    summary: 'Order cancellation, physical return requests, and how refunds are handled.',
    owners: ['Commerce', 'Finance', 'Legal', 'Support'],
    blockingDecisionIds: ['D-008', 'D-009', 'D-012', 'D-013'],
    sections: [
      {
        heading: 'Current cancellation behavior',
        paragraphs: [
          'The standard buyer cancellation endpoint accepts pending-payment, failed, paid, or processing orders. Shipped, delivered, completed, refunded, or cancelled orders require another support path.',
        ],
      },
      {
        heading: 'Current refund behavior',
        paragraphs: [
          'For a paid eligible cancellation, Lekhon attempts a Razorpay refund. When the request is accepted, the product message states that completion may take 5-7 business days.',
        ],
      },
      {
        heading: 'Physical returns and order problems',
        bullets: [
          'From your order details, choose the affected item, reason and quantity, describe what happened, and select an available resolution. The purchase records the standard return window of at least seven days from recorded delivery. Sellers may offer a longer window.',
          'Eligible clothing and footwear can be returned for fit. Change-of-mind requests on electronics and hygiene items require unopened goods. Food and perishable items accept problem claims. Their change-of-mind returns are unavailable.',
          'For visible damage, wrong items and clothing or footwear claims involving the item, attach a photo or explain why one is unavailable. Describe defects, missing parts or a difference from the listing. For a missing or late delivery, tell us what happened so we can check the order records.',
          'The seller reviews routine requests. Lekhon reviews exceptions, including late and missing delivery claims, reported problems after the standard window, and appeals against seller decisions. Previous purchase and request counts may help Lekhon review the case. The evidence and circumstances determine the decision.',
          'The first physical rollout defaults to seller-paid shipping and handling for eligible returns. After approval, check your order for the seller’s pickup booking or request self-shipping instructions. Keep your courier receipt if you self-ship. The seller records receipt and inspects the item before the case proceeds to refund or replacement.',
          'Lekhon checks replacement stock when you submit your request. If the item is unavailable, contact Customer Care from the return case. They review the buyer’s and seller’s accounts and the evidence before deciding. A switch to a refund is recorded after you agree.',
          'Once an eligible item refund is confirmed, you can follow its status from the return. A confirmed replacement appears as a linked order with no additional charge.',
        ],
      },
      {
        heading: 'Required decisions',
        unresolved:
          'Any buyer-paid exceptions, carrier integration, exchanges, service disputes, digital goods, and the manual refund exceptions require approval before this policy becomes effective.',
      },
    ],
  }),
  draftPolicy({
    slug: 'shipping-digital-services',
    title: 'Shipping, Digital Goods, and Services Policy',
    summary: 'Delivery rules for physical, downloadable, and service products.',
    owners: ['Commerce', 'Legal', 'Support'],
    blockingDecisionIds: ['D-012', 'D-013'],
    sections: [
      {
        heading: 'Physical products',
        bullets: [
          'Sellers provide stock, shipping fee, estimated delivery, courier, and tracking information.',
          'A shipped order can be completed by the buyer or automatically after the configured completion period.',
          'Tracking does not by itself resolve loss, damage, wrong item, or delivery disputes.',
        ],
      },
      {
        heading: 'Digital products',
        bullets: [
          'The current default is five downloads per purchased product.',
          'Generated links expire after 15 minutes.',
          'The seller must keep the purchased file available and lawful.',
        ],
      },
      {
        heading: 'Services',
        bullets: [
          'The listing should state delivery time, revisions, included work, exclusions, and requirements.',
          'The seller can mark an eligible service order delivered.',
        ],
      },
      {
        heading: 'Required decisions',
        unresolved:
          'Shipping service levels, lost/damaged item handling, digital replacement rights, service acceptance, revisions, missed deadlines, and dispute evidence require approval.',
      },
    ],
  }),
  draftPolicy({
    slug: 'payments-payouts',
    title: 'Payments, Fees, Earnings, and Payouts Policy',
    summary: 'How buyer payments and seller earnings currently move through Lekhon.',
    owners: ['Finance', 'Commerce', 'Legal', 'Engineering'],
    blockingDecisionIds: ['D-009', 'D-014', 'D-015'],
    sections: [
      {
        heading: 'Buyer payment',
        paragraphs: [
          'Lekhon uses Razorpay for non-zero marketplace payments. A fully discounted order can be created as a free order. The current minimum non-zero payable amount is INR 1.',
        ],
      },
      {
        heading: 'Seller earnings',
        paragraphs: [
          'Earnings are created per seller from paid order items. Net earnings subtract configured platform and gateway fees and remain pending through the configured hold.',
        ],
      },
      {
        heading: 'Payout',
        paragraphs: [
          'Available earnings totaling at least INR 10 can be requested to the approved seller payout method. A payout can be processed through RazorpayX or queued for manual administrator processing.',
        ],
      },
      {
        heading: 'Required decisions',
        unresolved:
          'Guaranteed processing time, taxes, withholding, reserves, chargebacks, failed transfers, payout corrections, fee-change notice, and reconciliation escalation require approval.',
      },
    ],
  }),
  draftPolicy({
    slug: 'reviews',
    title: 'Reviews Policy',
    summary: 'Rules for verified-purchase reviews and seller replies.',
    owners: ['Commerce', 'Safety', 'Legal'],
    blockingDecisionIds: ['D-002', 'D-020'],
    sections: [
      {
        heading: 'Eligibility',
        paragraphs: [
          'The current product allows one review for a product in a delivered or completed order purchased by the reviewer.',
        ],
      },
      {
        heading: 'Review integrity',
        bullets: [
          "Describe the reviewer's own experience.",
          'Do not trade compensation for a required rating.',
          'Do not disclose private payment, contact, or delivery information.',
          'Do not threaten, harass, impersonate, spam, or post unrelated material.',
        ],
      },
      {
        heading: 'Seller replies',
        paragraphs: [
          "A seller can reply to a review on the seller's product. The reply must follow the same conduct standards.",
        ],
      },
      {
        heading: 'Moderation',
        unresolved:
          'Review reporting, removal reasons, evidence, editing, and appeal standards require final approval.',
      },
    ],
  }),
  draftPolicy({
    slug: 'moderation-appeals',
    title: 'Moderation, Enforcement, and Appeals Policy',
    summary: 'How Lekhon intends to review violations and reconsider enforcement decisions.',
    owners: ['Safety', 'Legal', 'Operations'],
    blockingDecisionIds: ['D-002', 'D-003'],
    sections: [
      {
        heading: 'Possible actions',
        bullets: [
          'Warning.',
          'Content or product removal.',
          'Feature limitation.',
          'Temporary account suspension.',
          'Account deletion or termination.',
          'Seller rejection or revocation.',
          'Preservation or disclosure when legally required.',
        ],
      },
      {
        heading: 'Review factors',
        bullets: [
          'Severity and immediacy of harm.',
          'Evidence and context.',
          'Intent, repetition, and evasion.',
          'Impact on users, buyers, sellers, and platform integrity.',
          'Legal or payment-provider requirements.',
        ],
      },
      {
        heading: 'Appeals',
        paragraphs: [
          'The central appeal form records the decision reference, user explanation, and new evidence. It does not guarantee reversal.',
        ],
        unresolved:
          'Appeal eligibility, deadlines, independent review, response targets, and final-decision rules require approval.',
      },
    ],
  }),
  draftPolicy({
    slug: 'copyright',
    title: 'Copyright and Intellectual Property Policy',
    summary: 'Rights, permissions, notices, removals, and repeat infringement.',
    owners: ['Legal', 'Safety'],
    blockingDecisionIds: ['D-019'],
    sections: [
      {
        heading: 'User responsibility',
        paragraphs: [
          'Users and sellers must own or have permission to use text, images, video, audio, files, templates, branding, and product material they upload or sell.',
        ],
      },
      {
        heading: 'Reporting infringement',
        paragraphs: [
          'The central report form can record the protected work, allegedly infringing material, ownership basis, contact information, and requested action while a dedicated legal notice process is prepared.',
        ],
      },
      {
        heading: 'Counter-notice and repeat infringement',
        unresolved:
          'Formal notice requirements, counter-notice procedure, repeat-infringer criteria, restoration, and jurisdiction-specific legal language require qualified legal review.',
      },
    ],
  }),
  draftPolicy({
    slug: 'guest-accounts',
    title: 'Guest Account Policy',
    summary: 'Temporary guest identity, expiry, and cleanup.',
    owners: ['Product', 'Privacy'],
    blockingDecisionIds: ['D-004', 'D-033'],
    sections: [
      {
        heading: 'Temporary account',
        paragraphs: [
          'A guest account uses an available username and expires 12 hours after creation.',
        ],
      },
      {
        heading: 'Cleanup',
        paragraphs: [
          "The guest cleanup process removes the expired guest's blogs, shorts, comments, notifications, messages, and user record.",
        ],
      },
      {
        heading: 'Limitations',
        paragraphs: [
          'Guest work should not be treated as permanent. Lekhon does not currently provide an automatic guest-to-registered-account conversion workflow.',
        ],
      },
      {
        heading: 'Required decisions',
        unresolved:
          'Guest-to-account conversion, deletion scope, retained records, and cleanup evidence require product, privacy, and engineering approval.',
      },
    ],
  }),
  draftPolicy({
    slug: 'api-terms',
    title: 'API Terms',
    summary: 'Rules for API keys and supported external blog access.',
    owners: ['Engineering', 'Security', 'Legal'],
    blockingDecisionIds: ['D-034'],
    sections: [
      {
        heading: 'Key security',
        bullets: [
          'Keep keys secret and revoke exposed keys.',
          'Do not embed private keys in public client code or mobile bundles.',
          'The account owner is responsible for actions performed with the key until it is revoked.',
        ],
      },
      {
        heading: 'Permitted use',
        paragraphs: [
          'Use supported API routes to read public blogs or create, update, and delete content owned by the authenticated account.',
        ],
      },
      {
        heading: 'Limits and changes',
        unresolved:
          'Formal quotas, versioning, deprecation notice, bulk export, commercial use, and suspension standards require approval.',
      },
    ],
  }),
  draftPolicy({
    slug: 'cookies-local-storage',
    title: 'Cookie and Local Storage Notice',
    summary: 'Browser and device storage currently used to operate Lekhon.',
    owners: ['Privacy', 'Engineering', 'Legal'],
    blockingDecisionIds: ['D-004', 'D-006', 'D-031'],
    sections: [
      {
        heading: 'Authentication and preferences',
        paragraphs: [
          'Lekhon uses browser or app storage for authentication tokens, remember-me state, theme or interface preferences, and selected session behavior.',
        ],
      },
      {
        heading: 'Marketplace and forms',
        bullets: [
          'Guest marketplace cart.',
          'Saved checkout addresses on the current device.',
          'Seller add-product working copy with a one-hour expiry.',
          'Dismissed interface notices and selected temporary state.',
        ],
      },
      {
        heading: 'Controls',
        paragraphs: [
          'Clearing site or app storage signs the user out and removes device-only data. It does not delete the registered account or server-stored content.',
        ],
        unresolved:
          'A complete storage inventory, analytics consent model, and retention table require final privacy review.',
      },
    ],
  }),
  draftPolicy({
    slug: 'accessibility',
    title: 'Accessibility Statement',
    summary: "Lekhon's intended accessibility commitment and issue-reporting path.",
    owners: ['Product', 'Accessibility', 'Engineering'],
    blockingDecisionIds: ['D-030'],
    sections: [
      {
        heading: 'Commitment',
        paragraphs: [
          'Lekhon intends to make core reading, writing, communication, marketplace, account, policy, and support workflows usable with keyboard and assistive technology.',
        ],
      },
      {
        heading: 'Current support goals',
        bullets: [
          'Clear headings and labels.',
          'Keyboard-operable controls.',
          'Visible focus.',
          'Text scaling and responsive layouts.',
          'Color-independent status meaning.',
          'Captions or transcripts for instructional video.',
        ],
      },
      {
        heading: 'Report a barrier',
        paragraphs: [
          'Use Contact Support, choose Other, and include the page, device, browser or app version, assistive technology, expected result, and actual result.',
        ],
        unresolved:
          'The formal conformance target and independent audit schedule require approval.',
      },
    ],
  }),
];

export const getPolicyDocument = (slug) =>
  policyDocuments.find((policy) => policy.slug === slug);
