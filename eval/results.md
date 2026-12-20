# Eval results

Run 2026-12-20T08:17:03.644Z against http://localhost:3000

| Metric | Value |
|---|---|
| Correct answers (answerable questions) | 5 of 5 |
| Correct refusals (unanswerable questions) | 1 of 1 |
| Retrieval recall@4 | 1.00 |
| Mean reciprocal rank | 1.00 |
| Citation precision | 1.00 |
| Citation recall | 1.00 |

| Question | Evidence rank | Correct | Model | Time | Answer |
|---|---|---|---|---|---|
| Who has to approve a solo dive, and how deep can it go? | 1 | yes | openai/gpt-oss-120b | 2586 ms | A solo dive requires written approval from the dive officer and may not exceed a depth of 10 metres [1] |
| What happens to samples that have no label? | 1 | yes | openai/gpt-oss-120b | 2059 ms | Unlabelled samples are kept for 14 days and then destroyed. [1] |
| How far from the station can the workboat Skua travel? | 1 | yes | openai/gpt-oss-120b | 2104 ms | Skua may travel up to 12 nautical miles from the station [1] |
| When does the backup generator switch on? | 1 | yes | openai/gpt-oss-120b | 1888 ms | The diesel generator starts automatically when the battery charge falls below 25 percent[1] |
| How long after a project finishes is its data published? | 1 | yes | openai/gpt-oss-120b | 10172 ms | Data are made public 18 months after a project ends[1] |
| What is the annual budget of the station? | n/a | yes | openai/gpt-oss-120b | 6140 ms | I couldn't find an answer to that in your documents. |
