# Phase 23.6c and seller dashboard manual checks

Use the local development app for these changes. Localhost can still connect to genuine development data. Use a normal window for the seller and a separate browser profile or private window for the admin. Keep live billing, real advertising and automatic payouts disabled.

## First pass with existing accounts

Use this section to check the interface without publishing a store, uploading evidence or changing an account. Mark a check **blocked** if the records needed for it do not exist. Do not create orders, change verification or approve a listing to produce a badge.

### 1. Seller navigation

- [ ] Open [Seller dashboard](http://localhost:3000/seller/dashboard) in a new seller tab. Note Orders awaiting action. This is the paid and processing order count. The bell counts unread notifications separately.
- [ ] At 768, 820 and 1023 px, start with the sidebar collapsed in a fresh session. Use **Expand sidebar** at the top. All eight section labels should appear. Collapse it again. The current page, selected section and scrollable controls should remain usable.
- [ ] At 1024 and 1440 px, a fresh session starts expanded. Toggle it with the mouse and with Tab then Enter or Space. Check that focus stays visible. Leave it expanded, switch to the tablet width and confirm the tablet choice is independent. With session storage available, refresh in the same tab and check the choice survives.
- [ ] Compare collapsed and expanded Orders. Zero should have no badge. One should be a red dot when collapsed and a red **1** beside the label when expanded. Multiple items should show the exact number in both views. Check that the badge does not obscure the icon, clip at the edge or appear twice.
- [ ] At 767 px and 360 px, the bottom navigation replaces the sidebar. Compare the Orders number with the desktop number. Open **More** and choose Settings. Its shortcut should replace the fourth tab. Alerts on hidden sections belong to More. The compact Settings tabs have no notification badges.
- [ ] Open Earnings and Add listing without entering anything. Verify the Orders count is still visible on both screens after loading. Return without creating or saving a listing.
- [ ] Repeat the toggle in light and dark mode, with reduced motion enabled and on a touch device if available. Restore your original preferences. Check the 768 px layout for horizontal page overflow and inaccessible actions.

### 2. Store profile and visitor view

- [ ] Open [Settings](http://localhost:3000/seller/dashboard?section=settings). Check the six controls below the top bar. They show text beside icons when space permits. With only icons visible, tapping each should show the matching panel. Try Left, Right, Home and End on the keyboard.
- [ ] Open **Store profile → Edit profile**. Check store photo, banner, banner guide, name, title, About, public location, brand story and social links. Use only ordinary public artwork for a preview. Try Remove then Undo. An oversized image above 5 MiB should show an error.
- [ ] Change some text, switch to Seller details and return. Check your unsaved text remains. Select **Cancel**. Reopen the editor and confirm the original values. Do not press Save changes during this pass.
- [ ] Open **View store**. Inspect the same public URL from the admin window as a visitor. Both views should show the existing branding without a banner guide, upload controls, or private identity and payout fields.

### 3. Seller verification, payouts and inventory

- [ ] Open **Seller details**. Inspect the business information. Private identifiers in the summary should be masked. **Manage seller changes** should open inside Settings.
- [ ] Open **Verification**. Check application status, review attempt and document history. An older approval without linked evidence should show that limitation. **Document history is unavailable** indicates a read failure and needs investigation.
- [ ] Select **Check advertising access**. Expect **Simulation only** in the development simulator. Missing required checks should keep **New campaign** disabled. Do not create a campaign. Press browser Back once to return to Verification.
- [ ] Select **Manage verification**. Check the **Currently approved** summary against Seller details. With no open request, expect **PAN and proof** and a selector for the other changes. A blank replacement input should have a separate saved value above it. Never type a masked number into an input. With a pending request, expect **Request under review** instead. No Home detour. Leave without submitting. The [old change link](http://localhost:3000/become-seller?change=1) should also open the verification flow for an approved seller.
- [ ] Choose **Phone number**. Expect a new number, reason and confirmation. No upload should be required. Choose **Identity document** and expect one private file. Try an ordinary non-personal sample image locally. Check preview, replacement, removal and the 3 MB limit. Leave without submitting.
- [ ] In **Payout details**, verify the UPI name is masked and the handle after @ is visible. Use **View earnings**, then browser Back once. Never press Request payout. **Manage payout changes** should start with **Payout destination** or show the existing request.
- [ ] If editable, change the payment method selection without entering any bank data. Try Back, then **Keep editing**. The selection should remain. Try Back and **Discard and leave**. The old approved method should remain. No submission or new review should appear.
- [ ] In **Inventory checks**, compare the active physical listings against Listings. Look for a reason per item or an approved Offer count. A legacy listing can be active and still need quality review. Check **Manage listings** and press Back once.
- [ ] Open **Account preferences**. Check Notification preferences and Sign-in and security. Return after each without changing the account.
- [ ] Optional reload check. In browser developer tools open Network, enable Preserve log, filter to document requests and clear it. Use the three internal links to Advertising, Earnings and Listings. They should change the route without loading a new HTML document. API requests are expected. Do not share a network export.

### 4. Admin and access boundaries

- [ ] In the admin window, open [Admin dashboard](http://localhost:3000/admin) and select **Sellers → New applications → Approved**. Expand the existing seller by clicking the row. Verify the username, approval and attempt information against the seller view. **Legacy record** is expected for a missing attempt. Never press **Revoke Badge** as a test. It can pause all products.
- [ ] Switch to **Seller changes → Pending**, then **All**. A cancelled form must not create a request. An empty queue is valid. A load failure is not an empty queue. The two queues should display their own records.
- [ ] In the seller-only window, visit the admin URL. No admin seller records, private files or review controls should be accessible. In the admin window, visiting the public store must not reveal the seller’s private payout or verification data.

## Second pass only for intended changes or a dedicated test environment

These steps change records. Skip them on genuine accounts during routine UI review. Use isolated test storage for rehearsals. A real review requires authorized genuine evidence and an independent decision. Never upload invented identity records. The server assigns a case reference to each submitted attempt.

1. **Store publishing.** With an authorized test store, save both images and text together. Refresh the public page and check the store photo and title. The personal account photo should stay unchanged. Try a stale edit in a second tab. It should request a refresh instead of overwriting the newer profile.
2. **Change request.** Only when a review is intended and private storage safeguards are ready, choose one change, confirm its requirements and check that unrelated information stays out of the request. Try a wrong GST state or check digit, then confirm focus and the red border move to the problem field. Correct it and check for a cleared border. Use Submit for review once. Confirm a single pending request in both seller panels and the admin Seller changes queue. The approved details must stay active. An existing approved seller cannot test first-time onboarding on that same account.
3. **Private review.** Open a pending request in a separate authorized admin session. Check the request type, previous and proposed values, seller’s reason and automatic reference. Use Show on a relevant field, then Hide. Repeat and wait 30 seconds. Confirm it masks again. Load documents should show previews without an extra login. Enlarge an image and check the PDF viewer. Hide documents, collapse the row, switch tabs and wait for expiry in separate tests. Confirm each clears the previews. Verify a failed preview offers Retry preview. A phone request should have no document controls.
4. **Decision paths.** Approve should be unavailable until all required files load. Confirm independent ownership only after actual review. Needs info displays a text field for each selected document, or one question for phone changes. Reject requires one reason. Test blank notes, cancellation and final authentication. Verify the seller receives the specific notes in Settings. Withdrawal and denial must preserve existing approved details. On correction, verify the new attempt has a different reference, and history retains the original. No action grants automatic advertising clearance.
5. **Approved inventory.** Use an independently approved, in-stock physical Offer with matching listing, variant, price and valid review. Check Inventory checks shows the approved count. Confirm held, expired or mismatched records remain excluded. Seller approval alone cannot establish this result.

## What to report

Record the step number, role, viewport width, light or dark mode, expected result and actual result. Mark missing data as blocked. Crop or redact personal details, bank data, identifiers and private links from screenshots. For deeper backend checks see the [seller verification runbook](seller-verification-runbook.md).
