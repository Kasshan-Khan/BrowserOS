// Loaded into the server by run.cjs: reports its CPU time, memory and event loop delay once a second.
'use strict';
if (process.send) {
  const { monitorEventLoopDelay } = require('perf_hooks');
  const delay = monitorEventLoopDelay({ resolution: 10 });
  delay.enable();
  setInterval(() => {
    const { user, system } = process.cpuUsage();
    process.send({ at: Date.now(), cpuMs: (user + system) / 1000, rssMb: process.memoryUsage.rss() / 2 ** 20, lagMs: delay.percentile(99) / 1e6 });
    delay.reset();
  }, 1000).unref();
  process.on('disconnect', () => process.exit()); // the test was closed: do not stay behind
}
