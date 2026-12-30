# Follow the work

Where the lead runs determines where workers open. The [local teams preview](teams.md) covers both Herdr and headless workers.

## In a terminal

Workers run headless outside Herdr. Open another terminal in the project for an overview of capacity, launches and outcomes.

```sh
routr top
```

List workers and follow one by name.

```sh
routr workers
routr watch --name export
```

## In Herdr

The Herdr app gives each worker a tab. In a terminal running herdr, workers appear in panes. A startup prompt might need your answer. Check the [Herdr setup instructions](../../../docs/setup.md#5-seeing-workers-the-herdr-app-or-herdr-panes) for prerequisites.

## After a run

`routr dash` opens a local HTML view of judged work in your machine’s default ledger. It includes response times and runs awaiting judgement.
