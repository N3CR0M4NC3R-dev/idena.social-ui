# idena.social-ui

UI is live: https://idena.social

## Running it yourself

With [Node.js](https://nodejs.org) 20.19+ or 22.12+:

```sh
npm install
npm run build
npm run preview
```

Then open http://localhost:4173. The built app is in `dist/`. Any static web server can host it, as long as it serves `index.html` for every path.

The build includes a Content Security Policy that blocks injected scripts. `npm run dev`, for working on the code, runs without it.

## Link previews

A shared link to a post or profile shows its author, text and picture. Apps that make link previews don't run the site's JavaScript, so on idena.social a small server (`src/linkPreview/`) answers them with the page's tags. Everyone else gets the app as usual.

A long video shows a thumbnail: a frame the app picks when the video is posted, kept in the video's first piece. Videos posted before thumbnails, and those up to 900 KB, show their author's picture instead.

`npm run build` builds this server into `dist-link-preview/`. You don't need it to run the app yourself: links to your copy then show the site's own preview, from `index.html`.
