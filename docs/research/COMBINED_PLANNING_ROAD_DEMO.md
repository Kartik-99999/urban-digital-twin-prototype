# Combined precomputed planning and road walkthrough

This verification branch keeps the app code in independently reviewed
feature branches. The workflow combines their two exact heads in its own
checkout. It records the resulting Git tree and runs Node, case integrity
and browser checks against that source. The original live planning workflow
remains the evidence for an uncatalogued run and the verified local cache.

This supplementary walkthrough approves a 150 mm uniform storm and a
synthetic central-crossing blockage. Both results come from the verified
catalogue. It exports the experiment, views the alternative flood field
and evaluates road exposure using the identical baseline result digest at
the declared final saved frame. Distances are geometry within the modelled
portion of the mapped extract. The browser saves screenshots, video and
the exported review and result identities.

For replay from a local rehearsal checkout containing both feature heads,
use the locked dependencies and run:

```sh
cd e2e
npm ci
npx playwright install chromium
npx playwright test --config=playwright.planning-road.config.mjs
```
