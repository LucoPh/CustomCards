# CustomCards for Home Assistant

My own dashboard cards. Needs Home Assistant 2025.8 or newer.

- [Popup Card](#popup-card): a pop-up with cards of your choice, that anything on your
  dashboard can open.
- [Climate Card](#climate-card): an air conditioner, with your own buttons for several of
  them together.

## Popup Card

More-info for everything: a pop-up with one or more cards you choose.

1. Add a **Popup Card** to your dashboard. Give it a title, for example `My AC`, and choose
   the cards to show in it. You only see this card while you edit the dashboard.
2. The editor shows its address, for example `#my-ac`. To choose another one, fill in
   **Address**.
3. Edit any other card on the same dashboard. Under **Interactions**, choose **Navigate**
   and enter that address as the path (**Add custom path**).

Good to know:

- It works for everything that has the interaction *Navigate*: tap, hold, double tap, the
  icon of a tile, badges and most custom cards.
- The Popup Card can be on any view of the dashboard. A pop-up can also open another one.
- While you edit the dashboard, tap *the preview* of the card in its editor to see the
  pop-up.
- A link such as `/my-dashboard/0#my-ac` opens the dashboard with the pop-up, for example
  from a notification.

## Climate Card

Your own shared buttons for several air conditioners, and below the line the normal
controls of one of them. The card is a tile that opens all of this in a pop-up, the way
more-info does. You can also show everything directly in the card.

<img src="images/climate-card.png" alt="The pop-up. At the top: energy and power, a bar with the buttons on/off, 16 °C, 20 °C and Sleeping, and a switch to turn off automatically. Below a line: the normal controls of this air conditioner" width="420">

Everything is set up in the card editor, and everything except the air conditioner is
optional:

- **Air conditioner in this card**: for the tile, the title and the controls below the
  line.
- **Show as**: a tile that opens a pop-up, or everything directly in the card.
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
4. Edit your dashboard, choose **Add card** and search for **Popup Card** or
   **Climate Card**.

Without HACS: copy `dist/CustomCards.js` to `/config/www/`, and add
`/local/CustomCards.js` as a **JavaScript module** under **Settings > Dashboards >
Resources**.

In YAML, the types are `custom:popup-card` and `custom:climate-popup-card`.

## Development

```
npm test
```
