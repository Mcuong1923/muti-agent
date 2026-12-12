#!/usr/bin/env node
// Chạy shard độc lập (CI/terminal); trong HQ, engine giữ hàng đợi nền và gửi báo cáo cho ticket.
import { queueShard, waitForShards } from '../server/hq/shards.mjs';

const [shard, ticket = process.env.HQ_TICKET, cwd = process.cwd(), spec] = process.argv.slice(2);
try {
  const job = queueShard({ cwd, ticket, shard, spec, onReport: (text) => console.log(text) });
  console.log(JSON.stringify(job));
  const results = await waitForShards({ cwd, ticket });
  if (results.some((r) => r.state !== 'passed')) process.exitCode = 1;
} catch (err) { console.error(err.message); process.exitCode = 1; }
