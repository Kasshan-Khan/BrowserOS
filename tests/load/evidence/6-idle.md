# Load test: idle

**3,000 open connections** worked. The limit was not reached.

| Users online | Failed | CPU (100% = one core) | Server memory | Result |
| ---: | ---: | ---: | ---: | ---: |
| 1000 | 0 | 3% | 223 MB | passed |
| 3000 | 0 | 6% | 266 MB | passed |

- Settings: 100 arrivals per second, each step measured for 10 seconds, connections only
- Computer: 13th Gen Intel(R) Core(TM) i5-13420H, 12 threads, 16 GB memory, Windows 10.0.26300, Node.js v24.6.0
- App: commit 8c9599f, build ID18vDB0_D9aPhr-BGrCu
- Run: 2026-12-23T09:48:28.109Z to 2026-12-23T09:49:32.613Z
