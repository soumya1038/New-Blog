import React, { useState, useEffect, useContext } from 'react';
import { useParams, Link, useNavigate, useSearchParams }      from 'react-router-dom';
import { AuthContext }          from '../context/AuthContext';
import api                      from '../services/api';
import { FaChevronDown, FaChevronUp, FaCommentDots, FaDownload, FaRedo, FaStar, FaTrash, FaTruck, FaUndoAlt, FaCheckCircle, FaTimesCircle, FaBoxOpen, FaReceipt } from 'react-icons/fa';
import ReviewForm from '../components/ReviewForm';
import OrderSupport from '../components/OrderSupport';
import OrderReturns from '../components/OrderReturns';
import '../components/SellerDashboardLayout.css';
import { getSafeHttpUrl, getSafeImageUrl } from '../utils/safeMediaUrls';

const STATUS_STEPS  = ['paid', 'processing', 'shipped', 'delivered'];
const STATUS_LABELS = {
  pending_payment: 'Pending Payment',
  paid:            'Payment Confirmed',
  processing:      'Processing',
  shipped:         'Shipped',
  delivered:       'Delivered',
  completed:       'Delivered',
  failed:          'Payment Failed',
  refunded:        'Refunded',
  cancelled:       'Cancelled',
};

const OrderDetail = () => {
  const { id } = useParams();
  const { user } = useContext(AuthContext);
  return <AccountOrder key={JSON.stringify([user?._id, id])} />;
};

const AccountOrder = () => {
  const { id }    = useParams();
  const navigate   = useNavigate();
  const [params] = useSearchParams();
  const { user }  = useContext(AuthContext);
  const [order,   setOrder]   = useState(null);
  const [loading, setLoading] = useState(true);
  const [dlState, setDlState] = useState({});
  const [completing, setCompleting] = useState(false);
  const [deliveryError, setDeliveryError] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const [checking, setChecking] = useState(false);
  const [orderNotice, setOrderNotice] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [reviewed, setReviewed] = useState({});
  const [reviewMode, setReviewMode] = useState(null);
  const [showDelivery, setShowDelivery] = useState(false);
  const [showPayment, setShowPayment] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [cartError, setCartError] = useState('');
  const [selectedSeller, setSelectedSeller] = useState('');
  const [feedbackSubmitting, setFeedbackSubmitting] = useState(false);
  const [sellerFeedback, setSellerFeedback] = useState({
    rating: 0,
    arrivedOnTime: '',
    asDescribed: '',
    comments: '',
  });
  const [feedbackError, setFeedbackError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    api.get('/orders/' + id, { signal: controller.signal, timeout: 10000 })
      .then(({ data }) => { if (!controller.signal.aborted) setOrder(data.order); })
      .catch(() => {})
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [id]);

  const downloadFile = async (productId) => {
    setDlState(s => ({ ...s, [productId]: 'loading' }));
    try {
      const { data } = await api.get(`/payments/orders/${id}/download/${productId}`);
      // Open signed URL in new tab — browser handles download
      const safeDownloadUrl = getSafeHttpUrl(data?.url);
      if (!safeDownloadUrl) {
        throw new Error('Download link was rejected. Please try again.');
      }
      window.open(safeDownloadUrl, '_blank', 'noopener,noreferrer');
      setDlState(s => ({ ...s, [productId]: 'done' }));
      // Re-fetch to update download count
      const res = await api.get(`/orders/${id}`);
      setOrder(res.data.order);
    } catch (err) {
      alert(err.response?.data?.message || 'Download failed. Please try again.');
      setDlState(s => ({ ...s, [productId]: null }));
    }
  };

  const refreshOrder = async () => {
    setChecking(true);
    setOrderNotice('');
    try {
      const { data } = await api.get(`/orders/${id}`, { timeout: 10000 });
      setOrder(data.order);
    } catch {
      setOrderNotice('Could not refresh this order. Check again in a moment.');
    } finally { setChecking(false); }
  };

  const confirmDelivery = async () => {
    setCompleting(true);
    setDeliveryError('');
    try {
      const { data } = await api.patch(`/orders/${id}/complete`);
      setOrder(current => ({ ...current, status: data.order.status, shipping: data.order.shipping }));
    } catch (error) {
      setDeliveryError(error.response?.data?.message || 'Could not confirm delivery. Check the order and try again.');
    }
    setCompleting(false);
  };

  const cancelOrder = async () => {
    if (!window.confirm('Are you sure you want to cancel this order? A refund will be initiated if payment was made.')) return;
    setCancelling(true);
    setOrderNotice('');
    try {
      const { data } = await api.patch(`/orders/${id}/cancel`, {
        reason: 'Cancelled by buyer',
      });
      setOrder(current => ({ ...current, status: data.order.status, payment: data.order.payment }));
    } catch (e) {
      setOrderNotice(e.response?.data?.message || 'Cancellation was not confirmed. Check the order before trying again.');
    }
    setCancelling(false);
  };

  const deleteOrder = async () => {
    if (!window.confirm('Hide this cancelled order from your history? It will reappear if a late payment needs a refund.')) return;
    setDeleting(true);
    try {
      await api.delete(`/orders/${id}`);
      navigate('/my-orders');
    } catch (e) {
      alert(e.response?.data?.message || 'Could not delete this order.');
      setDeleting(false);
    }
  };

  const buyAgain = async () => {
    setRestoring(true);
    setCartError('');
    try {
      const { data } = await api.post('/marketplace/cart/from-order/' + id, {}, { timeout: 12000 });
      if (!data?.success || !data.cart?.items?.length) throw Error('Unconfirmed cart');
      window.dispatchEvent(new Event('cartUpdated'));
      if (data.cart.items.some(item => item.unavailable)) {
        setCartError('Your cart contains an unavailable item. Review the cart before checking out.');
      } else navigate('/checkout');
    } catch (e) {
      setCartError(e.response?.data?.message || 'Unable to confirm the update. Check your cart or try again.');
    } finally { setRestoring(false); }
  };

  const submitSellerFeedback = async () => {
    if (!sellerFeedback.rating || !sellerFeedback.arrivedOnTime || !sellerFeedback.asDescribed || !sellerFeedback.comments.trim()) {
      setFeedbackError('Please complete every seller feedback field.');
      return;
    }
    const sellerId = activeSeller;
    if (!sellerId) {
      setFeedbackError('Seller information is missing for this order.');
      return;
    }
    setFeedbackError('');
    setFeedbackSubmitting(true);
    try {
      await api.post(`/orders/${id}/seller-feedback`, {
        sellerId,
        rating: sellerFeedback.rating,
        arrivedOnTime: sellerFeedback.arrivedOnTime,
        asDescribed: sellerFeedback.asDescribed,
        comments: sellerFeedback.comments,
      });
      setOrder(current => ({ ...current, sellerFeedbacks: [...(current.sellerFeedbacks || []), { sellerId }] }));
      setSellerFeedback({ rating: 0, arrivedOnTime: '', asDescribed: '', comments: '' });
      setSelectedSeller('');
      setReviewMode(null);
    } catch (error) {
      setFeedbackError(error.response?.data?.message || 'Could not submit seller feedback.');
    } finally {
      setFeedbackSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="animate-spin w-8 h-8 border-2 border-violet-500 border-t-transparent rounded-full" />
      </div>
    );
  }

  if (!order) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-4 text-[var(--text-muted)]">
        <FaTimesCircle size={48} className="text-red-400" />
        <p>Order not found.</p>
        <Link to="/marketplace" className="text-violet-600 hover:underline text-sm">Back to Marketplace</Link>
      </div>
    );
  }

  const buyerId  = order.buyerId?._id || order.buyerId;
  const isBuyer  = buyerId?.toString() === user?._id?.toString();
  const isSeller = order.items?.some(i => {
    const sid = i.sellerId?._id || i.sellerId;
    return sid?.toString() === user?._id?.toString();
  });
  const sellerHasPhysical = isSeller && order.items?.some(i => i.type === 'physical');
  const parcels = order.shipping?.parcels?.length ? order.shipping.parcels :
    order.shipping?.trackingNumber ? [order.shipping] : [];
  const awaitingParcels = parcels.length > 0 && order.status === 'processing';
  const displayStatus = order.status === 'completed' ? 'delivered' : order.status;
  const stepIdx  = STATUS_STEPS.indexOf(displayStatus);
  const isFailed = ['failed', 'refunded', 'cancelled'].includes(order.status);
  const refund = isBuyer && order.payment?.cancellationRefundStatus;
  const canReview = isBuyer && order.feedbackEligible !== false && ['completed', 'delivered'].includes(order.status);
  const reviewItemsByProduct = new Map();
  if (canReview && reviewMode === 'product') {
    for (const item of order.items || []) {
      const productId = item.productId?._id || item.productId;
      if (!productId) continue;
      const items = reviewItemsByProduct.get(productId) || [];
      items.push(item);
      reviewItemsByProduct.set(productId, items);
    }
  }
  const reviewedStores = new Set((order.sellerFeedbacks || []).map(row => row.sellerId?._id || row.sellerId));
  const remainingStores = new Map((order.items || []).map(item => [item.sellerId?._id || item.sellerId, item])
    .filter(([key]) => key && !reviewedStores.has(key) && key !== user?._id));
  const feedbackSubmitted = remainingStores.size === 0;
  const activeSeller = selectedSeller || remainingStores.keys().next().value;
  const sellerFeedbackItem = remainingStores.get(activeSeller);

  return (
    <div className="lekhon-orders-page lekhon-order-detail-page min-h-screen bg-[var(--bg-primary)] py-8 px-4">
      <div className="lekhon-orders-shell max-w-3xl mx-auto space-y-5">

        {/* ── Header ───────────────────────────────────────────────────────── */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <Link to={isSeller ? '/seller/dashboard' : '/my-orders'} className="text-xs text-[var(--text-muted)] hover:text-violet-500">
              ← {isSeller ? 'Seller Dashboard' : 'My Orders'}
            </Link>
            <h1 className="text-xl font-bold text-[var(--text-primary)] mt-0.5">Order {order.orderNumber}</h1>
            <p className="text-xs text-[var(--text-muted)]">Placed on {new Date(order.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })}</p>
          </div>
          <span className={`self-start sm:self-center px-3 py-1.5 rounded-full text-xs font-semibold
            ${displayStatus === 'shipped'          ? 'bg-blue-100   text-blue-700   dark:bg-blue-900/30   dark:text-blue-400'   : ''}
            ${'paid processing'.includes(displayStatus) ? 'bg-violet-100 text-violet-700 dark:bg-violet-900/30 dark:text-violet-400' : ''}
            ${displayStatus === 'failed'           ? 'bg-red-100    text-red-700    dark:bg-red-900/30    dark:text-red-400'    : ''}
            ${displayStatus === 'refunded'         ? 'bg-gray-100   text-gray-600   dark:bg-gray-800      dark:text-gray-400'   : ''}
            ${displayStatus === 'delivered'        ? 'bg-teal-100   text-teal-700   dark:bg-teal-900/30   dark:text-teal-400'   : ''}
          `}>
            {STATUS_LABELS[order.status] || order.status}
          </span>
        </div>

        {(refund || orderNotice) && (
          <div className="sd-theme text-sm text-[var(--sd-text-primary)]">
            {refund && <p role="status">{refund === 'confirmed'
              ? 'The payment provider confirmed your refund.' : 'Awaiting payment provider confirmation of your refund.'}</p>}
            {orderNotice && <p role="alert">{orderNotice}</p>}
            {(refund === 'pending' || orderNotice) && <div className="flex items-center gap-4">
              <button type="button" className="min-h-11 underline" disabled={checking || cancelling}
                onClick={refreshOrder}>{checking ? 'Checking...' : 'Check order status'}</button>
              <Link className="underline" to={`/help/article/resolve-an-order-delivery-or-return-problem?reference=${encodeURIComponent(order.orderNumber || order._id)}`}>Get order help</Link>
            </div>}
          </div>
        )}

        {isBuyer && (
          <div className="flex flex-wrap gap-2">
            {canReview && (
              <>
                <Link
                  to={`/help/article/resolve-an-order-delivery-or-return-problem?reference=${encodeURIComponent(order.orderNumber || order._id)}`}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-[var(--border-color)] text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-secondary)] transition-colors"
                >
                  <FaUndoAlt size={13} /> Order help
                </Link>
                <button
                  type="button"
                  onClick={() => setReviewMode(mode => mode === 'product' ? null : 'product')}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-900 dark:bg-violet-900/20 dark:text-violet-300 text-sm font-medium transition-colors"
                >
                  <FaStar size={13} /> Review
                </button>
              </>
            )}
            {['pending_payment', 'failed'].includes(order.status) && <div className="w-full">
              <p>Check the payment status before placing another order. If you were charged, contact support before trying again.</p>
              <button type="button" className="min-h-11 underline" onClick={() => { setShowPayment(true); document.getElementById('order-payment')?.focus(); }}
                aria-controls="order-payment">View payment and cancellation options</button>
            </div>}
            {['cancelled', 'delivered', 'completed', 'refunded'].includes(order.status) && <div className="space-y-2">
            <p className="text-sm">Keep your current cart and add these items at today's prices. Review all items before payment.</p>
            <button
              type="button" disabled={restoring}
              onClick={buyAgain}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-sm font-medium transition-colors"
            >
              <FaRedo size={13} /> {restoring ? 'Checking items...' : 'Buy it again'}
            </button>
            {cartError && <p role="alert">{cartError} <Link to="/marketplace" className="underline">Marketplace</Link></p>}
            </div>}
            {order.status === 'cancelled' && refund !== 'pending' && (
              <button
                type="button"
                onClick={deleteOrder}
                disabled={deleting}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-red-200 text-red-600 hover:bg-red-50 dark:border-red-900/70 dark:hover:bg-red-900/20 text-sm font-medium transition-colors disabled:opacity-60"
              >
                <FaTrash size={13} /> {deleting ? 'Hiding...' : 'Hide order'}
              </button>
            )}
          </div>
        )}

        {/* ── Progress tracker ─────────────────────────────────────────────── */}
        {!isFailed && (
          <div className="p-5 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)]">
            <div className="flex items-center">
              {STATUS_STEPS.map((s, i) => {
                const done   = stepIdx >= i;
                const active = stepIdx === i;
                return (
                  <React.Fragment key={s}>
                    <div className="flex flex-col items-center gap-1.5 flex-shrink-0">
                      <div className={`w-8 h-8 rounded-full flex items-center justify-center border-2 transition-colors
                        ${done   ? 'bg-violet-600 border-violet-600 text-white' : 'border-[var(--border-color)] bg-[var(--bg-secondary)] text-[var(--text-muted)]'}`}>
                        {done ? <FaCheckCircle size={14} /> : <span className="text-xs font-bold">{i + 1}</span>}
                      </div>
                      <span className={`text-[10px] font-medium text-center max-w-[56px] leading-tight
                        ${active ? 'text-violet-600 dark:text-violet-400' : done ? 'text-[var(--text-secondary)]' : 'text-[var(--text-muted)]'}`}>
                        {STATUS_LABELS[s]}
                      </span>
                    </div>
                    {i < STATUS_STEPS.length - 1 && (
                      <div className={`flex-1 h-0.5 mx-1 rounded-full transition-colors ${stepIdx > i ? 'bg-violet-500' : 'bg-[var(--border-color)]'}`} />
                    )}
                  </React.Fragment>
                );
              })}
            </div>
          </div>
        )}

        {/* ── Shipping info (if shipped) ────────────────────────────────────── */}
        {parcels.length > 0 && (
          <div className="sd-theme p-5 rounded-2xl border border-[var(--sd-border)] bg-[var(--sd-bg-surface)] text-[var(--sd-text-primary)]">
            <h2 className="font-bold mb-2 flex items-center gap-2">
              <FaTruck /> Shipping Details
            </h2>
            {awaitingParcels && <p role="status" className="text-sm">Part of your order has shipped. You can confirm delivery once all parcels arrive.{' '}
              <Link className="underline" to={`/help/article/resolve-an-order-delivery-or-return-problem?reference=${encodeURIComponent(order.orderNumber || order._id)}`}>Get order help</Link>
            </p>}
            {parcels.map((parcel, index) => (
              <section key={parcel.sellerId || index} className="py-3 text-sm border-t border-[var(--sd-border)]">
                <h3 className="font-semibold">Parcel {index + 1} · {parcel.courier}</h3>
                {parcel.sellerId && <p className="break-words">{order.items.filter(item =>
                  item.type === 'physical' && (item.sellerId?._id || item.sellerId) === parcel.sellerId
                ).map(item => item.title).join(', ')}</p>}
                <p>Tracking number <span className="font-mono break-all">{parcel.trackingNumber}</span></p>
                {parcel.shippedAt && <p>Shipped on {new Date(parcel.shippedAt).toLocaleDateString('en-IN')}</p>}
              </section>
            ))}
            {deliveryError && <p role="alert" className="text-sm">{deliveryError}</p>}

            {/* Buyer: confirm delivery */}
            {isBuyer && order.status === 'shipped' && (
              <button
                onClick={confirmDelivery}
                disabled={completing}
                className="mt-4 flex items-center gap-2 px-4 py-2 rounded-xl bg-green-600 hover:bg-green-700 text-white text-sm font-medium transition-colors disabled:opacity-60"
              >
                <FaCheckCircle size={13} />
                {completing ? 'Confirming...' : parcels.length > 1 ? 'Confirm all parcels received' : 'Confirm Delivery'}
              </button>
            )}
          </div>
        )}

        {/* ── Order items ───────────────────────────────────────────────────── */}
        <div className="p-5 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)]">
          <h2 className="font-bold text-[var(--text-primary)] mb-4 flex items-center gap-2">
            <FaBoxOpen className="text-violet-500" /> Items
          </h2>
          <div className="space-y-3">
            {order.items?.map((item, idx) => {
              const productPath = item.productId?.slug ? `/marketplace/${item.productId.slug}` : '/marketplace';
              const safeThumbnail = getSafeImageUrl(item.thumbnail || item.productId?.thumbnail);
              return (
                <Link
                  key={idx}
                  to={productPath}
                  className="flex items-center gap-3 rounded-xl p-2 hover:bg-[var(--bg-secondary)] transition-colors"
                >
                  <img
                    src={safeThumbnail || '/image/lekhon_url.png'}
                    alt={item.title}
                    className="w-14 h-14 rounded-xl object-cover bg-[var(--bg-secondary)] shrink-0 border border-[var(--border-color)]"
                    referrerPolicy="no-referrer"
                  />
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[var(--text-primary)] truncate">{item.title}</p>
                    {item.chargedMinor != null && <p className="sd-theme text-xs" style={{ color: 'var(--sd-text-secondary)' }}>
                      {item.qty} × ₹{item.price?.toLocaleString('en-IN')}
                      {item.couponDiscountMinor > 0 && ' · ' + item.appliedCode + ' −₹' + (item.couponDiscountMinor / 100).toLocaleString('en-IN')}
                      {item.eventDiscountMinor > 0 && ' · ' + item.eventName + ' −₹' + (item.eventDiscountMinor / 100).toLocaleString('en-IN')}
                      {' · ₹' + (item.chargedMinor / 100).toLocaleString('en-IN') + ' total'}
                    </p>}
                  </div>
                </Link>
              );
            })}
          </div>
        </div>

        {!user?.isGuest && (isBuyer || (isSeller && user?.isSeller)) && <OrderSupport key={id + params.get('support')} orderId={id} initiallyOpen={params.get('support') === '1'} />}
        {order.replacementForOrderId && (
          <div className="p-5 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)] text-[var(--text-primary)]">
            <p>This is a no-charge replacement order. <Link className="underline" to={`/order/${order.replacementForOrderId}`}>View the original order</Link>.</p>
          </div>
        )}
        {!order.replacementForOrderId && !user?.isGuest && (isBuyer || (isSeller && user?.isSeller) || user?.role === 'admin') &&
          order.items?.some(item => item.type === 'physical') && (
          <OrderReturns key={id} orderId={id} orderStatus={order.status} />
        )}

        {canReview && (
          <div className="p-5 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)] space-y-4">
            <div>
              <h2 className="font-bold text-[var(--text-primary)] flex items-center gap-2">
                <FaCommentDots className="text-violet-500" /> How is your item?
              </h2>
              <p className="text-xs text-[var(--text-muted)] mt-1">Share a product review or seller feedback for this order.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setReviewMode('product')}
                className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-medium border transition-colors ${reviewMode === 'product' ? 'bg-violet-600 text-white border-violet-600' : 'border-[var(--border-color)] text-[var(--text-primary)] hover:bg-[var(--bg-secondary)]'}`}
              >
                  Write product review {reviewMode === 'product' ? <FaChevronUp size={11} /> : <FaChevronDown size={11} />}
              </button>
              <button
                type="button"
                onClick={() => setReviewMode(mode => mode === 'seller' ? null : 'seller')}
                disabled={feedbackSubmitted}
                className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-medium border transition-colors disabled:cursor-not-allowed disabled:opacity-70 ${reviewMode === 'seller' ? 'bg-violet-600 text-white border-violet-600' : 'border-[var(--border-color)] text-[var(--text-primary)] hover:bg-[var(--bg-secondary)]'}`}
              >
                  {feedbackSubmitted ? 'Seller feedback submitted' : 'Leave seller feedback'} {!feedbackSubmitted && (reviewMode === 'seller' ? <FaChevronUp size={11} /> : <FaChevronDown size={11} />)}
              </button>
            </div>
            {feedbackSubmitted && (
              <p role="status" className="text-xs text-green-600 dark:text-green-400 flex items-center gap-1.5">
                <FaCheckCircle size={12} /> Seller feedback submitted.
              </p>
            )}

            {reviewMode === 'product' && order.reviewStatusUnavailable && (
              <p role="status">Review history is temporarily unavailable. Reopen this order to retry.</p>
            )}
            {reviewMode === 'product' && !order.reviewStatusUnavailable && (
              <div className="space-y-4">
                {[...reviewItemsByProduct].map(([pid, items]) => {
                  const item = items[0];
                  const purchasedVariants = items.filter(line => line.variantId).map(line => ({ id: line.variantId, label: line.title }));
                  const reviewKey = `${order._id}:${pid}`;
                  if (reviewed[reviewKey] || order.reviewedProductIds?.includes(pid)) {
                    return (
                      <p key={pid} className="text-xs text-green-600 dark:text-green-400 flex items-center gap-1.5">
                        <FaCheckCircle size={12} /> Review submitted for {item.productId?.title || item.title}
                      </p>
                    );
                  }
                  return (
                    <ReviewForm
                      key={reviewKey}
                      orderId={order._id}
                      productId={pid}
                      productTitle={items.length > 1 ? item.productId?.title || item.title : item.title}
                      purchasedVariants={purchasedVariants}
                      productImage={getSafeImageUrl(item.thumbnail || item.productId?.thumbnail)}
                      onSubmitted={() => setReviewed(r => ({ ...r, [reviewKey]: true }))}
                    />
                  );
                })}
              </div>
            )}

            {reviewMode === 'seller' && !feedbackSubmitted && (
              <div className="space-y-4 pt-3 border-t border-[var(--border-color)]">
                {remainingStores.size > 1 && <label className="block">Choose seller
                  <select className="w-full min-h-11 rounded-xl border bg-[var(--bg-card)] px-3" value={activeSeller}
                    disabled={feedbackSubmitting} onChange={e => {
                      setSelectedSeller(e.target.value);
                      setSellerFeedback({ rating: 0, arrivedOnTime: '', asDescribed: '', comments: '' });
                      setFeedbackError('');
                    }}>
                    {[...remainingStores].map(([key, item]) => <option value={key} key={key}>
                      {item.sellerId?.username || item.sellerId?.name || item.title}
                    </option>)}
                  </select>
                </label>}
                <div className="flex items-center gap-3">
                  <img
                    src={getSafeImageUrl(sellerFeedbackItem?.thumbnail || sellerFeedbackItem?.productId?.thumbnail) || '/image/lekhon_url.png'}
                    alt={sellerFeedbackItem?.title || 'Order item'}
                    className="w-12 h-12 rounded-xl object-cover bg-[var(--bg-secondary)] border border-[var(--border-color)]"
                    referrerPolicy="no-referrer"
                  />
                  <p className="min-w-0 text-sm font-semibold text-[var(--text-primary)]">
                    <span className="block">Leave seller feedback</span>
                    <span className="block font-normal text-[var(--text-muted)] truncate">{sellerFeedbackItem?.sellerId?.username} {sellerFeedbackItem?.title}</span>
                  </p>
                </div>
                <div className="flex gap-1">
                  {[1, 2, 3, 4, 5].map(star => (
                    <button
                      key={star}
                      type="button"
                      onClick={() => setSellerFeedback(f => ({ ...f, rating: star }))}
                      className="transition-transform hover:scale-110"
                    >
                      <FaStar size={24} className={sellerFeedback.rating >= star ? 'text-amber-400' : 'text-gray-300 dark:text-gray-600'} />
                    </button>
                  ))}
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <fieldset className="space-y-2">
                    <legend className="text-sm font-medium text-[var(--text-primary)]">Item arrived by estimated delivery date?</legend>
                    {['Yes', 'No'].map(value => (
                      <label key={value} className="flex items-center gap-2 text-sm text-[var(--text-secondary)]">
                        <input
                          type="radio"
                          name="arrivedOnTime"
                          value={value}
                          checked={sellerFeedback.arrivedOnTime === value}
                          onChange={e => setSellerFeedback(f => ({ ...f, arrivedOnTime: e.target.value }))}
                        />
                        {value}
                      </label>
                    ))}
                  </fieldset>
                  <fieldset className="space-y-2">
                    <legend className="text-sm font-medium text-[var(--text-primary)]">Item as described by seller?</legend>
                    {['Yes', 'No'].map(value => (
                      <label key={value} className="flex items-center gap-2 text-sm text-[var(--text-secondary)]">
                        <input
                          type="radio"
                          name="asDescribed"
                          value={value}
                          checked={sellerFeedback.asDescribed === value}
                          onChange={e => setSellerFeedback(f => ({ ...f, asDescribed: e.target.value }))}
                        />
                        {value}
                      </label>
                    ))}
                  </fieldset>
                </div>
                <textarea
                  value={sellerFeedback.comments}
                  onChange={e => setSellerFeedback(f => ({ ...f, comments: e.target.value }))}
                  placeholder="Comments"
                  rows={3}
                  maxLength={1000}
                  className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)] text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-violet-500 resize-none"
                />
                <p className="text-xs text-[var(--text-muted)] text-right -mt-3">{sellerFeedback.comments.length}/1000</p>
                {feedbackError && <p className="text-xs text-red-500">{feedbackError}</p>}
                <button
                  type="button"
                  onClick={submitSellerFeedback}
                  disabled={feedbackSubmitting}
                  className="px-5 py-2 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {feedbackSubmitting ? 'Submitting...' : 'Submit Seller Feedback'}
                </button>
              </div>
            )}
          </div>
        )}

        {/* ── Delivery address (buyer view) ─────────────────────────────────── */}
        {(isBuyer || sellerHasPhysical) && order.shipping?.addressLine1 && (
          <div className="p-5 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)]">
            <button
              type="button"
              onClick={() => setShowDelivery(value => !value)}
              className="w-full flex items-center justify-between gap-3 text-left"
            >
              <h2 className="font-bold text-[var(--text-primary)]">Delivery Address</h2>
              {showDelivery ? <FaChevronUp className="text-[var(--text-muted)]" /> : <FaChevronDown className="text-[var(--text-muted)]" />}
            </button>
            {showDelivery && (
              <p className="text-sm text-[var(--text-secondary)] mt-3">
                {order.shipping.name}<br />
                {order.shipping.phone && <>Phone: {order.shipping.phone}<br /></>}
                {order.shipping.addressLine1}{order.shipping.addressLine2 ? `, ${order.shipping.addressLine2}` : ''}<br />
                {order.shipping.city}, {order.shipping.state} - {order.shipping.pin}<br />
                {order.shipping.country}
              </p>
            )}
          </div>
        )}

        {/* ── Price breakdown ───────────────────────────────────────────────── */}
        <div className="p-5 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)]">
          <button
            type="button"
            id="order-payment" onClick={() => setShowPayment(value => !value)}
            className="w-full flex items-center justify-between gap-3 text-left"
          >
            <h2 className="font-bold text-[var(--text-primary)] flex items-center gap-2">
              <FaReceipt className="text-violet-500" /> Payment Summary
            </h2>
            {showPayment ? <FaChevronUp className="text-[var(--text-muted)]" /> : <FaChevronDown className="text-[var(--text-muted)]" />}
          </button>
          {showPayment && (
            <>
              <div className="space-y-2 text-sm mt-3">
                {[
                  { label: 'Subtotal', value: `Rs. ${((Math.round(order.total * 100) + Math.round((order.couponDiscount || 0) * 100) +
                    Math.round((order.eventDiscount || 0) * 100) - Math.round((order.shippingFee || 0) * 100) -
                    Math.round((order.platformFee || 0) * 100)) / 100).toLocaleString('en-IN')}`, muted: true },
                  order.couponDiscount > 0 && { label: order.couponCode ? `Coupon (${order.couponCode})` : 'Coupon savings', value: `-Rs. ${order.couponDiscount?.toLocaleString('en-IN')}`, green: true },
                  order.eventDiscount > 0 && { label: 'Campaign savings', value: '-Rs. ' + order.eventDiscount.toLocaleString('en-IN'), green: true },
                  order.platformFee > 0 && { label: 'Platform fee', value: 'Rs. ' + order.platformFee.toLocaleString('en-IN'), muted: true },
                  order.shippingFee > 0    && { label: 'Shipping', value: `Rs. ${order.shippingFee?.toLocaleString('en-IN')}`, muted: true },
                ].filter(Boolean).map((row, i) => (
                  <div key={i} className={`flex justify-between ${row.green ? 'text-green-600 dark:text-green-400' : 'text-[var(--text-secondary)]'}`}>
                    <span>{row.label}</span><span>{row.value}</span>
                  </div>
                ))}
                <div className="flex justify-between font-bold text-[var(--text-primary)] pt-2 border-t border-[var(--border-color)] text-base">
                  <span>Total Paid</span>
                  <span>Rs. {order.total?.toLocaleString('en-IN')}</span>
                </div>
              </div>
              {isBuyer && !order.replacementForOrderId && !parcels.length && ['pending_payment', 'failed', 'paid', 'processing'].includes(order.status) && (
                <div className="pt-3 border-t border-[var(--border-color)] mt-3">
                  <button
                    onClick={cancelOrder}
                    disabled={cancelling || checking}
                    className="flex items-center gap-2 text-sm text-red-600 dark:text-red-400 hover:underline disabled:opacity-50"
                  >
                    <FaTimesCircle size={13} />
                    {cancelling ? 'Cancelling...' : 'Cancel this order'}
                  </button>
                  <p className="text-xs text-[var(--text-muted)] mt-1">
                    Cancellation and refund available while order is being processed.
                  </p>
                </div>
              )}
              {order.payment?.razorpayPaymentId && (
                <p className="text-[10px] text-[var(--text-muted)] mt-2">
                  Payment ID: <span className="font-mono">{order.payment.razorpayPaymentId}</span>
                </p>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};

export default function BuyerOrderDetail() {
  const { id } = useParams();
  const { user, loading } = useContext(AuthContext);
  if (loading) return <p role="status">Checking your session…</p>;
  return <OrderDetail key={id + ':' + (user?._id || user?.id || 'visitor')} />;
}
