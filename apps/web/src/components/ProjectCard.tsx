import { Link } from 'react-router';
import { BOARDS } from '@fabric/core';
import type { ProjectCard as Card } from '../api/types';
import { timeAgo } from '../lib/format';

/** A little LED strip whose pattern is derived from the project id, so each card looks different. */
function Thumb({ id }: { id: string }) {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return (
    <div className="thumb" aria-hidden="true">
      {Array.from({ length: 8 }, (_, i) => (
        <span
          key={i}
          className={`thumb-led ${(h >> i) & 1 ? 'on' : ''}`}
          style={{ ['--led' as string]: `${(i * 45 + h) % 360}` }}
        />
      ))}
    </div>
  );
}

export function ProjectCardView({ project }: { project: Card }) {
  return (
    <Link to={`/projects/${project.id}`} className="project-card">
      <Thumb id={project.id} />
      <div className="project-card-body">
        <h3>{project.title}</h3>
        <p className="muted small">
          by {project.author.displayName} · {BOARDS[project.board]?.name ?? project.board}
        </p>
        <p className="muted small">
          {project.sharedAt ? timeAgo(project.sharedAt) : ''}
          {project.remixCount > 0 &&
            ` · ${project.remixCount} remix${project.remixCount === 1 ? '' : 'es'}`}
        </p>
      </div>
    </Link>
  );
}
