# Multiple accounts

Use more than one Claude Code or Codex subscription. Give each its own login folder, reserve and place in the routing order.

## Add a subscription

Run `routr setup`, choose **Subscriptions**, then add another account for the harness. Follow the prompts for its folder and sign-in. Review and save. Keep sign-in in your own terminal. The default account stays where it is.

## Decide which goes first

- **First** uses eligible accounts in this group before everyday accounts.
- **Normal** is for everyday work.
- **Fallback** waits behind both groups.

Your reserve is the share of each usage window you keep back. As a known reset approaches, routr gradually releases that reserve. Unknown room is shown separately.

## Check the result

```sh
routr usage --level standard
```

Review the accounts, their available room and any exclusion reasons. The lead decides which harness fits the work. See [how ranking works](../../../docs/ranking.md).
