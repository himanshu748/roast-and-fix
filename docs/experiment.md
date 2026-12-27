# Old way against new way, on the live app

Dec 27, 2026. One report about `jonschlinkert/sort-asc`, always the same input, prompt and model order (Flash, then Flash-Lite), asked for twice in a row: once waiting on one model, once asking a second model after 6 silent seconds. Who goes first alternates. The code is `server/probe.ts` and the rounds are on https://roast-and-fix-tau.vercel.app/#/numbers.

## The 10 rounds that test it

Seconds from asking for the report to the first word a visitor can read (`gen_ai.response.time_to_first_token`).

| Round | Before | Trace | Now | Trace |
| --- | --- | --- | --- | --- |
| 1 | 152.7 | e3f8d23a | 5.5 | 6cf82187 |
| 2 | 78.5 | 04abfd66 | 3.1 | b57df3e8 |
| 3 | 151.0 | a7947052 | half a report | e18e76d1 |
| 4 | 154.2 | 6220a489 | 8.2 | b9315ecb |
| 5 | 2.4 | 261db395 | 6.4 | 40c5c1f5 |
| 6 | 151.2 | 9c3ffdd5 | 7.0 | c705634a |
| 7 | 5.4 | 64b3f950 | 7.4 | 1ad880af |
| 8 | 10.4 | 56c7d034 | 6.4 | c67ee856 |
| 9 | 22.0 | a6fb1724 | 2.4 | f5dfbe18 |
| 10 | 30.6 | be64dd0b | 6.5 | acb85656 |

| | Before | Now |
| --- | --- | --- |
| Median | 31 s | 6.4 s |
| Slowest | 154 s | 8.2 s |
| Unfinished reports | 0 of 10 | 1 of 10 |

- Medians are nearest rank and leave out the unfinished report. With 10 rounds a P95 is just the slowest one, so it says slowest.
- Rounds 1 to 5 ran on 9cbfcf2, rounds 6 to 10 on 70264b3, which fixed the bug from round 3. The part that decides how long the first word takes is the same in both.
- In rounds 5 and 7 the old way was faster.

## The rounds that don't

It was meant to run 25 rounds with the fix in. In the sixth, Flash answered 429 (trace ca6819f6): the experiment had used up its free quota for the day. After that both sides could only ask Flash-Lite, so 14 more rounds ran without testing anything about Flash. They work as a check: with nothing to tell the two sides apart they come out even. The live app shares that quota, so the experiment was stopped at 19.

One of those 14 failed on the new side: Flash-Lite answered 503 and there was no other model to ask.

## Check it yourself

In Sentry, Explore, Traces, Dec 27 from 14:20 to 14:49 UTC:

```
has:roast.bench.arm span.description:"chat report"
```

It finds 20 spans, the 10 rounds above. For the read loop itself, `npm run bench` needs no keys and gives the same answer every time ([bench-loops.md](bench-loops.md)).
