# Wobble Rumble

A wobbly party game for the browser: single player against bots, plus multiplayer rooms with friends.

## What's in here

| File | What it does |
|---|---|
| `public/index.html` | The whole game |
| `server.js` | Serves the game and runs the multiplayer rooms |
| `package.json` | Tells Render how to start the server |
| `render.yaml` | Optional one-click setup for Render |

## Mod key

Kick, teleport, rockets and the jumpscare only reach other players if you unlock them with a
secret key. Set it on Render as an environment variable named `MOD_KEY` (pick any long secret
word or phrase). The first time you use one of those buttons, the game asks for the key and
then remembers it in your browser.

## Run it on your own computer (optional)

```
npm install
MOD_KEY=yoursecret npm start
```

Then open http://localhost:3000
