import { Fragment, useCallback, useEffect, useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router';
import { TUTORIALS } from '@fabric/core';
import { api, errorMessage } from '../api/client';
import type { ClassDetails, ClassSummary, EnrolledClass, ProjectSummary } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { dialogs } from '../components/dialogs';
import { ErrorNote, Spinner } from '../components/Layout';
import { timeAgo } from '../lib/format';

export function ClassesPage() {
  const { user, loading } = useAuth();
  const [data, setData] = useState<{ teaching: ClassSummary[]; enrolled: EnrolledClass[] } | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(() => {
    api
      .get<NonNullable<typeof data>>('/api/classes')
      .then(setData)
      .catch((e) => setError(errorMessage(e)));
  }, []);
  useEffect(() => {
    if (user) load();
  }, [user, load]);

  if (loading) return <Spinner />;
  if (!user) return <Navigate to="/login" state={{ from: '/classes' }} replace />;

  return (
    <div>
      <h1>{user.role === 'teacher' ? 'My Classes' : 'Classes'}</h1>
      {error && <ErrorNote message={error} />}

      {user.role === 'teacher' && (
        <section className="panel">
          <h2>Create a class</h2>
          <form
            className="inline-form"
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await api.post('/api/classes', { name });
                setName('');
                load();
              } catch (err) {
                setError(errorMessage(err));
              }
            }}
          >
            <input
              className="input"
              placeholder="Class name, e.g. Period 3"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              maxLength={80}
            />
            <button className="btn btn-primary">Create</button>
          </form>
          {data && data.teaching.length > 0 && (
            <ul className="class-list">
              {data.teaching.map((c) => (
                <li key={c.id}>
                  <Link to={`/classes/${c.id}`} className="class-name">
                    {c.name}
                  </Link>
                  <span className="muted small">
                    {c.memberCount} student{c.memberCount === 1 ? '' : 's'}
                  </span>
                  <span className="join-code" title="Students enter this code to join">
                    {c.joinCode}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section className="panel">
        <h2>Join a class</h2>
        <form
          className="inline-form"
          onSubmit={async (e) => {
            e.preventDefault();
            setMessage(null);
            try {
              const r = await api.post<{ class: { name: string; teacher: string } }>(
                '/api/classes/join',
                { joinCode: code },
              );
              setMessage(`You joined ${r.class.name} with ${r.class.teacher}.`);
              setCode('');
              load();
            } catch (err) {
              setMessage(errorMessage(err));
            }
          }}
        >
          <input
            className="input code-input"
            placeholder="Class code"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            maxLength={8}
            required
          />
          <button className="btn btn-secondary">Join</button>
        </form>
        {message && <p className="muted">{message}</p>}
        {data && data.enrolled.length > 0 && (
          <ul className="class-list">
            {data.enrolled.map((c) => (
              <li key={c.id}>
                <Link to={`/classes/${c.id}`} className="class-name">
                  {c.name}
                </Link>
                <span className="muted small">
                  with {c.teacher} · joined {timeAgo(c.joinedAt)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function StudentProjects({ classId, userId }: { classId: string; userId: string }) {
  const [items, setItems] = useState<ProjectSummary[] | null>(null);
  useEffect(() => {
    api
      .get<{ items: ProjectSummary[] }>(`/api/classes/${classId}/members/${userId}/projects`)
      .then((r) => setItems(r.items))
      .catch(() => setItems([]));
  }, [classId, userId]);
  if (!items) return <Spinner />;
  if (items.length === 0) return <p className="muted small">No projects yet.</p>;
  return (
    <ul className="small">
      {items.map((p) => (
        <li key={p.id}>
          <Link to={`/projects/${p.id}`}>{p.title}</Link>{' '}
          <span className="muted">· {timeAgo(p.updatedAt)}</span>
        </li>
      ))}
    </ul>
  );
}

export function ClassDetailPage() {
  const { id } = useParams();
  const { user, loading } = useAuth();
  const navigate = useNavigate();
  const [data, setData] = useState<ClassDetails | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(() => {
    api
      .get<ClassDetails>(`/api/classes/${id}`)
      .then(setData)
      .catch((e) => setError(errorMessage(e)));
  }, [id]);
  useEffect(() => {
    if (user) load();
  }, [user, load]);

  if (loading) return <Spinner />;
  if (!user) return <Navigate to="/login" state={{ from: `/classes/${id}` }} replace />;
  if (error) return <ErrorNote message={error} />;
  if (!data) return <Spinner />;

  if (data.role === 'student') {
    return (
      <div>
        <h1>{data.class.name}</h1>
        <p className="muted">Teacher: {data.class.teacher}</p>
        <p>Your teacher can see your tutorial progress and open your projects.</p>
        <div className="row-actions">
          <Link className="btn btn-primary" to="/tutorials">
            Go to tutorials
          </Link>
          <button
            className="btn btn-ghost"
            onClick={async () => {
              if (
                !(await dialogs.confirm(`Leave ${data.class.name}?`, {
                  confirmLabel: 'Leave',
                  danger: true,
                }))
              )
                return;
              await api.delete(`/api/classes/${data.class.id}/members/${user.id}`);
              navigate('/classes');
            }}
          >
            Leave class
          </button>
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="section-head">
        <div>
          <h1>{data.class.name}</h1>
          <p className="muted">
            Students join at <strong>{window.location.host}/classes</strong> with the code{' '}
            <span className="join-code">{data.class.joinCode}</span>
          </p>
        </div>
        <button
          className="btn btn-ghost"
          onClick={async () => {
            if (
              !(await dialogs.confirm(`Delete ${data.class.name}? Students keep their projects.`, {
                confirmLabel: 'Delete class',
                danger: true,
              }))
            )
              return;
            await api.delete(`/api/classes/${data.class.id}`);
            navigate('/classes');
          }}
        >
          Delete class
        </button>
      </div>
      <CreateStudents classId={data.class.id} onCreated={load} />
      {data.members.length === 0 ? (
        <div className="empty">
          <p>No students yet. Share the class code above, or create accounts for them.</p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="progress-table">
            <thead>
              <tr>
                <th>Student</th>
                {TUTORIALS.map((t, i) => (
                  <th key={t.id} title={t.title}>
                    {i + 1}. {t.title}
                  </th>
                ))}
                <th>Projects</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.members.map((m) => (
                <Fragment key={m.id}>
                  <tr>
                    <td>
                      <strong>{m.displayName}</strong>
                      <div className="muted small">@{m.username}</div>
                    </td>
                    {TUTORIALS.map((t) => (
                      <td key={t.id} className="center">
                        {m.completedTutorials.includes(t.id) ? (
                          <span className="done" aria-label="done">
                            ✓
                          </span>
                        ) : (
                          <span className="muted">–</span>
                        )}
                      </td>
                    ))}
                    <td className="center">
                      <button
                        className="btn btn-link"
                        onClick={() => setOpen(open === m.id ? null : m.id)}
                      >
                        {m.projectCount}
                      </button>
                    </td>
                    <td className="row-buttons">
                      {m.managed && (
                        <button
                          className="btn btn-ghost btn-small"
                          onClick={async () => {
                            if (
                              !(await dialogs.confirm(
                                `Give ${m.displayName} a new password? They'll be logged out everywhere.`,
                                { confirmLabel: 'Reset password' },
                              ))
                            )
                              return;
                            try {
                              const res = await api.post<{ username: string; password: string }>(
                                `/api/classes/${data.class.id}/members/${m.id}/password`,
                              );
                              await dialogs.alert(
                                `New password for @${res.username}: ${res.password}`,
                              );
                            } catch (e) {
                              await dialogs.alert(errorMessage(e));
                            }
                          }}
                        >
                          Reset password
                        </button>
                      )}
                      <button
                        className="btn btn-ghost btn-small"
                        onClick={async () => {
                          if (
                            !(await dialogs.confirm(`Remove ${m.displayName} from the class?`, {
                              confirmLabel: 'Remove',
                              danger: true,
                            }))
                          )
                            return;
                          await api.delete(`/api/classes/${data.class.id}/members/${m.id}`);
                          load();
                        }}
                      >
                        Remove
                      </button>
                    </td>
                  </tr>
                  {open === m.id && (
                    <tr>
                      <td colSpan={TUTORIALS.length + 3}>
                        <StudentProjects classId={data.class.id} userId={m.id} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

interface CreatedStudent {
  id: string;
  username: string;
  displayName: string;
  password: string;
}

/** Teachers type a list of names; Fabric creates accounts and shows the logins once. */
function CreateStudents({ classId, onCreated }: { classId: string; onCreated: () => void }) {
  const [open, setOpen] = useState(false);
  const [names, setNames] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedStudent[] | null>(null);

  async function create() {
    const list = names
      .split('\n')
      .map((n) => n.trim())
      .filter(Boolean);
    if (list.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.post<{ students: CreatedStudent[] }>(
        `/api/classes/${classId}/students`,
        { students: list.map((displayName) => ({ displayName })) },
      );
      setCreated(res.students);
      setNames('');
      onCreated();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  if (!open)
    return (
      <p>
        <button className="btn btn-ghost btn-small" onClick={() => setOpen(true)}>
          Create student accounts
        </button>{' '}
        <span className="muted small">
          For students without email. You can reset these passwords later.
        </span>
      </p>
    );
  return (
    <div className="card create-students">
      <h2>Create student accounts</h2>
      {created ? (
        <>
          <p>
            Write these down or print this page now: <strong>passwords aren't shown again</strong>{' '}
            (you can reset them later).
          </p>
          <table className="logins-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Username</th>
                <th>Password</th>
              </tr>
            </thead>
            <tbody>
              {created.map((s) => (
                <tr key={s.id}>
                  <td>{s.displayName}</td>
                  <td>
                    <code>{s.username}</code>
                  </td>
                  <td>
                    <code>{s.password}</code>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="row-actions">
            <button className="btn btn-ghost" onClick={() => window.print()}>
              Print
            </button>
            <button
              className="btn btn-primary"
              onClick={() => {
                setCreated(null);
                setOpen(false);
              }}
            >
              Done
            </button>
          </div>
        </>
      ) : (
        <>
          <label className="field">
            <span>One name per line</span>
            <textarea
              className="input"
              rows={6}
              value={names}
              onChange={(e) => setNames(e.target.value)}
              placeholder={'Ada Lovelace\nAlan Turing'}
            />
          </label>
          {error && <ErrorNote message={error} />}
          <div className="row-actions">
            <button className="btn btn-ghost" onClick={() => setOpen(false)}>
              Cancel
            </button>
            <button className="btn btn-primary" disabled={busy} onClick={create}>
              {busy ? 'Creating…' : 'Create accounts'}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
