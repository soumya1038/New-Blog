import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../../services/api';
import { APIE_ROOT } from '../../components/ApieLink';
import { deleteProductWorkingCopy, loadProductWorkingCopy, saveProductWorkingCopy } from '../AddProduct/useProductWorkingCopy';
import { buildEdit, fieldAnchor, fieldKey, listingForm, listingFormEqual, restoreListingEdits } from './listingForm';
import { Declarations, Facts, Gallery, Offers, primary, secondary } from './ListingFields';
import { ListingPreview } from './ListingPreview';
import { listingDiagnostic } from './listingGuidance';
import { RecoveryPanel } from './RecoveryPanel';
import { hasRecoveryBase } from './listingRecovery';

const draftPath = id => `${APIE_ROOT}/seller/drafts/${id}`;
const message = (error, fallback) => error.response?.data?.message || error.message || fallback;

export function DraftEditor({ id, userId, limits }) {
  const path = draftPath(id);
  const storageKey = `apie-bookmark:${userId}:${id}`;
  const [draft, setDraft] = useState(null);
  const [baseline, setBaseline] = useState(null);
  const [form, setForm] = useState(null);
  const [compiled, setCompiled] = useState(null);
  const [media, setMedia] = useState([]);
  const [mode, setMode] = useState('guided');
  const [reveal, setReveal] = useState(null);
  const [saveState, setSaveState] = useState('Loading saved draft…');
  const [failure, setFailure] = useState(null);
  const [busy, setBusy] = useState(false);
  const [recovery, setRecovery] = useState(null);
  const [preview, setPreview] = useState(false);
  const operation = useRef(false);
  const deviceWrites = useRef(Promise.resolve());
  const pendingRef = useRef(null);
  const submitRef = useRef(null);
  const reopenRef = useRef(null);
  const uploadRef = useRef(null);
  const dirty = Boolean(form && baseline && !listingFormEqual(form, baseline));
  const editable = draft?.status === 'draft';
  const fresh = compiled?.draftRevision === draft?.revision && !dirty && !pendingRef.current;
  const displayed = editable ? compiled : draft?.submittedCompilation;
  const diagnosticMessage = item => listingDiagnostic(item, draft.schema, baseline?.facts);
  const diagnosticErrors = Object.fromEntries((displayed?.diagnostics || []).map(item => [fieldKey(item.field, item.variantId), diagnosticMessage(item)]));
  const errors = { ...diagnosticErrors, ...(failure?.field && { [failure.field]: failure.message }) };
  const resolution = editable && recovery?.resolution;
  const choices = resolution && resolution.revision === draft.revision ? resolution.choices : {};
  const reconciliation = resolution ? restoreListingEdits(recovery, baseline, choices) : null;

  const writeDevice = action => {
    const write = deviceWrites.current.catch(() => {}).then(action);
    deviceWrites.current = write;
    return write;
  };
  const clearDevice = () => writeDevice(() => deleteProductWorkingCopy(storageKey));

  async function load(signal) {
    const { data: { draft: row } } = await api.get(path, { signal });
    const initial = listingForm(row, limits);
    const result = row.status === 'draft'
      ? (await api.post(`${path}/compile`, { expectedRevision: row.revision }, { signal })).data.compilation
      : null;
    const photos = row.status === 'draft' ? (await api.get(`${path}/photos`, { signal })).data.photos : [];
    if (signal?.aborted) return;
    setBaseline(initial);
    setForm(initial);
    setDraft(row);
    setCompiled(result);
    setMedia(photos);
    setSaveState('Saved on server');
  }

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([load(controller.signal), loadProductWorkingCopy(storageKey)]).then(([, record]) => {
      if (!controller.signal.aborted && record?.form) setRecovery(record);
    }).catch(error => {
      if (!controller.signal.aborted) setFailure({ message: message(error, 'The server draft is unavailable.') });
    });
    return () => controller.abort();
    // The route keys this editor by account and draft.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, storageKey]);

  const deviceCopy = (value = form, pending = pendingRef.current) => ({
    format: 2, form: value, baseline, revision: draft.revision, pending,
  });
  const remember = async (value, pending, announce = false) => {
    try {
      const copy = deviceCopy(value, pending);
      await writeDevice(() => saveProductWorkingCopy(storageKey, copy));
      if (announce) setSaveState('Saved on this device for one hour');
    } catch {
      if (announce) setFailure({ message: 'This browser could not save the copy on this device.' });
    }
  };

  useEffect(() => {
    if (!dirty || !editable || recovery) return;
    void remember(form, pendingRef.current);
    // Preserve the latest edits during navigation or an interrupted request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form, dirty, editable, recovery]);

  const change = callback => {
    setForm(callback);
    if (!pendingRef.current) setFailure(previous => previous?.conflict ? previous : null);
    setPreview(false);
    setSaveState('Unsaved changes');
  };

  function setError(error, fallback) {
    const response = error.response?.data;
    const status = error.response?.status;
    const text = message(error, fallback);
    const conflict = status === 409 && /draft changed|snapshot changed|wrong revision/i.test(text);
    setFailure({ message: conflict ? 'The server draft changed. Your device edits are available. Reload the server draft before restoring them.'
      : status === 503 ? 'The catalog API is temporarily unavailable. Your edits are still on this device.' : text,
    field: response?.field || error.field, conflict });
    if (response?.details?.diagnostics?.length) setSaveState('Blocked by validation');
    else setSaveState(conflict ? 'Revision conflict' : 'Save or request failed');
    if (status && status !== 503) pendingRef.current = null;
  }

  async function perform(work, label, fallback) {
    if (operation.current) return false;
    operation.current = true;
    setBusy(true);
    setFailure(null);
    setSaveState(label);
    try {
      await work();
      return true;
    } catch (error) {
      setError(error, fallback);
      return false;
    } finally {
      operation.current = false;
      setBusy(false);
    }
  }

  const save = async () => perform(async () => {
    const previous = pendingRef.current;
    const edit = previous || buildEdit(form, baseline, draft);
    if (Object.keys(edit).length) {
      const body = previous || { ...edit, clientRequestId: globalThis.crypto.randomUUID(), expectedRevision: draft.revision };
      pendingRef.current = body;
      await remember(form, body);
      await api.patch(path, body);
    }
    await load();
    pendingRef.current = null;
    setRecovery(null);
    await clearDevice();
    setSaveState('Saved on server · validation updated');
  }, 'Saving draft…', 'Unable to save the draft.');

  const reload = async () => perform(async () => {
    if (dirty || pendingRef.current) {
      await remember(form, pendingRef.current);
      setRecovery(deviceCopy());
    }
    await load();
    pendingRef.current = null;
    setPreview(false);
  }, 'Reloading server draft…', 'Unable to load the draft.');

  const setResolution = next => {
    const { id: _storageId, savedAt: _savedAt, ...copy } = recovery;
    const record = { ...copy, resolution: next };
    setRecovery(record);
    void writeDevice(() => saveProductWorkingCopy(storageKey, record)).catch(() => {
      setFailure({ message: 'The comparison could not be saved on this device.' });
    });
  };

  const applyRecovery = value => perform(async () => {
    const pending = hasRecoveryBase(recovery.baseline) && recovery.revision === draft.revision ? recovery.pending || null : null;
    if (pending || !listingFormEqual(value, baseline)) {
      const copy = deviceCopy(value, pending);
      await writeDevice(() => saveProductWorkingCopy(storageKey, copy));
    } else {
      await clearDevice();
    }
    pendingRef.current = pending;
    setForm(value);
    setRecovery(null);
    setSaveState('Device edits restored · review before saving');
  }, 'Preparing recovered draft…', 'The recovered form could not be saved on this device.');

  const restore = () => {
    if (!recovery || !editable) return;
    if (hasRecoveryBase(recovery.baseline) && recovery.revision === draft.revision) {
      void applyRecovery(recovery.form);
    } else {
      setResolution({ revision: draft.revision, choices: {} });
    }
  };

  const upload = file => perform(async () => {
    const signature = `${file.name}:${file.size}:${file.lastModified}:${draft.revision}`;
    if (uploadRef.current?.signature !== signature) uploadRef.current = { signature, id: globalThis.crypto.randomUUID() };
    const photo = new FormData();
    photo.append('photo', file);
    photo.append('expectedRevision', String(draft.revision));
    photo.append('clientRequestId', uploadRef.current.id);
    const { data } = await api.post(`${path}/photos`, photo);
    setMedia(items => items.some(item => item.id === data.photo.id) ? items : [...items, data.photo]);
    uploadRef.current = null;
    setSaveState('Photo uploaded · attach it to the gallery');
  }, 'Uploading photo…', 'Unable to upload this photo.');

  const submit = () => fresh && compiled?.eligible && perform(async () => {
    if (submitRef.current?.snapshotHash !== compiled.snapshotHash) submitRef.current = {
      clientRequestId: globalThis.crypto.randomUUID(), snapshotHash: compiled.snapshotHash, expectedRevision: draft.revision,
    };
    await api.post(`${path}/submit`, submitRef.current);
    await load();
    await clearDevice();
    setPreview(false);
    setSaveState('Submitted for review');
  }, 'Submitting for review…', 'Unable to submit the draft.');

  const reopen = () => perform(async () => {
    if (reopenRef.current?.expectedRevision !== draft.revision) {
      reopenRef.current = { clientRequestId: globalThis.crypto.randomUUID(), expectedRevision: draft.revision };
    }
    await api.post(`${path}/reopen`, reopenRef.current);
    await load();
  }, 'Opening draft for corrections…', 'Unable to reopen the draft.');

  const target = diagnostic => {
    const { field, variantId } = diagnostic;
    const fieldId = fieldKey(field, variantId);
    setMode('all');
    setReveal(fieldId);
    window.requestAnimationFrame(() => {
      const fallback = ['offer', 'variantAxes', 'itemMeasurements', 'packageMeasurements'].includes(field) ? 'offers'
        : field.includes('Galler') ? 'photos' : 'facts';
      const element = document.getElementById(fieldAnchor(field, variantId)) || document.getElementById(fieldAnchor(field))
        || document.getElementById(fieldAnchor(fallback));
      element?.scrollIntoView({ block: 'center' });
      element?.focus({ preventScroll: true });
    });
  };

  return <>
    <header className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-color)] pb-4">
      <div>
        <Link to="/seller/bookmark-listings" className="text-sm underline underline-offset-4">Bookmark listings</Link>
        <h1 className="mt-2 text-2xl font-semibold">Handmade bookmark</h1>
        <p className="mt-1 text-sm text-[var(--text-secondary)]">
          {draft ? `Schema v${draft.schema.version} · Revision ${draft.revision} · ${draft.status}` : 'Seller draft'}
        </p>
      </div>
      {editable && <fieldset className="flex gap-2" aria-label="Listing form mode">
        {[['guided', 'Guided'], ['all', 'All fields']].map(([value, label]) => (
          <label key={value} className={`inline-flex cursor-pointer items-center gap-2 focus-within:outline-2 focus-within:outline-offset-2 ${mode === value ? primary : secondary}`}>
            <input className="h-4 w-4 accent-[var(--brand-primary)]" type="radio" name="bookmark-listing-mode" value={value}
              checked={mode === value} onChange={() => setMode(value)} />
            {label}
          </label>
        ))}
      </fieldset>}
    </header>
    <p role="status" className="py-2 text-sm text-[var(--text-secondary)]">{saveState}</p>
    {failure && <div role="alert" className="my-2 border-l-2 border-red-600 px-3 py-1 text-sm text-red-700 dark:text-red-400">
      <p>{failure.message}</p>
      {(failure.conflict || !draft) && <button type="button" className="mt-2 underline" onClick={reload} disabled={busy}>Reload server draft</button>}
    </div>}
    {recovery && editable && <div className="flex flex-wrap items-center gap-3 border-b border-[var(--border-color)] py-3 text-sm">
      <p>{recovery.revision === draft.revision ? 'A copy of your device edits is available.' : 'Device edits are based on an earlier server revision.'}</p>
      <button type="button" className={secondary} disabled={busy || Boolean(resolution)} onClick={restore}>Restore device edits</button>
      {hasRecoveryBase(recovery.baseline) && recovery.pending && recovery.revision === draft.revision && <button type="button" className={secondary} disabled={busy} onClick={() => {
        pendingRef.current = recovery.pending; void save();
      }}>Retry previous save</button>}
      <button type="button" className="underline" disabled={busy} onClick={async () => {
        await clearDevice(); setRecovery(null);
      }}>Discard copy</button>
      {reconciliation && <RecoveryPanel record={recovery} latest={baseline} schema={draft.schema}
        result={reconciliation} busy={busy} onChoose={(key, value) => setResolution({ revision: draft.revision,
          choices: { ...choices, [key]: value } })}
        onApply={() => { if (reconciliation.conflicts.every(row => row.choice)) void applyRecovery(reconciliation.form); }}
        onClose={() => setResolution(null)} />}
    </div>}
    {displayed?.diagnostics.some(item => item.code === 'SCHEMA_OUTDATED') && <p role="alert" className="py-2 text-sm">
      This draft uses an outdated schema. Start a new bookmark draft to submit under the active schema.
    </p>}
    {editable && form && <>
      <div className="sticky top-12 z-10 flex flex-wrap gap-2 border-b border-[var(--border-color)] bg-[var(--bg-primary)] py-3"
        role="group" aria-label="Draft actions">
        <button type="button" className={secondary} disabled={busy || Boolean(recovery)} onClick={() => remember(form, pendingRef.current, true)}>Save on this device</button>
        <button type="button" className={secondary} disabled={busy || failure?.conflict || Boolean(recovery)} onClick={save}>
          {pendingRef.current ? 'Retry save' : 'Save draft and validate'}
        </button>
        <button type="button" className={secondary} disabled={!fresh || busy} aria-expanded={preview} onClick={() => setPreview(!preview)}>Draft preview</button>
        <button type="button" className={primary} disabled={!fresh || busy || !compiled?.eligible || Boolean(recovery)} onClick={submit}>Submit for review</button>
      </div>
      {preview && fresh && <ListingPreview compilation={compiled} photoPath={photoId => `${path}/photos/${photoId}`} />}
      <fieldset disabled={busy || Boolean(pendingRef.current) || Boolean(recovery)} className="min-w-0">
        <Facts schema={draft.schema} form={form} set={change} compilation={compiled} mode={mode} reveal={reveal} errors={errors} />
        <Offers schema={draft.schema} form={form} set={change} errors={errors} limits={limits} />
        <Declarations form={form} set={change} errors={errors} />
        <Gallery path={path} form={form} set={change} media={media} upload={upload} errors={errors} limits={limits} />
      </fieldset>
      <section className="space-y-2 py-4" aria-label="Listing validation">
        <h2 className="font-semibold">Validation</h2>
        {compiled && <p className="text-sm text-[var(--text-secondary)]">
          {compiled.readiness.resolvedFields} of {compiled.readiness.applicableFields} applicable facts resolved.
          {dirty ? ' Save changes to update validation.' : compiled.eligible ? ' Ready to submit.' : ' Review the requirements below.'}
        </p>}
        <ul className="space-y-2 text-sm">{(compiled?.diagnostics || []).map((item, index) => <li key={`${item.code}-${index}`}>
          <button type="button" className="text-left font-medium underline underline-offset-4" onClick={() => target(item)}>{diagnosticMessage(item)}</button>
          <p className="text-[var(--text-secondary)]">{item.resolution !== item.explanation ? item.resolution : null}</p>
        </li>)}</ul>
      </section>
    </>}
    {draft && !editable && <section className="space-y-3">
      <h2 className="text-lg font-semibold">{draft.status === 'submitted' ? 'Submitted revision · awaiting review'
        : draft.status === 'approved' ? 'Approved for private preview' : 'Correct and resubmit'}</h2>
      {draft.status === 'rejected' && <button type="button" className={primary} onClick={reopen} disabled={busy}>Reopen draft</button>}
      {draft.status === 'approved' && <Link className={primary} to="preview">Open approved private preview</Link>}
      {!!draft.reviewHistory.length && <ul className="space-y-1 text-sm">
        {draft.reviewHistory.map(row => <li key={row.revision}>Revision {row.revision} · {row.outcome}{row.reason && ` · ${row.reason}`}</li>)}
      </ul>}
      {draft.submittedCompilation && <ListingPreview compilation={draft.submittedCompilation} photoPath={photoId => `${path}/photos/${photoId}`} />}
    </section>}
  </>;
}
