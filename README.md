# DriveDry App

DriveDry is a web app that tells Virginia Beach (US) drivers whether their low lying route is at risk of tidal flooding. It uses live NOAA tide data.

> **Informational only, check [weather.gov](https://www.weather.gov/akq/).**

This version is built with just three well-known languages and **no tools to install**:

| Language | File | Job |
| --- | --- | --- |
| **HTML** | `index.html` | The structure of the page (title, boxes, chart area) |
| **CSS** | `style.css` | How it looks (colors, layout, traffic light, phone sizing) |
| **JavaScript** | `app.js` | The brain (gets NOAA data, does the math, fills in the page) |

There are also `manifest.webmanifest` (lets iPhones add it to the Home Screen) and an `images/` folder with the app icons.

## How to run it

**Easiest:** Download project files to your computer and double-click `index.html`. It opens in your browser and loads live data from NOAA. You need an internet connection.

You can also check working version on its web app <https://drivedry.us>.

If your browser blocks something when opening the file directly, run a tiny local server instead:

```bash
python3 -m http.server 8000
```

Then open <http://localhost:8000>.

## Put it on your iPhone

1. Upload the whole folder to any free website host that uses HTTPS (for example GitHub Pages, Netlify Drop, or Cloudflare Pages).
2. Open the web address in **Safari** on your iPhone.
3. Tap **Share**, then **Add to Home Screen**.

## What it does

- Gets live water levels and tide predictions from NOAA station **8638610 (Sewells Point)**.
- Lets you choose from **7 flood-prone routes**.
- Shows **green / yellow / red** (also written as Clear / Watch / At risk), plus the **next high tide**.
- Shows a **"Safe again at..."** time with a ticking countdown.
- Draws a **48-hour chart** (past 24 hours + next 24 hours). Touch or drag across it for exact values.
- Works on phones and computers.

## How the colors are decided

All heights are feet above **MLLW** (the zero line NOAA measures tides from).

- **Red:** the newest NOAA reading is at or above your route's trigger.
- **Yellow:** the water is within 0.5 ft of the trigger, or is forecast to reach it in the next 6 hours.
- **Green:** everything else.

NOAA's official flood stages at Sewells Point are Action 4.0, Minor 4.5, Moderate 5.5 and Major 6.5 ft. Each route's trigger is one of those stages plus a small guess:

| Route | Trigger | How it's made |
| --- | --- | --- |
| Pleasure House Rd | 4.25 ft | Action + 0.25 |
| Shore Drive side streets | 4.5 ft | Minor |
| Great Neck Rd | 5.0 ft | Minor + 0.5 |
| Rudee Loop & Birdneck Rd | 5.0 ft | Minor + 0.5 |
| Sandbridge Rd | 5.5 ft | Moderate |
| Pungo Ferry Rd | 6.0 ft | Moderate + 0.5 |
| Oceanfront cross-streets | 6.5 ft | Major |

**These route triggers are approximate.** The "plus a small guess" part is an estimate, not a measured road height.

## Things to try (change the code and see what happens)

Open `app.js` and look at the top:

- **Add or change a route:** edit the `AREAS` list. Each route has a `stage` (action, minor, moderate or major) and an `extra` number of feet.
- **Make yellow show up sooner:** change `WATCH_MARGIN` from `0.5` to `1.0`.
- **Change how long roads take to drain:** change `DRAIN_MINUTES`.
- **Change the colors:** open `style.css` and edit the color list at the very top (`:root`).

## Limits

- One tide gauge (Sewells Point) stands in for the whole city. Back Bay and ocean-side routes are affected by wind and local conditions it can't see.
- It does not know about rain, road closures, or forecast storm surge.
- "Safe again at" is an estimate. NOAA's tide table covers only the normal tide, so we add the extra water we see right now and fade it out over 24 hours.
- NOAA's newest readings are preliminary (not quality-checked yet).
- This is a student project and is not connected to NOAA, the National Weather Service, or the City of Virginia Beach.


