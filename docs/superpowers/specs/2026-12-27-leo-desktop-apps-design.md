# LEO uses Windows apps

Stage 3 of letting LEO act on the user's PC. Stage 1 was the user's Chrome, stage 2 files and
commands.

## What the user gets

"Open Calculator and work out 47 × 23", or "import this clip in CapCut and trim it to 5 seconds".
LEO asks once per app in a chat, then works in it. It asks again before saving over, deleting,
exporting, sending or sharing. Stop ends the work and the permission. Moving the mouse or typing
pauses LEO.

## Approach

Chosen: Windows' own accessibility interface (UI Automation), through one long-lived PowerShell
process. Nothing to install, and buttons are pressed by identity.

- **Windows-MCP**: needs Python 3.14, clicks by position, and brings command and registry tools
  that skip LEO's approvals.
- **Pictures only**: works everywhere, but costs far more tokens and guesses at every button.

Apps that draw their own controls (CapCut) tell Windows nothing, so for those LEO sends a picture of
the window and uses the mouse.

## Parts

| File                                | Job                                                     |
| ----------------------------------- | ------------------------------------------------------- |
| `services/desktop/helper-script.ts` | The PowerShell part: list, read, press, type, picture   |
| `services/desktop/helper.ts`        | Starts it, talks to it, ends it on Stop or when idle    |
| `services/desktop/rules.ts`         | Free, ask or refuse. Pure functions                     |
| `services/desktop/desktop.ts`       | Permissions, steps, and what the model gets back        |
| `tools/desktop-tools.ts`            | `list_apps`, `open_app`, `read_app`, `use_app`          |
| `core/src/agent/tool-pictures.ts`   | Sends a tool's newest picture to the model              |

## Rules

- Never: passwords, payments and paid plans, programs that run as administrator, security settings.
- Not used at all: browsers (the Chrome tools do that), terminals, code editors, File Explorer,
  password managers, remote desktops, other AI assistants.
- The app is asked what a control is right before each step. The model's own words count only for a
  spot in a picture, where nothing else is known.
- Another window of the app coming to the front ends the steps, because the model has not seen it.
- Only the app's own window is pictured or read. Titles of other windows are not shown to the model.

## Known limits

- In a picture, "Export" is recognised by the model's description of the spot, so a wrong description
  could skip the question. LEO should work on a copy of a project.
- Pictures are 1000 × 1000, so models that count in pixels and models that count from 0 to 1000 mean
  the same spot. Small text on a very large screen can be hard to read.
- Free models: Groq refuses requests over 7,000 tokens, which is about three steps in CapCut.

## Checks

Rules and steps are tested with a stand-in for Windows, so they run on Linux in CI. The PowerShell part
was tried by hand on Calculator, CapCut and a small test window.
