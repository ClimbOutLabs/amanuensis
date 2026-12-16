# Goals

Goals is an experimental feature. It lets Aman keep track of something you want over time: a draft goal, its steps, and the evidence behind finished steps.

## Turning Goals on

Goals is off by default. To turn it on, set this in `packages/trueforge/.env` and restart the server:

```
GOALS_ENABLED=true
```

| Variable        | What it does                                                                                                                                            | Default |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| `GOALS_ENABLED` | Turns Goals on. While it is off, Aman has no Goals at all: no Goals entry in the sidebar, no Goals page, no goal tools in chat, and no Goals help page. | `false` |

There is no in-app switch. The value is read once at server start, so a change takes effect only after a restart. Any open browser tab picks the change up on its next focus or refresh, without a manual reload.

## While Goals is off

- Nothing Goals-related appears anywhere in the app or in chat.
- Goals you created earlier are not deleted. They stay stored on your computer, and they come back exactly as they were when you turn Goals on again.
- A direct request to the Goals API returns "not found", as if the feature were not installed.

## Notes

- Goals works in the standalone (personal) setup. In a hosted deployment the Goals page and API may be available while chat goal tools are not.
- The flag is operator-controlled. No setting in the app or in a chat can turn it on.
