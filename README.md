# VALKYRIE · Incident lab

An offline experiment in approval-gated recovery. Open index.html in a modern browser, or open the standalone VALKYRIE.html build. No installation, credentials or network calls.

## Demo
1. Run Checkout overload and expand Compare all recovery trials.
2. Approve recovery. The simulation checks latency and error rate.
3. Repeat with Triple traffic enabled. Verification fails and the original degraded state returns.
4. Run Compound failure. No single allowed action succeeds, so the planner escalates.
5. Export the last 30 completed runs as JSON. Browser storage is best effort, especially on file URLs. Refresh discards a pending review.

## Model boundaries
The observer calculates latency and error rate from a toy capacity model. A five-nearest-neighbours classifier compares worker utilization, pool utilization, payment loss and cache misses to 84 synthetic examples. The planner evaluates four allowlisted changes in independent copies at nominal and 110% load. It prefers the predicted fix only if both samples satisfy latency below 350 ms and errors below 1%. Each new incident starts from a fresh baseline.

All training and test data share the same simulator. These checks are regression tests, not real-world accuracy measurements. No LLM, persistent server, authenticated approval, or infrastructure connection is included. The approval UI illustrates a workflow and cannot enforce production access control.

## Development
Edit engine.js and index.html. Rebuild and run checks with Python 3 and Node 20+.

    python build.py
    node test.js
    node ui-test.js

The second test uses DOM doubles. For a browser test in an environment with Playwright and Chromium, run

    python -m pip install playwright
    python -m playwright install chromium
    python smoke.py

## Next experiment
Replay independent service traces. Compare a tool-using agent against this deterministic planner on held-out incidents, recording incorrect interventions, successful recoveries and time to decision. Keep execution isolated and move approval checks to a server before connecting any external system.
