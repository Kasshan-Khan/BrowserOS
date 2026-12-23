# Load test: full

**1,500 active users** worked. 1,750 was too much: 95% of actions took up to 2858 ms (limit 1000 ms).

| Users online | Actions per second | Half faster than | 95% faster than | Messages arrive within (95%) | Opening the desktop (95%) | Failed | CPU (100% = one core) | Server memory | Result |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 250 | 24.4 | 20 ms | 37 ms | 36 ms | 0.2 s | 0 | 32% | 396 MB | passed |
| 500 | 49 | 22 ms | 43 ms | 38 ms | 0.1 s | 0 | 59% | 491 MB | passed |
| 750 | 74.7 | 27 ms | 62 ms | 56 ms | 0.7 s | 0 | 82% | 511 MB | passed |
| 1000 | 98.6 | 36 ms | 99 ms | 92 ms | 2.3 s | 0 | 101% | 620 MB | passed |
| 1250 | 120.6 | 50 ms | 150 ms | 125 ms | 6.6 s | 0 | 107% | 719 MB | passed |
| 1500 | 147.9 | 171 ms | 416 ms | 360 ms | 10.2 s | 0 | 125% | 833 MB | passed |
| 1745 | 143.4 | 1003 ms | 2858 ms | 2739 ms | 13.2 s | 37 | 125% | 895 MB | **too much** |

- Problems on the way to 1750 users: send message: ECONNREFUSED 3, save file: ECONNREFUSED 5, list folder: ECONNREFUSED 9, open desktop: ECONNREFUSED 12, connect: websocket error 5, search: ECONNREFUSED 1, open file: ECONNREFUSED 2
- 95% faster than (ms), by action, at 1745 users: connect 6790, open desktop 13200, list folder 2672, open file 2546, save file 3600, search 2511, send message 2740
- Settings: 20 arrivals per second, each step measured for 15 seconds
- Computer: 13th Gen Intel(R) Core(TM) i5-13420H, 12 threads, 16 GB memory, Windows 10.0.26300, Node.js v24.6.0
- App: commit 8c9599f, build ID18vDB0_D9aPhr-BGrCu
- Run: 2026-12-23T09:35:09.059Z to 2026-12-23T09:38:58.419Z
