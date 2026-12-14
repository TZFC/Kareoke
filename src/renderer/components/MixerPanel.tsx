import React from 'react';
import { t } from '../i18n';
import { SongConfig } from '../types';
import { EditableNumber } from './EditableNumber';

interface MixerPanelProps {
  locale: string;
  songConfig: SongConfig;
  updateConfig: (changes: Partial<SongConfig>) => void;
}

export const MixerPanel: React.FC<MixerPanelProps> = ({
  locale,
  songConfig,
  updateConfig
}) => {
  const isPitchLinked = songConfig.linkPitchShift !== false;

  const setInstrumentalPitch = (pitch: number) => {
    if (isPitchLinked) {
      updateConfig({ instrumentalPitch: pitch, vocalPitch: pitch });
    } else {
      updateConfig({ instrumentalPitch: pitch });
    }
  };

  const setVocalPitch = (pitch: number) => {
    if (isPitchLinked) {
      updateConfig({ vocalPitch: pitch, instrumentalPitch: pitch });
    } else {
      updateConfig({ vocalPitch: pitch });
    }
  };

  const handleToggleLinkPitch = (checked: boolean) => {
    if (checked && songConfig.vocalPitch !== songConfig.instrumentalPitch) {
      updateConfig({ linkPitchShift: true, vocalPitch: songConfig.instrumentalPitch });
    } else {
      updateConfig({ linkPitchShift: checked });
    }
  };

  return (
    <div className="mixer-compact-wrap">
      <div className="mixer-compact-header">
        <span className="compact-section-title">
          {t(locale, 'instrumental')} / {t(locale, 'vocal')}
        </span>
        <label className="checkbox-row compact-link-toggle">
          <input
            type="checkbox"
            checked={isPitchLinked}
            onChange={(e) => handleToggleLinkPitch(e.target.checked)}
          />
          <span>{t(locale, 'linkPitchShift')}</span>
        </label>
      </div>

      <div className="mixer-tracks-grid">
        <div className="mixer-track-card">
          <div className="mixer-track-header">
            <span className="mixer-track-name">{t(locale, 'instrumental')}</span>
            <button
              className="btn-tiny"
              onClick={() =>
                updateConfig(
                  isPitchLinked
                    ? { instrumentalVolume: 1, instrumentalPitch: 0, vocalPitch: 0 }
                    : { instrumentalVolume: 1, instrumentalPitch: 0 }
                )
              }
            >
              {t(locale, 'reset')}
            </button>
          </div>
          <label className="compact-slider-row">
            <span>
              {t(locale, 'volume')}:{' '}
              <EditableNumber
                value={songConfig.instrumentalVolume}
                onChange={(val) => updateConfig({ instrumentalVolume: val })}
                min={0}
                max={1}
              />
            </span>
            <input
              type="range"
              min="0"
              max="1"
              step="0.01"
              value={songConfig.instrumentalVolume}
              onChange={(e) => updateConfig({ instrumentalVolume: Number(e.target.value) })}
            />
          </label>
          <div className="compact-pitch-row">
            <button
              className="btn-pitch"
              title={t(locale, 'pitchDown')}
              onClick={() => setInstrumentalPitch(songConfig.instrumentalPitch - 1)}
            >
              -1
            </button>
            <div className="value-label compact-pitch-val">
              <EditableNumber
                value={songConfig.instrumentalPitch}
                onChange={(val) => setInstrumentalPitch(Math.round(val))}
                toFixed={0}
                suffix=" st"
              />
            </div>
            <button
              className="btn-pitch"
              title={t(locale, 'pitchUp')}
              onClick={() => setInstrumentalPitch(songConfig.instrumentalPitch + 1)}
            >
              +1
            </button>
          </div>
        </div>

        <div className="mixer-track-card">
          <div className="mixer-track-header">
            <span className="mixer-track-name">{t(locale, 'vocal')}</span>
            <button
              className="btn-tiny"
              onClick={() =>
                updateConfig(
                  isPitchLinked
                    ? { vocalVolume: 1, vocalPitch: 0, instrumentalPitch: 0 }
                    : { vocalVolume: 1, vocalPitch: 0 }
                )
              }
            >
              {t(locale, 'reset')}
            </button>
          </div>
          <label className="compact-slider-row">
            <span>
              {t(locale, 'volume')}:{' '}
              <EditableNumber
                value={songConfig.vocalVolume}
                onChange={(val) => updateConfig({ vocalVolume: val })}
                min={0}
                max={1}
              />
            </span>
            <input
              type="range"
              min="0"
              max="1"
              step="0.01"
              value={songConfig.vocalVolume}
              onChange={(e) => updateConfig({ vocalVolume: Number(e.target.value) })}
            />
          </label>
          <div className="compact-pitch-row">
            <button
              className="btn-pitch"
              title={t(locale, 'pitchDown')}
              onClick={() => setVocalPitch(songConfig.vocalPitch - 1)}
            >
              -1
            </button>
            <div className="value-label compact-pitch-val">
              <EditableNumber
                value={songConfig.vocalPitch}
                onChange={(val) => setVocalPitch(Math.round(val))}
                toFixed={0}
                suffix=" st"
              />
            </div>
            <button
              className="btn-pitch"
              title={t(locale, 'pitchUp')}
              onClick={() => setVocalPitch(songConfig.vocalPitch + 1)}
            >
              +1
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
