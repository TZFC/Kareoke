import React, { useMemo, useState } from 'react';
import { t } from '../i18n';
import { GlobalConfig, ReverbProfile } from '../types';
import { EditableNumber } from './EditableNumber';

interface MicMixerPanelProps {
  locale: string;
  globalConfig: GlobalConfig;
  saveGlobal: (config: GlobalConfig) => void;
}

export const MicMixerPanel: React.FC<MicMixerPanelProps> = ({
  locale,
  globalConfig,
  saveGlobal
}) => {
  const [profileName, setProfileName] = useState('');
  const profiles = globalConfig.reverbProfiles || [];
  const isReverbOff = (globalConfig.micReverb || 0) <= 0;

  const activeProfileId = useMemo(() => {
    const match = profiles.find(
      (p) =>
        Math.abs(p.micReverb - globalConfig.micReverb) < 0.005 &&
        Math.abs(p.micRoomSize - (globalConfig.micRoomSize ?? 0.8)) < 0.01 &&
        Math.abs(p.micDampening - (globalConfig.micDampening ?? 3000)) < 1
    );
    return match ? match.id : '';
  }, [profiles, globalConfig.micReverb, globalConfig.micRoomSize, globalConfig.micDampening]);

  const handleResetReverb = () => {
    // Resets to 0 (no reverb) so Tone.Freeverb DSP processing is skipped completely
    saveGlobal({
      ...globalConfig,
      micReverb: 0,
      micRoomSize: 0.8,
      micDampening: 3000
    });
  };

  const handleSelectProfile = (id: string) => {
    const chosen = profiles.find((p) => p.id === id);
    if (!chosen) return;
    saveGlobal({
      ...globalConfig,
      micReverb: chosen.micReverb,
      micRoomSize: chosen.micRoomSize,
      micDampening: chosen.micDampening
    });
  };

  const handleSaveProfile = () => {
    const trimmed = profileName.trim();
    if (!trimmed) return;

    const existing = profiles.find((p) => p.name.toLowerCase() === trimmed.toLowerCase());
    const nextProfile: ReverbProfile = {
      id: existing ? existing.id : `rev-${Date.now()}`,
      name: trimmed,
      micReverb: globalConfig.micReverb,
      micRoomSize: globalConfig.micRoomSize ?? 0.8,
      micDampening: globalConfig.micDampening ?? 3000
    };

    const nextProfiles = existing
      ? profiles.map((p) => (p.id === existing.id ? nextProfile : p))
      : [...profiles, nextProfile];

    saveGlobal({ ...globalConfig, reverbProfiles: nextProfiles });
    setProfileName('');
  };

  const handleDeleteProfile = () => {
    if (!activeProfileId) return;
    const nextProfiles = profiles.filter((p) => p.id !== activeProfileId);
    saveGlobal({ ...globalConfig, reverbProfiles: nextProfiles });
  };

  return (
    <>
      <h3 className="panel-title" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        {t(locale, 'micLiveMix')}
        <button
          className="btn-tiny"
          onClick={() =>
            saveGlobal({
              ...globalConfig,
              micVolume: 0.8,
              micBass: 0,
              micTreble: 0,
              micReverb: 0,
              micRoomSize: 0.8,
              micDampening: 3000,
              micAutoTune: false
            })
          }
        >
          {t(locale, 'reset')}
        </button>
      </h3>

      <div className="control-group">
        <label className="range-label">
          <span>
            {t(locale, 'micVolume')}:{' '}
            <EditableNumber
              value={globalConfig.micVolume}
              onChange={(val) => saveGlobal({ ...globalConfig, micVolume: val })}
              min={0}
              max={1}
            />
          </span>
          <input
            type="range"
            min="0"
            max="1"
            step="0.01"
            value={globalConfig.micVolume}
            onChange={(e) => saveGlobal({ ...globalConfig, micVolume: Number(e.target.value) })}
          />
        </label>

        <label className="range-label">
          <span>
            {t(locale, 'micBass')}:{' '}
            <EditableNumber
              value={globalConfig.micBass}
              onChange={(val) => saveGlobal({ ...globalConfig, micBass: Math.round(val) })}
              toFixed={0}
              suffix=" dB"
              min={-12}
              max={12}
            />
          </span>
          <input
            type="range"
            min="-12"
            max="12"
            step="1"
            value={globalConfig.micBass}
            onChange={(e) => saveGlobal({ ...globalConfig, micBass: Number(e.target.value) })}
          />
        </label>

        <label className="range-label">
          <span>
            {t(locale, 'micTreble')}:{' '}
            <EditableNumber
              value={globalConfig.micTreble}
              onChange={(val) => saveGlobal({ ...globalConfig, micTreble: Math.round(val) })}
              toFixed={0}
              suffix=" dB"
              min={-12}
              max={12}
            />
          </span>
          <input
            type="range"
            min="-12"
            max="12"
            step="1"
            value={globalConfig.micTreble}
            onChange={(e) => saveGlobal({ ...globalConfig, micTreble: Number(e.target.value) })}
          />
        </label>

        <label className="checkbox-row" style={{ fontSize: '0.84rem' }}>
          <input
            type="checkbox"
            checked={globalConfig.micAutoTune || false}
            onChange={(e) => saveGlobal({ ...globalConfig, micAutoTune: e.target.checked })}
          />
          <span>{t(locale, 'micAutoTune')}</span>
        </label>
      </div>

      {/* Dedicated Reverb Panel with Skip-Processing Reset & Reusable Profiles */}
      <div className="reverb-section-card">
        <div className="reverb-section-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span className="compact-section-title">{t(locale, 'micReverb')}</span>
            {isReverbOff && (
              <span className="reverb-bypass-pill">{t(locale, 'reverbOffBypassed')}</span>
            )}
          </div>
          <button className="btn-tiny" onClick={handleResetReverb}>
            {t(locale, 'reset')}
          </button>
        </div>

        {/* Reusable Saved Reverb Profiles */}
        <div className="reverb-profile-row">
          <select
            aria-label={t(locale, 'reverbProfiles')}
            value={activeProfileId}
            onChange={(e) => handleSelectProfile(e.target.value)}
            style={{ flex: 1, minWidth: 0, padding: '5px 8px', fontSize: '0.78rem' }}
          >
            <option value="">{t(locale, 'selectReverbProfile')}</option>
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({Math.round(p.micReverb * 100)}%)
              </option>
            ))}
          </select>
          {activeProfileId && (
            <button
              className="btn-inline-delete"
              onClick={handleDeleteProfile}
              title={t(locale, 'delete')}
            >
              ×
            </button>
          )}
        </div>

        <div className="reverb-profile-row">
          <input
            type="text"
            value={profileName}
            placeholder={t(locale, 'reverbProfilePlaceholder')}
            onChange={(e) => setProfileName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleSaveProfile();
            }}
            style={{ flex: 1, minWidth: 0, padding: '5px 8px', fontSize: '0.78rem' }}
          />
          <button
            className="btn-tiny"
            onClick={handleSaveProfile}
            disabled={!profileName.trim()}
            style={{ opacity: profileName.trim() ? 1 : 0.45, padding: '5px 10px' }}
          >
            {t(locale, 'saveProfile')}
          </button>
        </div>

        <div className="control-group" style={{ gap: 8 }}>
          <label className="range-label">
            <span>
              {t(locale, 'micReverb')}:{' '}
              <EditableNumber
                value={globalConfig.micReverb}
                onChange={(val) => saveGlobal({ ...globalConfig, micReverb: val })}
                min={0}
                max={1}
              />
            </span>
            <input
              type="range"
              min="0"
              max="1"
              step="0.01"
              value={globalConfig.micReverb}
              onChange={(e) => saveGlobal({ ...globalConfig, micReverb: Number(e.target.value) })}
            />
          </label>

          <label className="range-label" style={{ opacity: isReverbOff ? 0.52 : 1 }}>
            <span>
              {t(locale, 'micRoomSize')}:{' '}
              <EditableNumber
                value={globalConfig.micRoomSize ?? 0.8}
                onChange={(val) => saveGlobal({ ...globalConfig, micRoomSize: val })}
                min={0}
                max={1}
              />
            </span>
            <input
              type="range"
              min="0"
              max="1"
              step="0.05"
              value={globalConfig.micRoomSize ?? 0.8}
              onChange={(e) => saveGlobal({ ...globalConfig, micRoomSize: Number(e.target.value) })}
            />
          </label>

          <label className="range-label" style={{ opacity: isReverbOff ? 0.52 : 1 }}>
            <span>
              {t(locale, 'micDampening')}:{' '}
              <EditableNumber
                value={globalConfig.micDampening ?? 3000}
                onChange={(val) => saveGlobal({ ...globalConfig, micDampening: val })}
                toFixed={0}
                suffix=" Hz"
                min={1000}
                max={8000}
              />
            </span>
            <input
              type="range"
              min="1000"
              max="8000"
              step="100"
              value={globalConfig.micDampening ?? 3000}
              onChange={(e) => saveGlobal({ ...globalConfig, micDampening: Number(e.target.value) })}
            />
          </label>
        </div>
      </div>
    </>
  );
};
