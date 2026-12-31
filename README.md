# CustomCards for Home Assistant

My own dashboard cards. There is one card so far. Needs Home Assistant 2025.8 or newer.

## Climate Popup Card

A tile for one air conditioner. Tap it to open a pop-up with your own shared buttons,
and below the line the normal controls of that air conditioner. The more-info window of
Home Assistant is not changed.

<img src="images/climate-popup-card.png" alt="The pop-up. At the top: energy and power, a bar with the buttons on/off, 16 °C, 20 °C and Sleeping, and a switch to turn off automatically. Below a line: the normal controls of this air conditioner" width="420">

Everything is set up in the card editor, and everything except the air conditioner is
optional:

- **Air conditioner in this card**: for the tile, the title and the controls below the
  line.
- **Air conditioners for the shared buttons**: the ones the buttons work for, for example
  all that share an outdoor unit.
- **Energy and power sensor**.
- **Automation for turning off automatically**: adds a switch that turns that automation
  on and off.
- **Buttons**, as many as you like. Each one can:
  - *Turn all on or off*. By default it turns them off if at least one is on, and
    otherwise on.
  - *Set all air conditioners*: mode, temperature, preset, fan and swing. Settings you
    leave empty are not changed, and an air conditioner that does not have a setting skips
    it. The button is colored while all of them have these settings.
  - *Run an action*, such as a scene or a script. Choose a switch or helper if the button
    should be colored while that is on.

For another air conditioner, duplicate the card and change **Air conditioner in this
card**.

## Install

With [HACS](https://hacs.xyz):

1. In HACS, open the menu with the three dots and choose **Custom repositories**.
2. Paste `https://github.com/LucoPh/CustomCards`, choose the type **Dashboard** and add it.
3. Search for **CustomCards** in HACS, download it and refresh the page.
4. Edit your dashboard, choose **Add card** and search for **Climate Popup Card**.

Without HACS: copy `dist/CustomCards.js` to `/config/www/`, and add
`/local/CustomCards.js` as a **JavaScript module** under **Settings > Dashboards >
Resources**.

## Development

```
npm test
```
