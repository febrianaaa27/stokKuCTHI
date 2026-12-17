/* ==========================================================================
   StokKu Shared Thermal Printer Module — RPP02N (58mm / 32 Kolom ESC/POS)
   Supports:
   - System/OS Print Dialog (Windows/Android RPP02N 58mm Driver, exact 48mm printable width)
   - RawBT Android Bridge (Classic Bluetooth SPP for RPP02N via rawbt:base64,...)
   - Web Bluetooth BLE GATT (chunked 20-byte writes for RPP02N BLE batches)
   - Web Serial USB / Virtual COM Port (9600 bps ESC/POS for RPP02N USB/OTG)
   ========================================================================== */

(function (globalScope) {
  "use strict";

  const PRINTER_PROFILES = {
    "RPP02N Portable 58mm (Bluetooth / USB)": {
      id: "rpp02n",
      label: "RPP02N Portable 58mm (Bluetooth / USB)",
      paperWidth: 58,
      cols: 32,
      printWidthMm: 48,
      dotsPerLine: 384,
      dpi: 203,
      bleChunkSize: 20,
      bleChunkDelayMs: 15,
      serialBaudRate: 9600,
      feedLines: 3,
      hasCutter: false,
    },
    "Printer Thermal 80mm (Bluetooth / USB)": {
      id: "thermal-80mm",
      label: "Printer Thermal 80mm (Bluetooth / USB)",
      paperWidth: 80,
      cols: 48,
      printWidthMm: 72,
      dotsPerLine: 576,
      dpi: 203,
      bleChunkSize: 20,
      bleChunkDelayMs: 12,
      serialBaudRate: 9600,
      feedLines: 3,
      hasCutter: true,
    },
    "Xprinter XP-58IIH": {
      id: "xp58",
      label: "Xprinter XP-58IIH",
      paperWidth: 58,
      cols: 32,
      printWidthMm: 48,
      dotsPerLine: 384,
      dpi: 203,
      bleChunkSize: 20,
      bleChunkDelayMs: 15,
      serialBaudRate: 9600,
      feedLines: 3,
      hasCutter: false,
    },
    "EPSON TM-P20II (BT-SPP)": {
      id: "epson-p20ii",
      label: "EPSON TM-P20II (BT-SPP)",
      paperWidth: 58,
      cols: 32,
      printWidthMm: 48,
      dotsPerLine: 384,
      dpi: 203,
      bleChunkSize: 20,
      bleChunkDelayMs: 12,
      serialBaudRate: 9600,
      feedLines: 3,
      hasCutter: false,
    },
    "BellaV ZCS-103 Portable": {
      id: "bellav",
      label: "BellaV ZCS-103 Portable",
      paperWidth: 58,
      cols: 32,
      printWidthMm: 48,
      dotsPerLine: 384,
      dpi: 203,
      bleChunkSize: 20,
      bleChunkDelayMs: 15,
      serialBaudRate: 9600,
      feedLines: 3,
      hasCutter: false,
    },
  };

  // Known BLE GATT service & characteristic UUIDs used by Rongta/EPPOS/Generic RPP02N thermal batches
  const BLE_THERMAL_SERVICES = [
    "000018f0-0000-1000-8000-00805f9b34fb",
    "e7810a71-73ae-499d-8c15-faa9aef0c3f2",
    "49535343-fe7d-4ae5-8fa9-9fafd205e455",
    "0000ff00-0000-1000-8000-00805f9b34fb",
    "0000ae30-0000-1000-8000-00805f9b34fb",
    "0000fee7-0000-1000-8000-00805f9b34fb",
  ];

  const BLE_PREFERRED_WRITE_CHARS = [
    "00002af1-0000-1000-8000-00805f9b34fb",
    "bef8d6c9-9c21-4c9e-b632-bd58c100999f",
    "49535343-8841-43f4-a8d4-ecbe34729bb3",
    "0000ff02-0000-1000-8000-00805f9b34fb",
    "0000ae01-0000-1000-8000-00805f9b34fb",
    "0000fec7-0000-1000-8000-00805f9b34fb",
  ];

  let activeBleDevice = null;
  let activeBleCharacteristic = null;
  let activeSerialPort = null;
  let pairedDeviceHint = null;
  let manualBleDisconnect = false;
  let serialDisconnectBound = false;
  const boundBleDevices = typeof WeakSet !== "undefined" ? new WeakSet() : null;
  const statusListeners = new Set();

  function onHardwareStatusChange(fn) {
    if (typeof fn !== "function") return () => {};
    statusListeners.add(fn);
    return () => statusListeners.delete(fn);
  }

  function emitStatusChange(detail = {}) {
    const snapshot = { ...getHardwareStatus(), ...detail };
    statusListeners.forEach((fn) => {
      try {
        fn(snapshot);
      } catch (_) {}
    });
    if (
      typeof globalScope.dispatchEvent === "function" &&
      typeof CustomEvent === "function"
    ) {
      try {
        globalScope.dispatchEvent(
          new CustomEvent("stokku:printer-status-change", { detail: snapshot }),
        );
      } catch (_) {}
    }
  }

  function attachBleDisconnectHandler(device) {
    if (!device || typeof device.addEventListener !== "function") return;
    if (boundBleDevices && boundBleDevices.has(device)) return;
    if (boundBleDevices) boundBleDevices.add(device);
    device.addEventListener("gattserverdisconnected", () => {
      if (activeBleDevice === device) {
        activeBleCharacteristic = null;
        if (!manualBleDisconnect) {
          emitStatusChange({
            type: "ble_disconnected",
            deviceId: device.id || null,
            deviceName: device.name || null,
          });
        }
      }
    });
  }

  function ensureSerialDisconnectListener() {
    if (
      serialDisconnectBound ||
      typeof navigator === "undefined" ||
      !navigator.serial ||
      typeof navigator.serial.addEventListener !== "function"
    ) {
      return;
    }
    serialDisconnectBound = true;
    navigator.serial.addEventListener("disconnect", (event) => {
      if (activeSerialPort && event?.target === activeSerialPort) {
        activeSerialPort = null;
        emitStatusChange({ type: "serial_disconnected" });
      }
    });
  }

  function isBleDeviceMatch(device, target) {
    if (!device || !target) return false;
    if (target.id && device.id === target.id) return true;
    if (
      target.name &&
      device.name &&
      device.name.toLowerCase() === target.name.toLowerCase()
    )
      return true;
    return false;
  }

  async function withTimeout(promise, timeoutMs = 10000, label = "Operasi") {
    let timer = null;
    try {
      return await Promise.race([
        promise,
        new Promise((_, reject) => {
          timer = setTimeout(
            () =>
              reject(
                new Error(
                  `Waktu ${label} habis (${Math.round(timeoutMs / 1000)} dtk).`,
                ),
              ),
            timeoutMs,
          );
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function connectBleWithTimeout(gatt, timeoutMs = 10000) {
    const connectPromise = gatt.connect();
    connectPromise.catch(() => {});
    return withTimeout(connectPromise, timeoutMs, "koneksi Bluetooth BLE");
  }

  function setPairedDeviceMeta(meta) {
    pairedDeviceHint = meta ? { ...meta } : null;
  }

  function getPairedDeviceMeta() {
    return pairedDeviceHint ? { ...pairedDeviceHint } : null;
  }

  function getProfile(printerName, paperWidth) {
    const base =
      PRINTER_PROFILES[printerName] ||
      PRINTER_PROFILES["RPP02N Portable 58mm (Bluetooth / USB)"];
    if (Number(paperWidth) === 80 && base.paperWidth !== 80) {
      return {
        ...base,
        paperWidth: 80,
        cols: 48,
        printWidthMm: 72,
        dotsPerLine: 576,
      };
    }
    return base;
  }

  function sanitizeAsciiText(text) {
    return String(text || "")
      .replace(/\r\n/g, "\n")
      .replace(/\r/g, "\n")
      .replace(/[^\x0A\x20-\x7E]/g, "?");
  }

  function encodeAsciiBytes(text) {
    const clean = sanitizeAsciiText(text);
    const bytes = new Uint8Array(clean.length);
    for (let i = 0; i < clean.length; i++) {
      bytes[i] = clean.charCodeAt(i) & 0x7f;
    }
    return bytes;
  }

  /**
   * Build ESC/POS binary stream tuned for RPP02N (Font A 12x24 = 32 cols @ 58mm / 48mm print head).
   * Trims trailing blank newlines from preview text and appends exact hardware feed (ESC d N).
   */
  function buildEscPosBytes(receiptText, options = {}) {
    const profile = getProfile(options.printerName, options.paperWidth);
    const feedLines = Math.max(
      1,
      Math.min(8, Number(options.feedLines ?? profile.feedLines) || 3),
    );
    const rawLines = sanitizeAsciiText(receiptText)
      .replace(/\n+$/, "")
      .split("\n");
    const chunks = [];
    // ESC @ (init), ESC t 0 (PC437), ESC M 0 (Font A), ESC 3 24 (line spacing), ESC a 0 (left), ESC E 0 (normal)
    chunks.push(
      new Uint8Array([
        0x1b, 0x40, 0x1b, 0x74, 0x00, 0x1b, 0x4d, 0x00, 0x1b, 0x33, 0x18, 0x1b,
        0x61, 0x00, 0x1b, 0x45, 0x00,
      ]),
    );
    let inBold = false;
    rawLines.forEach((line) => {
      const shouldBold =
        line.includes("TOTAL SETORAN") ||
        line.includes("TOTAL BAYAR") ||
        line.includes("*** SALINAN ***") ||
        line.includes("CV.CLINIC TANAMAN");
      if (shouldBold && !inBold) {
        chunks.push(new Uint8Array([0x1b, 0x45, 0x01]));
        inBold = true;
      } else if (!shouldBold && inBold) {
        chunks.push(new Uint8Array([0x1b, 0x45, 0x00]));
        inBold = false;
      }
      chunks.push(encodeAsciiBytes(line + "\n"));
    });
    if (inBold) chunks.push(new Uint8Array([0x1b, 0x45, 0x00]));

    // ESC d <feedLines>: hardware paper feed clear of manual tear bar
    chunks.push(new Uint8Array([0x1b, 0x64, feedLines]));
    if (profile.hasCutter || options.cutPaper) {
      // GS V 66 0: partial paper cut for cutter-equipped 80mm thermal printers
      chunks.push(new Uint8Array([0x1d, 0x56, 0x42, 0x00]));
    }

    const totalLen = chunks.reduce((s, c) => s + c.length, 0);
    const out = new Uint8Array(totalLen);
    let offset = 0;
    chunks.forEach((c) => {
      out.set(c, offset);
      offset += c.length;
    });
    return out;
  }

  function bytesToBase64(bytes) {
    let bin = "";
    const chunk = 0x4000;
    for (let i = 0; i < bytes.length; i += chunk) {
      const slice = bytes.subarray(i, i + chunk);
      bin += String.fromCharCode.apply(null, slice);
    }
    if (typeof btoa === "function") return btoa(bin);
    if (typeof Buffer !== "undefined")
      return Buffer.from(bytes).toString("base64");
    throw new Error("Encoder Base64 tidak tersedia di lingkungan ini.");
  }

  function buildTestPrintText(options = {}) {
    const cols = Number(options.paperWidth) === 80 ? 48 : 32;
    const eq = "=".repeat(cols);
    const dash = "-".repeat(cols);
    const profile = getProfile(options.printerName, options.paperWidth);
    const center = (txt) => {
      const clean = sanitizeAsciiText(txt).replace(/\n/g, " ").slice(0, cols);
      return (
        " ".repeat(Math.max(0, Math.floor((cols - clean.length) / 2))) + clean
      );
    };
    const ruler = "123456789012345678901234567890123456789012345678".slice(
      0,
      cols,
    );
    const lines = [
      eq,
      center("UJI CETAK THERMAL PRINTER"),
      center(profile.label.slice(0, cols)),
      eq,
      `Kertas : ${cols === 48 ? "80mm (48 kol)" : "58mm (32 kol / RPP02N)"}`.slice(
        0,
        cols,
      ),
      `Lebar  : ${profile.printWidthMm}mm (${profile.dotsPerLine} dots)`.slice(
        0,
        cols,
      ),
      `Mode   : ${options.transportMode || "system_print"}`.slice(0, cols),
      dash,
      center("TES SKALA KOLOM"),
      ruler,
      `Kiri${" ".repeat(Math.max(1, cols - 9))}Kanan`,
      dash,
      center("Jika lurus tidak terpotong,"),
      center("printer siap cetak nota!"),
      eq,
      "",
      "",
      "",
    ];
    return lines.join("\n");
  }

  function waitMs(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function findBleWritableCharacteristic(server) {
    for (const svcUuid of BLE_THERMAL_SERVICES) {
      try {
        const svc = await server.getPrimaryService(svcUuid);
        for (const charUuid of BLE_PREFERRED_WRITE_CHARS) {
          try {
            const ch = await svc.getCharacteristic(charUuid);
            if (
              ch &&
              (ch.properties?.writeWithoutResponse || ch.properties?.write)
            ) {
              return ch;
            }
          } catch (_) {}
        }
        if (typeof svc.getCharacteristics === "function") {
          const chars = await svc.getCharacteristics();
          const writable = chars.find(
            (c) => c.properties?.writeWithoutResponse || c.properties?.write,
          );
          if (writable) return writable;
        }
      } catch (_) {}
    }

    if (typeof server.getPrimaryServices === "function") {
      const services = await server.getPrimaryServices();
      for (const svc of services) {
        try {
          const chars = await svc.getCharacteristics();
          const writable = chars.find(
            (c) => c.properties?.writeWithoutResponse || c.properties?.write,
          );
          if (writable) return writable;
        } catch (_) {}
      }
    }
    return null;
  }

  async function connectBluetoothPrinter(options = {}) {
    if (
      typeof navigator === "undefined" ||
      !navigator.bluetooth ||
      typeof navigator.bluetooth.requestDevice !== "function"
    ) {
      throw new Error(
        "Browser ini belum mendukung Web Bluetooth (BLE). Untuk Bluetooth SPP RPP02N di Android gunakan mode RawBT, atau Cetak Sistem.",
      );
    }
    let device;
    try {
      device = await navigator.bluetooth.requestDevice({
        filters: [
          { namePrefix: "RPP02" },
          { namePrefix: "RPP" },
          { namePrefix: "MTP" },
          { namePrefix: "MPT" },
          { namePrefix: "PT-" },
          { namePrefix: "POS" },
          { namePrefix: "XP-" },
          { namePrefix: "Xprinter" },
          { services: ["000018f0-0000-1000-8000-00805f9b34fb"] },
        ],
        optionalServices: BLE_THERMAL_SERVICES,
      });
    } catch (err) {
      if (
        err &&
        err.name === "NotFoundError" &&
        options.allowAnyDevice !== false
      ) {
        try {
          device = await navigator.bluetooth.requestDevice({
            acceptAllDevices: true,
            optionalServices: BLE_THERMAL_SERVICES,
          });
        } catch (fallbackErr) {
          if (
            fallbackErr?.name === "NotFoundError" &&
            typeof navigator.bluetooth.getAvailability === "function"
          ) {
            try {
              const available = await navigator.bluetooth.getAvailability();
              if (available === false) {
                throw new Error(
                  "Adapter Bluetooth perangkat tidak aktif atau tidak tersedia. Aktifkan Bluetooth terlebih dahulu.",
                );
              }
            } catch (availErr) {
              if (availErr?.message?.includes("Adapter Bluetooth"))
                throw availErr;
            }
          }
          throw fallbackErr;
        }
      } else {
        throw err;
      }
    }

    if (!device || !device.gatt) {
      throw new Error(
        "Perangkat Bluetooth tidak memiliki GATT BLE. Untuk RPP02N SPP Klasik di Android, gunakan mode RawBT.",
      );
    }
    const server = await device.gatt.connect();
    const characteristic = await findBleWritableCharacteristic(server);
    if (!characteristic) {
      try {
        if (device.gatt.connected) device.gatt.disconnect();
      } catch (_) {}
      throw new Error(
        "Characteristic cetak ESC/POS tidak ditemukan pada perangkat Bluetooth ini. Coba mode RawBT (Android) atau Driver Sistem (PC).",
      );
    }
    if (!device.gatt.connected) {
      throw new Error(
        "Koneksi Bluetooth BLE terputus sebelum printer siap. Pastikan printer menyala dan dekat dengan perangkat.",
      );
    }

    activeBleDevice = device;
    activeBleCharacteristic = characteristic;
    attachBleDisconnectHandler(device);
    emitStatusChange({
      type: "ble_connected",
      deviceId: device.id || null,
      deviceName: device.name || "RPP02N BLE",
    });
    return {
      ok: true,
      id: device.id || null,
      name: device.name || "RPP02N BLE",
      transport: "web_bluetooth",
      pairedAt: new Date().toISOString(),
    };
  }

  async function openSerialPortHandle(port, baudRate = 9600) {
    ensureSerialDisconnectListener();
    if (!port.readable && !port.writable) {
      await port.open({ baudRate, dataBits: 8, stopBits: 1, parity: "none" });
    }
    if (!port.writable) {
      throw new Error(
        "Port USB Serial tidak dapat ditulis. Periksa kabel atau driver USB printer.",
      );
    }
    activeSerialPort = port;
    const info = typeof port.getInfo === "function" ? port.getInfo() : {};
    const name = info.usbVendorId
      ? `USB Serial (0x${info.usbVendorId.toString(16)})`
      : "USB COM RPP02N";
    emitStatusChange({
      type: "serial_connected",
      deviceName: name,
      vendorId: info.usbVendorId || null,
      productId: info.usbProductId || null,
      baudRate,
    });
    return {
      ok: true,
      name,
      vendorId: info.usbVendorId || null,
      productId: info.usbProductId || null,
      baudRate,
      transport: "web_serial",
      pairedAt: new Date().toISOString(),
    };
  }

  let activePrintInFlight = false;

  async function ensureBleCharacteristic(options = {}) {
    if (activeBleDevice?.gatt) {
      if (!activeBleDevice.gatt.connected || !activeBleCharacteristic) {
        const wasConnected = Boolean(activeBleDevice.gatt.connected);
        const server = await activeBleDevice.gatt.connect();
        activeBleCharacteristic = await findBleWritableCharacteristic(server);
        if (
          !wasConnected &&
          activeBleCharacteristic &&
          activeBleDevice.gatt.connected
        ) {
          attachBleDisconnectHandler(activeBleDevice);
          emitStatusChange({
            type: "ble_connected",
            deviceId: activeBleDevice.id || null,
            deviceName: activeBleDevice.name || "RPP02N BLE",
          });
        }
      }
      if (activeBleDevice.gatt.connected && activeBleCharacteristic)
        return activeBleCharacteristic;
    }
    await connectBluetoothPrinter(options);
    return activeBleCharacteristic;
  }

  async function writeBleEscPos(bytes, options = {}) {
    const ch = await ensureBleCharacteristic(options);
    const profile = getProfile(options.printerName, options.paperWidth);
    const chunkSize = Math.max(
      20,
      Number(options.chunkSize ?? profile.bleChunkSize) || 20,
    );
    const delayMs = Math.max(
      5,
      Number(options.chunkDelayMs ?? profile.bleChunkDelayMs) || 15,
    );
    const writePromise = (async () => {
      for (let offset = 0; offset < bytes.length; offset += chunkSize) {
        const slice = bytes.subarray(offset, offset + chunkSize);
        if (
          ch.properties?.writeWithoutResponse &&
          typeof ch.writeValueWithoutResponse === "function"
        ) {
          await ch.writeValueWithoutResponse(slice);
        } else if (typeof ch.writeValueWithResponse === "function") {
          await ch.writeValueWithResponse(slice);
        } else {
          await ch.writeValue(slice);
        }
        if (offset + chunkSize < bytes.length) await waitMs(delayMs);
      }
    })();
    await withTimeout(
      writePromise,
      Math.max(10000, bytes.length * 15),
      "cetak Bluetooth BLE",
    );
    return {
      ok: true,
      transport: "web_bluetooth",
      deviceName: activeBleDevice?.name || "RPP02N BLE",
    };
  }

  async function connectSerialPrinter(options = {}) {
    if (
      typeof navigator === "undefined" ||
      !navigator.serial ||
      typeof navigator.serial.requestPort !== "function"
    ) {
      throw new Error(
        "Browser ini belum mendukung Web Serial USB/COM. Gunakan Cetak Sistem (Driver RPP02N) atau RawBT Android.",
      );
    }
    const profile = getProfile(options.printerName);
    const baudRate = Number(options.baudRate || profile.serialBaudRate) || 9600;
    const port = await navigator.serial.requestPort();
    return await openSerialPortHandle(port, baudRate);
  }

  async function autoReconnectPairedPrinter(
    meta = pairedDeviceHint,
    options = {},
  ) {
    const target = meta || pairedDeviceHint;
    if (!target)
      return { ok: false, reason: "no_paired_device", deviceAuthorized: false };

    if (target.transport === "web_bluetooth") {
      if (typeof navigator === "undefined" || !navigator.bluetooth) {
        return { ok: false, reason: "unsupported", deviceAuthorized: false };
      }
      const timeoutMs = Math.max(500, Number(options.timeoutMs) || 5000);
      if (activeBleDevice?.gatt && isBleDeviceMatch(activeBleDevice, target)) {
        if (activeBleDevice.gatt.connected && activeBleCharacteristic) {
          return {
            ok: true,
            reconnected: false,
            deviceAuthorized: true,
            id: activeBleDevice.id || null,
            name: activeBleDevice.name || target.name || "RPP02N BLE",
            transport: "web_bluetooth",
          };
        }
        try {
          const server = activeBleDevice.gatt.connected
            ? activeBleDevice.gatt
            : await connectBleWithTimeout(activeBleDevice.gatt, timeoutMs);
          const ch = await findBleWritableCharacteristic(server);
          if (ch && activeBleDevice.gatt.connected) {
            activeBleCharacteristic = ch;
            attachBleDisconnectHandler(activeBleDevice);
            emitStatusChange({
              type: "ble_connected",
              deviceId: activeBleDevice.id || null,
              deviceName: activeBleDevice.name || target.name || "RPP02N BLE",
            });
            return {
              ok: true,
              reconnected: true,
              deviceAuthorized: true,
              id: activeBleDevice.id || null,
              name: activeBleDevice.name || target.name || "RPP02N BLE",
              transport: "web_bluetooth",
            };
          }
        } catch (_) {}
        return { ok: false, reason: "disconnected", deviceAuthorized: true };
      }

      if (typeof navigator.bluetooth.getDevices !== "function") {
        return {
          ok: false,
          reason: "no_persistent_api",
          deviceAuthorized: false,
        };
      }
      try {
        const devices = await navigator.bluetooth.getDevices();
        const match = (devices || []).find((d) => isBleDeviceMatch(d, target));
        if (!match || !match.gatt) {
          return { ok: false, reason: "not_paired", deviceAuthorized: false };
        }
        activeBleDevice = match;
        attachBleDisconnectHandler(match);
        try {
          const server = match.gatt.connected
            ? match.gatt
            : await connectBleWithTimeout(match.gatt, timeoutMs);
          const ch = await findBleWritableCharacteristic(server);
          if (ch && match.gatt.connected) {
            activeBleCharacteristic = ch;
            emitStatusChange({
              type: "ble_connected",
              deviceId: match.id || null,
              deviceName: match.name || target.name || "RPP02N BLE",
            });
            return {
              ok: true,
              reconnected: true,
              deviceAuthorized: true,
              id: match.id || null,
              name: match.name || target.name || "RPP02N BLE",
              transport: "web_bluetooth",
            };
          }
        } catch (_) {}
        return { ok: false, reason: "disconnected", deviceAuthorized: true };
      } catch (_) {
        return { ok: false, reason: "not_paired", deviceAuthorized: false };
      }
    }

    if (target.transport === "web_serial") {
      if (typeof navigator === "undefined" || !navigator.serial) {
        return { ok: false, reason: "unsupported", deviceAuthorized: false };
      }
      if (activeSerialPort && activeSerialPort.writable) {
        return {
          ok: true,
          reconnected: false,
          deviceAuthorized: true,
          transport: "web_serial",
          name: target.name || "USB COM RPP02N",
        };
      }
      if (typeof navigator.serial.getPorts !== "function") {
        return {
          ok: false,
          reason: "no_persistent_api",
          deviceAuthorized: false,
        };
      }
      try {
        const ports = await navigator.serial.getPorts();
        const match = (ports || []).find((p) => {
          const info = typeof p.getInfo === "function" ? p.getInfo() : {};
          if (target.vendorId) {
            return (
              info.usbVendorId === target.vendorId &&
              (!target.productId || info.usbProductId === target.productId)
            );
          }
          return true;
        });
        if (!match) {
          return { ok: false, reason: "not_paired", deviceAuthorized: false };
        }
        try {
          const res = await openSerialPortHandle(
            match,
            Number(target.baudRate) || 9600,
          );
          return { ...res, reconnected: true, deviceAuthorized: true };
        } catch (_) {
          return { ok: false, reason: "disconnected", deviceAuthorized: true };
        }
      } catch (_) {
        return { ok: false, reason: "not_paired", deviceAuthorized: false };
      }
    }

    return {
      ok: true,
      reconnected: false,
      deviceAuthorized: true,
      transport: target.transport || "system_print",
      name: target.name || "RPP02N",
    };
  }

  async function disconnectPrinter() {
    manualBleDisconnect = true;
    try {
      if (activeBleDevice?.gatt?.connected) {
        activeBleDevice.gatt.disconnect();
      }
    } catch (_) {}
    try {
      if (activeBleDevice && typeof activeBleDevice.forget === "function") {
        await activeBleDevice.forget();
      } else if (
        pairedDeviceHint?.transport === "web_bluetooth" &&
        typeof navigator !== "undefined" &&
        typeof navigator.bluetooth?.getDevices === "function"
      ) {
        const devices = await navigator.bluetooth.getDevices();
        for (const d of devices || []) {
          if (
            isBleDeviceMatch(d, pairedDeviceHint) &&
            typeof d.forget === "function"
          ) {
            await d.forget();
          }
        }
      }
    } catch (_) {}
    activeBleDevice = null;
    activeBleCharacteristic = null;
    manualBleDisconnect = false;
    try {
      if (activeSerialPort && typeof activeSerialPort.close === "function") {
        await activeSerialPort.close();
      }
    } catch (_) {}
    try {
      if (activeSerialPort && typeof activeSerialPort.forget === "function") {
        await activeSerialPort.forget();
      }
    } catch (_) {}
    activeSerialPort = null;
    pairedDeviceHint = null;
    emitStatusChange({ type: "manual_disconnect" });
    return { ok: true };
  }

  async function writeSerialEscPos(bytes, options = {}) {
    if (!activeSerialPort || !activeSerialPort.writable) {
      await connectSerialPrinter(options);
    }
    const writer = activeSerialPort.writable.getWriter();
    try {
      const step = 256;
      for (let i = 0; i < bytes.length; i += step) {
        await writer.write(bytes.subarray(i, i + step));
      }
    } finally {
      writer.releaseLock();
    }
    return { ok: true, transport: "web_serial", deviceName: "USB COM RPP02N" };
  }

  function printViaRawBt(bytes) {
    const b64 = bytesToBase64(bytes);
    const rawbtUri = `rawbt:base64,${b64}`;
    if (
      typeof document !== "undefined" &&
      document.body &&
      typeof document.createElement === "function"
    ) {
      const a = document.createElement("a");
      a.href = rawbtUri;
      a.style.display = "none";
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        try {
          a.remove();
        } catch (_) {}
      }, 150);
    } else if (globalScope.location) {
      globalScope.location.href = rawbtUri;
    }
    return { ok: true, transport: "rawbt", bytes: bytes.length };
  }

  function applyPrintPageStyles(paperWidth) {
    const mm = Number(paperWidth) === 80 ? 80 : 58;
    const printableMm = mm === 80 ? 72 : 48;
    const fontPt = mm === 80 ? 8.8 : 8.5;
    if (
      typeof document === "undefined" ||
      typeof document.getElementById !== "function"
    )
      return;
    if (document.body?.classList) {
      document.body.classList.toggle("print-paper-80", mm === 80);
      document.body.classList.toggle("print-paper-58", mm !== 80);
    }
    let styleEl = document.getElementById("stokkuDynamicPrintPageStyle");
    if (
      !styleEl &&
      document.head &&
      typeof document.createElement === "function"
    ) {
      styleEl = document.createElement("style");
      styleEl.id = "stokkuDynamicPrintPageStyle";
      document.head.appendChild(styleEl);
    }
    if (styleEl) {
      styleEl.textContent = `@media print { @page { size: ${mm}mm auto; margin: 0mm; } html, body { width: ${mm}mm !important; max-width: ${mm}mm !important; margin: 0 !important; padding: 0 !important; } #receiptModal .thermal-paper { width: ${printableMm}mm !important; max-width: ${printableMm}mm !important; padding: 1mm 0 !important; } #receiptModal #modalReceiptPre { font-size: ${fontPt}pt !important; line-height: 1.24 !important; } }`;
    }
  }

  function printViaSystemDialog(paperWidth) {
    applyPrintPageStyles(paperWidth);
    if (typeof globalScope.print === "function") {
      globalScope.print();
    }
    return {
      ok: true,
      transport: "system_print",
      paperWidth: Number(paperWidth) === 80 ? 80 : 58,
    };
  }

  async function printReceipt(receiptText, options = {}) {
    const mode = options.transportMode || "system_print";
    const paperWidth = Number(options.paperWidth) === 80 ? 80 : 58;
    const bytes = buildEscPosBytes(receiptText, options);

    if (mode === "web_bluetooth" || mode === "web_serial") {
      if (activePrintInFlight) {
        throw new Error(
          "Proses cetak nota sebelumnya masih berjalan. Tunggu sebentar.",
        );
      }
      activePrintInFlight = true;
      try {
        if (mode === "web_bluetooth") {
          return await writeBleEscPos(bytes, options);
        }
        return await writeSerialEscPos(bytes, options);
      } finally {
        activePrintInFlight = false;
      }
    }
    if (mode === "rawbt") {
      return printViaRawBt(bytes);
    }
    return printViaSystemDialog(paperWidth);
  }

  function getHardwareStatus() {
    const bleConnected = Boolean(
      activeBleDevice?.gatt?.connected && activeBleCharacteristic,
    );
    const serialConnected = Boolean(
      activeSerialPort && activeSerialPort.writable,
    );
    return {
      bleSupported:
        typeof navigator !== "undefined" && Boolean(navigator.bluetooth),
      serialSupported:
        typeof navigator !== "undefined" && Boolean(navigator.serial),
      bleConnected,
      bleHasHandle: Boolean(activeBleDevice),
      bleId: activeBleDevice?.id || null,
      bleName: activeBleDevice?.name || null,
      serialConnected,
    };
  }

  const api = {
    PRINTER_PROFILES,
    getProfile,
    sanitizeAsciiText,
    buildEscPosBytes,
    bytesToBase64,
    buildTestPrintText,
    connectBluetoothPrinter,
    connectSerialPrinter,
    autoReconnectPairedPrinter,
    disconnectPrinter,
    setPairedDeviceMeta,
    getPairedDeviceMeta,
    onHardwareStatusChange,
    printViaRawBt,
    applyPrintPageStyles,
    printViaSystemDialog,
    printReceipt,
    getHardwareStatus,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  globalScope.StokkuThermalPrinter = api;
})(typeof window !== "undefined" ? window : globalThis);
