import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../../services/api';
import { getSafeImageUrl } from '../../utils/safeMediaUrls';
import { useResource, useAction, time, status, root } from './shared';

const checks = {
  seller_store: 'Store eligibility and payout readiness',
  listing_accuracy: 'Listing, price and ordered gallery',
  product_identity: 'Identity, edition or new product rationale',
  category_compliance: 'Applicable category rule, version and outcome',
  origin: 'Maker or batch record and import status',
  delivery: 'Fulfilment configuration and domestic coverage',
  package_contents: 'Verified pack record and photo position',
};
const money = (n) => (n == null ? '—' : '₹' + (n / 100).toFixed(2));
const size = (m) => (m ? m.weightGrams + ' g · ' + [m.lengthMm, m.widthMm, m.heightMm].join(' × ') + ' mm' : '—');
function Proof({ id }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    let local;
    api
      .get(root + '/cases/' + id + '/photo', { responseType: 'blob', signal: controller.signal })
      .then(({ data }) => {
        if (!controller.signal.aborted) {
          local = URL.createObjectURL(data);
          setUrl(local);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setUrl('error');
      });
    return () => {
      controller.abort();
      if (local) URL.revokeObjectURL(local);
    };
  }, [id]);
  return !url ? (
    <p>Loading photo…</p>
  ) : url === 'error' ? (
    <p role="alert">Photo unavailable.</p>
  ) : (
    <img src={url} alt="Private seller response" className="max-h-96 object-contain" />
  );
}
export function Inspection({ data }) {
  const { flag: f, seller, history, previous } = data;
  const {
    product: p,
    declarations: d,
    compilation: { listing },
  } = f.snapshot;
  return (
    <div>
      <section>
        <h2>Seller and store</h2>
        <p>
          {seller.store || 'Store not configured'} · @{seller.seller}
        </p>
        <small>
          {seller.active ? 'Verified seller' : 'Seller check pending'} ·{' '}
          {seller.payout ? 'Payout destination on file' : 'Payout check pending'}
        </small>
        {f.appealOf && (
          <p className="notice">
            Appeal · {f.appealReason} <Link to={'/admin/moderation/' + f.appealOf}>Original decision</Link>
          </p>
        )}
        {f.message && <p>{f.message}</p>}
        {f.answer && <p className="notice">Seller response · {f.answer}</p>}
        {f.proofId && <Proof id={f._id} />}
      </section>
      {previous && (
        <section>
          <h2>Changes since approval</h2>
          {Object.keys(p)
            .filter(
              (k) =>
                !['imagePublicIds', 'thumbnail'].includes(k) &&
                JSON.stringify(p[k]) !== JSON.stringify(previous.product[k])
            )
            .map((k) => (
              <details key={k}>
                <summary>{k}</summary>
                <p>Previously · {JSON.stringify(previous.product[k])}</p>
                <p>Submitted · {JSON.stringify(p[k])}</p>
              </details>
            ))}
          {JSON.stringify(d) !== JSON.stringify(previous.declarations) && (
            <details>
              <summary>Updated declarations</summary>
              <p>Previously · {JSON.stringify(previous.declarations)}</p>
            </details>
          )}
        </section>
      )}
      <section>
        <h2>Buyer preview</h2>
        <small>{(p.catalogue
          ? [p.catalogue.department, p.catalogue.category, p.catalogue.subcategory, p.catalogue.productType].filter(Boolean)
          : []
        ).join(' / ') || p.category.join(' / ')}</small>
        {d.confirmElectronics && f.snapshot.originalCategories &&
          <p>Requested category change from {f.snapshot.originalCategories.join(' / ')} to Electronics</p>}
        <h3>{p.title}</h3>
        <p>{p.description}</p>
        <dl>
          <dt>Brand</dt>
          <dd>{d.brand || 'Unbranded'}</dd>
          <dt>Manufacturer</dt>
          <dd>{d.manufacturer || '—'}</dd>
          <dt>Condition</dt>
          <dd>{d.condition || '—'}</dd>
          <dt>Identifier</dt>
          <dd>{d.identifier || '—'}</dd>
          {p.listingIdentity?.modelNumber && String(p.listingIdentity.modelNumber).trim() ? (
            <>
              <dt>Model number</dt>
              <dd>{p.listingIdentity.modelNumber}</dd>
            </>
          ) : null}
          {p.listingIdentity?.safetyWarning && String(p.listingIdentity.safetyWarning).trim() ? (
            <>
              <dt>Safety warning</dt>
              <dd>{p.listingIdentity.safetyWarning}</dd>
            </>
          ) : null}
          {p.specifications.map((s, i) => (
            <React.Fragment key={i}>
              <dt>{s.key}</dt>
              <dd>{s.value}</dd>
            </React.Fragment>
          ))}
          <dt>Origin</dt>
          <dd>
            {p.countryOfOrigin} · Imported {d.imported}
          </dd>
          <dt>Dispatch</dt>
          <dd>
            {d.dispatch} · {d.domestic ? 'India only' : 'Further check required'}
          </dd>
          <dt>Package</dt>
          <dd>
            {d.packageKind || 'Type missing'} · {d.contents}
          </dd>
          <dt>Returns</dt>
          <dd>{p.physical.returnWindowDays} days</dd>
        </dl>
        {listing.offers.map((o) => (
          <div key={o.variantId}>
            <h3>
              {Object.values(o.options || {}).join(' / ') || 'Standard'} · {money(o.sellingPricePaise)}
            </h3>
            {f.snapshot.categoryRule && <dl>
              {Object.entries(f.snapshot.categoryRule.fields).map(([key, label]) => (
                <React.Fragment key={key}><dt>{label}</dt><dd>{o.categoryDetails?.[key] || 'Missing'}</dd></React.Fragment>
              ))}
            </dl>}
            {listing.photos
              .filter((image) => image.variantId === o.variantId)
              .map((image, i) => (
                <figure key={i}>
                  <img src={getSafeImageUrl(image.url)} alt={image.alt} />
                  <figcaption>
                    {i === 0 ? 'Cover · ' : ''}
                    {image.alt}
                  </figcaption>
                </figure>
              ))}
          </div>
        ))}
        <ul>
          {p.decoration?.highlights?.map((v, i) => (
            <li key={i}>{v}</li>
          ))}
        </ul>
        {p.decoration?.aPlusContent?.length > 0 && (
          <details>
            <summary>Rich content</summary>
            <p>{JSON.stringify(p.decoration.aPlusContent)}</p>
          </details>
        )}
      </section>
      <section>
        <h2>Private offer details</h2>
        <p>Search tags · {p.searchKeywords.join(', ')}</p>
        <p>
          {d.method === 'platform_partner' ? 'Platform partner' : 'Seller managed'} · Dispatch PIN{' '}
          {d.dispatchPincode || 'Missing'}
        </p>
        <p>Selling regions · {d.sellingStates?.join(', ') || 'All of India'}</p>
        <p>Destination PINs · {d.destinationPincodes?.join(', ') || 'To be confirmed'}</p>
        <p>
          Minimum quantity {p.physical.minimumOrderQuantity} · Shipping ₹{p.physical.shippingFee} ·{' '}
          {p.physical.estimatedDeliveryDays} days
        </p>
        {listing.offers.map((o) => (
          <div key={o.variantId}>
            <h3>
              {o.sellerSku} · {o.stock} units
            </h3>
            <dl>
              <dt>MRP</dt>
              <dd>{money(o.mrpPaise)}</dd>
              <dt>Price floor</dt>
              <dd>{money(o.floorPricePaise)}</dd>
              <dt>Item</dt>
              <dd>{size(o.itemMeasurements)}</dd>
              <dt>Packed</dt>
              <dd>{size(o.packageMeasurements)}</dd>
            </dl>
          </div>
        ))}
      </section>
      <section>
        <h2>Activity</h2>
        <ol>
          {history.map((h) => (
            <li className="mb-3" key={h._id}>
              <strong>{h.action}</strong> · Revision {h.revision}
              <small>
                {time(h.createdAt)} · {h.actor || 'System'}
              </small>
              {h.detail?.reason || h.detail?.answer}
              {h.detail?.exception && <p>Exception · {h.detail.exception}</p>}
              {h.detail?.listings?.map((l) => (
                <small key={l.publicId}>{l.publicId}</small>
              ))}
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
export function Actions({ data, reload, actor }) {
  const { flag: f, tier, seller, blocks, sample, evidence, published } = data;
  const senior = tier === 'senior';
  const path = '/cases/' + f._id;
  const { run, busy, feedback } = useAction(reload);
  const [message, write] = useState('');
  const [reasonCode, reason] = useState('accuracy');
  const [confirmed, confirm] = useState(false);
  const [exception, explain] = useState('');
  const [action, choose] = useState('');
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [qaNote, setQaNote] = useState('');
  const decision = (key, extra = {}) =>
    run(path + '/decide', { action: key, version: f.__v, reasonCode, message, confirmed, exception, ...extra });
  const open = f.status !== 'resolved';
  const owned = !f.assignedTo || f.assignedTo === actor;
  const outcomes = {
    request: 'Request information',
    changes: 'Request changes',
    hold: 'Compliance hold',
    reject: 'Reject',
    approve: 'Approve and publish',
    revoke: 'Revoke approval and remove from sale',
  };
  const canVerify = seller.ready && !blocks.length;
  return (
    <aside>
      <section>
        <h2>{data.revoked ? 'Approval revoked' : open ? 'Review decision' : status(f)}</h2>
        {data.revoked && <p role="status">This revision is off sale. Only a newly approved revision can be published.</p>}
        {published && <p role="status">{data.sellerPaused
          ? 'Approved. The seller has paused this listing.'
          : 'Approved and published. No further action is needed.'}</p>}
        <small>
          {f.policyReference} · {f.tier} queue
        </small>
        {open && <p>Due {time(f.slaDeadline)}</p>}
        {open && (
          <div className="bar">
            {f.assignedTo !== actor && f.status !== 'awaiting_seller' && (
              <button disabled={busy} onClick={() => run(path + '/claim', { version: f.__v })}>
                {f.assignedTo ? 'Take over' : 'Claim review'}
              </button>
            )}
            {f.tier === 'junior' && owned && (
              <button disabled={busy} onClick={() => run(path + '/escalate', { version: f.__v })}>
                Escalate
              </button>
            )}
          </div>
        )}
        {feedback}
        <fieldset disabled={busy}>
          {open && owned && f.status !== 'awaiting_seller' && (
            <>
              {!seller.ready && <p className="notice">Store, seller or payout checks are incomplete.</p>}
              {blocks.map((b) => (
                <p className="notice" key={b}>
                  {b}
                </p>
              ))}
              {f.appealOf && (
                <label>
                  If you made the original decision, explain why another senior cannot review it
                  <textarea value={exception} maxLength={800} onChange={(e) => explain(e.target.value)} />
                </label>
              )}
              {evidence ? (
                <details>
                  <summary>Verified through {time(evidence.validUntil)}</summary>
                  {evidence.categoryReviews?.filter(row => row.categoryReference).map(row =>
                    <p key={row.variantId}>{row.variantId} · {row.ruleVersion} · {row.categoryReference}</p>)}
                  {Object.entries(evidence.checks).map(([k, v]) => (
                    <p key={k}>
                      <strong>{checks[k]}</strong> · {v}
                    </p>
                  ))}
                </details>
              ) : senior ? (
                <details open={canVerify}>
                  <summary>Verify evidence</summary>
                  {!data.registrar && <p className="notice">Evidence registrar connection required.</p>}
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const fields = new FormData(e.currentTarget);
                      decision('verify', {
                        confirmed: true,
                        checks: Object.fromEntries(Object.keys(checks).map((k) => [k, fields.get(k)])),
                        dispatchPincode: fields.get('dispatch'),
                        destinationPincodes: fields.get('destinations'),
                        offers: fields.getAll('variants').map((variantId, i) => ({
                          variantId,
                          packPhoto: Number(fields.get('pack' + i)),
                          result: fields.get('result' + i),
                          ...(f.snapshot.categoryRule && {
                            ruleVersion: f.snapshot.categoryRule.version,
                            categoryConfirmed: fields.has('reviewed' + i),
                            categoryReference: fields.get('reference' + i),
                          }),
                        })),
                        variants: fields.getAll('variants'),
                        validUntil: new Date(fields.get('until')).toISOString(),
                      });
                    }}
                  >
                    <p className="muted">
                      Record the source, date and finding for each check. Keep bank and identity details out.
                    </p>
                    {Object.entries(checks).map(([key, label]) => (
                      <label key={key}>
                        {label}
                        <textarea name={key} rows="2" minLength={6} maxLength={300} required />
                      </label>
                    ))}
                    <label>
                      Verified dispatch PIN
                      <input name="dispatch" inputMode="numeric" required pattern="[1-9][0-9]{5}" />
                    </label>
                    <label>
                      Verified destination PINs
                      <textarea name="destinations" required placeholder="Copy from the fulfilment record" />
                    </label>
                    {f.snapshot.compilation.listing.offers.map((o, i) => (
                      <fieldset key={o.variantId}>
                        <legend>{o.sellerSku}</legend>
                        <label>
                          Category requirement
                          <select name={'result' + i} required defaultValue="">
                            <option value="">Choose result</option>
                            <option value="verified">Evidence verified</option>
                            {!f.snapshot.categoryRule && <option value="inapplicable">Not applicable, reason recorded</option>}
                          </select>
                        </label>
                        {f.snapshot.categoryRule && <>
                          <p>{f.snapshot.categoryRule.review} Put unresolved requirements on hold.</p>
                          <label>Evidence reference for {o.sellerSku}
                            <input name={'reference' + i} required minLength={6} maxLength={160} />
                          </label>
                          <label>
                            <input type="checkbox" name={'reviewed' + i} required />
                            I checked this item against {f.snapshot.categoryRule.version}.
                          </label>
                        </>}
                        <label>
                          Photo confirming contents
                          <select name={'pack' + i} required defaultValue="">
                            <option value="">Choose a photo</option>
                            {f.snapshot.compilation.listing.photos
                              .filter((p) => p.variantId === o.variantId)
                              .map((p, index) => (
                                <option key={index} value={index}>
                                  {index + 1} · {p.alt}
                                </option>
                              ))}
                          </select>
                        </label>
                        <label>
                          <input type="checkbox" name="variants" value={o.variantId} required />
                          Terms, gallery, pack and category verified
                        </label>
                      </fieldset>
                    ))}
                    <label>
                      Earliest expiry or recheck
                      <input type="datetime-local" name="until" required />
                    </label>
                    <button disabled={!canVerify || !data.registrar}>Register evidence</button>
                  </form>
                </details>
              ) : (
                <p className="notice">An admin must verify evidence before approval.</p>
              )}
              <label>
                <input type="checkbox" checked={confirmed} onChange={(e) => confirm(e.target.checked)} />I verified
                this revision and all enabled offers.
              </label>
              <button
                className="primary"
                disabled={!confirmed || !canVerify || !evidence}
                onClick={() => choose('approve')}
              >
                Approve and publish
              </button>
              <div className="bar">
                {['request', 'changes', 'hold', 'reject'].map((k) => (
                  <button key={k} onClick={() => choose(k)}>
                    {outcomes[k]}
                  </button>
                ))}
              </div>
            </>
          )}
          {senior && published && !action && (
            <button type="button" onClick={() => { write(''); setConfirmRevoke(false); choose('revoke'); }}>
              Revoke approval…
            </button>
          )}
          {action && (
            <form
              className="notice"
              onSubmit={(e) => {
                e.preventDefault();
                if (action === 'revoke') {
                  if (confirmRevoke && published && message.trim()) run(path + '/revoke', { message, confirmRevoke });
                }
                else decision(action);
              }}
            >
              <h3>{outcomes[action]}?</h3>
              {action !== 'approve' && (
                <>
                  {action !== 'revoke' && <label>
                    Reason
                    <select value={reasonCode} onChange={(e) => reason(e.target.value)}>
                      {[
                        'accuracy',
                        'category',
                        'origin',
                        'delivery',
                        'eligibility',
                        'packaging',
                        'photos',
                        'other',
                      ].map((c) => (
                        <option key={c}>{c}</option>
                      ))}
                    </select>
                  </label>}
                  {action === 'revoke' && (
                    <label>
                      <input type="checkbox" required checked={confirmRevoke}
                        onChange={e => setConfirmRevoke(e.target.checked)} />
                      I understand buyers will lose access to this listing. The seller cannot reactivate it without a new review.
                    </label>
                  )}
                  <label>
                    {['hold', 'revoke'].includes(action) ? 'Internal reason' : 'Message to seller'}
                    <textarea
                      required
                      rows="4"
                      maxLength={800}
                      value={message}
                      onChange={(e) => write(e.target.value)}
                    />
                  </label>
                </>
              )}
              <div className="bar">
                <button className="primary" disabled={(action === 'approve' && !confirmed) ||
                  (action === 'revoke' && (!confirmRevoke || !message.trim()))}>
                  {action === 'revoke' ? 'Revoke approval and remove from sale' : 'Confirm'}
                </button>
                <button type="button" onClick={() => choose('')}>
                  Cancel
                </button>
              </div>
            </form>
          )}
          {sample && !sample.checkedBy && (
            <section>
              <h2>Quality assurance</h2>
              <label>
                Review notes
                <textarea value={qaNote} onChange={(e) => setQaNote(e.target.value)} />
              </label>
              <div className="bar">
                {[true, false].map((agrees) => (
                  <button
                    disabled={!qaNote.trim()}
                    key={String(agrees)}
                    onClick={() => run(path + '/qa', { message: qaNote, agrees })}
                  >
                    {agrees ? 'Agree' : 'Disagree'}
                  </button>
                ))}
              </div>
            </section>
          )}
        </fieldset>
      </section>
    </aside>
  );
}
export default function Review({ id, actor }) {
  const { data, placeholder, reload } = useResource('/cases/' + id);
  const { run, busy, feedback } = useAction(reload);
  if (data?.claimOnly)
    return (
      <>
        <Link to="/admin/moderation?view=queue">Product verification</Link>
        <h1>{data.title}</h1>
        {feedback}
        {data.awaiting ? (
          <p>Awaiting seller response</p>
        ) : (
          <button disabled={busy} onClick={() => run('/cases/' + id + '/claim', { version: data.version })}>
            Claim review
          </button>
        )}
        <button disabled={busy} onClick={() => run('/cases/' + id + '/escalate', { version: data.version })}>
          Escalate
        </button>
      </>
    );
  return (
    <>
      <Link to="/admin/moderation?view=queue">Product verification</Link>
      {!data ? (
        placeholder
      ) : (
        <>
          <h1>{data.flag.title}</h1>
          <div className="bar">
            {data.revoked ? 'Approval revoked' : status(data.flag)} · Revision {data.flag.revision} · {data.flag.source}
            <button onClick={reload}>Reload</button>
          </div>
          <div className="review">
            <Inspection data={data} />
            <Actions key={`${data.flag._id}:${data.flag.__v}:${data.revoked}`} {...{ data, reload, actor }} />
          </div>
        </>
      )}
    </>
  );
}
