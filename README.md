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
