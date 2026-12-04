import { useEffect, useState } from 'react';
import type { Machine } from '../types';

interface StationSettingsModalProps {
  isOpen: boolean;
  machines: Machine[];
  onClose: () => void;
  onSaved: (updated: Machine) => void;
}

export function StationSettingsModal({
  isOpen,
  machines,
  onClose,
  onSaved,
}: StationSettingsModalProps) {
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const [savingId, setSavingId] = useState<number | null>(null);
  const [savedId, setSavedId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const next: Record<number, string> = {};
    for (const m of machines) {
      next[m.machineId] = m.name;
    }
    setDrafts(next);
    setError(null);
    setSavedId(null);
  }, [isOpen, machines]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  async function handleSave(machine: Machine) {
    const nextName = (drafts[machine.machineId] ?? '').trim();
    setSavingId(machine.machineId);
    setError(null);

    try {
      const res = await fetch(`/api/machines/${machine.machineId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: nextName }),
      });

      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || `HTTP ${res.status}`);
      }

      const updated = (await res.json()) as Machine;
      onSaved(updated);
      setDrafts((prev) => ({ ...prev, [updated.machineId]: updated.name }));
      setSavedId(updated.machineId);
      setTimeout(() => {
        setSavedId((curr) => (curr === updated.machineId ? null : curr));
      }, 1500);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save station name');
    } finally {
      setSavingId(null);
    }
  }

  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <div
        className="modal-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="station-settings-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div>
            <h2 id="station-settings-title" className="modal-title">
              Station Names
            </h2>
            <p className="modal-subtitle">
              Map MQTT channel codes (e.g. CH90, CH92) to readable station names. Saved to MSSQL for all users.
            </p>
          </div>
          <button type="button" className="btn" onClick={onClose}>
            Close
          </button>
        </div>

        {error && <div className="modal-error">{error}</div>}

        <div className="modal-body">
          {machines.length === 0 ? (
            <div className="empty-state">
              No stations discovered yet. Stations appear automatically as MQTT messages arrive.
            </div>
          ) : (
            <table className="sub-table station-table">
              <thead>
                <tr>
                  <th style={{ width: '110px' }}>Channel</th>
                  <th>Display Name</th>
                  <th style={{ width: '90px' }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {machines.map((m) => {
                  const value = drafts[m.machineId] ?? m.name;
                  const isDirty = value.trim() !== m.name;
                  const isSaving = savingId === m.machineId;
                  const isSaved = savedId === m.machineId;

                  return (
                    <tr key={m.machineId}>
                      <td>
                        <span className="machine-code-tag mono">{m.machineCode}</span>
                      </td>
                      <td>
                        <input
                          type="text"
                          className="input station-name-input"
                          value={value}
                          maxLength={100}
                          placeholder={m.machineCode}
                          onChange={(e) =>
                            setDrafts((prev) => ({
                              ...prev,
                              [m.machineId]: e.target.value,
                            }))
                          }
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && isDirty && !isSaving) {
                              void handleSave(m);
                            }
                          }}
                        />
                      </td>
                      <td>
                        <button
                          type="button"
                          className={`btn ${isDirty ? 'btn-active' : ''}`}
                          disabled={!isDirty || isSaving}
                          onClick={() => void handleSave(m)}
                        >
                          {isSaving ? '...' : isSaved ? 'Saved' : 'Save'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
