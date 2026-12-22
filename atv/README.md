# MINDMELT — endless generative visuals for TVs

Everything is in one file, `index.html`. It needs no installs, no internet and no libraries. It's plain ES5 JavaScript with Canvas 2D, so it also works on older smart-TV browsers.

## Run it on a TV

TV browsers can't open files from your PC, so the page has to be served from a web address:

- **Easiest:** drag `index.html` onto a free static host (Netlify Drop, GitHub Pages, Cloudflare Pages), then open that URL in the TV's browser.
- **Over your home Wi-Fi:** in this folder, run `python -m http.server 8765`. On the TV, open `http://<your-PC's-IP>:8765`. To find your PC's IP, run `ipconfig` and look for "IPv4 Address".
- **On a computer or laptop connected to the TV over HDMI:** double-click `index.html`, then press **F** for fullscreen.

## Remote controls

| Button | Menu closed | Menu open |
|---|---|---|
| OK / Enter | open settings | select |
| ◀ ▶ | previous / next visual | change the value |
| ▲ ▼ | next / previous palette | move between rows |
| Back | — | close the menu |
| 1–9 | presets | |
| 0 / Red button | randomize everything | |
| Green / Yellow / Blue | palette / symmetry / autopilot on-off | |

Settings are saved automatically on each device.

## If it stutters

Go to **Display → Quality** and choose Low or Potato, or set **Frame-rate cap** to 30 fps. The default, Auto, already lowers the resolution by itself on slow hardware.
