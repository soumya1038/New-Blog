import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../../services/api';
import { APIE_ROOT } from '../../components/ApieLink';
import { sellerDraftManagementEnabled } from './listingScope';

export function useStartListing(userId) {
  const navigate = useNavigate();
  const path = APIE_ROOT + '/seller/drafts';
  const [error, setError] = useState(null);
  const [creating, setCreating] = useState(false);
  const [activeListing, setActiveListing] = useState(null);
  const createInFlight = useRef(false);
  const request = useRef(null);
  const create = async categoryKey => {
    if (createInFlight.current || !categoryKey) return;
    createInFlight.current = true;
    setCreating(true);
    setError(null);
    const key = `apie-create:${userId}`;
    if (sellerDraftManagementEnabled) try {
      request.current ||= sessionStorage.getItem(key) || globalThis.crypto.randomUUID();
      sessionStorage.setItem(key, request.current);
    } catch { /* The current request can still use an in-memory key. */ }
    request.current ||= globalThis.crypto.randomUUID();
    try {
      const { data } = await api.post(path, { categoryKey, clientRequestId: request.current });
      if (sellerDraftManagementEnabled) try { sessionStorage.removeItem(key); } catch { /* Storage is optional. */ }
      request.current = null;
      if (sellerDraftManagementEnabled) navigate(`/seller/bookmark-listings/${data.draft.id}`);
      else setActiveListing(data.draft.id);
    } catch (error) {
      setError(error.response?.data?.message || 'Could not start this listing. Try again.');
    } finally {
      createInFlight.current = false;
      setCreating(false);
    }
  };

  return { create, creating, activeListing, error, retrying: Boolean(request.current) };
}
