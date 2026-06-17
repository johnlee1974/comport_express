import { useEffect, useMemo, useState } from 'react';

const serialPanels = [
  { id: 'port1', title: 'Serial COM Port 1' },
  { id: 'port2', title: 'Serial COM Port 2' },
];

const baudRateOptions = [9600, 19200, 38400, 57600, 115200];
const parityOptions = [
  { value: 'none', label: 'None 無同位' },
  { value: 'even', label: 'Even 偶同位' },
  { value: 'odd', label: 'Odd 奇同位' },
  { value: 'mark', label: 'Mark' },
  { value: 'space', label: 'Space' },
];
const dataBitsOptions = [8, 7, 6, 5];
const stopBitsOptions = [1, 2];

function createPanelState() {
  return {
    config: {
      path: '',
      baudRate: 9600,
      dataBits: 8,
      parity: 'none',
      stopBits: 1,
    },
    status: {
      isOpen: false,
      config: null,
    },
    txHex: 'A0 01 01 A2',
    appendCRC: true,
    crcPreview: null,
    rxText: '',
    logs: [],
    message: '',
  };
}

function createLog(direction, hex, message = '') {
  return {
    id: crypto.randomUUID(),
    direction,
    hex,
    message,
    time: new Date().toLocaleTimeString('zh-TW', { hour12: false }),
  };
}

function PortPanel({
  panelInfo,
  panel,
  portOptions,
  onRefreshPorts,
  onConfigChange,
  onOpen,
  onClose,
  onTxChange,
  onAppendCRCChange,
  onSend,
  onClearRx,
  onPreviewChange,
}) {
  useEffect(() => {
    const controller = new AbortController();

    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/serial/${panelInfo.id}/crc-preview`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ hex: panel.txHex, appendCRC: panel.appendCRC }),
          signal: controller.signal,
        });

        const data = await res.json();
        if (!data.ok) throw new Error(data.message || 'CRC 預覽失敗');

        onPreviewChange(panelInfo.id, data);
      } catch (err) {
        if (err.name !== 'AbortError') {
          onPreviewChange(panelInfo.id, { ok: false, message: err.message });
        }
      }
    }, 250);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [panelInfo.id, panel.txHex, panel.appendCRC]);

  return (
    <section className="port-card">
      <h2>{panelInfo.title}</h2>

      <div className="block">
        <h3>1. 連線設定</h3>
        <div className="setting-grid">
          <label>
            <span>Port：</span>
            <select
              value={panel.config.path}
              onChange={(e) => onConfigChange(panelInfo.id, { path: e.target.value })}
            >
              <option value="">請選擇</option>
              {portOptions.map((path) => (
                <option key={path} value={path}>{path}</option>
              ))}
            </select>
          </label>

          <label>
            <span>奇偶同位：</span>
            <select
              value={panel.config.parity}
              onChange={(e) => onConfigChange(panelInfo.id, { parity: e.target.value })}
            >
              {parityOptions.map((item) => (
                <option key={item.value} value={item.value}>{item.label}</option>
              ))}
            </select>
          </label>

          <label>
            <span>鮑率：</span>
            <select
              value={panel.config.baudRate}
              onChange={(e) => onConfigChange(panelInfo.id, { baudRate: Number(e.target.value) })}
            >
              {baudRateOptions.map((value) => (
                <option key={value} value={value}>{value}</option>
              ))}
            </select>
          </label>

          <label>
            <span>停止位元：</span>
            <select
              value={panel.config.stopBits}
              onChange={(e) => onConfigChange(panelInfo.id, { stopBits: Number(e.target.value) })}
            >
              {stopBitsOptions.map((value) => (
                <option key={value} value={value}>{value}</option>
              ))}
            </select>
          </label>

          <label>
            <span>資料位元：</span>
            <select
              value={panel.config.dataBits}
              onChange={(e) => onConfigChange(panelInfo.id, { dataBits: Number(e.target.value) })}
            >
              {dataBitsOptions.map((value) => (
                <option key={value} value={value}>{value}</option>
              ))}
            </select>
          </label>
        </div>

        <div className="button-row wire-buttons">
          <button type="button" className="secondary" onClick={onRefreshPorts}>重新掃描</button>
          <button type="button" onClick={() => onOpen(panelInfo.id)}>開啟連線</button>
          <button type="button" className="danger" onClick={() => onClose(panelInfo.id)}>關閉連線</button>
          <div className={panel.status.isOpen ? 'status open' : 'status close'}>
            狀態：{panel.status.isOpen ? '已開啟' : '未開啟'}
          </div>
        </div>
      </div>

      <div className="block">
        <h3>2. 傳送資料 TX</h3>
        <textarea
          value={panel.txHex}
          onChange={(e) => onTxChange(panelInfo.id, e.target.value)}
          rows={3}
          spellCheck="false"
          placeholder="例如：A0 01 01 A2"
        />

        <div className="tx-footer">
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={panel.appendCRC}
              onChange={(e) => onAppendCRCChange(panelInfo.id, e.target.checked)}
            />
            <span>自動加入 CRC16</span>
          </label>
          <button type="button" onClick={() => onSend(panelInfo.id)}>發送資料</button>
        </div>

        <div className={panel.crcPreview?.ok === false ? 'preview error' : 'preview'}>
          {panel.crcPreview?.ok === false ? (
            <span>{panel.crcPreview.message}</span>
          ) : (
            <>
              <div><strong>資料區：</strong><code>{panel.crcPreview?.rawHex || '-'}</code></div>
              <div><strong>CRC：</strong><code>{panel.crcPreview?.crc?.bytesHex || '未加入'}</code></div>
              <div><strong>實際送出：</strong><code>{panel.crcPreview?.frameHex || '-'}</code></div>
            </>
          )}
        </div>
      </div>

      <div className="block">
        <div className="section-title-line">
          <h3>3. 接收資料 RX</h3>
          <button type="button" className="small secondary" onClick={() => onClearRx(panelInfo.id)}>清除</button>
        </div>
        <textarea
          value={panel.rxText}
          rows={6}
          spellCheck="false"
          readOnly
          placeholder="MCU 回傳資料會顯示在這裡"
        />
      </div>

      <div className="block log-block">
        <h3>4. 通訊紀錄</h3>
        {panel.message && <p className="message">{panel.message}</p>}
        <div className="log-box">
          {panel.logs.length === 0 ? (
            <p className="hint">尚無通訊資料</p>
          ) : (
            panel.logs.map((log) => (
              <div key={log.id} className={`log ${log.direction?.toLowerCase()}`}>
                <span>[{log.time}]</span>
                <strong>{log.direction}</strong>
                <code>
                  {log.hex || log.message}
                  {log.crc ? `  ｜CRC=${log.crc.bytesHex}` : ''}
                </code>
              </div>
            ))
          )}
        </div>
      </div>
    </section>
  );
}

export default function App() {
  const [ports, setPorts] = useState([]);
  const [panels, setPanels] = useState({
    port1: createPanelState(),
    port2: createPanelState(),
  });
  const [systemMessage, setSystemMessage] = useState('系統初始化中');
  const [eventStatus, setEventStatus] = useState('未連線');

  const portOptions = useMemo(() => {
    return ports.map((item) => item.path).filter(Boolean);
  }, [ports]);

  function updatePanel(portId, updater) {
    setPanels((prev) => ({
      ...prev,
      [portId]: typeof updater === 'function'
        ? updater(prev[portId])
        : { ...prev[portId], ...updater },
    }));
  }

  function appendLog(portId, log) {
    updatePanel(portId, (prev) => ({
      ...prev,
      logs: [{ id: crypto.randomUUID(), ...log }, ...prev.logs].slice(0, 120),
    }));
  }

  function handleConfigChange(portId, partialConfig) {
    updatePanel(portId, (prev) => ({
      ...prev,
      config: { ...prev.config, ...partialConfig },
    }));
  }

  function handleTxChange(portId, txHex) {
    updatePanel(portId, { txHex });
  }

  function handleAppendCRCChange(portId, appendCRC) {
    updatePanel(portId, { appendCRC });
  }

  function handlePreviewChange(portId, preview) {
    updatePanel(portId, { crcPreview: preview });
  }

  function handleClearRx(portId) {
    updatePanel(portId, { rxText: '' });
  }

  async function refreshPorts() {
    try {
      const res = await fetch('/api/serial/list');
      const data = await res.json();

      if (!data.ok) throw new Error(data.message || '讀取 COM Port 失敗');

      const nextPorts = data.ports || [];
      setPorts(nextPorts);

      setPanels((prev) => {
        const firstPath = nextPorts[0]?.path || '';
        const secondPath = nextPorts[1]?.path || firstPath;

        return {
          port1: {
            ...prev.port1,
            config: {
              ...prev.port1.config,
              path: prev.port1.config.path || firstPath,
            },
          },
          port2: {
            ...prev.port2,
            config: {
              ...prev.port2.config,
              path: prev.port2.config.path || secondPath,
            },
          },
        };
      });

      setSystemMessage('COM Port 清單已更新');
    } catch (err) {
      setSystemMessage(err.message);
    }
  }

  async function loadStatus() {
    try {
      const res = await fetch('/api/serial/status');
      const data = await res.json();
      if (!data.ok) throw new Error(data.message || '讀取狀態失敗');

      setPanels((prev) => ({
        port1: { ...prev.port1, status: data.ports.port1 },
        port2: { ...prev.port2, status: data.ports.port2 },
      }));
    } catch (err) {
      setSystemMessage(err.message);
    }
  }

  async function openSerial(portId) {
    try {
      updatePanel(portId, { message: '正在開啟 Serial Port...' });

      const res = await fetch(`/api/serial/${portId}/open`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(panels[portId].config),
      });

      const data = await res.json();
      if (!data.ok) throw new Error(data.message || '開啟失敗');

      updatePanel(portId, { status: data.status, message: data.message });
      setSystemMessage(data.message);
    } catch (err) {
      updatePanel(portId, { message: err.message });
      appendLog(portId, createLog('ERR', '', err.message));
    }
  }

  async function closeSerial(portId) {
    try {
      const res = await fetch(`/api/serial/${portId}/close`, { method: 'POST' });
      const data = await res.json();
      if (!data.ok) throw new Error(data.message || '關閉失敗');

      updatePanel(portId, { status: data.status, message: data.message });
      setSystemMessage(data.message);
    } catch (err) {
      updatePanel(portId, { message: err.message });
      appendLog(portId, createLog('ERR', '', err.message));
    }
  }

  async function sendHex(portId) {
    try {
      updatePanel(portId, { message: '正在送出資料...' });

      const res = await fetch(`/api/serial/${portId}/send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hex: panels[portId].txHex,
          appendCRC: panels[portId].appendCRC,
        }),
      });

      const data = await res.json();
      if (!data.ok) throw new Error(data.message || '送出失敗');

      updatePanel(portId, { message: data.message });
      setSystemMessage(data.message);
    } catch (err) {
      updatePanel(portId, { message: err.message });
      appendLog(portId, createLog('ERR', '', err.message));
    }
  }

  useEffect(() => {
    refreshPorts();
    loadStatus();
  }, []);

  useEffect(() => {
    const events = new EventSource('/api/serial/events');

    events.onopen = () => {
      setEventStatus('已連線');
      setSystemMessage('SSE 即時資料通道已連線');
    };

    events.addEventListener('serial-all-status', (event) => {
      const data = JSON.parse(event.data);
      setPanels((prev) => ({
        port1: { ...prev.port1, status: data.port1 },
        port2: { ...prev.port2, status: data.port2 },
      }));
    });

    events.addEventListener('serial-status', (event) => {
      const data = JSON.parse(event.data);
      updatePanel(data.portId, { status: data });
    });

    events.addEventListener('serial-rx', (event) => {
      const data = JSON.parse(event.data);
      updatePanel(data.portId, (prev) => ({
        ...prev,
        rxText: `${prev.rxText}${prev.rxText ? '\n' : ''}[${data.time}] ${data.hex}`,
      }));
      appendLog(data.portId, data);
    });

    events.addEventListener('serial-tx', (event) => {
      const data = JSON.parse(event.data);
      appendLog(data.portId, data);
    });

    events.addEventListener('serial-error', (event) => {
      const data = JSON.parse(event.data);
      appendLog(data.portId, createLog('ERR', '', data.message));
      updatePanel(data.portId, { message: data.message });
      setSystemMessage(data.message);
    });

    events.onerror = () => {
      setEventStatus('重新連線中');
      setSystemMessage('SSE 連線中斷，瀏覽器會自動重連');
    };

    return () => events.close();
  }, []);

  return (
    <main className="page">
      <header className="app-title-card">
        <h1>雙 COM Port 串列通訊控制介面</h1>
        <p>後端作為主動端，透過兩組 Serial COM Port 與 MCU 進行自訂二進制 Modbus RTU 通訊。</p>
      </header>

      <section className="dual-layout">
        {serialPanels.map((item) => (
          <PortPanel
            key={item.id}
            panelInfo={item}
            panel={panels[item.id]}
            portOptions={portOptions}
            onRefreshPorts={refreshPorts}
            onConfigChange={handleConfigChange}
            onOpen={openSerial}
            onClose={closeSerial}
            onTxChange={handleTxChange}
            onAppendCRCChange={handleAppendCRCChange}
            onSend={sendHex}
            onClearRx={handleClearRx}
            onPreviewChange={handlePreviewChange}
          />
        ))}
      </section>

      <footer className="status-bar">
        <span>系統訊息／SSE 連線狀態：{eventStatus}</span>
        <span>{systemMessage}</span>
      </footer>
    </main>
  );
}
