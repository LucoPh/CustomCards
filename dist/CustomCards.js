/*
 * CustomCards for Home Assistant
 *
 * Climate Card: buttons that work for a group of air conditioners, and below that the
 * normal controls of one of them. It can also be a tile that opens all of this in a
 * pop-up.
 *
 * Open pop-up: an extra choice in the menu for interactions of cards, such as "Tap
 * behavior". It opens a pop-up with cards of your choice.
 */
const VERSION = "1.5.0";
const CARD = "climate-popup-card";
const POPUP = "custom-cards-popup";
const DIALOG = "custom-cards-dialog";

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
  const group = online(hass, config);
  if (button.type === "set") {
    const settings = settingsOf(button);
    return forAll(group, (climate) => setOne(hass, climate, settings));
  }
  const on =
    button.power === "on" || (button.power !== "off" && !group.some(isOn));
  return forAll(
    group.filter((climate) => isOn(climate) !== on),
    (climate) => switchOne(hass, climate, on)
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

/** When to color a button. Before version 1.5.0 there was only an entity. */
const whenOf = (button) =>
  button.color_when ??
  (button.type === "set" ? "match" : button.color_entity ? "entity" : "never");

const hasState = (hass, { color_entity, color_state }) => {
  const state = hass.states[color_entity]?.state;
  const wanted = [color_state ?? []].flat().map(String);
  return (wanted.length ? wanted : ["on", "active"]).includes(state);
};

/** The positions of the buttons to color. Of the buttons that are colored by their
 *  settings, only the one that says the most about how they are all set. */
const activeButtons = (hass, config) => {
  const active = new Set();
  const group = online(hass, config);
  let best;
  (config.buttons ?? []).forEach((button, index) => {
    const when = whenOf(button);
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

/* ---------- The buttons and controls ---------- */

const CONTENT_STYLE = `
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
  .readings { display: flex; margin-bottom: 4px; text-align: center; }
  .readings > div { flex: 1; min-width: 0; }
  .label { font-size: 14px; line-height: 20px; letter-spacing: 0.4px; opacity: 0.8; }
  .value { font-size: 20px; line-height: 28px; font-weight: 500; }
  .bar {
    display: flex; align-items: center; gap: 4px; padding: 4px; overflow-x: auto;
    scrollbar-width: none; border-radius: 28px; background: rgba(139, 145, 151, 0.1);
  }
  .bar button {
    display: inline-flex; align-items: center; justify-content: center; gap: 8px;
    flex: 1 0 auto; height: 48px; min-width: 48px; padding: 0 16px; border-radius: 24px;
    font-size: 14px; font-weight: 500; white-space: nowrap;
    transition: background-color 180ms ease-in-out;
  }
  .bar button.small { flex: none; width: 56px; padding: 0; }
  .bar button[aria-pressed="true"] { background: var(--accent); color: var(--on-accent, #1c1200); }
  .line { flex: none; width: 1px; height: 40px; background: var(--divider-color); }
  .auto {
    display: flex; align-items: center; gap: 14px; min-height: 64px; padding: 10px 16px;
    border-radius: 16px; background: rgba(139, 145, 151, 0.1); text-align: start;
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

/** Everything the card is about. Used in the pop-up and in the card itself. */
class ClimateContent extends Base {
  connectedCallback() {
    this._update();
  }

  setConfig(config) {
    this._config = config;
    // Draw it again with the new settings. The controls themselves are kept
    this._content = this._problem = undefined;
    this._update();
  }

  set hass(hass) {
    this._hass = hass;
    this._update();
  }

  /** Run something, and show the message of Home Assistant if it fails. */
  async _run(task) {
    try {
      await task();
    } catch (err) {
      fire(this, "hass-notification", { message: err?.message || "This did not work" });
    }
  }

  _build() {
    const config = this._config;
    const root = this.shadowRoot ?? this.attachShadow({ mode: "open" });
    this._content = make("div", "content");
    this._title = config.show_name === false ? undefined : make("h2");
    if (this._title) this._content.append(this._title);
    const shared = (this._shared = make("div", "shared"));
    this._content.append(shared);
    root.replaceChildren(make("style", "", CONTENT_STYLE), this._content);

    this._values = [];
    const readings = make("div", "readings");
    for (const [label, entity] of [
      ["Energy used today", config.energy],
      ["Power draw now", config.power],
    ]) {
      if (!entity) continue;
      const cell = make("div");
      const value = make("div", "value");
      cell.append(make("div", "label", label), value);
      readings.append(cell);
      this._values.push([value, entity]);
    }
    if (this._values.length) shared.append(readings);

    const buttons = config.buttons ?? [];
    this._buttons = buttons.map((config_, index) => this._makeButton(config_, index));
    if (buttons.length) {
      const bar = make("div", "bar");
      bar.setAttribute("role", "group");
      bar.append(...this._buttons);
      // A first button with only an icon, such as on/off, stands apart
      if (buttons.length > 1 && !buttons[0].name) {
        this._buttons[0].after(make("div", "line"));
      }
      shared.append(bar);
    }

    this._auto = undefined;
    if (config.auto_off) this._addAuto(config);
  }

  _colorButton(element, color) {
    if (!element.probe) {
      element.style.setProperty("--accent", cssColor(color));
      element.probe = make("span");
      element.probe.hidden = true;
      element.probe.style.color = cssColor(color);
      element.append(element.probe);
    }
    // The browser knows the real color, which can come from the theme. Look every
    // time, as the theme can be loaded later or change
    const text = textOn(getComputedStyle(element.probe).color);
    if (element.style.getPropertyValue("--on-accent") !== text) {
      element.style.setProperty("--on-accent", text);
    }
  }

  _makeButton(button, index) {
    const element = make("button", button.name ? "" : "small");
    if (button.icon || !button.name) {
      element.append(makeIcon(button.icon || "mdi:gesture-tap-button"));
    }
    if (button.name) element.append(make("span", "", button.name));
    element.addEventListener("click", () => {
      if (button.type === "action") {
        fire(this, "hass-action", {
          config: { entity: this._config.entity, tap_action: button.tap_action },
          action: "tap",
        });
        return;
      }
      this._run(() => press(this._hass, this._config, button));
    });
    element.dataset.index = index;
    return element;
  }

  _addAuto({ auto_off }) {
    const auto = (this._auto = make("button", "auto"));
    auto.setAttribute("role", "switch");
    const text = make("span", "text");
    this._autoText = make("small");
    text.append(make("b", "", "Turn off automatically"), this._autoText);
    auto.append(makeIcon("mdi:timer-outline"), text, make("span", "track"));
    auto.addEventListener("click", () =>
      this._run(() =>
        this._hass.callService(
          auto_off.split(".")[0],
          this._hass.states[auto_off]?.state === "on" ? "turn_off" : "turn_on",
          { entity_id: auto_off }
        )
      )
    );
    this._shared.append(auto);
  }

  /** Below the line: the controls Home Assistant itself has for this one. */
  async _addControls() {
    this._controls ??= loadControls();
    const content = this._content;
    let controls;
    try {
      controls = await this._controls;
    } catch (err) {
      console.warn(`${CARD}: the normal controls could not be loaded`, err);
      this._controls = undefined; // try again next time
      controls = make("div", "problem", "The controls could not be loaded");
    }
    // The settings can be changed in the meantime
    if (this._content !== content) return;
    this._climate = controls;
    this._update();
    content.append(controls);
    if (controls.extrasHidden || controls.className === "problem") return;
    // The More Info Extras integration adds the same buttons to these controls
    controls.extrasHidden = true;
    await controls.updateComplete;
    controls.shadowRoot?.append(make("style", "", ".extras { display: none !important; }"));
  }

  _update() {
    const hass = this._hass;
    const config = this._config;
    if (!hass || !config) return;
    if (!this._content) {
      this._build();
      this._addControls();
    }
    if (this._title) setText(this._title, nameOf(hass, config));
    const climate = hass.states[config.entity];
    const group = online(hass, config);
    const accent =
      colorOf(climate) ??
      colorOf(group.find(isOn)) ??
      "var(--state-climate-heat-color, #ff8100)";
    if (this._content.style.getPropertyValue("--accent") !== accent) {
      this._content.style.setProperty("--accent", accent);
    }

    for (const [value, entity] of this._values) {
      setText(value, formatState(hass, hass.states[entity]));
    }

    const active = activeButtons(hass, config);
    this._buttons.forEach((element, index) => {
      const button = config.buttons[index];
      element.disabled = button.type !== "action" && !group.length;
      setAttribute(element, "aria-pressed", String(active.has(index)));
      if (button.color && active.has(index)) this._colorButton(element, button.color);
      if (!button.name) {
        const turnsOn =
          button.power === "on" || (button.power !== "off" && !group.some(isOn));
        const label =
          button.type === "power" || !button.type
            ? `Turn ${groupOf(config).length > 1 ? "all " : ""}${turnsOn ? "on" : "off"}`
            : `Button ${index + 1}`;
        setAttribute(element, "aria-label", label);
      }
    });

    if (this._auto) {
      const auto = hass.states[config.auto_off];
      const enabled = auto?.state === "on";
      this._auto.disabled = isOffline(auto);
      setAttribute(this._auto, "aria-checked", String(enabled));
      const disabledText =
        groupOf(config).length > 1
          ? "They stay on until you turn them off"
          : "Stays on until you turn it off";
      const enabledText =
        config.auto_off_text || auto?.attributes.friendly_name || config.auto_off;
      setText(
        this._autoText,
        !auto ? `${config.auto_off} was not found` : enabled ? enabledText : disabledText
      );
    }

    if (this._climate?.localName === "more-info-climate") {
      this._climate.hass = hass;
      this._climate.stateObj = climate;
    }
    const problem = !config.entity
      ? "Choose an air conditioner in the settings of this card"
      : climate
        ? ""
        : `${config.entity} was not found`;
    if (problem && !this._problem) {
      this._problem = make("div", "problem");
      this._shared.after(this._problem);
    }
    if (this._problem) {
      setText(this._problem, problem);
      this._problem.hidden = !problem;
    }
  }
}

/* ---------- The pop-up ---------- */

const DIALOG_STYLE = `
  dialog {
    box-sizing: border-box; width: min(580px, 100vw - 32px); max-width: none;
    max-height: calc(100dvh - 72px); padding: 0; border: 0; overflow: hidden;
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
  @media (max-width: 599px) {
    dialog {
      width: 100vw; margin: auto 0 0; max-height: calc(100dvh - 48px);
      border-end-start-radius: 0; border-end-end-radius: 0;
    }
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

class PopupDialog extends Base {
  /** Called by Home Assistant, which also gives us `hass` from then on. */
  async showDialog(params) {
    this._hass ??= params.hass;
    // The first time, we are only added to the page right after this call
    await Promise.resolve();
    // A card in a pop-up can open another one, which then takes its place
    const isOpen = this._dialog?.open;
    if (!isOpen) this._build();
    this._fill(params);
    if (!isOpen) this._dialog.showModal();
    this._dialog.focus();
  }

  /** Also called by Home Assistant, for the back button. */
  closeDialog() {
    if (this._dialog?.open) this._dialog.close();
    return true;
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
      this._content = undefined;
      dialog.remove();
      fire(this, "dialog-closed", { dialog: this.localName });
    });
    dialog.addEventListener("click", (ev) => {
      // Only the area around the pop-up is the dialog element itself
      if (ev.target === dialog) dialog.close();
    });
    const header = make("header");
    const close = make("button", "close");
    close.setAttribute("aria-label", "Close");
    close.append(makeIcon("mdi:close"));
    close.addEventListener("click", () => dialog.close());
    this._title = make("h2");
    this._title.id = "title";
    header.append(close, this._title);
    this._scroll = make("div", "scroll");
    dialog.append(header, this._scroll);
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
  ha-card.full { padding: 20px 16px; }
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
    return document.createElement(`${CARD}-editor`);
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

/* ---------- The settings ---------- */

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
};
const HELP = {
  name: "Optional. Without it, the name of the air conditioner is used.",
  entities: "Without a choice, the buttons only work for the air conditioner above.",
  energy: "Shown as: Energy used today. Choose a sensor that starts at zero every day.",
  power: "Shown as: Power draw now.",
  auto_off: "The card gets a switch that turns this automation on and off.",
  auto_off_text: "Optional. Without it, the name of the automation is shown.",
};
const BUTTON_LABELS = {
  name: "Text on the button",
  icon: "Icon",
  type: "When you tap it",
  power: "Turn on or off",
  hvac_mode: "Mode",
  temperature: "Temperature",
  preset_mode: "Preset",
  fan_mode: "Fan mode",
  swing_mode: "Swing mode",
  swing_horizontal_mode: "Horizontal swing mode",
  tap_action: "Action",
  color: "Color",
  color_when: "When the button is colored",
  color_entity: "Entity",
  color_state: "State",
};
const BUTTON_HELP = {
  name: "Not needed if you choose an icon.",
  hvac_mode: "Fill this in if the button should also turn them on.",
  color: "Optional. Without it, the color of the mode, such as orange for heating.",
  color_state: "Optional. Without it, the button is colored while the entity is on.",
};
const TYPES = {
  power: "Turn all on or off",
  set: "Set all air conditioners",
  action: "Run an action",
};
const WHEN = {
  match: "When all have these settings",
  any_on: "When at least one air conditioner is on",
  all_on: "When all air conditioners are on",
  all_off: "When all air conditioners are off",
  entity: "When an entity has a certain state",
  never: "Never",
};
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
  const fields = {
    power: [{ name: "power", selector: select(optionsOf(POWER)) }],
    set: settingFields(hass, config, button),
    action: [{ name: "tap_action", selector: { ui_action: { default_action: "none" } } }],
  };
  const entity = button.color_entity;
  return [
    { name: "name", selector: { text: {} } },
    { name: "icon", selector: { icon: {} } },
    { name: "type", required: true, selector: select(optionsOf(TYPES)) },
    ...fields[type],
    {
      name: "color_when",
      required: true,
      selector: select(optionsOf(type === "set" ? WHEN : others)),
    },
    ...(when === "entity" ? [{ name: "color_entity", selector: { entity: {} } }] : []),
    ...(when === "entity" && entity
      ? [{ name: "color_state", selector: { state: { entity_id: entity } } }]
      : []),
    ...(when === "never" ? [] : [{ name: "color", selector: { ui_color: {} } }]),
  ];
};

/** Remove empty values, and what belongs to another choice. */
const cleanButton = (button) => {
  const type = button.type ?? "power";
  const cleaned = { ...button };
  const standard = type === "set" ? "match" : "never";
  // This was chosen for another kind of button
  if (type !== "set" && cleaned.color_when === "match") delete cleaned.color_when;
  if (cleaned.color_when && cleaned.color_when !== "entity") {
    delete cleaned.color_entity;
    delete cleaned.color_state;
  }
  if (cleaned.color_when === standard) delete cleaned.color_when;
  if (!cleaned.color_entity) delete cleaned.color_state;
  const keys = {
    power: ["power"],
    set: SETTINGS,
    action: ["tap_action"],
  }[type];
  return Object.fromEntries(
    ["type", "name", "icon", ...keys, "color_when", "color_entity", "color_state", "color"]
      .filter((key) => cleaned[key] != null && cleaned[key] !== "")
      .map((key) => [key, cleaned[key]])
  );
};

const describe = (hass, button) => {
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
  return { on: "Turns all on", off: "Turns all off" }[button.power] ?? "Turns all on or off";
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
  .item ha-form { display: block; padding: 8px 16px 16px; }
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

class ClimateEditor extends Base {
  setConfig(config) {
    this._config = config;
    this._update();
  }

  set hass(hass) {
    this._hass = hass;
    this._update();
  }

  get _list() {
    return this._config.buttons ?? [];
  }

  _changed(config) {
    this._config = config;
    fire(this, "config-changed", { config });
    this._update();
  }

  _setButtons(buttons) {
    this._changed({ ...this._config, buttons });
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
    this._form = this._makeForm(LABELS, HELP, (value) => {
      const config = { ...this._config, ...value };
      for (const { name } of mainSchema(config)) {
        const empty = config[name] == null || config[name] === "" || config[name].length === 0;
        if (empty && name !== "entity") delete config[name];
      }
      // These are the defaults
      if (config.show_name) delete config.show_name;
      if (!isPopup(config)) delete config.display;
      this._changed(config);
    });
    this._items = make("div");
    const add = make("button", "add", "Add button");
    add.addEventListener("click", () => {
      this._opened = this._list.length;
      this._setButtons([...this._list, { type: "set" }]);
    });
    root.append(
      make("style", "", EDITOR_STYLE),
      this._form,
      make("h3", "", "Buttons"),
      make("p", "", "They work for all air conditioners you chose for the shared buttons."),
      this._items,
      add
    );
    this._ready = true;
    this._update();
  }

  _makeRow(index, count) {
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
      this._setButtons(buttons);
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
          this._setButtons(this._list.filter((_, i) => i !== index));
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
      form = this._makeForm(BUTTON_LABELS, BUTTON_HELP, (value) =>
        this._setButtons(this._list.map((b, i) => (i === index ? cleanButton(value) : b)))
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
    if (this._schemaFor !== isPopup(this._config)) {
      this._schemaFor = isPopup(this._config);
      this._form.schema = mainSchema(this._config);
    }
    this._form.data = { show_name: true, display: "card", ...this._config };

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
      const isPower = (button.type ?? "power") === "power";
      setText(title, button.name || (isPower ? "On/off" : "Button without text"));
      setText(text, describe(hass, button));
      icon.icon = button.icon || "mdi:gesture-tap-button";
      icon.style.color = button.color ? cssColor(button.color) : "";
      if (!form) return;
      form.hass = hass;
      const schema = buttonSchema(hass, this._config, button);
      const key = JSON.stringify(schema);
      if (form.schemaKey !== key) {
        form.schemaKey = key;
        form.schema = schema;
      }
      form.data = {
        type: "power",
        ...(isPower ? { power: "toggle" } : {}),
        color_when: whenOf(button),
        ...button,
      };
    });
  }
}

/* ---------- A pop-up with cards of your choice ---------- */

/** The cards of a pop-up, one below the other. */
class PopupContent extends Base {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
  }

  async setCards(cards) {
    // A single card fills the pop-up. More cards keep their own borders
    const style = `
      :host { display: block; }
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
const openPopup = (hass, { title, cards }, entity) =>
  showPopup(
    getApp(),
    hass,
    title || hass.states[entity]?.attributes.friendly_name,
    () => {
      const content = make(`${POPUP}-content`);
      content.setCards(cards ?? []);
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
    this._form.schema = [{ name: "title", selector: { text: {} } }];
    this._form.computeLabel = () => "Title of the pop-up";
    this._form.computeHelper = () => "Optional. Without it, the name of the entity is used.";
    this._form.addEventListener("value-changed", (ev) => {
      const { title } = ev.detail.value;
      const { title: _, ...popup } = this._popup;
      this._changed(title ? { title, ...popup } : popup);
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
    this._form.data = { title: this._popup.title };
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
  customElements.define(`${CARD}-editor`, ClimateEditor);
  customElements.define(CARD, ClimateCard);
  customElements.define(`${POPUP}-content`, PopupContent);
  customElements.define(`${POPUP}-editor`, PopupEditor);
  window.addEventListener("action", onAction, true);
  window.addEventListener("hass-action", onHassAction, true);
  extendMenus();
  window.customCards = window.customCards || [];
  window.customCards.push({
    type: CARD,
    name: "Climate Card",
    description: "An air conditioner, with your own buttons for all of them together",
    preview: true,
    documentationURL: "https://github.com/LucoPh/CustomCards",
  });
}

export { VERSION, activeButtons, buttonSchema, cleanButton, describe, popupOf, press, textOn };
