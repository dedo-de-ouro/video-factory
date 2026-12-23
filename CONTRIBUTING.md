# Contributing

1. Open an issue before a large change, so we can agree on the approach.
2. Run `npm run types` (type check) and `npm test`. If you changed `composition/` or the steps in `core/steps.ts`, also run `npm run test:full`.
3. In the pull request, explain what changes for the people who use the project.

## Project rules

- A provider is one file in `providers/` that follows `providers/types.ts`.
- The terminal, the API and the app call the same functions in `core/factory.ts`.
- Every paid call goes through `authorize`, which enforces the request's spending limit.
- Code names, messages and comments are in plain English.
- Text on the screens goes in T`...` in `web/app.js`. Add its translation to every file in `web/lang/`; `npm test` lists what is missing.
- Avoid new dependencies. Node, FFmpeg and HyperFrames already do almost everything.
- Don't submit keys, videos, voices, music or images that belong to others.
- When you change a skill, say in the pull request which real problem it fixes.
