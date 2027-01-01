# Follow the work

Where the lead runs determines where workers open.

## In a terminal

Workers run headless outside Herdr. Open another terminal in the project for an overview of capacity, launches and outcomes.

```sh
routr top
```

List workers and follow one headless worker by name. When a launch has a work level, `routr workers` shows both the level routr advised and the one the lead chose. Replace `export` with the name shown for your worker.

```sh
routr workers
routr watch --name export
```

## In Herdr

The Herdr app gives each worker a tab. In a terminal running herdr, workers appear in panes. A startup prompt might need your answer. Check the [Herdr setup instructions](../../docs/setup.md#5-seeing-workers-the-herdr-app-or-herdr-panes) for prerequisites.

## After a run

`routr dash` opens a local HTML view of judged work in your machine’s default ledger. It includes response times and runs awaiting judgement.
