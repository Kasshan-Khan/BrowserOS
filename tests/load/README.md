# Load test

How many people can use one BrowserOS server at the same time? This folder has the answer, the evidence, and the tool to check it yourself.

## Result

One server process on a laptop served **1,000 active users** well: 95 of 100 actions took 0.11 s or less in every recorded run, and none failed. The breaking point was between 1,250 and 1,750 users.

| Users online | 95% of actions faster than | Opening the desktop (95%) | Failed | CPU (100% = one core) | Server memory |
| :--- | ---: | ---: | ---: | ---: | ---: |
| 250 | 0.04 s | 0.18 s | 0 | 32% | 396 MB |
| 500 | 0.04 s | 0.10 s | 0 | 59% | 491 MB |
| 750 | 0.06 s | 0.67 s | 0 | 82% | 511 MB |
| 1,000 | 0.10 s | 2.3 s | 0 | 101% | 620 MB |
| 1,250 | 0.15 s | 6.6 s | 0 | 107% | 719 MB |
| 1,500 | 0.42 s | 10.2 s | 0 | 125% | 833 MB |
| 1,750 | 2.9 s | 13.2 s | 37 | 125% | 895 MB |

This is [run 1](evidence/1-full.md). *Opening the desktop* is the wait of people who arrive while the others work, 20 of them per second. The laptop has an Intel i5-13420H and 16 GB of memory, and also ran Postgres, Redis and the simulated users.

### Does it repeat?

| Run | Worked | Too much | 95% of actions, at 1,000 users |
| :--- | ---: | ---: | ---: |
| [1. Normal](evidence/1-full.md) | 1,500 | 1,750 | 0.10 s |
| [2. Server only on the slow cores](evidence/2-full-slow-cores.md) | 1,250 | 1,500 | 0.11 s |
| [3. Normal, repeated](evidence/3-full.md) | 1,500 | 1,750 | 0.10 s |
| [4. Normal, only up to 1,250](evidence/4-full-up-to-1250.md) | 1,250 | not tried | 0.05 s |

The two normal runs, 1 and 3, broke at the same step. This processor has four fast and four slow cores, and Windows decides which ones the server gets, so the same test can be quicker or slower. Run 2 shows the worst case, with the server allowed on the slow cores only. Run 4 was the quickest.

Trial runs before reports were saved gave lower limits: 1,000 users worked, but 1,250 who all arrived without a pause did not. So count on about 1,000, not 1,500.

### What this shows

- **The limit is the processor.** Node.js runs the app's JavaScript on one core. At 1,000 users that core was between 74% and 101% busy, and once it is full everything has to wait. It can go a little over 100% because Node.js does some work beside the JavaScript.
- **Arriving is harder than staying.** Opening the desktop is the most expensive thing people do. While 20 arrived per second, 95 of 100 waited up to 5.4 s with 1,000 users online, and over 10 s with 1,500. With 50 arriving per second it was 8.0 s with only 500 online ([run 5](evidence/5-rush.md)).
- **Open connections cost little.** 3,000 people connected but doing nothing used 266 MB of memory and 6% of a core ([run 6](evidence/6-idle.md)).

### What it does not show

- **The live site.** It runs on Render's free plan with 0.1 of a core and 512 MB of memory. From the processor time per user measured here, a few dozen active users is a fair guess, but that has not been measured.
- **Slow internet or a distant database.** Everything ran on one computer, so real users wait longer than these times.
- **Everything the app can do.** Signing in, uploads, group chats, shared editing and calls are not part of the test.
- **Several servers.** Live events go through Redis so that servers can share the work, but that has not been tested.

## Evidence

[`evidence/`](evidence) has the runs behind these results, recorded on 23 December 2026 for the app at commit `8c9599f`:

| Run | Summary | All numbers |
| :--- | :--- | :--- |
| Normal run | [1-full.md](evidence/1-full.md) | [1-full.json](evidence/1-full.json) |
| Server limited to the slow cores (set by hand in Windows, not by the tool) | [2-full-slow-cores.md](evidence/2-full-slow-cores.md) | [2-full-slow-cores.json](evidence/2-full-slow-cores.json) |
| Normal run, repeated | [3-full.md](evidence/3-full.md) | [3-full.json](evidence/3-full.json) |
| Normal run with an earlier list of steps, which ended at 1,250 | [4-full-up-to-1250.md](evidence/4-full-up-to-1250.md) | [4-full-up-to-1250.json](evidence/4-full-up-to-1250.json) |
| 50 people arrive every second | [5-rush.md](evidence/5-rush.md) | [5-rush.json](evidence/5-rush.json) |
| Open connections only | [6-idle.md](evidence/6-idle.md) | [6-idle.json](evidence/6-idle.json) |

The `.json` files are as the tool saved them, only renamed. They have every number: settings, limits, computer, app version, results and failures of each step, and the server's processor use, memory and connections for every second. The summaries are made from them, and you can make them again:

```bash
npm run test:load report=tests/load/evidence/1-full.json
```

## Run it yourself

You need the local setup from the [main README](../../README.md#-developer-self-install-local-development): Node.js, the packages, `.env`, and Postgres and Redis (`docker compose up -d`) with the migrations applied. The app does not have to be running, because the test starts its own copy on port 3100.

```bash
npm run build
npm run test:load quick
```

| Command | What it does | Time |
| :--- | :--- | :--- |
| `npm run test:load quick` | Up to 300 users, for a first look | about 1 minute |
| `npm run test:load` | Up to 2,000 users, to find the limit | 3 to 5 minutes |
| `npm run test:load rush` | 50 people arrive every second | under 1 minute |
| `npm run test:load idle` | Up to 3,000 open connections that do nothing | about 1 minute |
| `npm run test:load users=600` | Up to your own number, in four steps | depends on the number |
| `npm run test:load help` | Shows all settings | |

Your reports are saved in `tests/load/results/`, which Git ignores. For numbers you can compare:

- Close other programs, and plug in a laptop.
- Run `npm run build` again after changing the code.
- Run the test twice. Times differ between runs, most of all on processors with fast and slow cores.
- If nothing breaks, try more users. On macOS and Linux, run `ulimit -n 10000` first, so that enough connections can be open.

The test refuses to run against a database or Redis on another computer, because it would overload a live site. It deletes its test users at the end, also after Ctrl+C. If it is closed by force, the next run deletes them.

The recorded runs were made on Windows. The tool uses nothing specific to Windows, but it has not been tried on macOS or Linux yet.

## How it works

1. It writes test users to the database, each with a home folder, 10 text files and up to 6 friends. They skip the sign-up page, because hashing passwords is slow on purpose.
2. It starts the built app as in production, with a small [monitor](monitor.cjs) inside that reports processor time and memory every second.
3. Users arrive, 20 per second. Each one opens the desktop and keeps a live connection.
4. Every 5 to 15 seconds each user does one thing:

   | Action | Share |
   | :--- | ---: |
   | List a folder | 35% |
   | Open a file | 20% |
   | Save a file | 20% |
   | Send a message to a friend | 20% |
   | Search | 5% |

5. When everyone in a step has arrived, it measures for 15 seconds. Then the next group arrives. Opening the desktop is measured while they arrive.

A step fails, and the test ends, when one of these is true:

- More than 1% of actions fail, counting those of people arriving. No answer within 15 seconds is a failure.
- The slowest 5% of actions take more than 1 second. Opening the desktop is reported separately and does not count here.
- More than 1% of users lose their connection.
- The computer has less than 400 MB of memory free. This protects the computer and says nothing about the app. It is not checked on macOS, which reports free memory differently.

If the test itself falls behind, the report has a warning, because the measured times would then be too high.
