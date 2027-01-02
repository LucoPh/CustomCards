/*
 * CustomCards for Home Assistant
 *
 * Climate Card: buttons that work for a group of air conditioners, and below that the
 * normal controls of one of them. It can also be a tile that opens all of this in a
 * pop-up.
 *
 * Status, Button Bar, Switch, Climate Controls and Separator Card: the parts of the
 * Climate Card, as cards of their own.
 *
 * Open pop-up: an extra choice in the menu for interactions of cards, such as "Tap
 * behavior". It opens a pop-up with cards of your choice.
 */
const VERSION = "1.15.0";
const CARD = "climate-popup-card";
const POPUP = "custom-cards-popup";
const DIALOG = "custom-cards-dialog";
const EDITOR = "custom-cards-editor";

const TARGET_TEMPERATURE = 1;
const TURN_OFF = 128;
const TURN_ON = 256;

// In this order: the mode first, because many air conditioners remember a
// temperature and fan speed for each mode. A preset can change the others.
const SERVICES = {
  hvac_mode: "set_hvac_mode",
  preset_mode: "set_preset_mode",
  temperature: "set_temperature",
  fan_mode: "set_fan_mode",
  swing_mode: "set_swing_mode",
  swing_horizontal_mode: "set_swing_horizontal_mode",
};
const SETTINGS = [
  "hvac_mode",
  "temperature",
  "preset_mode",
  "fan_mode",
  "swing_mode",
  "swing_horizontal_mode",
];

/* ---------- The air conditioners ---------- */

const isOffline = (climate) =>
  !climate || climate.state === "unavailable" || climate.state === "unknown";
const isOn = (climate) => !isOffline(climate) && climate.state !== "off";

/** The air conditioners the buttons work for. Without a choice, only this one. */
const groupOf = (config) => (config.entities?.length ? config.entities : [config.entity]);
const online = (hass, config) =>
  groupOf(config)
    .map((entity) => hass.states[entity])
    .filter((climate) => !isOffline(climate));

/** What a button works for: its own choice of lights and so on, or the air conditioners. */
const targetsOf = (hass, config, button) =>
  button.type === "toggle"
    ? (button.targets ?? []).map((id) => hass.states[id]).filter((state) => !isOffline(state))
    : online(hass, config);
/** Turn a light, switch and so on, on or off. */
const toggleOne = (hass, { entity_id }, on) => {
  const domain = entity_id.split(".")[0];
  return hass.callService(
    domain === "group" ? "homeassistant" : domain,
    on ? "turn_on" : "turn_off",
    { entity_id }
  );
};

/** The settings of a button that are filled in. */
const settingsOf = (button) =>
  Object.fromEntries(
    SETTINGS.filter((key) => button[key] != null && button[key] !== "").map((key) => [
      key,
      button[key],
    ])
  );

/** Air conditioners in a group can be different, so not all have each setting. */
const hasSetting = (key, value, { attributes }) =>
  key === "temperature"
    ? Boolean(attributes.supported_features & TARGET_TEMPERATURE)
    : Boolean(attributes[`${key}s`]?.includes(value));

/** Set one air conditioner. What it does not have is left out. */
const setOne = async (hass, climate, settings) => {
  const mode = settings.hvac_mode;
  // Without the mode, the rest makes no sense
  if (mode && !hasSetting("hvac_mode", mode, climate)) return;
  for (const [key, service] of Object.entries(SERVICES)) {
    if (!(key in settings) || !hasSetting(key, settings[key], climate)) continue;
    await hass.callService("climate", service, {
      entity_id: climate.entity_id,
      [key]: settings[key],
    });
    // The rest does not matter, and could switch it on again
    if (key === "hvac_mode" && mode === "off") return;
  }
};

const switchOne = (hass, { entity_id, attributes }, on) => {
  if (attributes.supported_features & (on ? TURN_ON : TURN_OFF)) {
    return hass.callService("climate", on ? "turn_on" : "turn_off", { entity_id });
  }
  const hvac_mode = on ? attributes.hvac_modes.find((mode) => mode !== "off") : "off";
  return hass.callService("climate", "set_hvac_mode", { entity_id, hvac_mode });
};

/** Do something for all of them. A problem with one does not stop the others. */
const forAll = async (group, task) => {
  const results = await Promise.allSettled(group.map(task));
  const failed = results.find(({ status }) => status === "rejected");
  if (failed) throw failed.reason;
};

/** Do what a button is for. Actions are done by Home Assistant itself. */
const press = (hass, config, button) => {
  const group = targetsOf(hass, config, button);
  if (button.type === "set") {
    const settings = settingsOf(button);
    return forAll(group, (climate) => setOne(hass, climate, settings));
  }
  const on =
    button.power === "on" || (button.power !== "off" && !group.some(isOn));
  return forAll(
    group.filter((climate) => isOn(climate) !== on),
    (state) => (button.type === "toggle" ? toggleOne : switchOne)(hass, state, on)
  );
};

/** If an air conditioner is set the way a button does it. */
const matches = (settings, climate) => {
  // Off is off, whatever else is filled in
  if (settings.hvac_mode === "off") return climate.state === "off";
  // When it is off, it still remembers its temperature and fan speed
  if (climate.state === "off") return false;
  return Object.entries(settings).every(([key, value]) => {
    if (!hasSetting(key, value, climate)) return true;
    if (key === "hvac_mode") return climate.state === value;
    const actual = climate.attributes[key];
    return key === "temperature"
      ? actual != null && Number(actual) === Number(value)
      : actual === value;
  });
};

/** When to color a button, without a choice. */
const standardWhen = ({ type }) => ({ set: "match", toggle: "any_on" })[type] ?? "never";
/** When to color a button. Before version 1.5.0 there was only an entity. */
const whenOf = (button) =>
  button.color_when ??
  (button.type !== "set" && button.color_entity ? "entity" : standardWhen(button));

const hasState = (hass, { color_entity, color_state }) => {
  const state = hass.states[color_entity]?.state;
  const wanted = [color_state ?? []].flat().map(String);
  return (wanted.length ? wanted : ["on", "active"]).includes(state);
};

/** The positions of the buttons to color. Of the buttons that are colored by their
 *  settings, only the one that says the most about how they are all set. */
const activeButtons = (hass, config) => {
  const active = new Set();
  let best;
  (config.buttons ?? []).forEach((button, index) => {
    const when = whenOf(button);
    const group = targetsOf(hass, config, button);
    if (when !== "match") {
      const isActive = {
        any_on: () => group.some(isOn),
        all_on: () => group.length > 0 && group.every(isOn),
        all_off: () => group.length > 0 && !group.some(isOn),
        entity: () => hasState(hass, button),
      }[when]?.();
      if (isActive) active.add(index);
      return;
    }
    const settings = settingsOf(button);
    const entries = Object.entries(settings);
    const affected = group.filter((climate) =>
      settings.hvac_mode
        ? hasSetting("hvac_mode", settings.hvac_mode, climate)
        : entries.some(([key, value]) => hasSetting(key, value, climate))
    );
    if (
      affected.length &&
      affected.every((climate) => matches(settings, climate)) &&
      entries.length > (best?.count ?? 0)
    ) {
      best = { index, count: entries.length };
    }
  });
  if (best) active.add(best.index);
  return active;
};

/** Home Assistant saves a color as a name, such as deep-purple, or as #6a1b9a. */
const cssColor = (color) =>
  /^[a-z-]+$/.test(color) ? `var(--${color}-color, ${color})` : color;

/** Black or white, whichever is easier to read on a color such as rgb(1, 2, 3). */
const textOn = (rgb) => {
  const parts = rgb.match(/[\d.]+/g)?.slice(0, 3).map(Number);
  if (!parts || !rgb.startsWith("rgb")) return "#1c1200";
  const [red, green, blue] = parts.map((x) =>
    x / 255 <= 0.04045 ? x / 255 / 12.92 : ((x / 255 + 0.055) / 1.055) ** 2.4
  );
  const light = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  return light > 0.18 ? "#1c1200" : "#ffffff";
};

/** The color of an air conditioner that is on. */
const colorOf = (climate) =>
  isOn(climate)
    ? `var(--state-climate-${climate.state}-color, var(--state-climate-heat-color, #ff8100))`
    : undefined;

/** The color Home Assistant itself has for something that is on. */
const ACTIVE_COLOR = "var(--state-active-color, #ffc107)";
const activeColorOf = (entity) =>
  `var(--state-${entity.split(".")[0].replaceAll("_", "-")}-active-color, ${ACTIVE_COLOR})`;

/* ---------- Small helpers ---------- */

const make = (tag, className, text) => {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  if (tag === "button") element.type = "button";
  return element;
};
const makeIcon = (name) => {
  const icon = make("ha-icon");
  icon.icon = name;
  return icon;
};
/** Only touch the page when something is different. */
const setText = (element, text) => {
  if (element.textContent !== text) element.textContent = text;
};
const setAttribute = (element, name, value) => {
  if (element.getAttribute(name) !== value) element.setAttribute(name, value);
};
const fire = (element, type, detail) =>
  element.dispatchEvent(new CustomEvent(type, { bubbles: true, composed: true, detail }));

const formatState = (hass, state) => {
  if (!state) return "Not found";
  if (hass.formatEntityState) return hass.formatEntityState(state);
  return `${state.state} ${state.attributes.unit_of_measurement ?? ""}`.trim();
};
const nameOf = (hass, config) =>
  config.name ||
  hass.states[config.entity]?.attributes.friendly_name ||
  config.entity ||
  "Air conditioner";

/* ---------- The parts ---------- */

const PART_STYLE = `
  :host { display: block; }
  .content { display: flex; flex-direction: column; color: var(--primary-text-color); }
  h2 {
    margin: 0 0 16px; font-size: 20px; line-height: 28px; font-weight: 400;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
  button { border: 0; background: transparent; color: inherit; font: inherit; cursor: pointer; }
  button:focus-visible { outline: 2px solid var(--primary-text-color); outline-offset: -2px; }
  button:disabled { opacity: 0.5; cursor: default; }
  .shared {
    display: flex; flex-direction: column; gap: 12px; flex: none;
    width: 100%; max-width: 480px; margin: 0 auto 20px; padding-bottom: 20px;
    border-bottom: 1px solid var(--divider-color);
  }
  .shared:empty { display: none; }
  .readings { display: flex; flex-wrap: wrap; text-align: center; }
  .readings > * {
    flex: 1 1 110px; min-width: 0; box-sizing: border-box; padding: 0 4px;
    border-radius: 12px; overflow-wrap: anywhere;
  }
  .readings > button { padding: 4px; }
  .readings > button:hover { background: rgba(139, 145, 151, 0.08); }
  .shared .readings { margin-bottom: 4px; }
  .label { font-size: 14px; line-height: 20px; letter-spacing: 0.4px; opacity: 0.8; }
  .value { font-size: 20px; line-height: 28px; font-weight: 500; }
  .bar {
    display: flex; align-items: center; gap: 4px; padding: 4px; overflow-x: auto;
    scrollbar-width: none; border-radius: 28px; background: rgba(139, 145, 151, 0.1);
  }
  .bar button {
    display: inline-flex; align-items: center; justify-content: center; gap: 8px;
    flex: 1 0 auto; height: 48px; min-width: 48px; padding: 0 16px; border-radius: 24px;
    font-size: 14px; font-weight: 500; white-space: nowrap; color: var(--button-text, inherit);
    transition: background-color 180ms ease-in-out;
  }
  .bar button.small { flex: none; width: 56px; padding: 0; }
  .bar button[aria-pressed="true"] { background: var(--accent); color: var(--button-text-colored, var(--on-accent, #1c1200)); }
  .line { flex: none; width: 1px; height: 40px; background: var(--divider-color); }
  .auto {
    display: flex; align-items: center; gap: 14px; min-height: 64px; padding: 10px 16px;
    border-radius: 16px; background: rgba(139, 145, 151, 0.1); text-align: start;
    box-sizing: border-box; width: 100%;
  }
  .auto .text { flex: 1; min-width: 0; }
  .auto b { display: block; font-size: 14px; line-height: 20px; font-weight: 500; }
  .auto small {
    display: block; font-size: 12px; line-height: 18px; color: var(--secondary-text-color);
  }
  .track {
    flex: none; box-sizing: border-box; width: 44px; height: 26px; padding: 3px;
    border-radius: 13px; background: var(--disabled-color, #6f6f6f);
    transition: background-color 180ms ease-in-out;
  }
  .track::after {
    content: ""; display: block; width: 20px; height: 20px; border-radius: 10px;
    background: #fff; transition: margin 180ms ease-in-out;
  }
  .auto[aria-checked="true"] .track { background: var(--accent); }
  .auto[aria-checked="true"] .track::after { margin-inline-start: 18px; }
  more-info-climate { flex: none; }
  .problem { padding: 24px 0; text-align: center; color: var(--secondary-text-color); }
  @media (prefers-reduced-motion: reduce) {
    .bar button, .track, .track::after { transition: none; }
  }
`;

const Base = globalThis.HTMLElement ?? class {};

/** Home Assistant only loads its controls when they are needed. */
const loadControls = async () => {
  const helpers = await window.loadCardHelpers();
  helpers.importMoreInfoControl("climate");
  await Promise.race([
    customElements.whenDefined("more-info-climate"),
    new Promise((_, reject) => setTimeout(() => reject(new Error("Timeout")), 10000)),
  ]);
  return document.createElement("more-info-climate");
};

/** More or less space around a card than the dashboard gives it. */
const setSpace = (card, { space_above, space_below, space_inside }) => {
  card.style.marginTop = space_above ? `${Number(space_above)}px` : "";
  card.style.marginBottom = space_below ? `${Number(space_below)}px` : "";
  if (space_inside == null) card.style.removeProperty("--space-inside");
  else card.style.setProperty("--space-inside", `${Number(space_inside)}px`);
};

/** Run something, and show the message of Home Assistant if it fails. */
const run = async (element, task) => {
  try {
    await task();
  } catch (err) {
    fire(element, "hass-notification", { message: err?.message || "This did not work" });
  }
};

/* Each part has an element, and an update that is called with every change. */

/** Names with the state of an entity, or one of its attributes, below it. */
class Readings {
  constructor(items, canTap) {
    this.element = make("div", "readings");
    this._cells = items.map((item) => {
      const cell = make(canTap ? "button" : "div");
      const label = make("div", "label");
      const value = make("div", "value");
      cell.append(label, value);
      if (canTap) {
        cell.addEventListener("click", () =>
          fire(cell, "hass-action", {
            config: {
              entity: item.entity,
              tap_action: item.tap_action ?? { action: "more-info" },
            },
            action: "tap",
          })
        );
      }
      this.element.append(cell);
      return { item, label, value };
    });
  }

  update(hass) {
    for (const { item, label, value } of this._cells) {
      setText(label, labelOf(hass, item));
      setText(value, valueOf(hass, item));
    }
  }
}

const labelOf = (hass, { name, entity, attribute }) => {
  if (name) return name;
  const state = hass.states[entity];
  if (!state) return entity || "Choose an entity";
  if (attribute) {
    return hass.formatEntityAttributeName?.(state, attribute) ?? readable(attribute);
  }
  return state.attributes.friendly_name || entity;
};

const valueOf = (hass, { entity, attribute }) => {
  const state = hass.states[entity];
  if (!state || !attribute) return entity ? formatState(hass, state) : "–";
  const value = state.attributes[attribute];
  if (value == null) return "–";
  return hass.formatEntityAttributeValue?.(state, attribute) ?? String(value);
};

/** Give a button a color, and text that is easy to read on it. */
const colorButton = (element, color) => {
  if (!element.probe) {
    element.probe = make("span");
    element.probe.hidden = true;
    element.append(element.probe);
  }
  if (element.accent !== color) {
    element.accent = color;
    element.style.setProperty("--accent", cssColor(color));
    element.probe.style.color = cssColor(color);
  }
  // The browser knows the real color, which can come from the theme. Look every
  // time, as the theme can be loaded later or change
  const text = textOn(getComputedStyle(element.probe).color);
  if (element.style.getPropertyValue("--on-accent") !== text) {
    element.style.setProperty("--on-accent", text);
  }
};

const setTextColors = (element, { text_color, text_color_colored }) => {
  for (const [variable, color] of [
    ["--button-text", text_color],
    ["--button-text-colored", text_color_colored],
  ]) {
    if (color) element.style.setProperty(variable, cssColor(color));
  }
};

/** A button for a light and so on shows its name, if nothing else is chosen. */
const hasText = ({ type, name, icon, targets }) =>
  Boolean(name || (type === "toggle" && !icon && targets?.length));

/** The bar with buttons. */
class ButtonBar {
  constructor(config) {
    this._config = config;
    const buttons = config.buttons ?? [];
    this._hasText = buttons.some(hasText);
    this.element = make("div", "bar");
    this.element.setAttribute("role", "group");
    this._buttons = buttons.map((button, index) => this._make(button, index));
    this.element.append(...this._buttons);
    // A first button with only an icon, such as on/off, stands apart
    if (this._hasText && !hasText(buttons[0])) {
      this._buttons[0].after(make("div", "line"));
    }
  }

  _make(button, index) {
    const element = make("button", hasText(button) || !this._hasText ? "" : "small");
    if (button.icon || !hasText(button)) {
      element.append(makeIcon(button.icon || "mdi:gesture-tap-button"));
    }
    if (hasText(button)) element.append((element.text = make("span", "", button.name ?? "")));
    element.addEventListener("click", () => {
      if (button.type === "action") {
        fire(element, "hass-action", {
          config: { entity: groupOf(this._config)[0], tap_action: button.tap_action },
          action: "tap",
        });
        return;
      }
      run(element, () => press(this._hass, this._config, button));
    });
    setTextColors(element, button);
    element.dataset.index = index;
    return element;
  }

  update(hass) {
    this._hass = hass;
    const config = this._config;
    const active = activeButtons(hass, config);
    this._buttons.forEach((element, index) => {
      const button = config.buttons[index];
      const isToggle = button.type === "toggle";
      const group = targetsOf(hass, config, button);
      element.disabled = button.type !== "action" && !group.length;
      setAttribute(element, "aria-pressed", String(active.has(index)));
      const color = button.color || (isToggle && activeColorOf(button.targets?.[0] ?? ""));
      if (color && active.has(index)) colorButton(element, color);
      if (element.text) {
        setText(element.text, button.name || nameOf(hass, { entity: button.targets[0] }));
      } else {
        const turnsOn =
          button.power === "on" || (button.power !== "off" && !group.some(isOn));
        const all = isToggle
          ? (button.targets ?? []).map((entity) => `${nameOf(hass, { entity })} `).join("and ")
          : groupOf(config).length > 1
            ? "all "
            : "";
        const label =
          isToggle || button.type === "power" || !button.type
            ? `Turn ${all}${turnsOn ? "on" : "off"}`
            : `Button ${index + 1}`;
        setAttribute(element, "aria-label", label);
      }
    });
  }
}

/* ---------- The selector ---------- */

const MODE_ICONS = {
  auto: "mdi:thermostat-auto",
  cool: "mdi:snowflake",
  dry: "mdi:water-percent",
  fan_only: "mdi:fan",
  heat: "mdi:fire",
  heat_cool: "mdi:sun-snowflake-variant",
  off: "mdi:power",
};

/** What there is to choose. Without own options: those of the dropdown, or the modes of
 *  the air conditioners. */
const choicesOf = (hass, { entity, entities, options }) => {
  if (options?.length) return options;
  if (entity) {
    const all = hass.states[entity]?.attributes.options ?? [];
    return all.map((option) => ({ type: "option", option }));
  }
  const modes = (entities ?? []).flatMap((id) => hass.states[id]?.attributes.hvac_modes ?? []);
  return [...new Set(modes)]
    .filter((mode) => mode !== "off")
    .map((hvac_mode) => ({ type: "set", hvac_mode }));
};

/** The text of an option, if it has no name of its own. */
const choiceText = (hass, entity, choice) => {
  if (choice.name) return choice.name;
  if (choice.type === "option") {
    const state = hass.states[entity];
    return state && choice.option && hass.formatEntityState
      ? hass.formatEntityState(state, choice.option)
      : (choice.option ?? "");
  }
  if (choice.type === "set") {
    return Object.entries(settingsOf(choice))
      .map(([key, value]) => (key === "temperature" ? `${value}°` : readable(value)))
      .join(" ");
  }
  return choice.type === "toggle" && choice.targets?.length
    ? nameOf(hass, { entity: choice.targets[0] })
    : "";
};
const choiceIcon = ({ type, icon, hvac_mode }) =>
  icon || (type === "set" ? MODE_ICONS[hvac_mode] : undefined);

/** The position of the option that is chosen now, or -1. */
const chosenOf = (hass, { entity, entities }, choices) => {
  const state = hass.states[entity]?.state;
  const option = choices.findIndex((choice) => choice.type === "option" && choice.option === state);
  if (option >= 0) return option;
  const [first = -1] = activeButtons(hass, { entities, buttons: choices });
  return first;
};

/** The on/off button, which has the same settings as a button in the bar. Without them, it is
 *  for the air conditioners. Version 1.14.0 only had what to turn on, and if it has a color. */
const powerOf = ({ show_power, power_button, power_targets, color_power, entities }) => {
  if (!show_power) return undefined;
  if (power_button) return power_button;
  return {
    ...(power_targets?.length || !entities?.length
      ? { type: "toggle", targets: power_targets ?? [] }
      : { type: "power" }),
    icon: "mdi:power",
    color_when: color_power === false ? "never" : "any_on",
  };
};
const isSwitch = ({ type = "power" }) => type === "power" || type === "toggle";

/** If it is known to be off. The state of an action is only known with an entity. */
const isPowerOff = (hass, shared, power) => {
  if (isSwitch(power)) {
    const group = targetsOf(hass, shared, power);
    return group.length > 0 && !group.some(isOn);
  }
  return (
    whenOf(power) === "entity" &&
    !isOffline(hass.states[power.color_entity]) &&
    !hasState(hass, power)
  );
};

const SELECTOR_STYLE = `
  .selector { color: var(--primary-text-color); }
  .selector .name {
    margin-bottom: 12px; font-size: 15px; line-height: 22px; font-weight: 500;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
  .selector .name:empty { display: none; }
  .selector .bar { overflow: hidden; }
  .selector .power { flex: none; }
  .selector .power { transition: background-color 300ms, color 250ms; }
  .scroll { flex: 1; min-width: 0; overflow-x: auto; scrollbar-width: none; border-radius: 24px; }
  .scroll::-webkit-scrollbar { display: none; }
  .choices {
    position: relative; display: grid; grid-auto-flow: column; grid-auto-columns: 1fr;
    width: max-content; min-width: 100%;
  }
  .choices .glow {
    position: absolute; top: 0; bottom: 0; border-radius: 24px; background: var(--accent);
    transition: background-color 350ms, opacity 250ms;
  }
  .choices.none .glow { opacity: 0; }
  .choices.off .glow { background: rgba(139, 145, 151, 0.35); }
  .choices button { position: relative; gap: 6px; padding: 0 8px; transition: color 250ms; }
  .choices button[aria-pressed="true"] { background: transparent; }
  .choices.off button[aria-pressed="true"] { color: var(--button-text, inherit); }
  @media (prefers-reduced-motion: reduce) {
    .choices .glow, .choices button, .selector .power { transition: none !important; }
  }
`;
const WAIT_TIME = 4000; // how long something can take to change after a tap, in ms

/** One choice out of several, with a highlight that slides to it. */
class Selector {
  constructor(config) {
    this._config = config;
    this._last = -1;
    this._tapped = -1;
    this.element = make("div", "selector");
    this._bar = make("div", "bar");
    this._bar.setAttribute("role", "group");
    this._name = make("div", "name");
    this.element.append(make("style", "", SELECTOR_STYLE), this._name, this._bar);
    const power = (this._powerButton = powerOf(config));
    if (power) {
      this._power = make("button", power.name ? "power" : "small power");
      if (power.icon || !power.name) this._power.append(makeIcon(power.icon || "mdi:power"));
      if (power.name) this._power.append(make("span", "", power.name));
      setTextColors(this._power, power);
      this._power.addEventListener("click", () =>
        run(this._power, () => this._do(this._power, power))
      );
      this._bar.append(this._power);
      if (config.show_line ?? true) this._bar.append(make("div", "line"));
    }
    this._scroll = make("div", "scroll");
    this._list = make("div", "choices none");
    this._glow = make("div", "glow");
    this._scroll.append(this._list);
    this._bar.append(this._scroll);
    // Its size is only known once it is on the page, and can change
    const observer = new ResizeObserver(() => this._show("auto"));
    observer.observe(this._scroll);
    observer.observe(this._list);
  }

  /** For the buttons, an entity would be an air conditioner. Here, it is a dropdown. */
  get _shared() {
    return { entities: this._config.entities };
  }

  _make(choice, index) {
    const element = make("button");
    const { show_icons = true, show_texts = true, entity } = this._config;
    const icon = choiceIcon(choice);
    const text = choiceText(this._hass, entity, choice);
    const hasIcon = icon && show_icons;
    if (hasIcon) element.append(makeIcon(icon));
    if (text && (show_texts || !hasIcon)) element.append(make("span", "", text));
    if (!element.childNodes.length) element.append(makeIcon(icon || "mdi:gesture-tap-button"));
    element.setAttribute("aria-label", text || `Option ${index + 1}`);
    setTextColors(element, choice);
    element.addEventListener("click", () => this._choose(element, choice, index));
    return element;
  }

  _choose(element, choice, index) {
    // Slide right away, and not only when everything has changed
    this._pending = this._tapped = index;
    this._isBusy = true;
    clearTimeout(this._wait);
    this._draw();
    const stop = () => {
      if (this._pending !== index) return;
      this._pending = undefined;
      this._draw();
    };
    run(element, async () => {
      try {
        await this._turnOn(choice);
        await this._do(element, choice);
      } catch (err) {
        this._tapped = -1;
        this._isBusy = false;
        stop();
        throw err;
      }
      if (this._pending !== index) return;
      this._isBusy = false;
      this._wait = setTimeout(stop, WAIT_TIME);
      this._draw();
    });
  }

  /** Choosing something also turns it on. A mode already does that by itself. */
  async _turnOn(choice) {
    const power = this._powerButton;
    if (!this._isOff || !isSwitch(power) || this._config.turn_on === false) return;
    if (choice.type === "set" && choice.hvac_mode) return;
    await press(this._hass, this._shared, { ...power, power: "on" });
  }

  async _do(element, choice) {
    const hass = this._hass;
    if (choice.type === "option") {
      const { entity } = this._config;
      await hass.callService(entity.split(".")[0], "select_option", {
        entity_id: entity,
        option: choice.option,
      });
    } else if (choice.type === "action") {
      fire(element, "hass-action", {
        config: {
          entity: this._config.entity ?? this._config.entities?.[0],
          tap_action: choice.tap_action,
        },
        action: "tap",
      });
    } else {
      await press(hass, this._shared, choice);
    }
  }

  update(hass) {
    this._hass = hass;
    const choices = choicesOf(hass, this._config);
    const layout = JSON.stringify(choices);
    if (this._layout !== layout) {
      this._layout = layout;
      this._choices = choices;
      this._buttons = choices.map((choice, index) => this._make(choice, index));
      this._list.replaceChildren(this._glow, ...this._buttons);
      this._shown = this._pending = undefined;
      this._last = this._tapped = -1;
    }
    this._draw();
  }

  _draw() {
    const hass = this._hass;
    const config = this._config;
    const { entity, entities } = config;
    const power = this._powerButton;
    const isOff = (this._isOff = Boolean(power && isPowerOff(hass, this._shared, power)));

    const actual = chosenOf(hass, config, this._choices);
    if (this._pending === actual && !this._isBusy) this._pending = undefined;
    const tapped = this._choices[this._tapped];
    let shown = this._pending ?? actual;
    // Nothing tells whether an action was chosen, so remember that it was tapped
    if (shown < 0 && tapped?.type === "action" && whenOf(tapped) === "never") shown = this._tapped;
    // When it is off, show what was chosen before
    if (shown < 0 && isOff) shown = this._last;
    if (shown >= 0) this._last = shown;
    const isGray = isOff && this._pending === undefined;

    const choice = this._choices[shown];
    const standard =
      config.color || (entities?.length ? accentOf(hass, { entities }) : undefined) || TIMER_COLOR;
    const color =
      choice?.color ||
      (choice?.type === "set" && choice.hvac_mode && !config.color
        ? `var(--state-climate-${choice.hvac_mode.replaceAll("_", "-")}-color, ${TIMER_COLOR})`
        : standard);

    this._slide(shown);
    this._list.classList.toggle("none", shown < 0);
    this._list.classList.toggle("off", isGray);
    this._glow.style.setProperty("--accent", cssColor(color));
    this._buttons.forEach((element, index) => {
      const { type } = this._choices[index];
      element.disabled =
        type === "option"
          ? isOffline(hass.states[entity]) && hass.states[entity]?.state !== "unknown"
          : type !== "action" && !targetsOf(hass, this._shared, this._choices[index]).length;
      setAttribute(element, "aria-pressed", String(index === shown));
      if (index === shown) colorButton(element, color);
    });

    if (this._power) {
      this._power.disabled =
        power.type !== "action" && !targetsOf(hass, this._shared, power).length;
      const isActive = activeButtons(hass, { entities, buttons: [power] }).has(0);
      setAttribute(this._power, "aria-pressed", String(isActive));
      if (!power.name) {
        setAttribute(
          this._power,
          "aria-label",
          !isSwitch(power) ? "On/off" : isOff ? "Turn on" : "Turn off"
        );
      }
      colorButton(this._power, power.color || color);
    }
    const name =
      config.name ||
      hass.states[entity ?? (entities?.length === 1 ? entities[0] : undefined)]?.attributes
        .friendly_name ||
      "";
    setText(this._name, (config.show_name ?? true) ? name : "");
    setAttribute(this._bar, "aria-label", name || "Selector");
  }

  /** The side in front goes first, so that the highlight stretches on its way. */
  _slide(to) {
    const from = this._shown;
    if (to < 0 || to === from) return;
    this._shown = to;
    const count = this._buttons.length;
    const { style } = this._glow;
    const isForward = to > from;
    const ease = "cubic-bezier(0.3, 0, 0.2, 1)";
    const slide =
      `inset-inline-start ${isForward ? 420 : 220}ms ${ease}, ` +
      `inset-inline-end ${isForward ? 220 : 420}ms ${ease}, `;
    // Nothing to slide from, when it was not visible
    const isNew = from === undefined || this._list.classList.contains("none");
    style.transition = `${isNew ? "" : slide}background-color 350ms, opacity 250ms`;
    style.insetInlineStart = `${(to / count) * 100}%`;
    style.insetInlineEnd = `${((count - 1 - to) / count) * 100}%`;
    this._show(isNew ? "auto" : "smooth");
  }

  /** With many options, they scroll. Keep the chosen one in view. */
  _show(behavior) {
    const button = this._buttons?.[this._shown];
    const { scrollWidth, clientWidth } = this._scroll;
    if (!button || scrollWidth <= clientWidth) return;
    this._scroll.scrollTo({
      left: button.offsetLeft - (clientWidth - button.offsetWidth) / 2,
      behavior,
    });
  }
}

const SWITCH_ICONS = {
  automation: "mdi:robot",
  fan: "mdi:fan",
  light: "mdi:lightbulb",
  humidifier: "mdi:air-humidifier",
};

/** A wide switch with an icon and text. */
class Switch {
  constructor(config) {
    this._config = config;
    const element = (this.element = make("button", "auto"));
    element.setAttribute("role", "switch");
    if (config.color) element.style.setProperty("--accent", cssColor(config.color));
    this._icon = makeIcon();
    this._name = make("b");
    this._text = make("small");
    const text = make("span", "text");
    text.append(this._name, this._text);
    element.append(this._icon, text, make("span", "track"));
    element.addEventListener("click", () => {
      const { entity } = config;
      const isEnabled = this._hass.states[entity]?.state === "on";
      run(element, () =>
        this._hass.callService(entity.split(".")[0], isEnabled ? "turn_off" : "turn_on", {
          entity_id: entity,
        })
      );
    });
  }

  update(hass) {
    this._hass = hass;
    const { entity, name, icon, text_on, text_off } = this._config;
    const state = hass.states[entity];
    const isEnabled = state?.state === "on";
    this.element.disabled = isOffline(state);
    setAttribute(this.element, "aria-checked", String(isEnabled));
    setText(this._name, name || state?.attributes.friendly_name || entity || "Switch");
    const text = (isEnabled ? text_on : text_off) || (state && formatState(hass, state));
    setText(
      this._text,
      state ? (isOffline(state) ? formatState(hass, state) : text)
        : entity ? `${entity} was not found` : "Choose an entity in the settings of this card"
    );
    const shown =
      icon ||
      state?.attributes.icon ||
      SWITCH_ICONS[entity?.split(".")[0]] ||
      "mdi:toggle-switch-variant";
    if (this._icon.icon !== shown) this._icon.icon = shown;
  }
}

/* On touchscreens, Home Assistant puts the mode, fan and swing in one row that
 * scrolls. Two columns fit everywhere. */
const COLUMNS_STYLE = `
  .controls .controls-scroll.multiline {
    display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); box-sizing: border-box;
    width: 100%; max-width: 300px; margin: 0 auto; padding: 2px 0; overflow: visible;
  }
  .controls .controls-scroll.multiline ::slotted(*) {
    width: auto; min-width: 0; max-width: none;
  }
`;

/** The controls Home Assistant itself has for an air conditioner. */
class Controls {
  constructor(entity) {
    this._entity = entity;
    this.element = make("div");
    this._problem = make("div", "problem");
    this._problem.hidden = true;
    this.element.append(this._problem);
    this._load();
  }

  async _load() {
    try {
      const controls = await loadControls();
      this.element.append(controls);
      this._controls = controls;
      if (this._hass) this.update(this._hass);
      // The More Info Extras integration adds buttons to these controls
      await controls.updateComplete;
      controls.shadowRoot?.append(
        make("style", "", ".extras { display: none !important; }")
      );
    } catch (err) {
      console.warn("CustomCards: the normal controls could not be loaded", err);
      this._failed = true;
      if (this._hass) this.update(this._hass);
    }
  }

  /** Home Assistant can draw this part again, so look every time. */
  async _arrange() {
    await this._controls.updateComplete;
    const container = this._controls.shadowRoot?.querySelector(
      "ha-more-info-control-select-container"
    );
    if (!container || container.hasColumns) return;
    container.hasColumns = true;
    await container.updateComplete;
    container.shadowRoot?.append(make("style", "", COLUMNS_STYLE));
  }

  update(hass) {
    this._hass = hass;
    const state = hass.states[this._entity];
    if (this._controls) {
      this._controls.hass = hass;
      this._controls.stateObj = state;
      this._arrange();
    }
    const problem = !this._entity
      ? "Choose an air conditioner in the settings of this card"
      : !state
        ? `${this._entity} was not found`
        : this._failed
          ? "The controls could not be loaded"
          : "";
    setText(this._problem, problem);
    this._problem.hidden = !problem;
  }
}

/** The color of the air conditioner that is on. */
const accentOf = (hass, config) =>
  colorOf(hass.states[config.entity]) ??
  colorOf(online(hass, config).find(isOn)) ??
  "var(--state-climate-heat-color, #ff8100)";

const setAccent = (element, accent) => {
  if (element.style.getPropertyValue("--accent") !== accent) {
    element.style.setProperty("--accent", accent);
  }
};

/** Everything of the climate card. Used in its pop-up and in the card itself. */
class ClimateContent extends Base {
  connectedCallback() {
    this._update();
  }

  setConfig(config) {
    this._config = config;
    this._content = undefined;
    this._update();
  }

  set hass(hass) {
    this._hass = hass;
    this._update();
  }

  _build() {
    const config = this._config;
    const root = this.shadowRoot ?? this.attachShadow({ mode: "open" });
    this._content = make("div", "content");
    this._title = config.show_name === false ? undefined : make("h2");
    if (this._title) this._content.append(this._title);

    this._parts = [];
    const readings = [
      { name: "Energy used today", entity: config.energy },
      { name: "Power draw now", entity: config.power },
    ].filter(({ entity }) => entity);
    if (readings.length) this._parts.push(new Readings(readings));
    if (config.buttons?.length) this._parts.push(new ButtonBar(config));
    if (config.auto_off) {
      this._parts.push(
        new Switch({
          entity: config.auto_off,
          name: "Turn off automatically",
          icon: "mdi:timer-outline",
          text_on:
            config.auto_off_text ||
            this._hass.states[config.auto_off]?.attributes.friendly_name,
          text_off:
            groupOf(config).length > 1
              ? "They stay on until you turn them off"
              : "Stays on until you turn it off",
        })
      );
    }
    const shared = make("div", "shared");
    shared.append(...this._parts.map(({ element }) => element));
    // Keep the controls while other settings are changed
    if (this._controls?._entity !== config.entity) {
      this._controls = new Controls(config.entity);
    }
    this._content.append(shared, this._controls.element);
    root.replaceChildren(make("style", "", PART_STYLE), this._content);
  }

  _update() {
    const hass = this._hass;
    const config = this._config;
    if (!hass || !config) return;
    if (!this._content) this._build();
    if (this._title) setText(this._title, nameOf(hass, config));
    setAccent(this._content, accentOf(hass, config));
    for (const part of [...this._parts, this._controls]) part.update(hass);
  }
}

/* ---------- The pop-up ---------- */

/* Like Home Assistant: on a small screen, a pop-up is a sheet from the bottom that can be
 * swiped down. Everywhere, the top stays in the same place, however much is in it. */
const SHEET = "(max-width: 870px), (max-height: 500px)";
const SHEET_TIME = 300; // ms

const DIALOG_STYLE = `
  dialog {
    box-sizing: border-box; width: min(580px, 100vw - 32px); max-width: none;
    margin: 40px auto auto; max-height: calc(100dvh - 80px); padding: 0; border: 0; overflow: hidden;
    border-radius: var(--ha-dialog-border-radius, 28px);
    background: var(--ha-dialog-surface-background,
      var(--mdc-theme-surface, var(--card-background-color, #fff)));
    color: var(--primary-text-color);
    box-shadow: 0 8px 32px rgba(0, 0, 0, 0.4);
    font-family: var(--ha-font-family-body, Roboto, sans-serif);
  }
  dialog[open] { display: flex; flex-direction: column; animation: show 180ms ease-out; }
  dialog::backdrop { background: rgba(0, 0, 0, 0.5); }
  dialog:focus { outline: none; }
  @keyframes show { from { opacity: 0; transform: translateY(16px); } }
  header { display: flex; align-items: center; gap: 4px; padding: 12px 12px 4px; flex: none; }
  h2 {
    flex: 1; min-width: 0; margin: 0; font-size: 22px; line-height: 28px; font-weight: 400;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
  .close {
    flex: none; width: 48px; height: 48px; border: 0; border-radius: 24px;
    background: transparent; color: inherit; cursor: pointer;
  }
  .close:focus-visible { outline: 2px solid var(--primary-text-color); outline-offset: -2px; }
  .scroll {
    overflow-y: auto; overscroll-behavior: contain;
    padding: 12px 24px max(24px, env(safe-area-inset-bottom));
  }
  .handle { display: none; }
  @keyframes slide { from { transform: translateY(100%); } }
  @media ${SHEET} {
    dialog {
      --top: max(var(--safe-area-inset-top, env(safe-area-inset-top, 0px)), 48px);
      width: 100vw; height: calc(100dvh - var(--top)); max-height: none;
      margin: var(--top) 0 0; border-end-start-radius: 0; border-end-end-radius: 0;
    }
    dialog[open] { animation: slide ${SHEET_TIME}ms ease-out; }
    dialog.moving, dialog.moving::backdrop {
      transition: transform ${SHEET_TIME}ms ease-out, opacity ${SHEET_TIME}ms ease-out;
    }
    dialog.closing { transform: translateY(100%) !important; }
    dialog.closing::backdrop { opacity: 0; }
    .handle {
      display: block; position: absolute; top: 6px; left: 50%; width: 40px; height: 4px;
      margin-left: -20px; border-radius: 2px; background: var(--divider-color);
      pointer-events: none;
    }
    .scroll { flex: 1; }
  }
  @media (prefers-reduced-motion: reduce) { dialog[open] { animation: none; } }
`;

/** Open a pop-up, the way Home Assistant opens its own. */
const showPopup = (node, hass, title, create) =>
  fire(node, "show-dialog", {
    dialogTag: DIALOG,
    dialogImport: () => Promise.resolve(),
    dialogParams: { hass, title, create },
  });

/** Parts that do something themselves when you drag them. */
const DRAGGABLE = new Set([
  "ha-control-slider",
  "ha-slider",
  "ha-control-switch",
  "ha-control-circular-slider",
  "ha-state-control-cover",
  "ha-hs-color-picker",
  "ha-map",
  "ha-chart-base",
  "input",
]);

/** Is this touch for something in the pop-up, and not for the pop-up itself? */
const isForContent = (path, dialog) =>
  path
    .slice(0, path.indexOf(dialog))
    .some((node) => node.scrollTop > 0 || DRAGGABLE.has(node.localName));

/** Close a pop-up by swiping it down. */
const addSwipe = (dialog, close) => {
  let start; // where and when the finger came down
  let last;
  let isDragging;

  const stop = () => {
    document.removeEventListener("touchmove", move);
    document.removeEventListener("touchend", end);
    document.removeEventListener("touchcancel", cancel);
  };
  const back = () => {
    if (!isDragging) return;
    isDragging = false;
    dialog.classList.add("moving");
    dialog.style.transform = "";
    setTimeout(() => dialog.classList.remove("moving"), SHEET_TIME);
  };
  const cancel = () => {
    stop();
    back();
  };
  const pointOf = ({ touches: [{ clientX: x, clientY: y }], timeStamp: time }) => ({ x, y, time });
  const move = (ev) => {
    if (ev.touches.length > 1) return cancel();
    last = pointOf(ev);
    const down = last.y - start.y;
    if (!isDragging) {
      // The first movement decides: scrolling up or sideways is for the content
      if (down <= Math.abs(last.x - start.x)) return stop();
      isDragging = true;
    }
    if (ev.cancelable) ev.preventDefault();
    dialog.style.transform = `translateY(${Math.max(0, down)}px)`;
  };
  const end = (ev) => {
    stop();
    if (!isDragging) return;
    const down = last.y - start.y;
    const isMoving = ev.timeStamp - last.time < 100;
    const speed = isMoving ? down / Math.max(1, last.time - start.time) : 0; // px per ms
    if (speed > 0.5 || down > dialog.offsetHeight / 2) {
      isDragging = false;
      close();
    } else back();
  };

  dialog.addEventListener(
    "touchstart",
    (ev) => {
      if (ev.touches.length > 1) return cancel();
      if (!matchMedia(SHEET).matches || isForContent(ev.composedPath(), dialog)) return;
      // Not also for a pop-up that this one is in
      ev.stopPropagation();
      start = last = pointOf(ev);
      isDragging = false;
      document.addEventListener("touchmove", move, { passive: false });
      document.addEventListener("touchend", end);
      document.addEventListener("touchcancel", cancel);
    },
    { passive: true }
  );
  dialog.addEventListener("close", stop);
};

class PopupDialog extends Base {
  /** Called by Home Assistant, which also gives us `hass` from then on. */
  async showDialog(params) {
    this._hass ??= params.hass;
    // The first time, we are only added to the page right after this call
    await Promise.resolve();
    // A card in a pop-up can open another one, which then takes its place
    const isOpen = this._dialog?.open;
    if (!isOpen) this._build();
    else this._stay();
    this._fill(params);
    if (!isOpen) this._dialog.showModal();
    this._dialog.focus();
  }

  /** Also called by Home Assistant, for the back button. */
  closeDialog() {
    if (this._dialog?.open) this._close();
    return true;
  }

  _close() {
    const dialog = this._dialog;
    if (
      !matchMedia(SHEET).matches ||
      matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      dialog.close();
      return;
    }
    // Let it slide down first
    dialog.classList.add("moving", "closing");
    clearTimeout(this._closing);
    this._closing = setTimeout(() => dialog.close(), SHEET_TIME);
  }

  /** It was closing, but is needed again. */
  _stay() {
    clearTimeout(this._closing);
    this._dialog.classList.remove("moving", "closing");
    this._dialog.style.transform = "";
  }

  set hass(hass) {
    this._hass = hass;
    if (this._dialog?.open && this._content) this._content.hass = hass;
  }

  get hass() {
    return this._hass;
  }

  _build() {
    const root = this.shadowRoot ?? this.attachShadow({ mode: "open" });
    const dialog = (this._dialog = make("dialog"));
    dialog.tabIndex = -1;
    dialog.setAttribute("aria-labelledby", "title");
    dialog.addEventListener("close", (ev) => {
      // Not from something inside the pop-up
      if (ev.target !== dialog) return;
      clearTimeout(this._closing);
      this._content = undefined;
      dialog.remove();
      fire(this, "dialog-closed", { dialog: this.localName });
    });
    dialog.addEventListener("click", (ev) => {
      // Only the area around the pop-up is the dialog element itself
      if (ev.target === dialog) this._close();
    });
    addSwipe(dialog, () => this._close());
    const header = make("header");
    const close = make("button", "close");
    close.setAttribute("aria-label", "Close");
    close.append(makeIcon("mdi:close"));
    close.addEventListener("click", () => this._close());
    this._title = make("h2");
    this._title.id = "title";
    header.append(close, this._title);
    this._scroll = make("div", "scroll");
    dialog.append(make("div", "handle"), header, this._scroll);
    root.replaceChildren(make("style", "", DIALOG_STYLE), dialog);
  }

  _fill({ title, create }) {
    setText(this._title, title || "");
    this._content = create();
    this._content.hass = this._hass;
    this._scroll.replaceChildren(this._content);
    this._scroll.scrollTop = 0;
  }
}

/* ---------- The card ---------- */

const isPopup = (config) => config.display === "popup";

const CARD_STYLE = `
  :host { display: block; height: 100%; }
  ha-card { height: 100%; box-sizing: border-box; overflow: hidden; }
  ha-card.full { padding: var(--space-inside, 20px) 16px; }
  button {
    display: flex; align-items: center; gap: 10px; box-sizing: border-box;
    width: 100%; height: 100%; min-height: 56px; padding: 10px; border: 0;
    background: transparent; color: var(--primary-text-color); font: inherit;
    text-align: start; cursor: pointer; border-radius: inherit;
  }
  button:hover { background: rgba(139, 145, 151, 0.08); }
  button:focus-visible { outline: 2px solid var(--primary-color); outline-offset: -2px; }
  .icon {
    position: relative; flex: none; display: grid; place-items: center;
    width: 36px; height: 36px; border-radius: 18px; overflow: hidden;
    color: var(--color); --mdc-icon-size: 24px;
  }
  .icon::before {
    content: ""; position: absolute; inset: 0; background: var(--color); opacity: 0.2;
  }
  .icon ha-icon { position: relative; display: flex; }
  .text { flex: 1; min-width: 0; }
  .text span {
    display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    letter-spacing: 0.1px;
  }
  .name { font-size: 14px; line-height: 20px; font-weight: 500; }
  .state { font-size: 12px; line-height: 16px; }
`;

class ClimateCard extends Base {
  static getConfigElement() {
    const editor = make(EDITOR);
    editor.definition = CLIMATE_EDITOR;
    return editor;
  }

  static getStubConfig(hass) {
    const entity = Object.keys(hass.states).find((id) => id.startsWith("climate."));
    return {
      entity: entity ?? "",
      buttons: [{ type: "power", icon: "mdi:power" }],
    };
  }

  setConfig(config) {
    if (config.entity && !config.entity.startsWith("climate.")) {
      throw new Error("Choose an air conditioner (a climate entity)");
    }
    if (config.buttons && !Array.isArray(config.buttons)) {
      throw new Error("The buttons must be a list");
    }
    this._config = config;
    // What was drawn for the other way of showing it cannot be used
    if (this._card && this._isPopup !== isPopup(config)) this._card = undefined;
    if (this._card && !this._isPopup) this._content.setConfig(config);
    setSpace(this, isPopup(config) ? {} : config);
    if (this._hass) this._update();
  }

  set hass(hass) {
    this._hass = hass;
    if (this._config) this._update();
  }

  getCardSize() {
    return isPopup(this._config) ? 1 : 11;
  }

  getGridOptions() {
    return isPopup(this._config)
      ? { columns: 6, rows: 1, min_columns: 4, min_rows: 1 }
      : { columns: 12, rows: "auto", min_columns: 6 };
  }

  _build() {
    const root = this.shadowRoot ?? this.attachShadow({ mode: "open" });
    this._isPopup = isPopup(this._config);
    const card = (this._card = make("ha-card", this._isPopup ? "" : "full"));
    root.replaceChildren(make("style", "", CARD_STYLE), card);
    if (!this._isPopup) {
      this._content = make(`${CARD}-content`);
      this._content.setConfig(this._config);
      card.append(this._content);
      return;
    }
    const button = make("button");
    button.setAttribute("aria-haspopup", "dialog");
    button.addEventListener("click", () => this._open());
    this._icon = makeIcon("mdi:air-conditioner");
    const icon = make("span", "icon");
    icon.append(this._icon);
    this._name = make("span", "name");
    this._state = make("span", "state");
    const text = make("span", "text");
    text.append(this._name, this._state);
    button.append(icon, text);
    card.append(button);
  }

  _open() {
    if (!this._hass.states[this._config.entity]) return;
    const config = this._config;
    showPopup(this, this._hass, nameOf(this._hass, config), () => {
      const content = make(`${CARD}-content`);
      // The name is already in the header
      content.setConfig({ ...config, show_name: false });
      return content;
    });
  }

  _update() {
    if (!this._card) this._build();
    const hass = this._hass;
    if (!this._isPopup) {
      this._content.hass = hass;
      return;
    }
    const config = this._config;
    const climate = hass.states[config.entity];
    setText(this._name, nameOf(hass, config));
    let state = config.entity ? formatState(hass, climate) : "Choose an air conditioner";
    if (isOn(climate) && climate.attributes.temperature != null) {
      const temperature =
        hass.formatEntityAttributeValue?.(climate, "temperature") ??
        climate.attributes.temperature;
      state += `, ${temperature}`;
    }
    setText(this._state, state);
    const icon = config.icon || climate?.attributes.icon || "mdi:air-conditioner";
    if (this._icon.icon !== icon) this._icon.icon = icon;
    this._card.style.setProperty(
      "--color",
      colorOf(climate) ?? "var(--state-inactive-color, #9e9e9e)"
    );
  }
}

/* ---------- The parts as cards ---------- */

const PART_CARD_STYLE = `${PART_STYLE}
  ha-card.plain {
    background: none; border: none; box-shadow: none; backdrop-filter: none;
    border-radius: 0;
  }
  ha-card:not(.plain) { padding: var(--space-inside, 16px) 16px; }
  .separator { margin: 8px auto; border-radius: 99px; background: var(--accent, var(--divider-color)); }
`;

/* ---------- The timer ---------- */

/** A time as 300, "0:05:00" or { minutes: 5 }, in seconds. */
const secondsOf = (time) => {
  if (time == null || time === "") return 0;
  if (typeof time === "object") {
    const { days = 0, hours = 0, minutes = 0, seconds = 0 } = time;
    const all = ((Number(days) * 24 + Number(hours)) * 60 + Number(minutes)) * 60;
    return Math.round(all + Number(seconds)) || 0;
  }
  if (!String(time).includes(":")) return Math.round(Number(time)) || 0;
  // Home Assistant can write "1 day, 2:00:00"
  const [clock, days = 0] = String(time).split(/ days?, /).reverse();
  const [hours, minutes, seconds = 0] = clock.split(":").map(Number);
  return secondsOf({ days, hours, minutes, seconds });
};
const two = (number) => String(number).padStart(2, "0");
const partsOf = (seconds) => ({
  hours: Math.floor(seconds / 3600),
  minutes: Math.floor(seconds / 60) % 60,
  seconds: seconds % 60,
});
/** The way Home Assistant writes a time, such as 00:05:00. */
const clockOf = (seconds) => Object.values(partsOf(seconds)).map(two).join(":");
/** The way people write a time: 30 sec, 5 min, 1.5 h or 1:20 h. */
const shortTime = (time) => {
  const { hours, minutes, seconds } = partsOf(time);
  if (time < 60) return `${time} sec`;
  if (!hours) return seconds ? `${minutes}:${two(seconds)} min` : `${minutes} min`;
  if (seconds) return `${hours}:${two(minutes)}:${two(seconds)} h`;
  return minutes % 30 ? `${hours}:${two(minutes)} h` : `${hours + minutes / 60} h`;
};
/** What is on the digits. Without hours, there can be more than 99 minutes. */
const digitsOf = (time, withHours) => {
  const { hours, minutes, seconds } = partsOf(time);
  return [
    ...(withHours ? [["hours", two(hours)]] : []),
    ["minutes", two(withHours ? minutes : hours * 60 + minutes)],
    ["seconds", two(seconds)],
  ];
};

/** Change a time by tapping a digit. Undefined if that is not possible. */
const stepTime = (time, step, withHours) => {
  const next = time + step;
  // Two digits for the largest number. Less is always possible
  const most = withHours ? 99 * 3600 + 3599 : 99 * 60 + 59;
  return next < 0 || (step > 0 && next > most) ? undefined : next;
};

const TIMER_COLOR = "var(--state-climate-heat-color, #ff8100)";
const UP_TIME = 60000; // how long it shows that the time is up, in ms
const FLIP_TIME = 220; // for each half, in ms

const TIMER_STYLE = `
  .timer {
    /* Cards can be see-through, but the halves in front must hide the ones behind */
    --behind: var(--primary-background-color, #fff);
    --tile: var(--card-background-color, #fff);
    display: flex; flex-direction: column; align-items: center; gap: 20px;
    color: var(--primary-text-color); text-align: center;
  }
  .timer .name { font-size: 16px; line-height: 24px; font-weight: 500; }
  .timer .about { margin-top: 2px; font-size: 14px; line-height: 20px; opacity: 0.75; }
  .digits { width: 100%; container-type: inline-size; }
  .groups {
    --w: min(var(--max), (100cqw - var(--gaps)) / var(--count));
    display: flex; justify-content: center; align-items: flex-start;
  }
  .group > div { display: flex; gap: 4px; }
  .group p { margin: 8px 0 0; font-size: 13px; line-height: 18px; opacity: 0.75; }
  .digit {
    position: relative; flex: none; width: var(--w); height: calc(var(--w) * 1.46);
    font-size: calc(var(--w) * 0.97); font-weight: 500; perspective: 320px;
    font-variant-numeric: tabular-nums;
  }
  .digit > span {
    position: absolute; left: 0; right: 0; height: calc(50% - 1px); overflow: hidden;
    backface-visibility: hidden; background-color: var(--behind);
    background-image: linear-gradient(var(--shade), var(--shade)),
      linear-gradient(var(--tile), var(--tile));
  }
  .digit i {
    display: block; height: calc(var(--w) * 1.46); line-height: calc(var(--w) * 1.46);
    font-style: normal;
  }
  .digit .top {
    top: 0; border-radius: 14px 14px 3px 3px;
    --shade: color-mix(in srgb, var(--primary-text-color) 11%, transparent);
  }
  .digit .low {
    bottom: 0; border-radius: 3px 3px 14px 14px;
    --shade: color-mix(in srgb, var(--primary-text-color) 7%, transparent);
  }
  .digit .low i { margin-top: calc(var(--w) * -0.73 - 1px); }
  .digit .top.flap { transform-origin: 50% 100%; transform: rotateX(-90deg); }
  .digit .low.flap { transform-origin: 50% 0; }
  .step {
    display: none; position: absolute; z-index: 1; left: 0; right: 0; height: 50%;
    width: 100%; padding: 0; touch-action: manipulation; user-select: none;
    -webkit-tap-highlight-color: transparent;
  }
  .step.more { top: 0; border-radius: 14px 14px 3px 3px; }
  .step.less { bottom: 0; border-radius: 3px 3px 14px 14px; }
  .can-set .step { display: block; }
  @media (hover: hover) { .step:hover { background: rgba(139, 145, 151, 0.15); } }
  .step:active { background: rgba(139, 145, 151, 0.3); }
  .up .digit { color: var(--accent); }
  .timer .bar { align-self: stretch; overflow: hidden; }
  .timer .bar .round { flex: none; width: 48px; padding: 0; }
  .timer .bar .round.active { background: var(--accent); color: var(--on-accent, #1c1200); }
  .times {
    flex: 1; min-width: 0; display: flex; gap: 4px; overflow-x: auto; scrollbar-width: none;
    border-radius: 24px;
  }
  .times::-webkit-scrollbar { display: none; }
  .timer .times button { min-width: 48px; padding: 0 10px; }
  .timer .times button[aria-pressed="true"] {
    background: rgba(139, 145, 151, 0.35); color: inherit;
  }
`;

/** One digit, which flips to another one like an old clock. */
class Digit {
  constructor(value) {
    this._value = value;
    this.element = make("div", "digit");
    // Behind: the new top and the old bottom. In front: the two halves that move
    [this._top, this._low, this._topFlap, this._lowFlap] = ["top", "low", "top flap", "low flap"].map(
      (name) => {
        const half = make("span", name);
        half.setAttribute("aria-hidden", "true");
        half.append(make("i", "", value));
        this.element.append(half);
        return half;
      }
    );
  }

  set(value) {
    const old = this._value;
    if (value === old) return;
    this._value = value;
    setText(this._top.firstChild, value);
    setText(this._low.firstChild, old);
    setText(this._topFlap.firstChild, old);
    setText(this._lowFlap.firstChild, value);
    this._flips?.forEach((flip) => flip.cancel());
    // Once it has flipped, there is nothing left of the old one
    const clean = () => setText(this._low.firstChild, this._value);
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      clean();
      return;
    }
    const top = this._topFlap.animate(
      [{ transform: "rotateX(0)" }, { transform: "rotateX(-90deg)" }],
      { duration: FLIP_TIME, easing: "ease-in" }
    );
    const low = this._lowFlap.animate(
      [{ transform: "rotateX(90deg)" }, { transform: "rotateX(0)" }],
      { duration: FLIP_TIME, delay: FLIP_TIME, easing: "ease-out", fill: "backwards" }
    );
    low.onfinish = clean;
    this._flips = [top, low];
  }
}

class Timer {
  constructor(config) {
    this._config = config;
    this._times = (config.times ?? [])
      .map((item) => ({ time: secondsOf(item?.duration ?? item), name: item?.name }))
      .filter(({ time }) => time > 0);
    const element = (this.element = make("div", "timer"));
    element.append(make("style", "", TIMER_STYLE));
    if (config.show_title ?? true) {
      const title = make("div");
      this._name = make("div", "name");
      this._about = make("div", "about");
      title.append(this._name, this._about);
      element.append(title);
    }
    const digits = make("div", "digits");
    digits.setAttribute("role", "group");
    this._groups = make("div", "groups");
    digits.append(this._groups);
    element.append(digits);
    if (config.show_buttons ?? true) element.append(this._makeBar());
  }

  _makeBar() {
    const bar = make("div", "bar");
    bar.setAttribute("role", "group");
    const round = (icon, action) => {
      const button = make("button", "round");
      button.icon = makeIcon(icon);
      button.append(button.icon);
      button.addEventListener("click", () => run(button, action));
      return button;
    };
    this._play = round("mdi:play", () => this._toggle());
    this._cancel = round("mdi:close", () => this._stop());
    setAttribute(this._cancel, "aria-label", "Cancel");
    bar.append(this._play, this._cancel);
    if (!this._times.length) return bar;
    const times = make("div", "times");
    this._quick = this._times.map(({ time, name }) => {
      const button = make("button", "", name || shortTime(time));
      button.addEventListener("click", () => run(button, () => this._choose(time)));
      return button;
    });
    times.append(...this._quick);
    bar.append(make("div", "line"), times);
    return bar;
  }

  /** Tapping the top half of a digit makes it one more, and the bottom half one less. */
  _makeSteps(seconds, name) {
    const amount = seconds / { hours: 3600, minutes: 60, seconds: 1 }[name];
    return [["more", seconds], ["less", -seconds]].map(([word, step]) => {
      const button = make("button", `step ${word}`);
      button.setAttribute("aria-label", `${amount} ${name} ${word}`);
      button.addEventListener("click", () => {
        if (this._state?.state !== "idle") return;
        const shown = Date.now() < this._upUntil ? 0 : this._total;
        const next = stepTime(shown, step, this._config.show_hours);
        if (next === undefined) return;
        this._chosen = next;
        this._upUntil = 0;
        this._draw();
      });
      return button;
    });
  }

  get _state() {
    return this._hass.states[this._config.entity];
  }

  _call(service, data) {
    this._upUntil = 0;
    return this._hass.callService("timer", service, { entity_id: this._config.entity, ...data });
  }

  _start(time) {
    return this._call("start", time ? { duration: clockOf(time) } : {});
  }

  /** The time it starts with: the chosen one, or otherwise the one of the timer, also if
   *  that is 0. */
  get _total() {
    const own = secondsOf(this._state?.attributes.duration);
    return this._state?.state === "idle" ? (this._chosen ?? own) : own;
  }

  _toggle() {
    const { state } = this._state;
    if (state === "active") return this._call("pause");
    // Without a time, it goes on where it was
    return this._start(state === "paused" ? undefined : this._total);
  }

  async _stop() {
    if (this._state.state !== "idle") await this._call("cancel");
    this._chosen = undefined;
    this._upUntil = 0;
    this._draw();
  }

  async _choose(time) {
    const { state } = this._state;
    if (state === "active" || this._config.start_right_away) return this._start(time);
    if (state === "paused") await this._call("cancel");
    this._picked = this._chosen = time;
    this._upUntil = 0;
    this._draw();
  }

  update(hass) {
    this._hass = hass;
    const timer = this._state;
    const end = Date.parse(timer?.attributes.finishes_at);
    if (timer?.state === "idle") {
      // After it ran, it goes back to its own time, whoever stopped it
      if (this._ran !== undefined) this._chosen = this._picked;
      // Someone set the timer to another time, which matters more than what was tapped
      const own = timer.attributes.duration;
      if (this._own !== undefined && this._own !== own) this._chosen = undefined;
      this._own = own;
    } else {
      this._picked = undefined;
    }
    // Home Assistant does not tell that the time is up, only that it is not running
    if (timer?.state === "idle" && this._end && Date.now() >= this._end - 1500) {
      this._upUntil = this._end + UP_TIME;
      // For as long as it shows that the time is up, play starts the same time again
      this._chosen = this._ran;
    }
    this._ran =
      timer && timer.state !== "idle" ? secondsOf(timer.attributes.duration) : undefined;
    if (timer?.state !== "idle") this._upUntil = 0;
    this._end = timer?.state === "active" ? end : undefined;
    this._draw();
  }

  _draw() {
    clearTimeout(this._next);
    const config = this._config;
    const timer = this._state;
    const state = timer?.state;
    const now = Date.now();
    const isKnown = ["idle", "active", "paused"].includes(state);
    const isUp = state === "idle" && now < this._upUntil;
    if (this._upUntil && !isUp) {
      this._upUntil = 0;
      this._chosen = undefined;
    }
    const ms = state === "active" ? Math.max(0, this._end - now) : 0;
    const left = {
      active: () => Math.ceil(ms / 1000),
      paused: () => secondsOf(timer.attributes.remaining),
      idle: () => (isUp ? 0 : this._total),
    }[state]?.() ?? 0;

    this.element.classList.toggle("up", isUp);
    this.element.classList.toggle("can-set", state === "idle" && (config.show_buttons ?? true));
    this._drawDigits(left);
    if (this._name) {
      setText(this._name, config.name || timer?.attributes.friendly_name || config.entity || "Timer");
      setText(
        this._about,
        !isKnown
          ? timer
            ? "Not available"
            : "Choose a timer"
          : isUp
            ? "Time is up"
            : { idle: "Not started", paused: "Paused", active: `Ready at ${this._clock()}` }[state]
      );
    }
    if (this._play) {
      const isActive = state === "active";
      const icon = isActive ? "mdi:pause" : "mdi:play";
      if (this._play.icon.icon !== icon) this._play.icon.icon = icon;
      setAttribute(
        this._play,
        "aria-label",
        isActive ? "Pause" : state === "paused" ? "Continue" : "Start"
      );
      this._play.classList.toggle("active", isActive && (config.color_button ?? true));
      colorButton(this._play, config.color || TIMER_COLOR);
      this._play.disabled = !isKnown || (state === "idle" && !this._total);
      this._cancel.disabled = !isKnown || (state === "idle" && !isUp);
      this._quick?.forEach((button, index) => {
        button.disabled = !isKnown;
        setAttribute(button, "aria-pressed", String(this._times[index].time === this._total));
      });
    }

    // Draw again when the next second starts, for as long as it is on the page
    const wait = ms > 0 ? (ms % 1000) + 5 : isUp ? this._upUntil - now + 5 : 0;
    if (wait && this.element.isConnected) {
      this._next = setTimeout(() => this.element.isConnected && this._draw(), wait);
    }
  }

  _drawDigits(left) {
    const withHours = this._config.show_hours;
    const groups = digitsOf(left, withHours);
    const layout = groups.map(([, text]) => text.length).join();
    if (this._layout !== layout) {
      this._layout = layout;
      this._digits = groups.map(([, text]) => [...text].map((value) => new Digit(value)));
      const count = this._digits.flat().length;
      const gap = withHours ? 12 : 20;
      const gaps = (groups.length - 1) * gap + (count - groups.length) * 4;
      this._groups.style.cssText = `--count: ${count}; --gaps: ${gaps}px; --max: ${withHours ? 52 : 74}px; gap: ${gap}px`;
      this._groups.replaceChildren(
        ...groups.map(([name], index) => {
          const group = make("div", "group");
          const row = make("div");
          row.append(
            ...this._digits[index].map(({ element }, i, { length }) => {
              const unit = { hours: 3600, minutes: 60, seconds: 1 }[name];
              element.append(...this._makeSteps(unit * 10 ** (length - 1 - i), name));
              return element;
            })
          );
          group.append(row);
          if (this._config.show_labels ?? true) group.append(make("p", "", name));
          return group;
        })
      );
    }
    groups.forEach(([, text], index) =>
      [...text].forEach((value, i) => this._digits[index][i].set(value))
    );
    setAttribute(
      this._groups.parentElement,
      "aria-label",
      groups.map(([name, text]) => `${Number(text)} ${name}`).join(", ")
    );
  }

  /** When it is ready, written the way chosen in Home Assistant. */
  _clock() {
    const { locale, config } = this._hass;
    const format = locale?.time_format;
    const options = { hour: "numeric", minute: "2-digit" };
    if (format === "12" || format === "24") options.hourCycle = format === "12" ? "h12" : "h23";
    if (locale?.time_zone === "server") options.timeZone = config.time_zone;
    return new Date(this._end).toLocaleTimeString(
      format === "system" ? undefined : locale?.language,
      options
    );
  }
}

const firstOf = (hass, ...domains) =>
  Object.keys(hass.states).find((id) => domains.includes(id.split(".")[0])) ?? "";

/** A card with one part. Without a background, so that they look like one card. */
class PartCard extends Base {
  static getConfigElement() {
    const editor = make(EDITOR);
    editor.definition = this.definition;
    return editor;
  }

  setConfig(config) {
    for (const key of ["buttons", "items", "times", "options"]) {
      if (config[key] && !Array.isArray(config[key])) {
        throw new Error(`The ${key} must be a list`);
      }
    }
    this._config = config;
    this._card = undefined;
    setSpace(this, config);
    this._update();
  }

  set hass(hass) {
    this._hass = hass;
    this._update();
  }

  connectedCallback() {
    this._update();
  }

  getCardSize() {
    return 1;
  }

  getGridOptions() {
    return { columns: 12, rows: "auto", min_columns: 3 };
  }

  _update() {
    const hass = this._hass;
    const config = this._config;
    if (!hass || !config) return;
    if (!this._card) {
      const root = this.shadowRoot ?? this.attachShadow({ mode: "open" });
      this._card = make("ha-card", config.background ? "" : "plain");
      this._part = this._makePart(config);
      this._card.append(this._part.element);
      root.replaceChildren(make("style", "", PART_CARD_STYLE), this._card);
    }
    this._part.update(hass);
  }
}

class StatusCard extends PartCard {
  static getStubConfig(hass) {
    return { items: [{ entity: firstOf(hass, "sensor") }] };
  }

  _makePart({ items }) {
    return new Readings(items?.length ? items : [{}], true);
  }
}

class ButtonBarCard extends PartCard {
  static getStubConfig(hass) {
    const entity = firstOf(hass, "light", "switch", "input_boolean", "fan");
    return { buttons: [{ type: "toggle", ...(entity ? { targets: [entity] } : {}) }] };
  }

  _makePart(config) {
    return new ButtonBar(config);
  }

  _update() {
    super._update();
    if (!this._card) return;
    const isForClimate = this._config.entities?.length;
    setAccent(this._card, isForClimate ? accentOf(this._hass, this._config) : ACTIVE_COLOR);
  }
}

class SelectorCard extends PartCard {
  static getStubConfig(hass) {
    const climate = firstOf(hass, "climate");
    const dropdown = firstOf(hass, "input_select") ?? (climate ? undefined : firstOf(hass, "select"));
    return {
      ...(dropdown
        ? { entity: dropdown }
        : climate
          ? { entities: [climate], show_power: true }
          : { options: ["One", "Two"].map((name) => ({ type: "action", name })) }),
      background: true,
    };
  }

  getCardSize() {
    return 2;
  }

  _makePart(config) {
    return new Selector(config);
  }
}

class SwitchCard extends PartCard {
  static getStubConfig(hass) {
    return { entity: firstOf(hass, "automation", "input_boolean", "switch", "light") };
  }

  _makePart(config) {
    setAccent(this._card, "var(--primary-color)");
    return new Switch(config);
  }
}

class TimerCard extends PartCard {
  static getStubConfig(hass) {
    return {
      entity: firstOf(hass, "timer"),
      times: [300, 600, 900].map((time) => ({ duration: clockOf(time) })),
      background: true,
    };
  }

  getCardSize() {
    return 4;
  }

  getGridOptions() {
    return { columns: 12, rows: "auto", min_columns: 6 };
  }

  _makePart(config) {
    setAccent(this._card, config.color ? cssColor(config.color) : TIMER_COLOR);
    return new Timer(config);
  }
}

class ControlsCard extends PartCard {
  static getStubConfig(hass) {
    return { entity: firstOf(hass, "climate") };
  }

  getCardSize() {
    return 8;
  }

  getGridOptions() {
    return { columns: 12, rows: "auto", min_columns: 6 };
  }

  _makePart(config) {
    // Keep the controls while other settings are changed
    if (this._controls?._entity !== config.entity) {
      this._controls = new Controls(config.entity);
    }
    const element = make("div");
    const title = make("h2");
    if (config.show_name) element.append(title);
    element.append(this._controls.element);
    const update = (hass) => {
      setText(title, nameOf(hass, config));
      this._controls.update(hass);
    };
    return { element, update };
  }
}

class SeparatorCard extends PartCard {
  static getStubConfig() {
    return {};
  }

  _makePart({ color, length, thickness }) {
    const element = make("div", "separator");
    element.style.width = `${Number(length) || 100}%`;
    element.style.height = `${Number(thickness) || 1}px`;
    if (color) setAccent(element, cssColor(color));
    return { element, update: () => {} };
  }
}

/* ---------- The settings ---------- */

const SPACE_LABELS = {
  space_above: "Extra space above",
  space_below: "Extra space below",
  space_inside: "Space inside the card",
};
const SPACE_HELP = {
  space_above: "Optional. A negative number, such as -8, moves the cards closer together.",
  space_inside: "Between the edge of the background and what is in it, at the top and bottom.",
};
const LABELS = {
  entity: "Air conditioner in this card",
  name: "Name",
  display: "Show as",
  show_name: "Show the name",
  icon: "Icon",
  entities: "Air conditioners for the shared buttons",
  energy: "Energy sensor",
  power: "Power sensor",
  auto_off: "Automation for turning off automatically",
  auto_off_text: "Text below that switch",
  ...SPACE_LABELS,
};
const HELP = {
  name: "Optional. Without it, the name of the air conditioner is used.",
  entities: "Without a choice, the buttons only work for the air conditioner above.",
  energy: "Shown as: Energy used today. Choose a sensor that starts at zero every day.",
  power: "Shown as: Power draw now.",
  auto_off: "The card gets a switch that turns this automation on and off.",
  auto_off_text: "Optional. Without it, the name of the automation is shown.",
  ...SPACE_HELP,
};
const BUTTON_LABELS = {
  name: "Text on the button",
  icon: "Icon",
  type: "When you tap it",
  targets: "What to turn on or off",
  power: "Turn on or off",
  hvac_mode: "Mode",
  temperature: "Temperature",
  preset_mode: "Preset",
  fan_mode: "Fan mode",
  swing_mode: "Swing mode",
  swing_horizontal_mode: "Horizontal swing mode",
  tap_action: "Action",
  color: "Color",
  text_color_colored: "Text color while the button is colored",
  text_color: "Text color while the button is not colored",
  color_when: "When the button is colored",
  color_entity: "Entity",
  color_state: "State",
};
const BUTTON_HELP = {
  name: "Not needed if you choose an icon.",
  targets: "If you choose more than one, the button works for all of them together.",
  hvac_mode: "Fill this in if the button should also turn them on.",
  color: "Optional. Without it, the color Home Assistant has for it, such as orange for heating.",
  text_color_colored: "Optional, also for the icon. Without it, black or white, whichever is easier to read.",
  text_color: "Optional, also for the icon. Without it, the text color of your theme.",
  color_state: "Optional. Without it, the button is colored while the entity is on.",
};
const TYPES = {
  toggle: "Turn something on or off",
  action: "Run an action, such as a script or scene",
  power: "Turn all air conditioners on or off",
  set: "Set all air conditioners",
};
const WHEN = {
  match: "When all have these settings",
  any_on: "When at least one air conditioner is on",
  all_on: "When all air conditioners are on",
  all_off: "When all air conditioners are off",
  entity: "When an entity has a certain state",
  never: "Never",
};
const WHEN_TOGGLE = {
  any_on: "When at least one is on",
  all_on: "When all are on",
  all_off: "When all are off",
  entity: WHEN.entity,
  never: WHEN.never,
};
/** What can be turned on and off. */
const TOGGLES = [
  "automation",
  "fan",
  "group",
  "humidifier",
  "input_boolean",
  "light",
  "media_player",
  "remote",
  "siren",
  "switch",
];
const POWER = {
  toggle: "Off if at least one is on, otherwise on",
  off: "Always turn off",
  on: "Always turn on",
};

const DISPLAY = {
  card: "Everything directly in the card",
  popup: "Tile that opens a pop-up",
};

const optionsOf = (labels) =>
  Object.entries(labels).map(([value, label]) => ({ value, label }));
const select = (options) => ({ select: { mode: "dropdown", options } });
/** Write a value such as fan_only the way people do. */
const readable = (value) => {
  const text = String(value).replaceAll("_", " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
};

const mainSchema = (config) => [
  { name: "entity", required: true, selector: { entity: { domain: "climate" } } },
  { name: "name", selector: { text: {} } },
  { name: "display", required: true, selector: select(optionsOf(DISPLAY)) },
  // The pop-up always has the name, and only the tile has an icon
  isPopup(config)
    ? { name: "icon", selector: { icon: { placeholder: "mdi:air-conditioner" } } }
    : { name: "show_name", selector: { boolean: {} } },
  { name: "entities", selector: { entity: { domain: "climate", multiple: true } } },
  { name: "energy", selector: { entity: { domain: "sensor" } } },
  { name: "power", selector: { entity: { domain: "sensor" } } },
  {
    name: "auto_off",
    selector: { entity: { domain: ["automation", "input_boolean", "switch"] } },
  },
  { name: "auto_off_text", selector: { text: {} } },
  ...(isPopup(config) ? [] : [INSIDE, ...SPACE]),
];

/** The fields for everything at least one of the air conditioners can do. */
const settingFields = (hass, config, button) => {
  const known = groupOf(config)
    .map((entity) => hass.states[entity]?.attributes)
    .filter(Boolean);
  return SETTINGS.flatMap((name) => {
    if (name === "temperature") {
      const able = known.filter((a) => a.supported_features & TARGET_TEMPERATURE);
      if (!able.length && button.temperature == null) return [];
      const of = (key, fallback) => able.map((a) => a[key] ?? fallback);
      return {
        name,
        selector: {
          number: {
            // Only temperatures that all of them accept
            min: Math.max(...of("min_temp", 7), able.length ? -Infinity : 7),
            max: Math.min(...of("max_temp", 95), able.length ? Infinity : 95),
            step: Math.max(...of("target_temp_step", 0.5), 0.1),
            mode: "box",
            unit_of_measurement: hass.config.unit_system.temperature,
          },
        },
      };
    }
    const values = [...new Set(known.flatMap((a) => a[`${name}s`] ?? []))];
    // Keep a value that is not in the list, for example while it is offline
    if (button[name] && !values.includes(button[name])) values.push(button[name]);
    if (!values.length) return [];
    const options = values.map((value) => ({ value, label: readable(value) }));
    return { name, selector: select(options) };
  });
};

const buttonSchema = (hass, config, button) => {
  const type = button.type ?? "power";
  const when = whenOf(button);
  // Only a button that sets something can be compared with how they are set
  const { match, ...others } = WHEN;
  // In a button bar, air conditioners are optional
  const hasGroup = Boolean(config.entity || config.entities?.length);
  const offered = (labels, always) =>
    Object.fromEntries(
      Object.entries(labels).filter(([key]) => hasGroup || always.includes(key))
    );
  const fields = {
    toggle: [
      { name: "targets", selector: { entity: { domain: TOGGLES, multiple: true } } },
      { name: "power", selector: select(optionsOf(POWER)) },
    ],
    power: [{ name: "power", selector: select(optionsOf(POWER)) }],
    set: settingFields(hass, config, button),
    action: [{ name: "tap_action", selector: { ui_action: { default_action: "none" } } }],
  };
  const entity = button.color_entity;
  return [
    { name: "name", selector: { text: {} } },
    { name: "icon", selector: { icon: {} } },
    { name: "type", required: true, selector: select(optionsOf(offered(TYPES, ["toggle", "action", type]))) },
    ...fields[type],
    {
      name: "color_when",
      required: true,
      selector: select(
        optionsOf(
          type === "toggle"
            ? WHEN_TOGGLE
            : offered(type === "set" ? WHEN : others, ["entity", "never", when])
        )
      ),
    },
    ...(when === "entity" ? [{ name: "color_entity", selector: { entity: {} } }] : []),
    ...(when === "entity" && entity
      ? [{ name: "color_state", selector: { state: { entity_id: entity } } }]
      : []),
    ...(when === "never"
      ? []
      : [
          { name: "color", selector: { ui_color: {} } },
          { name: "text_color_colored", selector: { ui_color: {} } },
        ]),
    { name: "text_color", selector: { ui_color: {} } },
  ];
};

/** Remove empty values, and what belongs to another choice. */
const cleanButton = (button) => {
  const type = button.type ?? "power";
  const cleaned = { ...button };
  const standard = standardWhen({ type });
  if (!cleaned.targets?.length) delete cleaned.targets;
  if (type === "toggle" && cleaned.power === "toggle") delete cleaned.power;
  // This was chosen for another kind of button
  if (type !== "set" && cleaned.color_when === "match") delete cleaned.color_when;
  if (cleaned.color_when && cleaned.color_when !== "entity") {
    delete cleaned.color_entity;
    delete cleaned.color_state;
  }
  if (cleaned.color_when === standard) delete cleaned.color_when;
  if (!cleaned.color_entity) delete cleaned.color_state;
  if (type === "option") {
    for (const key of ["color_when", "color_entity", "color_state"]) delete cleaned[key];
  }
  const keys = {
    option: ["option"],
    toggle: ["targets", "power"],
    power: ["power"],
    set: SETTINGS,
    action: ["tap_action"],
  }[type];
  return Object.fromEntries(
    ["type", "name", "icon", ...keys, "color_when", "color_entity", "color_state", "color"]
      .concat("text_color_colored", "text_color")
      .filter((key) => cleaned[key] != null && cleaned[key] !== "")
      .map((key) => [key, cleaned[key]])
  );
};

const describe = (hass, button) => {
  if (button.type === "option") {
    return button.option ? `Chooses ${button.option}` : "Nothing chosen yet";
  }
  if (button.type === "set") {
    const values = Object.entries(settingsOf(button)).map(([key, value]) =>
      key === "temperature"
        ? `${value} ${hass.config.unit_system.temperature}`
        : key === "hvac_mode"
          ? readable(value)
          : `${BUTTON_LABELS[key].toLowerCase()} ${readable(value).toLowerCase()}`
    );
    return values.length ? `Sets all: ${values.join(", ")}` : "Nothing filled in yet";
  }
  if (button.type === "action") {
    const action = button.tap_action;
    if (!action || action.action === "none") return "No action chosen yet";
    return `Runs ${action.perform_action ?? action.service ?? readable(action.action)}`;
  }
  const how = { on: "on", off: "off" }[button.power] ?? "on or off";
  if (button.type === "toggle") {
    const names = (button.targets ?? []).map((entity) => nameOf(hass, { entity }));
    return names.length ? `Turns ${how}: ${names.join(", ")}` : "Nothing chosen yet";
  }
  return `Turns all ${how}`;
};

const EDITOR_STYLE = `
  h3 { margin: 24px 0 4px; font-size: 16px; line-height: 24px; font-weight: 500; }
  p { margin: 0 0 12px; font-size: 14px; line-height: 20px; color: var(--secondary-text-color); }
  .item {
    margin-bottom: 8px; border: 1px solid var(--divider-color); border-radius: 12px;
    overflow: hidden;
  }
  .row { display: flex; align-items: center; }
  button {
    border: 0; background: transparent; color: var(--primary-text-color); font: inherit;
    cursor: pointer;
  }
  button:focus-visible { outline: 2px solid var(--primary-color); outline-offset: -2px; }
  button:disabled { opacity: 0.3; cursor: default; }
  .open {
    flex: 1; min-width: 0; display: flex; align-items: center; gap: 12px; min-height: 60px;
    padding: 8px 4px 8px 16px; text-align: start;
  }
  .open > span { min-width: 0; }
  .open b, .open small {
    display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .open b { font-size: 14px; line-height: 20px; font-weight: 500; }
  .open small { font-size: 12px; line-height: 18px; color: var(--secondary-text-color); }
  .small { flex: none; width: 40px; height: 48px; padding: 0; }
  [hidden] { display: none; }
  .item ha-form { display: block; padding: 8px 16px 16px; }
  .version { margin: 24px 0 0; font-size: 12px; line-height: 16px; }
  .add { min-height: 48px; padding: 0 16px; color: var(--primary-color); font-weight: 500; }
`;

/** Home Assistant only loads its form when one of its own editors needs it. */
const loadForm = async () => {
  if (customElements.get("ha-form")) return;
  const helpers = await window.loadCardHelpers();
  const card = await helpers.createCardElement({ type: "entities", entities: [] });
  await card.constructor.getConfigElement?.();
  await customElements.whenDefined("ha-form");
};

/** The editor of all cards. The definition says what there is to fill in. */
class CardEditor extends Base {
  setConfig(config) {
    this._config = config;
    this._update();
  }

  set hass(hass) {
    this._hass = hass;
    this._update();
  }

  get _list() {
    const { key, auto } = this.definition.list;
    // What the card shows by itself can be changed too, and is only saved after that
    const list = this._config[key];
    return (list?.length ? list : auto?.(this._hass, this._config)) ?? list ?? [];
  }

  _changed(config) {
    this._config = config;
    fire(this, "config-changed", { config });
    this._update();
  }

  _setList(list) {
    this._changed({ ...this._config, [this.definition.list.key]: list });
  }

  _makeForm(labels, help, changed) {
    const form = make("ha-form");
    form.computeLabel = ({ name }) => labels[name];
    form.computeHelper = ({ name }) => help[name];
    form.addEventListener("value-changed", (ev) => {
      ev.stopPropagation();
      changed(ev.detail.value);
    });
    return form;
  }

  async _build() {
    this._building = true;
    await loadForm();
    const root = this.attachShadow({ mode: "open" });
    const { labels, help, schema, clean, list } = this.definition;
    this._form = this._makeForm(labels, help, (value) => {
      const config = { ...this._config, ...value };
      for (const { name, required } of schema(config)) {
        const empty = config[name] == null || config[name] === "" || config[name].length === 0;
        if (empty && !required) delete config[name];
      }
      this._changed(clean?.(config, this._config) ?? config);
    });
    root.append(make("style", "", EDITOR_STYLE), this._form);
    const { part } = this.definition;
    if (part) {
      this._part = make("div");
      this._partForm = this._makeForm(part.labels, part.help, (value) =>
        this._changed(part.save(this._config, value))
      );
      setSchema(this._partForm, []); // until it is shown
      const item = make("div", "item");
      item.append(this._partForm);
      this._part.append(make("h3", "", part.title), make("p", "", part.text), item);
      root.append(this._part);
    }
    if (list) {
      this._items = make("div");
      const add = make("button", "add", list.add);
      add.addEventListener("click", () => {
        this._opened = this._list.length;
        this._setList([...this._list, list.create(this._config)]);
      });
      root.append(make("h3", "", list.title), make("p", "", list.text), this._items, add);
    }
    root.append(make("p", "version", `CustomCards ${VERSION}`));
    this._ready = true;
    this._update();
  }

  _makeRow(index, count) {
    const { list } = this.definition;
    const item = make("div", "item");
    const row = make("div", "row");
    const open = make("button", "open");
    const title = make("b");
    const text = make("small");
    const words = make("span");
    words.append(title, text);
    const icon = makeIcon();
    open.append(icon, words);
    open.setAttribute("aria-expanded", String(this._opened === index));
    open.addEventListener("click", () => {
      this._opened = this._opened === index ? undefined : index;
      this._update();
    });
    row.append(open);

    const move = (to) => {
      const buttons = [...this._list];
      buttons.splice(to, 0, ...buttons.splice(index, 1));
      if (this._opened === index) this._opened = to;
      else if (this._opened === to) this._opened = index;
      this._setList(buttons);
    };
    for (const [label, name, disabled, action] of [
      ["Move up", "mdi:arrow-up", index === 0, () => move(index - 1)],
      ["Move down", "mdi:arrow-down", index === count - 1, () => move(index + 1)],
      [
        "Delete",
        "mdi:delete-outline",
        false,
        () => {
          this._opened = undefined;
          this._setList(this._list.filter((_, i) => i !== index));
        },
      ],
    ]) {
      const button = make("button", "small");
      button.setAttribute("aria-label", label);
      button.title = label;
      button.disabled = disabled;
      button.append(makeIcon(name));
      button.addEventListener("click", action);
      row.append(button);
    }
    item.append(row);

    let form;
    if (this._opened === index) {
      form = this._makeForm(list.labels, list.help, (value) =>
        this._setList(this._list.map((b, i) => (i === index ? list.clean(value) : b)))
      );
      item.append(form);
    }
    return { item, title, text, icon, form };
  }

  _update() {
    if (!this._config || !this._hass) return;
    if (!this._ready) {
      if (!this._building) this._build();
      return;
    }
    const hass = this._hass;
    this._form.hass = hass;
    const { schema, defaults, list } = this.definition;
    setSchema(this._form, schema(this._config));
    this._form.data = { ...defaults, ...this._config };
    const { part } = this.definition;
    const own = part?.get(this._config);
    if (part) this._part.hidden = !own;
    if (own) {
      this._partForm.hass = hass;
      setSchema(this._partForm, part.schema(hass, this._config, own));
      this._partForm.data = part.dataOf(own);
    }
    if (!list) return;

    // Only draw the list again if it is a different list, so that typing in a
    // field is not interrupted
    const buttons = this._list;
    const layout = `${buttons.length} ${this._opened}`;
    if (this._layout !== layout) {
      this._layout = layout;
      this._rows = buttons.map((_, index) => this._makeRow(index, buttons.length));
      this._items.replaceChildren(...this._rows.map(({ item }) => item));
    }
    this._rows.forEach(({ title, text, icon, form }, index) => {
      const button = buttons[index];
      setText(title, list.nameOf(hass, button));
      setText(text, list.describe(hass, button));
      icon.icon = list.iconOf(hass, button);
      icon.style.color = button.color ? cssColor(button.color) : "";
      if (!form) return;
      form.hass = hass;
      setSchema(form, list.schema(hass, this._config, button));
      form.data = list.dataOf(button);
    });
  }
}

/** Only if it is different, so that typing in a field is not interrupted. */
const setSchema = (form, schema) => {
  const key = JSON.stringify(schema);
  if (form.schemaKey === key) return;
  form.schemaKey = key;
  form.schema = schema;
};

const BUTTON_LIST = {
  key: "buttons",
  title: "Buttons",
  text: "They work for all air conditioners you chose for the shared buttons.",
  add: "Add button",
  create: ({ entity, entities }) => ({
    type: entity || entities?.length ? "set" : "toggle",
  }),
  labels: BUTTON_LABELS,
  help: BUTTON_HELP,
  schema: buttonSchema,
  clean: cleanButton,
  nameOf: (hass, button) =>
    button.name ||
    (hasText(button)
      ? nameOf(hass, { entity: button.targets[0] })
      : (button.type ?? "power") === "power"
        ? "On/off"
        : "Button without text"),
  describe,
  iconOf: (hass, { icon }) => icon || "mdi:gesture-tap-button",
  dataOf: (button) => ({
    type: "power",
    ...(["power", "toggle"].includes(button.type ?? "power") ? { power: "toggle" } : {}),
    color_when: whenOf(button),
    ...button,
  }),
};

const CLIMATE_EDITOR = {
  labels: LABELS,
  help: HELP,
  schema: mainSchema,
  defaults: { show_name: true, display: "card", space_inside: 20 },
  clean: (config) => {
    // These are the defaults
    if (config.show_name) delete config.show_name;
    if (!isPopup(config)) delete config.display;
    if (isPopup(config) || config.space_inside === 20) delete config.space_inside;
    for (const { name } of SPACE) if (!config[name]) delete config[name];
    return config;
  },
  list: BUTTON_LIST,
};

const pixels = (min, max, mode) => ({
  number: { min, max, step: 1, mode, unit_of_measurement: "px" },
});
const SPACE = [
  { name: "space_above", selector: pixels(-32, 200, "box") },
  { name: "space_below", selector: pixels(-32, 200, "box") },
];

const INSIDE = { name: "space_inside", selector: pixels(0, 40, "slider") };

const BACKGROUND = { name: "background", selector: { boolean: {} } };
const BACKGROUND_LABEL = { background: "Show a background", ...SPACE_LABELS };
const BACKGROUND_HELP = {
  background: "Without it, several of these cards together look like one card.",
  ...SPACE_HELP,
};
/** The fields at the end of every card. Only a background has an inside. */
const lookFields = ({ background }) => [BACKGROUND, ...(background ? [INSIDE] : []), ...SPACE];
const LOOK_DEFAULTS = { space_inside: 16 };
/** Without a background is the default. */
const cleanSwitches = (config) => {
  for (const key of ["background", "show_name", "space_above", "space_below"]) {
    if (!config[key]) delete config[key];
  }
  if (!config.background || config.space_inside === LOOK_DEFAULTS.space_inside) {
    delete config.space_inside;
  }
  return config;
};
const removeEmpty = (item) =>
  Object.fromEntries(Object.entries(item).filter(([, value]) => value != null && value !== ""));

StatusCard.definition = {
  labels: BACKGROUND_LABEL,
  help: BACKGROUND_HELP,
  defaults: LOOK_DEFAULTS,
  schema: lookFields,
  clean: cleanSwitches,
  list: {
    key: "items",
    title: "Entities",
    text: "They are shown next to each other, as far as there is room.",
    add: "Add entity",
    create: () => ({ entity: "" }),
    labels: {
      entity: "Entity",
      attribute: "Attribute",
      name: "Name",
      tap_action: "When you tap it",
    },
    help: {
      attribute: "Optional. To show something other than the state, such as the current temperature.",
      name: "Optional. Without it, the name of the entity or attribute is used.",
    },
    schema: (hass, config, { entity }) => [
      { name: "entity", required: true, selector: { entity: {} } },
      ...(entity ? [{ name: "attribute", selector: { attribute: { entity_id: entity } } }] : []),
      { name: "name", selector: { text: {} } },
      { name: "tap_action", selector: { ui_action: { default_action: "more-info" } } },
    ],
    clean: removeEmpty,
    nameOf: labelOf,
    describe: (hass, item) => (item.entity ? valueOf(hass, item) : "Nothing chosen yet"),
    iconOf: (hass, { entity }) => hass.states[entity]?.attributes.icon || "mdi:eye-outline",
    dataOf: (item) => item,
  },
};

ButtonBarCard.definition = {
  labels: { entities: "Air conditioners (optional)", ...BACKGROUND_LABEL },
  help: {
    entities: "Only for buttons that change the mode, temperature and so on. Leave it empty for anything else.",
    ...BACKGROUND_HELP,
  },
  defaults: LOOK_DEFAULTS,
  schema: (config) => [
    { name: "entities", selector: { entity: { domain: "climate", multiple: true } } },
    ...lookFields(config),
  ],
  clean: cleanSwitches,
  list: { ...BUTTON_LIST, text: "For lights, switches, scripts and more, or for the air conditioners you chose above." },
};

SwitchCard.definition = {
  labels: {
    entity: "Entity",
    name: "Name",
    icon: "Icon",
    text_on: "Text while it is on",
    text_off: "Text while it is off",
    color: "Color",
    ...BACKGROUND_LABEL,
  },
  help: {
    name: "Optional. Without it, the name of the entity is used.",
    text_on: "Optional. Without it, the state is shown.",
    text_off: "Optional. Without it, the state is shown.",
    ...BACKGROUND_HELP,
  },
  defaults: LOOK_DEFAULTS,
  schema: (config) => [
    {
      name: "entity",
      required: true,
      selector: {
        entity: {
          domain: ["automation", "fan", "humidifier", "input_boolean", "light", "switch"],
        },
      },
    },
    { name: "name", selector: { text: {} } },
    { name: "icon", selector: { icon: {} } },
    { name: "text_on", selector: { text: {} } },
    { name: "text_off", selector: { text: {} } },
    { name: "color", selector: { ui_color: {} } },
    ...lookFields(config),
  ],
  clean: cleanSwitches,
};

ControlsCard.definition = {
  labels: {
    entity: "Air conditioner",
    show_name: "Show the name",
    name: "Name",
    ...BACKGROUND_LABEL,
  },
  help: { name: HELP.name, ...BACKGROUND_HELP },
  defaults: LOOK_DEFAULTS,
  schema: (config) => [
    { name: "entity", required: true, selector: { entity: { domain: "climate" } } },
    { name: "show_name", selector: { boolean: {} } },
    ...(config.show_name ? [{ name: "name", selector: { text: {} } }] : []),
    ...lookFields(config),
  ],
  clean: cleanSwitches,
};

const TIMER_DEFAULTS = {
  show_title: true,
  show_hours: false,
  show_labels: true,
  show_buttons: true,
  color_button: true,
  start_right_away: false,
};
TimerCard.definition = {
  labels: {
    entity: "Timer",
    name: "Name",
    color: "Color",
    show_title: "Show the text on top",
    show_hours: "Show hours",
    show_labels: "Show the words below the digits",
    show_buttons: "Show the buttons",
    color_button: "Color the play/pause button",
    start_right_away: "Start right away",
    ...BACKGROUND_LABEL,
  },
  help: {
    entity: "You can make one in Home Assistant, under Settings > Devices & services > Helpers.",
    name: "Optional. Without it, the name of the timer is used.",
    color: "Optional. Without it, orange.",
    show_title: "The name, and when it is ready.",
    show_hours: "Without them, 1.5 hours is shown as 90 minutes.",
    show_labels: "Hours, minutes and seconds.",
    show_buttons: "Without them, the card only shows the time, and you cannot change it.",
    color_button: "While the timer is running.",
    start_right_away: "When you tap a quick time. Otherwise, you press play after it.",
    ...BACKGROUND_HELP,
  },
  defaults: { ...TIMER_DEFAULTS, ...LOOK_DEFAULTS },
  schema: (config) => [
    { name: "entity", required: true, selector: { entity: { domain: "timer" } } },
    ...(config.show_title ?? true ? [{ name: "name", selector: { text: {} } }] : []),
    { name: "color", selector: { ui_color: {} } },
    ...Object.keys(TIMER_DEFAULTS).map((name) => ({ name, selector: { boolean: {} } })),
    ...lookFields(config),
  ],
  clean: (config) => {
    for (const [name, standard] of Object.entries(TIMER_DEFAULTS)) {
      if (config[name] === standard) delete config[name];
    }
    return cleanSwitches(config);
  },
  list: {
    key: "times",
    title: "Quick times",
    text: "They are to the right of the line. If they do not fit, you can swipe through them.",
    add: "Add time",
    create: ({ times }) => ({
      duration: clockOf(secondsOf(times?.at(-1)?.duration ?? times?.at(-1)) + 300),
    }),
    labels: { duration: "Time", name: "Text on the button" },
    help: { name: "Optional. Without it, the time is shown." },
    schema: () => [
      { name: "duration", required: true, selector: { duration: {} } },
      { name: "name", selector: { text: {} } },
    ],
    clean: ({ duration, name }) => ({
      duration: clockOf(secondsOf(duration)),
      ...(name ? { name } : {}),
    }),
    nameOf: (hass, item) => item.name || shortTime(secondsOf(item.duration ?? item)),
    describe: (hass, item) => (item.name ? shortTime(secondsOf(item.duration ?? item)) : ""),
    iconOf: () => "mdi:timer-outline",
    dataOf: (item) => ({
      duration: partsOf(secondsOf(item.duration ?? item)),
      name: item.name,
    }),
  },
};

const SELECTOR_DEFAULTS = {
  show_name: true,
  show_power: false,
  show_line: true,
  turn_on: true,
  show_icons: true,
  show_texts: true,
};
const CHOICE_TYPES = { option: "Choose an option of the dropdown", ...TYPES };
const CHOICE_WHEN = { never: "After you tap it, on this device" };

const choiceSchema = (hass, config, choice) => {
  const { entity, entities } = config;
  const colors = ["color", "text_color_colored", "text_color"].map((name) => ({
    name,
    selector: { ui_color: {} },
  }));
  const isOption = choice.type === "option";
  const fields = buttonSchema(hass, { entities }, isOption ? { type: "action" } : choice);
  const types = Object.entries(CHOICE_TYPES)
    .filter(
      ([type]) =>
        type === choice.type ||
        ["toggle", "action"].includes(type) ||
        (type === "option" && entity) ||
        (type === "set" && entities?.length)
    )
    .map(([value, label]) => ({ value, label }));
  const known = hass.states[entity]?.attributes.options ?? [];
  const options = [...new Set([...known, ...(choice.option ? [choice.option] : [])])];
  return [
    ...fields
      .filter(({ name }) => !colors.some((color) => color.name === name))
      .filter(({ name }) => !(isOption && ["tap_action", "color_when"].includes(name)))
      .flatMap((field) => {
        if (field.name === "type") {
          return [
            { ...field, selector: select(types) },
            ...(isOption
              ? [
                  {
                    name: "option",
                    required: true,
                    selector: select(options.map((value) => ({ value, label: value }))),
                  },
                ]
              : []),
          ];
        }
        if (field.name !== "color_when") return [field];
        const whens = field.selector.select.options.map(({ value, label }) => ({
          value,
          label: CHOICE_WHEN[value] ?? label,
        }));
        return [{ ...field, selector: select(whens) }];
      }),
    ...colors,
  ];
};

/** Save what version 1.14.0 had for the on/off button the new way. */
const withPowerButton = (config) => {
  if (config.power_targets || "color_power" in config) {
    const button = powerOf({ ...config, show_power: true });
    config.power_button = cleanButton(button);
  }
  delete config.power_targets;
  delete config.color_power;
  return config;
};

SelectorCard.definition = {
  labels: {
    entity: "Dropdown (optional)",
    entities: "Air conditioners (optional)",
    name: "Name",
    color: "Color",
    show_name: "Show the name",
    show_power: "Show an on/off button",
    show_line: "Show a line",
    turn_on: "Turn on when you choose an option",
    show_icons: "Show icons",
    show_texts: "Show texts",
    ...BACKGROUND_LABEL,
  },
  help: {
    entity: "Its options appear in the card by themselves.",
    entities: "For options that change the mode, temperature and so on.",
    name: "Optional. Without it, the name of the dropdown or air conditioner is used.",
    color: "Optional, for all options without a color of their own. Without it, orange, or the color of the mode.",
    show_power: "Its settings are below, just above the options.",
    show_line: "Between the on/off button and the options.",
    turn_on: "Only if the on/off button turns something on and off.",
    ...BACKGROUND_HELP,
  },
  defaults: { ...SELECTOR_DEFAULTS, ...LOOK_DEFAULTS },
  schema: (config) => {
    const toggle = (name) => ({ name, selector: { boolean: {} } });
    return [
      { name: "entity", selector: { entity: { domain: ["input_select", "select"] } } },
      { name: "entities", selector: { entity: { domain: "climate", multiple: true } } },
      toggle("show_name"),
      ...((config.show_name ?? true) ? [{ name: "name", selector: { text: {} } }] : []),
      { name: "color", selector: { ui_color: {} } },
      toggle("show_power"),
      ...(config.show_power
        ? [
            toggle("show_line"),
            ...(isSwitch(powerOf(config)) ? [toggle("turn_on")] : []),
          ]
        : []),
      toggle("show_icons"),
      toggle("show_texts"),
      ...lookFields(config),
    ];
  },
  clean: (config, before = {}) => {
    // Something has to stay on the options
    if (config.show_icons === false && config.show_texts === false) {
      config[before.show_icons === false ? "show_icons" : "show_texts"] = true;
    }
    for (const [name, standard] of Object.entries(SELECTOR_DEFAULTS)) {
      if (config[name] === standard) delete config[name];
    }
    withPowerButton(config);
    // The options of another dropdown are different
    if (config.entity !== before.entity && config.options) {
      config.options = config.options.filter(({ type }) => type !== "option");
      if (!config.options.length) delete config.options;
    }
    // This also removes show_name when it is off, which means something else here
    const { show_name } = config;
    return { ...cleanSwitches(config), ...(show_name === false ? { show_name } : {}) };
  },
  part: {
    title: "On/off button",
    text: "The same settings as a button in the Button Bar Card.",
    labels: BUTTON_LABELS,
    help: BUTTON_HELP,
    get: powerOf,
    schema: (hass, { entities }, button) => buttonSchema(hass, { entities }, button),
    dataOf: (button) => BUTTON_LIST.dataOf(button),
    save: (config, button) =>
      withPowerButton({ ...config, power_button: cleanButton(button) }),
  },
  list: {
    key: "options",
    title: "Options",
    text: "The options of the dropdown or the modes of the air conditioners appear by themselves. You can change them, or add your own.",
    add: "Add option",
    auto: choicesOf,
    create: ({ entity, entities }) => ({
      type: entity ? "option" : entities?.length ? "set" : "action",
    }),
    labels: {
      ...BUTTON_LABELS,
      name: "Text",
      option: "Option",
      color_when: "When it is chosen",
      text_color_colored: "Text color while it is chosen",
      text_color: "Text color while it is not chosen",
    },
    help: {
      ...BUTTON_HELP,
      name: "Optional, if it is clear without it.",
      hvac_mode: "Optional. An air conditioner that is off is turned on with this mode.",
      color: "Optional. The color of the highlight.",
      color_state: "Optional. Without it, it is chosen while the entity is on.",
    },
    schema: choiceSchema,
    clean: cleanButton,
    nameOf: (hass, choice) =>
      choice.name || choice.option || choiceText(hass, undefined, choice) || "Option without text",
    describe,
    iconOf: (hass, choice) => choiceIcon(choice) || "mdi:gesture-tap-button",
    dataOf: (choice) => BUTTON_LIST.dataOf(choice),
  },
};

SeparatorCard.definition = {
  labels: {
    length: "Length",
    thickness: "Thickness",
    color: "Color",
    ...SPACE_LABELS,
  },
  help: {
    length: "Of the width of the card.",
    color: "Optional. Without it, the color of lines in your theme.",
    ...SPACE_HELP,
  },
  defaults: { length: 100, thickness: 1 },
  schema: () => [
    {
      name: "length",
      selector: {
        number: { min: 5, max: 100, step: 5, mode: "slider", unit_of_measurement: "%" },
      },
    },
    { name: "thickness", selector: pixels(1, 20, "slider") },
    { name: "color", selector: { ui_color: {} } },
    ...SPACE,
  ],
  clean: (config) => {
    if (config.length === 100) delete config.length;
    if (config.thickness === 1) delete config.thickness;
    return cleanSwitches(config);
  },
};

/* ---------- A pop-up with cards of your choice ---------- */

/** The cards of a pop-up, one below the other. */
class PopupContent extends Base {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
  }

  async setCards(cards, gap) {
    // A single card fills the pop-up. More cards keep their own borders
    const style = `
      :host { display: block; --vertical-stack-card-gap: ${Number(gap ?? 8)}px; }
      ${
        cards.length === 1
          ? `:host {
              margin: 0 -16px; --ha-card-background: transparent; --ha-card-border-width: 0;
              --ha-card-box-shadow: none;
            }`
          : ""
      }
      p { padding: 24px 0; text-align: center; color: var(--secondary-text-color); }
    `;
    this.shadowRoot.replaceChildren(make("style", "", style));
    if (!cards.length) {
      this.shadowRoot.append(make("p", "", "There are no cards in this pop-up yet"));
      return;
    }
    const helpers = await window.loadCardHelpers();
    this._stack = helpers.createCardElement({ type: "vertical-stack", cards });
    this._stack.hass = this._hass;
    this.shadowRoot.append(this._stack);
  }

  set hass(hass) {
    this._hass = hass;
    if (this._stack) this._stack.hass = hass;
  }
}

/** The normal pop-up of Home Assistant has the name of the entity as its title too. */
const openPopup = (hass, { title, cards, gap }, entity) =>
  showPopup(
    getApp(),
    hass,
    title || hass.states[entity]?.attributes.friendly_name,
    () => {
      const content = make(`${POPUP}-content`);
      content.setCards(cards ?? [], gap);
      return content;
    }
  );

const getApp = () => document.querySelector("home-assistant");

/* Opening it. It is saved as the action "more-info" with something extra. So if this
 * does not work anymore, the card opens the normal more-info. */

/** The pop-up of a card for "tap", "hold" or "double_tap", if it has one. */
const popupOf = (config, action) => {
  const chosen = config?.[`${action}_action`];
  return chosen?.action === "more-info" ? chosen.popup : undefined;
};

const openInstead = (ev, config, action) => {
  const popup = popupOf(config, action);
  const hass = getApp()?.hass;
  if (!popup || !hass) return;
  ev.stopImmediatePropagation();
  openPopup(hass, popup, config[`${action}_action`].entity ?? config.entity);
};

/** A card asks Home Assistant to do its action. */
const onHassAction = (ev) => openInstead(ev, ev.detail?.config, ev.detail?.action);

/** Somebody taps or holds a card. Not all cards ask Home Assistant after this. */
const onAction = (ev) => {
  const path = ev.composedPath();
  // The first one with settings is what was tapped, such as a row in a card
  const index = path.findIndex((x) => isSettings(x._config) || isSettings(x.config));
  if (index < 0) return;
  // The icon of a tile has its own actions. The tile asks Home Assistant for those
  if (path.slice(0, index).some((x) => x.localName === "ha-tile-icon")) return;
  const element = path[index];
  const config = isSettings(element._config) ? element._config : element.config;
  openInstead(ev, config, ev.detail?.action);
};
const isSettings = (value) =>
  Boolean(value) && typeof value === "object" && ("type" in value || "entity" in value);

/* Choosing it. Home Assistant has no official way to add a choice to this menu, so it
 * is added after Home Assistant has drawn it. */

const CHOICE = "custom-cards-popup";
const CHOICE_ICON =
  "M4 8h11v11H4zM6 10v7h7v-7zM9 4h11v11h-3v-2h1V6h-7v1H9z";

/** Find elements on the page, also inside other elements. */
const findAll = (tag, root = document) =>
  [...root.querySelectorAll("*")].flatMap((element) => [
    ...(element.localName === tag ? [element] : []),
    ...(element.shadowRoot ? findAll(tag, element.shadowRoot) : []),
  ]);

/** The settings of the dashboard, which the list of cards needs. */
const findDashboard = (element) => {
  for (let x = element; x; x = x.parentNode ?? x.host) {
    if (x.lovelace?.views) return x.lovelace;
    if (x.lovelace?.config?.views) return x.lovelace.config;
  }
  return { views: [] };
};

const extendMenu = (menu) => {
  const select = menu.shadowRoot?.querySelector("ha-select");
  if (!Array.isArray(select?.options)) return;
  const popup = menu.config?.action === "more-info" ? menu.config.popup : undefined;
  // Some cards do not accept more-info, and so not this either
  if (menu.actions && !menu.actions.includes("more-info") && !popup) return;

  if (!select.options.some(({ value }) => value === CHOICE)) {
    const options = [...select.options];
    const index = options.findIndex(({ value }) => value === "more-info");
    const choice = { value: CHOICE, label: "Open pop-up" };
    // Not in all versions of Home Assistant the choices have icons
    if (options[index]?.iconPath) choice.iconPath = CHOICE_ICON;
    options.splice(index + 1 || options.length, 0, choice);
    select.options = options;
  }
  if (popup) select.value = CHOICE;
  else if (select.value === CHOICE) select.value = menu.config?.action ?? "default";

  if (!popup) {
    menu.__popupEditor?.remove();
    menu.__popupEditor = undefined;
    return;
  }
  if (!menu.__popupEditor) {
    const editor = (menu.__popupEditor = make(`${POPUP}-editor`));
    editor.addEventListener("popup-changed", (ev) => {
      ev.stopPropagation();
      fire(menu, "value-changed", {
        value: { ...menu.config, action: "more-info", popup: ev.detail.popup },
      });
    });
    editor.lovelace = findDashboard(menu);
    select.after(editor);
  }
  menu.__popupEditor.hass = getApp()?.hass;
  menu.__popupEditor.popup = popup;
};

const extendMenus = async () => {
  await customElements.whenDefined("hui-action-editor");
  const proto = customElements.get("hui-action-editor").prototype;
  const { updated, _actionPicked: picked } = proto;
  if (!picked) {
    console.warn("CustomCards: Open pop-up could not be added to the menu");
    return;
  }
  proto._actionPicked = function (ev) {
    const value = ev.detail?.value;
    const hasPopup = Boolean(this.config?.popup);
    if (value === CHOICE) {
      ev.stopPropagation();
      if (!hasPopup) {
        fire(this, "value-changed", {
          value: { action: "more-info", popup: { cards: [] } },
        });
      }
    } else if (value === "more-info" && hasPopup) {
      // For Home Assistant nothing changed, because it already was more-info
      ev.stopPropagation();
      fire(this, "value-changed", { value: { action: "more-info" } });
    } else {
      picked.call(this, ev);
    }
  };
  proto.updated = function (...args) {
    updated?.apply(this, args);
    try {
      extendMenu(this);
    } catch (err) {
      console.warn("CustomCards: Open pop-up could not be added to the menu", err);
    }
  };
  // A menu can already be drawn before we get here
  findAll("hui-action-editor").forEach((menu) => menu.requestUpdate());
};

/** The part of the menu below "Open pop-up". */
class PopupEditor extends Base {
  set popup(popup) {
    this._popup = popup;
    this._update();
  }

  set hass(hass) {
    this._hass = hass;
    this._update();
  }

  set lovelace(lovelace) {
    this._lovelace = lovelace;
  }

  _changed(popup) {
    this._popup = popup;
    fire(this, "popup-changed", { popup });
    this._update();
  }

  async _build() {
    this._building = true;
    // The editor of a stack can pick, change and move any card
    const helpers = await window.loadCardHelpers();
    helpers.createCardElement({ type: "vertical-stack", cards: [] }); // this loads it
    const stack = await customElements.whenDefined("hui-vertical-stack-card");
    this._cards = await stack.getConfigElement();
    await loadForm();

    this._form = make("ha-form");
    this._form.schema = [
      { name: "title", selector: { text: {} } },
      { name: "gap", selector: pixels(0, 64, "slider") },
    ];
    this._form.computeLabel = ({ name }) =>
      ({ title: "Title of the pop-up", gap: "Space between the cards" })[name];
    this._form.computeHelper = ({ name }) =>
      ({ title: "Optional. Without it, the name of the entity is used." })[name];
    this._form.addEventListener("value-changed", (ev) => {
      const { title, gap } = ev.detail.value;
      const popup = { ...this._popup, title, gap };
      if (!title) delete popup.title;
      if (gap == null || gap === 8) delete popup.gap; // this is the default
      this._changed(popup);
    });
    this._cards.lovelace = this._lovelace;
    this._cards.addEventListener("config-changed", (ev) => {
      let { cards } = ev.detail.config;
      if (cards.length > (this._popup.cards ?? []).length) {
        // The pop-up already has the name of a new climate card as its title
        cards = cards.map((card, index) =>
          card.type === `custom:${CARD}` && index === cards.length - 1
            ? { show_name: false, ...card }
            : card
        );
      }
      this._changed({ ...this._popup, cards });
    });
    const parts = make("div");
    parts.append(this._form, make("h3", "", "Cards in the pop-up"), this._cards);
    // What happens in here must not look like a change of the menu around it
    for (const type of ["value-changed", "config-changed", "selected"]) {
      parts.addEventListener(type, (ev) => ev.stopPropagation());
    }
    this.attachShadow({ mode: "open" }).append(
      make(
        "style",
        "",
        `:host { display: block; margin-top: 8px; }
        h3 { margin: 16px 0 0; font-size: 14px; line-height: 20px; font-weight: 500; }`
      ),
      parts
    );
    this._ready = true;
    this._update();
    // It has a title of its own, which would be confusing here
    await this._cards.updateComplete;
    this._cards.shadowRoot?.append(make("style", "", "ha-form { display: none; }"));
  }

  _update() {
    if (!this._popup || !this._hass) return;
    if (!this._ready) {
      if (!this._building) this._build();
      return;
    }
    this._form.hass = this._cards.hass = this._hass;
    this._form.data = { title: this._popup.title, gap: this._popup.gap ?? 8 };
    const cards = this._popup.cards ?? [];
    const shown = JSON.stringify(cards);
    if (this._shown !== shown) {
      this._shown = shown;
      this._cards.setConfig({ type: "vertical-stack", cards });
    }
  }
}

/* ---------- Tell Home Assistant ---------- */

if (globalThis.customElements && !customElements.get(CARD)) {
  customElements.define(`${CARD}-content`, ClimateContent);
  customElements.define(DIALOG, PopupDialog);
  customElements.define(EDITOR, CardEditor);
  customElements.define(`${POPUP}-content`, PopupContent);
  customElements.define(`${POPUP}-editor`, PopupEditor);
  window.addEventListener("action", onAction, true);
  window.addEventListener("hass-action", onHassAction, true);
  extendMenus();
  window.customCards = window.customCards || [];
  for (const [type, card, name, description] of [
    [CARD, ClimateCard, "Climate Card", "An air conditioner, with your own buttons for all of them together"],
    ["custom-status-card", StatusCard, "Status Card", "The state of one or more entities, next to each other"],
    ["custom-button-bar-card", ButtonBarCard, "Button Bar Card", "A bar with your own buttons, for lights, switches, scripts, air conditioners and more"],
    ["custom-switch-card", SwitchCard, "Switch Card", "A wide switch, for example for an automation"],
    ["custom-selector-card", SelectorCard, "Selector Card", "Choose one of several options, with a highlight that slides to it"],
    ["custom-timer-card", TimerCard, "Timer Card", "A timer with digits that flip, and your own quick times"],
    ["custom-climate-controls-card", ControlsCard, "Climate Controls Card", "The dial and modes of an air conditioner"],
    ["custom-separator-card", SeparatorCard, "Separator Card", "A line between other cards"],
  ]) {
    customElements.define(type, card);
    window.customCards.push({
      type,
      name,
      description,
      preview: true,
      documentationURL: "https://github.com/LucoPh/CustomCards",
    });
  }
}

export {
  VERSION,
  activeButtons,
  buttonSchema,
  choicesOf,
  chosenOf,
  cleanButton,
  clockOf,
  describe,
  digitsOf,
  popupOf,
  powerOf,
  press,
  secondsOf,
  shortTime,
  stepTime,
  textOn,
};
