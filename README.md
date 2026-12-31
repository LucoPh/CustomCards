# CustomCards for Home Assistant

My own dashboard cards. Needs Home Assistant 2025.8 or newer.

- [Open pop-up](#open-pop-up): an extra choice for what happens when you tap a card. It
  opens a pop-up with cards of your choice.
- [Climate Card](#climate-card): an air conditioner, with your own buttons for several of
  them together.

## Open pop-up

More-info, but with your own cards.

<img src="images/open-pop-up.png" alt="The settings of a tile card. In the menu for the tap behavior, Open pop-up is selected, between More info and Toggle" width="480">

1. Edit a card and open **Interactions**.
2. Choose **Open pop-up**, for example as **Tap behavior**.
3. Pick a card. Its normal settings appear right there. With the plus you can add more
   cards to the same pop-up.

Good to know:

- The pop-up is saved in the card you tap. If you copy that card, the pop-up goes along.
- Cards that do not offer *More info* do not have this choice either, such as the markdown
  card. Custom cards have it if they use the menu of Home Assistant.
- Home Assistant has no official way to add a choice to this menu, so a new version can
  break it. The card then opens the normal more-info, and your pop-up stays saved.

In YAML:

```yaml
tap_action:
  action: more-info
  popup:
    title: My AC # optional
    cards:
      - type: custom:climate-popup-card
        entity: climate.living_room
```

## Climate Card

Your own shared buttons for several air conditioners, and below the line the normal
controls of one of them. It can also be a tile that opens all of this in a pop-up.

<img src="images/climate-card.png" alt="The pop-up. At the top: energy and power, a bar with the buttons on/off, 16 °C, 20 °C and Sleeping, and a switch to turn off automatically. Below a line: the normal controls of this air conditioner" width="420">

Everything is set up in the card editor, and everything except the air conditioner is
optional:

- **Air conditioner in this card**: for the tile, the title and the controls below the
  line.
- **Show as**: everything directly in the card, or a tile that opens a pop-up.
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
    it.
  - *Run an action*, such as a scene or a script.

  For each button you choose its **color**, and **when it is colored**: when all have the
  settings of the button, when at least one is on, when all are on, when all are off, when
  an entity has a certain state, or never.

For another air conditioner, duplicate the card and change **Air conditioner in this
card**.

## Install

With [HACS](https://hacs.xyz):

1. In HACS, open the menu with the three dots and choose **Custom repositories**.
2. Paste `https://github.com/LucoPh/CustomCards`, choose the type **Dashboard** and add it.
3. Search for **CustomCards** in HACS, download it and refresh the page.
4. Edit your dashboard, choose **Add card** and search for **Climate Card**, or
   edit a card and choose **Open pop-up**.

Without HACS: copy `dist/CustomCards.js` to `/config/www/`, and add
`/local/CustomCards.js` as a **JavaScript module** under **Settings > Dashboards >
Resources**.

In YAML, the type of the card is `custom:climate-popup-card`.

## Development

```
npm test
```
