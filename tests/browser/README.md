# Browser tests

These drive the real game in headless Chrome with Playwright (Python).

```bash
pip install playwright && python -m playwright install chromium   # once
(cd www && python3 -m http.server 8766) &                          # serve the game
python3 tests/browser/layout.py       # HUD overlaps on 7 phone sizes x 4 control schemes
python3 tests/browser/controls.py     # fake gamepad, wheel drag, arrows, free roam, crashes, fps
python3 tests/browser/finish_flow.py  # finish a level, stars, next level, back button
python3 tests/browser/bot_drive.py    # a bot actually reverses trucks into bays and parks
```

The scripts expect Chrome at `/usr/bin/google-chrome`; change `executable_path` (or remove
it to use Playwright's own Chromium).

## path_accuracy.py
Drives the real game physics (same per-frame code, 60 fps) through 17 scenarios per vehicle
(holding the wheel, self-centring in each mode, arrows held/released, tyres still catching up,
light/full pedal, already moving...) and measures how far each unit's real rear corners end up
from the predicted path lines. `python3 tests/browser/path_accuracy.py [combo ids]`.
Last run: worst 1.8 cm over all 5 vehicles.
