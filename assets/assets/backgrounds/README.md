# Player backgrounds

Drop image files in this folder and they appear as choices under the player's
**Look** sheet. Nothing else has to change — no code, no pubspec edit: the
folder is declared as a whole, and the app reads the bundle's asset manifest at
launch to see what is in it.

- Accepted: `.jpg`, `.jpeg`, `.png`, `.webp`
- Only files sitting directly in this folder are offered. Resolution variants
  (`2.0x/name.jpg`, `3.0x/name.jpg`) still work — Flutter picks the right one
  for whichever picture is chosen.
- Order in the sheet is the filename's, so a `01-`, `02-` prefix controls it.

Two things worth knowing when choosing pictures:

- They are shown dimmed and with a wash toward the bottom, because the titles
  and controls drawn on top were designed against a dark ground. A picture that
  looks washed out here is behaving correctly.
- Portrait shots suit it better than landscape: the background is cropped to
  cover a phone-shaped screen.

The file is not deleted when the app updates, and nothing is downloaded — these
ship inside the build.

## Sources

All six bundled pictures are public domain or CC0, from Wikimedia Commons, so
no credit is required — kept here so their origin is not lost.

| File | Picture | Licence |
|---|---|---|
| 01-pillars-of-creation.jpg | Pillars of Creation (NIRCam image), NASA/ESA/CSA/STScI | Public domain |
| 02-orion-nebula.jpg | M42 Orion Nebula and M43 | CC0 |
| 03-orion-infrared.jpg | Spitzer's Orion, NASA/JPL-Caltech | Public domain |
| 04-ngc-6357.jpg | Emission nebula NGC 6357, NASA/ESA | Public domain |
| 05-eagle-nebula.jpg | Fairy of Eagle Nebula, NASA/ESA | Public domain |
| 06-butterfly-nebula.jpg | NGC 6302 (Butterfly Nebula), Hubble 2009 | Public domain |

Resized to 1080 pixels wide and re-encoded (quality 82, metadata stripped).
