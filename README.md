# Margin

A notepad for every webpage. Open the side panel on any page to write a note, highlight text on the page in four colors, and see all your notes and highlights later on a web dashboard.

```
margin/
├── extension/   Chrome extension (Manifest V3): side panel notepad + on-page highlights
└── server/      Node API (Express + built-in SQLite) that also serves the web dashboard
```

## Live

- **Dashboard:** https://margin-notes-gup5.onrender.com
- **Hosting:** Render free web service + free Render Postgres (`render.yaml`). Every push to `main` redeploys.

The free web service sleeps after 15 minutes idle, so the first request after a break takes up to a minute. The free database expires on **28 Jan 2027** unless it's upgraded to a paid plan in the Render dashboard.

## Install the extension

1. Download this repo (Code → Download ZIP) and unzip it, or `git clone` it.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and pick the `extension/` folder.
4. Pin Margin and click its icon. The notepad opens in the side panel.
5. Sign up, then use the same account on the dashboard.

The extension talks to the hosted server by default. To use your own, change the address under **Server** on its login screen.

## Run the server locally

```bash
cd server
npm install
npm start          # → http://localhost:4000
```

Without `DATABASE_URL` it uses PGlite (Postgres compiled to WebAssembly), stored in `server/data/`, so no database install is needed. Set `DATABASE_URL` to use a real Postgres server, and `PORT`, `DATA_DIR` or `JWT_SECRET` to override the defaults. In the extension, set **Server** to `http://localhost:4000`.

## Using it

- **Notes:** type in the side panel. It saves as you type and follows whichever tab you're on. There's one note per page URL (the `#hash` is ignored).
- **Highlights:** select text → right-click → **Highlight with Margin** → pick a color, or press `Alt+Shift+H` for yellow. Highlights come back when you revisit the page. Click one in the side panel to scroll to it; click × to delete it.
- **Dashboard:** every page you've saved, newest first. Filter by site, search across titles, URLs, notes and highlights (press `/`), and click a card to edit or delete.

## API

All routes except `/api/auth/*` need `Authorization: Bearer <token>`.

| Method | Route | What it does |
| --- | --- | --- |
| POST | `/api/auth/signup` | `{email, password}` → `{token, user}` |
| POST | `/api/auth/login` | `{email, password}` → `{token, user}` |
| GET | `/api/me` | Current user |
| DELETE | `/api/me` | Delete the account and all its notes |
| GET | `/api/pages` | All pages with notes and highlights |
| GET | `/api/pages/lookup?url=` | The page for one URL, or `null` |
| PUT | `/api/pages` | `{url, title, favicon, note}`: save a page's note |
| PATCH | `/api/pages/:id` | `{note}`: edit a note |
| DELETE | `/api/pages/:id` | Delete a page with its highlights |
| POST | `/api/highlights` | `{url, title, favicon, text, color}` |
| DELETE | `/api/highlights/:id` | Delete a highlight |

A page with an empty note and no highlights is removed automatically, so just visiting a page never clutters the dashboard.

## Deploying your own copy

`render.yaml` is a Render Blueprint: in Render, choose **New → Blueprint**, point it at your fork, and it creates the web service and database and links them. Anywhere else, run `server/` with Node 20+ and set `DATABASE_URL`, `JWT_SECRET` and `NODE_ENV=production`.

Passwords are hashed with scrypt, sessions are 30-day JWTs, and login/signup are rate limited per IP.
