import { useState, useEffect } from 'react';
import { io } from 'socket.io-client';
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer, ReferenceLine } from 'recharts';
import './App.css';

const API_BASE = 'https://system-monitor-backend-1m5u.onrender.com/api';
const SOCKET_URL = 'https://system-monitor-backend-1m5u.onrender.com';
const MAX_POINTS = 20;

function formatRow(row) {
  return {
    time: new Date(row.timestamp).toLocaleTimeString(),
    cpu: parseFloat(row.cpu_usage),
    ram: parseFloat(row.ram_usage),
    server_id: row.server_id,
    status: row.status,
  };
}

function App() {
  const [serverIds, setServerIds] = useState([]);
  const [metricsByServer, setMetricsByServer] = useState({});
  const [selectedServer, setSelectedServer] = useState(null);
  const [newServerName, setNewServerName] = useState('');
  const [eventLog, setEventLog] = useState([]);

  function logEvent(message) {
    const time = new Date().toLocaleTimeString();
    setEventLog((prev) => [{ time, message }, ...prev].slice(0, 30));
  }

  async function loadServers() {
  try {
    const res = await fetch(`${API_BASE}/servers`);
    const json = await res.json();
    if (!json.success) return;

    setServerIds(json.servers);
    setSelectedServer((prev) => prev || json.servers[0] || null);

    // fetch all servers' metrics in parallel, then set state ONCE
    const results = await Promise.all(
      json.servers.map(async (serverId) => {
        const metricsRes = await fetch(`${API_BASE}/metrics/${serverId}`);
        const metricsJson = await metricsRes.json();
        return [serverId, metricsJson.success ? metricsJson.data.slice().reverse().map(formatRow) : []];
      })
    );

    setMetricsByServer((prev) => ({ ...prev, ...Object.fromEntries(results) }));
  } catch (err) {
    console.error('Failed to load servers:', err.message);
  }
}

  useEffect(() => {
    loadServers();
  }, []);

  useEffect(() => {
    const socket = io(SOCKET_URL);

    socket.on('newMetric', (row) => {
      setMetricsByServer((prev) => {
        if (!(row.server_id in prev)) return prev;
        const wasAlert =
          prev[row.server_id].length > 0 &&
          prev[row.server_id][prev[row.server_id].length - 1].status === 'alert';
        const updated = [...prev[row.server_id], formatRow(row)].slice(-MAX_POINTS);

        if (row.status === 'alert' && !wasAlert) {
          logEvent(`⚠ ${row.server_id} crossed threshold — CPU ${row.cpu_usage}%, RAM ${row.ram_usage}%`);
        }
        if (row.status === 'normal' && wasAlert) {
          logEvent(`✓ ${row.server_id} back to normal`);
        }

        return { ...prev, [row.server_id]: updated };
      });
    });

    socket.on('serverListChanged', () => {
      logEvent(`Server list updated`);
      loadServers();
    });

    return () => socket.disconnect();
  }, []);

  async function handleAddServer(e) {
    e.preventDefault();
    const trimmed = newServerName.trim();
    if (!trimmed) return;
    try {
      const res = await fetch(`${API_BASE}/servers`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ serverId: trimmed }),
      });
      const json = await res.json();
      if (json.success) {
        setNewServerName('');
        loadServers();
      } else {
        alert(json.message);
      }
    } catch (err) {
      console.error('Failed to add server:', err.message);
    }
  }

  async function handleRemoveServer(serverId) {
    if (!confirm(`Remove ${serverId} and all its historical data?`)) return;
    try {
      await fetch(`${API_BASE}/servers/${serverId}`, { method: 'DELETE' });
      setMetricsByServer((prev) => {
        const copy = { ...prev };
        delete copy[serverId];
        return copy;
      });
      if (selectedServer === serverId) {
        const remaining = serverIds.filter((id) => id !== serverId);
        setSelectedServer(remaining[0] || null);
      }
      loadServers();
    } catch (err) {
      console.error('Failed to remove server:', err.message);
    }
  }

  const alertedServers = serverIds.filter((id) => {
    const data = metricsByServer[id];
    const latest = data && data[data.length - 1];
    return latest && latest.status === 'alert';
  });

  const allLatest = serverIds
    .map((id) => {
      const data = metricsByServer[id];
      return data && data[data.length - 1];
    })
    .filter(Boolean);

  const avgCpu = allLatest.length
    ? (allLatest.reduce((sum, m) => sum + m.cpu, 0) / allLatest.length).toFixed(1)
    : '—';

  const avgRam = allLatest.length
    ? (allLatest.reduce((sum, m) => sum + m.ram, 0) / allLatest.length).toFixed(1)
    : '—';

  const activeData = selectedServer ? metricsByServer[selectedServer] || [] : [];
  const activeLatest = activeData[activeData.length - 1];

  return (
    <div className="app-shell">
      {/* Sidebar */}
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">SM</div>
          <h1>Fleet Monitor</h1>
        </div>
        <div className="live-badge">
          <span className="live-dot" />
          LIVE
        </div>

        <div className="sidebar-section-label">Register server</div>
        <form className="add-server-form" onSubmit={handleAddServer}>
          <input
            type="text"
            placeholder="e.g. server4"
            value={newServerName}
            onChange={(e) => setNewServerName(e.target.value)}
          />
          <button type="submit">+ Add Server</button>
        </form>

        <div className="sidebar-section-label">Servers ({serverIds.length})</div>
        <div className="server-list">
          {serverIds.map((id) => {
            const data = metricsByServer[id];
            const latest = data && data[data.length - 1];
            const isAlert = latest && latest.status === 'alert';
            return (
              <div
                key={id}
                className={`server-row ${selectedServer === id ? 'active' : ''}`}
                onClick={() => setSelectedServer(id)}
              >
                <span className="server-row-left">
                  <span className={`tab-dot ${isAlert ? 'alert' : 'ok'}`} />
                  {id}
                </span>
                <button
                  className="remove-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleRemoveServer(id);
                  }}
                  title={`Remove ${id}`}
                >
                  ✕
                </button>
              </div>
            );
          })}
          {serverIds.length === 0 && <p className="empty-state">No servers yet.</p>}
        </div>
      </aside>

      {/* Main content */}
      <main className="main-content">
        <div className="content-header">
          <h2>{selectedServer || 'No server selected'}</h2>
          <p>Real-time CPU & RAM telemetry</p>
        </div>

        <div className="stat-row">
          <div className="stat-card">
            <div className="stat-label">Total Servers</div>
            <div className="stat-value">{serverIds.length}</div>
          </div>
          <div className="stat-card">
            <div className="stat-label">Avg CPU (Fleet)</div>
            <div className="stat-value" style={{ color: 'var(--accent-cpu)' }}>{avgCpu}%</div>
          </div>
          <div className="stat-card">
            <div className="stat-label">Avg RAM (Fleet)</div>
            <div className="stat-value" style={{ color: 'var(--accent-ram)' }}>{avgRam}%</div>
          </div>
          <div className="stat-card">
            <div className="stat-label">Active Alerts</div>
            <div
              className="stat-value"
              style={{ color: alertedServers.length > 0 ? 'var(--status-alert)' : 'var(--status-ok)' }}
            >
              {alertedServers.length}
            </div>
          </div>
        </div>

        <div className={`alert-banner ${alertedServers.length > 0 ? 'alert' : 'ok'}`}>
          {alertedServers.length > 0
            ? `⚠ Attention required — ${alertedServers.join(', ')} ${alertedServers.length > 1 ? 'are' : 'is'} above the safe threshold`
            : '✓ All systems operating normally'}
        </div>

        {selectedServer ? (
          <>
            {activeLatest && (
              <div className="stat-row">
                <div className="stat-card">
                  <div className="stat-label">CPU Usage</div>
                  <div className="stat-value" style={{ color: 'var(--accent-cpu)' }}>{activeLatest.cpu}%</div>
                </div>
                <div className="stat-card">
                  <div className="stat-label">RAM Usage</div>
                  <div className="stat-value" style={{ color: 'var(--accent-ram)' }}>{activeLatest.ram}%</div>
                </div>
              </div>
            )}

            <div className="content-row">
              <div className="chart-panel">
                <ResponsiveContainer width="100%" height={320}>
                  <LineChart data={activeData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e8e1d3" />
                    <XAxis dataKey="time" stroke="#857c6e" fontSize={11} />
                    <YAxis domain={[0, 100]} stroke="#857c6e" fontSize={11} />
                    <Tooltip contentStyle={{ background: '#fffdf9', border: '1px solid #e8e1d3', borderRadius: '8px' }} />
                    <Legend />
                    <ReferenceLine y={80} stroke="#dc2626" strokeDasharray="4 4" label={{ value: 'Threshold', fill: '#dc2626', fontSize: 11 }} />
                    <Line type="monotone" dataKey="cpu" stroke="#2563eb" name="CPU %" isAnimationActive={false} dot={false} strokeWidth={2} />
                    <Line type="monotone" dataKey="ram" stroke="#ea580c" name="RAM %" isAnimationActive={false} dot={false} strokeWidth={2} />
                  </LineChart>
                </ResponsiveContainer>
              </div>

              <aside className="terminal-panel">
                <div className="terminal-header">
                  <div className="terminal-dots">
                    <span className="terminal-dot red" />
                    <span className="terminal-dot yellow" />
                    <span className="terminal-dot green" />
                  </div>
                  <span className="terminal-title">event-log ~ live</span>
                </div>
                <div className="terminal-body">
                  {eventLog.length === 0 && <p className="terminal-empty">$ waiting for events...</p>}
                  {eventLog.map((evt, i) => (
                    <div key={i} className="terminal-line">
                      <span className="terminal-time">[{evt.time}]</span>{' '}
                      <span className="terminal-prompt">$</span> {evt.message}
                    </div>
                  ))}
                </div>
              </aside>
            </div>
          </>
        ) : (
          <p className="empty-state">Add a server from the sidebar to get started.</p>
        )}
      </main>
    </div>
  );
}

export default App;