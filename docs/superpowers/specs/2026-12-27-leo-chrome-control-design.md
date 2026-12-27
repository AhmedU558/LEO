# LEO controls the user's own Chrome

Stage 1 of 3 (Chrome, then files and commands, then desktop apps).

## Why

LEO should be one everyday assistant that can act, not only answer. Its built-in browser is a
separate one without the user's sign-ins, so "find the invoice in my Gmail" is impossible today.

## Approach

Microsoft's Playwright Extension plus LEO's existing MCP client. It is free, already works with the
user's profile, and only exposes the tabs the user picks or LEO opens.

Considered and dropped:

- Our own extension: the same abilities, plus an extension to write, review and keep up to date.
- Chrome remote debugging: exposes every tab, and Chrome blocks it on the default profile.

## Rules (chosen by the user)

- Free: reading, searching, scrolling, opening pages, typing without sending.
- Asks first, showing the exact action: sending, posting, deleting, submitting, and any button LEO
  does not recognise as harmless.
- Never: typing passwords, codes, card or ID numbers; pressing a pay or buy button.
- Stop ends the running action, the pending question and everything queued behind it.

## How the rules are enforced

One guard (`services/mcp/chrome-guard.ts`) sits in the MCP client, so chat, `use_tool`, custom tools
and background agents all pass through it. It never trusts the model's description of an element: it
asks the page what the element is, before the question and again after the answer.

- Only a fixed list of browser tools is offered. Running scripts, cookies and file uploads are not.
- Values in password and card fields are removed from what the model reads.
- Private and local addresses are refused, so LEO cannot press Approve in its own window.
- No person watching means no approval: background agents cannot auto-approve a Chrome action.
- Other MCP add-ons ask in chat unless the add-on marks the tool as read-only.

## Known limits

- Button names are matched in English. Buttons in other languages ask; links in other languages
  that act immediately may not.
- Opening a page is free, so a malicious page could talk the model into opening an address that
  carries a little of what it has read. Page text is marked as data to reduce this.
- Voice in the command center does not run tools yet, so this stage works in chat and Telegram.
