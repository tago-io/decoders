/* Milesight EM41X-RDL radar level sensor (EM410-RDL, EM411-RDL)
 *
 * Channel map per the EM41x-RDL LoRaWAN user guide and Milesight's official decoder:
 * https://github.com/Milesight-IoT/SensorDecoders/tree/main/em-series/em410-rdl
 *
 * Outputs distance (sensor to target surface) in mm and temperature in °C, as reported by the sensor.
 * Uplinks arrive on FPort 85; the port is not checked so any network decoder works.
 */

const keep_vars: string[] = [];

const DISTANCE_ALARM: Record<number, string> = { 0: "threshold alarm release", 1: "threshold alarm", 2: "mutation alarm" };
const DISTANCE_EXCEPTION: Record<number, string> = { 0: "blind spot alarm release", 1: "blind spot alarm", 2: "no target", 3: "sensor exception" };
const LORAWAN_CLASS: Record<number, string> = { 0: "Class A", 1: "Class B", 2: "Class C", 3: "Class C to B" };
const HISTORY_EVENTS = ["threshold alarm", "threshold alarm release", "blind spot alarm", "blind spot alarm release", "mutation alarm", "tilt alarm"];

function decodeEM41X(bytes: Buffer): Data[] {
  const out: Data[] = [];
  const pushDistance = (mm: number, extra: Partial<Data> = {}) => out.push({ variable: "distance", value: mm, unit: "mm", ...extra });

  for (let i = 0; i < bytes.length; ) {
    const id = bytes[i++];
    const type = bytes[i++];

    if (id === 0x01 && type === 0x75) {
      out.push({ variable: "battery", value: bytes[i], unit: "%" });
      i += 1;
    } else if (id === 0x03 && type === 0x67) {
      out.push({ variable: "temperature", value: bytes.readInt16LE(i) / 10, unit: "°C" });
      i += 2;
    } else if (id === 0x04 && type === 0x82) {
      pushDistance(bytes.readInt16LE(i));
      i += 2;
    } else if (id === 0x05 && type === 0x00) {
      out.push({ variable: "position", value: bytes[i] === 0 ? "normal" : "tilt" });
      i += 1;
    } else if (id === 0x06 && type === 0xc7) {
      out.push({ variable: "radar_signal_strength", value: bytes.readInt16LE(i) / 100, unit: "dBm" });
      i += 2;
    } else if (id === 0x84 && type === 0x82) {
      pushDistance(bytes.readInt16LE(i));
      out.push({ variable: "distance_alarm", value: DISTANCE_ALARM[bytes[i + 2]] ?? "unknown" });
      i += 3;
    } else if (id === 0x94 && type === 0x82) {
      pushDistance(bytes.readInt16LE(i));
      out.push({ variable: "distance_mutation", value: bytes.readInt16LE(i + 2), unit: "mm" });
      out.push({ variable: "distance_alarm", value: DISTANCE_ALARM[bytes[i + 4]] ?? "unknown" });
      i += 5;
    } else if (id === 0xb4 && type === 0x82) {
      const raw = bytes.readUInt16LE(i);
      if (raw !== 0xfffd && raw !== 0xffff) pushDistance(bytes.readInt16LE(i));
      out.push({ variable: "distance_exception", value: DISTANCE_EXCEPTION[bytes[i + 2]] ?? "unknown" });
      i += 3;
    } else if (id === 0x20 && type === 0xce) {
      // History record: timestamp(4) distance(2) temperature(2) mutation(2) event(1)
      const time = new Date(bytes.readUInt32LE(i) * 1000);
      const dist_raw = bytes.readUInt16LE(i + 4);
      const temp_raw = bytes.readUInt16LE(i + 6);
      const events = HISTORY_EVENTS.filter((_, bit) => (bytes[i + 10] >> bit) & 1);
      const metadata = { history: true, events };
      if (dist_raw < 0xfffd) pushDistance(bytes.readInt16LE(i + 4), { time, metadata });
      if (temp_raw < 0xfffe) out.push({ variable: "temperature", value: bytes.readInt16LE(i + 6) / 10, unit: "°C", time, metadata });
      i += 11;
    } else if (id === 0xff && type === 0x0b) {
      // Basic information packet (sent on join) starts here, per the user guide
      out.push({ variable: "device_status", value: "on" });
      i += 1;
    } else if (id === 0xff && type === 0x01) {
      out.push({ variable: "protocol_version", value: `v${bytes[i]}` });
      i += 1;
    } else if (id === 0xff && type === 0x09) {
      out.push({ variable: "hardware_version", value: `v${bytes[i]}.${bytes[i + 1] >> 4}` });
      i += 2;
    } else if (id === 0xff && type === 0x0a) {
      out.push({ variable: "firmware_version", value: `v${bytes[i]}.${bytes[i + 1]}` });
      i += 2;
    } else if (id === 0xff && type === 0x0f) {
      out.push({ variable: "lorawan_class", value: LORAWAN_CLASS[bytes[i]] ?? "unknown" });
      i += 1;
    } else if (id === 0xff && type === 0x16) {
      out.push({ variable: "serial_number", value: bytes.subarray(i, i + 8).toString("hex") });
      i += 8;
    } else if (id === 0xff && type === 0xff) {
      out.push({ variable: "tsl_version", value: `v${bytes[i]}.${bytes[i + 1]}` });
      i += 2;
    } else if (id === 0xff && type === 0xfe) {
      out.push({ variable: "reset_event", value: "reset" });
      i += 1;
    } else {
      // Channel lengths vary, so an unknown one can't be skipped; keep what was decoded
      out.push({ variable: "parse_error", value: `Unknown channel 0x${id.toString(16)} 0x${type.toString(16)}` });
      break;
    }
  }
  return out;
}

const payload_raw = payload.find((x) => ["payload_raw", "payload", "data"].includes(x.variable));

if (payload_raw) {
  try {
    const group = payload_raw.group || String(new Date().getTime());
    const decoded = decodeEM41X(Buffer.from(payload_raw.value as string, "hex")).map((x) => ({ ...x, group }));
    payload = keep_vars.length ? decoded.filter((d) => keep_vars.includes(d.variable)) : decoded;
  } catch (e) {
    payload = [{ variable: "parse_error", value: (e as Error).message }];
  }
}
