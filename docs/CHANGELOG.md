# U1 Print Hub, the long version
This is the old long-form README, kept because its release notes explain every feature in depth. The short version lives in the repo root.

# U1 Print Hub

![U1 Print Hub dashboard â€” farm view with live prints and the filament color picker](dashboard.png)

A small local dashboard for a farm of **Snapmaker U1** printers â€” and, in **beta**,
any other Klipper/Moonraker printer you run beside them. From your phone or
any browser â€” on your network, or **securely from anywhere** â€” you can:

- Browse **every G-code file you have, wherever it lives** â€” the Hub's own library and
  each printer's onboard storage, merged into **one list** with badges showing which
  machines hold a copy, **embedded model thumbnails**, and the **colors each job needs**.
- **Manage files where they sit**: rename or delete in the Hub library or on any
  printer's storage, and **copy files printer-to-printer** with live progress and a
  size-verified result â€” no re-slicing, no USB sticks.
- See **every machine's loaded colors and live status** at a glance, updated **in
  real time**: progress, screen-matching time remaining, and a **layer counter**
  tick the moment the printer reports them, not on a polling delay.
- **Peek inside any machine** â€” open its **chamber camera** as an on-demand live view
  from the card, and close it again to keep data use down.
- **Change a loaded filament's color from the Hub** â€” tap a swatch on any idle machine
  and pick from common colors, type a hex code or a color name ("tan"), or open the
  full color picker. The touchscreen updates to match.
- **Push a job to any machine** â€” and optionally pre-map each color to the head you
  want it to print from, so the machine's mapping screen comes up already correct.
- **Ask "what can I print right now?"** â€” **Spool Match** reads each printer's loaded
  colors and lists the library jobs those colors can already produce, best match first,
  one tap from printing.
- Watch an **upload progress bar** while a file is sent, so a big push isn't a silent wait.
- **Pause, resume, or cancel** a running print from any card â€” and if a print errors,
  the card shows the **firmware's actual error message**, not just a red dot.
- **Skip a single object mid-print** from a tap-to-skip plate map â€” salvage the rest of a
  plate when one part fails instead of scrapping the whole bed.
- **Set the bed temperature** per machine, and get a warning chip when a printer's
  **storage runs low**.
- **Power a printer on or off** through a smart plug â€” with live wattage on metered
  plugs, and a guard that refuses to cut power to a machine that's mid-print.
- **Queue jobs "up next"** â€” build a shared print queue that survives Hub restarts,
  and reorder or remove entries with a tap.
- **Plan your whole printing day** â€” **Dispatch** schedules jobs across every printer
  against the hours you're actually home, adopts prints already running, flags spool
  conflicts, and hands each start back to you for a bed-clear confirmation.
- **Plan Full Spectrum mixes from any 3MF** â€” drop a multi-color project on the FS Mix
  Planner and get the exact filament blend recipes to print it on 4 toolheads, solved
  against the colors actually loaded on your machine â€” or ask it **which 4 spools from
  your shelf** to load in the first place.
- **Give every spool an identity** â€” scan a spool's **RFID tag with your phone** (or a
  printed **QR label**) and the Hub knows its brand, material, color â€” even dual-color
  silks and gradients â€” and temps forever after. Scan again to **load it into a printer
  slot in one motion**, head color set to match. **Print the labels themselves from
  your phone** straight to a Bluetooth label printer â€” no companion app needed.
- **Reload a past print's exact filaments** â€” the Hub remembers which spools every
  finished job used and offers them back next time you pick that file, with an honest,
  printer-verified apply.
- **Track what's loaded where** â€” every bound spool shows which machine and slot it's
  physically sitting in, fleet-wide.
- **Protect the Hub with a password** â€” optional single shared password with 30-day
  sessions, or hand auth to your reverse proxy (Authelia/Authentik supported).
- **Reach it from outside your network** â€” the Hub can run a Cloudflare tunnel for you:
  HTTPS end to end, no port forwarding, no router changes, and it **refuses to go
  public until the password gate is on**.
- **Know what to buy before you run out** â€” **Resources** reads the G-code for every
  scheduled job, totals the filament by material and colour, matches it against your
  spools, and lists what's short and what it costs. Track grams left, price per roll
  and a buy link on each spool; a colour with no spool stays **unassigned** rather
  than being guessed at.
- **Label a disposable roll with no RFID tag** â€” describe the filament, print the QR,
  stick it on. The label *is* the tag.
- **Jump to a printer's own Klipper interface** by clicking its name on the card.
- See **lifetime farm stats** (total jobs, print hours, filament used) and per-printer
  **temperature sparklines and job history** in expandable panels.

It talks straight to each printer's built-in Moonraker API. Nothing is installed on the
printers, and nothing leaves your network unless you turn remote access on.

---

### 2.54.0 - Set the date and print hours on a logbook entry

- **Log something after the fact.** The Logbook's **+ Add entry** form now has a **When** box and an **at … print hours** box. They start at now and at the printer's latest hours, and the hours follow the printer you pick until you type your own. Leave them alone and the entry is stamped exactly as before. Change them to record the clog from last Tuesday at the hours it really happened.
- **Edit any entry.** Every entry in the log has an **Edit** button for what happened, the fix, the kind, the date and the print hours. This works on entries the Hub wrote for you (firmware pauses, out-of-service) too. Clear the hours box to mark them unknown. Changing an entry's date leaves its fix and when it was fixed alone.
- **Checked on the way in.** A date in the future, negative hours or hours that are not a number are refused with a message, and nothing in that edit is saved. 0 hours is accepted, for a brand-new printer.
- **Not changed:** editing a scheduled maintenance entry's date or hours does not move that task's "last done" clock. Mark the task **Done** to reset it.
- **Fix: print hours showed "?" for printers added after the Hub started.** The Hub reads each printer's hours at most every 10 minutes. If it started with no printers, or you added one in Settings, its first read found nothing and still counted as done. For up to 10 minutes the new printers showed "?", and an entry logged by hand was saved with no hours. Now a change to the printer list is read right away. An entry saved with no reading on file asks the printer first, as **Done** on a task already did. The add form fills in the hours as soon as they arrive, without clearing what you are typing.

### 2.53.1 - Match checks the material

- **Match checks the material, not just the color.** The Match tab used to list any file whose colors were loaded, even when the filament type was wrong - red PLA on the printer counted for a file sliced in red PETG. Now a loaded head only counts for a color when it is also the right material, so those files drop off the list (or show a lower percentage). This is the same rule the printer card already used when it picks heads. Thanks to Florent for the report (GitHub issue #8).
- **Nothing changes when the material isn't known.** If a head has no material set, or the file doesn't name one, color alone decides, as before. Hover a color dot or a head swatch on the Match tab to see its material; the percentage's tooltip says when a color is loaded only in a different material. (Best practice: match on material first and color second - a wrong color is cosmetic, a wrong material can fail the print.)

### 2.53.0 - prime into the waste tray

- **Prime into the waste tray.** A new House rule, with the prime tower rules: when it is on, a head that has sat parked is primed into the waste tray before it prints. It uses the printer's own routine - move over the tray, push out filament, cut it off, wipe the nozzle - so the first lines of the next color start with a full nozzle instead of landing thin or blobby on the part. It works with or without the prime tower.
- **Only when it matters.** A head gets a tray prime on its first use in a print, and whenever it has been parked for longer than the idle time you set (2 minutes unless you change it). Quick back-and-forth changes are left alone, because each prime takes about 15 seconds and a big multicolor print can change heads hundreds of times. Set the idle time to 0 to prime at every change.
- **Every print, and your file is untouched.** The rule applies to anything the Hub sends - from the Dash, from the scheduler, tuned or not - and the prime lines are added to the copy that goes to the printer, never to the file in your library. The printer card says how many tray primes went out with each print.
- **What it leaves alone.** TPU heads are skipped (the routine isn't tuned for soft filament), and so is any file that doesn't say how far the slicer retracts at a head change, because the prime has to end retracted by exactly that much. Printers that aren't U1s are never touched. (Best practice: prime by how long the nozzle has sat hot, since that is what makes it ooze, and tune the time from a real print.)

### 2.52.7 - a house rule for the support top gap

- **Support top gap** joins the Supports group in Settings, House rules. It sets the air gap between the top of a support and the part resting on it, for every file the Hub tunes. A bigger gap makes supports come off easier and leaves a rougher underside. Flexi models keep the gap the designer set, like the other support-shape rules. Off until you set it. (Best practice: change one support setting at a time and judge it on a real print before adding the next.)

### 2.52.6 - gcode links survive a restart

- **Links no longer vanish on a restart.** At startup the Hub re-checks gcode links that versions before 2.40 wrote, because those could point at the wrong 3MF. It was also re-checking every link made since, and dropping any whose gcode name did not match its 3MF - including links made by hand with Link gcode, and the unverified links it keeps (and flags) when Orca saves a file with an unexpected name. Now only the old links are checked. (Best practice: a one-time cleanup should only touch the data it was written for.)

### 2.52.5 - toolhead offsets stays on the touchscreen

- **Toolhead offsets is off the Tune menu.** The printer's own offset calibration is a staged routine: it heats each nozzle, cleans it, cools it down, and only then measures. The Hub's version went straight to measuring, with cold nozzles that hadn't been cleaned, and still saved the result for all four heads. That can save a different alignment than the printer's own routine would, so it's gone. Run toolhead offsets from the printer's touchscreen. The Tune menu keeps bed mesh, input shaper and nozzle PID tuning, each of which was run on a real U1. (Best practice: don't offer a shortcut of a calibration that saves a different answer than the maker's routine.)

### 2.52.4 - the Tune menu only offers what a U1 will run

- **"PID tune bed" is off the Tune menu.** Tested on a real U1: the printer's firmware refuses to PID-tune its bed ("PID calibration is not allowed for heater 'heater_bed'"). A routine the printer will never run doesn't belong on the menu, so it's gone. PID tune for the nozzles stays - it works, takes about two minutes, runs on a parked head, and saves without restarting the printer.
- **Bed mesh stops at 100 degrees.** That is the U1 bed's own limit; the menu used to accept up to 110. (Best practice: only offer what was seen to work on the machine.)

### 2.52.3 - the plate heads-up now actually shows

- **The plate heads-up now actually shows.** 2.52.2 added a line under the Plate menu for plates that need a re-slice for a complete change. It was in the page but invisible: its style name collided with an older page-wide rule that hides anything by that name. Renamed, and the harness now checks that nothing page-wide hides it. (Best practice: test that a person can see a message, not only that the page contains it.)

### 2.52.2 - plate changes say what they can't do, and the touchscreen agrees

- **The touchscreen shows the bed temperature the print will really use.** When you pick another plate, the Hub now also updates the slicer's own note in the copy it sends. The printer reads that note for its file info, so before this the screen could show 65 for a print that heats to 35.
- **A heads-up when a plate change is only half a change.** Some slicer profiles set the printer up differently for certain plates at the start of the print. Snapmaker's lowers the nozzle a touch for the smooth plate. That is decided when the file is sliced, and a bed temperature change can't move it. The Hub reads the file's own start code, and if the plate you pick would have been set up differently, the Plate row says so right there: only the temperature changes, re-slice to change both. Plates that share the same start code (Textured to SuperTack, for example) get no warning because nothing is missing. (Best practice: a control that can only do part of a job should say which part, at the moment you use it.)

### 2.52.1 - a finished calibration is no longer called failed

- **A calibration that finished is no longer reported as failed.** Found on the first real bed mesh: the printer's own web server gives up on a long request after a while and answers with an error page, even though the mesh carries on and completes. The Hub read that page as the result and showed "Bed mesh failed". Now it only takes the printer firmware's own answer as a verdict. If the request is cut off, the routine stays "Running" and the Hub watches the printer until it stops working, then reads the printer's console for how it ended: finished (with the mesh flatness), or failed with the firmware's reason. (Best practice: judge a long job by the machine's own state, never by whether the request that started it survived.)

### 2.52.0 - calibrate from the card

- **Calibrate from the card.** The MOVE panel on an idle printer has a Tune row. Pick a routine and press Run: Bed mesh, Input shaper, Toolhead offsets for all four heads, PID tune for the bed, or PID tune for any one nozzle. These are the printer's own routines, the same ones the touchscreen runs. The Hub starts them and tells you how they ended.
- **You see it finish.** While a routine runs the panel says which one and how long ago it started. When it ends you get finished or failed, with the printer's own reason if it failed. A bed mesh also tells you how flat the bed measured (highest point minus lowest).
- **Out of service first.** With the Dispatch scheduler on, a printer has to be marked out of service before the Hub will calibrate it. A printer looks idle while it calibrates, so otherwise the scheduler could send it a print halfway through. The Hub also won't home or jog a printer while its routine is running, and runs one routine at a time per printer.
- **It asks before it starts, and it can't be stopped from the Hub.** Routines that probe or move over the bed ask you to confirm the bed is clear. Once started, a routine runs to the end on the printer. If the Hub restarts in the middle the printer still finishes, the Hub just won't have the result. (Best practice: calibrate a machine that is clean, clear and out of the schedule. Toolhead offsets measured with plastic on a nozzle are wrong offsets, saved.)

### 2.51.0 - pick the build plate when you print

- **Pick the build plate when you print.** The Selected job card has a Plate menu. It lists the plates your file's own slicer settings cover (Cool Plate, SuperTack, Smooth PEI, Textured PEI and so on) with the bed temperature each one uses, plus a Custom temperature. Pick one and the print goes out with that bed temperature. No re-slicing.
- **Your library file is never changed.** The U1 has no plate setting of its own; the plate lives in the sliced file. So the Hub changes the bed temperature in the copy it sends to the printer, and only there. The card tells you what the print will go out with before you press Print, and everything goes back to "as sliced" when you pick another file.
- **Honest about what it can do.** This changes bed temperature only. It does not change first-layer height or squish the way a re-slice for a different plate can. If a file never heats the bed, the Hub says so and sends nothing rather than pretend it changed something.
- **Bed level and flow calibration, per print.** Two checkboxes on the same row: "Bed level first" and "Flow calibration first". They apply to that one print. Left unticked, the Hub does what it always did (both off). Prints the scheduler starts on its own are unchanged. (Best practice: change the copy, not the original. A library file that silently differs from what you sliced is a bug you find weeks later.)

### 2.50.0 - home and move from the card

- **Home and move from the card.** An idle printer's card has a MOVE button. It opens a panel with the toolhead's position, Home buttons (All, X, Y, Z), a step size (0.1, 1, 10 or 50 mm) and a button for each direction. It works on any Klipper printer the Hub runs, not only U1s.
- **Idle printers only.** Before every home or move the Hub asks the printer what it is doing. Printing or paused, it refuses and sends nothing, and the MOVE button isn't on the card at all while a print is running. If the printer can't be asked, the move is refused too.
- **It stays inside the machine.** A move is checked against the printer's own axis limits before it is sent, an axis has to be homed before it can be jogged, one press moves 100 mm at most, and the Hub never sends Z below 0. If the firmware still says no, the card shows the firmware's reason.
- **Homing Z asks first.** Home All and Home Z bring the nozzle to the bed, so the Hub asks you to confirm the bed is clear. (Best practice: clear the bed before homing Z. The printer can't see a finished part, and the nozzle will find it.)

### 2.49.0 - chamber light on the card

- **Chamber light on the card.** Every U1 card on the Dash has a Light row with the light's state and a button to switch it. It works while a print is running, so you can turn the light on to check the camera and off again from anywhere the Hub is reachable.
- **The card shows what the printer says.** After you press the button the Hub reads the light back from the printer and shows that, so the card can't say On while the chamber is dark. If the printer accepts the command and nothing changes, the card says so. The row follows the touchscreen too: switch the light there and the card catches up.
- **Only where there is a light.** A printer that doesn't report a chamber light (a generic Klipper machine, for example) gets no Light row. The feature can be turned off under Settings, Modules ("Light & machine controls"). (Best practice: read a setting back after you write it. A printer answering OK only means it heard the command.)

### 2.48.3 - a Supports rule: follow the AI, flexis off

- **Supports: Follow the AI.** Settings, House rules, Supports has a new rule that decides supports for every tuned file. Flexi models print with no supports, whether the Hub spots them by name, by your flexi designer list, or by the Deck's Flexi box, and that includes supports the designer painted. Every other model gets supports only when the AI says it needs them. If the file already has supports, its own support settings are used; if it has none, they are turned on with the AI's settings. When the AI says a model needs no supports, they are turned off, except supports the designer painted, which always stay.
- **Your other support rules still apply.** Supports from the bed only, the interface fan and the branch spacing are added on top whenever a file prints with supports.
- **One rule decides supports.** The older Supports on/off rule can't be set at the same time; the card says so if you try. (Best practice: let one rule own a decision. Two rules that can disagree end up deciding by whichever runs last.)

### 2.48.2 - Flexi - no supports, from the Deck

- **Supports off for a model you mark flexi.** Designer Deck 0.15.0 adds a "Flexi - no supports" checkbox to each model card. When a ticked model is marked for print, the Hub tunes it with supports turned off, whatever the file or the AI suggests, and that includes supports the designer painted. Print-in-place and articulated models are designed to print without supports, and supports grow into the joint gaps and fuse them.
- **Ticking or unticking re-tunes.** Changing the box and marking the model again tunes the file again, even if it was already tuned.
- **The automatic flexi check is unchanged.** A model the Hub recognizes as flexi on its own (Flexi or Articulated in the name, or a designer on your flexi list) still keeps the designer's support settings. The checkbox is your explicit say-so for one model. (Best practice: tick it only for print-in-place and articulated models. A multi-part kit with real overhangs, like the Grumpy Possum, still needs its supports.)

### 2.48.1 - house rules for supports that come off clean

- **Support interface fan.** Settings, House rules, Supports has a new rule for the fan speed while the support layers touching the part print. At 100 those layers cool fast and don't fuse to the part, which is one of the best fixes for supports that are hard to remove or leave scars in PLA. It's written for every head, whatever filament it holds. -1 keeps the normal fan.
- **Tree branch spacing.** How far apart organic tree support tips touch the part. Orca's default (1 mm) packs the tips tight, so a part comes off with a field of small marks. About 2 mm leaves fewer, smaller marks and still holds the overhang.
- **Interface spacing.** The gap between the lines of the support layer that touches the part. A little wider (about 0.8 mm) is easier to remove; too wide lets overhangs sag.
- **Flexi models are still safe.** On a flexi, branch spacing and interface spacing stay as the designer set them, like every other support rule. The interface fan still applies, since it only changes cooling. (Best practice: turn on one rule at a time and reprint the part that scarred, so you know which change fixed it. "Supports from the bed only" is still the biggest single fix when supports are growing out of the part.)

### 2.48.0 - Mark for print asks which plate

- **Pick a plate.** When a model you mark for print has more than one gcode linked to it, the Hub now asks which one to print instead of deciding for you. Until now it queued whichever gcode was linked first, so a model sliced as both an x4 and an x12 plate could print the wrong one, and a model that prints in parts (a body, a head, a jetpack) printed only its first part. The card on the Models tab now reads pick a plate. Press choose to see every linked gcode with its piece count and print time, tick one or several, and Queue selected adds one print of each to Dispatch.
- **What stays the same.** A model with a single gcode still queues by itself the moment you mark it, and a model with none still waits for you to slice or link one. A plate that is already waiting in Dispatch is not added twice. If you unlink a plate while the Hub is waiting on your answer, the list just gets shorter - nothing prints on its own. (Best practice: when a file could mean two different prints, ask rather than guess; a wrong guess costs a plate of filament.)

### 2.47.13 - house rules for slicer resolution and arc fitting

- **Resolution.** Settings, House rules, Quality has a new rule for how finely the slicer cuts curves into moves. Orca's default (0.012 mm) turns very smooth models, flexi prints especially, into thousands of tiny moves, and the printer's own computer has to plan every one. On the author's farm two U1s shut down with "Timer too close" on the same detailed file while that computer was maxed out and running hot. A slightly coarser value (0.02-0.03 mm) is not visible on a print and gives the printer far fewer moves to plan. Blank keeps each file's own.
- **Arc fitting.** A second rule turns arc fitting on or off. Arcs make the file smaller, but Klipper splits every arc back into short moves on the printer, so off is usually the lighter choice. (Best practice: change one thing at a time and reprint the file that failed, so you know which change fixed it.)

### 2.47.12 - two new house rules: prime tower off, and idle temperature

- **Prime tower, on or off for every file.** Settings, House rules, Prime tower has a new rule that turns the prime tower off (or on) in every file the AI tunes. Off saves filament and time on every color swap. The tradeoff is real: the first lines after each swap and any ooze from a parked nozzle now land on the part instead of on the tower, so it suits prints where a stray speck won't show. With the tower off, the prime volume, rib length and tower brim rules simply have no tower to act on. Blank keeps each file's own tower.
- **Idle temperature.** A second new rule sets the temperature a parked toolhead holds while another one prints, for every filament in the file. Set it to your printing temperature (220 °C on the author's farm) and a parked head no longer cools down and heats back up at every swap, which saves the wait. A hot parked nozzle can ooze a little more, which is the other half of the same tradeoff. Blank keeps each file's own, and 0 lets Orca cool parked heads by its usual standby drop.
- **The AI is told.** When either rule is on, the AI knows the shop sets it and won't suggest it. Both rules start off, like every other house rule, and flexi models and painted supports are protected as before. (Best practice: try a rule like this by hand on a few prints first, as the author did here, and only make it farm-wide once you have seen the results.)

### 2.47.11 - a tidier House rules card, and downloads that build again

- **Every box lines up.** In Settings, House rules, every box now ends at the same right edge, on a computer and on a phone. The unit (mm, %, loops, layers, mm/s) sits inside its box instead of beside it, so a longer unit no longer makes its box shorter, and the dropdowns line up with the rest.
- **The flexi designer list shows every name.** It grows to fit the whole list plus a spare line for the next name, instead of showing three names and cutting the fourth in half.
- **Suggestions per day looks like a setting, not a rule.** It is a spending limit, so it no longer turns gold like a rule that is switched on.
- **The back-to-top button stays out of the way.** On a phone it used to float over the bottom-right box while you scrolled the card. Now it steps aside while it would cover the House rules card and comes back once you scroll past it.
- **2.47.10 never got its downloads, so this is the one to grab.** GitHub retired the Mac machine the Apple Silicon build ran on, that build stopped, and the release was never published. The builds now run on GitHub's current Mac machines, so 2.47.11 is the first downloadable build with everything since 2.44.0. (Best practice: name an explicit, current build machine like macos-15 rather than macos-latest, so a release only changes machines when you choose to, and keep any best-effort build off the path that publishes the release.)

### 2.47.10 - house rules get their own card in Settings

- **One place for the shop's rules.** Settings has a new House rules card. Everything that used to sit under Models, Folder and was really a shop rule lives there now: tuning files when they are marked for print, the daily limit, infill and pattern, the lowest layer height, the flexi designer list, the brim gap and the prime tower. The Folder panel keeps only folder settings, plus a link that opens the card.
- **Many more rules you can set.** The card has an optional rule for 21 more settings the AI tuner already knows how to write - layer height, first layer, seam, ironing, walls, top and bottom layers, thin walls, supports, support type and angle, brim type and width, skirt, elephant foot and the main speeds. Each one says in a line what it does to a file. Temperatures and fans are left out on purpose, because they depend on the material.
- **Blank always means off, and new farms start with everything off.** That now includes infill, pattern and minimum layer, which used to start at 12% gyroid and 0.16 mm. If you rely on those, set them once in the card. Infill and pattern are separate rules now, so you can set one without the other.
- **The safety rules still win.** Flexi models keep the designer's supports, supports the designer painted are never turned off, and the card refuses rules that fight each other (a layer height under your minimum, or a brim type that isn't outer only when a brim gap is set). A change applies to the next file tuned - copies already tuned stay as they are. (Best practice: the server checks every rule against the same table the tuner writes from, so the card can never save a value the tuner would refuse, and every forced setting is marked as changed in the project so Snapmaker Orca actually uses it.)

### 2.47.9 - drag a planned print around the Dispatch timeline

- **Drag a print to where you want it.** With a mouse, grab any planned print on the Dispatch timeline and drop it. Drop it on another printer's row and it moves to that printer. Drop it between two prints and it takes that spot in line - after the one on its left, before the one on its right - so you can pull a print ahead of others that were going to run first. While you drag, a marker shows the printer, the spot and roughly when it would start. Dragging empty space still scrolls the timeline, and on a phone nothing changes.
- **A print you place stays put.** The planner won't move it to save a few minutes or a roll change. It keeps its printer and its place until you undo it (the undo button on its row, or in the box that opens when you click it) or press Replan. Placed prints wear a small hand mark on the timeline and in the job list.
- **Replan means start over.** It now clears every hand placement - dragged prints, printers picked from the Move menu, and push-backs - and builds the plan fresh. A note says how many it cleared.
- **Drops that can't work say why.** A print that is already running can't be moved, and a drop on a printer that is down for maintenance, offline, of another type, or can't print that many colors snaps back with the reason. (Best practice: the server checks every drop and the page only shows what it answered, so the timeline can never promise a spot the planner won't keep.)

### 2.47.8 - brims are outer only, with the shop's gap

- **A brim is outer only, with the shop's gap from the part.** A new box under Models, Folder (part brim: outer only, gap) sets it. When it is filled in, every brim the AI keeps or adds becomes an outer-only brim that far from the part (0.2 mm on the author's farm) - mouse ears, inner and auto brims included - and the AI is told the rule, so it only decides whether a part needs a brim and how wide. A file with no brim keeps none. It starts blank, so other farms keep their files' brims until they choose a gap. (Best practice: a shop rule is enforced in code after the AI answers, not only asked for in the prompt, so a model that ignores it cannot change the print.)

### 2.47.7 - Dispatch sends a job to the printer that already has its colors

- **Dispatch planned roll changes that were not needed.** It had the Dino Clickers on U6, which meant changing three rolls, while U7 sat idle with all four colors loaded. Dispatch compared colors by their exact code: the file asked for pink #F5547C and cream #F8E1C2, U7 held #F55A7C and #FEE5A5 - the same rolls to the eye and to the printer card's own head mapping - so it counted two swaps on U7 and sent the job elsewhere. It now judges a color loaded the same way the printer card does (a near match counts, each head holding one color). Separately, a planned copy kept its printer from the previous plan as long as moving it saved less than 30 minutes, which outweighed one roll change (20 minutes); a copy now never stays put when that means more roll changes than the best printer. (Best practice: every part of the Hub that decides whether a color is loaded should use one rule, so the plan and the printer card cannot disagree.)

### 2.47.6 - the dashboard stops bouncing

- **The dashboard bounced up and down every few seconds.** The printer cards redraw every five seconds. When a printer ran a file with no preview picture inside it (plain OrcaSlicer gcode, for one), its card put the 44 px picture back on each redraw, the picture failed, and the card shrank again - so every card below it jumped. A picture that fails is now remembered and left out until the page reloads. (Best practice: a layout should never depend on whether an image loads - reserve its space or leave it out, but never toggle it.)

### 2.47.5 - a smaller prime tower, as a shop rule

- **Prime towers were about 50 mm across.** Every recent file carried a prime volume of 45 mm3 per color change, rib walls reaching 8 mm out and a 5 mm brim. The U1 has a nozzle per color, so a change only has to clear what the parked nozzle oozed, not flush a shared one. Three new shop rules under **Models, Folder**: prime volume, rib length and tower brim. When the AI tunes a file (Mark for print, or Open in Orca with these settings) and the file has a prime tower, the Hub writes the shop's numbers; rib length only applies to rib walls. The AI is told the shop sets the tower so it does not suggest its own. They start blank (each file keeps its own tower), so an update changes nothing until a farm fills them in. (Best practice: test a smaller prime on one multicolor plate and check the first lines after a color change for a faint smear before trusting it everywhere.)

### 2.47.4 - the AI Test button works on Sonnet 5.5

- **Test said "no text" on Sonnet 5.5.** The Test button sends the cheapest possible call ("Reply with the single word OK") and capped it at 5 tokens. Sonnet 5.5 always thinks before it answers, and thinking counts against that cap, so the call ended with one empty thinking block and the button showed an error - while the real pre-flight and settings suggestions (4,000 and 8,000 tokens) worked fine. The test now allows 1,024 tokens; the reply is still one word, so it costs about the same. (Best practice: size a model's token budget for its thinking as well as its answer, and test a model switch with a real call, not just the harness's stand-in.)

### 2.47.3 - the AI buttons default to Claude Sonnet 5.5

- **Sonnet 5.5 is the new default.** The pre-flight and the settings suggestions now use Claude Sonnet 5.5 unless you picked something else in Settings. It costs the same as Sonnet 5. Sonnet 5 is still on the menu, so a saved choice keeps working; pick Sonnet 5.5 in Settings to move to it. (Best practice: change a default, never a choice the owner already made.)

### 2.47.2 - a printer whose firmware has stopped says so

- **Resume on U7 said "Unexpected token '<'".** U7 lost contact with one of its toolhead boards mid-print ("Lost communication with MCU 'e1'") and Klipper shut down, but the print still read as paused, so the card offered Resume. Every press was refused by the firmware, the Hub passed that on as a 502, and Cloudflare - which replaces a 502 from the Hub with its own error page - handed the phone a page of HTML instead of the reason. Three fixes: the Hub now reads Klipper's own state, so a shut-down printer shows **Firmware stopped** with the firmware's reason and a **Restart firmware** button (it asks first, because the stopped print is lost); a pause, resume or cancel the printer refuses comes back as the printer's reason, not a gateway error; and through the tunnel the Hub sends 502 and 504 as 424, with the real code in an X-Hub-Status header, so Cloudflare passes the answer through. The card also shows the HTTP status if an error page ever does come back, instead of a JSON parse error. (Best practice: never let an error's wording depend on what sits between the server and the browser - read the response as text first, and pick status codes the proxy in front of you passes through.)

### 2.47.1 - tuning is your choice, and the shop rules are yours

- **Tuning on Mark for print is off until you turn it on.** In 2.46 it came on by default, so anyone who already had an AI key would have started paying for a tune on every Mark for print the moment they updated. Each tune is a paid call that sends the file's measurements and plate picture out, so it is now something you switch on under Models, ⚙ Folder. If you had saved the Folder panel with the box ticked, it stays on; if you never touched it, tick it once after updating.
- **The shop rules are settings.** 2.47.0 held every suggestion to one farm's rules - 12% gyroid infill and nothing under 0.16 mm layers - with no way to change them. They are now in the same Folder panel: an infill percentage and pattern (the AI may still go higher on a part it calls structural), and the lowest layer height. Leave either box blank and the AI decides that one; the AI is only told the rules that are on. Out of the box they are 12% gyroid and 0.16 mm, so nothing changes until you change them.
- **The flexi designer list starts empty.** It used to come filled with five designers; now each farm builds its own, one name per line in the Folder panel. A model whose title, file name or a part name says Flexi or Articulated is still treated as a flexi without being listed. **Print-in-place no longer counts as a flexi on its own:** a print-in-place hinge or box is not a flexi and can need supports like anything else, so the AI may suggest them (supports the designer painted still stay on either way). A print-in-place model the AI already answered for under 2.47.0 keeps that saved answer until you press Ask again. (Best practice: a feature that costs money or sends data out ships switched off, and one shop's preferences ship as editable defaults, never as hard-coded behavior.)

### 2.47.0 - house rules for the settings suggestions

- **The AI kept turning supports on for flexis.** The first live tunes of 2.46 (a 3DGOB Meerkat and an IXPatch Flexi Articulated Charizard) both came back with supports on, though their designers print them with none and painted none - on a flexi, tree supports grow into the joint gaps and fuse them. The Meerkat also came back at 0.12 mm layers, and both kept 15% grid infill. Asking the AI nicely is not enough, so the shop's rules now live in the Hub and every suggestion passes through them before anything is written: **infill is 12% gyroid** unless the AI calls a part structural (it carries a load, takes a screw, clips or hangs something) and says why - then its density stands, never under 12%, still gyroid; **flexi, articulated and print-in-place models keep their support settings exactly as the designer set them** - recognized from the title, the file name or a part name, or a designer on the flexi list (IXPatch, 3DGOB, Flexi Factory, Flexi Toys Lab, FlexiSTL; `models.flexiDesigners` in config.json changes it); **supports a designer painted are never switched off** - the Hub now counts support-painted faces in the file, and tells the AI about them; **layers never go below 0.16 mm**. What the rules kept shows on the card's hover under "Kept by house rules", and the card says "flexi" when the flexi rule applied.
- **The AI's brief changed with them.** Its goal is now the best-looking print at the fastest speed that still looks that good: start from the designer's settings, change something only when the model gives a reason, and spend time only where a customer will see it. When a non-flexi needs support the designer did not give it, it says where in its watch list ("wing tips overhang - paint supports there") instead of turning supports on for the whole model. Answers saved under the old instructions are not reused.
- **A suggestion that matches the file is not a change.** "Support angle 30 → 30" used to be written and counted, so a card could say 8 settings when 3 had changed, and Orca marked untouched settings as edited. (Best practice: business rules belong in code, with the AI deciding only inside them - a prompt is a request, a rule is a guarantee.)

### 2.46.0 - Mark for print tunes the file before it reaches the slicer

- **Marking a 3MF for print now gets it ready to slice.** Before, the AI settings suggestion only ran when you pressed ✦ Settings on a card, and "Open in Orca with these settings" was one more step. Now every Mark for print - from 3MF Explorer or Designer Deck, which both send their marks through the Hub - starts the same analysis in the background: the plate picture, the measured geometry, the designer's settings and the file's own filaments, with no printer picked yet because none is chosen at mark time. The answer is written into a copy of the file (converted to a U1 project first when it was set up for another printer), kept in the Hub's own `pretuned` folder, never in the library. Open in Orca opens that copy, with every suggestion marked as a change Orca lets you put back; the session still belongs to the library file, so the saved gcode links and auto-dispatches exactly as before. The request's card shows "✦ tuned · N settings" with the list on hover, and an **original** button opens the file as it is. A file changed after its tune opens as it is and is tuned again, never from a stale copy. PrusaSlicer projects carry no Orca settings, so they are skipped before anything is sent, with the reason on the card. Answers already asked for cost nothing; new ones are capped at 25 a day by default so a burst of marks cannot run up a bill. Both the switch (on by default) and the limit are under Models, ⚙ Folder. Clearing a request removes its tuned copy. (Best practice: work that can be done before someone needs it should be, without blocking the action that asked for it - and an automatic change to a person's file goes into a copy, never the original.)

### 2.45.5 - a free printer and a person at the controls

- **A printer sat idle with jobs in the queue, and replan did nothing.** Two causes. The attended hours (say 16:00 to 23:59 on a weekday) gate when a copy may start, because starting needs a person; so at 06:30 every copy was planned for 16:00, and at 16:00 every printer is free at once, so the swap tiebreak parked the copies on the machines that already hold their colors and left the idle machines with nothing. That is the planner doing what it was told; what it missed is that a person pressing "next" on an idle printer at 06:30 is, by that act, present. "Bed cleared / next" on a lane with nothing planned now hands over the first copy in plan order that the machine may run (deadline first, then priority - the planner's own order; not pinned elsewhere, not pushed behind another job, within the machine's capabilities) and marks it as a hand-start, with a note of where it was going to wait. The lane itself reads "idle until 4:00 PM · next starts one now" instead of "idle - nothing planned", so the state is explained before anyone has to guess. Nothing about deadlines, priorities, sticky placement, finish policy or unattended starting changed: no copy moves without a press. Second cause: the replan button fetched the cached plan (at most a tick old) and reported "no changes" because there were none to see; it now asks for a fresh one. (Best practice: a rule that exists because nobody is there must yield to the person who is; and a button named for an action performs it.)

### 2.45.4 - the timeline keeps your place

- **On a phone, scrolling down the Dispatch timeline bounced back to the top.** Since 2.45.3 the timeline scrolls up and down inside its own box, but the plan refresh that rebuilds it every few seconds only put back your place left to right, so it snapped back to the first printer and the last ones (U9 on a nine-printer farm) were out of reach. It now keeps both. (Best practice: when a refresh rebuilds a scrolling region, restore its whole scroll position - both directions - or better, update it in place.)

### 2.45.3 - a timeline you can pan from anywhere

- **Moving left and right on the Dispatch timeline meant scrolling to the bottom.** The guide was as tall as its nine lanes, so its horizontal scrollbar sat below the last printer and the only ways across the day were Shift + wheel or a trip to the bottom and back. The guide is now bounded to the window (its ruler was already pinned to its top; the lanes scroll inside it and the scrollbar is always on screen), the tools row has earlier / later buttons that page by 60% of the view, dragging the lanes with the mouse pans (a drag starts after 6 px, so a click on a block still opens it, and the click that ends a drag opens nothing), and with the guide focused the arrow keys step two hours, Page Up / Page Down page, and Home returns to now. Touch pans as before. (Best practice: controls for a scrolling region live where the eye is - at its top, pinned - and direct manipulation should work on the content itself, not only on a scrollbar.)

### 2.45.2 - no dimming during a rescan

- **Models tab dimming every few seconds.** 2.45.1 stopped the grid from being rebuilt on every background poll, but the poll still marked the grid stale for the length of each request: 55% opacity and no pointer events, so the page faded and ignored taps for a moment every 4 s while the walk ran. A poll is now quiet - it updates the count line and nothing else; the fade is kept for loads you asked for (a search, a designer, Show more, Rescan), where it says "the list below is being replaced". (Best practice: a loading state belongs to a user action, never to a background refresh.)

### 2.45.1 - a Models grid that holds still

- **Models tab flashing and bouncing while scrolling.** While a folder walk is running (the index refreshes in the background ten minutes after the last one, so opening the tab usually starts one), the page polls every 4 s to keep the count line moving. Each poll rebuilt the whole grid and the designer rail from scratch: every thumbnail was requested again, every color-chips row went back to "…" and refilled, open card menus closed, and the page jumped under a scrolling thumb. Now a render that would draw the same cards in the same order (same files, mtimes, printed counts, filed marks and request state, same sort, search, designer and Requested switch) leaves the DOM alone, and the rail is rebuilt only when the designers or their counts changed, so its typeahead survives a poll. The chips row also had no fixed height: on a narrow column it grew from one line to two when it filled in, pushing the cards below it down as they scrolled into view; it is one line now, with the overflow cut. (Best practice: re-render on change, not on a timer - diff what the DOM would show against what it shows and reserve the space lazy content will take.)

### 2.45.0 - one snapshot loop, bounded caches, honest saves

- **H10 - one fleet snapshot loop.** Four timers each took their own snapshot of the farm (SSE and fleet events every 5 s, Dispatch every 10 s, the print-start watcher every 15 s with its own one-at-a-time probes) and three kept their own idea of "previous state". Now core/fleet.js runs the one loop and emits `fleet:tick` (snapshot plus per-printer transitions) on the hub's event bus; records, events and Dispatch subscribe to it, each at its old cadence. Nine offline printers no longer turn the watcher's round into 27 s against a 15 s interval, and the 20 s color reconcile fetch now gives up after 5 s instead of never. (Best practice: one poller, many subscribers - the edge is computed once.)
- **H18 - the clear-bed hand-off window, verified.** S5 (2.44) already marks a copy `starting_on` at the start command and holds it in flight for five minutes, so a second clear-bed cannot be handed the same copy. One gap remained: between the printer first reporting the print and the executor claiming it (up to one 10 s tick), the plan's running list showed the print as untracked with no job. It now names the hand-off's job for that stretch too, as long as the printer reports that file. (Best practice: a state the system knows is never shown as unknown.)
- **H12 - bounded caches, no blocking work.** Finished push jobs are swept after 30 minutes (every minute) instead of living until a page happened to read them. The Models tab's decorated shelf and designer counts are built once per index and reused until the index, an attribute, an alias, a request or the wrapper set changes; "most printed" keeps its match table until the shelf or the history moves. The timelapse probe runs ffprobe through async execFile on the file where it sits and the capture is copied, not buffered - no more three synchronous 15 s calls and whole-video reads on the event loop. (Best practice: never block the event loop on a child process or a large file; cache by the identity of what feeds the computation.)
- **H13 - the Dispatch timeline keeps moving.** It redraws on every fleet tick the page already receives (running bars and ETAs are drawn against the clock) and re-reads the plan every 60 s while the tab is showing and the document is visible. (Best practice: derive the picture from state you already hold before fetching more.)
- **H14 - pause, resume and cancel show their work.** The tapped button disables with a spinner drawn in its own color, the card's other controls disable with it, and a second tap sends nothing until the printer answers; on an error the buttons come back and the card's status line says why. (Best practice: a command in flight is visible and un-repeatable.)
- **H15 - a save that fails says so.** config.json is written temp-then-rename, and a write that fails is a `500 could not save settings: <reason>` from /api/config, the type routes and every module settings route, with a warn line in the Hub log, instead of "Saved" over nothing. (Best practice: atomic writes, and errors that reach the person.)
- **H19 - one copy of each helper.** The trailing-slash printer URL regex lived in about 20 places, spools.json was parsed five different ways, and the ISO week key, the name matcher, the camera frame grab and the write-then-rename idiom each had a twin. core/util.js now carries printerUrl, printerWsUrl, stripSlash, atomicWrite (the H15 shape; config, dispatch, estimates, timelapse, updates and slicing all write through it), isoWeekKey, nameMatcher and grabFrame; core/spools.js is the only reader and writer of spools.json and reports whether an empty shelf is a fact or a failed read. Nothing behaves differently - the harness is the proof - and a source check keeps it that way. (Best practice: one definition per idea; a helper copied is a bug waiting to be fixed in one place and not the other.)
- **H24 - sign out everywhere, and the trusted proxies in Settings.** `POST /api/auth/signout-everywhere` bumps the session version every cookie is bound to (H7), so a phone that went missing is out on its next request - and so is the device that pressed the button; it needs a signed-in session in password mode (401 otherwise) and answers 409 with the reason in open, proxy or forward mode. The Access card in Settings gains a "Sign out everywhere" button with a confirm step and a trusted-proxies field (IPs or CIDRs, at most 16) saved through the setup route without touching the mode or the password; a bad entry is refused by name. CIDR ranges now match in every place the list is consulted. (Best practice: revocation must be one action that covers every session, and an allowlist is validated on the way in, not trusted on the way out.)
- **S6 - bed clearing is a queue.** Every print that ended overnight became "ready" five minutes after the next attended moment, so three prints ending at 02:00 all showed ready at 08:05 and the timeline promised three starts at once. One person clears one bed at a time: within one attended moment the clears are now staggered by the bed-clear buffer (08:05, 08:10, 08:15) in the order the plan placed the slots - its own priority - and each shifted slot's "Why here" says "bed clear queued behind <printer>". A single finish is unchanged, a locked plan is held still, and the deadline-over-priority rule, sticky tolerance, finish policy and the human-start rule are untouched. (Best practice: model the person in the loop as a resource with capacity one, or the plan promises what nobody can deliver.)
- **H16 - models.folder resolves against the state dir.** A relative folder was resolved against wherever the process was started; it now resolves against the Hub's base dir like every other path in config.json. (Best practice: one rule for every configured path.)
- **H17 - thumbnails leave the fleet's cache alone.** The per-file metadata cache was keyed by printer alone, so each thumbnail request evicted the running file's entry and the next progress pass fetched it again. It is keyed by printer and file now, and bounded. (Best practice: a cache key names everything the value depends on.)
- **F8 - config.json is checked on load.** A known key with the wrong type (`"port": "4545"`, `"printers": {}`) stops the Hub at startup with the key and the expected type named, instead of surfacing as a stranger error three modules later; an unknown key only warns and is carried through; a UTF-8 BOM (PowerShell 5 writes one) is stripped with a warning instead of silently dropping the whole file to defaults; relative paths in models, slicer, timelapse and backupDir resolve against the Hub's base dir. Executables (slicer.exe) are left alone so a bare name still resolves through PATH. Set U1HUB_CONFIG_LENIENT=1 to log instead of exit. (Best practice: validate input at the boundary, fail loudly on type errors, be lenient on unknown keys.)
- **F9 - /healthz and nightly backups.** `GET /healthz` answers `{ok, version, printers, uptime}` from memory with no cookie, so a service watchdog or an uptime monitor can poll it; it says 503 until the server listens. Every night at 03:00 (and once at startup when today has none) dispatch.json, spools.json, config.json, auth.json, estimates.json and models-index.json are copied into `backups/YYYY-MM-DD/` beside the state, keeping seven days; `backupDir` in config.json moves the folder. (Best practice: a backup lives somewhere other than the thing it protects, and a health check never touches the slow path.)
- **F10 - CI.** `.github/workflows/ci.yml` runs the harness on ubuntu-latest and windows-latest with Node 22 on every push, pull request and v* tag; on a tag it first runs `scripts/check-version.js`, which refuses a tag that does not equal package.json, server.js VERSION and this file's first heading. release.yml is unchanged. (Best practice: the release gate is a test, not a habit.)

### 2.44.1 - the phone tools button, a scan line that moves

Two fixes from the first phone test of 2.44.0.

- On a screen under 880 px wide, Rescan and Folder fold away behind a button, and that button never showed: its base `display:none` rule sat after the media rule that turns it on, and with equal specificity the later rule wins. The base rule now comes first. (Best practice: base styles before media overrides, always.)
- The "rescanning…" line counted only 3MF files found. On the library share a walk spends its first 15 seconds crossing designer folders that hold no 3MF, so the line sat at "0 files of about 4525 found" and read as hung. It now counts folders walked as well, "rescanning… 726 folders, 0 files of about 4525 so far", so it moves from the first second. (Best practice: progress shows work done, not only results produced.)
- Three new harness checks cover both; the two source checks fail on 2.44.0.

### 2.44.0 - the Models tab on a phone, a scheduler that learns, a tunnel that comes back

- **The Models tab works on a phone.** The designer list shows the twelve biggest
  designers plus a search box over the rest, instead of every designer as a chip above
  the cards (about 600 on a real library). The shelf opens newest first, so what you just
  saved from Orca is at the top; a remembered sort still wins. Under 1100px the gcode
  sidebar folds away behind a **Library** button while Models is showing, so the cards get
  the width (two columns on a phone). On touch the card's menu stays, with Convert to U1
  as the primary button, and Suggest settings, Link gcode, Attributes, Rename and Delete
  behind it; only Open in Orca and the Orca session strip are console-only. Touch is no
  longer a read-only view.
- **Cards carry their colors.** A 3px strip along the top of each card is the project's
  own filament palette; the printed count and the "filed" mark are pills on the picture;
  Today, This week, This month and Earlier dividers run down the newest view; the sort is
  a segmented control; loading shows placeholder cards; an empty shelf says why in one
  line with one button. No new accent color, no emoji prefixes in the toolbar.
- **Designer names you can fix.** The Folder panel has a Designer names box: `folder name
  = Display Name`, one per line, to rename or merge designers without touching a file.
  Folder names that cannot be a designer (a temperature, a number, one or two letters)
  group as **(unsorted)**.
- **The Models tab tells you what is going on.** A load that fails shows a bar with Retry
  and keeps the old grid dimmed instead of saying nothing; a scan in progress shows how
  many files it has found; the filter, designer, sort and Requested state live in the
  address bar, so a refresh or a shared link lands on the same shelf; the color chips for
  the cards on screen come in one request instead of one each.
- **Dispatch learns how long things take.** Every completed copy records its real run
  time beside the slicer's estimate (`estimates.json` next to dispatch.json). A file with
  two or more runs is planned at its own typical time; a file never run here borrows the
  printer's typical ratio once that printer has three runs; a runtime you type on the job
  row (click the estimate) wins over both, and clearing it goes back to the file's figure.
  The block's panel says where the runtime came from.
- **The plan keeps itself current.** It is recomputed when something changes or the fleet
  moves, served from memory, and pushed to the page over the existing live stream, so the
  timeline redraws itself instead of waiting for a tap. "Bed cleared, start next" reads
  the ready plan instead of replanning under your finger.
- **A started print is held from the moment you start it.** From the start command until
  the executor sees the printer printing, that copy is in flight on that printer, so a
  second "start next" elsewhere cannot be handed the same copy. A start that never shows
  up as printing within five minutes raises a notice on the job.
- **Every block says why.** Tap a planned block: "Why here" gives the reason (finishes
  soonest, fewer spool changes, kept where it was, pinned) and the runners-up with how
  much later each would finish and how many swaps it would cost.
- **An expired sign-in sends you to sign in.** After the 30-day cookie runs out, the page
  goes to the sign-in screen and comes back to where you were, instead of every card
  reading "Fleet unreachable" until someone reloads.
- **The tunnel comes back on its own.** When autostart is on and cloudflared exits
  unexpectedly, the Hub relaunches it with growing waits (5 s, 10 s ... 5 min) and the
  status says when the next try is. The download is pinned to one cloudflared release
  instead of whatever is latest, checked against a known sha256 on Windows and Linux
  (and against its reported version elsewhere), bounded in time and size, and re-checked
  before every launch so a swapped executable never runs. Fixed: a cloudflared.exe that
  failed to launch could take the whole Hub down from the Settings tab.
- **The tunnel and the proxy sign-in modes exclude each other.** Switching the sign-in
  mode away from password while the tunnel is running is refused with the reason (the
  tunnel delivers visitors straight to the Hub); the tunnel already refused to start in
  those modes.
- **Quieter and lighter.** Nothing polls while the tab is hidden (lists, fleet fallback,
  camera frames, power, stats); one refresh when you come back. A push blocks only its
  own printer card from re-rendering, and gives up after 15 missed polls instead of
  spinning forever. The planner reads the spool shelf once per plan instead of once per
  copy and lane, and gcode estimates are cached by file version.
- **"Could not connect" is not "stalled".** A push to a printer that never accepted the
  connection (unplugged, asleep, wrong address) says so.
- 3MF Explorer 1.7.0 ships alongside (see its own changelog).

### 2.43.0 - printer identity and sign-in hardening

- **Copies between printers can't hang either.** Sending a file from one printer to
  another, or copying a printer-only file into the Hub library, now fails with
  "transfer stalled" when either side stops moving data for 30 seconds (or goes quiet
  for 60), the same rule a print push follows since 2.42. The file is released at once
  and a half-copied library file is cleaned up.
- **Printers keep their identity when you reorder them.** Each printer now has a
  permanent id. Dispatch claims, maintenance flags and pins are stored against that id
  instead of the printer's position in the list, so dragging U3 above U1 in Settings no
  longer moves U3's maintenance flag onto U1. An existing dispatch.json is converted once
  on the first start (the log says "migrated dispatch.json from printer positions to
  printer ids").
- **A copy that finishes while the Hub is off still counts.** If a print completes while
  the Hub is stopped or restarting, the next start counts it as done (one fewer remaining,
  bed-clear gate armed) instead of planning the same copy again. The last state seen on
  each printer and the bed-clear gates are now saved, so a restart picks up where it left
  off.
- **Cancelled and failed prints free the printer.** A print that is cancelled, errors out
  or drops back to standby releases its printer at once, keeps the copy as still to print,
  records the result in the job's history and shows a notice on the job row until you
  press OK.
- **Completions match the exact file.** A finished print is credited to a job only when
  the printer type matches and the path matches the one the job was started or adopted
  with, not just the bare file name. A same-named file in another folder, or on a
  different kind of printer, no longer counts as one of your copies.
- **Sign-in hardening.** Changing the password (or the sign-in mode) now signs out every
  older session, so a copied cookie stops working with the password it came from. Because
  of this, everyone is asked to sign in once after upgrading. Failed-login lockouts now
  count per visitor through the Cloudflare tunnel instead of for the whole tunnel, so a
  stranger guessing passwords can no longer lock you out. In forward-auth mode the
  identity header is accepted only from a trusted proxy (this machine by default, or the
  addresses in `trusted_proxies` in auth.json). The 3MF Explorer's print-request token is
  checked in constant time.
- **The Orca strip on the Models tab clears itself.** An "Orca saved ... gcode" line goes
  away as soon as that gcode is in Dispatch, whether you pressed Send to Dispatch on the
  line or queued the file some other way. Lines for the same gcode saved more than once
  all clear together.

### 2.42.0 - safety fixes

- **The U1 templates are off limits.** The Models tab never lists `u1_template*.3mf`
  or `filament_types.3mf`, in any folder, and its Rename and Delete refuse them on
  the server with a 409, whatever the page sends.
- **A printer that stops answering can't hold a file hostage.** A push fails when the
  printer takes no data for 30 seconds (or goes quiet for 60), the job reports
  "upload stalled", and the file can be renamed or deleted again. Pause, resume,
  cancel, skip-object, the plate map and the start commands all give up after
  10 seconds with "timed out" instead of hanging.
- **Dispatch keeps what you set by hand.** Moving a job to a printer is saved to
  `dispatch.json` at once and survives a restart. Lowering a job's count to the
  copies already printed finishes it instead of leaving a row with nothing to print.

### 2.40.1 - a tidier Logbook

The Logbook's entries and schedule came out as tall cards that were mostly
empty space, because they borrowed a name the page layout already uses for
its own padding. They are compact again, the "Add the fix" and "refresh"
links match the rest of the Hub instead of browser blue, and the delete
button on each entry keeps a proper shape on a phone. The README has new
pictures of print requests, the Logbook, Timelapses and 3MF Explorer.

## New in 2.40 - print requests, timelapses in a folder, and 3MF Explorer

**Print requests from 3MF Explorer.** 3MF Explorer, the model-library app
that until now only ran on one farm's own computer, ships alongside the Hub
from this release on, as its own download. Pair it with the Hub once (Models,
then ⚙ Folder shows the address and token to copy) and anyone browsing the
library can select a model and press Mark for print. The request shows on the
Models tab under a new Requested button. When that model's gcode is saved from
Orca, or linked by hand, the Hub queues one print of it in Dispatch by itself.

**Link gcode by hand.** Behind the ⋯ on a Models card, Link gcode lists the
gcode files in the folder and what each is already linked to. Link one, or
several for a model that prints in parts, or unlink a wrong one.

**Open in Orca links the right file.** It used to credit whichever gcode
changed first in the folder while Orca was open, so two slices finishing
together could swap. Now the new file's title has to match the model you
opened (the designer's name is ignored while comparing). When nothing
matches, it still links but marks it unverified on the card. Existing links
that fail the same check are dropped once at startup, with a note in the log.

**No more accidental duplicate jobs.** Dispatch refuses to add a file that
is already waiting in the queue and offers to raise that job's count instead;
a copy that is already printing does not count, so "print another after this
one" still works. The Send to Dispatch button on a finished Orca session now
queues through the session and stays done - it used to come back every time
the strip redrew, which is how extra copies of a job could pile up. The Add
button ignores a second click while the first is still going. Every job now
records where it came from, and each new job is written to the Hub's log.

**The x number, explained.** `Title - Designer x24.gcode` means 24 pieces on
one plate. Worth printing divides by it, print requests record it, and Most
printed ignores it when matching. The README now has a section on it.

**Timelapses go to a folder you pick.** The chamber-camera timelapses from
2.34 were built to upload to one farm's storefront. Now Settings has a
Timelapses card: pick a folder, and every finished print's video is saved
there as `<printer> - <file> - <date time>.mp4`. The card says whether ffmpeg
is installed, what is being captured right now, and the last videos saved.
Timelapses are off until you turn them on in Settings (capturing polls every
printing camera), and even when on, nothing is captured until there is a
folder to save into. The storefront upload is still there for anyone who
configures it by hand, but no upload address is built in anymore.

**Timelapses that show the whole print.** The U1 switches its camera feed
off six minutes after it was last asked for it, and the Hub only asked once,
so most videos repeated one old picture for most of the print and then jumped
to the end. The Hub now keeps renewing the feed while it records, saves a
picture only when it is a new one, takes it right when each layer starts, and
leaves out black frames (a print with the chamber light off) and repeats. The
same fix stops a live camera view from freezing after six minutes.

**Open in Orca from a Windows service.** If you run the Hub as a Windows
service (so it starts with Windows and restarts itself), programs it opens for
you would start invisibly in the service's own session. Set the environment
variable `U1_DESKTOP_LAUNCHER` to the included `scripts/open-on-desktop.ps1`
and Open in Orca goes through a scheduled task onto the signed-in desktop
instead. Without the variable nothing changes.

Also: a request whose file moved is re-filed instead of duplicated; and personal
names, addresses and paths are gone from the code comments, examples and
docs.

### 2.39 - timelapses survive a Hub restart

A restart mid-print used to start a brand-new, empty capture, so most videos
only showed the last part of a print. The Hub now saves its place after every
frame and a restart resumes the same capture.

## New in 2.38 - Convert to U1

Asked for in issue #5: bring a MakerWorld project over to the U1 without
losing what the designer set up. Opening a Bambu project in Snapmaker Orca
and switching the printer throws the designer's process away; the prime
tower, walls, top shells, infill and supports all go back to U1 defaults,
which is usually exactly the part that made the model print well.

**Convert to U1** is the first button behind the ⋯ on a Models card. It
writes a copy next to the original, `Name (U1).3mf`, and never touches the
original or overwrites a copy that is already there. The copy is a U1
project: the printer and filament presets come from a U1 template you save
once in Snapmaker Orca, so temperatures and speeds are right for your
machine. What the designer decided about the model comes across: layer
height, walls, shells, infill, supports, brim, prime tower, seam, bridges,
ironing, fuzzy skin. What was tuning for their printer does not: speeds,
accelerations, temperatures, flow, retraction, cooling. Nor does anything
that could run on your computer; a post-processing script in a downloaded
file is dropped. The designer's colors stay on the filament slots, the
painting and geometry pass through byte for byte, and the card tells you
what it kept and anything it could not (a PETG slot where your template
has PLA, a fifth color, an object on a filament past four).

The template is `u1_template.3mf` at the top of the models folder, or any
path you set under ⚙ Folder. Save one from Snapmaker Orca with the U1 and
the filaments you usually load.

Checked by hand in Snapmaker Orca on two MakerWorld files: prime tower
width 35, brim 3, three walls, seven top shells, colors kept, and no
"printer not found".

## New in 2.37 - a logbook for every printer

Asked for on Reddit: "a log of issues solved on them, when, what and
solution for future reference. And also a maintenance schedule/log ... with
maybe notifications to actually do what and when." Both are in a new
Logbook tab.

**The log.** Every entry is a printer, a date, what happened, and what fixed
it, stamped with the printer's print hours at the time. You can add one by
hand, but most of the time you won't have to start it: when a printer pauses
or errors with a reason (a tangle, a runout, a heater fault), that reason is
logged by itself, and when you take a printer out of service the note you
gave becomes an entry that is closed when the printer comes back, with a
"what fixed it?" waiting for your answer. The same reason twice within half
an hour is one entry, not two. Search covers what happened and the fix, so
the log is useful the second time something goes wrong, which is the point.

**The schedule.** A task is something that comes round again: every so many
print hours, every so many days, or both, whichever runs out first. It can
cover one printer or all of them, and each printer keeps its own "last done".
Print hours come from each printer's own lifetime totals, which is the honest
clock for wear; days are for things that age regardless, like a desiccant
pack. A new task counts from the day you add it, so a printer with two
thousand hours on it is not instantly overdue; tick "never done yet" if it
should be. When a task comes due on a printer, the printer card says so (tap
it to open the Logbook on that printer), and if phone notifications are on
you get one message. It won't nag: the next message comes only after you've
marked it done and it comes due again. Done writes the maintenance into the
log with your note and the print hours.

A handful of suggested tasks are one click away when you add one. They are
starting points, not your printer maker's numbers, and the form says so.

Deliberately not in it: parts inventory, costs, work orders. It is a record
and a reminder, not a maintenance department.

## New in 2.36 - a planner that keeps printers busy, and a calmer Models tab

**The schedule wastes less.** Two things made the plan look wrong and run
slow. First, when a job didn't fit inside the attended block it would
start in, the planner kept walking forward to the next block where it did
fit, with no limit - and it treated every "00:00-23:59" day as its own
block with a one-minute wall at midnight. On a real Saturday that parked a
22-hour job until Sunday midnight and left the printer empty for 19 hours.
With weekday hours of 4 PM to midnight, a 13-hour job ready Tuesday
evening would have waited until Friday morning. Now a day that runs to
11:59 PM runs to midnight and joins the next, a job that finishes while
you're around counts as a good fit whichever window it finishes in, and
the planner only waits for a better start while the printer would be
blocked anyway - never past the moment you could have cleared the bed
from starting it right away. Waiting until then costs nothing; waiting
past it is idle printer time. Jobs that must finish while you're there
(the per-job option, or the strict setting) work exactly as before.

**No more jobs drawn twice.** The bar for a print already running took its
end time from the planner's working cursor after it had placed the queued
work on that printer, so a plate at 91% showed "until 10:23 PM Sunday",
stretched under the job planned after it. It now ends when that print
ends, and the next job starts right after it on the timeline.

**The Models tab.** Folders that group files by format rather than by
maker - your `U1` and `prusa-format` folders - are recognized as such
(by name, or because they hold other designers' folders; the setting
`models.wrappers` can name more). Inside one, the designer is the next
folder down, the format folder shows as a small tag on the card, and
Rename keeps the file inside it. Random now deals every model once before
any model's second variant, and never shows the same designer twice in a
row when anyone else is left. Rename, Attributes and Delete moved behind a
⋯ in each card's corner, the intro is one line, and "(no folder)" filters
to the loose files instead of lighting up with All designers.

**Fixed: Open in Orca froze the Hub.** The watcher that notices your new
gcode checked every file in the gcode folder, synchronously, every three
seconds for half an hour. On a network share that blocked the Hub for
about 14 seconds of every 3, so after pressing Open in Orca the dashboard
looked dead on every device until the watch timed out. It now checks the
folder once per tick in the background and lists it only when it changed.

### 2.35 - four cameras on a 4K screen (issue #4)

Dave Hart reported that with four U1 cards streaming video, everything -
the video and the print status - froze after about seven minutes until
he relaunched the program. Two things were wrong, one on each side.

In the browser, the camera ticker asked every tile for a new frame every
1.6 seconds whether or not the last one had arrived. A frame can take the
Hub up to eight seconds when a camera is having a slow spell (two tries at
the printer plus a warm-up), so requests stacked up: two per tile, four
tiles, and a browser allows six connections to one address, one of which
is the live-update stream. The cameras took every slot, the status polls
queued behind them, and the page looked dead. Now a tile asks for its next
frame only after the last one loaded or failed.

On the Hub, every viewer's request for a printer's frame ran its own grab
against the printer, so the pile above also hammered the printer's small
file server. Now one grab is shared by everyone waiting for that printer.

Second ask in the same issue: more than two printer cards per row on a 4K
monitor. The page column was capped at 980px so paragraphs and forms stay
readable, and that cap was why a huge screen still showed two cards per
row. On screens 1500px and wider, the dashboard, Dispatch, Models and Match
views may now use up to 1760px; the job card and the text-heavy views keep
the reading width. Four U1s sit in one row.

### 2.34 - timelapses from the chamber camera

The timelapse module captures frames from the chamber camera itself
instead of waiting on the firmware's own timelapse file.

## New in 2.33 - sort the shelf

A sort box on the Models tab, next to the filter: Designer A-Z (the order
it always had), Name A-Z, Newest first, Oldest first, Most printed, and
Random. The choice is remembered in the browser. Newest and oldest go by
the file's own date, which for a download is the day it landed. Random
deals one shuffle and keeps it: Show more pages through the same order
without repeating a card, and a Shuffle button deals a new one.

Most printed is the one that took work, because nothing on the shelf has
been printed - what gets printed is the gcode sliced from it. The Hub asks
every printer for its own job history (Moonraker keeps it on the printer),
counts the completed jobs by file name, and matches them to the 3MFs two
ways. If the Hub watched Orca save the gcode, from the Open in Orca button,
it recorded which file it came from, and that link wins; it moves with a
Rename and goes with a Delete. Otherwise it goes by the name: a gcode
called `Penguin x20` is the Penguin; `donut_PLA_2h13m` (Orca's default
name) is the donut; a designer's name or a collection folder's name in
either is ignored; plurals and a qualifier in parentheses are forgiven
("Crystal Dragons (Small)" is the Crystal Dragon). What it will not do is
guess: a one-word name only matches exactly (Turtle is not Sea Turtle, and
"Assembly", Orca's name for an unnamed plate, is not every model whose
folder mentions assembly), and the foot of the list says how many
completed jobs found a file here and how many printers answered, so a
number you see is one you can trust and the rest is honestly unmatched.
Each card in that order says how many times. The printers' histories are
asked once every ten minutes, in parallel, and a printer that is off for
the night still counts what it printed from the last answer it gave.

### 2.30.2 - the phone, uncut

Since 2.29 the dashboard on a phone could be wider than the screen: the
printer cards ran off the right edge and nothing scrolled or pinched to
reach them. The price readout on the job card was one line that refused
to wrap, the main column is a grid item that grows to fit its widest
unbreakable thing, and the phone layout clips the overflow - so the page
was 700px wide on a 390px phone with the extra simply cut off. The readout
wraps now, and the column, the cards and every module inside it are
allowed to shrink below their content, so the next stray nowrap anyone
adds spills over its own line instead of resizing the page. Checked in a
390px frame: page 377px wide, every card inside it.

### 2.30.1 - the table as a file

An Export CSV button on the "What sells" table. Same rows, same order as
the screen, one line per priced file with every number the Hub worked out
(pieces, price, plate revenue, hours, dollars per printer hour and per gram,
filament cost, margin, the floor it was judged against, and when you saved
it). Opens straight into Excel or Sheets.

## New in 2.30 - tidy the shelf from the shelf

Three more buttons on every Models card, under Open in Orca and Settings.

**Rename** moves the file to where the convention says it lives:
`Designer\Name\Designer - Name.3mf`. The designer and name come from the
folders the file already sits in (a designer's download in
`3D Genie\donut keyring\Donut+man+painted.3mf` becomes
`3D Genie\donut keyring\3D Genie - donut keyring.3mf`), or from what you
typed under Attributes, which wins. It shows you the target and asks once;
it never renames over an existing file; the card, the designer rail and the
index follow without a rescan. A file that is already filed shows a ✓ and a
Rename button that has nothing to do.

**Attributes** is for the file the folders got wrong, or the loose one at the
root of the models folder with no designer at all: set the designer and the
name, Save, and the card offers to move it right then. The attributes live in
`models-attrs.json` beside the Hub and ride over the folder-derived values on
every list, so a file can be filed correctly before it is moved.

**Delete** is permanent, after one confirm on the card itself. A deliberate
call over a trash folder; the Hub only ever deletes a `.3mf` inside the models
folder, and the harness proves a path outside it is refused.

None of the three use a browser dialog - the confirm is a second click on the
same card - and all three hide on touch screens with the rest of the desktop
actions. A loose file named `Designer - Title.3mf` now reads its designer from
its name, so the rail lists it under the right person.

## New in 2.29 - what it actually sells for

The 2.28 line under a file says what a plate has to sell for. Now the box
beside it takes what a piece really sells for and answers as you type: what
the plate brings in, dollars per printer hour, dollars per gram of filament,
and the margin over filament - in red when it lands under your sell floor.
Save keeps one row per file (the last price wins), and the "table" link opens
every file you have priced, most dollars per printer hour first, with totals
at the bottom. Click a column to sort it the other ways, click a file name to
select it, × to drop a row. The ask was "so that I can look and see what is most
and least profitable." Rows live in margin.json beside the Hub, per install;
nothing is decided from them.

### 2.28.1 - easier on the eyes

Feedback after 2.28.0: "the UI is really dark and sometimes difficult to
read ... it just feels murky." Same industrial identity, same amber, same
layout; what changed is the spread. The three surfaces (page, panel, raised
panel) were within a few steps of black, so cards did not lift off the page;
borders sat one step above the panel, so edges dissolved; and most of the
information - the mono meta under every file, spool and card - was set in
the faintest gray at 9.5 to 11px. Now: the page and panels are pulled apart,
borders are two steps up, every text level is brighter (the faint level is
5.9:1 on a panel, the dim level 9.3:1), and there is a type floor: mono meta
at 11.5px, small text at 12.5 to 13px, file names at 14px, nothing under
10.5px anywhere. The primary meta line moved from faint to dim; faint is now
only for hints and footers. Library rows have a resting edge, chips and
swatches a visible outline. All of it lives in gold.css (the override layer),
so the inline styles and every module are untouched.

## New in 2.28 - slicer settings from the file, and what a plate is worth

**✦ Settings on every Models card.** The 2.25 pre-flight checked a gcode
after it was sliced. This is the step before: pick a 3MF on the Models tab,
pick the printer it would go to, and Claude suggests the slicer settings to
set in Orca before you slice - a table of setting, value to use, what the
designer's profile had, and why. What makes the answer specific to the file
rather than boilerplate is what the Hub sends with it: the plate render the
designer saved inside the 3MF (as a picture), numbers the Hub measures from
the meshes themselves (plate size, how tall the tallest part is against its
base, what share of the surface overhangs past Orca's 30 degree default,
undersides that float, how much of the footprint touches the bed, painted
faces, solid volume), the designer's own project settings, and what is
loaded in the printer you picked. It also maps the project's colors to your
loaded heads when it can, and lists what to watch. Same key as the
pre-flight, same rule that nothing is sent until you press the button, same
cache (the same file for the same loadout is free the second time). A
suggestion costs a few cents because the model thinks before it answers.
A "what was sent" link under every answer shows the text brief.

- Measuring a painted mini (200,000 triangles, 16 MB of mesh XML inside the
  zip) takes about 400 ms and yields to the event loop as it goes, so the
  farm keeps polling. Multi-plate projects are measured for plate 1, the one
  the render shows. Files are read by byte range through the same
  two-at-a-time gate as the thumbnails.

**Worth printing?** One line under the selected file: what its filament
costs, the least it has to sell for (per piece when the file name carries
the plate count, like `Penguin x20.gcode`), and what that comes to per
printer hour. Grams and hours come from the file, the count from its name,
so there is no price to type. The two rates behind it (sell floor per gram,
filament cost per gram) are in Settings; the defaults are the rule of thumb
this was built for (under $0.02/g in, at least $0.12/g out). Nothing is
decided from it - Dispatch does not consult it - it is the number to look at
before you queue a plate.

**Fixed: the 2.25 AI pre-flight button did nothing.** It read the selected
file as `window.SELECTED`, and a top-level `let` in app.js is not a window
property, so the click returned before opening the panel. The core now
exposes the selected file, its map, the fleet and the chosen mapping as
read-only window getters. Found while wiring the Models button to the same
state; a harness check now guards it, and both buttons were clicked on a
live Hub before this shipped.

- Also: the pre-flight's gcode reads are async now (the last sync share read
  in a request handler), and its answer budget is large enough for the model
  to think first - the first live 3MF call came back as an empty thinking
  block at the old limit.

### 2.27.1 - the Models tab on a slow share

- **Previews by byte ranges.** The first cut read each whole project file
  (typically 5 to 25 MB) to pull out a 7 KB plate preview, so a screen of
  sixty cards was over a gigabyte off the share. A zip keeps its directory at
  the end, so the Hub now reads the last 64 KB, then just the one preview
  entry - about 100 KB per file - and opens at most two files at a time.
  Same for the color and object info under each card.
- **The index lives on disk.** The last good scan is served the moment the
  Hub starts and refreshed in the background; a share that is slow or off for
  a minute no longer empties the tab, it shows the last scan with a note.
  The Rescan button still walks the folder now.
- **The Folder panel cannot wipe the folder.** It drew blank fields while the
  list was still loading, and a Save pressed on the blanks cleared the
  setting (2026-09-22, and the list went with it). The fields now fill from
  the server, and a blank Save keeps what was set.
- **The last two synchronous share reads are gone.** The Resources rollup
  (and the Dispatch badge that shares it) parsed unknown files on the request;
  now the files a rollup needs are read off the event loop first, one at a
  time, and the rollup only ever hits the cache. The 2026-09-14 rule in
  MISTAKES.md is met.

### 2.27 - timelapse uploads

Each U1 renders its own finished timelapse in firmware; the Hub listens for
a print finishing, takes the file the printer already made, and hands it to
an online storefront (commit 9d3e5fe).

### 2.26.2 - a slow share no longer freezes the whole Hub

Tonight a 198 MB gcode landed in the gcode folder on a network share while the share was having a slow
few minutes, and for about a minute every request from every device took
45 to 64 seconds, phone included ("server has no version"). The cause was
three synchronous reads against the share on the paths a new file goes
through: the 3 MB tail read behind the job card (/api/map), the same read
behind the Match palettes and the print-time color check, and the 2 MB
head-and-tail hash behind filament memory. A synchronous read holds the
whole process while the share dawdles. All three now read asynchronously,
and the palettes are warmed in the background after every library walk so
the callers that cannot wait (Dispatch's file info) find them already
cached.

### 2.26.1 - every painted color on the card

The color chips under each model showed only the filaments its objects were
assigned to, which for a painted model (most designer 3MFs) is one chip on a
three-color sheep. The card now shows every filament the project defines,
which on real files is exactly the set it paints with; only a project that
carries a whole 16-slot palette falls back to the objects' extruders.

## New in 2.26 - the shelf behind the library

- **A Models tab for the 3MF files you have not sliced yet.** Point it at a
  folder organized the way designers ship things - `Designer\Model\file.3mf`,
  which is also how a MyMiniFactory archive lands on disk - and the tab lists
  every project file with the plate render the designer saved inside it, the
  filament colors the project is painted with (a four-color dragon shows four
  chips before you open anything), the objects on the plate, and which printer
  it was set up for. Designers down the left with counts, the same wildcard
  filter as the library, paged so a 30,000-file archive does not choke the
  browser, folders starting with `_` skipped so a downloader's staging area
  stays out of the list.
- **Open in Orca, then the Hub watches for the gcode.** One button launches
  Snapmaker Orca on the Hub computer with that file on the plate. Slice it,
  save into the library folder, and a strip at the top of the tab names the
  new file with *Select in library* and *Send to Dispatch*. Nothing on this
  tab prints or slices by itself; Orca does the slicing, in front of you.
- **Desktop only, on purpose.** The tab hides itself on a phone (narrow
  screen or touch pointer). Its one action opens a program on a computer you
  are not sitting at, so on a phone it would only be a button that does
  something somewhere else. Harness: 726 checks.

## New in 2.25 - a second pair of eyes before you press print

- **AI pre-flight, with your own key.** A thread on r/SnapmakerU1 had people
  uploading their 3MF to ChatGPT before every print to sanity-check the slicer
  settings. The Hub can do the useful half of that from the job card: press
  **✦ AI pre-flight**, pick the printer you are about to send to, and Claude
  reads the slicer settings Orca wrote into the gcode (layer height, speeds,
  temperatures, fan, supports, prime tower, retraction, plate type), the
  filaments the file was sliced for, what is on the plate, and - the part a
  chatbot never has - what is actually loaded in that printer's heads, with
  each roll's recommended temperatures. You get GO, CHECK or STOP, one
  sentence, and the reasons, most important first. It cannot see the model's
  geometry and says so when something depends on it.
- **Nothing is sent until you press the button**, and never the gcode
  itself: a text brief of a few thousand characters, which you can read for
  any file from Settings before you decide to trust the feature with a key.
  The key (Anthropic, from platform.claude.com) goes in Settings → AI
  pre-flight, lives in config.json on the Hub computer, is never shown again,
  and is removed with one button. A review costs about a cent on Claude Sonnet
  5, half that on Haiku; the same file against the same loadout is answered
  from a local cache for free, and Settings keeps a running total of what has
  been spent. Anthropic only for now; a second provider is one more request
  shape if people ask.
- **Fixed: Save in Settings no longer wipes module settings.** The printer
  list's Save rebuilt config.json from the fields on that form and dropped
  everything else at the top level - the ntfy topic, the Spoolman address,
  the update-check settings, and now the API key. Found while wiring the
  advisor; every module slice is carried through now, with a harness check
  that saves the printer list and reads the others back. Harness: 696 checks.

## New in 2.24 - the phone knows, the shelf keeps count

- **Import your rolls from Spoolman.** If you already keep inventory in
  [Spoolman](https://github.com/Donkie/Spoolman), a card at the bottom of the
  Spools tab takes its address, tests it, and pulls every roll in: brand,
  material, color name and hex (two- and three-color silks and gradients come
  across too), nozzle and bed temperatures, and the remaining grams, roll
  weight, price and shelf location. One way only: the Hub reads Spoolman and
  never writes to it. Import again whenever you like; the same roll updates
  rather than duplicating, a roll loaded in a printer stays loaded, and a roll
  you archive or delete in Spoolman goes inactive here rather than vanishing.
  A roll with no color set in Spoolman is skipped and named, because the Hub
  keys everything on color. Asked for on Reddit; Spoolman is where a lot of
  Klipper farms already keep this.
- **Push notifications to your phone.** Settings has a *Phone notifications*
  block that talks to [ntfy](https://ntfy.sh) - free app, no account, or your
  own server. The Hub posts when a print finishes (with how long it took), when
  a printer pauses (with the firmware's reason, the same one the card shows
  since 2.23: "detect filament tangled!"), on an error, and when a printer stops
  answering for a minute and a half. Started, cancelled and back-online are
  there too, off by default. Pick which ones you want, send a test, and turn
  the whole thing off with one box - off means no request is made at all.
  Nothing about your Hub goes anywhere but your topic.
- **Rolls count down by themselves.** When a print finishes, the grams each
  head used (from the gcode, per slot) come off the roll recorded in that head.
  A new *Filament used by finished prints* card on the Spools tab lists every
  deduction with the grams, the cost at that roll's price, and an Undo. Only
  rolls with a recorded remaining weight are touched - a roll nobody weighed
  does not get an invented number that goes negative - a roll that reaches zero
  is marked EMPTY rather than hidden, and a cancelled print deducts nothing. One
  checkbox on the card turns it off.
- **Cost per print**, as a by-product of the above: each finished print shows
  what its filament cost at the price you paid for the rolls it used, with a +
  when one of the rolls had no price.
- **Wildcards in the library filter.** `baby*` is every file starting with
  baby, `*x20*` every file containing x20, `?` matches one character, two words
  must both match, and `-test` leaves files out. Plain text still works exactly
  as before.
- **The QR scan button explains itself.** On plain http over the LAN, browsers
  refuse to hand out the camera, and the Spools tab used to simply not show the
  button - which read as "QR doesn't work on my phone". Now it shows, greyed,
  and says why: open the Hub over its tunnel address or on the Hub computer as
  localhost, and it works.
- Under the hood: the Hub now computes fleet *edges* once (a print finishing,
  pausing, erroring; a printer going unreachable or coming back) and publishes
  them to every module - notifications and the automatic deduction are the
  first two riders, and `GET /api/fleet-events` lists the last fifty for anyone
  curious. Harness: 653 checks.

### 2.23.2 - a Dispatch job whose file is gone

If a file was deleted from the library after a Dispatch job was queued for it,
pressing *next* on a printer walked you through the filament dialog and then
opened an empty dashboard with no explanation. Now the job row says *file
missing*, the *next* tap tells you the file is no longer in the library and
what to do about it, and the library refuses to delete a file an open Dispatch
job still needs, the same way it has always refused for the print queue.

### 2.23.1 - more colors than heads

A five-color file on a four-head printer is a real workflow: you put a pause in
the gcode (M600, or Orca's PAUSE) and swap the roll on one head when the
printer stops. The Hub refused it, because two different colors on one head is
normally a mistake that prints wrong. Now, when the file carries a pause, the
Hub explains the swap and asks you to confirm instead of refusing; without a
pause it still refuses, and the message tells you that adding one is the way
through. Raised as GitHub issue #3. Also the first release cut from the single
install on the development machine - the staging copy that let rfid.js ship
stale for five releases is gone.

## New in 2.23 - the speed release

- **The dashboard and Dispatch load in well under a second, from your phone,
  on a big farm.** On the nine-printer, few-hundred-file farm this is built on,
  each took seven to ten seconds over cellular. Three things were to blame, and
  all three were the Hub reading the gcode share on every request: the library
  list walked every file (5.8 s on a network share, and it blocked everything
  else while it did), the on-board file listing waited on the slowest printer
  (5 to 9 s), and every thumbnail was extracted from its gcode file on the spot,
  one at a time, with the rest of the Hub queued behind it. Now the library and
  the printer listings are snapshots kept warm in the background and refreshed
  when something actually changes, thumbnails are extracted once into a small
  on-disk cache and never re-read, and a page asks for its images only when
  they scroll into view. The page's own script, stylesheet and tab modules are
  cached by the phone between releases instead of being re-downloaded on every
  visit. Measured on the same farm: first load 3.8 s to 1.6 s over the LAN and
  "pretty much non-existent" over the tunnel, in the author's words.

- **A paused print says why.** Snapmaker's firmware reports the reason it
  paused - tangle detected, filament run-out, and so on - in a place the Hub
  was not looking, so the card said *paused* and nothing else and you had to
  walk to the machine. The card now shows the firmware's own words under the
  filename ("Paused: detect filament tangled! (extruder 0) · code 38"), the way
  it already did for errors. A pause you pressed yourself stays quiet.

- **The Dispatch tab's red badge is a spool, not a deadline.** It counts the
  colors your scheduled prints are short of filament for, and it links to
  Resources, but on a scheduling tab "33 short" read as "33 behind schedule".
  It now shows a spool glyph and the number, and the hover text says what it
  means. It only counts a color as short when a matched spool has a known
  weight below what is needed, or when *assume empty when unset* is on.

- **Under the hood: one 2,500-line server file is now thirteen small ones,**
  one per concern, loaded in a fixed order through a shared object. Nothing
  changes in how the Hub behaves; it is the reason the slow spots above were
  found, and it is what makes the code readable for anyone who wants to
  contribute. The split was done mechanically and the full test harness (549
  checks, booting real instances against mock printers) passes unchanged before
  and after.

- **Fixed: editing a bound spool failed with "not found" in every downloaded
  build since 2.12.** The Spools tab has offered an edit form since 2.12 (fix a
  brand, a color, temperatures, without forgetting and rescanning the tag), but
  the server route behind it only ever existed on the development machine: the
  file that carries it was missing from the list that stages code for release,
  so 2.12 through 2.22.2 shipped the button without the endpoint. The author's
  own farm runs from the development copy, which is why it went unnoticed. The
  staging list now covers every file the repo tracks, and a check reports any
  file that differs between the two before a release is cut.

- **Spelling is American throughout** (color, not colour). The two Orca gcode
  keys `filament_colour` and `extruder_colour` keep their names because they
  are the file format's, not ours.

### 2.21 and 2.22, folded in

2.21 opened each printer's own Klipper page in one click from the card (direct
on your network, proxied page-only over the tunnel), moved the affiliate
disclosure to a footnote, and version-stamped every asset URL so a phone's
cache can never serve last release's tab. 2.22 gave Dispatch a **fluid or
locked** schedule (lock the plan you like; unlock and it slides forward on its
own), a **1 to 5 priority** on every job where deadlines still win and priority
breaks ties, and a highlight on lanes that are printing right now. 2.22.1 and
2.22.2 made loading a spool tell the printer the **material** as well as the
color, using the exact command the touchscreen itself sends (the first attempt
raised a *System Anomaly* on the screen; the second was captured from the
machine and verified on it).

## New in 2.20 â€” the maintenance release

- **Push a job back one place when two want the same spool.** Three jobs all
  needing the one green roll get planned to start together â€” the Hub has always
  spotted that and flagged it, but the only answer it offered was to move a job
  to another machine. Now the job sheet has **push back one**: the job goes
  behind the next one in the plan, that one runs instead, and the spool clash
  resolves itself. Press it again to move back another place. It stores *which
  job to wait for*, not a time, so it stays true when everything upstream
  shifts â€” and if the job it was waiting on is finished or deleted, the wait is
  released automatically.

- **Take a printer out of service without unplugging it.** A machine you're
  rebuilding is not the same thing as a machine that stopped answering, and
  until now the Hub had no way to tell them apart â€” your only option was to pull
  the power, which reads as a fault. Now there's a **take down** button on every
  lane in the Dispatch guide. The moment you press it, everything queued for
  that machine redistributes across the rest; press it again and the queue
  spreads back to include it. A print already on the bed keeps running and stays
  on the timeline, marked *finishing, then down* â€” nothing new is handed to it,
  and neither the background executor nor **claim running prints** will attach
  work to it while it's out.

- **The Hub tells you when there's a new version.** One request for one small
  JSON file, at most once a day, sending no version and no identifier â€” it's a
  plain fetch of a public file, and the panel says so. One checkbox turns it
  off, and off means no request is made at all. On a LAN with no route out the
  check simply fails and nothing is shown; offline is the expected case here,
  not an error.

- **Fixed: the Resource Monitor was inventing spools.** It read the local
  *colour library* â€” the palette you search when binding an RFID tag â€” as if it
  were a shelf of physical rolls, and handed each entry a default 1 kg of
  filament that does not exist. Seven phantom spools on a nine-printer farm,
  polluting colour matching and the map-to-spool dropdown, and quietly making
  "what do I need to buy" more optimistic than the truth. If your shortfall
  numbers change after this update, this is why, and the new ones are right.

- **Fixed: the filament-memory bar ignored your printer type.** It referenced
  two CSS variables that were never defined anywhere, so it stayed U1 amber
  while the rest of the UI re-accented around whichever fleet you'd switched to.

- **Buy links, and an honest word about them.** On both the Resources tab and
  the Spools tab, a roll with a purchase URL gets a **Buy** link and one without
  gets **Search**, which searches Amazon for that spool's brand, material and
  colour. Links this project generates carry an
  Amazon associate tag, disclosed in a line on the Resources tab with the off
  switch in the same sentence. It is never applied to a non-Amazon supplier link
  you typed in yourself. The button says *Search* and not *Buy* for a reason:
  the Hub has not checked that the filament is in stock, and will not pretend it
  has.

- **The whole UI is keyboard-reachable.** The Dispatch timeline, the Match file
  expanders and the source-filter chips were all click-only â€” the filters were
  literally `display:none` checkboxes, out of the tab order entirely. All three
  now take focus, show a ring, and respond to Enter and Space.

- **Orphaned inventory can be cleared.** The warning has named the stranded
  grams and price since 2.16 without offering anything to do about it; there's
  now a button. It refuses to touch inventory for a spool still on the shelf.

- **`U1HUB_DIR`** puts config and state in a directory of your choosing instead
  of next to the install â€” useful for containers and NAS boxes that want the
  install read-only, and for running a second Hub against the same code without
  the two fighting over one `dispatch.json`.

### 2.17, 2.18 and 2.19, folded in

2.17 was a design pass: a radius scale, tabular figures on the live readouts so
temperatures stop nudging their rows sideways as they tick, and focus rings for
everything added since the last one. 2.18 added the update notifier above. Both
are in this release; neither was published on its own.

---

## New in 2.16 â€” the resources release

- **Know what to buy before you run out.** The new **Resources** tab reads the
  G-code for every job Dispatch has scheduled, adds up the filament by material
  and colour, compares it to what's on your shelf, and tells you what to order.
  It parses the real numbers out of each file â€” grams, length, the slicer's own
  cost line â€” never an estimate from layer counts.

![Resources â€” filament needed for the whole schedule, matched to your spools, shortfall first](resources.png)

- **It reads 220 sliced files without reading 30 GB.** Each file is touched at
  the head and tail only (64 KB + 512 KB, where the slicer actually writes its
  totals) and cached on `(path, mtime, size)`, so a re-slice invalidates itself
  and nothing else. A cold pass over the whole library is ~2 s; a warm one is
  ~0.3 s.
- **It never invents a number.** A spool with no remaining-grams set shows a
  blank, not a zero â€” an invented shortfall is worse than an honest gap. A spool
  with no price shows its roll count and no money, and is left out of the total
  with a note saying how many rows were excluded. A job whose G-code can't be
  read is reported as **unresolved**, with its quantity, rather than quietly
  dropped from the maths.
- **Colour matching you can argue with.** Slicer hexes are matched to your
  spools by CIEDE2000 in Lab space, using each spool's colorimeter-measured
  values where the swatch library has them. Exact hex wins, an explicit mapping
  beats everything, and anything past a Î”E ceiling is left **unassigned** rather
  than guessed at â€” because "I don't know" beats a wrong shopping list. Map a
  colour to a spool once and it sticks; if that spool is later forgotten the row
  says **orphaned** and names what went missing, instead of pretending it was
  never mapped.
- **Track grams, price and a buy link per spool** â€” editable inline on both the
  Spools tab and the Resources table, wherever you happen to be standing.

![Spools â€” grams left, price per roll and a buy link on every spool, editable in place](spools-inventory.png)

- **Give a disposable roll an identity with no tag at all.** **ï¼‹ New roll**
  describes the filament, mints a spool ID, and prints its **QR label** â€” the
  label *is* the tag. Scanning it later opens the same card an RFID spool would.
- **"3 colours short" on the Dispatch tab**, linking straight to the rows that
  need attention. The badge and the table run the identical server-side
  computation, so they cannot disagree.
- **Click a printer's name to open its own Klipper UI.** Straight from the card
  on the dashboard, in a new tab. (Same-network only â€” the printer's address
  isn't reachable through the remote tunnel.)

![Click a printer's name on its card to jump to that machine's own Klipper interface](printer-link.png)

- **Spool Match shows the top 5 first.** A printer with four common colours
  loaded matches most of the library â€” a 200-row wall isn't an answer to "what
  can I print right now". The best matches by coverage come first, with
  **Show all** underneath.
- **Fixed: Dispatch edits could be lost on a network share.** The scheduler
  saved by writing a temp file and renaming it over the real one â€” correct on a
  local disk, silently refused by SMB. Removals looked fine in the UI and came
  back on the next reload. The save now falls back to a direct write where the
  filesystem rejects the swap, and says so in the log rather than failing quietly.

---

## New in 2.11 â€” the scheduler & Lite release

- **The Hub now plans your printing day.** Drop jobs into **Dispatch** and it schedules
  them across the whole farm: a timeline lane for **every** printer â€” idle machines
  included, because an invisible idle printer is exactly the problem a scheduler
  exists to surface. Tap any block for the full story (times, runtime, deadline,
  colors, mounts, a Move dropdown), drag jobs between machines, set per-job
  quantities with steppers, or tap **ðŸ“‹ Send to Dispatch** next to any file â€” the
  phone path, since touchscreens never fire drag events.

![Dispatch â€” every printer gets a timeline lane, planned jobs and idle machines alike](dispatch.png)

- **It knows when you're actually home.** Set attended hours as your **real week** â€”
  multiple blocks per day ("home 8â€“11, out, back 5â€“10") and one-off overrides for
  *this week only*. Attended hours gate when a job may **start**; prints run
  unattended, because that's just printing. The planner models the real consequence
  instead: a job ending at 3am blocks that machine until your next window, and the
  Hub reports that idle time honestly (**ðŸ’¤**) rather than pretending it away. Want
  to catch every removal? A strict finish policy flips the rule â€” and under it, a
  job too long for any window is honestly **unplannable**, never given a fake slot.

![Attended hours â€” your week as it actually is, multiple blocks per day](attended-hours.png)

- **Plans that survive contact with reality.** Dispatch **adopts** prints the farm is
  already running (**â¤“**, and automatically in the background) so it stops planning
  duplicates of work in flight; **â›“ release** detaches a wrong claim and re-adopts
  against what the printers actually report. A paused print keeps its machine and
  its filament, so it counts as occupied. And jobs stay **pinned** to their assigned
  printer across replans â€” starting the next job no longer reshuffles the fleet.

![A tapped block â€” full details, idle wait, and a spool clash called out in a full sentence](dispatch-detail.png)

- **One roll per color, honestly handled.** The Hub doesn't track inventory, so it
  assumes what's true on most shelves: one spool per distinct color. Two overlapping
  jobs that need the same filament get a visible **âš ** naming the color, the other
  printer, the file, and until when â€” never a silent reshuffle.

- **Print a folder of plates as one job.** Multi-plate **bundles** share a single
  deadline, are created atomically (a missing file refuses the whole bundle), and the
  scheduler tightens the plan to hit it.

- **You still press the button.** Auto-start is **refused by design** â€” a bed nobody
  cleared is a bed nobody printed on. "Bed cleared â†’ start next" jumps to that
  printer's card, where the same tool-mapping confirmation you already trust (with
  2.10's duplicate-color rules) starts the job. Dispatch never grows its own way to
  start a machine.

- **Hub Lite â€” for the single-color farm.** Every release now ships a second **Lite**
  binary for every platform with spool matching, the mixer, and beta printer types
  switched off â€” just files, fleet, queue, and Dispatch. On the full build, toggle
  any module yourself in **Settings â†’ Features** (applies on restart, and the panel
  says so). A disabled feature disappears **entirely** â€” nav tab, pages, and APIs â€”
  not a dead button.

![Settings â†’ Features â€” whole modules on or off, with an honest restart note](features-panel.png)

- **A fresh look.** A new typeface (Outfit, self-hosted â€” the Hub still renders
  identically on a LAN with no internet), real depth and elevation on every panel,
  motion on every button and tab, accent-glow focus rings, and themed scrollbars.
  The whole treatment follows each printer type's accent color at runtime, so your
  beta types stay *theirs*. One stylesheet, loaded last â€” the dashboard you know,
  sharpened.

- **Also:** long filament names now shrink-to-fit on printed labels ("PLA
  Translucent" prints whole), busy fleets paint smoother (server-side event
  debounce), and the automated harness grew to **236 checks** â€” including a mock
  printer that drops color writes the way a flaky machine would, to prove the Hub
  never claims a write it didn't read back.

---


## New in 2.10 â€” the labels & replay release

- **Print spool labels from your phone. No app.** Open the Labels page on **Android
  Chrome**, tap **ðŸ”µ Connect M110**, pick your **Phomemo M110/M110S**, and tap **ðŸ–¨
  Print** on any spool label â€” it prints over **Bluetooth, straight from the
  browser**. Labels carry the spool's QR code, color name, brand, material, and
  temps; scan one later with any camera and the spool's full identity comes back.
  Every device has a path to paper:
  - **Android:** direct Web Bluetooth printing (same envelope as the Hub's NFC
    scanning â€” Android Chrome over HTTPS).
  - **iPhone & everything else:** **ðŸ“¤** hands a print-ready 40Ã—30 label image to the
    share sheet â€” pick the Phomemo app and it prints. The image is pre-thresholded to
    pure black & white so QR codes stay crisp instead of getting dithered to mush.
  - **Desktop:** the **M110 40Ã—30** format lays each label out as its own
    40Ã—30 mm page for any driver, and **ðŸ“¥** downloads the label image.

  The print protocol was verified on real hardware and cross-checked byte-for-byte
  against **[transcriptionstream/phomymo](https://github.com/transcriptionstream/phomymo)**
  (MIT) â€” if you want a full label *designer* rather than spool labels, go star it.

- **The Hub remembers what every file printed with.** On job completion it records
  which physical spools were loaded â€” keyed by file **content**, so the memory
  survives renames and folder moves, and correctly resets when you re-slice. Pick
  that file again and the Hub offers last time's filaments back.

- **Loadout replay that tells the truth.** Replaying a past loadout is now
  **spool-first**: for each spool the print used, pick which tray it's sitting in
  *today* â€” the Hub preselects intelligently (its own records of where that spool is
  loaded, then a tray already showing that color, then the historical slot **only if
  that tray actually has filament**), empty trays can't be selected, and the
  historical slot is just a "was T3" hint. Apply is verified against the machine:
  colors are written through the same checked path as a manual change, and the final
  count comes from **re-reading the printer** â€” a tray only counts if the machine
  *now* reports filament in the remembered color. You'll see
  "2/3 applied â€” T3 has no filament loaded" instead of a hopeful âœ“.

- **Two tools, one color, one head â€” now allowed.** Recolored two tools to the same
  color in Orca (it can't merge extruders)? The Hub used to refuse mapping both to
  one toolhead. It now **allows a shared head when every tool mapped to it has the
  identical palette color**, still refuses when the colors differ (naming the exact
  colors in conflict), and tells the printer about the shared head exactly once.
  Default mappings got smarter too: a color with no free head reuses a head already
  holding that identical color.

- **Idle dashboard tabs no longer eat a CPU core.** The live fleet stream pushes
  every ~300 ms during active prints, and the page was rebuilding every card on every
  push â€” Chrome's "Page Unresponsive" on a background tab traced straight to it.
  Renders now coalesce to once a second with a trailing render, so the newest
  snapshot always paints and your laptop fan stays quiet.

- **PWA install works over Cloudflare Access again** (the manifest is now fetched
  with credentials), and the automated harness grew to **144 checks** â€” including a
  regression guard for the exact Bluetooth bug that ate the first label, and a mock
  printer that refuses color writes the way real firmware does, to prove the Hub
  never claims success it didn't read back.

---

## New in 2.9 â€” the spools & beta-fleet release

- **A spool registry you scan with your phone.** Stick an **NTAG RFID sticker** on a
  spool (or use the RFID tag many spools already ship with â€” the Hub reads the tag's
  **serial number only**, nothing proprietary is decoded) and scan it with **Android
  Chrome** over the Hub's HTTPS tunnel. An unknown tag asks **once** what's on the
  spool â€” search ~2,266 **colorimeter-measured swatches** from FilamentColors.xyz,
  sample the color already loaded on a head, or describe it yourself â€” then resolves
  **instantly forever after**. No phone NFC? **Print QR labels** from the Hub and scan
  those with any camera, iPhone included. One spool can carry **both** its vendor tag
  and a Hub sticker â€” attach the second tag to the same identity with a tap, no
  duplicates.

![The Spools tab â€” bound spools with brand, material, temps, tags, and where each one is loaded](spools.png)
![A new tag being bound â€” attach it to a spool you already have, search the swatch library, or describe it yourself](bind-panel.png)

- **Full identities, including the weird filaments.** The describe-it-yourself form
  takes manufacturer, **material type** (PLA/PETG/ASA/â€¦), **variant** (Matte, Silk,
  Glow, CFâ€¦), print temps â€” and real **multi-color support**: dual- and tri-color
  silks render as segmented swatches, gradients blend smoothly, everywhere the spool
  appears. (Multi-color spools are automatically excluded from mix recipes â€” their
  extruded color depends on position, so they'd poison a blend.)

- **Scan-to-load: the killer loop.** Tap a head's color swatch on any printer card and
  the picker now has **â€œðŸ“¶ Scan spool â†’ load here.â€** Hold the spool's tag to your
  phone: the Hub records **that spool is now in that slot** and pushes its measured
  color onto the head in one motion â€” Spool Match instantly treats it like an official
  RFID roll. Works the other direction too: scan a spool in the Spools tab and pick a
  printer + slot from its card. A brand-new tag scanned at a printer bounces to the
  bind panel and then **loads itself into the slot you started from**. Loadout state
  survives restarts; forgetting a spool unloads it everywhere.

![Scan-to-load â€” the head color picker with Scan spool, one tap from tag to loaded](scan-to-load.png)
![A scanned spool's card â€” load it into any printer and slot, head color set to match](spool-scan.png)

- **â€œWhat should I load?â€** The FS Mix Planner's inverse solve: drop a 3MF and the
  **base-set recommender** ranks 4-spool sets **from your bound-spool shelf** by
  worst-case Î”E across every color the print needs â€” so the recommendation names your
  actual physical rolls, not theoretical colors. An ideal-CMYW benchmark row shows how
  close your shelf gets to the ceiling.

![The recommender â€” ranked 4-spool sets from your own shelf, with per-target Î”E](recommender.png)

- **Orca-alignment for FS mixes.** The Hub's mix serialization is byte-exact against
  the FS fork both directions â€” and a real bug got fixed on the way: **pair-style mix
  definitions in sliced G-code were silently missing** from the FS preview. A
  reconciliation view shows the fork's decoded mixes next to the Hub's predictions,
  side by side.

- **Other printers, in beta.** Add a **printer type** in Settings (it gets its own
  folder, accent color, and switcher tab â€” U1 keeps its flat base folder), then add any
  Klipper/Moonraker machine into it. The Hub detects capabilities **per printer** â€”
  single-extruder machines get a clean single-head card, and a **class guard** refuses
  multi-color jobs dropped on machines that can't print them. Non-U1 types wear a
  **BETA** chip: they're fully harness-verified against mock printers, and real-hardware
  reports are how they graduate.

![Printer types in Settings â€” U1 grandfathered, new types in beta with their own folders and accents](types-beta.png)

- **Diagnostics bundle â€” beta reports that fix things.** âš™ Settings â†’ **Download
  diagnostics** produces one JSON: Hub version, printer types + **detected**
  capabilities, the recent in-memory Hub log, and the tail of each printer's
  `klippy.log`/`moonraker.log`. **IPs are replaced with aliases and tokens are
  scrubbed before the file is written**; auth and tunnel secrets are never read at
  all. Nothing is ever sent anywhere â€” you review the file and attach it to a [GitHub
  issue](https://github.com/dlgambill/u1hub/issues/new/choose) (there's a template that asks for it). The Hub still has **zero telemetry**.

![Download diagnostics â€” one sanitized JSON for bug reports, generated only when you ask](diagnostics.png)

- **A UI worth using on a phone.** Higher-contrast theme (panels lift off a darker
  chassis, brighter text, punchier status colors), a **sticky nav bar** so the view
  tabs are always one tap away, bottom-sheet modals, 44 px touch targets, and inputs
  sized so **iOS stops zooming the page** on every field. Two long-standing bugs died
  in the process: file-row actions were **unreachable on touchscreens** (they only
  appeared on hover), and taps sometimes needed two or three tries because the live
  fleet stream could **rebuild the page mid-tap** â€” re-renders now wait for your
  finger to lift, and identical updates don't redraw at all.

- **Docker fix.** The image now ships every module it needs (Issue #1) â€” `docker
  compose up -d` on a Pi or NAS works out of the box.

---

## New in 2.8 â€” the power & cameras release

- **Turn printers on and off from the Hub.** Put a printer behind a smart plug and its
  card gains a **power row** â€” an On/Off toggle, and on metered plugs the **live wattage**
  it's drawing right now, so you can tell a working machine from an idle one at a glance.
  **The Off button is hard-blocked while a printer is printing or paused:** the Hub checks
  live print state before it will cut power and refuses if it can't confirm the machine is
  idle â€” you can't kill a running job from the dashboard by accident. Power-*on* is always
  allowed, so you can wake an offline printer straight from its tile. Two plug types are
  supported: **Shelly** (metered, reports live watts) and a **generic URL** driver that
  fires any on/off HTTP endpoint â€” Tasmota, ESPHome, Home Assistant, or a DIY plug.
  Configure it per printer in `config.json`; the **dashboard only ever sees whether a
  printer has a plug and its live draw** â€” never the plug's address.

![Smart power control â€” live wattage on the card, with Off locked out while the printer runs](power.png)

- **Spool Match â€” "what can I print right now?"** A new **Spool Match** tab turns the usual
  question around: instead of picking a file and hunting for a machine with the right colors
  loaded, it reads **each printer's currently loaded colors** and shows you every library job
  those colors can already print. Files are ranked **best match first** â€” an **exact** badge
  when every color lines up, a percentage when it's partial â€” and a printer's row expands to
  the matching files with thumbnails and a one-tap **Print**. Color closeness is judged in
  perceptual (CIEDE2000) space, scored against a cached palette index of your whole library.

![Spool Match â€” every printer's loaded colors and how many library files they can print](spool-match.png)
![A printer expanded to its matching files, ranked best-first, each one tap from printing](spool-match-expanded.png)

- **Cameras, on demand.** Every printer card can open its **chamber camera** as a live
  view â€” but it no longer streams by default. Tap **Live view** to start the feed, **âœ•** to
  close it. That keeps cards clean and, when you're watching remotely over the tunnel, stops
  a wall of cameras from quietly eating your cellular data. The choice is remembered **per
  device**, so your phone can stay on-demand while the shop desktop runs always-on â€” flip
  **Auto-start on every card** in Settings to restore the old behavior on whichever device
  you're using.

![Chamber camera â€” tap Live view to open the feed on demand](cameras.png)
![The live chamber view, expanded on a printing card](camera-live.png)
![Per-device camera preference â€” Auto-start on every card, in Settings](camera-settings.png)

- **Know which official spools are loaded.** Snapmaker's RFID spools carry their identity on
  the tag, so official rolls now show a small **ðŸ”’ vendor Â· material** line under the color
  swatch, with the full profile in the tooltip. Third-party and blank heads are unchanged and
  stay color-only, so the extra detail appears only where the printer actually knows what's
  loaded. It's read from the same `print_task_config` the color swatch already uses, and it
  lays the groundwork for the spool registry and scan-to-apply work coming next.

![An official Snapmaker spool showing its vendor and material under the swatch](spool-identity.png)

---

## New in 2.7 â€” the remote & files release

- **Secure remote access, managed by the Hub.** Open âš™ Settings â†’ Remote access and
  the Hub does the rest: it downloads the official Cloudflare `cloudflared` binary,
  runs it, watches its status, and shows your public HTTPS URL â€” **no port
  forwarding, no router configuration, no exposed ports** (the tunnel dials *out*).
  Two modes:
  - **Quick tunnel** â€” zero accounts. One click gets a random
    `https://â€¦.trycloudflare.com` URL that lives as long as the Hub does. Perfect
    for checking on a long print from anywhere.
  - **Named tunnel** â€” bring a free Cloudflare account and a domain, and the Hub runs
    a tunnel with a **stable hostname** you can bookmark and install as an app.

  **Security is not optional here:** the Hub flat-out refuses to start a tunnel until
  the password gate is enabled. (Proxy and forward-auth modes are refused too â€” a
  tunnel points straight at the Hub and would bypass your reverse proxy's login.)
  Secure first, public second.

![Remote access â€” Hub-managed Cloudflare tunnel status in Settings](tunnel.png)
![The dashboard on a phone, over HTTPS, from anywhere](remote-phone.png)

- **App-like on your phone â€” no app store, nothing to download.** The Hub is a web
  dashboard, so your phone just opens it in a browser. Served over the tunnel's
  HTTPS, tapping **Add to Home Screen** now produces a true standalone install â€”
  full screen, own icon, no browser chrome.
- **One file explorer for the whole farm.** The file list now shows the Hub's library
  *and* every printer's onboard storage together. Badges on each row show exactly
  which machines hold a copy; files that exist only on a printer appear with a dashed
  edge and their own thumbnails (pulled from the printer's metadata). **Source filter
  pills** â€” Hub, U1, U2, â€¦ â€” let you scope the list to any machine with a tap, and
  they stack with the text filter.

![Unified file explorer â€” one list, badges for every copy, source filter pills](explorer.png)

- **Manage files where they live.** Hover a library row for **rename / delete**;
  tap any printer badge to manage **that machine's copy**. Renaming a library file
  carries its queue entries and print history along with it. The guards are strict
  and loud: the Hub **never touches a file that is actively printing**, never
  silently overwrites, honors the printer's own read-only flags, and won't delete a
  file that's still in the print queue â€” every refusal tells you exactly why.

![Per-copy file actions â€” rename, delete, and send from any printer badge](file-actions.png)

- **Copy files printer to printer.** Tap a badge â†’ **Send toâ€¦** â†’ pick a machine.
  The Hub streams the file from one printer straight to the other (a 400 MB file
  never touches RAM or your disk), shows live progress in place, then **re-reads the
  destination and verifies the byte count** before calling it done. If the name
  already exists on the target, the Hub refuses rather than overwrite â€” delete or
  rename the old copy first.

![Cross-printer transfer â€” done, size verified](transfer.png)

- Fixed along the way: G-code thumbnails are now served from the cached path they
  were always meant to use (a leftover duplicate route was shadowing it).

---

## New in 2.6 â€” the access & mixing release

- **Print queue.** The Hub now answers "what prints next?" for the whole farm. An
  **Up next** list sits above the file browser: tap **+ Add to queue** on any job to
  line it up, bump entries up or down with the arrows as priorities change, and
  remove them with a tap. When a machine frees up, the next job is one tap from printing â€” no scrolling
  a big folder trying to remember what you promised whom. The queue lives on the Hub,
  so it's shared by everyone: line up tomorrow's work from the couch tonight and it's
  waiting on the shop computer in the morning, and it **survives Hub restarts**
  (`queue.json`). Starting a queued job checks it off the list automatically.

![Print queue â€” the Up next list beside a selected job with Add to queue](queue.png)

- **FS Mix Planner** (ðŸŽ¨ in the top bar). Drop any multi-color 3MF â€” Bambu Studio and
  Orca-family projects both work â€” and the Hub extracts its palette, ranks colors by how
  many parts use them, and solves each one into the closest achievable blend of the
  filaments loaded on your printer. Every recipe comes with a Î”E quality grade, and
  colors that physically can't be mixed from your spools (true black, deep saturated
  tones) are **flagged as out of gamut instead of silently printing wrong** â€” the
  closest reachable match is shown so you know the tradeoff before wasting a print.
  Recipes are entered in your FS fork's Edit Mix dialog; the raw definition string is
  included for reference. The blend math was verified against the slicer's own Mix
  Effect preview.
- **Password protection.** The Hub now has an optional access gate: set a single shared
  password from âš™ Settings â†’ Manage access (or `/auth.html`) and every page and API
  call requires login, with sessions that last 30 days per device. Five wrong guesses
  locks the door for 15 minutes. Nothing changes until you opt in â€” existing installs
  stay open.
- **Reverse-proxy friendly.** Already running auth in front of the Hub? **Proxy mode**
  turns the built-in gate off on purpose, and **forward-auth mode** trusts the identity
  header your Authelia/Authentik setup injects â€” no double login.
- **Official spools handled honestly.** Snapmaker's RFID spools carry their color on
  the tag, and firmware refuses to override it â€” so the Hub no longer offers the color
  picker on official spools (hover the swatch to see why), and explains the lock in
  plain language instead of surfacing a firmware error.
- Quality of life: the browser tab finally has a favicon.

![FS Mix Planner â€” spool colors, 3MF palette extraction, and blend recipes](fs-mixer.png)

---

## New in 2.5 â€” the realtime release

- **Live dashboard.** The Hub now holds a websocket open to every printer and streams
  changes to your browser the moment they happen. Progress, ETA, layer counts, and
  state changes appear in well under a second. If a socket or the stream drops, the
  Hub falls back to classic polling automatically â€” it never gets worse, only faster.
- **Screen-matching progress and time remaining.** The Hub computes progress exactly
  the way the U1's touchscreen does (header-corrected byte progress), so the card and
  the screen finally agree â€” verified to within 1% and one minute on live prints.
- **Filament color control.** The Hub speaks the same firmware command the touchscreen
  uses (`SET_PRINT_FILAMENT_CONFIG`), then re-reads the printer to confirm the change
  landed before showing success. Guard rails match the touchscreen: idle printers and
  loaded slots only.
- **G-code thumbnails.** Snapmaker Orca embeds model previews in every sliced file;
  the Hub extracts them for the file browser and shows the active job's preview on
  each printing card.
- **Phone home-screen app.** Add the Hub to your phone's home screen for one-tap
  access. (As of 2.7, serving over the tunnel's HTTPS upgrades this to a full
  standalone install.)
- Quality of life: multi-color/gradient spool swatches (ready for RFID dual-color
  filament), "chamber" labeling, farm + per-printer statistics panels, active
  filename on cards, and a low-disk warning chip.

---

## Full Spectrum aware (since 2.0)

The U1's **Full Spectrum** workflow alternates a few physical filaments layer-by-layer to
produce many more apparent colors. The hub understands it:

- **Detects Full Spectrum files** from either fork family â€” ratdoux FullSpectrum and the
  Neotko feature pack â€” so it never mistakes a 16-color FS job for one that "needs more than
  the U1's 4 heads." (The Neotko build reports as stock Snapmaker Orca, so detection is by
  the file's config fingerprint, not the slicer name.)
- **Visualizes the mixed colors.** Select an FS job and the hub decodes its color recipes,
  showing every blended color with a preview swatch, the physical filaments it mixes, and the
  ratio â€” so you can see what your loaded filaments will actually produce. (The swatches are
  an on-screen approximation of the optical blend; the print is the final word.)

Plus, across every job: **last-printed date** for every file, **per-color filament
usage** (grams) on the selected job, cosmetic **T1â€“T4 head labels**, and a **scrolling
file list** that keeps the page tidy with big folders.

---

## Download (no Node.js needed)

> **There is no phone app to download.** The Hub runs on a computer (Windows, Mac,
> or Linux) that stays on; your phone opens it in a browser at that computer's
> address â€” and can pin it to the home screen for an app-like icon. The downloads
> below are for the **computer**, not your phone.

Grab the build for your OS from the **[Releases](../../releases)** page, put it in
its own folder, and run it â€” a browser opens to the dashboard.

- **Windows** (`U1-Print-Hub-Windows-x64.exe`): SmartScreen may warn "unknown publisher"
  (the app isn't code-signed). Click **More info -> Run anyway**.
- **macOS** (`U1-Print-Hub-macOS-AppleSilicon` / `-Intel`): right-click -> **Open**
  the first time to clear Gatekeeper, or run `xattr -dr com.apple.quarantine <file>` once.
  You may need to `chmod +x` it.
- **Linux** (`U1-Print-Hub-Linux-x64`): `chmod +x` then run it.

`config.json` and a `gcode/` folder are created next to the executable on first run.
Use **Settings** in the page to add your printers.

> **Already running on port 4545?** Only one copy can use the port. If a launch flashes
> and closes, something else (often a second copy) already has 4545 â€” close it first.

---

## Run with Docker (Raspberry Pi / NAS / homelab)

For always-on hosts, run the hub in a container. It serves the same dashboard.

```bash
git clone https://github.com/dlgambill/u1hub.git
cd u1hub
cp config.example.json config.json     # a writable config the hub persists to
mkdir -p gcode                          # point your slicer here, or mount your real folder
docker compose up -d
```

Then open `http://<this-host-ip>:4545`.

**About auto-discovery:** the "Discover on network" scan only works with **host
networking**, which `docker-compose.yml` enables by default (Linux hosts). On Docker
Desktop (macOS/Windows) host networking behaves differently â€” comment out
`network_mode: host`, uncomment the `ports:` block, and just **add printers by IP** in
Settings (that always works, container or not).

Edit the `volumes` in `docker-compose.yml` to point at your real Orca output folder.

---

## Run from source (developers)

### 1. Install

You need **Node.js 22 or newer** (the realtime layer uses Node's built-in WebSocket
client) â€” get the **LTS** build from https://nodejs.org and run the installer
(defaults are fine). Then:

1. Unzip this folder somewhere permanent, e.g. `C:\u1-print-hub`.
2. Start it:
   - **Windows:** double-click **`start-windows.bat`**
   - **Mac / Linux:** run **`./start-mac-linux.sh`** in a terminal

The first launch installs what it needs (takes a minute) and then opens
**http://localhost:4545** in your browser.

> **Use it from your phone:** find the IP of the computer running the hub and open
> `http://THAT-IP:4545` on your phone â€” e.g. `http://192.168.1.20:4545`. Then use your
> browser's **Add to Home Screen** for a one-tap app icon. Keep the hub running on a
> computer that stays on (or set the launcher to run at startup). Away from home,
> turn on **Remote access** (below) and use the tunnel URL instead.

### 2. First-time setup (all in the browser)

The **Settings** panel opens automatically the first time. Three steps:

1. **Add your printers.** Click **Discover on network** to scan your LAN and list any
   Snapmaker U1s it finds â€” click **Add** on each. (Or **Add manually** and type an IP.)
2. **Set your G-code folder.** Point it at the folder Snapmaker Orca saves sliced files to.
3. **Save.**

Reopen Settings anytime with the gear button.

### 3. Optional: remote access

1. **Set a password first** â€” âš™ Settings â†’ Manage access. The tunnel will not start
   without it, on purpose.
2. Open âš™ Settings â†’ **Remote access**, click **Download cloudflared** (one time),
   pick **Quick tunnel**, and hit **Start**. Your public HTTPS URL appears when the
   tunnel connects â€” open it from anywhere, log in, and you're on your dashboard.
3. Want a **permanent address**? Create a (free) Cloudflare account, add a domain,
   create a tunnel in the Zero Trust dashboard pointing at
   `http://localhost:4545`, and paste its token into **Named tunnel** mode. Your
   hostname now survives Hub restarts â€” bookmark it, install it, print from the beach.

### 4. Optional: smart plugs (power control)

Wire a printer's power through a smart plug and the Hub can switch it right from that
printer's card. Set it up in **âš™ Settings**: each printer row has a **Smart plug**
dropdown â€” pick **Shelly** (metered, shows live watts) or **Generic on/off URL**, fill in
the address, and **Save**. The Hub writes it into `config.json` for you; choose **None**
and save to remove it. Two types are supported:

- **Shelly** â€” a Shelly plug on your LAN. The card gets an On/Off toggle **and the live
  wattage** the printer is drawing. Give it the plug's IP:

  ```json
  { "name": "U1", "url": "http://192.168.1.50",
    "plug": { "type": "shelly", "ip": "192.168.1.60" } }
  ```

- **Generic URL** â€” anything that switches over HTTP (Tasmota, ESPHome, Home Assistant,
  a DIY relay). You supply the on and off URLs; no wattage, just control:

  ```json
  { "name": "U2", "url": "http://192.168.1.51",
    "plug": { "type": "url",
              "on":  "http://192.168.1.61/on",
              "off": "http://192.168.1.61/off" } }
  ```

Those blocks are what the Hub writes; you can also hand-edit `config.json` directly if you
prefer â€” the `plug` sits **alongside** each printer's existing `name`/`url` and doesn't
replace anything.

Give the plug a **static IP** â€” set it on the plug itself, or as a DHCP reservation â€” so
its address doesn't drift. The plug's IP lives in `config.json` on the machine running the
Hub; the **dashboard never sees it** (only Settings, behind your password, reads it back so
you can edit it).

**Safety:** the **Off** button is refused while that printer is printing or paused. The
Hub confirms the machine is idle before it will cut power, and fails safe (leaves it on)
if it can't tell. Powering **on** is always allowed, so you can wake an offline printer
from its tile.

---

## Using it

- **Pick a file** from the left to see the colors it needs. Files show a **thumbnail**
  and their **last-printed date** once they've run, and the selected job lists
  **per-color gram usage**. If it's a **Full Spectrum** job, a panel decodes and
  previews all its mixed colors and recipes.
- **The list is the whole farm.** Badges under a file show every machine that has a
  copy; dashed rows live only on a printer. The **source pills** under the sort menu
  scope the list â€” untick **Hub** to see only printer storage, or tick a single
  machine to audit exactly what's on it. The text filter stacks on top.
- **Manage any copy.** Hover a library row for **âœŽ rename** and **ðŸ—‘ delete** (rename
  keeps its queue spot and print history). Tap a **printer badge** to open that
  copy's actions: rename, delete, or **â†’ Send toâ€¦** another machine â€” with live
  progress and a size-verified finish. Every destructive action asks first and names
  exactly which copy it will touch; every refusal (file is printing, name exists,
  file is queued) says so in plain words.
- **Queue work with "Up next."** Tap **+ Add to queue** on a selected job to line it
  up. The queue sits above the file list; use the arrows to reprioritize and **âœ•** to
  remove. Starting a queued file (from any machine) clears it from the list â€” so the
  queue always shows what's actually left to run.
- **Each machine card** shows its four heads (**T1â€“T4**) with the colors currently loaded,
  plus status and bed temp â€” and, while printing, a **live progress bar, layer counter,
  screen-matching time remaining, and the job's thumbnail**. When a job is selected, you
  get a per-color **"Send each color from"** picker (defaulted to the best match) and
  **Upload** / **Print** buttons.
- **Tap a head's color swatch** on an idle machine to change that filament's recorded
  color: pick from the grid, type a hex code or CSS color name, or open the full
  picker. The Hub confirms the printer accepted the change before showing success.
- **Press Print** to send to that machine; a progress bar tracks the upload, then the
  print starts with your color mapping already applied.
- **While a machine is printing,** the card shows **Pause / Resume** and **Cancel**, plus
  a **Plate** button that opens a live map of the bed. Tap any object to **skip** it â€” the
  rest of the plate keeps printing. (Skipping is irreversible.) The map's bottom edge is
  the **front** of the bed.
- The **â–â–‚â–… button** on each card opens live temperature sparklines, lifetime totals,
  and the last ten jobs. **Farm stats** at the bottom aggregates the whole fleet.
- **Spools tab â€” give your filament identities.** Scanning needs **Android Chrome over
  HTTPS** (open the Hub via its tunnel URL â€” Web NFC won't run on plain `http://`).
  Scan a tag: unknown tags ask what's on the spool once; known tags show the identity
  card with **Load to printer**. No NFC? **Print QR labels** (ðŸ· on any spool row) and
  scan with any phone camera, iPhone included. Tag policy that works well: RFID
  stickers for the durable core spools, QR labels for everything else, nothing on
  truly disposable rolls â€” and when a spool dies, **re-bind** its tag to the
  replacement roll instead of re-sticking.
- **Loading filament?** Tap the head's swatch on the printer card â†’ **Scan spool â†’
  load here** â†’ touch the tag. Loadout recorded, head color set, done. The spool's row
  in the Spools tab shows **â–¸ where it lives** from then on.
- **Adding a non-U1 printer (beta):** âš™ Settings â†’ **Printer types** â†’ add a type
  (e.g. â€œSV06â€), then add the printer into it by IP (`http://<ip>:7125` for stock
  Moonraker â€” U1s use port 80, which Discover already knows). The card adapts to what
  the printer actually reports. If anything misbehaves, **Download diagnostics** and
  open a [GitHub issue](https://github.com/dlgambill/u1hub/issues/new/choose) with the file attached â€” that's how beta types get verified.

### Keep your printer IPs from changing

Open **Network inventory** at the bottom â€” it lists every machine's **MAC address**.
In your router, add a **DHCP reservation** binding each MAC to its current IP. After that,
addresses never move and you won't have to touch anything.

---

## Notes

- **Toolhead mapping** is set the same way Snapmaker Orca does it: the hub uploads the
  file, sends the `SET_PRINT_EXTRUDER_MAP` macros for your chosen head assignment, then
  starts the print. The dropdowns pick which physical head prints each color.
- **Per-head colors** are read from Moonraker's `print_task_config` object and written
  with the firmware's own `SET_PRINT_FILAMENT_CONFIG` command â€” the same one the
  touchscreen issues. The live plate map and skip feature use the standard Klipper
  `exclude_object` module.
- **File management and transfers** use Moonraker's standard file API (`upload`,
  `move`, `delete`) â€” verified against real U1 firmware before shipping. Transfers
  stream through the Hub with backpressure, so file size is limited by the printers'
  storage, not the Hub's memory.
- **Progress and time remaining** use the touchscreen's own formula: header-corrected
  byte progress from `virtual_sdcard` plus the slicer's estimated time, so the Hub and
  the machine's screen agree. Falls back to a self-correcting estimate when file
  metadata isn't available.
- **Realtime** uses one websocket per printer plus a server-sent-events stream to the
  browser; both fall back to plain HTTP polling automatically if anything is in the way.
- **Spool tags are serial numbers, nothing more.** The registry keys on a tag's freely
  readable UID â€” no vendor payloads are decoded, ever. Identities live in `spools.json`
  and loadout in `slots.json`, next to your config; QR labels encode an opaque
  `u1spool:<id>` pointer back to them.
- **Treat the hub like the printers it controls.** Turn on the password gate
  (âš™ Settings â†’ Manage access) if anyone you don't fully trust can reach your network.
  For access from outside, **use the built-in tunnel and nothing else** â€” it's HTTPS
  end to end and it requires the password gate before it will start. **Never forward a
  router port to the Hub**: on the LAN it still speaks plain HTTP, and a password sent
  over unencrypted HTTP is only as private as the network it crosses. The tunnel
  exists precisely so you never have to do that.

---

## Credits

- **[FilamentColors.xyz](https://filamentcolors.xyz)** (Â© Joe Kaufeld, MIT) â€” the
  bundled library of colorimeter-measured filament swatches that makes search-to-bind
  and honest Î”E math possible.
- **jsQR** (Apache-2.0) and **qrcode-generator** (MIT) â€” vendored for QR label
  scanning and generation, so the iPhone path works with no network dependency.
- **[transcriptionstream/phomymo](https://github.com/transcriptionstream/phomymo)** (MIT)
  and **[marioPercivaldi/phomemo](https://github.com/marioPercivaldi/phomemo)** (MIT) â€”
  the working references the M110 print protocol and Bluetooth transport were verified
  against. The subtle stuff (the media-type byte, the footer, copying BLE chunks into
  fresh buffers) came from their hard-won code.

## Found this useful?

**Buy me a beer** -> https://venmo.com/u/dgambill  (Venmo @dgambill). No pressure, all appreciated.

## License

MIT â€” see `LICENSE`. Free to use, change, and share.

---

## Diagnostic: capture how Orca sends the toolhead mapping

`capture-proxy.js` sits between Snapmaker Orca and ONE real printer, forwards
everything (so Orca works normally), and logs every request â€” so you can see the
exact call that carries the head mapping.

1. Find the IP of the machine running this (Windows: `ipconfig`; Mac/Linux: `ifconfig`).
2. Run, pointing at the printer you're testing:
   `node capture-proxy.js http://<printer-ip> 7125`
3. In Orca, edit that printer's connection host to `http://<this-machine-ip>:7125`
   (keep type = Klipper/Moonraker). Slice, set your toolhead mapping, hit Send.
4. Everything lands in `capture-<timestamp>.log` â€” the upload and any mapping call
   will be in there in plain text.
5. When done, point Orca's host back at the real printer IP.

---

## For maintainers: building & releasing

Single-file executables are built by [`@yao-pkg/pkg`](https://github.com/yao-pkg/pkg)
on **native runners** (each OS builds on its own runner â€” no cross-compiling). To cut a
release, bump the version in `package.json` and the `VERSION` constants in `server.js`
and `public/index.html`, then tag and push:

```
git tag v2.10.0
git push origin v2.10.0
```

`.github/workflows/release.yml` builds Linux, Windows, and Apple-Silicon macOS binaries
and publishes them to a GitHub Release. The Intel-Mac build is a **best-effort** job:
GitHub's free `macos-13` runners are often unavailable, so it must not block the release â€”
it attaches its binary afterward if/when a runner frees up. To build locally instead:
`npm install && npm run build` (output in `dist/`).

