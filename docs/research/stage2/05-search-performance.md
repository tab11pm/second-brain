# SQLite search performance and quality

Status: measured on 2026-12-09; synthetic evidence only, not a claim about real-user relevance.

## Search quality fixture

`apps/core-host/src/storage/sqlite-search-quality.test.ts` builds a labeled fixture of 40 synthetic technical documents (four targets and 36 plausible distractors) and runs 30 English/Russian queries covering incident terms, import errors, SQLite/FTS, backup/restore, paths, JWT, and mixed-language terms. All 30 expected targets appear in the top five (top-five recall 30/30); mean reciprocal rank is 0.967. The corpus is deliberately small and synthetic, so these metrics do not estimate relevance on personal histories.

Run with `npm test -- --run apps/core-host/src/storage/sqlite-search-quality.test.ts --reporter=verbose --silent=false`.

## Indexed workload performance

The focused benchmark seeds 50,000 messages and 10,000 cards, measures one changed-message projection update, then issues 100 search queries. Two runner contexts produced different timings:

| Runner context | Seed | One incremental update | Query p50 | Query p95 | Max |
| --- | ---: | ---: | ---: | ---: | ---: |
| Agent context | 2,976 ms | 1.42 ms | 57.03 ms | 67.15 ms | 76.72 ms |
| Controller context | 5,685.8 ms | 1.91 ms | 123.33 ms | 145.16 ms | 152.82 ms |

The observed p95 range is 67.15–145.16 ms across these contexts. The controller benchmark test took 17.397 s including its 5.686 s seed phase; Vitest reported 18.20 s total including runner overhead. Total query-loop time was not recorded separately. These are single-run observations, not a statistical benchmark or an SLA; both p95 values are below the 200 ms target for this seeded workload. The host reports a 12th Gen Intel Core i7-1255U (12 logical CPUs), 15 GiB RAM, Btrfs on `/dev/mapper/root`, and Node 26.12.0. The controller-context run coincided with concurrent agent/build load; context scheduling and load differ, so the two rows are not controlled hardware comparisons.

Benchmark with `RUN_SQLITE_SEARCH_BENCH=1 npm test -- --run apps/core-host/src/storage/sqlite-search-benchmark.test.ts --reporter=verbose --silent=false`.

## Limits

- Search results are ranked and paginated in SQLite; at most 50 hit bodies are hydrated per query.
- Message/card changes update only affected search documents; session-wide rebuilds are reserved for changes to session-level metadata.
- The measured data is synthetic and does not model every long-session write or disk/device class.
- Windows, slower disks, cold-cache performance, and production user-history relevance remain unmeasured.
