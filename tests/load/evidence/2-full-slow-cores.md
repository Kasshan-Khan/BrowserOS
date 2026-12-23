# Load test: full

**1,250 active users** worked. 1,500 was too much: 95% of actions took up to 2713 ms (limit 1000 ms).

| Users online | Actions per second | Half faster than | 95% faster than | Messages arrive within (95%) | Opening the desktop (95%) | Failed | CPU (100% = one core) | Server memory | Result |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 250 | 24.3 | 23 ms | 49 ms | 45 ms | 0.2 s | 0 | 34% | 350 MB | passed |
| 500 | 47.5 | 24 ms | 53 ms | 55 ms | 2.4 s | 0 | 59% | 463 MB | passed |
| 750 | 72.9 | 28 ms | 94 ms | 83 ms | 7.3 s | 0 | 83% | 663 MB | passed |
| 1000 | 96.9 | 42 ms | 109 ms | 105 ms | 5.4 s | 0 | 98% | 686 MB | passed |
| 1250 | 122 | 105 ms | 370 ms | 288 ms | 12.0 s | 0 | 120% | 760 MB | passed |
| 1500 | 134.9 | 1038 ms | 2713 ms | 1890 ms | 14.9 s | 30 | 126% | 848 MB | **too much** |

- Problems on the way to 1500 users: open desktop: no answer in 15 s 30
- 95% faster than (ms), by action, at 1500 users: connect 4711, open desktop 14867, list folder 1841, open file 1848, save file 3208, search 1724, send message 1891
- Settings: 20 arrivals per second, each step measured for 15 seconds
- Computer: 13th Gen Intel(R) Core(TM) i5-13420H, 12 threads, 16 GB memory, Windows 10.0.26300, Node.js v24.6.0
- App: commit 8c9599f, build ID18vDB0_D9aPhr-BGrCu
- Run: 2026-12-23T09:39:23.802Z to 2026-12-23T09:42:48.028Z
- Note: Server limited to the four slow cores (E-cores) of the processor
