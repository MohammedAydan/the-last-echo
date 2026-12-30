# @echo/template

The shape every TypeScript library in this repository follows. Copy the directory,
rename it, and replace the contents. Nothing imports this package.

## The problem it solves

Nothing. It is the template. It carries one function so that the test, the
typecheck and the CI job are real rather than placeholders.

## What it does not do

- It does not import the engine, the adapter or the kit. Neither does any library.
- It does not export a default. Named exports only.
- It does not take a dependency.

## Run its tests

```sh
pnpm --filter @echo/template test        # this package's tests alone
pnpm --filter @echo/template typecheck   # tsc -b, strict
```

## Dependencies

None, and that is the point of the template. A library that takes one says here
what it is, what it replaces, and why we are not writing that part ourselves. The
standard is that we build what is missing rather than being constrained by what
already exists, but rebuilding something that already exists well is waste. State
the call either way.

## Copying it

1. `cp -r packages/_template packages/<name>` and rename the package.
2. Write the README first: the one problem, and what the library explicitly does
   not do. If that second list is empty, the library is too broad.
3. Add the package to `tsconfig.build.json`.
4. Add it to the `libraries` workflow matrix, or the `lib matrix` job will fail.
