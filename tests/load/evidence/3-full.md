# Load test: full

**1,500 active users** worked. 1,750 was too much: 1.8% of actions failed (limit 1%).

| Users online | Actions per second | Half faster than | 95% faster than | Messages arrive within (95%) | Opening the desktop (95%) | Failed | CPU (100% = one core) | Server memory | Result |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 250 | 24.1 | 21 ms | 47 ms | 79 ms | 0.1 s | 0 | 34% | 341 MB | passed |
| 500 | 50.2 | 20 ms | 45 ms | 43 ms | 0.1 s | 0 | 50% | 470 MB | passed |
| 750 | 74.1 | 28 ms | 68 ms | 66 ms | 0.8 s | 0 | 84% | 605 MB | passed |
| 1000 | 96.3 | 36 ms | 97 ms | 86 ms | 3.0 s | 0 | 97% | 664 MB | passed |
| 1250 | 121.5 | 55 ms | 163 ms | 143 ms | 7.9 s | 0 | 110% | 720 MB | passed |
| 1500 | 142.7 | 151 ms | 433 ms | 388 ms | 11.3 s | 0 | 129% | 821 MB | passed |
| 1741 | 146.8 | 1717 ms | 3695 ms | 3480 ms | 14.3 s | 111 | 128% | 904 MB | **too much** |

- Problems on the way to 1750 users: save file: ECONNREFUSED 9, list folder: ECONNREFUSED 30, open desktop: ECONNREFUSED 27, open file: ECONNREFUSED 14, connect: websocket error 9, send message: ECONNREFUSED 9, search: ECONNREFUSED 5, open desktop: no answer in 15 s 8
- 95% faster than (ms), by action, at 1741 users: connect 6885, open desktop 14332, list folder 3433, open file 3450, save file 5213, search 3525, send message 3481
- Settings: 20 arrivals per second, each step measured for 15 seconds
- Computer: 13th Gen Intel(R) Core(TM) i5-13420H, 12 threads, 16 GB memory, Windows 10.0.26300, Node.js v24.6.0
- App: commit 8c9599f, build ID18vDB0_D9aPhr-BGrCu
- Run: 2026-12-23T09:43:12.416Z to 2026-12-23T09:47:03.559Z
