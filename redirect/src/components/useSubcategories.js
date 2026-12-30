import { useEffect, useState } from 'react';
import api from '../services/api';

export default function useSubcategories(category, selected, t) {
  const [choices, setChoices] = useState(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    api.get('/blogs/subcategories').then(({ data }) => {
      if (live) setChoices(data);
    }).catch(() => { if (live) setChoices({}); });
    return () => { live = false; };
  }, [attempt]);
  const list = choices?.[category];
  const options = Array.isArray(list) ? list : choices?.default;
  if (!Array.isArray(options)) return {
    options: selected ? [{ value: selected, label: selected }] : [],
    unavailable: Boolean(choices), retry: () => { setChoices(null); setAttempt(n => n + 1); }
  };
  return { options: [{ value: '', label: t('None') }, ...options.map(value => ({ value, label: t(value) }))] };
}
