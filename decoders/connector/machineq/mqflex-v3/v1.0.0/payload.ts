/* MQflex V3 (4s / 9s) Payload Parser
 *
 * Decodes the MachineQ Payload Standard (MQPS) used by the MQflex multi-sensor
 * devices. Refer to the MQflex V3 User Manual (2024-10-10) for full protocol
 * details.
 *
 * Model support:
 *  - MQflex 4s and 9s: temperature, humidity, water leak, push button
 *  - MQflex 9s only:   barometric pressure, motion, door/window (reed switch),
 *                      accelerometer (firmware 1.2.1+)
 *
 * Expected input variables (produced by the lorawan-machineq network decoder):
 *  - "payload" : hex string of FRMPayload
 *  - "FPort"   : LoRaWAN FPort (string)
 */

const keep_vars: string[] = [];

const SW_RESET_REASONS: Record<number, string> = {
  0: "Unknown",
  1: "Stack Overflow",
  2: "Radio Busy",
  3: "Hard Fault",
  4: "Assert Error",
  5: "CLI Command",
  6: "Factory Reset",
  7: "Downlink Command",
  8: "Reserved",
  9: "App Error",
  10: "LoRa IRQ",
  11: "FUOTA",
  12: "Uplink Timeout",
  13: "Downlink Timeout",
  14: "FDS Write Failure",
  15: "Brown Out Mode",
  16: "De-Passivation",
  17: "Confirmed Retransmission Error",
};

const HW_RESET_REASON_BITS: string[] = [
  "Reset Pin", "Watchdog", "Soft Reset", "CPU Lock-up",
  "DETECT signal (GPIO)", "ANADETECT signal (LPCOMP)",
  "Debug interface", "NFC field detected",
];

const JOIN_REASONS: Record<number, string> = {
  0: "Initial Boot join",
  1: "Unexpected join restart",
  2: "Rejoin (Confirmed ADR fail)",
  3: "Rejoin (Unconfirmed ADR fail)",
  4: "Rejoin (no join request in last 6 hours)",
};

interface ConfigParam {
  name: string;
  size: number;
  scale: number;
  unit: string;
}

const CONFIG_PARAMS: Record<number, ConfigParam> = {
  0x01: { name: "reporting_period", size: 2, scale: 2, unit: "s" },
  0x02: { name: "sensor_sample_period", size: 2, scale: 2, unit: "s" },
  0x03: { name: "temperature_report_delta", size: 1, scale: 0.1, unit: "C" },
  0x04: { name: "humidity_report_delta", size: 1, scale: 0.5, unit: "%" },
  0x05: { name: "enable_sensor_bitmask", size: 2, scale: 1, unit: "" },
  0x06: { name: "sampling_configuration", size: 1, scale: 1, unit: "" },
  0x07: { name: "movement_threshold", size: 2, scale: 1, unit: "mg" },
  0x08: { name: "water_leak_config", size: 1, scale: 1, unit: "" },
  0x09: { name: "pressure_report_delta", size: 1, scale: 1, unit: "hPa" },
  0x0A: { name: "confirmed_message_bitmask", size: 1, scale: 1, unit: "" },
  0x0B: { name: "advertising_interval", size: 2, scale: 625, unit: "us" },
  0x0C: { name: "external_sensor", size: 1, scale: 1, unit: "" },
  0x0D: { name: "data_caching", size: 1, scale: 1, unit: "" },
  0x0E: { name: "rtd_delta", size: 1, scale: 0.1, unit: "C" },
};

const DEVICE_CODES: Record<number, string> = {
  0x0F: "MQflex",
};

function toTagoFormat(object_item: Record<string, any>, serie: string): Data[] {
  return Object.entries(object_item).map(([key, item]) =>
    item !== null && typeof item === "object" && !Array.isArray(item)
      ? { variable: key, value: item.value, unit: item.unit, serie }
      : { variable: key, value: item, serie }
  );
}

function parseBinaryByte(byte: number): Record<string, string> {
  const out: Record<string, string> = {};
  // motion and door/window: 9s only; button and water leak: 4s and 9s
  if (byte & 0x80) out.motion = (byte & 0x40) ? "detected" : "none";
  if (byte & 0x20) out.button = (byte & 0x10) ? "pressed" : "released";
  if (byte & 0x08) out.water_leak = (byte & 0x04) ? "leak" : "dry";
  if (byte & 0x02) out.door_window = (byte & 0x01) ? "open" : "closed";
  return out;
}

function parseSensorReading(fport: number, bytes: Buffer): Record<string, any> {
  const out: Record<string, any> = {};
  const errors: string[] = [];
  if (sensorReadingSize(fport) > bytes.length) return { error: ["truncated payload"] };
  let i = 0;

  if (fport & 0x01) {
    const raw = bytes.readInt16BE(i);
    if (raw === -0x8000) errors.push("temperature reading");
    else out.temperature = { value: Number((raw * 0.1).toFixed(1)), unit: "C" };
    i += 2;
  }
  if (fport & 0x02) {
    const raw = bytes[i];
    if (raw === 0xFF) errors.push("humidity reading");
    else out.humidity = { value: Number((raw * 0.5).toFixed(1)), unit: "%" };
    i += 1;
  }
  if (fport & 0x04) {
    Object.assign(out, parseBinaryByte(bytes[i]));
    i += 1;
  }
  if (fport & 0x08) {
    // Barometric pressure: 9s only
    const raw = bytes.readUInt16BE(i);
    if (raw < 3000 || raw > 12500) errors.push("pressure reading");
    else out.pressure = { value: Number((raw * 0.1).toFixed(1)), unit: "hPa" };
    i += 2;
  }
  if (fport & 0x10) {
    // External sensor (e.g. RTD probe via Connect Bracket)
    const id = bytes[i];
    const raw = bytes.readInt16BE(i + 1);
    out.external_sensor_id = id;
    if (id === 0x01) {
      if (raw === -0x8000) errors.push("external temperature reading");
      else out.external_temperature = { value: Number((raw * 0.1).toFixed(1)), unit: "C" };
    } else {
      out.external_sensor_value = raw;
    }
    i += 3;
  }
  if (fport & 0x20) {
    // Accelerometer (MQflex 9s only, requires firmware 1.2.1+): 1 leading byte (not exposed by the vendor decoder) + X/Y/Z int16 in mg.
    // Layout confirmed against vendor-decoded FPort 47 uplink (00e69eab27b601ffe401b30396 -> X -28, Y 435, Z 918 mg).
    out.accelerometer_x = { value: bytes.readInt16BE(i + 1), unit: "mg" };
    out.accelerometer_y = { value: bytes.readInt16BE(i + 3), unit: "mg" };
    out.accelerometer_z = { value: bytes.readInt16BE(i + 5), unit: "mg" };
    i += 7;
  }
  if (errors.length) out.error = errors;
  return out;
}

function parseConfig(bytes: Buffer): Record<string, any> {
  const out: Record<string, any> = {};
  let i = 0;
  while (i < bytes.length) {
    const id = bytes[i];
    const def = CONFIG_PARAMS[id];
    if (!def) {
      out.config_parse_error = `unknown parameter 0x${id.toString(16)}`;
      break;
    }
    i += 1;
    if (i + def.size > bytes.length) {
      out.config_parse_error = `truncated value for ${def.name}`;
      break;
    }
    const raw = bytes.readUIntBE(i, def.size);
    i += def.size;
    const value = def.scale === 1 ? raw : Number((raw * def.scale).toFixed(3));
    out[def.name] = def.unit ? { value, unit: def.unit } : value;
  }
  return out;
}

function parseResetReason(bytes: Buffer): Record<string, any> {
  if (bytes.length < 2) return { error: ["truncated reset reason"] };
  const hw = bytes[0];
  const sw = bytes[1];
  const causes: string[] = [];
  for (let b = 0; b < 8; b += 1) {
    if (hw & (1 << b)) causes.push(HW_RESET_REASON_BITS[b]);
  }
  return {
    hw_reset_reason: causes.length ? causes.join(", ") : "none",
    sw_reset_reason: SW_RESET_REASONS[sw] || `Unknown (${sw})`,
  };
}

function parseJoinReason(bytes: Buffer): Record<string, any> {
  if (bytes.length < 4) return { error: ["truncated join reason"] };
  const joinCount = bytes[1];
  const otherInfo = bytes[2];
  const reason = bytes[3];
  return {
    join_count: joinCount,
    join_triggered_by_button: !!(otherInfo & 0x02),
    join_error: !!(otherInfo & 0x01),
    join_reason: JOIN_REASONS[reason] || `Unknown (${reason})`,
  };
}

function parseDeviceVersion(bytes: Buffer): Record<string, any> {
  if (bytes.length < 9) return { error: ["truncated device version"] };
  const fwMajor = bytes[1];
  const fwMinor = bytes[2];
  const fwPatch = bytes[3];
  const bootloader = bytes[5];
  const boardModule = bytes[6];
  const sku = bytes[7];
  const deviceCode = bytes[8];
  return {
    firmware_version: `${fwMajor}.${fwMinor}.${fwPatch}`,
    bootloader_minor_version: bootloader,
    board_version: (boardModule >> 2) & 0x03,
    module_version: boardModule & 0x03,
    sku_code: `0x${sku.toString(16).padStart(2, "0")}`,
    device_code: DEVICE_CODES[deviceCode] || `0x${deviceCode.toString(16).padStart(2, "0")}`,
  };
}

function sensorReadingSize(fport: number): number {
  let size = 0;
  if (fport & 0x01) size += 2;
  if (fport & 0x02) size += 1;
  if (fport & 0x04) size += 1;
  if (fport & 0x08) size += 2;
  if (fport & 0x10) size += 3;
  if (fport & 0x20) size += 7;
  return size;
}

function parseDataCache(bytes: Buffer): Record<string, any> {
  if (bytes.length < 1) return { error: ["truncated data cache"] };
  const opcode = bytes[0];
  if (opcode === 0x00 && bytes.length >= 3) {
    const raw = bytes.readUInt16BE(1);
    const count = raw === 0xFFFF ? -1 : raw;
    return { cache_record_count: count };
  }
  if (opcode === 0x01) {
    const records: Record<string, any>[] = [];
    let i = 1;
    while (i + 5 < bytes.length) {
      const recFport = bytes[i];
      const timestamp = bytes.readUInt32BE(i + 1);
      i += 5;
      const sensorBytesNeeded = sensorReadingSize(recFport);
      if (i + sensorBytesNeeded > bytes.length) break;
      const payloadSlice = bytes.subarray(i, i + sensorBytesNeeded);
      i += sensorBytesNeeded;
      const reading = parseSensorReading(recFport, payloadSlice);
      records.push({ fport: recFport, timestamp, ...reading });
    }
    return { cache_records: JSON.stringify(records) };
  }
  return { error: [`unknown data cache opcode 0x${opcode.toString(16)}`] };
}

function parseCalibration(bytes: Buffer): Record<string, any> {
  if (bytes.length < 1) return { error: ["truncated calibration"] };
  const descriptor = bytes[0];
  const sensorType = descriptor & 0x0F;
  const pointFlags = (descriptor >> 4) & 0x0F;
  const points: { measured: number; corrected: number }[] = [];
  let i = 1;
  for (let p = 0; p < 4; p += 1) {
    if (!(pointFlags & (1 << p))) continue;
    if (i + 8 > bytes.length) break;
    points.push({
      measured: Number((bytes.readInt32BE(i) * 0.1).toFixed(1)),
      corrected: Number((bytes.readInt32BE(i + 4) * 0.1).toFixed(1)),
    });
    i += 8;
  }
  return {
    calibration_sensor_type: sensorType,
    calibration_points: JSON.stringify(points),
  };
}

function decode(fport: number, hex: string): Record<string, any> {
  const bytes = Buffer.from(hex.replace(/[^0-9a-fA-F]/g, ""), "hex");
  if (!bytes.length) return {};
  if (fport >= 1 && fport <= 63) return parseSensorReading(fport, bytes);
  if (fport === 203) return parseDeviceVersion(bytes);
  if (fport === 217) return parseJoinReason(bytes);
  if (fport === 218) return parseCalibration(bytes);
  if (fport === 219) return parseDataCache(bytes);
  if (fport === 220) return parseResetReason(bytes);
  if (fport === 221) return parseConfig(bytes);
  return {};
}

// --- Entry point ---
const port_var = payload.find((x) => ["FPort", "fport", "fPort", "port"].includes(x.variable));
const payload_var = payload.find((x) => ["payload", "payload_raw", "payload_hex", "data"].includes(x.variable));

if (payload_var && port_var) {
  try {
    const fport = Number(port_var.value);
    const hex = String(payload_var.value || "");
    const serie = payload_var.serie || String(new Date().getTime());

    const decoded = decode(fport, hex);
    if (decoded && Object.keys(decoded).length) {
      const decoded_vars = toTagoFormat(decoded, serie);
      payload = keep_vars.length ? decoded_vars.filter((d) => keep_vars.includes(d.variable)) : decoded_vars;
    }
  } catch (e) {
    payload = [{ variable: "parse_error", value: e instanceof Error ? e.message : String(e) }];
  }
}
