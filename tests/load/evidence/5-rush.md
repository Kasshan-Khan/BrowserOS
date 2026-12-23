# Load test: rush

**500 active users** worked. The limit was not reached.

| Users online | Actions per second | Half faster than | 95% faster than | Messages arrive within (95%) | Opening the desktop (95%) | Failed | CPU (100% = one core) | Server memory | Result |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | 8.4 | 22 ms | 43 ms | 72 ms | 2.2 s | 0 | 16% | 244 MB | passed |
| 500 | 46.9 | 25 ms | 62 ms | 60 ms | 8.0 s | 0 | 56% | 490 MB | passed |

- 95% faster than (ms), by action, at 500 users: connect 2680, open desktop 8044, list folder 49, open file 62, save file 72, search 87, send message 62
- Settings: 50 arrivals per second, each step measured for 10 seconds
- Computer: 13th Gen Intel(R) Core(TM) i5-13420H, 12 threads, 16 GB memory, Windows 10.0.26300, Node.js v24.6.0
- App: commit 8c9599f, build ID18vDB0_D9aPhr-BGrCu
- Run: 2026-12-23T09:47:22.564Z to 2026-12-23T09:48:03.925Z
