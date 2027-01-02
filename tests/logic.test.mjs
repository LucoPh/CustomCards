import assert from "node:assert/strict";
import test from "node:test";
import {
  activeButtons,
  buttonSchema,
  choicesOf,
  chosenOf,
  cleanButton,
  clockOf,
  digitsOf,
  popupOf,
  isPowerOff,
  powerOf,
  press,
  secondsOf,
  shortTime,
  stepTime,
  textOn,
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

test("a pop-up is only opened for its own action", () => {
  const popup = { cards: [{ type: "tile" }] };
  const config = {
    tap_action: { action: "more-info", popup },
    hold_action: { action: "more-info" },
    double_tap_action: { action: "toggle", popup },
  };
  assert.equal(popupOf(config, "tap"), popup);
  assert.equal(popupOf(config, "hold"), undefined);
  assert.equal(popupOf(config, "double_tap"), undefined);
  assert.equal(popupOf(undefined, "tap"), undefined);
});

test("when a button is colored can be chosen", () => {
  const active = (a, b, button, extra) => {
    const { hass, config } = setup(climate(A, a), climate(B, b), [button], extra);
    return activeButtons(hass, config).size === 1;
  };
  const power = (color_when, more) => ({ type: "power", color_when, ...more });
  assert.deepEqual(
    ["any_on", "all_on", "all_off", "never"].map((when) => [
      active("heat", "off", power(when)),
      active("heat", "cool", power(when)),
      active("off", "off", power(when)),
      active("unavailable", "unavailable", power(when)),
    ]),
    [
      [true, true, false, false],
      [false, true, false, false],
      [false, false, true, false],
      [false, false, false, false],
    ]
  );
  const set = { type: "set", temperature: 20 };
  assert.equal(active("heat", "heat", set), true);
  assert.equal(active("heat", "heat", { ...set, color_when: "all_off" }), false);
  const x = { "sensor.x": { state: "night" } };
  const entity = { color_entity: "sensor.x" };
  assert.equal(active("off", "off", power("entity", entity), x), false);
  assert.equal(active("off", "off", power("entity", { ...entity, color_state: "night" }), x), true);
  assert.equal(active("off", "off", { ...set, ...entity, color_when: "entity", color_state: ["a", "night"] }, x), true);
});

test("the settings for coloring stay clean", () => {
  const text = { text_color_colored: "white", text_color: "red" };
  assert.deepEqual(cleanButton({ type: "power", ...text }), { type: "power", ...text });
  assert.deepEqual(cleanButton({ type: "power", text_color: "" }), { type: "power" });
  const entity = { color_entity: "switch.a", color_state: "off" };
  assert.deepEqual(cleanButton({ type: "power", color_when: "never" }), { type: "power" });
  assert.deepEqual(cleanButton({ type: "set", color_when: "match", ...entity, color: "red" }), {
    type: "set",
    color: "red",
  });
  assert.deepEqual(cleanButton({ type: "power", color_when: "match" }), { type: "power" });
  assert.deepEqual(cleanButton({ type: "power", color_when: "entity", ...entity }), {
    type: "power",
    color_when: "entity",
    ...entity,
  });
  assert.equal(textOn("rgb(20, 20, 120)"), "#ffffff");
  assert.equal(textOn("rgb(255, 193, 7)"), "#1c1200");
});

test("without air conditioners, a button bar offers everything else", () => {
  const { hass } = setup(climate(A, "heat"), climate(B, "heat"), []);
  const options = (config, button) =>
    Object.fromEntries(
      buttonSchema(hass, config, button)
        .filter(({ name }) => ["type", "color_when"].includes(name))
        .map(({ name, selector }) => [name, selector.select.options.map(({ value }) => value)])
    );
  assert.deepEqual(options({}, { type: "action" }), {
    type: ["toggle", "action"],
    color_when: ["entity", "never"],
  });
  assert.equal(options({ entities: [A] }, { type: "action" }).type.length, 4);
  assert.deepEqual([...activeButtons(hass, { buttons: [{ type: "power", color_when: "all_off" }] })], []);
});

test("a button can turn other things on and off", async () => {
  const state = (entity_id, value) => ({ entity_id, state: value, attributes: {} });
  const button = { type: "toggle", targets: ["light.a", "switch.b", "group.c", "fan.gone"] };
  const run = async (a, b, c, more) => {
    const s = setup(climate(A, "off"), climate(B, "off"), [], {
      "light.a": state("light.a", a),
      "switch.b": state("switch.b", b),
      "group.c": state("group.c", c),
      "fan.gone": state("fan.gone", "unavailable"),
    });
    const config = { buttons: [{ ...button, ...more }] }; // without air conditioners
    await press(s.hass, config, config.buttons[0]);
    return [s.calls, activeButtons(s.hass, config).has(0)];
  };
  assert.deepEqual(await run("on", "off", "off"), [[["light.a", "turn_off"]], true]);
  assert.deepEqual(await run("off", "off", "off"), [
    [["light.a", "turn_on"], ["switch.b", "turn_on"], ["group.c", "turn_on"]],
    false,
  ]);
  assert.deepEqual(await run("on", "off", "on", { power: "on", color_when: "all_on" }), [
    [["switch.b", "turn_on"]],
    false,
  ]);
  assert.deepEqual(cleanButton({ ...button, power: "toggle", color_when: "any_on", temperature: 3 }), button);
  assert.deepEqual(cleanButton({ type: "toggle", targets: [] }), { type: "toggle" });
});

test("times of a timer", () => {
  assert.deepEqual(
    [300, "300", "0:05:00", { minutes: 5 }, "1 day, 2:00:00", undefined, "x"].map(secondsOf),
    [300, 300, 300, 300, 93600, 0, 0]
  );
  assert.equal(clockOf(5405), "01:30:05");
  assert.deepEqual(
    [30, 60, 90, 300, 3600, 5400, 4800, 3605].map(shortTime),
    ["30 sec", "1 min", "1:30 min", "5 min", "1 h", "1.5 h", "1:20 h", "1:00:05 h"]
  );
  assert.deepEqual(digitsOf(5405, true), [["hours", "01"], ["minutes", "30"], ["seconds", "05"]]);
  assert.deepEqual(digitsOf(7200), [["minutes", "120"], ["seconds", "00"]]);
});

test("changing the time by tapping a digit", () => {
  assert.equal(stepTime(300, 600), 900);
  assert.equal(stepTime(540, 60), 600);
  assert.equal(stepTime(300, -1), 299);
  assert.equal(stepTime(300, -600), undefined);
  assert.equal(stepTime(5940, 60), undefined);
  assert.equal(stepTime(5940, 60, true), 6000);
  assert.equal(stepTime(7200, -60), 7140); // set somewhere else
});

test("what there is to choose, and what is chosen", () => {
  const house = { entity_id: "input_select.house", state: "Away", attributes: { options: ["Home", "Away"] } };
  const { hass } = setup(climate(A, "off"), climate(B, "off"), [], { [house.entity_id]: house });
  const config = { entity: house.entity_id };
  const choices = choicesOf(hass, config);
  assert.deepEqual(choices, [
    { type: "option", option: "Home" },
    { type: "option", option: "Away" },
  ]);
  assert.equal(chosenOf(hass, config, choices), 1);
  const modes = choicesOf(hass, { entities: [A, B] });
  assert.ok(modes.length && modes.every(({ type, hvac_mode }) => type === "set" && hvac_mode !== "off"));
  assert.equal(chosenOf(hass, { entities: [A, B] }, modes), -1);
  const own = [{ type: "action", name: "Mine" }];
  assert.equal(choicesOf(hass, { ...config, options: own }), own);
  assert.deepEqual(cleanButton({ type: "option", option: "Home", color: "red", color_when: "never", power: "on" }), {
    type: "option",
    option: "Home",
    color: "red",
  });
});

test("the on/off button of a selector", () => {
  assert.equal(powerOf({ entities: [A] }), undefined);
  const on = { show_power: true };
  const base = { icon: "mdi:power", color_when: "any_on" };
  assert.deepEqual(powerOf({ ...on, entities: [A] }), { type: "power", ...base });
  assert.deepEqual(powerOf(on), { type: "toggle", targets: [], ...base });
  // From version 1.14.0
  assert.deepEqual(powerOf({ ...on, entities: [A], power_targets: ["light.a"], color_power: false }), {
    type: "toggle",
    targets: ["light.a"],
    icon: "mdi:power",
    color_when: "never",
  });
  const own = { type: "set", hvac_mode: "heat" };
  assert.equal(powerOf({ ...on, power_button: own }), own);
});

test("an on/off button with an action can be colored while everything is off", () => {
  const entity_id = "input_select.ac_settings";
  const { hass } = setup(climate(A, "off"), climate(B, "off"), [], {
    [entity_id]: { entity_id, state: "Both 16C", attributes: {} },
  });
  const power = { type: "action", color_when: "entity", color_entity: entity_id, color_state: "Both Off" };
  assert.equal(isPowerOff(hass, {}, power), false);
  assert.equal(isPowerOff(hass, { entities: [A, B] }, { type: "power" }), true);
});
