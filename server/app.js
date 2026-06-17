const express = require('express');
const { SerialPort } = require('serialport');

const app = express();
const PORT = 5000;

app.use(express.json());

const PORT_IDS = ['port1', 'port2'];
const MAX_HISTORY = 200;
const sseClients = new Set();

const serialControllers = {
  port1: {
    portId: 'port1',
    title: 'Serial COM Port 1',
    serialPort: null,
    serialConfig: null,
    rxHistory: [],
  },
  port2: {
    portId: 'port2',
    title: 'Serial COM Port 2',
    serialPort: null,
    serialConfig: null,
    rxHistory: [],
  },
};

function nowText() {
  return new Date().toLocaleTimeString('zh-TW', { hour12: false });
}

function toHexString(buffer) {
  return [...buffer]
    .map((byte) => byte.toString(16).padStart(2, '0').toUpperCase())
    .join(' ');
}

function parseHexString(hexText) {
  if (typeof hexText !== 'string') {
    throw new Error('資料必須是字串，例如：A0 01 01 A2');
  }

  const normalized = hexText.trim();
  if (!normalized) {
    throw new Error('請輸入 HEX 資料，例如：A0 01 01 A2');
  }

  const tokens = normalized.split(/\s+/);
  const bytes = tokens.map((token) => {
    if (!/^[0-9a-fA-F]{1,2}$/.test(token)) {
      throw new Error(`HEX 格式錯誤：${token}，請輸入 00 ~ FF`);
    }
    return parseInt(token, 16);
  });

  return Buffer.from(bytes);
}

/**
 * Modbus RTU CRC16
 *
 * 規格重點：
 * 1. 初始值：0xFFFF
 * 2. 多項式：0xA001
 * 3. 計算範圍：不含 CRC 本身，只計算資料區 frame
 * 4. 傳送順序：CRC Low Byte 先送，再送 CRC High Byte
 */
function calcModbusCRC16(buffer) {
  let crc = 0xffff;

  for (const byte of buffer) {
    crc ^= byte;

    for (let bit = 0; bit < 8; bit += 1) {
      if ((crc & 0x0001) !== 0) {
        crc = (crc >> 1) ^ 0xa001;
      } else {
        crc >>= 1;
      }
    }
  }

  return crc & 0xffff;
}

function getModbusCRCInfo(dataBuffer) {
  const crc = calcModbusCRC16(dataBuffer);
  const crcLow = crc & 0xff;
  const crcHigh = (crc >> 8) & 0xff;
  const crcBuffer = Buffer.from([crcLow, crcHigh]);

  return {
    value: crc,
    valueHex: `0x${crc.toString(16).padStart(4, '0').toUpperCase()}`,
    low: crcLow,
    high: crcHigh,
    lowHex: crcLow.toString(16).padStart(2, '0').toUpperCase(),
    highHex: crcHigh.toString(16).padStart(2, '0').toUpperCase(),
    bytesHex: toHexString(crcBuffer),
    buffer: crcBuffer,
  };
}

function packModbusRTUFrame(dataBuffer, appendCRC) {
  if (!appendCRC) {
    return {
      raw: dataBuffer,
      frame: dataBuffer,
      crc: null,
    };
  }

  const crc = getModbusCRCInfo(dataBuffer);

  return {
    raw: dataBuffer,
    frame: Buffer.concat([dataBuffer, crc.buffer]),
    crc,
  };
}

function assertPortId(portId) {
  if (!PORT_IDS.includes(portId)) {
    throw new Error('portId 錯誤，只支援 port1 或 port2');
  }

  return serialControllers[portId];
}

function broadcast(event, payload) {
  const data = JSON.stringify(payload);
  for (const client of sseClients) {
    client.write(`event: ${event}\n`);
    client.write(`data: ${data}\n\n`);
  }
}

function getStatus(portId) {
  const controller = assertPortId(portId);

  return {
    portId,
    title: controller.title,
    isOpen: Boolean(controller.serialPort && controller.serialPort.isOpen),
    config: controller.serialConfig,
  };
}

function getAllStatus() {
  return PORT_IDS.reduce((acc, portId) => {
    acc[portId] = getStatus(portId);
    return acc;
  }, {});
}

function validateConfig(body) {
  const path = String(body.path || '').trim();
  const baudRate = Number(body.baudRate);
  const dataBits = Number(body.dataBits || 8);
  const parity = String(body.parity || 'none');
  const stopBits = Number(body.stopBits || 1);

  const allowedDataBits = [5, 6, 7, 8];
  const allowedParity = ['none', 'even', 'odd', 'mark', 'space'];
  const allowedStopBits = [1, 2];

  if (!path) throw new Error('請選擇或輸入 COM Port');
  if (!Number.isInteger(baudRate) || baudRate <= 0) throw new Error('鮑率 baudRate 錯誤');
  if (!allowedDataBits.includes(dataBits)) throw new Error('dataBits 必須是 5、6、7、8');
  if (!allowedParity.includes(parity)) throw new Error('parity 必須是 none、even、odd、mark、space');
  if (!allowedStopBits.includes(stopBits)) throw new Error('stopBits 目前範例支援 1 或 2');

  return {
    path,
    baudRate,
    dataBits,
    parity,
    stopBits,
    autoOpen: false,
  };
}

function ensurePathNotUsedByOtherPort(portId, path) {
  for (const otherPortId of PORT_IDS) {
    if (otherPortId === portId) continue;

    const other = serialControllers[otherPortId];
    if (
      other.serialPort
      && other.serialPort.isOpen
      && other.serialConfig
      && other.serialConfig.path === path
    ) {
      throw new Error(`${path} 已被 ${other.title} 使用中，請選擇不同 COM Port`);
    }
  }
}

function attachSerialEvents(portId, port) {
  const controller = assertPortId(portId);

  port.on('data', (data) => {
    const item = {
      portId,
      title: controller.title,
      direction: 'RX',
      hex: toHexString(data),
      length: data.length,
      time: nowText(),
    };

    controller.rxHistory.push(item);
    if (controller.rxHistory.length > MAX_HISTORY) controller.rxHistory.shift();

    console.log(`[${item.time}] ${controller.title} RX: ${item.hex}`);
    broadcast('serial-rx', item);
  });

  port.on('error', (err) => {
    console.error(`${controller.title} error:`, err.message);
    broadcast('serial-error', {
      portId,
      title: controller.title,
      message: err.message,
      time: nowText(),
    });
  });

  port.on('close', () => {
    console.log(`${controller.title} closed`);
    broadcast('serial-status', getStatus(portId));
  });
}

function closeSerialPort(portId) {
  return new Promise((resolve, reject) => {
    const controller = assertPortId(portId);

    if (!controller.serialPort) {
      resolve();
      return;
    }

    const oldPort = controller.serialPort;
    controller.serialPort = null;

    if (!oldPort.isOpen) {
      oldPort.removeAllListeners();
      resolve();
      return;
    }

    oldPort.close((err) => {
      oldPort.removeAllListeners();
      if (err) {
        reject(err);
        return;
      }
      resolve();
    });
  });
}

function openSerialPort(portId, config) {
  return new Promise((resolve, reject) => {
    const controller = assertPortId(portId);
    const nextPort = new SerialPort(config);
    attachSerialEvents(portId, nextPort);

    nextPort.open((err) => {
      if (err) {
        nextPort.removeAllListeners();
        reject(err);
        return;
      }

      controller.serialPort = nextPort;
      controller.serialConfig = {
        path: config.path,
        baudRate: config.baudRate,
        dataBits: config.dataBits,
        parity: config.parity,
        stopBits: config.stopBits,
      };

      console.log(`${controller.title} opened:`, controller.serialConfig);
      broadcast('serial-status', getStatus(portId));
      resolve();
    });
  });
}

function writeSerial(portId, frame) {
  return new Promise((resolve, reject) => {
    const controller = assertPortId(portId);

    if (!controller.serialPort || !controller.serialPort.isOpen) {
      reject(new Error(`${controller.title} 尚未開啟`));
      return;
    }

    controller.serialPort.write(frame, (err) => {
      if (err) {
        reject(err);
        return;
      }

      controller.serialPort.drain((drainErr) => {
        if (drainErr) {
          reject(drainErr);
          return;
        }
        resolve();
      });
    });
  });
}

app.get('/', (req, res) => {
  res.send('Express dual serial server is running.');
});

app.get('/api/hello', (req, res) => {
  res.json({ message: 'Hello from Express dual serial server' });
});

app.get('/api/serial/list', async (req, res) => {
  try {
    const ports = await SerialPort.list();
    res.json({ ok: true, ports });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

app.get('/api/serial/status', (req, res) => {
  res.json({
    ok: true,
    ports: getAllStatus(),
    rxHistory: PORT_IDS.reduce((acc, portId) => {
      acc[portId] = serialControllers[portId].rxHistory;
      return acc;
    }, {}),
  });
});

app.get('/api/serial/events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  sseClients.add(res);

  res.write('retry: 1000\n\n');
  res.write('event: serial-all-status\n');
  res.write(`data: ${JSON.stringify(getAllStatus())}\n\n`);

  req.on('close', () => {
    sseClients.delete(res);
  });
});

app.post('/api/serial/:portId/open', async (req, res) => {
  try {
    const { portId } = req.params;
    assertPortId(portId);

    const config = validateConfig(req.body);
    ensurePathNotUsedByOtherPort(portId, config.path);

    await closeSerialPort(portId);
    await openSerialPort(portId, config);

    res.json({
      ok: true,
      message: `${serialControllers[portId].title} 已套用設定並開啟`,
      status: getStatus(portId),
    });
  } catch (err) {
    res.status(400).json({ ok: false, message: err.message });
  }
});

app.post('/api/serial/:portId/close', async (req, res) => {
  try {
    const { portId } = req.params;
    assertPortId(portId);

    await closeSerialPort(portId);
    broadcast('serial-status', getStatus(portId));

    res.json({
      ok: true,
      message: `${serialControllers[portId].title} 已關閉`,
      status: getStatus(portId),
    });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

app.post('/api/serial/:portId/crc-preview', (req, res) => {
  try {
    const { portId } = req.params;
    assertPortId(portId);

    const appendCRC = Boolean(req.body.appendCRC);
    const rawFrame = parseHexString(req.body.hex);
    const packed = packModbusRTUFrame(rawFrame, appendCRC);

    res.json({
      ok: true,
      portId,
      appendCRC,
      rawHex: toHexString(packed.raw),
      frameHex: toHexString(packed.frame),
      crc: packed.crc
        ? {
            valueHex: packed.crc.valueHex,
            lowHex: packed.crc.lowHex,
            highHex: packed.crc.highHex,
            bytesHex: packed.crc.bytesHex,
          }
        : null,
    });
  } catch (err) {
    res.status(400).json({ ok: false, message: err.message });
  }
});

app.post('/api/serial/:portId/send', async (req, res) => {
  try {
    const { portId } = req.params;
    const controller = assertPortId(portId);

    const appendCRC = Boolean(req.body.appendCRC);
    const rawFrame = parseHexString(req.body.hex);
    const packed = packModbusRTUFrame(rawFrame, appendCRC);

    await writeSerial(portId, packed.frame);

    const item = {
      portId,
      title: controller.title,
      direction: 'TX',
      hex: toHexString(packed.frame),
      rawHex: toHexString(packed.raw),
      appendCRC,
      crc: packed.crc
        ? {
            valueHex: packed.crc.valueHex,
            lowHex: packed.crc.lowHex,
            highHex: packed.crc.highHex,
            bytesHex: packed.crc.bytesHex,
          }
        : null,
      length: packed.frame.length,
      time: nowText(),
    };

    console.log(`[${item.time}] ${controller.title} TX: ${item.hex}`);
    if (item.crc) {
      console.log(`[${item.time}] ${controller.title} CRC16: ${item.crc.valueHex}, bytes: ${item.crc.bytesHex}`);
    }
    broadcast('serial-tx', item);

    res.json({
      ok: true,
      message: appendCRC
        ? `${controller.title} 資料已送出，後端已自動加入 Modbus RTU CRC16`
        : `${controller.title} 資料已送出，未自動加入 CRC`,
      tx: item,
    });
  } catch (err) {
    res.status(400).json({ ok: false, message: err.message });
  }
});

app.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
});
