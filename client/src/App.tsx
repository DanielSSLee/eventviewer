import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FilterBar } from './components/FilterBar';
import { GroupedView } from './components/GroupedView';
import { RawEventLog } from './components/RawEventLog';
import { StationSettingsModal } from './components/StationSettingsModal';
import { TopBar } from './components/TopBar';
import type {
  ActiveTab,
  Machine,
  ModuleEventRecord,
  SystemStatus,
  TimeRangePreset,
} from './types';
import { evaluateDuplicateWarning, toCentralDateTimeInput } from './utils/time';

const MAX_CLIENT_EVENTS = 1000;

function computePresetRange(preset: TimeRangePreset): { from: Date; to: Date } | null {
  if (preset === 'custom') return null;
  const now = new Date();
  const hours = preset === '1h' ? 1 : preset === '8h' ? 8 : 24;
  return {
    from: new Date(now.getTime() - hours * 3600_000),
    to: now,
  };
}

export function App() {
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [sseConnected, setSseConnected] = useState(false);
  const [machines, setMachines] = useState<Machine[]>([]);
  const [events, setEvents] = useState<ModuleEventRecord[]>([]);

  // Live pause/resume state
  const [isPaused, setIsPaused] = useState(false);
  const [bufferedEvents, setBufferedEvents] = useState<ModuleEventRecord[]>([]);
  const isPausedRef = useRef(false);
  isPausedRef.current = isPaused;

  // Filters
  const [search, setSearch] = useState('');
  const [selectedMachineFilter, setSelectedMachineFilter] = useState('all');
  const [timeRange, setTimeRange] = useState<TimeRangePreset>('1h');
  const [customFrom, setCustomFrom] = useState(() =>
    toCentralDateTimeInput(new Date(Date.now() - 3600_000))
  );
  const [customTo, setCustomTo] = useState(() => toCentralDateTimeInput(new Date()));
  const [duplicateWindowMinutes, setDuplicateWindowMinutes] = useState(10);
  const [warningsOnly, setWarningsOnly] = useState(false);

  // Top-level tab & selection
  const [activeTab, setActiveTab] = useState<ActiveTab>('module');
  const [selectedModuleId, setSelectedModuleId] = useState<string | null>(null);
  const [selectedMachineId, setSelectedMachineId] = useState<number | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const initializedWindowRef = useRef(false);

  const loadMachines = useCallback(async () => {
    try {
      const res = await fetch('/api/machines');
      if (res.ok) {
        const data = (await res.json()) as Machine[];
        setMachines(data);
      }
    } catch {
      // Ignore transient network errors
    }
  }, []);

  const loadEvents = useCallback(async () => {
    const params = new URLSearchParams();
    if (search.trim()) params.set('search', search.trim());
    if (selectedMachineFilter !== 'all') params.set('machineId', selectedMachineFilter);

    const preset = computePresetRange(timeRange);
    if (preset) {
      params.set('from', preset.from.toISOString());
    } else {
      if (customFrom) {
        const d = new Date(customFrom);
        if (!Number.isNaN(d.getTime())) params.set('from', d.toISOString());
      }
      if (customTo) {
        const d = new Date(customTo);
        if (!Number.isNaN(d.getTime())) params.set('to', d.toISOString());
      }
    }

    params.set('limit', '500');

    try {
      const res = await fetch(`/api/events?${params.toString()}`);
      if (res.ok) {
        const data = (await res.json()) as ModuleEventRecord[];
        setEvents(data);
      }
    } catch {
      // Ignore transient fetch errors
    }
  }, [search, selectedMachineFilter, timeRange, customFrom, customTo]);

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch('/api/status');
        if (res.ok) {
          const data = (await res.json()) as SystemStatus;
          setStatus(data);
          if (!initializedWindowRef.current && data.duplicateWarningMinutes) {
            initializedWindowRef.current = true;
            setDuplicateWindowMinutes(data.duplicateWarningMinutes);
          }
        }
      } catch {
        // Handled by SSE reconnect
      }
    })();
    void loadMachines();
  }, [loadMachines]);

  useEffect(() => {
    const handle = setTimeout(() => {
      void loadEvents();
    }, 150);
    return () => clearTimeout(handle);
  }, [loadEvents]);

  useEffect(() => {
    const es = new EventSource('/api/events/stream');

    es.onopen = () => setSseConnected(true);
    es.onerror = () => setSseConnected(false);

    es.addEventListener('status', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data) as SystemStatus;
        setStatus(data);
        if (!initializedWindowRef.current && data.duplicateWarningMinutes) {
          initializedWindowRef.current = true;
          setDuplicateWindowMinutes(data.duplicateWarningMinutes);
        }
      } catch {
        // Ignore malformed status frame
      }
    });

    es.addEventListener('machines', (ev) => {
      try {
        const updatedList = JSON.parse((ev as MessageEvent).data) as Machine[];
        setMachines(updatedList);
        const nameById = new Map(updatedList.map((m) => [m.machineId, m.name]));
        setEvents((prev) =>
          prev.map((row) => {
            const nextName = nameById.get(row.machineId);
            return nextName && nextName !== row.machineName
              ? { ...row, machineName: nextName }
              : row;
          })
        );
      } catch {
        // Ignore malformed machines frame
      }
    });

    es.addEventListener('events', (ev) => {
      try {
        const incoming = JSON.parse((ev as MessageEvent).data) as ModuleEventRecord[];
        if (incoming.length === 0) return;

        setMachines((prev) => {
          const existingIds = new Set(prev.map((m) => m.machineId));
          const added: Machine[] = [];
          for (const row of incoming) {
            if (!existingIds.has(row.machineId)) {
              existingIds.add(row.machineId);
              added.push({
                machineId: row.machineId,
                machineCode: row.machineCode,
                name: row.machineName,
              });
            }
          }
          if (added.length === 0) return prev;
          return [...prev, ...added].sort((a, b) => a.machineCode.localeCompare(b.machineCode));
        });

        if (isPausedRef.current) {
          setBufferedEvents((prev) => [...incoming.reverse(), ...prev].slice(0, MAX_CLIENT_EVENTS));
          return;
        }

        setEvents((prev) => {
          const seen = new Set(prev.map((e) => e.eventId));
          const fresh = incoming.filter((e) => !seen.has(e.eventId));
          if (fresh.length === 0) return prev;
          return [...fresh.reverse(), ...prev].slice(0, MAX_CLIENT_EVENTS);
        });
      } catch {
        // Ignore malformed event frame
      }
    });

    return () => es.close();
  }, []);

  const handleTogglePause = () => {
    if (isPaused) {
      if (bufferedEvents.length > 0) {
        setEvents((prev) => {
          const seen = new Set(prev.map((e) => e.eventId));
          const fresh = bufferedEvents.filter((e) => !seen.has(e.eventId));
          return [...fresh, ...prev].slice(0, MAX_CLIENT_EVENTS);
        });
        setBufferedEvents([]);
      }
      setIsPaused(false);
    } else {
      setIsPaused(true);
    }
  };

  const matchingBaseEvents = useMemo(() => {
    const searchLower = search.trim().toLowerCase();
    const machineIdFilter =
      selectedMachineFilter !== 'all' ? Number(selectedMachineFilter) : null;

    return events.filter((ev) => {
      if (searchLower && !ev.moduleId.toLowerCase().includes(searchLower)) {
        return false;
      }
      if (machineIdFilter !== null && ev.machineId !== machineIdFilter) {
        return false;
      }
      return true;
    });
  }, [events, search, selectedMachineFilter]);

  const warningCount = useMemo(() => {
    let count = 0;
    for (const ev of matchingBaseEvents) {
      if (evaluateDuplicateWarning(ev, duplicateWindowMinutes)?.isWarning) {
        count += 1;
      }
    }
    return count;
  }, [matchingBaseEvents, duplicateWindowMinutes]);

  const visibleEvents = useMemo(() => {
    if (!warningsOnly) return matchingBaseEvents;
    return matchingBaseEvents.filter((ev) =>
      Boolean(evaluateDuplicateWarning(ev, duplicateWindowMinutes)?.isWarning)
    );
  }, [matchingBaseEvents, warningsOnly, duplicateWindowMinutes]);

  const tabCounts = useMemo(() => {
    const modSet = new Set<string>();
    const machSet = new Set<number>();
    for (const ev of visibleEvents) {
      modSet.add(ev.moduleId);
      machSet.add(ev.machineId);
    }
    return {
      modules: modSet.size,
      machines: machSet.size,
      events: visibleEvents.length,
    };
  }, [visibleEvents]);

  const handleSelectRawEvent = (ev: ModuleEventRecord) => {
    setSelectedModuleId(ev.moduleId);
    setSelectedMachineId(ev.machineId);
    setActiveTab('module');
  };

  const handleClearSelection = () => {
    setSelectedModuleId(null);
    setSelectedMachineId(null);
  };

  const handleMachineSaved = (updated: Machine) => {
    setMachines((prev) =>
      prev.map((m) => (m.machineId === updated.machineId ? updated : m))
    );
    setEvents((prev) =>
      prev.map((row) =>
        row.machineId === updated.machineId ? { ...row, machineName: updated.name } : row
      )
    );
  };

  return (
    <div className="app-shell">
      <TopBar
        status={status}
        sseConnected={sseConnected}
        isPaused={isPaused}
        bufferedCount={bufferedEvents.length}
        onTogglePause={handleTogglePause}
        activeTab={activeTab}
        onTabChange={setActiveTab}
        onOpenSettings={() => setSettingsOpen(true)}
        counts={tabCounts}
      />

      <FilterBar
        search={search}
        onSearchChange={setSearch}
        machines={machines}
        selectedMachineId={selectedMachineFilter}
        onMachineChange={setSelectedMachineFilter}
        timeRange={timeRange}
        onTimeRangeChange={setTimeRange}
        customFrom={customFrom}
        customTo={customTo}
        onCustomFromChange={setCustomFrom}
        onCustomToChange={setCustomTo}
        duplicateWindowMinutes={duplicateWindowMinutes}
        onDuplicateWindowChange={setDuplicateWindowMinutes}
        warningsOnly={warningsOnly}
        onToggleWarningsOnly={() => setWarningsOnly((v) => !v)}
        warningCount={warningCount}
      />

      <main className="main-content">
        {activeTab === 'raw' ? (
          <RawEventLog
            events={visibleEvents}
            duplicateWindowMinutes={duplicateWindowMinutes}
            selectedModuleId={selectedModuleId}
            onSelectEvent={handleSelectRawEvent}
          />
        ) : (
          <GroupedView
            events={visibleEvents}
            mode={activeTab}
            duplicateWindowMinutes={duplicateWindowMinutes}
            selectedModuleId={selectedModuleId}
            selectedMachineId={selectedMachineId}
            onClearSelection={handleClearSelection}
          />
        )}
      </main>

      <StationSettingsModal
        isOpen={settingsOpen}
        machines={machines}
        onClose={() => setSettingsOpen(false)}
        onSaved={handleMachineSaved}
      />
    </div>
  );
}
