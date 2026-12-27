Output of `npm run bench`.

| Read loop | First word, median | First word, P95 | Worst | Reported too early by, worst | Reports missing text |
| --- | --- | --- | --- | --- | --- |
| wait | 30.1 s | 151.4 s | 151.5 s | 0.0 s | 0 of 30 |
| cut | 21.4 s | 94.9 s | 105.5 s | 104.6 s | 6 of 30 |
| overlap | 7.3 s | 33.0 s | 35.3 s | 0.0 s | 0 of 30 |

30 schedules: 12 healthy, 4 no headers, 8 silent body, 6 both slow.
