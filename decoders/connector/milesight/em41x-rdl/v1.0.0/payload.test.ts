import { describe, test, expect } from "vitest";

import { decoderRun } from "../../../../../src/functions/decoder-run";

const file_path = "decoders/connector/milesight/em41x-rdl/v1.0.0/payload.ts" as const;

const run = (hex: string) => decoderRun(file_path, { payload: [{ variable: "payload", value: hex }] });
const find = (result: any[], variable: string) => result.find((x) => x.variable === variable);

describe("EM41X-RDL", () => {
  test("Periodic uplink (FPort 85)", () => {
    const result = run("0175640500000482a60006c74ffc");
    expect(find(result, "battery")).toMatchObject({ value: 100, unit: "%" });
    expect(find(result, "position").value).toBe("normal");
    expect(find(result, "distance")).toMatchObject({ value: 166, unit: "mm" });
    expect(find(result, "radar_signal_strength")).toMatchObject({ value: -9.45, unit: "dBm" });
    expect(find(result, "parse_error")).toBeUndefined();
    expect(find(result, "payload")).toBeUndefined();
  });

  test("Field uplink", () => {
    const result = run("0175640500000482a60006c730fc");
    expect(result.map(({ variable, value, unit }) => ({ variable, value, unit }))).toEqual([
      { variable: "battery", value: 100, unit: "%" },
      { variable: "position", value: "normal", unit: undefined },
      { variable: "distance", value: 166, unit: "mm" },
      { variable: "radar_signal_strength", value: -9.76, unit: "dBm" },
    ]);
  });

  test("User guide example", () => {
    const result = run("0175620482aa0c06c70303050000");
    expect(find(result, "battery").value).toBe(98);
    expect(find(result, "distance").value).toBe(3242);
    expect(find(result, "radar_signal_strength").value).toBe(7.71);
  });

  test("Temperature in °C", () => {
    expect(find(run("0367e800"), "temperature")).toMatchObject({ value: 23.2, unit: "°C" });
  });

  test("Distance threshold alarm", () => {
    const result = run("8482a60001");
    expect(find(result, "distance").value).toBe(166);
    expect(find(result, "distance_alarm").value).toBe("threshold alarm");
  });

  test("Distance exception without target omits distance", () => {
    const result = run("b482fdff02");
    expect(find(result, "distance")).toBeUndefined();
    expect(find(result, "distance_exception").value).toBe("no target");
  });

  test("History record carries its own timestamp", () => {
    const result = run("20ce00000065a600e800000001");
    const depth = find(result, "distance");
    expect(depth.value).toBe(166);
    expect(new Date(depth.time).getTime()).toBe(0x65000000 * 1000);
    expect(depth.metadata.events).toEqual(["threshold alarm"]);
    expect(find(result, "temperature").value).toBe(23.2);
  });

  test("Basic information packet (user guide example)", () => {
    const result = run("ff0bffff0101fffeffff166862e21141780013ff090100ff0a0101ff0f00ffff0100");
    expect(result.map(({ variable, value }) => ({ variable, value }))).toEqual([
      { variable: "device_status", value: "on" },
      { variable: "protocol_version", value: "v1" },
      { variable: "reset_event", value: "reset" },
      { variable: "serial_number", value: "6862e21141780013" },
      { variable: "hardware_version", value: "v1.0" },
      { variable: "firmware_version", value: "v1.1" },
      { variable: "lorawan_class", value: "Class A" },
      { variable: "tsl_version", value: "v1.0" },
    ]);
  });

  test("Hardware version minor is the high nibble (field join packet)", () => {
    const result = run("ff090120ff0a0103");
    expect(find(result, "hardware_version").value).toBe("v1.2");
    expect(find(result, "firmware_version").value).toBe("v1.3");
  });

  test("Unknown channel keeps decoded values and reports error", () => {
    const result = run("017564aabb");
    expect(find(result, "battery").value).toBe(100);
    expect(find(result, "parse_error").value).toBe("Unknown channel 0xaa 0xbb");
  });

  test("Shall not pass", () => {
    const result = decoderRun(file_path, { payload: [{ variable: "shallnotpass", value: "04096113950292" }] });
    expect(result).toEqual([{ variable: "shallnotpass", value: "04096113950292" }]);
  });
});
