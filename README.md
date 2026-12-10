# Battleship

A browser-based Battleship game where you command a fleet against a computer opponent.

## Play

Open `index.html` in your browser, or serve the folder locally:

```bash
python3 -m http.server 8000
```

Then visit [http://localhost:8000](http://localhost:8000).

## Features

- Classic 10×10 grid with a five-ship fleet (Carrier, Battleship, Cruiser, Submarine, Destroyer)
- Click-to-place fleet deployment with rotation, randomization, and live placement previews
- Computer opponent with Easy, Normal, and Hard hunt-and-target AI
- Turn-based gunnery with animated hit/miss markers and floating combat text
- Fleet status tracking, sunk-ship reveals, and victory/defeat stats
- Synthesized sound effects with a mute toggle
- Responsive layout, keyboard support, and reduced-motion support

## Tech

Vanilla HTML, CSS, and JavaScript — no build step or dependencies.
