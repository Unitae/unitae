---

slug: territories-settings
title: What does the Settings › Territories page control?
summary: Territory kinds, address source, assignment durations and display.
module: settings
permission: CanConfigureTerritorySettings
keywords: settings, territories, kinds, telephone, BANO, addresses, survey, duration, assignments, display, map, PMR, accessibility, postal codes
related: phone-territories, bano
order: 0
---

This page sets the territories of the whole congregation. It has four sections, from top to bottom.

## Building survey

- **BANO file**: the `https` address of the CSV file of your department. Clearing the field stops the sync.
- **Postal codes**: the codes whose addresses are imported.
- **Building survey validity**: how long a survey stays valid, in months, up to 120.

## Assignment duration

Once the given time has passed, an assignment is late. Each kind has its own time: **House-to-house, campus and hotels**, **Businesses** and **Telephone**, in days. A campaign has its own dates.

## Territory kinds

For each kind, the roles that may receive it. With no role chosen, any publisher may receive it. On the **Phone** row, the switch turns the telephone kind on; it is off by default.

## Display

- **Show the map in My territories for territories based on addresses**: publishers see the entrances of their territory on a map. This needs a base map on the instance. A territory based on a zone always shows its map.
- **Show the list of addresses in My territories for territories based on zones**: besides the map, publishers can read the list of addresses in their zone. If the map isn’t available, the list is always shown.
- **Print the list of addresses on the territory card for territories based on zones**: the printed territory card shows the map of the zone. With this option, a second page gives the list of addresses. If the map isn’t available, the list is always printed.
- **Accessibility (reduced mobility)**: shows, in lists and on the page of a house-to-house territory, the entrances accessible to people with reduced mobility.
