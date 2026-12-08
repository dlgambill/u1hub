# U1 Print Hub

**🏆 Tier 3 award winner in Snapmaker's Innovation Fund (Phase 1, October 2026).**
Thank you to Snapmaker, and to everyone who has tried the Hub, reported a bug
or sent in an idea - a lot of what's below started as one of those.

One dashboard for a whole farm of Snapmaker U1 printers. Other Klipper printers
can join in too (that part is in beta).

![The dashboard: every printer, every color, every print, on one page](docs/dashboard.png)

You run the Hub on a computer that stays on. Your phone, or any browser, opens
it like a web page. From there you can see every machine at once, send prints,
watch cameras, plan your printing week, know what filament to buy before you
run out, ask what settings a model wants before you slice it, and whether a
plate is worth printing at all. New in 2.53: switch the chamber light, home
and move a printer, run its calibrations, and pick the build plate for a
print, all from the printer's card. The [changelog](docs/CHANGELOG.md) has
the details, release by release.

Nothing gets installed on the printers. The Hub talks to the software they
already run, and nothing leaves your network unless you turn remote access on,
ask for a phone notification, or use the AI features with your own key in
place.

---

## What it does

**See the whole farm at a glance.** Every printer gets a card with its live
status, progress, loaded colors, camera, and bed temperature. A print that
paused or failed says why, in the firmware's own words, so you know whether to
walk over. A printer that is down for maintenance says so right on the card,
and the scheduler routes work around it until you bring it back. Tap a
head's color on an idle printer to change it, pick the material, and it stays
on the printer just like a color set on the touchscreen. Pause, resume and
cancel show a spinner until the printer answers and ignore a second tap in
the meantime, so a slow printer can't get the same command twice.

**Send prints without walking over.** Pick a file, see the colors it needs,
choose which head prints which color, and push it to any idle machine. The Hub
suggests a head for each color by matching the material first and the color
second, so a PETG part goes to the PETG roll even when PLA in the same color is
loaded too, and it warns you if the head you pick holds something else. Files
live in one merged list: the Hub's library plus whatever is stored on each
printer, with thumbnails. A file that only lives on one printer (sliced
straight to it) can be copied into the Hub library with one tap, so you can
queue it, plan it, or send it to any other machine.

**Pick the build plate when you print.** The U1 has no plate setting of its
own; the plate lives in the sliced file. So the Selected job card has a Plate
menu. It lists the plates your file's own slicer settings cover (Cool Plate,
SuperTack, Smooth PEI, Textured PEI and so on) with the bed temperature each
one uses, plus a Custom temperature. Pick one and the print goes out with
that bed temperature, no re-slicing, and the printer's touchscreen shows the
same number. The change is made in the copy that goes to the printer. The
file in your library is never touched, and the card tells you what the print
will go out with before you press Print.

It changes the bed temperature and nothing else. Some slicer profiles also
set the nozzle a touch lower for certain plates, and that is decided when the
file is sliced. When the plate you pick would have been set up differently,
the card says so right there, so you know to re-slice if you want both. Two
checkboxes on the same row, Bed level first and Flow calibration first, ask
the printer for those before that one print.

![The Selected job card: a different plate picked for this print, and what the bed will be set to](docs/plate-pick.png)

**Let the Hub pick the printer.** Select a file and press Print on best
printer. The Hub looks at every idle printer and picks one that already has
every color the file needs loaded, close in shade and the right material.
It tells you which one and gives you five seconds to cancel before it sends.
If nothing fits, it says which printer came closest and what it's missing,
and when that's only a color or two you can send it there anyway - it shows
you which loaded roll would stand in for each missing color first.

**Run the machine from its card.** Every U1 card has a Light row that shows
whether the chamber light is on and switches it, even in the middle of a
print, so you can light up the camera from the couch and turn it off again.
The card shows what the printer reports, not what the Hub asked for, so it
can't say On over a dark chamber.

An idle printer's card also has a MOVE button. It opens a panel with the
toolhead's position, Home buttons, a step size and a button for each
direction. The Hub asks the printer what it is doing before every move and
refuses if it is printing or paused. Moves stay inside the printer's own
limits, an axis has to be homed before it can be moved, and homing Z asks you
to confirm the bed is clear first.

Under that is a Tune row for the printer's own calibrations: bed mesh, input
shaper, and PID tuning for any one nozzle. The Hub starts the routine, tells
you when it finished or why it failed, and for a bed mesh how flat the bed
measured. If you use Dispatch, the printer has to be marked out of service
first, so the scheduler can't send it a print halfway through. Once started,
a routine runs to the end on the printer. Toolhead offsets stay on the
printer's touchscreen, because the printer heats and cleans each nozzle
before it measures and a shortcut that skips that would save the wrong
answer.

<img src="docs/card-controls.png" width="420" alt="An idle printer's card with the Light row, the MOVE panel open, and the Tune row under it">

**Know whether it is worth printing.** Under every file you select, one line
says what its filament costs, the least it has to sell for (per piece when the
file name carries the plate count, like `Penguin x20.gcode` - see
[the x number](#the-x-number-in-a-file-name) below), and what that
comes to per printer hour. Type what a piece really sells for in the box
beside it and you get the real numbers: what the plate brings in, dollars per
printer hour, dollars per gram, margin over filament. Save it, and the table
link lists every file you have priced, most profitable per printer hour
first, so you can see which models carry the farm and which just keep it
busy. The two rates behind the floor - your sell floor per gram and what
filament costs you per gram - are in Settings. The Hub never decides anything
from this; it is the number to look at before you queue a plate.

**Get a second pair of eyes before you press print.** With your own Anthropic
API key in Settings, the AI pre-flight button on the job card has Claude read
the settings baked into the sliced file and compare them with what is actually
loaded in the printer you picked: wrong material or temperature for a head, an
empty head a color needs, a missing prime tower, bed temperature wrong for the
plate. You get GO, CHECK or STOP and the reasons, most important first.

![The job card: what the plate is worth, and a pre-flight against the printer's loadout](docs/worth-printing.png)

**Browse the models you have not sliced yet.** The Models tab reads a folder
of 3MF project files (Designer\Model\file.3mf, the way designers ship them)
and shows each one with the plate render saved inside it, the colors it was
painted with, and the objects on the plate. Open in Orca launches it in
Snapmaker Orca on the Hub computer; when you save the gcode, the Hub notices
and offers to select it or send it to Dispatch, and that line goes away once
the file is in Dispatch. The shelf opens newest first, so what you just saved
is at the top, and each card carries a thin strip of the model's own colors.
The designer list shows your twelve biggest designers plus a search box for
the rest, and if a folder name is wrong or two folders are really the same
designer, the Designer names box under ⚙ Folder fixes the name without moving
a file. The filter, designer and sort you pick stay in the address bar, so a
refresh or a shared link opens the same shelf. The shelf can be tidied from
the shelf, too: Rename files a model as `Designer\Name\Designer - Name.3mf`
(it shows you where first), Attributes fixes a designer or name the folders
got wrong and offers the same move, and Delete removes a file for good after
one confirm. Sort it by designer, name, newest, oldest, random, or most
printed - that last one counts the completed jobs in your printers' own
history against the files they were sliced from, and says how many it could
match rather than guessing. While a rescan runs in the background the shelf
holds still - no flashing, no jumping, no dimming - and only the count line
moves. Convert to U1 (behind the ⋯ on a card) writes a
U1 copy of a MakerWorld or other Bambu project beside it, keeping the
designer's prime tower, walls, infill and supports on your U1's printer and
filament presets.

![Models: the shelf behind the library, with the designer's own plate renders](docs/models.png)

**Take print requests from 3MF Explorer.** 3MF Explorer is a separate, free
app from the same place (it has its own download on the Releases page): a fast
searchable index of a whole 3D model library, thumbnails, designers,
duplicates and all. Pair it with the Hub once, and anyone browsing it can
select a model and press Mark for print. The request shows up on the Hub's
Models tab under Requested. As soon as that model's gcode is saved from Orca
(or you link one by hand with Link gcode behind the ⋯), the Hub queues one
print of it in Dispatch on its own. If the model has more than one gcode
linked - an x4 plate and an x12 plate, or a body, a head and a jetpack - the
card reads pick a plate instead, and you tick the ones to queue. To pair
them, open Models, then ⚙ Folder: the Hub shows its address and a token to
copy into 3MF Explorer's settings.
Both apps need to be looking at the same model library, but they don't have
to reach it the same way - one can use a mapped drive letter and the other the
network path, or 3MF Explorer can run on a different computer.

**Marked files can come back already tuned.** Tick Tune marked files in
Settings, House rules (it starts off, because each tune is a paid
AI call), and when a model is marked for print the Hub asks for its settings
in the background, the same way the Settings button below does, and saves
the answer into a copy of the file. The card shows ✦ tuned and how many
settings changed. Open in Orca opens the tuned copy, with every change marked
so you can put it back, and the original button next to it opens your file as
it is. Your own file is never touched, and a file that changed since it was
tuned gets tuned again instead of opening a stale copy. It needs the AI key,
and it stops after 25 new answers a day (you can change that number). A file
it has already answered costs nothing the second time.

![Models, filtered to Requested: files marked for print in 3MF Explorer, tuned in the background, with Link gcode open on a card](docs/print-requests.png)

![3MF Explorer: the whole model library in one searchable table, with the details of the model you pick](docs/3mf-explorer.png)

**Ask what settings a model wants.** The Settings button on any Models card
has Claude suggest the slicer settings for that file on the printer you pick,
before you slice - a table of setting, the value to use, what the designer's
profile had, and why. It is specific to the model because of what goes with
the question: the plate picture from inside the file, numbers the Hub measures
from the actual meshes (size, how much of the surface overhangs, undersides
that float, how much touches the bed, painted faces, volume), the designer's
own project settings, and what is loaded in your printer. It maps the
project's colors to your loaded heads when it can, and lists what to watch.
Under the table, Open in Orca with these settings opens a copy of the file in
Orca with those suggestions already filled in, marked as changes so you can
put any of them back. Your own file is never touched; keep the tuned project
with Save As in Orca, or let the copy clean itself up after three days.

![Settings for a 3MF: what to set in Orca, what the file had, and why](docs/models-settings.png)

**Set your shop's House rules.** The AI works inside your rules, and the Hub
checks its answer against them before anything is written. They all live on
one House rules card in Settings, in groups: quality, walls and infill,
supports, brim, speed and the prime tower. Each rule says in
a line what it does to a file. Some favorites: an infill and pattern (the AI
can still go higher on a part it calls structural), the thinnest layer it may
pick, an aligned seam, how many walls, and an outer-only brim with a set gap
from the part. Temperatures and fans are left out on purpose, because they
depend on the material.

Blank always means off: the AI's suggestion or the file's own setting stands.
A new install starts with every rule off, so nothing changes until you fill
one in. A change applies to the next file tuned, and copies already tuned stay
as they are. The card won't save two rules that fight each other, like a
layer height under your own minimum.

Two protections are on from the start: supports the designer painted stay
on, and flexi models keep the designer's support settings exactly as they
are, because supports grow into the joint gaps and fuse them. A model counts
as flexi when its name says Flexi or Articulated, or when its designer is on
your flexi designer list, which starts empty for you to fill in. Anything a
rule held back is listed on the model's card, so you can see what the AI
wanted and why it did not get it.

**Supports that come off clean.** The Supports group has a rule called
Follow the AI that decides supports for every tuned file: flexi models print
with none at all, and every other model gets supports only when the AI says
it needs them. Around it are the rules that make supports easier to live
with. Supports from the bed only keeps them from growing out of the part.
The interface fan cools the layers that touch the part so they don't fuse to
it. Tree branch spacing and the top gap leave fewer, smaller marks. Turn on
one at a time and reprint the part that scarred, so you know which change
fixed it.

**Easier on the printer.** Very smooth models can turn into thousands of
tiny moves, and the printer's own computer has to plan every one. Two rules
in the Quality group help: Resolution sets how finely the slicer cuts curves
(a little coarser is not visible on a print and is far less work for the
printer), and Arc fitting can be switched off.

**A smaller prime tower, or none.** The U1 has a nozzle for every color, so
a color change only has to clear a little ooze, not flush a shared nozzle.
Three House rules (prime volume, rib length and tower brim) shrink the tower
on every file the AI tunes, which saves filament and plate space. Another
turns the tower off altogether, and Idle temperature sets what a parked head
holds while another one prints, so it doesn't cool down and heat back up at
every swap. With the tower off, the first lines after a swap land on the
part, so it suits prints where a stray speck won't show. They all start
blank, so try each one on a single multicolor plate before you trust it
everywhere.

**Prime into the waste tray.** New, and still being proven on the author's
own farm, so it ships off. When it is on, a head that has sat parked gets
primed into the printer's waste tray before it prints again, using the
printer's own routine. It happens on a head's first use in a print and after
it has been idle longer than the time you set, not at every quick change.
Unlike the other House rules it applies to every print the Hub sends, tuned
or not, and it is added to the copy that goes to the printer, never to your
file.

<img src="docs/house-rules.png" width="700" alt="Settings, House rules: the shop's rules for tuned files, with the ones that are on in color">

<img src="docs/house-rules-phone.png" width="300" alt="The House rules card on a phone">

**Plan your whole printing day.** The Dispatch tab schedules your queue across
every printer, inside the hours you are actually home to swap plates. It flags
jobs that want the same spool at the same time, lets you push a job back a
place, and adopts prints that are already running. The key under the timeline
explains every mark a bar can carry: spool swaps before it starts, a color
another printer needs at the same time, and a wait for someone to clear the
bed. There is also a setting for what a printer does with its rolls when a
print finishes: keep them all loaded, unload only the ones the next job on
that printer doesn't use, or unload every roll the print used. As of 2.40.2
it is switched off and every roll stays loaded, while we check whether
unloading after every print is behind some nozzle clogs.

The plan gets better the more you print. Every finished copy records how long
it really took, so a file you have run before is planned at its own real time
instead of the slicer's guess, and you can type a time on a job yourself. Tap
any block on the timeline and "Why here" tells you why it landed on that
printer and what the next best choices would have cost. The timeline redraws
itself as printers finish, a copy that finishes while the Hub is restarting
still counts, and a cancelled or failed print frees its printer right away
and keeps that copy on the list with a note on the job. You can reorder your
printers in Settings without anything moving to the wrong machine. When
several prints are due to finish overnight, the plan lines the bed clears up
five minutes apart instead of asking you to clear three at once.

Home early? A printer sitting empty before your hours start says so - idle
until 4:00 PM, say - and one press starts the next job in line on it right
now.

**Drag a print to where you want it.** On a computer, grab any planned print
on the timeline and drop it. Drop it on another printer's row and it moves to
that printer. Drop it between two prints and it takes that spot in line, so
you can pull a rush job ahead of the others. While you drag, a marker shows
the printer and about when it would start. A print you place stays put, and
wears a small ✋ so you can tell: the planner won't move it to save a few
minutes or a roll change. Undo it from its row, or press Replan, which now
means start over - it clears every print you placed by hand and builds the
plan fresh. A drop that can't work (a running print, or a printer that is
down or offline) snaps back and says why. On a phone the timeline still just
swipes.

![Dragging a print to another printer: the marker shows where it lands and about when it starts](docs/dispatch-drag.png)

![A print placed by hand wears the ✋ mark and stays where you put it](docs/dispatch-placed.png)

**Fewer needless roll changes.** Dispatch now treats a roll as loaded when
it is a close match for the color a file asks for, the same way the printer
card does, so a job goes to the printer that already has its colors instead
of one that needs a swap.

Getting around the timeline is easy from anywhere on it. It fits in the
window, with the time ruler pinned to the top and its scrollbar always in
view. Earlier and later buttons page through the day and now jumps back to
the present. With a mouse you can drag any empty part of the lanes, and the
arrow keys work once you've clicked into it. On a phone, swipe it any
direction - it keeps your place while it refreshes, so the last printer is
always within reach.

![Dispatch: the plan laid out across the fleet, with the earlier / now / later controls above the timeline](docs/dispatch.png)

<img src="docs/dispatch-phone.png" width="300" alt="Dispatch on a phone, scrolled down to the last printer">


**Know what to buy.** The Resources tab reads every scheduled file, adds up
the filament by color, compares it to the spools you own, and shows what you
are short. Every row gets a Replenish on Amazon button that searches for that
exact filament.

![Resources: filament needed vs. what you have, shortfall first](docs/resources.png)

**Give every spool an identity.** Scan a spool's RFID tag with your phone, or
print a QR label for rolls that have no tag. The Hub remembers the brand,
color, and temps, tracks which machine each spool is loaded in, and tracks
grams left and price per roll. When a print finishes, the grams each head used
come off the roll that was in it, with the cost of that print at the price you
paid, and an Undo if it got one wrong. Already keep your rolls in
[Spoolman](https://github.com/Donkie/Spoolman)? Import them in one click. If
you want Spoolman to stay your master list, tick one box and the grams each
print uses get recorded there too - only the grams, nothing else about your
rolls is ever changed.

![Spools: every roll you own, where it is, and what is left on it](docs/spools-inventory.png)

**Ask "what can I print right now?"** The Match tab reads the filament
loaded on each printer and lists the library files it can already produce,
best match first, one tap from printing. It checks the material as well as
the color, so red PLA on the printer doesn't count for a file sliced in red
PETG.

![Match: the files each printer's loaded filament can print right now, with one printer's list open](docs/spool-match.png)

**Keep a logbook for every printer.** The Logbook tab records what went
wrong on each machine, what fixed it, and how many print hours it had at the
time, so the next time a nozzle clogs you can search "clog" and see what
worked last time. The Hub fills in what it already knows: a pause or error
the printer reports with a reason is logged by itself, and taking a printer
out of service opens an entry that asks what fixed it when it comes back.
Add upkeep that comes round again, every so many print hours (read from each
printer), every so many days, or both. What's due shows on the printer card,
the Done button logs it, and your phone can get a heads-up when something
comes due.

![Logbook: what went wrong on each printer, what fixed it, and the upkeep schedule](docs/logbook.png)

**Keep a timelapse of every print.** Turn on Timelapses in Settings and pick
a folder. While a U1 prints, the Hub grabs a frame from its chamber camera each
time a new layer starts, and when the print finishes it turns them into a
short video in that folder, named after the printer, the file and the time.
Cancelled and failed prints are thrown away. It needs the free
[ffmpeg](https://ffmpeg.org/download.html) installed on the Hub computer, and
the Settings card tells you whether it found it. A Hub restart in the middle
of a print picks the same video back up instead of starting over.

![Settings, Timelapses: the folder videos go to, whether ffmpeg is there, and what is recording now](docs/timelapses.png)

**Let your phone tell you.** Settings can send push notifications through
[ntfy](https://ntfy.sh) (free, no account) when a print finishes, a printer
pauses (with the reason), errors, or stops answering. Pick the events you want;
one box turns it all off.

**Open any printer's own control page in one click.** Click a printer's name
and its full Klipper interface (Fluidd) opens, no typing IP addresses. On your
network it opens the printer directly, so its live data and controls work
exactly as they do when you visit the printer on its own.

![A printer's own Fluidd page, one click from the dashboard](docs/klipper-proxy.png)

**Use it from your phone.** The whole thing is built for a phone screen. Add
it to your home screen and it behaves like an app. Every label, button and
field is checked for contrast, so it stays readable on a dim shop screen or a
phone in daylight, whatever accent color your printer types use. The Models tab works on a
phone too: two columns of cards, the file library tucked behind a Library
button, Convert to U1 right on the card, and the rest (Suggest settings, Link
gcode, Attributes, Rename, Delete) behind the ⋯ menu. Only Open in Orca needs the Hub computer itself, because it
opens a program there. A tab you are not looking at stops checking for
updates, so a phone in your pocket is not using data on the Hub's behalf.
And however many pages are open, the Hub asks each printer how it's doing
once per pass and shares that one answer with everything, so a big farm
isn't being asked the same question four different ways.

<img src="docs/remote-phone.png" width="300" alt="The dashboard on a phone">

There is more in the drawers: smart plug power control with a guard that
refuses to cut power mid-print, a Full Spectrum mix planner, per-printer
stats and temperature graphs, skip-an-object mid-print, a shared print queue,
and printable QR spool labels. The [long version](docs/CHANGELOG.md) covers
everything in detail, release by release.

---

## The x number in a file name

Most of the Hub works with any file name. A few features get smarter when a
gcode file is named like this:

```
Title - Designer x24.gcode
```

**The x number is how many pieces are on that one plate.** `Penguin - Maker
x24.gcode` is a single print that makes 24 penguins. It is not 24 prints.

Here is what reads it:

- **Worth printing** divides by it. The line under a selected file shows the
  least each piece has to sell for, and the What sells table multiplies the
  price you type by it to get what the whole plate brings in. With no x
  number, the plate is treated as one piece and there is no per-piece price.
- **Print requests** record it. When a request from 3MF Explorer finds its
  gcode, the Hub queues one print of that file, and the Models card shows it
  as queued with 24 pieces. You set how many times to print it in Dispatch,
  like any other job.
- **Most printed** ignores it on purpose. When the Hub matches finished jobs
  back to your 3MF files, `Penguin - Maker x24` and `Penguin x20` both count
  toward the same Penguin model.

The rules for writing it:

- `x24`, `x 24`, `24x` and `×24` all work, upper or lower case.
- It has to stand on its own, separated by a space, dash, underscore or
  bracket. `Box20` and `Onyx 3` do not count as numbers of pieces.
- Up to three digits (999 pieces).

**The Title - Designer part** is what the Hub matches against your 3MF
library. When you save a gcode from Orca after pressing Open in Orca, or when
a print request is waiting, the Hub checks that the new file's title matches
the model you opened, and ignores the designer's name while it compares.
That is how it tells two files apart when two slices land in the folder at
the same time. A file that does not match is still linked, but marked
unverified on the card, so you can fix it with Link gcode.

---

## Getting started

**There is no phone app to install.** The Hub runs on a computer (Windows,
Mac, or Linux) that stays on. Your phone just opens it in a browser.

**Easiest: download a build.** Grab the one for your system from the
[Releases](../../releases) page, put it in its own folder, and run it. A
browser opens to the dashboard, and Settings walks you through adding your
printers.

A few first-run notes:

- Windows may warn about an unknown publisher. Click More info, then Run anyway.
- On a Mac, right-click the file and choose Open the first time.
- On Linux, `chmod +x` the file, then run it.
- Only one copy can run at a time. If it flashes and closes, another copy
  already has port 4545.

**From your phone:** open `http://THE-COMPUTER'S-IP:4545`, then use your
browser's Add to Home Screen.

**Docker, for a Pi or NAS:**

```bash
git clone https://github.com/dlgambill/u1hub.git
cd u1hub
mkdir -p data gcode
docker compose up -d
```

Everything the Hub remembers (printers, password, tunnel, spools, schedule)
lives in `./data` on the host, so upgrading is `git pull` and
`docker compose up -d --build` with nothing to redo. If you set up with the
older compose file, which only kept `config.json`, move that `config.json`
into `./data`, and copy your old container's `spools.json`, `slots.json`,
`dispatch.json`, `auth.json` and `tunnel.json` in beside it once
(`docker cp u1-print-hub:/app/spools.json data/` and so on).

**From source:** install Node.js 22 or newer, then run `start-windows.bat` or
`./start-mac-linux.sh`. First launch installs what it needs and opens the page.

**To turn on the AI features:** make a key at
[platform.claude.com](https://platform.claude.com/) (API keys, Create key; it
starts with `sk-ant-`), add a few dollars of credit there, and paste it into
Settings under AI pre-flight. The key stays in `config.json` on the Hub
computer and is never shown again. Every AI feature is off until a key is in.

**It looks after its own files.** Every night the Hub copies everything it
remembers (printers, schedule, spools, logbook and the rest) into a
`backups` folder beside them and keeps the last seven days. If a settings
change can't be saved - a busy network share, say - it tells you instead of
showing Saved. If `config.json` gets hand-edited into something it can't use,
it names the setting that's wrong when it starts, and a file saved from
Windows PowerShell no longer quietly resets it to defaults. For a watchdog or
a home-lab monitor, `http://THE-COMPUTER'S-IP:4545/healthz` answers with the
version and printer count, no sign-in needed.

---

## Using it away from home

Two switches in the Hub, no router changes:

1. Set a password (Settings). The Hub refuses to go public without one.
2. Turn on the tunnel (Settings). The Hub sets up a free Cloudflare tunnel
   and gives you an HTTPS address that works from anywhere.

Everything the Hub itself shows works remotely this way: the fleet, sending
prints, cameras, spools, and scheduling. If the tunnel drops, the Hub starts
it again on its own, and the tunnel program it downloads is one pinned,
checked version rather than whatever is newest. While the tunnel is on, the
password stays on. If your sign-in expires after 30 days, the page takes you
to the sign-in screen and back to where you were. Lost a phone, or signed in
somewhere you shouldn't stay signed in? Sign out everywhere in Settings ends
every session at once. If the Hub sits behind your own reverse proxy, the
same card is where you list it as trusted. The printers' own Klipper pages are
best used on your own network; opening them from outside can depend on your
network setup.

---

## The honest fine print

**The AI features send data out, and only when you ask.** Pressing an AI
button asks. So does marking a file for print if you turned tuning on - that
sends the same brief as the Settings button, once per file, up to the daily
limit. Tuning starts off, and unticking it in Settings, House rules stops it
completely. For a gcode:
a text brief of a few thousand characters - the file name, the slicer
settings Orca wrote into it, the filaments it was sliced for, the object
count, and what the Hub has recorded in that printer's heads. For a 3MF: the
measured numbers, the designer's settings, the loadout, and the small plate
picture from inside the file. Never the gcode or the meshes themselves, never
your printers' addresses. Settings has a link that shows you the exact brief
for any file before you trust it with a key. A pre-flight costs about a cent
on Claude Sonnet, a settings suggestion a few cents (the model thinks first),
and the same file against the same loadout is answered from a local cache for
free.

**Amazon links.** The Replenish on Amazon buttons carry an affiliate tag, so
the creator of this software earns a small commission if you buy through one,
at no extra cost to you. This is disclosed on the page itself, and there is a
checkbox in Settings to turn it off. Off means off: the links still work, they
just carry no tag.

**Update checks.** Once a day the Hub fetches one small public file to see if
a newer version exists. It sends nothing about you or your setup. One checkbox
turns it off, and off means no request is made at all.

**In-app slicing is not ready.** The checkbox for it ships off, and turning it
on warns you first. If you would like to help finish it, fork away.

**Other printer brands are beta.** The printer types feature works against
stock Klipper and Moonraker in testing. If yours misbehaves, use Download
diagnostics in Settings and attach the file to a
[GitHub issue](https://github.com/dlgambill/u1hub/issues/new/choose).

---

## Problems?

Open Settings, click Download diagnostics, and attach the file to a
[GitHub issue](https://github.com/dlgambill/u1hub/issues/new/choose). The file
is yours to review before you send it.

## License

MIT. See `LICENSE`. Free to use, change, and share.
