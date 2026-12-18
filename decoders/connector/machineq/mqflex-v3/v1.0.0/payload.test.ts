import { describe, test, expect } from "vitest";

import { decoderRun } from "../../../../../src/functions/decoder-run";

const file_path = "decoders/connector/machineq/mqflex-v3/v1.0.0/payload.ts" as const;

function findValue(result: any[], variable: string) {
  return result.find((x) => x.variable === variable)?.value;
}

describe("Sensor reading uplinks (FPort 1-63)", () => {
  test("Temperature + binary data (manual example 1, FPort 0x05)", () => {
    const result = decoderRun(file_path, {
      payload: [
        { variable: "FPort", value: "5" },
        { variable: "payload", value: "00E683" },
      ],
    });
    expect(findValue(result, "temperature")).toBe(23.0);
    expect(findValue(result, "motion")).toBe("none");
    expect(findValue(result, "door_window")).toBe("open");
  });

  test("Temperature + humidity (manual example 2, FPort 0x03)", () => {
    const result = decoderRun(file_path, {
      payload: [
        { variable: "FPort", value: "3" },
        { variable: "payload", value: "00E611" },
      ],
    });
    expect(findValue(result, "temperature")).toBe(23.0);
    expect(findValue(result, "humidity")).toBe(8.5);
  });

  test("Temperature and humidity errors (manual example 3)", () => {
    const result = decoderRun(file_path, {
      payload: [
        { variable: "FPort", value: "3" },
        { variable: "payload", value: "8000FF" },
      ],
    });
    expect(findValue(result, "temperature")).toBeUndefined();
    expect(findValue(result, "humidity")).toBeUndefined();
    const err = findValue(result, "error");
    expect(err).toContain("temperature reading");
    expect(err).toContain("humidity reading");
  });

  test("Pressure reading (FPort 0x08)", () => {
    // 0x2774 = 10100 -> 1010.0 hPa
    const result = decoderRun(file_path, {
      payload: [
        { variable: "FPort", value: "8" },
        { variable: "payload", value: "2774" },
      ],
    });
    expect(findValue(result, "pressure")).toBe(1010.0);
  });

  test("External RTD temperature (FPort 0x10)", () => {
    // ID 0x01, value 0x00E6 = 230 -> 23.0 C
    const result = decoderRun(file_path, {
      payload: [
        { variable: "FPort", value: "16" },
        { variable: "payload", value: "0100E6" },
      ],
    });
    expect(findValue(result, "external_sensor_id")).toBe(1);
    expect(findValue(result, "external_temperature")).toBe(23.0);
  });

  test("Temperature + binary + accelerometer (FPort 0x25)", () => {
    // 00E5 -> 22.9 C | 80 -> motion none | 01 lead byte, FE96/0169/0357 -> X -362, Y 361, Z 855 mg
    const result = decoderRun(file_path, {
      payload: [
        { variable: "FPort", value: "37" },
        { variable: "payload", value: "00e58001fe9601690357" },
      ],
    });
    expect(findValue(result, "temperature")).toBe(22.9);
    expect(findValue(result, "motion")).toBe("none");
    expect(findValue(result, "humidity")).toBeUndefined();
    expect(findValue(result, "accelerometer_x")).toBe(-362);
    expect(findValue(result, "accelerometer_y")).toBe(361);
    expect(findValue(result, "accelerometer_z")).toBe(855);
    expect(result.find((x: { variable: string }) => x.variable === "accelerometer_x")?.unit).toBe("mg");
  });

  test("Full 9s uplink: temperature, humidity, binary, pressure, accelerometer (FPort 0x2F)", () => {
    // 00E6 -> 23.0 C | 9E -> 79 % | AB -> motion none, button released, dry, door open
    // 27B6 -> 1016.6 hPa | 01 lead byte, FFE4/01B3/0396 -> X -28, Y 435, Z 918 mg
    const result = decoderRun(file_path, {
      payload: [
        { variable: "FPort", value: "47" },
        { variable: "payload", value: "00e69eab27b601ffe401b30396" },
      ],
    });
    expect(findValue(result, "temperature")).toBe(23.0);
    expect(findValue(result, "humidity")).toBe(79);
    expect(findValue(result, "motion")).toBe("none");
    expect(findValue(result, "button")).toBe("released");
    expect(findValue(result, "water_leak")).toBe("dry");
    expect(findValue(result, "door_window")).toBe("open");
    expect(findValue(result, "pressure")).toBe(1016.6);
    expect(findValue(result, "accelerometer_x")).toBe(-28);
    expect(findValue(result, "accelerometer_y")).toBe(435);
    expect(findValue(result, "accelerometer_z")).toBe(918);
    expect(findValue(result, "error")).toBeUndefined();
  });

  test("Binary only: motion detected (FPort 0x04)", () => {
    // C0 -> motion reported (0x80) + detected (0x40); no other states reported
    const result = decoderRun(file_path, {
      payload: [
        { variable: "FPort", value: "4" },
        { variable: "payload", value: "c0" },
      ],
    });
    expect(findValue(result, "motion")).toBe("detected");
    expect(result.map((x: { variable: string }) => x.variable)).toEqual(["motion"]);
  });

  test("Truncated accelerometer payload reports an error", () => {
    const result = decoderRun(file_path, {
      payload: [
        { variable: "FPort", value: "32" },
        { variable: "payload", value: "01fe96" },
      ],
    });
    expect(findValue(result, "error")).toEqual(["truncated payload"]);
  });
});

describe("Configuration report (FPort 221)", () => {
  test("Reporting + sample period (manual config example 1)", () => {
    const result = decoderRun(file_path, {
      payload: [
        { variable: "FPort", value: "221" },
        { variable: "payload", value: "01070802003c" },
      ],
    });
    // 0x0708 = 1800 * 2s = 3600s
    expect(findValue(result, "reporting_period")).toBe(3600);
    // 0x003c = 60 * 2s = 120s
    expect(findValue(result, "sensor_sample_period")).toBe(120);
  });
});

describe("Calibration (FPort 218)", () => {
  test("Calibration points are rounded to one decimal", () => {
    // Descriptor 0x11: sensor type 1, point 0 present | measured 3 -> 0.3, corrected -5 -> -0.5
    const result = decoderRun(file_path, {
      payload: [
        { variable: "FPort", value: "218" },
        { variable: "payload", value: "1100000003FFFFFFFB" },
      ],
    });
    expect(findValue(result, "calibration_sensor_type")).toBe(1);
    expect(JSON.parse(findValue(result, "calibration_points"))).toEqual([{ measured: 0.3, corrected: -0.5 }]);
  });
});

describe("Reset reason (FPort 220)", () => {
  test("Soft reset triggered by downlink command", () => {
    const result = decoderRun(file_path, {
      payload: [
        { variable: "FPort", value: "220" },
        { variable: "payload", value: "0407" },
      ],
    });
    expect(findValue(result, "hw_reset_reason")).toBe("Soft Reset");
    expect(findValue(result, "sw_reset_reason")).toBe("Downlink Command");
  });
});

describe("Join reason (FPort 217)", () => {
  test("Initial boot join, count 1", () => {
    const result = decoderRun(file_path, {
      payload: [
        { variable: "FPort", value: "217" },
        { variable: "payload", value: "00010000" },
      ],
    });
    expect(findValue(result, "join_count")).toBe(1);
    expect(findValue(result, "join_reason")).toBe("Initial Boot join");
    expect(findValue(result, "join_triggered_by_button")).toBe(false);
  });
});

describe("Device version (FPort 203)", () => {
  test("Manual example (hex 01002d000003007e0f)", () => {
    // Manual table prints 0.42.0 but the hex 00 2d 00 actually decodes to 0.45.0
    // (0x2d == 45). Treating the manual as a transcription error.
    const result = decoderRun(file_path, {
      payload: [
        { variable: "FPort", value: "203" },
        { variable: "payload", value: "01002d000003007e0f" },
      ],
    });
    expect(findValue(result, "firmware_version")).toBe("0.45.0");
    expect(findValue(result, "bootloader_minor_version")).toBe(3);
    expect(findValue(result, "device_code")).toBe("MQflex");
    expect(findValue(result, "sku_code")).toBe("0x7e");
  });
});

describe("Passthrough when nothing to decode", () => {
  test("No FPort just leaves payload alone", () => {
    const input = [{ variable: "payload", value: "00E611" }];
    const result = decoderRun(file_path, { payload: input });
    expect(result).toEqual(input);
  });

  test("Undocumented FPort 215 stores nothing, not the network's raw variables", () => {
    const result = decoderRun(file_path, {
      payload: [
        { variable: "fport", value: "215" },
        { variable: "deveui", value: "2CC407FFFE5A0130" },
        { variable: "gatewayrssi", value: "-93.000000" },
        { variable: "payload", value: "0100000000020e480d4903051b841c781b261b791b071b1e1b011b071afa1b030400" },
      ],
    });
    expect(result).toEqual([]);
  });
});
