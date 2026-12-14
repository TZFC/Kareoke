import React from 'react';
import { t } from '../i18n';
import { ProcessingJobState } from '../types';

interface BackgroundJobBarProps {
  locale: string;
  job: ProcessingJobState | null;
  onDismiss: () => void;
}

type CheckpointStatus = 'pending' | 'active' | 'done' | 'error';

function getCheckpointStatuses(job: ProcessingJobState): {
  separation: CheckpointStatus;
  lyrics: CheckpointStatus;
} {
  if (job.kind === 'lrc' || job.kind === 'nmn') {
    if (job.stage === 'done') return { separation: 'done', lyrics: 'done' };
    if (job.stage === 'error') return { separation: 'done', lyrics: 'error' };
    return { separation: 'done', lyrics: 'active' };
  }

  switch (job.stage) {
    case 'queued':
    case 'separation':
      return { separation: 'active', lyrics: 'pending' };
    case 'lyrics':
      return { separation: 'done', lyrics: 'active' };
    case 'done':
      return { separation: 'done', lyrics: 'done' };
    case 'error':
      return {
        separation: job.percent >= 72 ? 'done' : 'error',
        lyrics: job.percent >= 72 ? 'error' : 'pending'
      };
  }
}

function statusIcon(status: CheckpointStatus): string {
  switch (status) {
    case 'done':
      return '✓';
    case 'active':
      return '●';
    case 'error':
      return '✕';
    default:
      return '○';
  }
}

export const BackgroundJobBar: React.FC<BackgroundJobBarProps> = ({ locale, job, onDismiss }) => {
  if (!job) return null;

  const checkpoints = getCheckpointStatuses(job);
  const clampedPct = Math.max(0, Math.min(100, job.percent));

  return (
    <div className={`bg-job-card ${job.stage === 'error' ? 'is-error' : ''}`}>
      <div className="bg-job-header">
        <span className="bg-job-title" title={job.songName}>
          {job.songName}
        </span>
        <div className="bg-job-meta">
          {job.queuedCount > 0 && (
            <span className="bg-job-queue-badge">
              {t(locale, 'queuedSuffix').replace('{count}', String(job.queuedCount))}
            </span>
          )}
          <span className="bg-job-percent">
            {job.stage === 'error' ? '!' : `${clampedPct}%`}
          </span>
          {(job.stage === 'done' || job.stage === 'error') && (
            <button className="bg-job-dismiss" onClick={onDismiss} aria-label="Dismiss">
              ×
            </button>
          )}
        </div>
      </div>

      <div className="bg-job-track">
        <div
          className={`bg-job-fill ${job.stage === 'done' ? 'is-done' : ''} ${job.stage === 'error' ? 'is-error' : ''}`}
          style={{ width: `${job.stage === 'error' ? 100 : clampedPct}%` }}
        />
      </div>

      <div className="bg-job-checkpoints">
        <span className={`bg-checkpoint is-${checkpoints.separation}`}>
          <span className="bg-checkpoint-icon">{statusIcon(checkpoints.separation)}</span>
          {t(locale, 'checkpointSeparation')}
        </span>
        <span className="bg-checkpoint-sep">→</span>
        <span className={`bg-checkpoint is-${checkpoints.lyrics}`}>
          <span className="bg-checkpoint-icon">{statusIcon(checkpoints.lyrics)}</span>
          {t(locale, 'checkpointLyrics')}
        </span>
      </div>

      {job.stage === 'error' && job.error && (
        <div className="bg-job-error-msg">{job.error}</div>
      )}
    </div>
  );
};
