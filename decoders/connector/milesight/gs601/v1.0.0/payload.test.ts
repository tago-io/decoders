import { describe, expect, test } from "vitest";

import { decoderRun } from "../../../../../src/functions/decoder-run";

const file_path = "decoders/connector/milesight/gs601/v1.0.0/payload.ts" as const;

function preparePayload(payloadHex: string) {
  let payload = [{ variable: "payload", value: payloadHex.replace(/\s/g, ""), unit: "" }];
  payload = decoderRun(file_path, { payload });

  const find = (variable: string) => payload.find((item) => item.variable === variable);

  return {
    payload,
    battery: find("battery"),
    vaping_index: find("vaping_index"),
    pm1_0: find("pm1_0"),
    pm2_5: find("pm2_5"),
    pm10: find("pm10"),
    temperature: find("temperature"),
    humidity: find("humidity"),
    tvoc: find("tvoc"),
    tamper_status: find("tamper_status"),
    buzzer: find("buzzer"),
    occupancy_status: find("occupancy_status"),
    tsl_version: find("tsl_version"),
    product_sn: find("product_sn"),
    hardware_version: find("hardware_version"),
    firmware_version: find("firmware_version"),
    oem_id: find("oem_id"),
    device_status: find("device_status"),
    lorawan_class: find("lorawan_class"),
    temperature_alarm: find("temperature_alarm"),
    tamper_status_alarm: find("tamper_status_alarm"),
    vaping_index_alarm: find("vaping_index_alarm"),
  };
}

describe("GS601 - Periodic Report (user guide example)", () => {
  // 0104 030f00 051000 071100 091c01 0b0702 0d0000 0f00 1100
  const result = preparePayload("0104 030f00 051000 071100 091c01 0b0702 0d0000 0f00 1100");

  test("Vaping index", () => {
    expect(result.vaping_index?.value).toBe(4);
  });

  test("PM1.0", () => {
    expect(result.pm1_0?.value).toBe(15);
  });

  test("PM2.5", () => {
    expect(result.pm2_5?.value).toBe(16);
  });

  test("PM10", () => {
    expect(result.pm10?.value).toBe(17);
  });

  test("Temperature", () => {
    expect(result.temperature?.value).toBe(28.4);
  });

  test("Humidity", () => {
    expect(result.humidity?.value).toBe(51.9);
  });

  test("TVOC", () => {
    expect(result.tvoc?.value).toBe(0);
  });

  test("Units are attached to measurements", () => {
    expect(result.temperature?.unit).toBe("°C");
    expect(result.humidity?.unit).toBe("%RH");
    expect(result.pm2_5?.unit).toBe("µg/m³");
    expect(result.tvoc?.unit).toBe("µg/m³");
  });

  test("Tampering status", () => {
    expect(result.tamper_status?.value).toBe("normal");
  });

  test("Buzzer", () => {
    expect(result.buzzer?.value).toBe("off");
  });
});

describe("GS601 - Basic Information (user guide example)", () => {
  // df0100 ee db6850e23348820008 da0100010100000000 d90000 c801 cf0002
  const result = preparePayload(
    "df0100 ee db6850e23348820008 da0100010100000000 d90000 c801 cf0002"
  );

  test("TSL version", () => {
    expect(result.tsl_version?.value).toBe("v1.0");
  });

  test("Product serial number", () => {
    expect(result.product_sn?.value).toBe("6850e23348820008");
  });

  test("Hardware version", () => {
    expect(result.hardware_version?.value).toBe("v1.0");
  });

  test("Firmware version", () => {
    expect(result.firmware_version?.value).toBe("v1.1");
  });

  test("OEM ID", () => {
    expect(result.oem_id?.value).toBe("0000");
  });

  test("Device status", () => {
    expect(result.device_status?.value).toBe("on");
  });

  test("LoRaWAN class", () => {
    expect(result.lorawan_class?.value).toBe("Class C");
  });
});

describe("GS601 - Temperature Alarm (user guide example)", () => {
  // 0a112001 1100
  const result = preparePayload("0a112001 1100");

  test("Temperature threshold alarm event", () => {
    expect(result.temperature_alarm?.value).toBe("threshold_alarm");
  });

  test("Temperature value reported with alarm", () => {
    expect(result.temperature?.value).toBe(28.8);
  });

  test("Buzzer", () => {
    expect(result.buzzer?.value).toBe("off");
  });
});

describe("GS601 - Tampering Alarm (user guide example)", () => {
  // 1021 1101
  const result = preparePayload("1021 1101");

  test("Tampering alarm event", () => {
    expect(result.tamper_status_alarm?.value).toBe("alarm");
  });

  test("Buzzer beeping", () => {
    expect(result.buzzer?.value).toBe("on");
  });
});

describe("GS601 - Vaping Index Threshold Alarm", () => {
  // 02 11 32  -> threshold alarm, vaping index 0x32 = 50
  const result = preparePayload("021132");

  test("Vaping index alarm event", () => {
    expect(result.vaping_index_alarm?.value).toBe("threshold_alarm");
  });

  test("Vaping index reported with alarm", () => {
    expect(result.vaping_index?.value).toBe(50);
  });
});

describe("GS601 - Battery", () => {
  // 00 64 -> 100%
  const result = preparePayload("0064");

  test("Battery", () => {
    expect(result.battery?.value).toBe(100);
  });
});

describe("GS601 - Negative Temperature", () => {
  // 09 ECFF -> 0xFFEC = -20 => -2.0 °C
  const result = preparePayload("09ECFF");

  test("Negative temperature", () => {
    expect(result.temperature?.value).toBe(-2);
  });
});

describe("GS601 - Shall not be parsed", () => {
  let payload = [
    { variable: "shallnotpass", value: "04096113950292" },
    { variable: "fport", value: 9 },
  ];
  payload = decoderRun(file_path, { payload });

  test("Output is an array", () => {
    expect(Array.isArray(payload)).toBe(true);
  });

  test("Not parsed result is unchanged", () => {
    expect(payload).toEqual([
      { variable: "shallnotpass", value: "04096113950292" },
      { variable: "fport", value: 9 },
    ]);
  });
});

describe("GS601 - Truncated payload", () => {
  test.each([
    ["0b", "humidity with no data bytes"],
    ["0b01", "humidity with 1 of 2 bytes"],
    ["0901", "temperature with 1 of 2 bytes"],
    ["2b0102", "PM sensor working time with 2 of 4 bytes"],
    ["db0102", "serial number with 2 of 8 bytes"],
  ])("%s (%s) returns parse_error instead of a value", (hex) => {
    const { payload } = preparePayload(hex);
    expect(payload).toHaveLength(1);
    expect(payload[0].variable).toBe("parse_error");
  });
});
