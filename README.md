# Margin

A notepad for every webpage. Open the side panel on any page to write a note, highlight text on the page in four colors, and see all your notes and highlights later on a web dashboard.

```
margin/
├── extension/   Chrome extension (Manifest V3): side panel notepad + on-page highlights
└── server/      Node API (Express + built-in SQLite) that also serves the web dashboard
```

## Run it

**1. Start the server** (Node 22.13 or newer)

```bash
cd server
npm install
npm start          # → http://localhost:4000
```

Data lives in `server/data/margin.db`. Set `PORT`, `DATA_DIR` or `JWT_SECRET` to override the defaults.

**2. Load the extension**

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and pick the `extension/` folder.
3. Pin Margin and click its icon. The notepad opens in the side panel.
4. Sign up (or log in). Under **Server** you can point it at a different address.

**3. Open the dashboard** at http://localhost:4000 (or **All my notes ↗** in the side panel) and log in with the same account.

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
| GET | `/api/pages` | All pages with notes and highlights |
| GET | `/api/pages/lookup?url=` | The page for one URL, or `null` |
| PUT | `/api/pages` | `{url, title, favicon, note}`: save a page's note |
| PATCH | `/api/pages/:id` | `{note}`: edit a note |
| DELETE | `/api/pages/:id` | Delete a page with its highlights |
| POST | `/api/highlights` | `{url, title, favicon, text, color}` |
| DELETE | `/api/highlights/:id` | Delete a highlight |

A page with an empty note and no highlights is removed automatically, so just visiting a page never clutters the dashboard.

## Deploying

To use it outside your own machine, host `server/` anywhere that runs Node with a persistent disk, put it behind HTTPS, and enter that address under **Server** in the extension's login screen. Passwords are hashed with scrypt, and sessions are 30-day JWTs.
