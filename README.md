# CustomCards for Home Assistant

My own dashboard cards. Needs Home Assistant 2025.8 or newer.

- [Open pop-up](#open-pop-up): an extra choice for what happens when you tap a card. It
  opens a pop-up with cards of your choice.
- [Climate Card](#climate-card): an air conditioner, with your own buttons for several of
  them together.
- [Separate cards](#separate-cards): the parts of the Climate Card, as cards of their own.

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
    gap: 16 # optional, the space between the cards in pixels
    cards:
      - type: custom:climate-popup-card
        entity: climate.living_room
```

The pop-up opens in the same place as the ones of Home Assistant. On a phone, swipe it down to
close it.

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
  You can also choose the color of its text and icon, both for while it is colored and for
  while it is not.

For another air conditioner, duplicate the card and change **Air conditioner in this
card**.

## Timer Card

A timer with digits that flip like an old clock.

<img src="images/timer-card.png" alt="A timer with large flipping digits for minutes and seconds, and a bar with pause, cancel, 5, 10 and 15 minutes" width="410">

It uses a timer of Home Assistant, so it keeps running when you close the page. Make one
under **Settings > Devices & services > Helpers > Create helper > Timer**.

- The bar has play/pause and cancel, and your own **quick times**. Tap one and press play, or
  turn on *Start right away*.
- Or tap the digits while the timer is not running: the top half of a digit for more, and the
  bottom half for less.
- It starts with the duration of the timer in Home Assistant, and goes back to it after it ran.
- You can hide the text on top, the words below the digits and the bar, and show hours.
- You can choose the color, and whether the play/pause button is colored while it runs.
- When the time is up, the digits are colored for a minute. For a sound or a notification, make
  an automation for the event `timer.finished`.

## Selector Card

Choose one of several options. The highlight slides to the one you tap.

<img src="images/selector-card.png" alt="Two selectors. One has an on/off button, a line and the modes of an air conditioner as icons. The other has Home, Away and Night" width="410">

- Choose a **dropdown** and its options appear by themselves, or **air conditioners** for their
  modes. You can change these options, or add your own, which can do the same as the buttons of
  the Button Bar Card.
- Each option has its own text, icon and colors.
- Optional: an **on/off button**, with or without a line next to it. It has the same settings as
  a button of the Button Bar Card. If it turns something on and off, the highlight is gray
  while that is off. Choosing an option turns it on again, unless you turn that off.
- Home Assistant does not know whether an action, such as a script, is chosen. The card then
  remembers what you tapped, until you refresh the page. Or choose an entity that tells it.

## Separate cards

Use only the parts you want, in your own order, and also for other things than air
conditioners.

<img src="images/separate-cards.png" alt="Five cards below each other that look like one: energy and power, a bar with buttons, a switch, a line, and the controls of an air conditioner" width="360">

- **Status Card**: the state of one or more entities, next to each other. It can also show
  an attribute, such as the current temperature of an air conditioner. Tap one for
  more-info, or choose another action.
- **Button Bar Card**: your own buttons, for anything. A button can turn one or more lights,
  switches, fans and so on, on or off, or run an action such as a script or scene. If you
  choose air conditioners, it can also have the same buttons as the Climate Card.
- **Switch Card**: a wide switch for an automation, light, fan and so on, with your own
  text, icon and color.
- **Climate Controls Card**: the dial and modes of an air conditioner.
- **Separator Card**: a line. You can choose its length, thickness and color.

They have no background, so that several of them together look like one card. You can turn
on a background in the settings of each card, except for the line. To keep them together
on a dashboard, put them in a *Vertical stack*, or choose them for an
[Open pop-up](#open-pop-up).

**Space between cards**: each of these cards, and the Climate Card, has *Extra space above*
and *Extra space below*. A negative number moves cards closer together. A card with a
background also has *Space inside the card*: lower that first if there is too much empty space,
because a negative number can slide one background over the other. A pop-up has one setting
for the space between all its cards.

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

In YAML, the types are `custom:climate-popup-card`, `custom:custom-status-card`,
`custom:custom-button-bar-card`, `custom:custom-switch-card`, `custom:custom-timer-card`,
`custom:custom-selector-card`, `custom:custom-climate-controls-card` and `custom:custom-separator-card`.

## Development

```
npm test
```
