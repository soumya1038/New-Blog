import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../services/api';

const surface = 'rounded-xl border border-[var(--border-color)] p-4';
const field = 'mt-1 block w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-primary)] px-3 py-2';
const button = 'min-h-11 rounded-lg border border-[var(--border-color)] px-3 py-2 font-medium disabled:opacity-50';
const primary = `${button} bg-violet-700 text-white`;
export const statusLabels = {
  requested: 'Awaiting seller review',
  under_review: 'Under Lekhon review',
  approved: 'Request approved',
  rejected: 'Request declined',
  pickup_scheduled: 'Pickup scheduled',
  pickup_collected: 'Courier collected item',
  self_ship_requested: 'Waiting for self-shipping instructions',
  awaiting_self_shipment: 'Ready to self-ship',
  self_shipped: 'Buyer shipped item',
  received: 'Received for inspection',
  inspection_review: 'Collection or inspection under Lekhon review',
  ready_for_resolution: 'Inspection passed · Resolution pending',
  inspection_declined: 'Return stopped after Lekhon review',
  replacement_customer_care: 'Replacement unavailable · Customer Care',
  replacement_case_declined: 'Return closed by Customer Care',
  replacement_order_created: 'Replacement order created',
  refund_pending: 'Refund in progress',
  refund_failed: 'Refund needs Finance review',
  refunded: 'Item refund complete',
};
const actionLabels = {
  approve: 'Approve request',
  reject: 'Decline request',
  appeal: 'Ask Lekhon to review',
  request_self_ship: 'Request self-shipping',
  schedule_pickup: 'Record or update pickup booking',
  reopen_pickup: 'Record cancelled or missed pickup',
  record_pickup: 'Confirm courier collected item',
  authorize_self_ship: 'Provide self-shipping instructions',
  submit_tracking: 'Submit tracking reference',
  record_receipt: 'Record items received',
  report_collection_problem: 'Report a collection problem',
  flag_inspection: 'Send inspection issue to Lekhon',
  accept_inspection: 'Confirm inspection passed',
  resolve_inspection: 'Clear inspection exception',
  decline_inspection: 'Close return after review',
  refer_unavailable_replacement: 'Refer unavailable replacement to Customer Care',
  reply_to_customer_care: 'Reply to Customer Care',
  record_customer_care_update: 'Post a Customer Care update',
  request_seller_input: 'Ask the seller for their account',
  resume_replacement: 'Resume the replacement',
  record_agreed_refund: 'Record buyer’s agreement to a refund',
  decline_replacement_case: 'Close the request after review',
};
const eventLabels = {
  schedule_pickup: 'Pickup booking recorded',
  reopen_pickup: 'Pickup cancelled or missed',
  authorize_self_ship: 'Self-shipping instructions provided',
  flag_inspection: 'Inspection issue referred to Lekhon',
  refer_unavailable_replacement: 'Replacement referred to Customer Care',
  replacement_unavailable_at_request: 'Replacement unavailable when requested',
  reply_to_customer_care: 'Reply to Customer Care',
  record_customer_care_update: 'Customer Care update',
  request_seller_input: 'Customer Care requested the seller’s account',
  resume_replacement: 'Replacement resumed',
  record_agreed_refund: 'Buyer agreed to a refund',
  decline_replacement_case: 'Customer Care closed the request',
  create_replacement: 'Replacement stock reserved and order created',
  replacement_stock_changed: 'Replacement stock changed · With Customer Care',
  issue_item_refund: 'Item refund confirmed by Finance',
  complete_item_refund: 'Item refund completed',
  provider_refund_failed: 'Gateway reported refund failure',
};
const statusHelp = {
  approved: 'Your seller can arrange courier pickup. You can also request self-shipping before pickup is booked.',
  pickup_scheduled: 'Use the latest booking below to prepare for pickup.',
  self_ship_requested: 'Wait for the seller’s return address and instructions before sending the item.',
  awaiting_self_shipment: 'Follow the latest instructions below. Keep your courier receipt and enter the tracking reference.',
  ready_for_resolution: 'The inspection is complete. The resolution is pending.',
  replacement_customer_care: 'The replacement is unavailable. Use Reply to Customer Care to share your account. Customer Care will review both sides and the evidence here.',
};
const noteLabels = {
  appeal: 'Why should Lekhon review this decision?',
  authorize_self_ship: 'Business return address and packing instructions',
  schedule_pickup: 'Carrier name and pickup instructions',
  reopen_pickup: 'What happened to the previous pickup booking?',
  record_pickup: 'What confirms that the courier collected the item?',
  request_self_ship: 'Tell the seller how you plan to self-ship',
  submit_tracking: 'Courier name and shipping details',
  record_receipt: 'What arrived and how was receipt confirmed?',
  report_collection_problem: 'What went wrong with collection or delivery?',
  flag_inspection: 'What did the inspection find?',
  accept_inspection: 'Record the inspection findings',
  resolve_inspection: 'Record the findings that resolve the exception',
  decline_inspection: 'Explain why the return cannot proceed',
  refer_unavailable_replacement: 'Explain the replacement stock issue',
  reply_to_customer_care: 'Your message to Customer Care',
  record_customer_care_update: 'Update for the buyer',
  request_seller_input: 'Question or update for the seller',
  resume_replacement: 'Explain how the replacement can proceed',
  record_agreed_refund: 'Record how the buyer confirmed the refund',
  decline_replacement_case: 'Explain the decision to the buyer and seller',
};
const resolutionLabels = { refund: 'Refund', replacement: 'Replacement' };
const dateTime = value => new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
const money = (minor, currency) => new Intl.NumberFormat('en-IN', { style: 'currency', currency }).format(minor / 100);
const errorText = (error, fallback) => error.response?.data?.message || fallback;

function ReturnForm({ orderId, item, onSubmitted }) {
  const [reason, setReason] = useState('');
  const [hasPhoto, setHasPhoto] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const choice = item.policy.reasons.find(option => option.id === reason);

  const submit = async event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const photo = form.get('photo');
    if (!photo?.name) form.delete('photo');
    if (photo?.size > 4 * 1024 * 1024) {
      setError('Choose a photo of 4 MB or less.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const body = form.has('photo') ? form : Object.fromEntries(form);
      const { data } = await api.post(`/order-returns/order/${orderId}/item/${item.id}`, body);
      onSubmitted(data.return);
    } catch (failure) {
      setError(errorText(failure, 'Your request could not be submitted. Try again.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <details className={surface}>
      <summary className="cursor-pointer font-semibold">Request a return or report a problem · {item.title}</summary>
      <p className="mt-2 text-[var(--text-secondary)]">
        {item.policy.deadline
          ? `Standard request deadline: ${dateTime(item.policy.deadline)}.`
          : `The standard return window is ${item.policy.windowDays} days from recorded delivery.`}
        {' '}You can still report an order problem for review.
      </p>
      <form onSubmit={submit} className="mt-4">
        <fieldset disabled={busy} className="grid gap-4">
          <label>
            Reason
            <select name="reason" className={field} value={reason} required onChange={event => {
              setReason(event.target.value);
              setHasPhoto(false);
            }}>
              <option value="">Choose a reason</option>
              {item.policy.reasons.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
            </select>
          </label>
          {choice && (
            <div key={choice.id} className="grid gap-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <label>
                  Affected quantity
                  <input className={field} name="quantity" type="number" min="1" max={item.quantity} defaultValue="1" required />
                </label>
                <label>
                  Preferred resolution
                  <select className={field} name="resolution" required defaultValue={choice.resolutions.length === 1 ? 'refund' : ''}>
                    {choice.resolutions.length > 1 && <option value="">Choose a resolution</option>}
                    {choice.resolutions.map(value => <option key={value} value={value}>{resolutionLabels[value]}</option>)}
                  </select>
                </label>
              </div>
              {choice.conditions.length > 0 && (
                <label>
                  Item condition
                  <select className={field} name="condition" required defaultValue="">
                    <option value="">Choose the item condition</option>
                    {choice.conditions.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
                  </select>
                </label>
              )}
              <label>
                What happened?
                <span className="block text-[var(--text-secondary)]">{choice.guidance}</span>
                <textarea className={field} name="details" rows="3" required minLength="8" maxLength="1000" />
              </label>
              {choice.evidence !== 'delivery' && (
                <label>
                  {choice.evidence === 'photo' ? 'Photo evidence or an explanation' : 'Photo evidence (optional)'}
                  <span className="block text-[var(--text-secondary)]">One JPEG, PNG or WebP up to 4 MB. Keep personal information out of the photo.</span>
                  <input type="file" name="photo" className={field} accept="image/jpeg,image/png,image/webp"
                    onChange={event => setHasPhoto(Boolean(event.target.files.length))} />
                </label>
              )}
              {choice.evidence === 'photo' && !hasPhoto && (
                <label>
                  If you cannot attach a photo, tell us why
                  <input className={field} name="photoUnavailable" required minLength="8" maxLength="300" />
                </label>
              )}
              <p className="text-[var(--text-secondary)]">
                {choice.review || (choice.evidence === 'photo' && !hasPhoto)
                  ? 'Lekhon will review this request.' : 'Your seller reviews routine requests.'}
                {choice.resolutions.includes('replacement') && ' If you choose an unavailable replacement, Customer Care will review the case.'}
              </p>
              <button type="submit" className={`${primary} justify-self-start`}>
                {busy ? 'Submitting…' : 'Submit request'}
              </button>
            </div>
          )}
        </fieldset>
        {error && <p className="mt-3" role="alert">{error}</p>}
      </form>
    </details>
  );
}

function ReturnCase({ record, onUpdate }) {
  const [action, setAction] = useState('');
  const [note, setNote] = useState('');
  const [history, setHistory] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const path = `/order-returns/${record.id}`;
  const pickupForm = action === 'schedule_pickup';
  const trackingForm = pickupForm || ['record_pickup', 'submit_tracking'].includes(action);
  const quantityForm = ['record_receipt', 'resolve_inspection'].includes(action);
  const inspectionForm = ['accept_inspection', 'resolve_inspection'].includes(action);
  const refundAgreementForm = action === 'record_agreed_refund';
  const careReviewForm = ['resume_replacement', 'record_agreed_refund', 'decline_replacement_case'].includes(action);
  const activeAction = record.actions.includes(action);

  const run = async operation => {
    setBusy(true);
    setError('');
    try {
      await operation();
    } catch (failure) {
      setError(errorText(failure, 'This action did not finish. Refresh the order and try again.'));
    } finally {
      setBusy(false);
    }
  };

  const download = () => run(async () => {
    const { data, headers } = await api.get(`${path}/photo`, { responseType: 'blob' });
    const url = URL.createObjectURL(data);
    const link = document.createElement('a');
    link.href = url;
    link.download = headers['content-disposition']?.match(/filename="([^"]+)"/)?.[1] || 'return-evidence';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  return (
    <article className={`${surface} space-y-3`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-semibold">{record.title}</h3>
        <strong className="text-violet-700 dark:text-violet-300">{statusLabels[record.status]}</strong>
      </div>
      <p>{record.reason} · {record.quantity} {record.quantity === 1 ? 'unit' : 'units'} · {resolutionLabels[record.resolution]} requested</p>
      {record.effectiveResolution && record.effectiveResolution !== record.resolution && (
        <p>Agreed resolution · {resolutionLabels[record.effectiveResolution]}</p>
      )}
      {record.refund && <p>Item refund amount · {money(record.refund.amountMinor, record.refund.currency)}</p>}
      {record.replacementOrder && (
        <Link className="underline underline-offset-4" to={`/order/${record.replacementOrder.id}`}>
          View replacement order {record.replacementOrder.number}
        </Link>
      )}
      {record.canCreateReplacement && (
        <button type="button" className={primary} disabled={busy} onClick={() => run(async () => {
          const { data } = await api.post(`${path}/replacement`, { revision: record.revision });
          onUpdate(data.return);
        })}>Reserve stock and create replacement order</button>
      )}
      <p className="whitespace-pre-wrap break-words text-[var(--text-secondary)]">{record.details}</p>
      {record.photoUnavailable && <p className="break-words">Photo unavailable · {record.photoUnavailable}</p>}
      {record.hasPhoto && <button type="button" disabled={busy} className={button} onClick={download}>Download photo evidence</button>}
      {record.status === 'approved' && record.requiresCollection === false
        ? <p>The approved claim is awaiting resolution. There is no item to collect.</p>
        : statusHelp[record.status] && <p>{statusHelp[record.status]}</p>}
      <ol className="space-y-2 border-t border-[var(--border-color)] pt-2 text-[var(--text-secondary)]" aria-label="Return activity">
        {record.events.map((event, index) => (
          <li key={index}>
            <p>{dateTime(event.at)} · {eventLabels[event.action] || statusLabels[event.status]} · {event.actorRole}</p>
            {event.note && <p className="whitespace-pre-wrap break-words">{event.note}</p>}
            {event.pickupAt && <p>Pickup time · {dateTime(event.pickupAt)}</p>}
            {event.reference && <p className="break-words">Carrier reference · {event.reference}</p>}
            {Number.isSafeInteger(event.receivedQuantity) && <p>Units received · {event.receivedQuantity} of {record.quantity} approved</p>}
          </li>
        ))}
      </ol>
      {record.canViewHistory && (
        history
          ? <p>Buyer activity in the {history.days} days before this request: {history.orders >= history.limit ? '100+' : history.orders} other paid orders and {history.claims >= history.limit ? '100+' : history.claims} earlier requests. Use as context for reviewing the evidence.</p>
          : <button type="button" className={button} disabled={busy}
              onClick={() => run(async () => setHistory((await api.get(`${path}/history`)).data))}>View buyer history</button>
      )}
      {record.actions.length > 0 && (
        <form className="grid gap-3 border-t border-[var(--border-color)] pt-3" onSubmit={event => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const scheduled = pickupForm ? new Date(form.get('pickupAt')) : null;
          if (scheduled && !Number.isFinite(scheduled.getTime())) {
            setError('Choose a valid pickup date and time.');
            return;
          }
          run(async () => {
            const { data } = await api.patch(path, {
              action, note, revision: record.revision,
              pickupAt: scheduled?.toISOString(),
              reference: trackingForm ? form.get('reference') : undefined,
              receivedQuantity: quantityForm ? Number(form.get('receivedQuantity')) : undefined,
              confirmInspection: inspectionForm ? form.get('confirmInspection') === 'on' : undefined,
              confirmBuyerAgreement: refundAgreementForm ? form.get('confirmBuyerAgreement') === 'on' : undefined,
              confirmCareReview: careReviewForm ? form.get('confirmCareReview') === 'on' : undefined,
            });
            onUpdate(data.return);
            setAction('');
            setNote('');
          });
        }}>
          <label>
            Next action
            <select className={field} required value={activeAction ? action : ''} disabled={busy} onChange={event => setAction(event.target.value)}>
              <option value="">Choose an action</option>
              {record.actions.map(value => <option key={value} value={value}>{actionLabels[value]}</option>)}
            </select>
          </label>
          {activeAction && (
            <fieldset key={action} disabled={busy} className="grid gap-3">
              {pickupForm && (
                <label>
                  Pickup date and time in your local time zone
                  <input className={field} type="datetime-local" name="pickupAt" required />
                </label>
              )}
              {trackingForm && (
                <label>
                  {pickupForm ? 'Carrier booking reference' : 'Courier tracking or handoff reference'}
                  <input className={field} name="reference" required minLength="3" maxLength="80" />
                </label>
              )}
              {quantityForm && (
                <label>
                  Number of units physically received
                  <input className={field} type="number" name="receivedQuantity" min="0" step="1" required />
                </label>
              )}
              {inspectionForm && (
                <label className="flex items-start gap-2">
                  <input className="mt-1" type="checkbox" name="confirmInspection" required />
                  I checked the item identity, complete quantity and condition against this return.
                </label>
              )}
              {refundAgreementForm && (
                <label className="flex items-start gap-2">
                  <input className="mt-1" type="checkbox" name="confirmBuyerAgreement" required />
                  The buyer agreed to a refund. This records their choice for settlement.
                </label>
              )}
              {careReviewForm && (
                <label className="flex items-start gap-2">
                  <input className="mt-1" type="checkbox" name="confirmCareReview" required />
                  I considered the buyer’s and seller’s accounts and reviewed the available evidence.
                </label>
              )}
              <label>
                {noteLabels[action] || 'Reason for this decision'}
                <textarea className={field} required minLength="8" maxLength="500" value={note} disabled={busy}
                  onChange={event => setNote(event.target.value)} />
              </label>
              <button type="submit" className={`${primary} justify-self-start`} disabled={busy}>
                {actionLabels[action]}
              </button>
            </fieldset>
          )}
        </form>
      )}
      {error && <p role="alert">{error}</p>}
    </article>
  );
}

export default function OrderReturns({ orderId, orderStatus }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    api.get(`/order-returns/order/${orderId}`, { signal: controller.signal })
      .then(response => setData(response.data))
      .catch(failure => {
        if (!controller.signal.aborted) setError(errorText(failure, 'Could not load returns for this order.'));
      });
    return () => controller.abort();
  }, [orderId, orderStatus, attempt]);

  if (data && !data.items.length && !data.returns.length) return null;
  const update = record => setData(previous => ({
    items: previous.items.filter(item => item.id !== record.itemId),
    returns: [...previous.returns.filter(item => item.id !== record.id), record],
  }));

  return (
    <section className="space-y-3 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)] p-5 text-sm text-[var(--text-primary)]">
      <h2 className="text-base font-bold">Returns and order problems</h2>
      {error && (
        <div role="alert" className="flex flex-wrap items-center gap-2">
          <span>{error}</span>
          <button type="button" className={button} onClick={() => { setError(''); setAttempt(value => value + 1); }}>Try again</button>
        </div>
      )}
      {!error && !data && <p role="status">Loading return options…</p>}
      {data?.items.map(item => <ReturnForm key={item.id} item={item} orderId={orderId} onSubmitted={update} />)}
      {data?.returns.map(record => <ReturnCase key={record.id} record={record} onUpdate={update} />)}
    </section>
  );
}

export function AdminReturnQueue({ customerCare = false, refunds = false, runAdminProtectedAction, adminStepUpConfig }) {
  const [cursor, setCursor] = useState(null);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [quote, setQuote] = useState(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const queue = customerCare ? 'customer_care' : refunds ? 'refunds' : undefined;
  useEffect(() => {
    const controller = new AbortController();
    api.get('/order-returns/admin/review', {
      signal: controller.signal, params: { after: cursor, queue },
    })
      .then(response => setData(response.data))
      .catch(failure => {
        if (!controller.signal.aborted) setError(errorText(failure, 'Could not load the returns queue.'));
      });
    return () => controller.abort();
  }, [cursor, attempt, queue]);

  const loadQuote = async record => {
    setError('');
    setFeedback('');
    setBusy(true);
    try {
      const { data: amount } = await api.get(`/order-returns/${record.id}/refund-quote`);
      setQuote({ id: record.id, status: record.status, ...amount });
    } catch (failure) {
      setQuote(null);
      setError(errorText(failure, 'Could not verify this refund amount.'));
    } finally {
      setBusy(false);
    }
  };

  const confirmRefund = () => {
    setError('');
    setBusy(true);
    return runAdminProtectedAction({
      title: 'Confirm item refund',
      description: `Verify your account to process this ${money(quote.amountMinor, quote.currency)} item refund.`,
      onStepUp: () => setBusy(false),
      request: async tokens => {
        setBusy(true);
        const { data: result } = await api.post(`/order-returns/${quote.id}/refund`, {
          amountMinor: quote.amountMinor, revision: quote.revision,
        }, adminStepUpConfig(tokens));
        setFeedback(statusLabels[result.return.status]);
        setQuote(null);
        setAttempt(value => value + 1);
        setBusy(false);
      },
      onFailure: failure => {
        setError(errorText(failure, 'Could not confirm this refund.'));
        setBusy(false);
      },
    });
  };

  return (
    <section className={`${surface} space-y-3 text-[var(--text-primary)]`}>
      <h2 className="text-lg font-bold">{refunds ? 'Item refunds' : customerCare ? 'Unavailable replacements' : 'Returns awaiting Lekhon review'}</h2>
      {error && <p role="alert">{error}</p>}
      {feedback && <p role="status">{feedback}</p>}
      {!error && !data && <p role="status">Loading returns…</p>}
      {data && !data.returns.length && <p>{refunds ? 'No refunds to process or check.' : customerCare ? 'No unavailable replacements on this page.' : 'No returns awaiting review on this page.'}</p>}
      {data?.returns.map(record => (
        <div className={`${surface} space-y-2`} key={record.id}>
          <Link className="block hover:underline" to={`/order/${record.orderId}`}>
            <strong>{record.title}</strong>
            <p>{record.orderNumber} · {statusLabels[record.status]} · {record.reasonLabel} · {dateTime(record.createdAt)}</p>
          </Link>
          {refunds && (quote?.id === record.id ? (
            <div className="space-y-2">
              <p>Refund amount · {money(quote.amountMinor, quote.currency)}</p>
              <button type="button" className={primary} disabled={busy || !quote.providerReady} onClick={confirmRefund}>
                {record.status.startsWith('refund_') ? 'Check refund status' : 'Confirm item refund'}
              </button>
              {!quote.providerReady && <p>The configured gateway is unavailable for item refunds.</p>}
            </div>
          ) : <button type="button" className={button} disabled={busy} onClick={() => loadQuote(record)}>Review refund</button>)}
        </div>
      ))}
      <div className="flex gap-2">
        <button type="button" className={button} onClick={() => {
          setError('');
          setQuote(null);
          setData(null);
          setCursor(null);
          setAttempt(value => value + 1);
        }}>Refresh queue</button>
        {data?.next && <button type="button" className={button} onClick={() => {
          setCursor(data.next);
          setQuote(null);
          setData(null);
        }}>Next page</button>}
      </div>
    </section>
  );
}
