import assert from "node:assert/strict";
import test from "node:test";
import {
  activeButtons,
  addressOf,
  buttonSchema,
  cleanButton,
  findPopups,
  press,
} from "../dist/CustomCards.js";

const climate = (entity_id, state, attributes = {}) => ({
  entity_id,
  state,
  attributes: {
    hvac_modes: ["off", "heat", "cool"],
    supported_features: 1 | 128 | 256,
    min_temp: 16,
    max_temp: 30,
    temperature: 20,
    ...attributes,
  },
});
const A = "climate.a";
const B = "climate.b";
const fan = { fan_modes: ["low", "high"], fan_mode: "low" };

const setup = (a, b, buttons, extra = {}) => {
  const calls = [];
  const hass = {
    config: { unit_system: { temperature: "°C" } },
    states: { [A]: a, [B]: b, ...extra },
    callService: async (domain, service, { entity_id, ...data }) => {
      if (hass.fail === entity_id) throw new Error("Broken");
      calls.push([entity_id, service, ...Object.values(data)]);
    },
  };
  return { hass, calls, config: { entity: A, entities: [A, B], buttons } };
};
const of = (calls, entity) => calls.filter(([id]) => id === entity).map((c) => c.slice(1));

test("set changes the whole group and skips what one does not have", async () => {
  const button = { type: "set", temperature: 21, fan_mode: "high", hvac_mode: "heat" };
  const { hass, calls, config } = setup(climate(A, "off", fan), climate(B, "off"), [button]);
  await press(hass, config, button);
  assert.deepEqual(of(calls, A), [
    ["set_hvac_mode", "heat"],
    ["set_temperature", 21],
    ["set_fan_mode", "high"],
  ]);
  assert.deepEqual(of(calls, B), [["set_hvac_mode", "heat"], ["set_temperature", 21]]);
});

test("off stops there, offline is skipped, one problem does not stop the others", async () => {
  const off = { type: "set", hvac_mode: "off", temperature: 20 };
  let s = setup(climate(A, "heat"), climate(B, "unavailable"), [off]);
  await press(s.hass, s.config, off);
  assert.deepEqual(s.calls, [[A, "set_hvac_mode", "off"]]);
  s = setup(climate(A, "heat"), climate(B, "heat"), []);
  s.hass.fail = A;
  await assert.rejects(press(s.hass, s.config, { type: "set", temperature: 20 }), /Broken/);
  assert.deepEqual(s.calls, [[B, "set_temperature", 20]]);
});

test("power", async () => {
  const run = async (a, b, power) => {
    const s = setup(climate(A, a), climate(B, b), []);
    await press(s.hass, s.config, { type: "power", power });
    return s.calls.map((c) => c.join(" "));
  };
  assert.deepEqual(await run("heat", "off"), [`${A} turn_off`]);
  assert.deepEqual(await run("off", "off", "toggle"), [`${A} turn_on`, `${B} turn_on`]);
  assert.deepEqual(await run("heat", "off", "on"), [`${B} turn_on`]);
  assert.deepEqual(await run("off", "off", "off"), []);
  const s = setup(climate(A, "off", { supported_features: 1 }), climate(B, "off"), []);
  await press(s.hass, { entity: A }, { type: "power" });
  assert.deepEqual(s.calls, [[A, "set_hvac_mode", "heat"]]);
});

test("a button is colored if all have its settings, and the best one wins", () => {
  const buttons = [
    { type: "power" },
    { type: "set", hvac_mode: "heat", temperature: 20 },
    { type: "set", hvac_mode: "heat", temperature: 20, fan_mode: "low" },
    { type: "action", color_entity: "input_boolean.sleep" },
    { type: "set" },
  ];
  const active = (a, b, extra) => {
    const { hass, config } = setup(a, b, buttons, extra);
    return [...activeButtons(hass, config)];
  };
  assert.deepEqual(active(climate(A, "heat"), climate(B, "heat", { temperature: 21 })), []);
  assert.deepEqual(active(climate(A, "off"), climate(B, "off")), []);
  assert.deepEqual(
    active(climate(A, "heat", { ...fan, fan_mode: "high" }), climate(B, "heat")),
    [1]
  );
  const sleep = { "input_boolean.sleep": { state: "on" } };
  assert.deepEqual(active(climate(A, "heat", fan), climate(B, "heat"), sleep), [3, 2]);
});

test("fields follow what the air conditioners can do", () => {
  const button = { type: "set", swing_mode: "gone" };
  const { hass, config } = setup(
    climate(A, "heat", fan),
    climate(B, "heat", { min_temp: 18 }),
    [button]
  );
  const fields = Object.fromEntries(
    buttonSchema(hass, config, button).map(({ name, selector }) => [name, selector])
  );
  assert.deepEqual(
    [fields.temperature.number.min, fields.temperature.number.max],
    [18, 30]
  );
  assert.equal(fields.fan_mode.select.options.length, 2);
  assert.equal(fields.swing_mode.select.options[0].value, "gone");
  assert.equal(fields.preset_mode, undefined);
  // Nothing is known, for example while Home Assistant is starting
  hass.states = {};
  const [number] = buttonSchema(hass, config, { type: "set", temperature: 20 })
    .filter(({ name }) => name === "temperature");
  assert.deepEqual([number.selector.number.min, number.selector.number.max], [7, 95]);
});

test("changing the kind of button removes the old settings", () => {
  assert.deepEqual(
    cleanButton({ type: "action", name: "A", icon: "", temperature: 20, tap_action: {} }),
    { type: "action", name: "A", tap_action: {} }
  );
});

test("pop-ups are found anywhere on a dashboard, by address or title", () => {
  const popup = (config) => ({ type: "custom:popup-card", cards: [], ...config });
  const config = {
    views: [
      { cards: [popup({ title: "Air Conditioner" }), { type: "tile" }] },
      { sections: [{ cards: [{ type: "grid", cards: [popup({ address: "#AC" })] }] }] },
      { cards: [popup({})] },
    ],
  };
  assert.deepEqual([...findPopups(config).keys()], ["air-conditioner", "ac"]);
  assert.equal(addressOf({ address: " #Living Room ", title: "x" }), "living-room");
});
