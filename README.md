# What Would You Do?

A browser game about system design. Pick a company, run its architecture for
eight weeks, and survive traffic spikes, outages and tight budgets.

Plain JavaScript modules, no framework, no build step, no backend.

## Run it

    npm start      # serves the folder, then open the address it prints
    npm test       # engine, tutorial and balance tests (Node 20 or newer)

Opening `index.html` directly will not work, because browsers block modules on `file://`.

After changing a file, run `npm run stamp` before you commit. It updates the version of each file in
`index.html`, so returning players never get a mix of old and new files. The tests fail if you forget.

## Read the code in this order

1. `src/parts.js`: every decision a player can make, with its cost and trade-off.
2. `src/engine.js`: start with `tick` (one hour), then `simulateWeek`, then `bestAlternative`.
3. `test/engine.test.js`: each test states one system design rule.
4. `src/worlds/`: the four companies and their events. Data, not logic.
5. `src/game.js`: difficulty, random events and scoring.
6. `src/tutorial.js`: 19 lessons and the coached practice game. Also data, solved by the real engine.
7. `src/story.js`: turns numbers into the incident log.
8. `src/ui.js`, `src/chart.js`, `src/diagram.js`: screens, week chart, live diagram.

## Build mode

`src/build/` is a second game on the same ideas: players draw the network themselves.

- `devices.js`: 26 devices, their capacity, cost, settings, and what each can be cabled to.
- `network.js`: simulates any layout. `visit` walks a request through the cables, and is used both to spread load over all paths and to trace one request.
- `levels.js`: 24 levels in six chapters, and their solutions. The tests play every solution.
- `hints.js`: three-step hints that read the player's own board. The tests follow them from the start to a solved level.
- `goals.js`: a level's goals, the Tough check, and the comparison between two designs.
- `board.js`: the canvas (drag, cable, pan, zoom). `build.js`: tabs, the phone sheet, undo, goals, badges, sharing.

## Learning the ideas

- `src/concepts.js`: a two-minute tutorial for every device and idea, as data. Each demo is two small networks under the same traffic.
- `src/tour.js`: the first-visit tour, and the short ones for a first board and a first company.
- `src/explain.js`: shows one, and runs the demo on the real simulator. The tests check that every demo proves its point.

## Playing together

`src/friends.js` runs the screens. The parts worth reading are the pure ones:

- `src/build/match.js`: patches for shared editing, attacks and scoring. No network code, so it is easy to test.
- `src/build/goals.js`: whether a board meets a level's goals.
- `src/build/net.js`: rooms over WebRTC. Browsers are introduced by the free public PeerJS server and then talk directly. The host relays messages.

Players send patches instead of whole boards, so two people can edit at once. After a quiet moment the host sends its board, which settles any crossed edits.
Everything received is rebuilt from known devices and value ranges (`readDesign`) before it is used.
Battle scores are calculated on both sides by the same deterministic simulator, so no server is needed. That also means a modified client could cheat, which is fine for friends and would not be for rankings.

To add a device, describe it in `devices.js`, then give it a handler in `network.js` if it forwards requests.

## How the engine works

A week is 168 hourly ticks. Each tick pushes traffic through edge, servers, cache and database.
At every step `served = min(1, capacity / load)`, and latency follows `base / (1 - utilisation)`.

Three things carry over from one hour to the next, and most of the interesting behaviour comes from them:

- **Queue backlog**, so bursts can be absorbed but sustained load cannot.
- **Cache warmth**, so a restart hurts for hours.
- **Last hour's load**, which is all autoscaling can see, so it is late to sudden spikes.

The engine is pure: same inputs, same result. That makes three features cheap:
replaying a week with one change ("what if"), an autopilot to compare scores with,
and checking that a random set of events can be survived before dealing it.

## Editing a finished week

`report` in `src/ui.js` keeps the player's edited setup in `game.trial` and reruns `simulateWeek` after each change.
The real result is never touched, and edits obey the same engineering days the player had.

## Add a company

Copy a file in `src/worlds/`, change the traffic mix, daily curve, prices and events, and add it to `WORLDS` in `src/game.js`.

## Simplifications

- Prices, token costs and model quality are game numbers, not real ones.
- Everyone lives in one time zone, and an hour is the smallest unit of time.
- Replicas have no lag except at failover.
- Retries, connection pools and cold database pages are not modelled.

## Credits

- [PeerJS](https://peerjs.com) (MIT), in `src/vendor/`
- [Anek](https://github.com/EkType/Anek) typeface by Ek Type (SIL Open Font License), in `fonts/`
