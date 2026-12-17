# Add Product Wizard — Integration Notes (Round 2)

This round fixes the issues you flagged and wires the wizard's newer fields
into the **exact** contract your real `ProductDetail.js` already expects
(discovered by reading the file you sent — see "The decoration payload"
below). It also integrates the `AplusContentManager` prototype you sent,
scoped down to what actually renders on the real page today.

## Where this still lives
Same as last round: drop the whole `add-product/` folder in place of
`src/pages/AddProduct.js` → `src/pages/add-product/`. No path changes since
round 1.

## What changed, mapped to your list

1. **Variants — multiple attributes, per-variant photos.** `VariantsStep.jsx`
   is rewritten: up to 3 variant attributes (was capped at 2), attribute
   names are a dropdown with presets (Size, Color, Material, Style, Storage,
   Pack, Flavor, or Custom) that also offer quick-add option chips (e.g.
   picking "Size" suggests XS–XXL). Each variant combination is now its own
   expandable card with **its own** cover + gallery photos (dashed-border
   upload, up to 4 images), not a dropdown into the shared gallery. A "Copy
   product photos" button seeds a variant's photos from the main gallery as
   a starting point.

2. **Required-field asterisks.** Audited every step. Now marked required
   (and actually validated, not just decorative): Product Type, Title, at
   least 1 product image, Condition, Country of Origin, Identifier Value
   (only when an identifier type is chosen), Selling Price (unless Free),
   Currency, Weight/Dimensions/Stock for physical, Delivery Time for
   service, URL for external links, and the file upload for digital
   products (this was previously unvalidated — a digital product could
   publish with no file attached; fixed).

3. **Dropdowns added.** Country of Origin and Warranty are now a preset
   dropdown with a "Custom…" fallback (`PresetSelect` in
   `FormPrimitives.jsx`). Currency is a real dropdown (INR/USD/EUR/GBP) —
   previously fixed to INR with no UI. Variant attribute names use the same
   preset-dropdown pattern.

4. **Stepper redesigned.** `StepperNav.jsx` is now one horizontal line for
   every screen size: only the *current* step shows its number + full
   title; every other step collapses to a small circle (a checkmark once
   you're past it) connected by a thin line. No more separate mobile-pills
   vs. desktop-list — moving forward visibly shrinks the step behind you and
   expands the new current one, exactly as you described.

5. **Save now saves everything.** `useProductWorkingCopy.js` no longer
   scopes a Save click to "just this step" — clicking Save on step 5 now
   persists the entire form (steps 1–5), not just step 5's fields. This was
   a real bug in round 1 (steps you never explicitly clicked Save on could
   be silently dropped from the local backup).

6. **Live preview replaced with a real page preview.** The always-on sidebar
   and mobile floating button are gone. There's now one "Preview" button in
   the header (and another inside Review & Publish) that opens
   `ProductPagePreview.jsx` — a full mock of the actual product detail page:
   gallery, title/brand/price, variant swatches, About-this-item bullets,
   description, A+ content (rendered through the same module renderer as
   the editor), specifications/additional-info tables, safety warning,
   warranty, and your Q&A. Includes a desktop/mobile width toggle.

7. **Review & Publish rewritten.** Every section (overview, attributes,
   images, variants, marketing, A+ content) is now summarized with real
   values instead of a handful of tiles. Variants show inside a native
   `<details>` dropdown — click the summary line to expand the full list of
   combinations with stock/price/photo per row.

8. **Dashed borders everywhere images get uploaded** — main gallery, digital
   file drop zone, per-variant photos, and every A+ image field now share
   one `uploadCls` style constant in `constants.js`.

9. **Visual pass toward Apple-style minimalism.** Refined the three shared
   style constants (`inputCls`, `sectionCls`, `cardCls`) — softer border
   opacity, larger corner radius, a quiet shadow instead of hard borders.
   Because every step/component reads these from `constants.js`, this one
   change cascades through the whole wizard without touching each file.

## The `decoration` payload — why publish was likely failing

I read your real `ProductDetail.js`. It already has a fully-built renderer
(`renderAPlusModule`, the `highlights`/`faqs` derivation, `additionalRows`)
that expects specific fields **nested under `product.decoration`**:

```
product.decoration.highlights    -> string[]      "About this item" bullets
product.decoration.faqs          -> {question, answer}[]
product.decoration.aPlusContent  -> Module[]       see shapes below
product.decoration.promoBanner / .badges  (already existed pre-round-1)
```

Round 1's `handleSave` sent bullet points and A+ content as their own
top-level FormData fields (`bulletPoints`, `aplusContent`) instead of inside
`decoration` — so even if your backend accepted the request, none of that
would have reached the real renderer. **This is fixed now** — `handleSave`
sends one `decoration` JSON field: `{ promoBanner, badges, highlights, faqs, aPlusContent }`.

I also rewrote the A+ module shapes to match `renderAPlusModule` exactly:

```
{ type: 'hero', image, headline, subtext }
{ type: 'imageText', image, heading, body, imagePosition }
{ type: 'imageGrid', images: [{ src, caption }] }
{ type: 'comparisonChart', headers: string[], rows: [{ label, values }] }
{ type: 'textBlock', heading, body }
{ type: 'video', videoUrl, caption }   <- new, see ProductDetail.js patch below
```

`image`/`src` values are sent as `{ __upload: N }` placeholders; the actual
files ride along as repeated `aplusImages` (A+ content) and `variantImages`
(per-variant photos) fields in the same multipart request. **Your backend
needs to resolve each `__upload: N` into the Nth uploaded file's stored URL**
before saving — this was already true in round 1, unchanged here.

### If publish is still failing after this fix

I can't see your backend, so I can't confirm the exact cause, but the two
most likely culprits, in order:

1. **Multer "unexpected field" rejection.** If your seller-product route
   uses `upload.fields([...])` with a fixed list of allowed field names,
   `aplusImages` and the new `variantImages` field need to be added to that
   list, or multer will reject the entire request with a 400 before your
   route handler ever runs.
2. **Response shape mismatch.** `handleSave` reads `data.product._id` from
   the create-product response to then upload a digital file. If your
   endpoint returns the product a different way (e.g. `data._id` directly),
   this throws client-side after the product is *already* created, and
   you'd see a generic "Failed to save product" message despite the product
   existing in the database.

Share the seller product-creation route (and its multer config) and I can
pinpoint and fix this exactly instead of guessing.

## A+ Content Manager — what I did with the zip you sent

Your `AplusContentManager` prototype is a full Amazon Seller Central-style
tool: a separate project manager, 18 Standard + 19 Premium module layouts,
hotspots, carousels, an "Apply to ASINs" step, and an approval workflow —
built as its own standalone app, not wired to any product's real data.

I did **not** port it wholesale, for one concrete reason: your real
`ProductDetail.js` only knows how to render 5 module shapes (above). Adding
19 fancy premium layouts to the editor that the live page can't render would
mean sellers build content buyers never see — a worse bug than the one
you're asking me to fix.

What I did instead:
- Kept your wizard's own step-based A+ editor (`aplus/` folder), rebuilt so
  every module type maps 1:1 to what `ProductDetail.js` already renders.
- **Premium is fully unlocked** — no paywall, no "upgrade" button, per your
  instruction. `aplusTier` (Basic = fixed 970px canvas / Premium = full
  viewport width) is just a free style choice now.
- Added one genuinely new module — **Video** — plus wired your existing
  (already built, previously unused) `decoration.faqs` accordion into the
  wizard as a "Frequently Asked Questions" editor on the Marketing step.
- Took the dashed-border upload-zone styling from your prototype's CSS and
  applied it wizard-wide (see point 8 above).

If you want the richer Standard/Premium module *names* (Four Images & Text,
Navigation Carousel, background-image overlays, etc.) from the prototype,
that's straightforward to add to the picker — but only pays off once
`ProductDetail.js`'s renderer is extended to draw them too. Let me know and
I'll scope that as its own pass. The "Apply to ASINs across many products"
and approval-workflow parts of the prototype are a seller-console feature
(reusing one piece of content across many listings), architecturally
separate from a single product's creation flow — flagging it as a distinct
possible feature rather than folding it into this wizard.

## ProductDetail.js — small additive patch (attached)

Your file already renders `additionalRows`, warranty, and A+ content — it's
much closer to "Amazon-like" than a from-scratch rebuild would suggest. I
made three small, additive edits (nothing removed or restructured):

1. `additionalRows` now also shows Brand, Manufacturer, Model number,
   Condition, and the product identifier (UPC/EAN/etc.) when present.
2. `renderAPlusModule` gained the `video` case described above (uses your
   existing `getSafeHttpUrl` + `FaExternalLinkAlt` — no new imports).
3. A new "Safety Warning" section renders next to "Warranty & Support" when
   `product.safetyWarning` is set.

**Not done** (flagging clearly rather than rushing it): an interactive
variant selector (swatches that swap the gallery/price/stock) isn't in
`ProductDetail.js` yet — buyers can't currently pick Size/Color on a
variant-enabled product. That's a real feature (state management + gallery
switching), not a small patch. Let me know if you want that as the next
piece of work — the "how it'll look" preview in the wizard shows variant
options as static labels for now, not an interactive picker.

## Manual Search Tags

Add Product and Edit Product save private `searchKeywords` on the seller's MongoDB product record. The API accepts a string array or the equivalent multipart JSON array and limits the total normalized term text to 250 UTF-8 bytes. An omitted field preserves stored tags on update. An empty array clears them. Legacy listings can leave the field absent. Device-local Save is independent of server Save Draft and Publish.

Search Tags is the only tag field in the listing forms. Legacy public `tags` values stay available to existing consumers. Restoring an older device draft with only general tags puts those terms into Search Tags for the seller to review.

Search indexing and query matching can consume the stored aliases in the Search & Discovery phase. Search Tags are entered manually.

## Still open from round 1
- Backend schema/migrations for the newer fields (brand, manufacturer,
  model number, condition, identifiers, variants).
- `/ai/product-listing` needs a `bulletPoints` target returning
  `{ bulletPoints: [...] }`, or that one AI button just no-ops gracefully.
- A+ module reordering is up/down buttons, not drag-and-drop, to avoid
  adding a DnD dependency without checking with you first.
