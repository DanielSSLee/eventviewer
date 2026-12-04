import type { ModuleEventRecord } from '../types';
import {
  evaluateDuplicateWarning,
  formatCentralTimestamp,
  formatDurationSeconds,
  formatTimestampTooltip,
} from '../utils/time';

interface RawEventLogProps {
  events: ModuleEventRecord[];
  duplicateWindowMinutes: number;
  selectedModuleId: string | null;
  onSelectEvent: (event: ModuleEventRecord) => void;
}

export function RawEventLog({
  events,
  duplicateWindowMinutes,
  selectedModuleId,
  onSelectEvent,
}: RawEventLogProps) {
  return (
    <section className="view-container" aria-label="Raw event log">
      <div className="pane-scroll">
        {events.length === 0 ? (
          <div className="empty-state">No events match the current filters.</div>
        ) : (
          <>
            {/* Desktop / Tablet Table */}
            <table className="event-table raw-desktop-table">
              <thead>
                <tr>
                  <th className="col-time">Passed At (CT)</th>
                  <th className="col-module">Module ID</th>
                  <th className="col-machine">Machine</th>
                  <th className="col-status">Status / Warning</th>
                </tr>
              </thead>
              <tbody>
                {events.map((ev) => {
                  const dup = evaluateDuplicateWarning(ev, duplicateWindowMinutes);
                  const isWarning = Boolean(dup?.isWarning);
                  const isSelected = selectedModuleId !== null && ev.moduleId === selectedModuleId;

                  const rowClasses = [
                    isWarning ? 'warning-row' : '',
                    isSelected ? 'selected' : '',
                  ]
                    .filter(Boolean)
                    .join(' ');

                  return (
                    <tr
                      key={ev.eventId}
                      className={rowClasses}
                      onClick={() => onSelectEvent(ev)}
                      title="Click to inspect this module's full station path"
                    >
                      <td
                        className="mono"
                        title={formatTimestampTooltip(ev.passedAt)}
                      >
                        {formatCentralTimestamp(ev.passedAt)}
                      </td>
                      <td className="mono" title={ev.moduleId}>
                        <strong>{ev.moduleId}</strong>
                      </td>
                      <td title={`${ev.machineCode}${ev.machineName !== ev.machineCode ? ` — ${ev.machineName}` : ''}`}>
                        <span className="machine-code-tag mono">{ev.machineCode}</span>
                        {ev.machineName && ev.machineName !== ev.machineCode && (
                          <span>{ev.machineName}</span>
                        )}
                      </td>
                      <td>
                        {isWarning && dup ? (
                          <span
                            className="warn-badge"
                            title={`Previous pass on ${ev.machineCode}: ${
                              ev.previousSameMachineAt
                                ? formatTimestampTooltip(ev.previousSameMachineAt)
                                : ''
                            }`}
                          >
                            ⚠ Duplicate ({formatDurationSeconds(dup.deltaSeconds)} ago)
                          </span>
                        ) : (
                          <span className="ok-text">OK</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            {/* Mobile Compact Stacked List */}
            <div className="raw-mobile-list">
              {events.map((ev) => {
                const dup = evaluateDuplicateWarning(ev, duplicateWindowMinutes);
                const isWarning = Boolean(dup?.isWarning);
                const isSelected = selectedModuleId !== null && ev.moduleId === selectedModuleId;

                const rowClasses = [
                  'raw-mobile-row',
                  isWarning ? 'warning-row' : '',
                  isSelected ? 'selected' : '',
                ]
                  .filter(Boolean)
                  .join(' ');

                return (
                  <button
                    key={ev.eventId}
                    type="button"
                    className={rowClasses}
                    onClick={() => onSelectEvent(ev)}
                  >
                    <div className="raw-mobile-top">
                      <span className="mono raw-mobile-module">{ev.moduleId}</span>
                      <span className="mono raw-mobile-time">
                        {formatCentralTimestamp(ev.passedAt)}
                      </span>
                    </div>
                    <div className="raw-mobile-bottom">
                      <span className="raw-mobile-machine">
                        <span className="machine-code-tag mono">{ev.machineCode}</span>
                        {ev.machineName && ev.machineName !== ev.machineCode && (
                          <span>{ev.machineName}</span>
                        )}
                      </span>
                      {isWarning && dup && (
                        <span className="warn-badge">
                          ⚠ Dup ({formatDurationSeconds(dup.deltaSeconds)} ago)
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </>
        )}
      </div>
    </section>
  );
}
