import { useState } from 'react';
import type { Machine, TimeRangePreset } from '../types';

interface FilterBarProps {
  search: string;
  onSearchChange: (value: string) => void;
  machines: Machine[];
  selectedMachineId: string;
  onMachineChange: (value: string) => void;
  timeRange: TimeRangePreset;
  onTimeRangeChange: (value: TimeRangePreset) => void;
  customFrom: string;
  customTo: string;
  onCustomFromChange: (value: string) => void;
  onCustomToChange: (value: string) => void;
  duplicateWindowMinutes: number;
  onDuplicateWindowChange: (minutes: number) => void;
  warningsOnly: boolean;
  onToggleWarningsOnly: () => void;
  warningCount: number;
}

const DUPLICATE_WINDOWS = [5, 10, 30];

export function FilterBar({
  search,
  onSearchChange,
  machines,
  selectedMachineId,
  onMachineChange,
  timeRange,
  onTimeRangeChange,
  customFrom,
  customTo,
  onCustomFromChange,
  onCustomToChange,
  duplicateWindowMinutes,
  onDuplicateWindowChange,
  warningsOnly,
  onToggleWarningsOnly,
  warningCount,
}: FilterBarProps) {
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);

  const hasExtraFilterActive =
    selectedMachineId !== 'all' || timeRange !== '1h' || duplicateWindowMinutes !== 10;

  return (
    <section className="filter-bar" aria-label="Event filters">
      <div className="filter-primary-row">
        <div className="filter-field filter-search-field">
          <label className="filter-label hide-mobile" htmlFor="module-search">
            Module ID
          </label>
          <input
            id="module-search"
            type="search"
            className="input search-input mono"
            placeholder="Search module serial..."
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
          />
        </div>

        <div className="filter-mobile-actions">
          <button
            type="button"
            className={`btn mobile-filter-toggle ${mobileFiltersOpen || hasExtraFilterActive ? 'btn-active' : ''}`}
            onClick={() => setMobileFiltersOpen((v) => !v)}
            aria-expanded={mobileFiltersOpen}
          >
            {mobileFiltersOpen ? 'Hide Filters' : 'Filters'}
            {hasExtraFilterActive && <span className="filter-dot" />}
          </button>

          <button
            type="button"
            className={`btn ${warningsOnly ? 'btn-warning-active' : ''}`}
            onClick={onToggleWarningsOnly}
          >
            <span>⚠ Warnings</span>
            <span className={`count-badge ${warningCount > 0 ? 'warn' : ''}`}>
              {warningCount}
            </span>
          </button>
        </div>
      </div>

      <div className={`filter-secondary-group ${mobileFiltersOpen ? 'open' : ''}`}>
        <div className="filter-field">
          <label className="filter-label" htmlFor="machine-select">
            Machine
          </label>
          <select
            id="machine-select"
            className="select"
            value={selectedMachineId}
            onChange={(e) => onMachineChange(e.target.value)}
          >
            <option value="all">All Machines</option>
            {machines.map((m) => (
              <option key={m.machineId} value={String(m.machineId)}>
                {m.name && m.name !== m.machineCode ? `${m.machineCode} — ${m.name}` : m.machineCode}
              </option>
            ))}
          </select>
        </div>

        <div className="filter-field">
          <span className="filter-label">Range</span>
          <div className="segmented" role="group" aria-label="Time range">
            {(['1h', '8h', '24h', 'custom'] as TimeRangePreset[]).map((preset) => (
              <button
                key={preset}
                type="button"
                className={timeRange === preset ? 'active' : ''}
                onClick={() => onTimeRangeChange(preset)}
              >
                {preset === 'custom' ? 'Custom' : preset}
              </button>
            ))}
          </div>
        </div>

        {timeRange === 'custom' && (
          <div className="filter-field filter-custom-range">
            <input
              type="datetime-local"
              className="input mono"
              aria-label="From date/time (Central Time)"
              value={customFrom}
              onChange={(e) => onCustomFromChange(e.target.value)}
            />
            <span className="filter-label">to</span>
            <input
              type="datetime-local"
              className="input mono"
              aria-label="To date/time (Central Time)"
              value={customTo}
              onChange={(e) => onCustomToChange(e.target.value)}
            />
          </div>
        )}

        <div className="filter-spacer hide-mobile" />

        <div className="filter-field">
          <span className="filter-label" title="Short-Span Duplicate Warning Window">
            Dup Window
          </span>
          <div className="segmented" role="group" aria-label="Duplicate warning window">
            {DUPLICATE_WINDOWS.map((mins) => (
              <button
                key={mins}
                type="button"
                className={duplicateWindowMinutes === mins ? 'active' : ''}
                onClick={() => onDuplicateWindowChange(mins)}
              >
                {mins}m
              </button>
            ))}
          </div>
        </div>

        <button
          type="button"
          className={`btn hide-mobile ${warningsOnly ? 'btn-warning-active' : ''}`}
          onClick={onToggleWarningsOnly}
        >
          <span>⚠ Warnings only</span>
          <span className={`count-badge ${warningCount > 0 ? 'warn' : ''}`}>
            {warningCount}
          </span>
        </button>
      </div>
    </section>
  );
}
