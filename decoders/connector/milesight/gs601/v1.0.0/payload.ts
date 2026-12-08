/* eslint-disable no-bitwise */

/**
 * Milesight GS601 - TagoIO Decoder
 * LoRaWAN® Vape & Smoke Detector with Air Quality Sensing
 *
 * Based on official Milesight decoder
 * @product GS601
 */

// Only include these variables in output (empty array = keep all)
const keep_vars: string[] = [];

const RAW_VALUE = 0x00;

interface Cursor {
  i: number;
}

function getValue(map: Record<number | string, string>, key: number | string): string {
  if (RAW_VALUE) return String(key);
  return map[key] ?? "unknown";
}

function readBytes(bytes: Buffer, cur: Cursor, len: number): Buffer {
  const out = bytes.subarray(cur.i, cur.i + len);
  cur.i += len;
  return out;
}

function readUInt8(bytes: Buffer, cur: Cursor): number {
  return bytes[cur.i++] & 0xff;
}

function readInt8(bytes: Buffer, cur: Cursor): number {
  const ref = readUInt8(bytes, cur);
  return ref > 0x7f ? ref - 0x100 : ref;
}

function readUInt16LE(bytes: Buffer, cur: Cursor): number {
  const value = (bytes[cur.i + 1] << 8) + bytes[cur.i];
  cur.i += 2;
  return value & 0xffff;
}

function readInt16LE(bytes: Buffer, cur: Cursor): number {
  const ref = readUInt16LE(bytes, cur);
  return ref > 0x7fff ? ref - 0x10000 : ref;
}

function readUInt32LE(bytes: Buffer, cur: Cursor): number {
  const value =
    (bytes[cur.i + 3] << 24) + (bytes[cur.i + 2] << 16) + (bytes[cur.i + 1] << 8) + bytes[cur.i];
  cur.i += 4;
  return (value & 0xffffffff) >>> 0;
}

function readFloatLE(bytes: Buffer, cur: Cursor): number {
  const b = readBytes(bytes, cur, 4);
  const bits = (b[3] << 24) | (b[2] << 16) | (b[1] << 8) | b[0];
  const sign = bits >>> 31 === 0 ? 1.0 : -1.0;
  const e = (bits >>> 23) & 0xff;
  const m = e === 0 ? (bits & 0x7fffff) << 1 : (bits & 0x7fffff) | 0x800000;
  return sign * m * Math.pow(2, e - 150);
}

function readHexString(bytes: Buffer, cur: Cursor, len: number): string {
  const b = readBytes(bytes, cur, len);
  const temp: string[] = [];
  for (let idx = 0; idx < b.length; idx++) {
    temp.push(("0" + (b[idx] & 0xff).toString(16)).slice(-2));
  }
  return temp.join("");
}

function extractBits(byte: number, startBit: number, endBit: number): number {
  const width = endBit - startBit;
  const mask = (1 << width) - 1;
  return (byte >>> startBit) & mask;
}

function readProtocolVersion(bytes: Buffer, cur: Cursor): string {
  const b = readBytes(bytes, cur, 2);
  return `v${b[0] & 0xff}.${b[1] & 0xff}`;
}

function readHardwareVersion(bytes: Buffer, cur: Cursor): string {
  const b = readBytes(bytes, cur, 2);
  return `v${b[0] & 0xff}.${b[1] & 0xff}`;
}

function readFirmwareVersion(bytes: Buffer, cur: Cursor): string {
  const b = readBytes(bytes, cur, 6);
  const major = b[0] & 0xff;
  const minor = b[1] & 0xff;
  const release = b[2] & 0xff;
  const alpha = b[3] & 0xff;
  const unit_test = b[4] & 0xff;
  const test = b[5] & 0xff;

  let version = `v${major}.${minor}`;
  if (release !== 0) version += `-r${release}`;
  if (alpha !== 0) version += `-a${alpha}`;
  if (unit_test !== 0) version += `-u${unit_test}`;
  if (test !== 0) version += `-t${test}`;
  return version;
}

// Friendly status maps
function readEnableStatus(status: number): string {
  return getValue({ 0: "disable", 1: "enable" }, status);
}

function readDeviceStatus(status: number): string {
  return getValue({ 0: "off", 1: "on" }, status);
}

function readLoRaWANClass(type: number): string {
  return getValue({ 0: "Class A", 1: "Class B", 2: "Class C", 3: "Class CtoB" }, type);
}

function readTemperatureUnit(unit: number): string {
  return getValue({ 0: "celsius", 1: "fahrenheit" }, unit);
}

function readTamperStatus(status: number): string {
  return getValue({ 0: "normal", 1: "triggered" }, status);
}

function readBuzzerStatus(status: number): string {
  return getValue({ 0: "off", 1: "on" }, status);
}

function readOccupancyStatus(status: number): string {
  return getValue({ 0: "vacant", 1: "occupied" }, status);
}

function readThresholdCondition(condition: number): string {
  return getValue(
    { 0: "disable", 1: "below", 2: "over", 3: "within", 4: "below_or_over" },
    condition
  );
}

interface DecodedData {
  [key: string]: unknown;
}

// Generic value-bearing alarm (Byte1 = type, optional value for threshold alarm/dismiss)
const BASE_ALARM_EVENTS: Record<number, string> = {
  0x00: "collecting_failed",
  0x01: "under_range",
  0x02: "over_range",
  0x10: "threshold_alarm_dismiss",
  0x11: "threshold_alarm",
};

function readValueAlarm(
  bytes: Buffer,
  cur: Cursor,
  readValue: (b: Buffer, c: Cursor) => number,
  extraEvents: Record<number, string>
): { type: number; event: string; value?: number } {
  const type = readUInt8(bytes, cur);
  const events = { ...BASE_ALARM_EVENTS, ...extraEvents };
  const result: { type: number; event: string; value?: number } = {
    type,
    event: getValue(events, type),
  };
  if (type === 0x10 || type === 0x11) {
    result.value = readValue(bytes, cur);
  }
  return result;
}

function milesightDeviceDecode(bytes: Buffer): DecodedData {
  const decoded: DecodedData = {};
  const cur: Cursor = { i: 0 };

  while (cur.i < bytes.length) {
    const command_id = bytes[cur.i++];

    switch (command_id) {
      // ---------- Basic Information ----------
      case 0xdf: // TSL version
        decoded.tsl_version = readProtocolVersion(bytes, cur);
        break;
      case 0xee: // Device request (sent after reset)
        decoded.device_request = "yes";
        break;
      case 0xdb: // Product serial number
        decoded.product_sn = readHexString(bytes, cur, 8);
        break;
      case 0xda: // Device version (hardware 2B + firmware 6B)
        decoded.hardware_version = readHardwareVersion(bytes, cur);
        decoded.firmware_version = readFirmwareVersion(bytes, cur);
        break;
      case 0xd9: // OEM ID
        decoded.oem_id = readHexString(bytes, cur, 2);
        break;
      case 0xc8: // Device status
        decoded.device_status = readDeviceStatus(readUInt8(bytes, cur));
        break;
      case 0xcf: {
        // LoRaWAN configuration settings
        const sub = readUInt8(bytes, cur);
        if (sub === 0x00) {
          decoded.lorawan_class = readLoRaWANClass(readUInt8(bytes, cur));
        }
        break;
      }
      case 0xc9: // Random key (config)
        decoded.random_key = readEnableStatus(readUInt8(bytes, cur));
        break;

      // ---------- Periodic Report ----------
      case 0x00: // Battery
        decoded.battery = readUInt8(bytes, cur);
        break;
      case 0x01: // Vaping index
        decoded.vaping_index = readUInt8(bytes, cur);
        break;
      case 0x03: // PM1.0
        decoded.pm1_0 = readUInt16LE(bytes, cur);
        break;
      case 0x05: // PM2.5
        decoded.pm2_5 = readUInt16LE(bytes, cur);
        break;
      case 0x07: // PM10
        decoded.pm10 = readUInt16LE(bytes, cur);
        break;
      case 0x09: // Temperature
        decoded.temperature = readInt16LE(bytes, cur) / 10;
        break;
      case 0x0b: // Humidity
        decoded.humidity = readUInt16LE(bytes, cur) / 10;
        break;
      case 0x0d: // TVOC
        decoded.tvoc = readUInt16LE(bytes, cur);
        break;
      case 0x0f: // Tampering status
        decoded.tamper_status = readTamperStatus(readUInt8(bytes, cur));
        break;
      case 0x11: // Buzzer
        decoded.buzzer = readBuzzerStatus(readUInt8(bytes, cur));
        break;
      case 0x12: // Occupancy
        decoded.occupancy_status = readOccupancyStatus(readUInt8(bytes, cur));
        break;

      // ---------- Alarm Report ----------
      case 0x02: {
        // Vaping index alarm
        const alarm = readValueAlarm(bytes, cur, readUInt8, {
          0x20: "interference_alarm_dismiss",
          0x21: "interference_alarm",
        });
        decoded.vaping_index_alarm = alarm.event;
        if (alarm.value !== undefined) decoded.vaping_index = alarm.value;
        break;
      }
      case 0x04: {
        // PM1.0 alarm
        const alarm = readValueAlarm(bytes, cur, readUInt16LE, {});
        decoded.pm1_0_alarm = alarm.event;
        if (alarm.value !== undefined) decoded.pm1_0 = alarm.value;
        break;
      }
      case 0x06: {
        // PM2.5 alarm
        const alarm = readValueAlarm(bytes, cur, readUInt16LE, {});
        decoded.pm2_5_alarm = alarm.event;
        if (alarm.value !== undefined) decoded.pm2_5 = alarm.value;
        break;
      }
      case 0x08: {
        // PM10 alarm
        const alarm = readValueAlarm(bytes, cur, readUInt16LE, {});
        decoded.pm10_alarm = alarm.event;
        if (alarm.value !== undefined) decoded.pm10 = alarm.value;
        break;
      }
      case 0x0a: {
        // Temperature alarm
        const alarm = readValueAlarm(bytes, cur, (b, c) => readInt16LE(b, c) / 10, {
          0x20: "burning_alarm_dismiss",
          0x21: "burning_alarm",
        });
        decoded.temperature_alarm = alarm.event;
        if (alarm.value !== undefined) decoded.temperature = alarm.value;
        break;
      }
      case 0x0c: {
        // Humidity alarm (only collecting/under/over-range, 1 byte)
        const type = readUInt8(bytes, cur);
        decoded.humidity_alarm = getValue(BASE_ALARM_EVENTS, type);
        break;
      }
      case 0x0e: {
        // TVOC alarm
        const alarm = readValueAlarm(bytes, cur, readUInt16LE, {});
        decoded.tvoc_alarm = alarm.event;
        if (alarm.value !== undefined) decoded.tvoc = alarm.value;
        break;
      }
      case 0x10: {
        // Tampering alarm
        const type = readUInt8(bytes, cur);
        decoded.tamper_status_alarm = getValue({ 0x20: "alarm_dismiss", 0x21: "alarm" }, type);
        break;
      }

      // ---------- TVOC Raw Data ----------
      case 0x20:
        decoded.tvoc_raw_rmox_0 = readFloatLE(bytes, cur);
        decoded.tvoc_raw_rmox_1 = readFloatLE(bytes, cur);
        break;
      case 0x21:
        decoded.tvoc_raw_rmox_2 = readFloatLE(bytes, cur);
        decoded.tvoc_raw_rmox_3 = readFloatLE(bytes, cur);
        break;
      case 0x22:
        decoded.tvoc_raw_rmox_4 = readFloatLE(bytes, cur);
        decoded.tvoc_raw_rmox_5 = readFloatLE(bytes, cur);
        break;
      case 0x23:
        decoded.tvoc_raw_rmox_6 = readFloatLE(bytes, cur);
        decoded.tvoc_raw_rmox_7 = readFloatLE(bytes, cur);
        break;
      case 0x24:
        decoded.tvoc_raw_rmox_8 = readFloatLE(bytes, cur);
        decoded.tvoc_raw_rmox_9 = readFloatLE(bytes, cur);
        break;
      case 0x25:
        decoded.tvoc_raw_rmox_10 = readFloatLE(bytes, cur);
        decoded.tvoc_raw_rmox_11 = readFloatLE(bytes, cur);
        break;
      case 0x26:
        decoded.tvoc_raw_rmox_12 = readFloatLE(bytes, cur);
        decoded.tvoc_raw_zmod4510_rmox_3 = readFloatLE(bytes, cur);
        break;
      case 0x27:
        decoded.tvoc_raw_log_rcda = readFloatLE(bytes, cur);
        decoded.tvoc_raw_rhtr = readFloatLE(bytes, cur);
        break;
      case 0x28:
        decoded.tvoc_raw_temperature = readFloatLE(bytes, cur);
        decoded.tvoc_raw_iaq = readFloatLE(bytes, cur);
        break;
      case 0x29:
        decoded.tvoc_raw_tvoc = readFloatLE(bytes, cur);
        decoded.tvoc_raw_etoh = readFloatLE(bytes, cur);
        break;
      case 0x2a:
        decoded.tvoc_raw_eco2 = readFloatLE(bytes, cur);
        decoded.tvoc_raw_rel_iaq = readFloatLE(bytes, cur);
        break;
      case 0x2b:
        decoded.pm_sensor_working_time = readUInt32LE(bytes, cur);
        break;

      // ---------- Configuration / Downlink echoes ----------
      case 0x60: {
        // Reporting interval
        const unit = readUInt8(bytes, cur);
        const interval = readUInt16LE(bytes, cur);
        decoded.reporting_interval = interval;
        decoded.reporting_interval_unit = unit === 0x00 ? "second" : "minute";
        break;
      }
      case 0x61: // Temperature unit
        decoded.temperature_unit = readTemperatureUnit(readUInt8(bytes, cur));
        break;
      case 0x62: // LED indicator
        decoded.led_status = readEnableStatus(readUInt8(bytes, cur));
        break;
      case 0x63: // Buzzer enable
        decoded.buzzer_enable = readEnableStatus(readUInt8(bytes, cur));
        break;
      case 0x64: {
        // Buzzer hibernate period
        const idx = readUInt8(bytes, cur);
        const enable = readEnableStatus(readUInt8(bytes, cur));
        const start_time = readUInt16LE(bytes, cur);
        const end_time = readUInt16LE(bytes, cur);
        decoded[`buzzer_sleep_${idx}_enable`] = enable;
        decoded[`buzzer_sleep_${idx}_start_time`] = start_time;
        decoded[`buzzer_sleep_${idx}_end_time`] = end_time;
        break;
      }
      case 0x65: // Buzzer button stop enable
        decoded.buzzer_button_stop_enable = readEnableStatus(readUInt8(bytes, cur));
        break;
      case 0x66: // Mute buzzer time
        decoded.buzzer_silent_time = readUInt16LE(bytes, cur);
        break;
      case 0x67: // Tampering alarm enable
        decoded.tamper_alarm_enable = readEnableStatus(readUInt8(bytes, cur));
        break;
      case 0x68: // TVOC raw reporting enable
        decoded.tvoc_raw_reporting_enable = readEnableStatus(readUInt8(bytes, cur));
        break;
      case 0x69: // Temperature threshold
        decoded.temperature_alarm_settings_enable = readEnableStatus(readUInt8(bytes, cur));
        decoded.temperature_alarm_settings_condition = readThresholdCondition(readUInt8(bytes, cur));
        decoded.temperature_alarm_settings_min = readInt16LE(bytes, cur) / 10;
        decoded.temperature_alarm_settings_max = readInt16LE(bytes, cur) / 10;
        break;
      case 0x6a: // PM1.0 threshold
        decoded.pm1_0_alarm_settings_enable = readEnableStatus(readUInt8(bytes, cur));
        decoded.pm1_0_alarm_settings_condition = readThresholdCondition(readUInt8(bytes, cur));
        decoded.pm1_0_alarm_settings_min = readInt16LE(bytes, cur);
        decoded.pm1_0_alarm_settings_max = readInt16LE(bytes, cur);
        break;
      case 0x6b: // PM2.5 threshold
        decoded.pm2_5_alarm_settings_enable = readEnableStatus(readUInt8(bytes, cur));
        decoded.pm2_5_alarm_settings_condition = readThresholdCondition(readUInt8(bytes, cur));
        decoded.pm2_5_alarm_settings_min = readInt16LE(bytes, cur);
        decoded.pm2_5_alarm_settings_max = readInt16LE(bytes, cur);
        break;
      case 0x6c: // PM10 threshold
        decoded.pm10_alarm_settings_enable = readEnableStatus(readUInt8(bytes, cur));
        decoded.pm10_alarm_settings_condition = readThresholdCondition(readUInt8(bytes, cur));
        decoded.pm10_alarm_settings_min = readInt16LE(bytes, cur);
        decoded.pm10_alarm_settings_max = readInt16LE(bytes, cur);
        break;
      case 0x6d: // TVOC threshold
        decoded.tvoc_alarm_settings_enable = readEnableStatus(readUInt8(bytes, cur));
        decoded.tvoc_alarm_settings_condition = readThresholdCondition(readUInt8(bytes, cur));
        decoded.tvoc_alarm_settings_min = readInt16LE(bytes, cur);
        decoded.tvoc_alarm_settings_max = readInt16LE(bytes, cur);
        break;
      case 0x6e: // Vaping index threshold
        decoded.vaping_index_alarm_settings_enable = readEnableStatus(readUInt8(bytes, cur));
        decoded.vaping_index_alarm_settings_condition = readThresholdCondition(readUInt8(bytes, cur));
        decoded.vaping_index_alarm_settings_min = readUInt8(bytes, cur);
        decoded.vaping_index_alarm_settings_max = readUInt8(bytes, cur);
        break;
      case 0x6f: // Alarm reporting times
        decoded.alarm_reporting_times = readUInt16LE(bytes, cur);
        break;
      case 0x70: // Alarm dismiss report enable
        decoded.alarm_deactivation_enable = readEnableStatus(readUInt8(bytes, cur));
        break;
      case 0x71: // Temperature calibration
        decoded.temperature_calibration_enable = readEnableStatus(readUInt8(bytes, cur));
        decoded.temperature_calibration_value = readInt16LE(bytes, cur) / 10;
        break;
      case 0x72: // Humidity calibration
        decoded.humidity_calibration_enable = readEnableStatus(readUInt8(bytes, cur));
        decoded.humidity_calibration_value = readInt16LE(bytes, cur) / 10;
        break;
      case 0x73: // PM1.0 calibration
        decoded.pm1_0_calibration_enable = readEnableStatus(readUInt8(bytes, cur));
        decoded.pm1_0_calibration_value = readInt16LE(bytes, cur);
        break;
      case 0x74: // PM2.5 calibration
        decoded.pm2_5_calibration_enable = readEnableStatus(readUInt8(bytes, cur));
        decoded.pm2_5_calibration_value = readInt16LE(bytes, cur);
        break;
      case 0x75: // PM10 calibration
        decoded.pm10_calibration_enable = readEnableStatus(readUInt8(bytes, cur));
        decoded.pm10_calibration_value = readInt16LE(bytes, cur);
        break;
      case 0x76: // TVOC calibration
        decoded.tvoc_calibration_enable = readEnableStatus(readUInt8(bytes, cur));
        decoded.tvoc_calibration_value = readInt16LE(bytes, cur);
        break;
      case 0x77: // Vaping index calibration
        decoded.vaping_index_calibration_enable = readEnableStatus(readUInt8(bytes, cur));
        decoded.vaping_index_calibration_value = readInt8(bytes, cur);
        break;
      case 0xc7: // UTC time zone
        decoded.time_zone = readInt16LE(bytes, cur);
        break;
      case 0xc6: {
        // Daylight saving time
        decoded.dst_enable = readEnableStatus(readUInt8(bytes, cur));
        decoded.dst_offset = readUInt8(bytes, cur);
        decoded.dst_start_month = readUInt8(bytes, cur);
        const startBits = readUInt8(bytes, cur);
        decoded.dst_start_week_num = extractBits(startBits, 4, 8);
        decoded.dst_start_week_day = extractBits(startBits, 0, 4);
        decoded.dst_start_time = readUInt16LE(bytes, cur);
        decoded.dst_end_month = readUInt8(bytes, cur);
        const endBits = readUInt8(bytes, cur);
        decoded.dst_end_week_num = extractBits(endBits, 4, 8);
        decoded.dst_end_week_day = extractBits(endBits, 0, 4);
        decoded.dst_end_time = readUInt16LE(bytes, cur);
        break;
      }
      case 0xb7: // Set time
        decoded.set_time = readUInt32LE(bytes, cur);
        break;
      case 0xb6: // Reconnect
        decoded.reconnect = "yes";
        break;
      case 0xb8: // Synchronize time
        decoded.synchronize_time = "yes";
        break;
      case 0xb9: // Query device status
        decoded.query_device_status = "yes";
        break;
      case 0xba: // Retrieve historical data by time range
        decoded.retrieve_history_start_time = readUInt32LE(bytes, cur);
        decoded.retrieve_history_end_time = readUInt32LE(bytes, cur);
        break;
      case 0xbb: // Retrieve historical data by time
        decoded.retrieve_history_time = readUInt32LE(bytes, cur);
        break;
      case 0xbc: // Stop historical data retrieval
        decoded.stop_historical_data_retrieval = "yes";
        break;
      case 0xbd: // Clear historical data
        decoded.clear_historical_data = "yes";
        break;
      case 0xbe: // Reboot
        decoded.reboot = "yes";
        break;
      case 0xbf: // Reset
        decoded.reset = "yes";
        break;
      case 0x5e: // Execute TVOC self clean
        decoded.execute_tvoc_self_clean = "yes";
        break;
      case 0x5f: // Stop buzzer alarm
        decoded.stop_buzzer_alarm = "yes";
        break;

      default:
        // Unknown command: stop parsing to avoid mis-aligned reads
        return decoded;
    }
  }

  return decoded;
}

// Engineering unit per output variable (omitted variables are unitless / enum / status)
const UNITS: Record<string, string> = {
  battery: "%",
  pm1_0: "µg/m³",
  pm2_5: "µg/m³",
  pm10: "µg/m³",
  temperature: "°C",
  humidity: "%RH",
  tvoc: "µg/m³",
  pm1_0_alarm_settings_min: "µg/m³",
  pm1_0_alarm_settings_max: "µg/m³",
  pm2_5_alarm_settings_min: "µg/m³",
  pm2_5_alarm_settings_max: "µg/m³",
  pm10_alarm_settings_min: "µg/m³",
  pm10_alarm_settings_max: "µg/m³",
  tvoc_alarm_settings_min: "µg/m³",
  tvoc_alarm_settings_max: "µg/m³",
  temperature_alarm_settings_min: "°C",
  temperature_alarm_settings_max: "°C",
  temperature_calibration_value: "°C",
  humidity_calibration_value: "%RH",
  pm1_0_calibration_value: "µg/m³",
  pm2_5_calibration_value: "µg/m³",
  pm10_calibration_value: "µg/m³",
  tvoc_calibration_value: "µg/m³",
  buzzer_silent_time: "min",
  dst_offset: "min",
};

function toTagoFormat(decoded: DecodedData, group: string): Data[] {
  const result: Data[] = [];

  for (const key in decoded) {
    const value = decoded[key];
    if (value === undefined || value === null) continue;
    const entry: Data = {
      variable: key,
      value: value as string | number | boolean,
      group,
    };
    if (UNITS[key]) entry.unit = UNITS[key];
    result.push(entry);
  }

  return result;
}

const payload_raw = payload.find(
  (x) =>
    x.variable === "payload_raw" ||
    x.variable === "payload" ||
    x.variable === "data" ||
    x.variable === "payload_hex"
);

if (payload_raw) {
  try {
    const buffer = Buffer.from(payload_raw.value as string, "hex");
    const group = String(new Date().getTime());
    const decoded = milesightDeviceDecode(buffer);
    const tagoData = toTagoFormat(decoded, group);
    const filtered = keep_vars.length ? tagoData.filter((d) => keep_vars.includes(d.variable)) : tagoData;
    payload = filtered;
  } catch (e: unknown) {
    console.error(e);
    payload = [{ variable: "parse_error", value: e instanceof Error ? e.message : String(e) }];
  }
}
