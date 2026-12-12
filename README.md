# BECOME AN FDE – The MNC Mission

A browser-based **3D multiplayer** game for the AI Bootcamp FDE stall. 3–6 players join on their own phones or laptops, walk around a cartoon MNC office together, solve five technical missions, then meet in the Command Centre and press **DEPLOY SOLUTION** before the 3-minute timer runs out.

Built with **HTML/CSS/JavaScript + Three.js** (3D), **Node.js + Express** (server) and **Socket.IO** (real-time multiplayer). No Supabase, no API keys, no bots.

---

## 1. Run it locally

You need **Node.js 18 or newer** (https://nodejs.org).

```bash
cd become-an-fde
npm install
npm start
```

The terminal prints something like:

```
BECOME AN FDE server running on port 3000
Local:   http://localhost:3000
Network: http://192.168.1.23:3000
Minimum players to start: 3
```

* Open **http://localhost:3000** on the stall laptop and click **Create Room**.
* Players scan the QR code in the waiting lobby, or open the **Network** address on their phones. Phones must be on the **same Wi-Fi / hotspot** as the laptop.
* When everyone is in the lobby, the host presses **Start Game**.

**Practising alone?** Run `npm run dev` instead. This lowers the minimum to 1 player.

> **Tip for the event:** College Wi-Fi often blocks devices from talking to each other ("client isolation"). If phones can't open the Network address, connect the laptop and all phones to a **mobile hotspot**, or deploy online (section 3).

## 2. How the game works

| Stage | Where | What players do |
| --- | --- | --- |
| Mission 1 – Understand the Client | Client Meeting Room | Read the client's message and select the 3 real problems |
| Mission 2 – Investigate the Data | Data Department | Flag the 3 bad cells: invalid email, missing value, impossible age |
| Mission 3 – Fix the AI System | AI Development Lab | Spot the wrong AI prediction, then choose the right training data |
| Mission 4 – Connect the Systems | API Integration Dept | Drag DATABASE → API → AI SYSTEM → DASHBOARD into order |
| Mission 5 – Restore the Server | Server Room | Read the server monitor and pick the fix. This unlocks the Command Centre |
| Final – Deploy the Solution | Command Centre | Everyone must be inside, then press DEPLOY SOLUTION |

* Missions unlock **one after another**. Any player can solve the active mission, and the result syncs to everyone instantly.
* A **wrong answer costs the whole team 5 seconds**.
* If the timer hits 0: **MISSION FAILED!**. If you deploy in time: **MISSION SUCCESSFUL!**
* After a round, the host presses **Play Again** to take everyone back to the lobby.

**Controls**

| | Desktop | Phone / tablet |
| --- | --- | --- |
| Move | W A S D (arrow keys also work) | Joystick, bottom left |
| Camera | Drag with the mouse, scroll to zoom, ← → keys | Drag anywhere on the screen |
| Interact | E | **USE** button |
| Jump | Space | ⤒ button |
| Emotes | 1–4 | Emote buttons |

**Answers (keep these for the stall team):**
M1 = syncing, AI results, dashboard · M2 = Lukas's email, Tom's city, Mei's age · M3 = 🍋 lemon + "more labelled photos of lemons" · M4 = Database → API → AI System → Dashboard · M5 = "Archive and clear old log files…"

## 3. Deploy online (so phones can join from anywhere)

The game needs a host that keeps a Node.js server running and supports WebSockets. **Render** works on its free plan. Vercel and Netlify do not work, because they can't keep a Socket.IO server running.

**Render (recommended)**
1. Put this folder in a GitHub repository.
2. On https://render.com, choose **New → Web Service** and pick the repository.
3. Use these settings: Runtime **Node**, Build command `npm install`, Start command `npm start`.
4. Deploy. You'll get a URL like `https://become-an-fde.onrender.com`.

Free Render services go to sleep after about 15 minutes with no visitors. The first visit then takes around a minute. Open the URL a few minutes before the stall opens.

**Railway / Fly.io / any VPS:** the same steps apply. Run `npm install`, then `npm start`. The server reads the `PORT` environment variable automatically.

## 4. QR codes for participants

* **For each round:** the waiting lobby shows a QR code automatically. It points to `…/?room=CODE`, so scanning it opens the join screen with the code already filled in.
  * If you run locally and open `localhost`, the QR code uses the laptop's network IP, so phones can reach it.
* **For printed sheets / posters:** make a QR code of the game's main address, for example `https://become-an-fde.onrender.com` or `http://192.168.x.x:3000`. You can use any QR generator, or run this from the project folder:
  ```bash
  npx qrcode -o join-qr.png "https://YOUR-GAME-URL"
  ```
  Players scan it, tap **Join Room** and type the 4-letter code shown on the host screen.

## 5. Testing multiplayer

**Manual test (2+ browser windows)**
1. Run `npm run dev` (allows starting with fewer players).
2. Open `http://localhost:3000` in one window and **Create Room**.
3. Open a second window in private/incognito mode (or a different browser, or your phone), choose **Join Room** and enter the code.
4. Start the game. Walk with WASD in one window and watch your character move in the other.
5. Solve a mission in one window. The progress bar and station turn green in both.

**Automated tests** (included and passing):
```bash
npm start                      # in one terminal
npm test                       # 21 checks: rooms, joining, late-join block, movement sync,
                               # mission order, penalties, all missions, deploy rules, play again
```
Timer-runs-out test (Mac/Linux syntax; on Windows PowerShell use `$env:GAME_SECONDS=4; $env:MIN_PLAYERS=1; npm start`):
```bash
GAME_SECONDS=4 MIN_PLAYERS=1 npm start
node tests/timeout-test.js
```
Full browser test with 3 real windows (2 laptops + 1 phone-sized touch screen). It needs Python and Playwright:
```bash
pip install playwright && playwright install chromium
GAME_SECONDS=900 npm start     # longer round, since 3 browsers in one test machine are slow
python tests/browser_test.py   # saves screenshots to ./shots
```

## 6. Project structure

```
become-an-fde/
├── package.json
├── server/
│   ├── index.js        # Express + Socket.IO: rooms, lobby, timer, movement relay, mission checks, QR API
│   └── tasks.js        # mission content and answers (answers never leave the server)
├── public/
│   ├── index.html      # screens: welcome, setup, lobby, HUD, task panel, results
│   ├── css/style.css
│   └── js/
│       ├── main.js       # game flow, networking, controls, camera, HUD, minimap
│       ├── world.js      # 3D office, furniture, signs, stations, collisions
│       ├── character.js  # original cartoon engineer avatars + animations
│       ├── tasks.js      # interactive mission UIs (incl. drag-and-drop)
│       └── map-data.js   # room layout + missions (shared by server and browser)
└── tests/
    ├── socket-test.js
    ├── timeout-test.js
    └── browser_test.py
```

## 7. Settings

| Environment variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | 3000 | Server port |
| `MIN_PLAYERS` | 3 | Players needed before the host can start (`npm run dev` sets 1) |
| `GAME_SECONDS` | 180 | Round length. Only change it for testing |

To change the questions, edit `server/tasks.js`. Each mission's `public` part is what players see, and its `check` function holds the correct answer.

The game loads the Google font "Baloo 2" when internet is available. Offline, it falls back to a system font, and everything else still works without internet on a local network.
