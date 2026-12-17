import { useCallback, useEffect, useRef, useState } from 'react';
import {
  LOCAL_WORKING_COPY_CLEANUP_LIMIT,
  LOCAL_WORKING_COPY_DB,
  LOCAL_WORKING_COPY_ID,
  LOCAL_WORKING_COPY_STORE,
  LOCAL_WORKING_COPY_TTL_MS,
} from './constants';
import {
  createDefaultForm,
  getCompletedSteps,
  getStepSignatures,
  hasProductWorkingInput,
  isBlobLike,
  rehydrateImageList,
} from './productFormUtils';
import { rehydrateAplusModulePreviews } from './aplus/aplusSerialization';

export const getProductWorkingCopyId = (user) => {
  const userId = user?._id || user?.id;
  return userId ? `${LOCAL_WORKING_COPY_ID}:${userId}` : '';
};

const openWorkingCopyDb = () =>
  new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('Local product save is not available in this browser.'));
      return;
    }
    const request = indexedDB.open(LOCAL_WORKING_COPY_DB, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(LOCAL_WORKING_COPY_STORE)) {
        db.createObjectStore(LOCAL_WORKING_COPY_STORE, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Unable to open local product save.'));
  });

const withWorkingCopyStore = async (mode, callback) => {
  const db = await openWorkingCopyDb();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(LOCAL_WORKING_COPY_STORE, mode);
    const store = transaction.objectStore(LOCAL_WORKING_COPY_STORE);
    const result = callback(store);
    transaction.oncomplete = () => { db.close(); resolve(result); };
    transaction.onerror = () => { db.close(); reject(transaction.error || new Error('Local product save failed.')); };
    transaction.onabort = () => { db.close(); reject(transaction.error || new Error('Local product save was interrupted.')); };
  });
};

export const saveProductWorkingCopy = (workingCopyId, payload) => {
  if (!workingCopyId) return Promise.reject(new Error('Sign in before saving product info on this device.'));
  return withWorkingCopyStore('readwrite', (store) => { store.put({ id: workingCopyId, savedAt: Date.now(), ...payload }); });
};

export const deleteProductWorkingCopy = (workingCopyId = LOCAL_WORKING_COPY_ID) => {
  if (!workingCopyId) return Promise.resolve();
  return withWorkingCopyStore('readwrite', (store) => { store.delete(workingCopyId); }).catch(() => {});
};

const cleanupExpiredProductWorkingCopies = () =>
  withWorkingCopyStore('readwrite', (store) => {
    const cutoff = Date.now() - LOCAL_WORKING_COPY_TTL_MS;
    let examined = 0;
    const request = store.openCursor();
    request.onsuccess = (event) => {
      const cursor = event.target.result;
      if (!cursor || examined >= LOCAL_WORKING_COPY_CLEANUP_LIMIT) return;
      examined += 1;
      const savedAt = Number(cursor.value?.savedAt || 0);
      if (!savedAt || savedAt <= cutoff) cursor.delete();
      cursor.continue();
    };
  }).catch(() => {});

export const loadProductWorkingCopy = (workingCopyId) =>
  new Promise((resolve) => {
    if (!workingCopyId) { resolve(null); return; }
    openWorkingCopyDb()
      .then((db) => {
        const transaction = db.transaction(LOCAL_WORKING_COPY_STORE, 'readonly');
        const store = transaction.objectStore(LOCAL_WORKING_COPY_STORE);
        const request = store.get(workingCopyId);
        request.onsuccess = async () => {
          const record = request.result;
          db.close();
          if (!record) { resolve(null); return; }
          if (Date.now() - Number(record.savedAt || 0) > LOCAL_WORKING_COPY_TTL_MS) {
            await deleteProductWorkingCopy(workingCopyId);
            resolve(null);
            return;
          }
          resolve(record);
        };
        request.onerror = () => { db.close(); resolve(null); };
      })
      .catch(() => resolve(null));
  });

// Wraps the "save my progress on this device" feature. A Save click always
// persists the ENTIRE current form (every step so far), not just whichever
// step the seller happens to be on — so saving from step 5 also keeps
// whatever was typed into steps 1-4 in this session.
export function useProductWorkingCopy({ user, form, setForm, images, setImages, digitalFile, setDigitalFile, activeStepId, setActiveStepId, highestStepIndex, setHighestStepIndex, currentStepIndex }) {
  const workingCopyId = getProductWorkingCopyId(user);
  const [restoredFor, setRestoredFor] = useState(null);
  const [message, setMessage] = useState('');
  const [saveState, setSaveState] = useState('idle'); // idle | saving | saved
  const [savedForStep, setSavedForStep] = useState(null);
  const [savedStepIds, setSavedStepIds] = useState(() => new Set());
  const [savedStepSignatures, setSavedStepSignatures] = useState({});
  const feedbackTimerRef = useRef(null);

  useEffect(() => {
    let cancelled = false;

    const restore = async () => {
      if (!workingCopyId) return;
      await cleanupExpiredProductWorkingCopies();
      if (cancelled) return;
      await deleteProductWorkingCopy(LOCAL_WORKING_COPY_ID);
      const record = await loadProductWorkingCopy(workingCopyId);
      if (cancelled || !record?.form) return;

      const { tags: legacyTags, ...savedForm } = record.form;
      const restoredForm = { ...createDefaultForm(), ...savedForm };
      if (!String(restoredForm.searchKeywords || '').trim() && typeof legacyTags === 'string') {
        restoredForm.searchKeywords = legacyTags;
      }
      restoredForm.aplusModules = rehydrateAplusModulePreviews(restoredForm.aplusModules);
      restoredForm.variantCombinations = (restoredForm.variantCombinations || []).map((combo) => ({
        ...combo,
        images: rehydrateImageList(combo.images),
      }));
      setForm(restoredForm);
      if (record.activeStepId) setActiveStepId(record.activeStepId);
      if (typeof record.highestStepIndex === 'number') setHighestStepIndex(record.highestStepIndex);

      const restoredImages = rehydrateImageList((record.imageFiles || []).filter(isBlobLike).slice(0, 8));
      setImages(restoredImages);
      if (isBlobLike(record.digitalFile)) setDigitalFile(record.digitalFile);

      const completedSteps = record.completedSteps || getCompletedSteps(restoredForm, restoredImages, record.digitalFile);
      const stepSignatures = (legacyTags === undefined && record.stepSignatures) ||
        getStepSignatures(restoredForm, restoredImages, record.digitalFile);
      setSavedStepIds(new Set(completedSteps));
      setSavedStepSignatures(stepSignatures);
      setMessage('Restored saved info from this device.');
    };

    restore().catch(() => {
      if (!cancelled) setMessage('The device copy could not be restored.');
    }).finally(() => {
      if (!cancelled) setRestoredFor(workingCopyId);
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workingCopyId]);

  const persist = useCallback(async () => {
    if (!workingCopyId) { setMessage('Sign in before saving product info on this device.'); return false; }

    await cleanupExpiredProductWorkingCopies();
    await deleteProductWorkingCopy(LOCAL_WORKING_COPY_ID);

    const savedImages = images.map((image) => image.file).filter(isBlobLike);
    const savedDigitalFile = isBlobLike(digitalFile) ? digitalFile : null;

    if (!hasProductWorkingInput(form, savedImages, savedDigitalFile)) {
      await deleteProductWorkingCopy(workingCopyId);
      setSavedStepIds(new Set());
      setSavedStepSignatures({});
      setMessage('No product inputs to save.');
      return false;
    }

    const completedSteps = getCompletedSteps(form, savedImages, savedDigitalFile);
    const stepSignatures = getStepSignatures(form, savedImages, savedDigitalFile);

    await saveProductWorkingCopy(workingCopyId, {
      form,
      activeStepId,
      highestStepIndex,
      imageFiles: savedImages,
      digitalFile: savedDigitalFile,
      completedSteps,
      stepSignatures,
    });

    setSavedStepIds(new Set(completedSteps));
    setSavedStepSignatures(stepSignatures);
    return true;
  }, [activeStepId, highestStepIndex, form, images, digitalFile, workingCopyId]);

  const saveCurrentStep = useCallback(async () => {
    if (saveState === 'saving') return;
    clearTimeout(feedbackTimerRef.current);
    setMessage('');
    setSavedForStep(currentStepIndex);
    setSaveState('saving');
    try {
      const didSave = await persist();
      if (!didSave) { setSaveState('idle'); return; }
      setSaveState('saved');
      feedbackTimerRef.current = setTimeout(() => { setSaveState('idle'); setSavedForStep(null); }, 2600);
      return true;
    } catch (error) {
      setSaveState('idle');
      setMessage(error.message || 'Could not save on this device.');
    }
  }, [saveState, currentStepIndex, persist]);

  const clearWorkingCopy = useCallback(async ({ requireDeletion = false } = {}) => {
    try {
      await withWorkingCopyStore('readwrite', store => {
        store.delete(workingCopyId);
        store.delete(LOCAL_WORKING_COPY_ID);
      });
    } catch {
      // Never repeat an acknowledged server save because local cleanup failed.
      if (requireDeletion && Object.keys(savedStepSignatures).length) {
        setMessage('Could not remove the saved copy on this device. Please try again.');
        return false;
      }
    }
    setSavedStepIds(new Set());
    setSavedStepSignatures({});
    setMessage('');
    return true;
  }, [workingCopyId, savedStepSignatures]);

  const isStepSaved = useCallback((stepId, currentSignatures) =>
    stepId !== 'review' && savedStepIds.has(stepId) && savedStepSignatures[stepId] && savedStepSignatures[stepId] === currentSignatures[stepId],
  [savedStepIds, savedStepSignatures]);

  useEffect(() => () => clearTimeout(feedbackTimerRef.current), []);

  return {
    restoreComplete: restoredFor === workingCopyId,
    message,
    saveState,
    savedForStep,
    saveCurrentStep,
    clearWorkingCopy,
    isStepSaved,
    hasSavedProgress: savedStepIds.size > 0,
  };
}
