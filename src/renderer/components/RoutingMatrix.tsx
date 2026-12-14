import React from 'react';
import { t } from '../i18n';
import { GlobalConfig, SongConfig } from '../types';

interface RoutingMatrixProps {
  locale: string;
  globalConfig: GlobalConfig;
  songConfig: SongConfig;
  saveGlobal: (config: GlobalConfig) => void;
  updateConfig: (changes: Partial<SongConfig>) => void;
}

export const RoutingMatrix: React.FC<RoutingMatrixProps> = ({
  locale,
  globalConfig,
  songConfig,
  saveGlobal,
  updateConfig
}) => {
  return (
    <div className="routing-matrix-wrap">
      <div className="compact-section-title">{t(locale, 'audioRouting')}</div>
      <table className="routing-table">
        <thead>
          <tr>
            <th />
            <th>{t(locale, 'routingOutput')}</th>
            <th>{t(locale, 'routingMonitor')}</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td className="routing-stem-label">{t(locale, 'instrumentalStem')}</td>
            <td>
              <input
                type="checkbox"
                checked={songConfig.routeBackingToAudience}
                onChange={(e) => updateConfig({ routeBackingToAudience: e.target.checked })}
              />
            </td>
            <td>
              <input
                type="checkbox"
                checked={songConfig.routeBackingToMonitor}
                onChange={(e) => updateConfig({ routeBackingToMonitor: e.target.checked })}
              />
            </td>
          </tr>
          <tr>
            <td className="routing-stem-label">{t(locale, 'vocalStem')}</td>
            <td>
              <input
                type="checkbox"
                checked={songConfig.routeVocalToAudience}
                onChange={(e) => updateConfig({ routeVocalToAudience: e.target.checked })}
              />
            </td>
            <td>
              <input
                type="checkbox"
                checked={songConfig.routeVocalToMonitor}
                onChange={(e) => updateConfig({ routeVocalToMonitor: e.target.checked })}
              />
            </td>
          </tr>
          <tr>
            <td className="routing-stem-label">{t(locale, 'microphone')}</td>
            <td>
              <input
                type="checkbox"
                checked={globalConfig.routeMicToAudience}
                onChange={(e) => saveGlobal({ ...globalConfig, routeMicToAudience: e.target.checked })}
              />
            </td>
            <td>
              <input
                type="checkbox"
                checked={globalConfig.routeMicToMonitor}
                onChange={(e) => saveGlobal({ ...globalConfig, routeMicToMonitor: e.target.checked })}
              />
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
};
