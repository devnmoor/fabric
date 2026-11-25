import { useState } from 'react';
import { Link } from 'react-router';
import {
  checkTutorial,
  TUTORIALS,
  type CheckResult,
  type FabricProject,
  type Tutorial,
} from '@fabric/core';
import { api, errorMessage } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { dialogs } from '../components/dialogs';
import { Rich } from '../components/Rich';

export function TutorialPanel({
  tutorial,
  project,
  onLoadSolution,
  onPassed,
}: {
  tutorial: Tutorial;
  project: FabricProject;
  onLoadSolution(): void;
  onPassed?(): void;
}) {
  const { user } = useAuth();
  const [result, setResult] = useState<CheckResult | null>(null);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const index = TUTORIALS.findIndex((t) => t.id === tutorial.id);
  const next = TUTORIALS[index + 1];

  async function check() {
    const local = checkTutorial(tutorial, project);
    setResult(local);
    setNote(null);
    if (!local.passed) return;
    onPassed?.();
    if (!user) {
      setNote('Log in to save your progress.');
      return;
    }
    setSaving(true);
    try {
      await api.post(`/api/progress/${tutorial.id}`, { project });
      setNote('Progress saved.');
    } catch (e) {
      setNote(`Couldn't save progress: ${errorMessage(e)}`);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="tutorial">
      <h3>{tutorial.title}</h3>
      <p className="muted">{tutorial.summary}</p>
      <ol className="tutorial-steps">
        {tutorial.steps.map((s, i) => (
          <li key={i}>
            <strong>{s.title}.</strong> <Rich text={s.text} />
          </li>
        ))}
      </ol>
      <p className="concept">
        <strong>The hardware idea:</strong> {tutorial.concept}
      </p>
      <div className="tutorial-actions">
        <button className="btn btn-primary" onClick={check} disabled={saving}>
          Check my work
        </button>
        <button
          className="btn btn-ghost"
          onClick={async () => {
            if (
              await dialogs.confirm('Replace your blocks with the solution?', {
                confirmLabel: 'Show solution',
              })
            )
              onLoadSolution();
          }}
        >
          Show solution
        </button>
      </div>
      {result && (
        <div className={`note ${result.passed ? 'note-success' : 'note-warn'}`}>
          {result.message}
        </div>
      )}
      {note && <p className="muted small">{note}</p>}
      {result?.passed && next && (
        <Link className="btn btn-secondary" to={`/tutorials/${next.id}`}>
          Next: {next.title} →
        </Link>
      )}
    </div>
  );
}
