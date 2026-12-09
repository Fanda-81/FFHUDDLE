# FF-HUDDLE Day 3

Base `cb399b3` from `feat/codex-sim-core`. Review branch `feat/codex-net-1v1`.
Server imports the Day 2 simulation and reads the three numeric motion manifests. Room ticks use the Day 2 50 ms step with its existing three physics substeps. The browser receives authoritative snapshots and interpolates actors and ball over 50 ms.

## Run on Windows

From the Three.js repo in PowerShell, run `npm ci`. Then open two PowerShell terminals in that directory.

Terminal 1:

```powershell
$env:PORT = '8787'
$env:MAX_ACTIVE_ROOMS = '1'
$env:QUICK_MATCH_AI_TIMEOUT_MS = '15000'
npm run server:dev
```

Terminal 2:

```powershell
$env:VITE_WS_URL = 'ws://127.0.0.1:8787/'
npm run build
npm exec vite -- preview --host 127.0.0.1 --port 5184 --strictPort
```

If port 5184 is occupied by an older dev server, stop that process in its terminal first. For a development server, replace the last two lines with `npm run dev -- --port 5184 --strictPort`.

1. Open `http://127.0.0.1:5184/?quickplay=1` in two browser windows. In A, create a friend room. In B, enter A's four-character code or open A's copied challenge link.
2. Click **立即进入** in both windows or wait five seconds. Pick a play and press **战术就绪** in each. Tap A's right stick to snap. Use the left stick, receiver markers and defensive right stick. Both windows should show the same score, clock, down and field positions from their respective viewpoints.
3. In C, create a friend room. Verify queue position 1. Click **排队期间先打本地 AI 热身**, then tap the right stick. Optionally open C's challenge link in D to queue the pair.
4. Close A and B. C's reservation becomes a friend room. With D present, both immediately receive the ready dialog followed by automatic entry after five seconds.
5. Reset the test by closing the windows. To check quick-match fallback, run the server with `QUICK_MATCH_AI_TIMEOUT_MS=150` and press **快速匹配** on one client. Two clients can pair within the normal 15-second window.
6. Run `npm run check`, `npm test` and `npm run build`. The integration tests open real loopback sockets, so Windows execution sandboxes must allow localhost networking.

## Wire contract

All text messages are JSON. Commands use version 1. Lobby commands and heartbeat are transport operations. Only gameplay `client_input` and `play_call` alter match decisions.

| Direction | Types | Contents |
|---|---|---|
| Client → server | `create_room`, `join_room`, `quick_match`, `leave` | `join_room` carries `roomCode` |
| Client → server | `client_input` | `version, tick, slot, input`; connection permits only its team's current controlled slot |
| Client → server | `play_call` | `version, team, playId, ready`; accepted only during huddle from the connection's own team |
| Client ↔ server | `ping`, `pong` | Echo timestamp for RTT. WS transport also uses ping/pong to remove dead sockets |
| Server → client | `session`, `room_ready` | Opaque resume token, then code, team, waiting/reconnected flags and authoritative `downReset` |
| Server → client | `matching`, `queue_update`, `match_ai_fallback` | Timeout, queue position/length/estimate, or local AI fallback |
| Server → client | `down_reset` | Day 2 precise snapshot on huddle/pre-snap/stoppage/end; whistle adds result and yards |
| Server → client | `opponent_disconnected`, `opponent_reconnected` | Team and remaining reconnect allowance when disconnected |
| Server → client | `room_closed`, `error`, `input_rejected` | Room released, unusable room code, or wrong active slot |

During `LIVE_PLAY`, the server sends Day 2's **144-byte** binary layout every 50 ms. Headers and `ACTION_IDS` are unchanged. Scores, roster ownership, offensive/defensive calls, and precise formation coordinates travel in JSON. The server creates session IDs with cryptographic randomness, retains disconnected sessions for 20 seconds while the opponent remains, and binds the reconnected socket to the original team. Tokens are kept in page memory. Reconnect sends the token as a query parameter, so production proxies should omit query strings from access logs.

Huddle has a 15-second deadline. There is a 12-second pre-snap deadline for a connected offense and an 800 ms fallback for disconnected offense at pre-snap entry. A room waiting for a friend expires after two minutes. A finished match releases the room after a short result window. Queue position estimates use 45 seconds per entry. Defense uses the primary slot in this release.

## Production

Build the service with `npm run server:build`. In a dedicated service directory, place the resulting `server/index.mjs` and the three numerical files at `public/assets/motion.json`, `public/assets/qb/motion.json` and `public/assets/mocap-20261208/motion.json`. Install the locked `ws` version from this repo's package-lock into the service directory. Start with `node server/index.mjs` under a process supervisor. The compiled service needs `ws`, plus Node built-ins. Player models and frontend textures are served by the static web host.

Use a TLS reverse proxy with WebSocket upgrade for the public endpoint and restrict browser origins with `ALLOWED_ORIGINS=https://your-web-host` (comma separated if needed). Set `VITE_WS_URL=wss://your-api-host/` when building the hosted web client. The 40-room default is a cap. Size a 2C2G server with workload measurements before promising 40 simultaneous rooms.

## Files

- `server/room_server.ts` and `server/index.ts` implement the room lifecycle, authentication, FIFO scheduling and authority.
- `src/core/sim/match_simulation.ts` and `match_rules.ts` add team-bound controller and play-call support.
- `src/core/net/ws_client.ts` handles binary frames, JSON control, heartbeat and reconnect.
- `src/app/online_match.ts` and `match_game.ts` drive the lobby, warmup, local-to-online transition and snapshot presentation.
- `src/ui/match_hud.ts` and `style.css` add local-team-aware labels and the online UI.
- `tests/net_server_1v1.test.ts` covers real socket flows.
