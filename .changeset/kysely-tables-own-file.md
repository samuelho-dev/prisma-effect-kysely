---
'prisma-effect-kysely': major
---

Generate the Kysely table interfaces and `DB` into a new `kysely.ts` instead of `types.ts`.

`types.ts` keeps the branded IDs and codecs and no longer imports Kysely, so code that needs only IDs or codecs (a browser bundle, a UI library) no longer loads Kysely's declarations or the table interfaces. `kysely.ts` imports `ColumnType` and reads the codecs through `import type * as Codecs from "./types.js"`. `index.ts` re-exports all three files, so imports from the generated index keep working.

Migration: import `DB` and `<Model>Table` from the generated index or from `kysely.ts`, not from `types.ts`, and include `kysely.ts` wherever you list the generated files.
