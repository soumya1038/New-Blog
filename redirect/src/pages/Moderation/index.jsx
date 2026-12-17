import React, { useContext } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { AuthContext } from '../../context/AuthContext';
import { useAction, useResource, time, status, labels } from './shared';
import Review from './Review';

const views = {
  overview: 'Overview',
  queue: 'Product verification',
  mine: 'My reviews',
  waiting: 'Awaiting seller',
  holds: 'Compliance holds',
  escalated: 'Escalations',
  appeals: 'Appeals',
  quality: 'Quality assurance',
  history: 'History',
  settings: 'Settings',
};
const seniorOnly = ['escalated', 'appeals', 'quality', 'settings'];
function Settings() {
  const { data, placeholder, reload } = useResource('/settings');
  const { busy, run, feedback } = useAction(reload);
  if (!data) return placeholder;
  const update = (body) => run('/settings', body, 'put');
  return (
    <div className="narrow">
      {feedback}
      <section>
        <h2>Junior reviewers</h2>
        <form
          className="bar"
          onSubmit={(e) => {
            e.preventDefault();
            update({ username: e.currentTarget.username.value, enabled: true });
          }}
        >
          <input aria-label="Exact username" placeholder="Exact username" name="username" required />
          <button disabled={busy}>Grant review access</button>
        </form>
        {data.accounts.map((account) => {
          const accuracy = data.accuracy.find((s) => s._id === account._id);
          return (
            <div className="bar" key={account._id}>
              <strong>@{account.username}</strong>
              <span>
                {accuracy
                  ? Math.round((100 * accuracy.correct) / accuracy.total) +
                    '% agreement · ' +
                    accuracy.total +
                    ' checked'
                  : 'No samples reviewed'}
              </span>
              <button disabled={busy} onClick={() => update({ username: account.username, enabled: false })}>
                Revoke access
              </button>
            </div>
          );
        })}
      </section>
      <section>
        <h2>Review deadlines</h2>
        <p>New deadlines apply to incoming cases.</p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const values = new FormData(e.currentTarget);
            update({
              hours: Object.fromEntries(Object.keys(data.config.hours).map((k) => [k, Number(values.get(k))])),
              samplePercent: Number(values.get('sample')),
            });
          }}
        >
          <div className="grid grid-cols-2 gap-3">
            {Object.entries(data.config.hours).map(([name, value]) => (
              <label key={name} className="capitalize">
                {name} (hours)
                <input type="number" min="1" max="720" required name={name} defaultValue={value} />
              </label>
            ))}
          </div>
          <label>
            Random QA sample (%)
            <input
              name="sample"
              type="number"
              required
              min="0"
              max="100"
              defaultValue={data.config.samplePercent}
            />
          </label>
          <button disabled={busy} className="primary">
            Save settings
          </button>
        </form>
      </section>
    </div>
  );
}
export function Queue({ data, view, set, params }) {
  const overview = view === 'overview';
  return (
    <>
      {overview && (
        <div className="bar">
          <strong>{data.pending} open</strong> · <span>{data.overdue} overdue</span>
          {data.tier === 'senior' && <span> · {data.escalated} with senior reviewers</span>}
        </div>
      )}
      {!data.storageReady && (
        <p className="notice">Review storage needs setup. Submissions and decisions are unavailable.</p>
      )}
      {!data.registrar && (
        <p className="notice">Evidence registration is offline. Approval needs a scoped registrar connection.</p>
      )}
      {overview ? (
        <h2>Recent decisions</h2>
      ) : (
        <form
          className="bar"
          onSubmit={(e) => {
            e.preventDefault();
            set({ view, ...Object.fromEntries(new FormData(e.currentTarget)) });
          }}
        >
          <input
            aria-label="Search cases"
            name="q"
            defaultValue={params.get('q') || ''}
            placeholder="Product title, case, product or seller ID"
          />
          <select aria-label="Source" name="source" defaultValue={params.get('source') || ''}>
            <option value="">All products</option>
            <option value="regular">Regular</option>
            <option value="handmade-bookmark">Bookmark</option>
            <option value="notebook">Notebook</option>
          </select>
          {['queue', 'history', 'mine'].includes(view) && (
            <select name="status" aria-label="Review status" defaultValue={params.get('status') || ''}>
              <option value="">All in view</option>
              {['pending', 'in_review', 'awaiting_seller', 'hold', 'escalated', 'resolved'].map((s) => (
                <option key={s} value={s}>
                  {labels[s]}
                </option>
              ))}
            </select>
          )}
          <button type="submit">Search</button>
        </form>
      )}
      {!data.items.length ? (
        <section>No matching cases.</section>
      ) : (
        <div className="scroll" tabIndex={0} role="region" aria-label="Review queue">
          <table>
            <thead>
              <tr>
                <th>Listing</th>
                <th>Review</th>
                <th>Priority</th>
                <th>{overview ? 'Decided' : 'Due or decided'}</th>
                <th>Tier</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((f) => (
                <tr key={f._id}>
                  <td>
                    <Link to={'/admin/moderation/' + f._id}>{f.title}</Link>
                    <small>
                      {f.source} · Revision {f.revision}
                    </small>
                  </td>
                  <td>
                    {f.appealOf ? 'Appeal · ' : ''}
                    {status(f)}
                  </td>
                  <td>{f.severity}</td>
                  <td>
                    {time(f.resolvedAt || f.slaDeadline)}
                    {!f.resolvedAt && f.status !== 'awaiting_seller' && Date.parse(f.slaDeadline) < Date.now() && (
                      <strong className="block alert">Overdue</strong>
                    )}
                  </td>
                  <td>
                    {f.tier}
                    <small>{f.assignedTo ? 'Assigned' : 'Unassigned'}</small>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="bar">
        {params.get('before') && (
          <button
            onClick={() => {
              params.delete('before');
              set(params);
            }}
          >
            Newest
          </button>
        )}
        {data.items.length === 30 && (
          <button
            onClick={() => {
              params.set('before', data.items.at(-1)._id);
              set(params);
            }}
          >
            Older cases
          </button>
        )}
      </div>
    </>
  );
}
function Workspace() {
  const [params, set] = useSearchParams();
  const view = Object.hasOwn(views, params.get('view')) ? params.get('view') : 'overview';
  const query = new URLSearchParams(params);
  if (view === 'overview') {
    query.set('view', 'history');
    query.set('status', 'resolved');
  }
  const { data, placeholder, reload } = useResource('/cases?' + query);
  if (!data) return placeholder;
  const senior = data.tier === 'senior';
  return (
    <>
      {senior && <Link to="/admin">Admin dashboard</Link>}
      <div className="bar justify-between">
        <h1>Moderation</h1>
        <button onClick={reload}>Refresh</button>
      </div>
      <nav aria-label="Moderation sections">
        {Object.entries(views)
          .filter(([key]) => senior || !seniorOnly.includes(key))
          .map(([key, label]) => (
            <Link key={key} aria-current={key === view ? 'page' : undefined} to={'?view=' + key}>
              {label}
            </Link>
          ))}
      </nav>
      {view === 'settings' && senior ? <Settings /> : <Queue key={view} {...{ view, set, params, data }} />}
    </>
  );
}
export default function Moderation() {
  const { id } = useParams();
  const { user } = useContext(AuthContext);
  const actor = user?._id || user?.id;
  return (
    <main className="qc" key={actor}>
      {!actor ? (
        <Link to="/login">Sign in to review listings</Link>
      ) : id ? (
        <Review key={id} id={id} actor={actor} />
      ) : (
        <Workspace />
      )}
    </main>
  );
}
