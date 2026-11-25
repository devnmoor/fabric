import { useCallback, useEffect, useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router';
import { BOARDS } from '@fabric/core';
import { api, errorMessage } from '../api/client';
import type { ProjectCard, ProjectDetails, ProjectSummary } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { dialogs } from '../components/dialogs';
import { ErrorNote, Spinner } from '../components/Layout';
import { ProjectCardView } from '../components/ProjectCard';
import { Stage } from '../editor/Stage';
import { useSimulation } from '../editor/useSimulation';
import { timeAgo } from '../lib/format';

function ProjectPlayer({ project }: { project: ProjectDetails }) {
  const sim = useSimulation(project.data);
  return <Stage sim={sim} />;
}

export function ProjectPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [project, setProject] = useState<ProjectDetails | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [description, setDescription] = useState('');

  useEffect(() => {
    api
      .get<{ project: ProjectDetails }>(`/api/projects/${id}`)
      .then((r) => {
        setProject(r.project);
        setDescription(r.project.description);
      })
      .catch((e) => setError(errorMessage(e)));
  }, [id]);

  if (error) return <ErrorNote message={error} />;
  if (!project) return <Spinner />;

  const update = async (changes: Partial<Pick<ProjectDetails, 'isPublic' | 'description'>>) => {
    try {
      const r = await api.patch<{ project: ProjectDetails }>(
        `/api/projects/${project.id}`,
        changes,
      );
      setProject(r.project);
    } catch (e) {
      await dialogs.alert(errorMessage(e));
    }
  };

  const remix = async () => {
    if (!user) return navigate('/login', { state: { from: `/projects/${project.id}` } });
    try {
      const r = await api.post<{ project: ProjectDetails }>(`/api/projects/${project.id}/remix`);
      navigate(`/projects/${r.project.id}/edit`, { state: { fresh: r.project } });
    } catch (e) {
      await dialogs.alert(errorMessage(e));
    }
  };

  return (
    <div className="project-page">
      <div className="project-main">
        <h1>{project.title}</h1>
        <p className="muted">
          by <Link to={`/users/${project.owner.username}`}>{project.owner.displayName}</Link> ·{' '}
          {BOARDS[project.board]?.name ?? project.board}
          {project.sharedAt && ` · shared ${timeAgo(project.sharedAt)}`}
          {!project.isPublic && ' · private'}
        </p>
        {project.remixOf && (
          <p className="muted small">
            Remix of <Link to={`/projects/${project.remixOf.id}`}>{project.remixOf.title}</Link>
            {project.remixOf.owner && ` by ${project.remixOf.owner}`}
          </p>
        )}
        <ProjectPlayer project={project} />
        <div className="project-actions">
          <Link className="btn btn-primary" to={`/projects/${project.id}/edit`}>
            {project.canEdit ? 'Open in editor' : 'See inside'}
          </Link>
          {!project.canEdit && (
            <button className="btn btn-secondary" onClick={remix}>
              Remix
            </button>
          )}
          {project.canEdit && (
            <button
              className="btn btn-secondary"
              onClick={() => update({ isPublic: !project.isPublic })}
            >
              {project.isPublic ? 'Unshare' : 'Share'}
            </button>
          )}
        </div>
      </div>
      <aside className="project-side">
        <h2>About this project</h2>
        {project.canEdit ? (
          <>
            <textarea
              className="input textarea"
              value={description}
              maxLength={2000}
              placeholder="What does it do? How do you use it?"
              onChange={(e) => setDescription(e.target.value)}
            />
            <button
              className="btn btn-ghost btn-small"
              disabled={description === project.description}
              onClick={() => update({ description })}
            >
              Save description
            </button>
          </>
        ) : (
          <p className="description">{project.description || 'No description yet.'}</p>
        )}
        <p className="muted small">
          {project.remixCount} remix{project.remixCount === 1 ? '' : 'es'} · updated{' '}
          {timeAgo(project.updatedAt)}
        </p>
        <p className="muted small">
          Hold buttons with the mouse or keys 1–4. Click the switches to flip them.
        </p>
      </aside>
    </div>
  );
}

export function MyStuffPage() {
  const { user, loading } = useAuth();
  const [items, setItems] = useState<ProjectSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const navigate = useNavigate();

  const load = useCallback(() => {
    api
      .get<{ items: ProjectSummary[] }>('/api/projects')
      .then((r) => setItems(r.items))
      .catch((e) => setError(errorMessage(e)));
  }, []);
  useEffect(() => {
    if (user) load();
  }, [user, load]);

  if (loading) return <Spinner />;
  if (!user) return <Navigate to="/login" state={{ from: '/mystuff' }} replace />;

  return (
    <div>
      <div className="section-head">
        <h1>My Stuff</h1>
        <button
          className="btn btn-primary"
          onClick={async () => {
            try {
              const r = await api.post<{ project: ProjectDetails }>('/api/projects', {
                title: 'Untitled project',
              });
              navigate(`/projects/${r.project.id}/edit`, { state: { fresh: r.project } });
            } catch (e) {
              setError(errorMessage(e));
            }
          }}
        >
          + New project
        </button>
      </div>
      {error && <ErrorNote message={error} />}
      {!items ? (
        <Spinner />
      ) : items.length === 0 ? (
        <div className="empty">
          <p>No projects yet.</p>
          <Link className="btn btn-secondary" to="/tutorials/blink">
            Start with the Blink tutorial
          </Link>
        </div>
      ) : (
        <ul className="project-list">
          {items.map((p) => (
            <li key={p.id} className="project-row">
              <Link to={`/projects/${p.id}/edit`} className="project-row-title">
                {p.title}
              </Link>
              <span className="muted small">
                {BOARDS[p.board]?.name ?? p.board} · edited {timeAgo(p.updatedAt)}
              </span>
              {p.isPublic && <span className="badge badge-green">shared</span>}
              <span className="nav-spacer" />
              <Link className="btn btn-ghost btn-small" to={`/projects/${p.id}`}>
                Page
              </Link>
              <button
                className="btn btn-ghost btn-small"
                onClick={async () => {
                  if (
                    !(await dialogs.confirm(`Delete "${p.title}"? This can't be undone.`, {
                      confirmLabel: 'Delete',
                      danger: true,
                    }))
                  )
                    return;
                  try {
                    await api.delete(`/api/projects/${p.id}`);
                    load();
                  } catch (e) {
                    setError(errorMessage(e));
                  }
                }}
              >
                Delete
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function ExplorePage() {
  const [items, setItems] = useState<ProjectCard[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [submitted, setSubmitted] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchPage = useCallback(async (q: string, after: string | null) => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ limit: '24' });
      if (q) params.set('q', q);
      if (after) params.set('cursor', after);
      const r = await api.get<{ items: ProjectCard[]; nextCursor: string | null }>(
        `/api/gallery?${params}`,
      );
      setItems((prev) => (after ? [...prev, ...r.items] : r.items));
      setCursor(r.nextCursor);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchPage(submitted, null);
  }, [submitted, fetchPage]);

  return (
    <div>
      <div className="section-head">
        <h1>Explore</h1>
        <form
          className="search"
          onSubmit={(e) => {
            e.preventDefault();
            setSubmitted(query.trim());
          }}
        >
          <input
            className="input"
            placeholder="Search projects"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button className="btn btn-secondary">Search</button>
        </form>
      </div>
      {error && <ErrorNote message={error} />}
      {items.length === 0 && !loading ? (
        <div className="empty">
          <p>
            {submitted ? 'No projects match that search.' : 'Nothing shared yet. Be the first!'}
          </p>
        </div>
      ) : (
        <div className="card-grid">
          {items.map((p) => (
            <ProjectCardView key={p.id} project={p} />
          ))}
        </div>
      )}
      {loading && <Spinner />}
      {cursor && !loading && (
        <div className="center">
          <button className="btn btn-secondary" onClick={() => fetchPage(submitted, cursor)}>
            Load more
          </button>
        </div>
      )}
    </div>
  );
}

export function ProfilePage() {
  const { username } = useParams();
  const [data, setData] = useState<{
    user: { username: string; displayName: string; role: string; createdAt: string };
    projects: ProjectCard[];
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api
      .get<NonNullable<typeof data>>(`/api/users/${username}`)
      .then(setData)
      .catch((e) => setError(errorMessage(e)));
  }, [username]);
  if (error) return <ErrorNote message={error} />;
  if (!data) return <Spinner />;
  return (
    <div>
      <div className="profile-head">
        <span className="avatar avatar-large">
          {data.user.displayName.slice(0, 1).toUpperCase()}
        </span>
        <div>
          <h1>{data.user.displayName}</h1>
          <p className="muted">
            @{data.user.username} · {data.user.role === 'teacher' ? 'Teacher' : 'Maker'} · joined{' '}
            {timeAgo(data.user.createdAt)}
          </p>
        </div>
      </div>
      <h2>Shared projects</h2>
      {data.projects.length === 0 ? (
        <p className="muted">No shared projects yet.</p>
      ) : (
        <div className="card-grid">
          {data.projects.map((p) => (
            <ProjectCardView key={p.id} project={p} />
          ))}
        </div>
      )}
    </div>
  );
}
