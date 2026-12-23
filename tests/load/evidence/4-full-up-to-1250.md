# Load test: full

**1,250 active users** worked. The limit was not reached.

| Users online | Actions per second | Half faster than | 95% faster than | Messages arrive within (95%) | Opening the desktop (95%) | Failed | CPU (100% = one core) | Server memory | Result |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 250 | 24.3 | 10 ms | 15 ms | 15 ms | 0.1 s | 0 | 16% | 401 MB | passed |
| 500 | 50.7 | 14 ms | 34 ms | 36 ms | 0.0 s | 0 | 41% | 553 MB | passed |
| 750 | 73.6 | 15 ms | 39 ms | 36 ms | 0.1 s | 0 | 61% | 579 MB | passed |
| 1000 | 99.6 | 20 ms | 54 ms | 55 ms | 0.3 s | 0 | 74% | 691 MB | passed |
| 1250 | 122.1 | 23 ms | 58 ms | 51 ms | 1.3 s | 0 | 90% | 713 MB | passed |

- 95% faster than (ms), by action, at 1250 users: connect 506, open desktop 1324, list folder 55, open file 52, save file 74, search 56, send message 52
- Settings: 20 arrivals per second, each step measured for 15 seconds
- Computer: 13th Gen Intel(R) Core(TM) i5-13420H, 12 threads, 16 GB memory, Windows 10.0.26300, Node.js v24.6.0
- App: commit 8c9599f, build ID18vDB0_D9aPhr-BGrCu
- Run: 2026-12-23T09:18:50.914Z to 2026-12-23T09:21:24.238Z
