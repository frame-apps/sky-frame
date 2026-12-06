# Sky Frame

A picture-frame flight tracker for an old Android tablet. Four views rotate on a timer:

- **Board**: the nearest flight in split-flap tiles (route, airline, type, registration, altitude, speed, distance, heading)
- **Overhead**: the closest aircraft in a list
- **Radar**: traffic around your home location
- **Runway**: landing, taxiing, parked and departing aircraft at a chosen airport

Tap the left or right side of the screen to change view, and tap the gear for settings: home location, airport, radar radius, rotation time, units and which views to show. Settings are saved on the device.

## How it fits together

| Part | Where | Updates |
|---|---|---|
| `index.html` (the app) | GitHub Pages | Publishes automatically on every push to `main` |
| `worker/worker.js` (data relay) | Cloudflare Worker `skyframe` | Rarely needs changing; paste it into the Worker editor if it does |

The tablet opens the Worker address and reloads itself around 3am each night, so anything pushed here reaches it by the next morning. The Worker serves the latest `index.html` from GitHub Pages (cached for 5 minutes) and relays live data, because the flight services don't allow web pages to read their data directly.

## Data sources

- Live positions: [adsb.lol](https://api.adsb.lol/docs), with [adsb.fi](https://github.com/adsbfi/opendata) as a backup (airplanes.live dropped in Dec 2026: it now points free users to paid API plans. OpenSky was tried but blocks requests from Cloudflare, so the Worker's OpenSky code is dormant)
- Routes: adsb.lol route lookup, falling back to [adsbdb](https://www.adsbdb.com)

These are free community feeds for non-commercial use, so coverage and routes can be missing or wrong. Not for navigation.

Add `?demo` to the address to see the views with sample traffic.
