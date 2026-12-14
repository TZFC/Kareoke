import React from 'react';
import { t } from '../i18n';
import { GlobalConfig, DeviceItem } from '../types';

interface DeviceSelectorProps {
  locale: string;
  globalConfig: GlobalConfig;
  devices: DeviceItem[];
  saveGlobal: (config: GlobalConfig) => void;
  onClose: () => void;
}

export const DeviceSelector: React.FC<DeviceSelectorProps> = ({
  locale,
  globalConfig,
  devices,
  saveGlobal,
  onClose
}) => {
  const isMicMissing = Boolean(
    globalConfig.microphoneDevice &&
      !devices.some((d) => d.kind === 'audioinput' && d.deviceId === globalConfig.microphoneDevice)
  );
  const isAudMissing = Boolean(
    globalConfig.audienceDevice &&
      !devices.some((d) => d.kind === 'audiooutput' && d.deviceId === globalConfig.audienceDevice)
  );
  const isMonMissing = Boolean(
    globalConfig.monitorDevice &&
      !devices.some((d) => d.kind === 'audiooutput' && d.deviceId === globalConfig.monitorDevice)
  );

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="panel device-modal" onClick={(e) => e.stopPropagation()}>
        <div className="device-modal-header">
          <h3 className="panel-title" style={{ margin: 0 }}>
            {t(locale, 'audioDevices')}
          </h3>
          <button onClick={onClose} style={{ padding: '4px 10px', fontSize: '0.82rem' }}>
            {t(locale, 'close')}
          </button>
        </div>

        <div className="control-group">
          <label className="range-label">
            <span>{t(locale, 'microphoneDevice')}</span>
            <select
              value={globalConfig.microphoneDevice}
              style={{
                color: isMicMissing ? '#ff4444' : 'inherit',
                borderColor: isMicMissing ? '#ff4444' : undefined
              }}
              onChange={(e) => {
                window.electronAPI.log(
                  'info',
                  `User input: Selected microphone device: ${e.target.value || 'none'}`
                );
                saveGlobal({ ...globalConfig, microphoneDevice: e.target.value });
              }}
            >
              <option value="">{t(locale, 'selectMicrophone')}</option>
              {isMicMissing && (
                <option value={globalConfig.microphoneDevice}>
                  [{t(locale, 'disconnectedDevice')}]
                </option>
              )}
              {devices
                .filter((device) => device.kind === 'audioinput')
                .map((device) => (
                  <option key={device.deviceId} value={device.deviceId}>
                    {device.label || t(locale, 'microphoneDevice')}
                  </option>
                ))}
            </select>
          </label>

          <label className="range-label">
            <span>{t(locale, 'audienceDevice')}</span>
            <select
              value={globalConfig.audienceDevice}
              style={{
                color: isAudMissing ? '#ff4444' : 'inherit',
                borderColor: isAudMissing ? '#ff4444' : undefined
              }}
              onChange={(e) => {
                window.electronAPI.log(
                  'info',
                  `User input: Selected audience device: ${e.target.value || 'none'}`
                );
                saveGlobal({ ...globalConfig, audienceDevice: e.target.value });
              }}
            >
              <option value="">{t(locale, 'selectAudience')}</option>
              {isAudMissing && (
                <option value={globalConfig.audienceDevice}>
                  [{t(locale, 'disconnectedDevice')}]
                </option>
              )}
              {devices
                .filter((device) => device.kind === 'audiooutput')
                .map((device) => (
                  <option key={device.deviceId} value={device.deviceId}>
                    {device.label || t(locale, 'outputDevice')}
                  </option>
                ))}
            </select>
          </label>

          <label className="range-label">
            <span>{t(locale, 'monitorDevice')}</span>
            <select
              value={globalConfig.monitorDevice}
              style={{
                color: isMonMissing ? '#ff4444' : 'inherit',
                borderColor: isMonMissing ? '#ff4444' : undefined
              }}
              onChange={(e) => {
                window.electronAPI.log(
                  'info',
                  `User input: Selected monitor device: ${e.target.value || 'none'}`
                );
                saveGlobal({ ...globalConfig, monitorDevice: e.target.value });
              }}
            >
              <option value="">{t(locale, 'selectMonitor')}</option>
              {isMonMissing && (
                <option value={globalConfig.monitorDevice}>
                  [{t(locale, 'disconnectedDevice')}]
                </option>
              )}
              {devices
                .filter((device) => device.kind === 'audiooutput')
                .map((device) => (
                  <option key={device.deviceId} value={device.deviceId}>
                    {device.label || t(locale, 'outputDevice')}
                  </option>
                ))}
            </select>
          </label>
        </div>
      </div>
    </div>
  );
};
