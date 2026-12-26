# To do

Tick items off as they are finished: `- [ ]` becomes `- [x]`.

Store requirements change, so check them on each store's developer pages before submitting.

## Done

- [x] Playback speed, 0.25× to 3×, with presets
- [x] Preserve pitch
- [x] A-B loop with progress bar markers, including before first play
- [x] Progressive Mode
- [x] README
- [x] Automated test against a mock player bar

## 1. Test on the real Spotify Web Player

- [ ] All buttons appear in the right places
- [ ] Speed stays set, and the progress bar keeps up
- [ ] Pitch toggle sounds right when slowed down and sped up
- [ ] A-B loop repeats without stalling or skipping
- [ ] A and B set before first play work after pressing play
- [ ] Flags and highlight line up with the progress bar
- [ ] Progressive Mode speeds up on each repeat and stops at the target
- [ ] Song change resets speed and loop (including autoplay and crossfade)
- [ ] Premium and free accounts (ads in particular)
- [ ] Podcasts, which have their own speed control
- [ ] Chrome, Edge and Firefox

## 2. Branding

- [ ] Settle the name. Stores may reject a name that starts with "Spotify"; something like "Practice Controls for Spotify" is safer
- [ ] Design an original logo (not Spotify's logo or a lookalike)
- [ ] Export icons at 16, 32, 48 and 128 px into `icons/`
- [ ] Add the icons to `manifest.json`

## 3. Store material

- [ ] Short and long descriptions
- [ ] Screenshots (1280×800)
- [ ] Small promo image for Chrome (440×280)
- [ ] Privacy policy stating that no data is collected or sent
- [ ] "Not affiliated with or endorsed by Spotify" notice in the listing and README
- [ ] Support contact or link to GitHub issues
- [ ] Read Spotify's terms of use for anything that affects publishing

## 4. Package

- [ ] Set the version to `1.0.0`
- [ ] Add `data_collection_permissions` (`"required": ["none"]`) under `gecko` in `manifest.json` for Firefox
- [ ] Zip only `manifest.json`, `src/`, `icons/` and `LICENSE`
- [ ] Install from the zip once to confirm it works

## 5. Publish

- [ ] Chrome Web Store: register as a developer (one-time fee), upload, submit for review
- [ ] Firefox Add-ons: upload and submit
- [ ] Microsoft Edge Add-ons: upload and submit
- [ ] Add the store links to the README

## Repository

- [ ] Merge `practice-controls` into `main`

## Ideas, not decided

- [ ] Progressive Mode on whole-song repeats
- [ ] Option to keep the speed across songs
- [ ] Keyboard shortcuts for A, B and clear
- [ ] Fine-tune A and B after setting them
- [ ] Save loops for each song
