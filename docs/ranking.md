# How routr picks an account

The decision model reads the brief and advises a work level. routr adds the eligible accounts and their capacity;
the lead chooses the harness, model and effort, and launch takes the account your settings put first. See the [command contracts](contracts.md) for output fields and
[guarantees](guarantees.md) for how readings are kept and refreshed. `routr usage` shows the basic-work view without
a brief; `routr usage --level standard` refreshes eligibility when the lead chooses a different level.

## What you set per account

| Setting | Means | If unset |
|---|---|---|
| On or off | Off gets no work | On |
| Hardest work | The most demanding level it may take: basic, standard or strong | Asked in setup |
| Use | The order accounts get work in: `first`, then `normal`, then `fallback`, each once no account before it that can do the work has room | Normal |
| Reserve | Share of a usage window to hold back; `0` uses it until exhausted | Asked in setup |
| Share | A metered account's weight in the launches on accounts with the same use | 1 |
| Default model and effort | Where the lead starts; never changes which account gets work | Lead chooses |
| `billing` | Corrects the kind when routr reads it wrong; most people never set it | Read from the harness |

Run `routr setup` to review these choices, or change one directly:

    routr setup --yes --hardest grok=strong
    routr setup --yes --reserve claude=30%
    routr setup --yes --use claude=first --use codex=fallback
    routr setup --yes --share claude=2 --share codex=1

Hardest work uses these levels:

| Level | Meaning |
|---|---|
| basic | rote or well-specified work; a small, fast model is enough |
| standard | the worker must find something out or choose an approach |
| strong | a wrong or shallow result would be expensive and hard to notice |

For reserve, 0% holds nothing back.

Use is only ever your choice. routr never changes it because of what it reads. A metered seat with no `use` set
gets everyday work. To use up subscriptions before a metered seat, set them to `first`, or the seat to `fallback`. Reading config never rewrites it.
The removed settings `metered_rank` and `assumed_headroom` do nothing; an old config containing either gets a warning.
A setup change removes them, or you can delete them by hand.

## What routr reads

- **Kind: how it is paid for.** `included` is a plan; `metered` is pay per use; `unknown` means routr cannot tell.
  Setting a budget does not change the kind. `billing` corrects the kind when no usable window arrived; a window
  the harness reports always counts, and `--headroom` remains a number the caller supplies.
- **Windows: how much is left.** A plan's windows, or an admin budget the harness reports, which is simply one
  more window. Among replies observed so far, only Codex reports an admin budget in a form routr reads. routr does not see a Claude
  Enterprise budget.
- **Sign-in.** From the harness itself.

For each window, routr subtracts your reserve from what is left and uses the tightest result. The reserve shrinks
as a window nears its reset, because unused capacity expires then. A window of unknown length, or with a past
reset, holds the full reserve. A metered account with a budget window has a usable number by this same arithmetic.

No usable reading means room is unknown: `usable: null`, with a note saying why. This includes an included plan
whose usage cannot be read and a metered seat with no window. Both stay offered. A failed read also appears in
`unavailable`; a kept reading is used as before. Unknown room is never treated as full.

## How one launch gets its account

1. **Left out, with the reason:** off, not signed in, or the work is harder than its hardest-work setting.
2. **Is there room?** A window at its limit or reserve leaves the account out of candidates. No reading leaves
   room unknown and keeps the account in.
3. **Your order, across harnesses.** `first` accounts, then `normal`, then `fallback`: each use waits until no account
   before it has room. Any room counts: your reserve says how far an account runs down, and with 0 that is until it is
   empty. The share left is shown in whole percents, and as 1% while less than that is left. A shut 5-hour window leaves
   an account out only until it resets, or until the shrinking reserve allows some, unless a longer window is shut too:
   every dispatch reads again, and its note says when the account has room.
4. **Among accounts with the same use.** Subscriptions go by most room, because unused capacity expires at the reset;
   as one is used, another has more. A metered account takes turns (below). One whose own harness has a subscription
   in the same use waits while that subscription has room: the same models run on what you already paid for.
5. **Dispatch names the account.** `subscriptions.advised` is the account that comes first, `subscriptions.note` says why
   and who comes after, and, when one is advised, `next` has the launch command, filled in with its harness and your model and
   effort for that level when you set them. The accounts come in this order in `subscriptions.ranked`, then those without
   room. The candidate lists are alphabetical permissions, not recommendations about model quality.
6. **The lead chooses the harness, model and effort.** `routr launch --harness <name>` takes that harness's first
   account by the same order. When it is not the account the advice named, launch's answer shows both, tells the lead to
   say why, and warns when a fallback account goes before its turn without a reason. Which harness is the lead's call: launch refuses none that has an account for the work. Within one, a
   launch with a task refuses a fallback account while a first or normal one of that harness has room, or its room is unknown, unless the lead says
   why (`--account-why`). The reason is kept in your ledger and does not stand in for the new dispatch that older advice
   needs: launch does not follow advice from before an account was due to have room again to a fallback account, nor once
   the chosen harness's accounts changed in your settings.
7. **Nothing left:** the lead holds the work or asks you. `--harness` takes no account at its reserve.

## Turns for metered accounts

A metered account shows no room, or a budget, which does not expire as a plan's window does. Sorted by room, it would
come last for as long as any subscription had some. So it takes a part of the launches instead: each account with the same
use counts as 1, or a metered one as the `share` you give it. It is next when it is further behind its part than your subscriptions, counted together, are behind theirs. One metered seat
beside two subscriptions of other harnesses gets every third launch; with a share of 2, every second. Two metered seats alone, with
weights 2 and 1, get two launches to one. A budget at 40% does not change that. At the budget the account leaves,
and it returns on the next call after the budget is raised. A budget on Claude is invisible to routr, so its turns
continue until Anthropic stops the seat.

Dispatch and unnamed usage read the ledger for this only when a metered account shares a use with another account. It
goes by routr's own launches on these accounts in the default ledger: each gives every account its part of one launch, and takes one from the
account it ran on. An account is never more than three launches behind or ahead, so one whose use you change does not catch up on all the
work it did not get before. It joins in with a run of launches: about five beside two subscriptions, more the larger its share.
Workers dispatched together get the same advice, so the parts hold over many launches and not within each batch, and less closely
the more start at once.
`--share name=off` takes a weight back to 1. Each metered row's `share` shows the weight, its part of the launches
as a fraction, and how many launches it is behind. If the ledger cannot be read, no turns are taken and the note
says so. Whether leads that follow the order reach the split is not measured.

routr only advises. Vendors enforce their own limits; when a budget is gone, the seat stops and the lead moves a
worker that fails there. routr sets no spending limit, reads no Claude budget from its screen, and puts no money
or prices in advice. The only worker models it names are the ones you chose in your settings. Quality comes first; the lead verifies outcomes and weighs corrections
when choosing future work. An improvement in quality or efficiency from this procedure is not measured.
