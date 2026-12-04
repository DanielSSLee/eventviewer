import { useEffect, useMemo, useRef, useState } from 'react';
import type { ModuleEventRecord } from '../types';
import {
  evaluateDuplicateWarning,
  formatCentralTimestamp,
  formatDurationSeconds,
  formatTimestampTooltip,
} from '../utils/time';

interface GroupedViewProps {
  events: ModuleEventRecord[];
  mode: 'module' | 'machine';
  duplicateWindowMinutes: number;
  selectedModuleId: string | null;
  selectedMachineId: number | null;
  onClearSelection: () => void;
}

interface ModuleGroup {
  moduleId: string;
  events: ModuleEventRecord[]; // chronological (oldest -> newest)
  latestPassedAt: string;
  warningCount: number;
}

interface MachineGroup {
  machineId: number;
  machineCode: string;
  machineName: string;
  events: ModuleEventRecord[]; // newest first
  lastSeenAt: string;
  warningCount: number;
}

export function GroupedView({
  events,
  mode,
  duplicateWindowMinutes,
  selectedModuleId,
  selectedMachineId,
  onClearSelection,
}: GroupedViewProps) {
  const [expandedMachines, setExpandedMachines] = useState<Set<number>>(() => new Set());
  const itemRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  const moduleGroups = useMemo<ModuleGroup[]>(() => {
    const map = new Map<string, ModuleEventRecord[]>();
    for (const ev of events) {
      const list = map.get(ev.moduleId);
      if (list) list.push(ev);
      else map.set(ev.moduleId, [ev]);
    }

    const result: ModuleGroup[] = [];
    for (const [moduleId, list] of map.entries()) {
      const chronological = [...list].sort(
        (a, b) => Date.parse(a.passedAt) - Date.parse(b.passedAt) || a.eventId - b.eventId
      );
      let warningCount = 0;
      for (const ev of chronological) {
        if (evaluateDuplicateWarning(ev, duplicateWindowMinutes)?.isWarning) {
          warningCount += 1;
        }
      }
      result.push({
        moduleId,
        events: chronological,
        latestPassedAt: chronological[chronological.length - 1].passedAt,
        warningCount,
      });
    }

    result.sort((a, b) => Date.parse(b.latestPassedAt) - Date.parse(a.latestPassedAt));
    return result;
  }, [events, duplicateWindowMinutes]);

  const machineGroups = useMemo<MachineGroup[]>(() => {
    const map = new Map<number, MachineGroup>();
    for (const ev of events) {
      const isWarn = Boolean(evaluateDuplicateWarning(ev, duplicateWindowMinutes)?.isWarning);
      const existing = map.get(ev.machineId);
      if (existing) {
        existing.events.push(ev);
        if (Date.parse(ev.passedAt) > Date.parse(existing.lastSeenAt)) {
          existing.lastSeenAt = ev.passedAt;
        }
        if (isWarn) existing.warningCount += 1;
      } else {
        map.set(ev.machineId, {
          machineId: ev.machineId,
          machineCode: ev.machineCode,
          machineName: ev.machineName,
          events: [ev],
          lastSeenAt: ev.passedAt,
          warningCount: isWarn ? 1 : 0,
        });
      }
    }

    const result = Array.from(map.values());
    for (const grp of result) {
      grp.events.sort(
        (a, b) => Date.parse(b.passedAt) - Date.parse(a.passedAt) || b.eventId - a.eventId
      );
    }
    result.sort((a, b) => a.machineCode.localeCompare(b.machineCode));
    return result;
  }, [events, duplicateWindowMinutes]);

  useEffect(() => {
    if (mode === 'module' && selectedModuleId) {
      const el = itemRefs.current.get(`mod:${selectedModuleId}`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } else if (mode === 'machine' && selectedMachineId !== null) {
      setExpandedMachines((prev) => {
        if (prev.has(selectedMachineId)) return prev;
        const next = new Set(prev);
        next.add(selectedMachineId);
        return next;
      });
      const el = itemRefs.current.get(`mach:${selectedMachineId}`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [mode, selectedModuleId, selectedMachineId]);

  function toggleMachineExpand(machineId: number) {
    setExpandedMachines((prev) => {
      const next = new Set(prev);
      if (next.has(machineId)) next.delete(machineId);
      else next.add(machineId);
      return next;
    });
  }

  const hasSelection =
    (mode === 'module' && selectedModuleId !== null) ||
    (mode === 'machine' && selectedMachineId !== null);

  return (
    <section className="view-container" aria-label={mode === 'module' ? 'Grouped by module' : 'Grouped by machine'}>
      {hasSelection && (
        <div className="selection-banner">
          <span>
            Highlighted:{' '}
            <strong className="mono">
              {mode === 'module' ? selectedModuleId : `Machine #${selectedMachineId}`}
            </strong>
          </span>
          <button type="button" className="btn" onClick={onClearSelection}>
            Clear
          </button>
        </div>
      )}

      <div className="pane-scroll">
        {events.length === 0 ? (
          <div className="empty-state">No events match the current filters.</div>
        ) : mode === 'module' ? (
          <div className="group-list">
            {moduleGroups.map((grp) => {
              const isHighlighted = selectedModuleId === grp.moduleId;
              const classes = [
                'group-item',
                isHighlighted ? 'highlighted' : '',
                grp.warningCount > 0 ? 'has-warning' : '',
              ]
                .filter(Boolean)
                .join(' ');

              return (
                <div
                  key={grp.moduleId}
                  ref={(el) => {
                    if (el) itemRefs.current.set(`mod:${grp.moduleId}`, el);
                    else itemRefs.current.delete(`mod:${grp.moduleId}`);
                  }}
                  className={classes}
                >
                  <div className="group-header">
                    <div className="group-header-left">
                      <span className="group-title mono">{grp.moduleId}</span>
                      <span className="group-subtitle">
                        {grp.events.length} {grp.events.length === 1 ? 'pass' : 'passes'}
                      </span>
                      {grp.warningCount > 0 && (
                        <span className="warn-badge">
                          ⚠ {grp.warningCount} duplicate{grp.warningCount > 1 ? 's' : ''}
                        </span>
                      )}
                    </div>
                    <div
                      className="group-header-right mono"
                      title={formatTimestampTooltip(grp.latestPassedAt)}
                    >
                      Last: {formatCentralTimestamp(grp.latestPassedAt)}
                    </div>
                  </div>

                  <div className="module-path">
                    {grp.events.map((ev, idx) => {
                      const dup = evaluateDuplicateWarning(ev, duplicateWindowMinutes);
                      const isDup = Boolean(dup?.isWarning);
                      const prevEv = idx > 0 ? grp.events[idx - 1] : null;
                      const stepDeltaSec = prevEv
                        ? (Date.parse(ev.passedAt) - Date.parse(prevEv.passedAt)) / 1000
                        : null;

                      return (
                        <div
                          key={ev.eventId}
                          style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}
                        >
                          {idx > 0 && (
                            <span className="path-arrow mono" title="Elapsed time from previous station">
                              <span className="path-arrow-symbol">→</span>
                              {stepDeltaSec !== null && (
                                <span>+{formatDurationSeconds(stepDeltaSec)}</span>
                              )}
                            </span>
                          )}
                          <div
                            className={`path-node ${isDup ? 'dup' : ''}`}
                            title={`${ev.machineCode} — ${ev.machineName}\n${formatTimestampTooltip(ev.passedAt)}`}
                          >
                            <div className="path-node-top">
                              <span className="path-node-code mono">{ev.machineCode}</span>
                              {ev.machineName && ev.machineName !== ev.machineCode && (
                                <span className="path-node-name">{ev.machineName}</span>
                              )}
                              {isDup && dup && (
                                <span className="warn-badge">
                                  ⚠ Dup ({formatDurationSeconds(dup.deltaSeconds)} ago)
                                </span>
                              )}
                            </div>
                            <span className="path-node-time mono">
                              {formatCentralTimestamp(ev.passedAt)}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="group-list">
            {machineGroups.map((grp) => {
              const isExpanded = expandedMachines.has(grp.machineId);
              const isHighlighted = selectedMachineId === grp.machineId;
              const classes = [
                'group-item',
                isHighlighted ? 'highlighted' : '',
                grp.warningCount > 0 ? 'has-warning' : '',
              ]
                .filter(Boolean)
                .join(' ');

              return (
                <div
                  key={grp.machineId}
                  ref={(el) => {
                    if (el) itemRefs.current.set(`mach:${grp.machineId}`, el);
                    else itemRefs.current.delete(`mach:${grp.machineId}`);
                  }}
                  className={classes}
                >
                  <div
                    className="group-header clickable"
                    onClick={() => toggleMachineExpand(grp.machineId)}
                  >
                    <div className="group-header-left">
                      <span className="chevron">{isExpanded ? '▾' : '▸'}</span>
                      <span className="machine-code-tag mono">{grp.machineCode}</span>
                      {grp.machineName && grp.machineName !== grp.machineCode && (
                        <span className="group-title">{grp.machineName}</span>
                      )}
                      {grp.warningCount > 0 && (
                        <span className="warn-badge">
                          ⚠ {grp.warningCount} duplicate{grp.warningCount > 1 ? 's' : ''}
                        </span>
                      )}
                    </div>
                    <div className="group-header-right">
                      <span className="mono">
                        <strong>{grp.events.length}</strong> passes
                      </span>
                      <span
                        className="mono"
                        title={formatTimestampTooltip(grp.lastSeenAt)}
                      >
                        Last: {formatCentralTimestamp(grp.lastSeenAt)}
                      </span>
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="machine-events-wrap">
                      <table className="sub-table">
                        <thead>
                          <tr>
                            <th>Passed At (CT)</th>
                            <th>Module ID</th>
                            <th>Status / Warning</th>
                          </tr>
                        </thead>
                        <tbody>
                          {grp.events.slice(0, 50).map((ev) => {
                            const dup = evaluateDuplicateWarning(ev, duplicateWindowMinutes);
                            const isWarn = Boolean(dup?.isWarning);
                            return (
                              <tr key={ev.eventId} className={isWarn ? 'warning-row' : ''}>
                                <td
                                  className="mono"
                                  title={formatTimestampTooltip(ev.passedAt)}
                                >
                                  {formatCentralTimestamp(ev.passedAt)}
                                </td>
                                <td className="mono">
                                  <strong>{ev.moduleId}</strong>
                                </td>
                                <td>
                                  {isWarn && dup ? (
                                    <span className="warn-badge">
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
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
