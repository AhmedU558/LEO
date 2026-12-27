# LEO works with files and commands on the user's PC

Stage 2 of 3 (Chrome, then files and commands, then desktop apps).

## Why

LEO's file tools only reach its own workspace folder, so "tidy my Invoices folder" or "run the tests
in my project" is impossible.

## Approach

Extend the file tools LEO already has, and add one command tool. Paths inside a folder the user chose
go through a guard; every other path behaves exactly as before.

Considered and dropped:

- A ready-made file add-on: does not cover commands, and brings a second set of rules.
- Docker: contains commands, but they could not use the user's Windows programs.

## Rules (chosen by the user)

- The user picks the folders on a settings page. LEO has no tool to add one. Whole drives, system
  folders, the whole user profile and LEO's own folders are refused.
- Free: listing, searching and reading.
- Asks first, showing the exact change: creating, editing, copying, moving, deleting.
- Deleted files go to the Recycle Bin.
- Commands always ask, showing the exact command and folder. "Execution Security" does not change this.
- Never: opening password or key files such as `.env`.
- Only while the user is in the LEO chat window. Background agents, triggers and messaging channels
  cannot use these folders.

## How the rules are enforced

- `services/pc/folders.ts` decides whether a path is in a chosen folder, after resolving links, and
  whether it is a password or key file.
- `services/pc/files.ts` wraps the existing file tools. After approval it checks again that the file
  is still what the user was shown.
- `services/pc/command.ts` runs one approved command. Stop, or the time limit, ends it and its child
  processes. API keys and LEO's own settings are not passed on to it.
- Only the approval callback that opens a dialog in the chat window counts as "the user is here".
- Enter does not approve these dialogs, because the user may be typing when one opens.

## Known limits

- A command starts in the chosen folder but can reach anything the Windows account can. The user's
  approval is the protection. Refusing commands that name a password file is a help, not a wall.
- A program that detaches itself from the command keeps running after Stop.
- Password and key files are recognised by name. A password inside an ordinary file is not.
- What LEO reads is sent to the chosen AI model.
- Deleting works on Windows only, because it relies on the Recycle Bin.
