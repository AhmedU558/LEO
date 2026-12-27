# LEO's own interface

**Why.** The interface still followed the project LEO grew out of: a menu of about 60 entries,
five themes, and two separate ways to reach the assistant (a voice page that could not use tools,
and a chat that could not talk).

**Approved.** Five places instead of the long menu, one conversation for talking and typing, one
look in a night and a light version. No page is removed and every old address keeps working.

## Places

| Place    | Holds                                                                        |
| -------- | ---------------------------------------------------------------------------- |
| LEO      | The conversation. Past chats open beside it.                                 |
| Today    | What is due, then tasks, calendar, notes, contacts and other personal pages. |
| Work     | Helpers, automations, things LEO makes, and how it is running.               |
| Connect  | Models, this PC, Chrome and apps, messages, tools.                           |
| Settings | You, safety, system.                                                         |

**Find** (Ctrl K) opens any page by name. A place with pages shows them in one short, grouped list.
On a phone the places are a bar at the bottom and the list is a row above the page.

## One conversation

Speech is only another way to fill in a message:

1. The microphone (or "Hey Leo") records until the user stops talking.
2. `POST /voice/listen` turns it into text on this PC (local Whisper).
3. The text goes through the normal chat, so tools, approvals, model switching and history all work.
4. `POST /voice/speak` reads the reply aloud with Windows speech, or the voice the user chose.

"Open YouTube" still opens the site at once in a new tab (`POST /voice/site`).

The earlier voice page moves to `/command-center`, unchanged.

## Side panel

_Doing now_ (this chat, running helpers and workflows), _Needs you_ (approvals, helpers that are
stuck, overdue tasks) and _Can use_ (model, Chrome, PC folders, messages). The number that needs the
user also shows on LEO's button from every page.

## Look

Night blue, or the matching light version; both follow the system when asked. Gold means LEO itself
or something that needs the user, and nothing else. "Dark" and "Claude" themes become Night.

## Replaced

The configurable sidebar, header zones and "Customize" panel arranged a menu that no longer exists,
so they go. Its "Local files" tab only ever showed sample data.

## Steps

1. This change: frame, Find, LEO, Today, side panel, look.
2. Next: the pages inside Work, Connect and Settings, group by group.
