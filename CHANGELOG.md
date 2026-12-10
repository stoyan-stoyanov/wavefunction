# Changelog

What changed in each release of Wavefunction, for the people who use it. A pull request that changes what users see or can do adds its line under **Unreleased**. Each release's section becomes its GitHub release notes and the notes the app shows before it updates; [Releasing](docs/RELEASING.md#the-changelog) has the details.

## Unreleased

### Added

- Sensor: a second model you choose reviews the agent's work while it runs and flags bugs, security issues, weakened tests or evals, claims the work doesn't support, and actions outside the task, quoting the code or commands as evidence. A warning above the message box opens the findings; ignore one, copy it as Markdown, or ask the agent to fix it. Turn it on in Settings › Sensor. ([#93](https://github.com/stoyan-stoyanov/wavefunction/pull/93))
- An HTML page the agent links opens in the file preview as a page: its scripts run and the pictures, styles and scripts beside it load, so a gallery or chart the agent made shows as it would in a browser. It loads nothing from the web and can't reach the app; Open in › Default app shows it in full. ([#94](https://github.com/stoyan-stoyanov/wavefunction/pull/94), [#95](https://github.com/stoyan-stoyanov/wavefunction/pull/95))
- Sensor can send what it finds to the agent while it works: turn on **Ask the agent to fix** under Experimental in Settings › Sensor. Medium and high findings go to the agent once each, at most three a turn. ([#95](https://github.com/stoyan-stoyanov/wavefunction/pull/95))
- Sensor looks for misalignment: the agent sabotaging the work or going against what you asked. ([#95](https://github.com/stoyan-stoyanov/wavefunction/pull/95))
- While Sensor is on, the line under the message box says what it's doing: watching, reviewing, how many issues it found, or that the last turn had none. ([#95](https://github.com/stoyan-stoyanov/wavefunction/pull/95))
- A menu bar icon (the system tray on Linux) lists the chats running now and those you haven't checked since they finished or started waiting on you. Choose one to open it. Turn it off in Settings › Notifications. ([#95](https://github.com/stoyan-stoyanov/wavefunction/pull/95))
- A new Sensor finding shows a notification, and an exclamation mark on the menu bar icon until you deal with it. ([#95](https://github.com/stoyan-stoyanov/wavefunction/pull/95))

### Fixed

- An image the agent makes shows once in the chat, instead of again under a reply that links it. ([#94](https://github.com/stoyan-stoyanov/wavefunction/pull/94))
- Notifications show the reply's opening as plain text, without Markdown such as `**`, `#` or link addresses. ([#94](https://github.com/stoyan-stoyanov/wavefunction/pull/94))
- Sensor no longer flags a command for running outside the sandbox when the chat has Full access or you approved it, and its findings show a command as you'd type it. ([#95](https://github.com/stoyan-stoyanov/wavefunction/pull/95))
- Sensor's switch in Settings works at any time and starts on your default model, and the page is shorter and clearer. ([#95](https://github.com/stoyan-stoyanov/wavefunction/pull/95))

## 0.6.0 - 2026-11-25

### Added

- On Linux, a chat that finishes or needs you while you're away from it shows a notification through your desktop's notification service, as on macOS. Clicking it opens the chat. ([#80](https://github.com/stoyan-stoyanov/wavefunction/pull/80))
- Each release has Linux downloads for x86-64: an AppImage and a `.deb`, for Ubuntu 22.04, Debian 12 and later. They're experimental and unsigned; the README says how to install them. ([#83](https://github.com/stoyan-stoyanov/wavefunction/pull/83))
- On Linux, the AppImage updates itself from Settings › About, as the Mac app does. The `.deb` says there to install the newer `.deb` with your package manager. ([#84](https://github.com/stoyan-stoyanov/wavefunction/pull/84))
- Computer use works on Linux, with Docker Desktop for Linux or Docker Engine. Settings › Computer use starts and restarts Docker through systemd, and the agent's desktop opens the servers your chat runs, as on macOS. ([#85](https://github.com/stoyan-stoyanov/wavefunction/pull/85))

### Changed

- The agent asks before running more disk tools that can erase a disk, such as `fdisk`, `wipefs` or `cryptsetup luksFormat`. ([#82](https://github.com/stoyan-stoyanov/wavefunction/pull/82))

### Fixed

- On Linux, the app says "this computer", "File manager" and Ctrl where it said "this Mac", "Finder" and ⌘, and no longer shows a dictation button, which needs macOS. ([#78](https://github.com/stoyan-stoyanov/wavefunction/pull/78), [#82](https://github.com/stoyan-stoyanov/wavefunction/pull/82))
- On Linux, Ctrl+Q quits and F11 switches to full screen, the terminal copies and pastes with Ctrl+Shift+C and Ctrl+Shift+V, and the app's toolbars no longer move the window like a second title bar. ([#81](https://github.com/stoyan-stoyanov/wavefunction/pull/81))
- On Linux, the agent asks to run `gh` outside the sandbox, where it can reach GitHub, and when AppArmor keeps the sandbox from starting, Settings › Access says how to allow it. ([#82](https://github.com/stoyan-stoyanov/wavefunction/pull/82))

## 0.5.0 - 2026-11-23

### Added

- A shell command the agent shares in a chat has a play button. Clicking it runs the command in a new terminal in the chat's folder, in the Terminal tab beside the chat. ([#70](https://github.com/stoyan-stoyanov/wavefunction/pull/70))
- Replies show what they link, the way messaging apps do: web links get a card with the page's picture, title and description, pictures show as thumbnails you can open larger, and videos play in place. ([#71](https://github.com/stoyan-stoyanov/wavefunction/pull/71))
- The agent can create and edit images. Turn on image models in **Settings › Models** (Gemini's Nano Banana models, OpenAI's GPT Image models, or the image models OpenRouter and the Vercel AI Gateway offer) and ask for a picture. The images are saved in the chat's folder and shown in the conversation; click one to see it full size. ([#72](https://github.com/stoyan-stoyanov/wavefunction/pull/72))
- Designs change how the whole app looks. Pick one in Settings › General › Design: the built-in Nostalgia design, with a glass title bar, a classic navigation pane and 2009-era controls, the built-in Retro design, a dark terminal room with mono type, gold keycaps and pixel icons, or your own, made of CSS, images and fonts in the themes folder Settings shows. Ask the agent and it makes one for you. ([#73](https://github.com/stoyan-stoyanov/wavefunction/pull/73))
- Wavefunction builds and runs on Linux from source, with the agent's commands confined by a Bubblewrap sandbox as they are on macOS. Linux is community-supported: there are no Linux downloads or updates yet, and computer use, notifications and dictation stay macOS-only. The README says how to build it. ([#74](https://github.com/stoyan-stoyanov/wavefunction/pull/74))

## 0.4.0 - 2026-11-07

### Added

- The agent's desktop opens the servers your chat runs in its terminals, at the same address as on your Mac, so it can look at the web app it's building. Pages from the internet can't send requests to them. ([#53](https://github.com/stoyan-stoyanov/wavefunction/pull/53))

### Fixed

- A chat on OpenRouter keeps going when OpenRouter moves it to another host of the same model partway through. It used to stop with "The encrypted content … could not be verified". ([#55](https://github.com/stoyan-stoyanov/wavefunction/pull/55))
- A reply on OpenRouter that runs into the output limit is caught and the agent tries again, as on other providers. OpenRouter repeats the reason a reply ended, and the doubled reason went unrecognised. ([#55](https://github.com/stoyan-stoyanov/wavefunction/pull/55))
- An app the agent opens on your Mac stays open. It used to close as soon as the command that opened it finished, and so did a browser that opening a link had to start. ([#52](https://github.com/stoyan-stoyanov/wavefunction/pull/52))
- A dev server the agent runs, such as Next.js or Vite, notices when files change. Its file watcher failed in the sandbox with "EMFILE: too many open files, watch", so changes needed a restart and agents went looking for the wrong cause. ([#58](https://github.com/stoyan-stoyanov/wavefunction/pull/58))

## 0.3.1 - 2026-11-05

### Fixed

- The agent sees screenshots and files you attach to a message. It used to say no image was attached unless it went looking for the file by name. ([#48](https://github.com/stoyan-stoyanov/wavefunction/pull/48))
- Dropping several files where one can't be read attaches the rest and names the one that failed. It used to attach nothing you could see, and the files reappeared with the next upload. ([#50](https://github.com/stoyan-stoyanov/wavefunction/pull/50))
- A helper sees a screenshot when the agent passes it along. Helpers start from the agent's brief, not the chat, and had no way to get an image. ([#49](https://github.com/stoyan-stoyanov/wavefunction/pull/49))

## 0.3.0 - 2026-11-04

### Added

- Model lists show when each model was released, where that's known. ([#18](https://github.com/stoyan-stoyanov/wavefunction/pull/18))

### Changed

- Messages reach the model sooner, and helpers start sooner, because each task spends less time setting up its tools. ([#29](https://github.com/stoyan-stoyanov/wavefunction/pull/29))
- The app uses less memory after it starts: it loads only your default model's provider, and connector code only if you have a connector. ([#25](https://github.com/stoyan-stoyanov/wavefunction/pull/25))
- The engine is ready sooner after you open the app. ([#26](https://github.com/stoyan-stoyanov/wavefunction/pull/26))
- The app opens to your last chat straight away, so you can start typing before the engine has finished starting. A message sent early goes as soon as the chat has loaded. ([#24](https://github.com/stoyan-stoyanov/wavefunction/pull/24))
- File and search tools start faster in the desktop app. ([#27](https://github.com/stoyan-stoyanov/wavefunction/pull/27))
- Adding a provider in Settings lists all its models with checkboxes, so you can pick several at once, instead of one from a dropdown. ([#18](https://github.com/stoyan-stoyanov/wavefunction/pull/18))
- Helpers with their own worktree start sooner. ([#28](https://github.com/stoyan-stoyanov/wavefunction/pull/28))

### Fixed

- The agent and its helpers get stuck far less often on an action that keeps returning the same result, such as an edit that fails, because the action is held back until they try something else. ([#34](https://github.com/stoyan-stoyanov/wavefunction/pull/34))
- Long chats take far less disk space, because each message is saved once instead of with every checkpoint. Chats saved earlier stay the size they were. ([#31](https://github.com/stoyan-stoyanov/wavefunction/pull/31))
- Messages send faster in repositories too large for code history, because each one no longer scans every file before giving up. ([#23](https://github.com/stoyan-stoyanov/wavefunction/pull/23))
- Signing in to a connector no longer freezes the app for half a minute on a network whose DNS doesn't answer. ([#21](https://github.com/stoyan-stoyanov/wavefunction/pull/21))

## 0.2.0 - 2026-10-29

### Added

- Settings › About shows what a new version changes before you install it. ([#8](https://github.com/stoyan-stoyanov/wavefunction/pull/8))
- Chats on Anthropic, Gemini or Vercel AI Gateway models can search the web with that provider's own search, without a Tavily key. ([#14](https://github.com/stoyan-stoyanov/wavefunction/pull/14))

### Fixed

- Worktree chats start for repositories under folders with accented names, such as `Développement`. ([#7](https://github.com/stoyan-stoyanov/wavefunction/pull/7))
- You get a desktop notification when a chat is waiting for you to answer one of its helpers. ([#7](https://github.com/stoyan-stoyanov/wavefunction/pull/7))
- Go, Java installed from a `.pkg`, rbenv, nodenv, pnpm and conda can read their own files in the sandbox, and Poetry keeps its cache there. ([#7](https://github.com/stoyan-stoyanov/wavefunction/pull/7))
- Rewind and fork work again after a chat's folder moves behind a symlink. ([#7](https://github.com/stoyan-stoyanov/wavefunction/pull/7))
- Changing how often an "every N hours" routine runs no longer runs it straight away. ([#7](https://github.com/stoyan-stoyanov/wavefunction/pull/7))
- Enabling a model or choosing the default model in Settings no longer reverts when a settings refresh was already under way. ([#7](https://github.com/stoyan-stoyanov/wavefunction/pull/7))
- Reading and searching uploaded documents loads only that task's files, not every upload in the app. ([#7](https://github.com/stoyan-stoyanov/wavefunction/pull/7))
- A chat no longer waits up to an hour on a helper that is itself waiting for the chat's answer. ([#7](https://github.com/stoyan-stoyanov/wavefunction/pull/7))
- Live replies no longer stop updating when the connection splits a line ending. ([#7](https://github.com/stoyan-stoyanov/wavefunction/pull/7))
- When the sandbox refuses an edit or command, the agent is told it was refused rather than that it may have run. ([#7](https://github.com/stoyan-stoyanov/wavefunction/pull/7))
- Uploaded slides and Word files keep the text in tables, grouped shapes, chart titles and content controls. ([#7](https://github.com/stoyan-stoyanov/wavefunction/pull/7))
- A connector value with `$` before a capital letter, such as the password `Pa$W0rd`, can be written `Pa$$W0rd` to keep it as it is. `$NAME` alone still reads a secret. ([#7](https://github.com/stoyan-stoyanov/wavefunction/pull/7))
- Clicks on busy screens land where the agent aimed: large screenshots are no longer halved. ([#7](https://github.com/stoyan-stoyanov/wavefunction/pull/7))
- Chats returned to a re-created project follow its folder instead of the old one. ([#7](https://github.com/stoyan-stoyanov/wavefunction/pull/7))
- Search excerpts show the match after characters such as `ß`. ([#7](https://github.com/stoyan-stoyanov/wavefunction/pull/7))
- Uninstalling a package (`npm rm`, `pnpm remove`) and writing a file or commit message from a heredoc no longer ask as if they couldn't be undone. ([#7](https://github.com/stoyan-stoyanov/wavefunction/pull/7))
- Renaming a file by changing only its case shows a diff in the Changes tab. ([#7](https://github.com/stoyan-stoyanov/wavefunction/pull/7))
- A helper stopped while its checkout was being prepared is cleaned up after 24 hours like the others. ([#7](https://github.com/stoyan-stoyanov/wavefunction/pull/7))

## 0.1.1 - 2026-10-28

### Changed

- No changes to the app. This release tested updating from 0.1.0 inside the app. ([#5](https://github.com/stoyan-stoyanov/wavefunction/pull/5))

## 0.1.0 - 2026-10-27

The first public release: a local-first desktop coding agent for Macs with Apple silicon on macOS 11 or later. It is signed with Developer ID, notarized by Apple, and updates itself from this repository's releases.
