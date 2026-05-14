import React, { useState, useEffect, useRef } from 'react';
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import './App.css';

const SERVER = 'http://localhost:3001'; // IP компьютера с сервером

function App() {
  const [authMode, setAuthMode] = useState('loading'); // 'loading' | 'register' | 'login' | 'authenticated'
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [token, setToken] = useState(localStorage.getItem('iot_token') || '');
  const [sensors, setSensors] = useState([]);
  const [showAddModal, setShowAddModal] = useState(false);
  const [newSensor, setNewSensor] = useState({
    id: '', name: '', unit: '', min_value: '', max_value: '', group_name: ''
  });
  const [formError, setFormError] = useState('');
  const [charts, setCharts] = useState({});
  const chartsRef = useRef(charts);
  useEffect(() => { chartsRef.current = charts; }, [charts]);
  const [collapsedGroups, setCollapsedGroups] = useState({});
  const [editingGroup, setEditingGroup] = useState(null);
  const [reportModal, setReportModal] = useState({
    open: false,
    sensorId: null,
    sensorName: '',
    unit: '',
    group_name: ''
  });
  const [reportPeriod, setReportPeriod] = useState('last_hour');
  const [customRange, setCustomRange] = useState({ start: '', end: '' });
  const [reportData, setReportData] = useState([]);
  const [reportChartKey, setReportChartKey] = useState(0);
  const [notifySettings, setNotifySettings] = useState({
    notify_enabled: false,
    notify_contact: ''
  });
  const [showNotifyModal, setShowNotifyModal] = useState(false);
  useEffect(() => {
    fetch(`${SERVER}/api/auth/status`)
      .then(res => res.json())
      .then(data => {
        if (data.initialized) {
          setAuthMode('login');
        } else {
          setAuthMode('register');
        }
      })
      .catch(() => setAuthError('Не удалось связаться с сервером'));
  }, []);
  const authFetch = (url, options = {}) => {
    const headers = {
      ...options.headers,
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    };
    return fetch(url, { ...options, headers });
  };
  const handleRegister = async (e) => {
    e.preventDefault();
    setAuthError('');
    try {
      const res = await fetch(`${SERVER}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password })
      });
      const data = await res.json();
      if (data.token) {
        localStorage.setItem('iot_token', data.token);
        setToken(data.token);
        setAuthMode('authenticated');
      } else {
        setAuthError(data.error || 'Ошибка регистрации');
      }
    } catch {
      setAuthError('Ошибка соединения');
    }
  };
  const handleLogin = async (e) => {
    e.preventDefault();
    setAuthError('');
    try {
      const res = await fetch(`${SERVER}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password })
      });
      const data = await res.json();
      if (data.token) {
        localStorage.setItem('iot_token', data.token);
        setToken(data.token);
        setAuthMode('authenticated');
      } else {
        setAuthError(data.error || 'Неверный логин или пароль');
      }
    } catch {
      setAuthError('Ошибка соединения');
    }
  };
  const handleLogout = () => {
    localStorage.removeItem('iot_token');
    setToken('');
    setAuthMode('login');
    setUsername('');
    setPassword('');
  };
  const fetchSensors = async () => {
    try {
      const res = await authFetch(`${SERVER}/api/sensors`);
      if (res.status === 401 || res.status === 403) {
        handleLogout();
        return;
      }
      const data = await res.json();
      setSensors(data);
    } catch (err) {
      console.error('Ошибка загрузки датчиков');
    }
  };
  const fetchSettings = async () => {
    try {
      const res = await authFetch(`${SERVER}/api/settings`);
      const data = await res.json();
      setNotifySettings({
        notify_enabled: data.notify_enabled === '1',
        notify_contact: data.notify_contact || ''
      });
    } catch (err) {
      console.error('Ошибка загрузки настроек');
    }
  };
  const fetchHistory = async (sensorId, limit = 20) => {
    try {
      const res = await authFetch(`${SERVER}/api/sensors/${sensorId}/history?limit=${limit}`);
      const history = await res.json();
      setCharts(prev => ({
        ...prev,
        [sensorId]: {
          ...prev[sensorId],
          data: history.map(d => ({ ...d, timestamp: new Date(d.timestamp).toLocaleTimeString() })),
        },
      }));
    } catch (err) {
      console.error('Ошибка загрузки истории');
    }
  };
  useEffect(() => {
    if (authMode === 'authenticated') {
      fetchSensors();
      fetchSettings();
    }
  }, [authMode]);
  useEffect(() => {
    if (authMode !== 'authenticated') return;
    const interval = setInterval(fetchSensors, 2000);
    return () => clearInterval(interval);
  }, [authMode]);
  useEffect(() => {
    if (authMode !== 'authenticated') return;
    const interval = setInterval(() => {
      const currentCharts = chartsRef.current;
      Object.entries(currentCharts).forEach(([sensorId, config]) => {
        if (config.enabled) fetchHistory(sensorId, config.limit);
      });
    }, 2000);
    return () => clearInterval(interval);
  }, [authMode]);
  const toggleChart = (sensorId) => {
    setCharts(prev => {
      const current = prev[sensorId] || { enabled: false, limit: 20, data: [] };
      const newEnabled = !current.enabled;
      if (newEnabled) fetchHistory(sensorId, current.limit);
      return { ...prev, [sensorId]: { ...current, enabled: newEnabled } };
    });
  };
  const handleLimitChange = (sensorId, limit) => {
    limit = Math.max(1, Math.min(100, parseInt(limit) || 20));
    setCharts(prev => ({ ...prev, [sensorId]: { ...prev[sensorId], limit } }));
    fetchHistory(sensorId, limit);
  };
  const handleAddSensor = async (e) => {
    e.preventDefault();
    const { id, name, unit, min_value, max_value, group_name } = newSensor;
    if (!id || !name || !unit) {
      setFormError('ID, название и единица измерения обязательны');
      return;
    }
    const min = min_value !== '' ? parseFloat(min_value) : null;
    const max = max_value !== '' ? parseFloat(max_value) : null;
    if (min !== null && max !== null && min >= max) {
      setFormError('Минимальное значение должно быть меньше максимального');
      return;
    }
    try {
      const res = await authFetch(`${SERVER}/api/sensors`, {
        method: 'POST',
        body: JSON.stringify({ id, name, unit, min_value: min, max_value: max, group_name: group_name || null }),
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || 'Ошибка добавления');
      }
      setShowAddModal(false);
      setNewSensor({ id: '', name: '', unit: '', min_value: '', max_value: '', group_name: '' });
      setFormError('');
      fetchSensors();
    } catch (err) {
      setFormError(err.message);
    }
  };
  const handleDeleteSensor = async (id) => {
    if (!window.confirm('Удалить датчик и все его данные?')) return;
    await authFetch(`${SERVER}/api/sensors/${id}`, { method: 'DELETE' });
    fetchSensors();
  };
  const isOutOfRange = (sensor) => {
    if (sensor.last_value === null || sensor.last_value === undefined) return false;
    const val = sensor.last_value;
    const min = sensor.min_value;
    const max = sensor.max_value;
    if (min !== null && val < min) return true;
    if (max !== null && val > max) return true;
    return false;
  };
  const getDateRange = (period, customStart, customEnd) => {
    const now = new Date();
    let start, end;
    switch (period) {
      case 'last_hour': start = new Date(now.getTime() - 3600000); break;
      case 'last_6h': start = new Date(now.getTime() - 6 * 3600000); break;
      case 'last_day': start = new Date(now.getTime() - 86400000); break;
      case 'last_week': start = new Date(now.getTime() - 7 * 86400000); break;
      case 'last_month': start = new Date(now.getTime() - 30 * 86400000); break;
      case 'custom':
        start = customStart ? new Date(customStart) : new Date(now.getTime() - 3600000);
        end = customEnd ? new Date(customEnd) : now;
        if (isNaN(end.getTime())) end = now;
        return { start: start.toISOString(), end: end.toISOString() };
      default: start = new Date(now.getTime() - 3600000);
    }
    end = now;
    return { start: start.toISOString(), end: end.toISOString() };
  };
  const loadReportData = async () => {
    if (!reportModal.sensorId) return;
    const { start, end } = getDateRange(reportPeriod, customRange.start, customRange.end);
    try {
      const res = await authFetch(
        `${SERVER}/api/sensors/${reportModal.sensorId}/history/range?start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}`
      );
      const data = await res.json();
      if (data && data.length > 0) {
        setReportData(data.map(d => ({
          value: d.value,
          timestamp: new Date(d.timestamp).toLocaleString(),
        })));
        setReportChartKey(prev => prev + 1);
      } else {
        setReportData([]);
      }
    } catch (err) {
      console.error('Ошибка загрузки данных отчёта', err);
      setReportData([]);
    }
  };
  useEffect(() => {
    if (reportModal.open && authMode === 'authenticated') loadReportData();
  }, [reportModal.open, reportPeriod, customRange, authMode]);
  const openReportModal = (sensor) => {
    setReportModal({
      open: true,
      sensorId: sensor.id,
      sensorName: sensor.name,
      unit: sensor.unit,
      group_name: sensor.group_name || ''
    });
    setReportPeriod('last_hour');
    setCustomRange({ start: '', end: '' });
    setReportData([]);
  };
  const handlePrint = () => {
    const printable = document.getElementById('printable-area');
    if (!printable) return;
    const printWindow = window.open('', '_blank');
    printWindow.document.write(`
      <html>
        <head>
          <title>Отчёт: ${reportModal.sensorName}</title>
          <style>
            body { font-family: 'Segoe UI', sans-serif; padding: 20px; margin: 0; }
            .no-print { display: none; }
            .chart-wrapper { width: 600px; height: 300px; margin: 20px auto; }
            h2 { text-align: center; }
            .report-group { text-align: center; color: #555; margin-bottom: 10px; }
          </style>
        </head>
        <body>
          ${printable.innerHTML}
        </body>
      </html>
    `);
    printWindow.document.close();
    printWindow.focus();
    setTimeout(() => {
      printWindow.print();
      printWindow.close();
    }, 200);
  };
  const groupedSensors = sensors.reduce((acc, sensor) => {
    const group = sensor.group_name || 'Без группы';
    if (!acc[group]) acc[group] = [];
    acc[group].push(sensor);
    return acc;
  }, {});
  const groupNames = Object.keys(groupedSensors).sort();
  const toggleGroupCollapse = (group) => {
    setCollapsedGroups(prev => ({ ...prev, [group]: !prev[group] }));
  };
  const startEditingGroup = (group) => {
    setEditingGroup({ oldName: group, newName: group === 'Без группы' ? '' : group });
  };
  const saveGroupName = async () => {
    if (!editingGroup) return;
    const { oldName, newName } = editingGroup;
    if (!newName.trim() || newName === oldName) {
      setEditingGroup(null);
      return;
    }
    try {
      await authFetch(`${SERVER}/api/groups/${encodeURIComponent(oldName)}`, {
        method: 'PATCH',
        body: JSON.stringify({ newName: newName.trim() })
      });
      fetchSensors();
    } catch (err) {
      console.error('Ошибка переименования группы', err);
    }
    setEditingGroup(null);
  };
  const cancelEditingGroup = () => setEditingGroup(null);
  const saveSettings = async () => {
    try {
      await authFetch(`${SERVER}/api/settings`, {
        method: 'PATCH',
        body: JSON.stringify({
          notify_enabled: notifySettings.notify_enabled,
          notify_contact: notifySettings.notify_contact
        })
      });
      setShowNotifyModal(false);
    } catch (err) {
      console.error('Ошибка сохранения настроек', err);
    }
  };
  if (authMode === 'loading') {
    return (
      <div className="auth-container">
        <div className="auth-card">
          <p>Проверка подключения к серверу...</p>
        </div>
      </div>
    );
  }
  if (authMode === 'register' || authMode === 'login') {
    return (
      <div className="auth-container">
        <div className="auth-card">
          <h2>{authMode === 'register' ? 'Первоначальная настройка' : 'Вход в IoT Dashboard'}</h2>
          <form onSubmit={authMode === 'register' ? handleRegister : handleLogin}>
            <input
              type="text"
              placeholder="Логин"
              value={username}
              onChange={e => setUsername(e.target.value)}
              required
              autoFocus
            />
            <input
              type="password"
              placeholder="Пароль"
              value={password}
              onChange={e => setPassword(e.target.value)}
              required
            />
            {authError && <p className="auth-error">{authError}</p>}
            <button type="submit">
              {authMode === 'register' ? 'Создать учётную запись' : 'Войти'}
            </button>
          </form>
        </div>
      </div>
    );
  }
  return (
    <div className="container">
      <div className="header">
        <h1>IoT Дашборд</h1>
        <div className="header-buttons">
          <button className="icon-btn" onClick={() => setShowNotifyModal(true)} title="Настройки уведомлений">⚙️</button>
          <button className="add-btn" onClick={() => { setShowAddModal(true); setFormError(''); }}>+</button>
          <button className="logout-btn" onClick={handleLogout} title="Выйти">↪</button>
        </div>
      </div>

      {/* Модальное окно добавления датчика */}
      {showAddModal && (
        <div className="modal-overlay" onClick={() => setShowAddModal(false)}>
          <div className="modal-content" onClick={e => e.stopPropagation()}>
            <h2>Добавить датчик</h2>
            <form onSubmit={handleAddSensor}>
              <input placeholder="ID (напр. humidity2)" value={newSensor.id} onChange={e => setNewSensor({...newSensor, id: e.target.value})} required />
              <input placeholder="Название" value={newSensor.name} onChange={e => setNewSensor({...newSensor, name: e.target.value})} required />
              <input placeholder="Единица измерения" value={newSensor.unit} onChange={e => setNewSensor({...newSensor, unit: e.target.value})} required />
              <div style={{ display: 'flex', gap: '10px', marginBottom: '12px' }}>
                <input type="number" placeholder="Мин. значение" value={newSensor.min_value} onChange={e => setNewSensor({...newSensor, min_value: e.target.value})} step="any" />
                <input type="number" placeholder="Макс. значение" value={newSensor.max_value} onChange={e => setNewSensor({...newSensor, max_value: e.target.value})} step="any" />
              </div>
              <input placeholder="Группа (напр. Кухня)" value={newSensor.group_name} onChange={e => setNewSensor({...newSensor, group_name: e.target.value})} />
              {formError && <p className="error-message">{formError}</p>}
              <div className="modal-buttons">
                <button type="submit">Добавить</button>
                <button type="button" onClick={() => setShowAddModal(false)}>Отмена</button>
              </div>
            </form>
          </div>
        </div>
      )}
      {groupNames.map(group => {
        const isCollapsed = collapsedGroups[group] || false;
        return (
          <div key={group} className="sensor-group">
            <div className="group-header">
              <div className="group-title-container">
                <button className="collapse-btn" onClick={() => toggleGroupCollapse(group)} title={isCollapsed ? 'Развернуть' : 'Свернуть'}>
                  {isCollapsed ? '▶' : '▼'}
                </button>
                {editingGroup && editingGroup.oldName === group ? (
                  <div className="group-edit">
                    <input type="text" value={editingGroup.newName} onChange={e => setEditingGroup({...editingGroup, newName: e.target.value})} onKeyPress={e => e.key === 'Enter' && saveGroupName()} autoFocus />
                    <button className="group-edit-btn ok" onClick={saveGroupName}>✓</button>
                    <button className="group-edit-btn cancel" onClick={cancelEditingGroup}>✗</button>
                  </div>
                ) : (
                  <>
                    <h2 className="group-title">{group}</h2>
                    <button className="group-rename-btn" onClick={() => startEditingGroup(group)} title="Переименовать группу">✎</button>
                  </>
                )}
              </div>
            </div>
            {!isCollapsed && (
              <div className="sensors-grid">
                {groupedSensors[group].map(sensor => {
                  const chartCfg = charts[sensor.id] || { enabled: false, limit: 20, data: [] };
                  const alertClass = isOutOfRange(sensor) ? 'alert' : '';
                  return (
                    <div className={`card sensor-card ${alertClass}`} key={sensor.id}>
                      <div className="sensor-header">
                        <h3>{sensor.name}</h3>
                        <span className="sensor-id">ID: {sensor.id}</span>
                      </div>
                      <div className="sensor-value">
                        {sensor.last_value !== null ? `${sensor.last_value} ${sensor.unit}` : '--'}
                      </div>
                      <div className="sensor-limits">
                        {sensor.min_value !== null && `Мин: ${sensor.min_value} ${sensor.unit}`}
                        {sensor.min_value !== null && sensor.max_value !== null && ' / '}
                        {sensor.max_value !== null && `Макс: ${sensor.max_value} ${sensor.unit}`}
                      </div>
                      <div className="sensor-timestamp">
                        {sensor.last_timestamp ? `Обновлено: ${new Date(sensor.last_timestamp).toLocaleTimeString()}` : 'Нет данных'}
                      </div>
                      <div className="chart-controls">
                        <button onClick={() => toggleChart(sensor.id)}>
                          {chartCfg.enabled ? 'Скрыть график' : 'Показать график'}
                        </button>
                        {chartCfg.enabled && (
                          <div className="limit-control">
                            <label>Точек: </label>
                            <input type="number" min="1" max="100" value={chartCfg.limit} onChange={e => handleLimitChange(sensor.id, e.target.value)} />
                          </div>
                        )}
                      </div>
                      {chartCfg.enabled && chartCfg.data.length > 0 && (
                        <div className="chart-container">
                          <ResponsiveContainer width="100%" height={200}>
                            <LineChart data={chartCfg.data}>
                              <CartesianGrid strokeDasharray="3 3" />
                              <XAxis dataKey="timestamp" tick={{ fontSize: 10 }} />
                              <YAxis />
                              <Tooltip />
                              <Line type="monotone" dataKey="value" stroke="#1a73e8" dot={false} />
                            </LineChart>
                          </ResponsiveContainer>
                        </div>
                      )}
                      <div className="sensor-actions">
                        <button className="report-btn" onClick={() => openReportModal(sensor)}>Отчёт</button>
                        <button className="delete-btn" onClick={() => handleDeleteSensor(sensor.id)}>Удалить</button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
      {reportModal.open && (
        <div className="modal-overlay" onClick={() => setReportModal({...reportModal, open: false})}>
          <div className="modal-content report-modal" onClick={e => e.stopPropagation()}>
            <button className="modal-close no-print" onClick={() => setReportModal({...reportModal, open: false})}>×</button>
            <div id="printable-area">
              <h2>Отчёт: {reportModal.sensorName}</h2>
              <p className="report-unit">({reportModal.unit})</p>
              {reportModal.group_name && <p className="report-group">Группа: {reportModal.group_name}</p>}
              <div className="period-selector no-print">
                <label>Период:</label>
                <select value={reportPeriod} onChange={e => setReportPeriod(e.target.value)}>
                  <option value="last_hour">Последний час</option>
                  <option value="last_6h">Последние 6 часов</option>
                  <option value="last_day">Последние сутки</option>
                  <option value="last_week">Последняя неделя</option>
                  <option value="last_month">Последний месяц</option>
                  <option value="custom">Произвольный…</option>
                </select>
                {reportPeriod === 'custom' && (
                  <div className="custom-range">
                    <input type="datetime-local" value={customRange.start} onChange={e => setCustomRange({...customRange, start: e.target.value})} />
                    <span> – </span>
                    <input type="datetime-local" value={customRange.end} onChange={e => setCustomRange({...customRange, end: e.target.value})} />
                  </div>
                )}
              </div>
              <div className="report-chart">
                {reportData.length > 0 ? (
                  <div style={{ width: '100%', height: 300 }} className="chart-wrapper">
                    <LineChart width={600} height={300} data={reportData} key={reportChartKey}>
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis dataKey="timestamp" tick={{ fontSize: 10 }} />
                      <YAxis />
                      <Tooltip />
                      <Line type="monotone" dataKey="value" stroke="#1a73e8" dot={false} />
                    </LineChart>
                  </div>
                ) : (
                  <p>Нет данных за выбранный период</p>
                )}
              </div>
            </div>
            <div className="report-actions no-print">
              <button onClick={handlePrint}>Печать</button>
              <button onClick={() => setReportModal({...reportModal, open: false})}>Закрыть</button>
            </div>
          </div>
        </div>
      )}
      {showNotifyModal && (
        <div className="modal-overlay" onClick={() => setShowNotifyModal(false)}>
          <div className="modal-content" onClick={e => e.stopPropagation()}>
            <h2>Настройки уведомлений</h2>
            <div className="notify-form">
              <label>
                <input
                  type="checkbox"
                  checked={notifySettings.notify_enabled}
                  onChange={e => setNotifySettings({...notifySettings, notify_enabled: e.target.checked})}
                />
                Включить уведомления по Email
              </label>
              <input
                type="email"
                placeholder="example@mail.com"
                value={notifySettings.notify_contact}
                onChange={e => setNotifySettings({...notifySettings, notify_contact: e.target.value})}
                disabled={!notifySettings.notify_enabled}
              />
              <div className="modal-buttons">
                <button onClick={saveSettings}>Сохранить</button>
                <button onClick={() => setShowNotifyModal(false)}>Отмена</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;