import React, { useEffect, useState } from 'react';
import { t } from '../i18n';

interface UpdateStatus {
  state: 'idle' | 'checking' | 'available' | 'downloading' | 'downloaded' | 'up-to-date' | 'error';
  version?: string;
  percent?: number;
  message?: string;
  releaseUrl?: string;
}

interface UpdateButtonProps {
  locale: string;
}

export const UpdateButton: React.FC<UpdateButtonProps> = ({ locale }) => {
  const [appVersion, setAppVersion] = useState<string>('');
  const [status, setStatus] = useState<UpdateStatus>({ state: 'idle' });

  useEffect(() => {
    const unsub = window.electronAPI.onUpdateStatus?.((_, payload: UpdateStatus) => {
      setStatus(payload);
    });
    window.electronAPI.getAppVersion?.().then(setAppVersion).catch(() => {});
    return () => {
      unsub?.();
    };
  }, []);

  const handleClick = async () => {
    if (status.state === 'checking' || status.state === 'downloading') return;
    if (status.state === 'downloaded' || status.state === 'available') {
      await window.electronAPI.installUpdate();
      return;
    }
    await window.electronAPI.checkForUpdates();
  };

  let label = t(locale, 'checkUpdates');
  if (status.state === 'checking') {
    label = t(locale, 'checkingUpdates');
  } else if (status.state === 'downloading') {
    label = t(locale, 'updatingProgress').replace('{percent}', String(status.percent ?? 0));
  } else if (status.state === 'downloaded') {
    label = status.version
      ? `${t(locale, 'restartToUpdate')} (v${status.version})`
      : t(locale, 'restartToUpdate');
  } else if (status.state === 'available') {
    label = status.version
      ? `${t(locale, 'openRelease')} (${status.version})`
      : t(locale, 'openRelease');
  } else if (status.state === 'up-to-date') {
    label = appVersion ? `${t(locale, 'upToDate')} (v${appVersion})` : t(locale, 'upToDate');
  } else if (status.state === 'error') {
    label = t(locale, 'updateFailed');
  }

  const isActionReady = status.state === 'downloaded' || status.state === 'available';
  const isBusy = status.state === 'checking' || status.state === 'downloading';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        {appVersion && (
          <span style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>v{appVersion}</span>
        )}
        <button
          onClick={handleClick}
          disabled={isBusy}
          title={status.message || t(locale, 'checkUpdates')}
          style={{
            padding: '7px 12px',
            fontSize: '0.84rem',
            background: isActionReady
              ? 'rgba(16, 185, 129, 0.25)'
              : status.state === 'error'
                ? 'rgba(239, 68, 68, 0.2)'
                : undefined,
            borderColor: isActionReady
              ? 'rgba(16, 185, 129, 0.6)'
              : status.state === 'error'
                ? 'rgba(239, 68, 68, 0.5)'
                : undefined,
            color: isActionReady ? '#34d399' : status.state === 'error' ? '#f87171' : undefined,
            opacity: isBusy ? 0.7 : 1
          }}
        >
          {label}
        </button>
      </div>
      {status.state === 'error' && status.message && (
        <span style={{ fontSize: '0.72rem', color: 'var(--danger)', maxWidth: 260, textAlign: 'right' }}>
          {status.message}
        </span>
      )}
    </div>
  );
};
