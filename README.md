# oldmananders.github.io

Personal site for Anders Skaarup Johansen: two hand-maintained pages served by GitHub Pages from the root of `main`.

- `index.html` — About: research, data, hobbies, GitHub activity
- `cv.html` — CV: printable A4 sheets with detail pop-ups
- `assets/` — stylesheet, script, fonts and images; no build step

Preview locally with `python -m http.server` and open <http://localhost:8000>.

`head`, header and footer are duplicated in both HTML files — edit both. `.nojekyll` stops GitHub Pages running Jekyll on the raw files. The activity strip reads the public GitHub API and is cached in `localStorage` for an hour.
