# HA Housekeeper – User Guide

The detailed documentation of HA Housekeeper. For a short overview and the quick start, see the [README](../README.md). Deutsch: [Benutzerhandbuch](USER-GUIDE.de.md).

## Contents

- [What Housekeeper does](#what-housekeeper-does)
- [Installation](#installation)
- [Terms and numbers](#terms-and-numbers)
- [Features](#features)
  - [Overview and findings](#overview-and-findings)
  - [Inventory and diagnostics](#inventory-and-diagnostics)
  - [Automations and scripts](#automations-and-scripts)
  - [Tidying up and repairing](#tidying-up-and-repairing)
  - [Monitoring](#monitoring)
  - [Maintaining](#maintaining)
  - [Operation](#operation)
  - [Security and access](#security-and-access)
  - [Using the interface and settings](#using-the-interface-and-settings)
- [Dashboard cards](#dashboard-cards)
- [Safety model](#safety-model)
- [Usage](#usage)
- [Examples](#examples)
- [Troubleshooting](#troubleshooting)
- [Current limitations](#current-limitations)

## What Housekeeper does

| Task | Behavior |
| --- | --- |
| **Inventory** | Entities, devices, integrations, areas, floors, labels, and automations with search, filters, and sorting |
| **Diagnostics** | Distinguishes active, unavailable, unknown, disabled, and orphaned objects, each with a reason |
| **Observation time** | Stores since when Housekeeper has observed a classification |
| **Automation analysis** | Triggers, conditions, actions, blueprints, and missing references; likewise for scripts, scenes, dashboards, groups, and helpers |
| **Scan comparison** | New and resolved findings, status changes, new and removed objects since the last scan |
| **Cleanup hints** | Possible duplicates, unused automations, low batteries |
| **Sensors and hints** | Counters as sensors, aggregated repair hints, findings export as CSV/JSON and inventory export as CSV/Markdown/JSON |
| **Dashboard cards** | Six cards for your own dashboards: house health, batteries with a shopping list, home functions, paused integrations, after the update and an overview in tabs |
| **Dependencies** | Relationships between integration, device, entity, area, and automation with a confidence level |
| **Safety** | Administrators only; server-side protection modes, previews and explicit confirmation; backup, verification and undo where the action supports them |

## Installation

### Via HACS (recommended)

From Home Assistant 2026.11 HACS is built in as the **Marketplace**. The steps are the same there, and Housekeeper then says Marketplace where it now says HACS.

[![Open the HACS repository in My Home Assistant](https://my.home-assistant.io/badges/hacs_repository.svg)](https://my.home-assistant.io/redirect/hacs_repository/?owner=bertel2020&repository=HA-Housekeeper&category=integration)
[![Add HA Housekeeper to My Home Assistant](https://my.home-assistant.io/badges/config_flow_start.svg)](https://my.home-assistant.io/redirect/config_flow_start/?domain=ha_housekeeper)

1. Use the first button to open the Housekeeper repository in HACS.
2. Download **HA Housekeeper** and restart Home Assistant.
3. **Add the integration** (important): use the second button, or open
   **Settings → Devices & services → Add integration → HA Housekeeper** in
   Home Assistant and finish the dialog. Downloading in HACS alone is not enough;
   without this step no sidebar entry appears.
4. Then open **Housekeeper** in the sidebar while signed in as an administrator.

If the first button does not work, search for **HA Housekeeper** in HACS.

### Manual

Copy the `custom_components/ha_housekeeper` directory to
`/config/custom_components/ha_housekeeper` and restart Home Assistant. Then add
the integration as described above.

The resulting directory should look like this:

```text
config/
└── custom_components/
    └── ha_housekeeper/
        ├── __init__.py
        ├── manifest.json
        └── ...
```

### Removing Housekeeper

1. Open **Settings → Devices & services → HA Housekeeper**, choose the three dots
   and **Delete**. The sidebar entry, the sensors, the button and the repair hints
   go away with it.
2. In HACS, open **HA Housekeeper** and choose **Remove** (for a manual
   installation, delete `/config/custom_components/ha_housekeeper`), then
   restart Home Assistant.

What a plan changed stays as it is: disabled entities and devices stay
disabled, renamed ones keep their new name, and backups that Housekeeper made
before a plan stay in the backup list. Undo them before deleting the
integration if you want them back. The labels `housekeeper_ignore`,
`housekeeper_critical` and `housekeeper_keep` stay as well and can be deleted
under **Settings → Areas, labels & zones → Labels**. Housekeeper's own data
(files `ha_housekeeper.*` in `/config/.storage`) is kept, so a new installation
starts with your decisions and history; delete these files while Home
Assistant is stopped if you want to start from scratch.

## Terms and numbers

This section explains how Housekeeper thinks and counts. Once you know it, every number in the panel makes sense.

### From small to large

| Term | Meaning |
| --- | --- |
| **Object** | Anything Housekeeper checks: entity, device, integration, app, automation, script, scene. |
| **Finding** | A single discovery on an object, for example "entity is orphaned" or "automation refers to a missing entity". Every finding has an **impact**: **high**, **medium**, **low** or **info**. The impact says how much hangs off the object (automations, critical objects) and how long an outage lasts. |
| **Cause and follow-up** | When many objects fail for the same reason (an integration is not loaded, a device is down), Housekeeper folds them into one **cause**. The affected entities, automations and dashboards are its **follow-ups**. Follow-ups do not count extra. |
| **Status of a finding** | You decide how a finding is handled: **Intended** (with a reason), **Later** (with a deadline), **False alarm**. Housekeeper sets **New**, **In progress** (a plan is running or waiting) and **Done** by itself. Findings set to Intended, Later or False alarm do not count towards the state. |
| **Note** | A statement about an object, for example "offline on purpose", also with a time window. A note belongs to the object, not to a single finding. Objects with a note do not count as newly failed. |
| **Incident** | A temporal link: findings that began at the same time as an update or restart are shown together on one row. It is a hint, not proof of the cause. |
| **Watch** | After an update of Home Assistant, the operating system or the Supervisor, Housekeeper scans additionally for a day (after 30 minutes, 2 and 6 hours and at the end) and compares with the state before the restart. When the update begins, Housekeeper scans at once and keeps that state; if that does not work, the last scan before it counts. The result is a verdict on what has failed since, was briefly disturbed or runs again. |

**A template reads an attribute that does not exist:** Housekeeper remembers which attributes an entity has shown that a template helper reads (`state_attr`, `states.x.attributes.y`). If it never shows the attribute that is read, a hint appears (“Guessed”, low impact) in the list of findings and on the Fix page, marked “Still waiting” for the first week of watching, and it does not count in the tiles, notifications and sensors. The Fix page shows the attributes the entity has shown so far. It goes away when the attribute shows up later. Templates with a guard (`is defined`, `default` …) and `media_player` are left out; YAML templates are not read.

**Watch versus finding:** A finding rates the state of an object at one point in time ("this is a problem now, at this level"). A watch is a before-and-after comparison over a period ("what changed since the update?"). It adds nothing to the state; it only explains whether and when findings began with an update. A finding can exist without a watch; a watch is only a look at findings that are already there.

### How an outage becomes a finding

An unavailable entity, device, integration or app becomes a finding after **15 minutes** and rises with its duration:

| Duration | Level |
| --- | --- |
| from 15 minutes | info (takes nothing off, so a restart leaves no dent) |
| from 1 hour | low |
| from 24 hours | medium |
| from 7 days, or when automations are affected | high |

You set the four thresholds under **Settings → Scan and messages**. The level follows the duration and, for the impact, what hangs off the object.

### The state and how it is calculated

The number in the ring ("State 90.9 points") is a **state in points out of 100**. It counts objects, not findings.

1. The **starting value** is the number of rated objects (entities, devices, integrations, automations, scripts, scenes); the "Checked objects" tile shows the same number.
2. Every object with a finding takes off by its **worst** level: **high 2**, **medium 1**, **low 0.5**, **info 0**.
3. An object counts **once**, even with several findings. The follow-ups of an outage are objects too and count with their own level.
4. Findings set to Intended, Later or False alarm do not count.
5. **State = (starting value − sum of the deductions) ÷ starting value × 100**, rounded down to one decimal, so a house with a finding never reads 100, and never below 0.

Example: 2000 rated objects, 100 with low findings (0.5 each = 50), 160 with medium findings (1 each = 160) and 100 with high findings (2 each = 200). Deduction 410, remaining 1590, state **79.5 of 100**. The card **How does this come about?** (click **Info** below the ring, or the ring itself) shows this calculation with your numbers; a click on a row opens the matching objects.

The **colour** of the ring does not come from the number but from what is open, and is shown next to it in words: **red ("Urgent")** while an urgent topic is open (outages at the level high, backup, a full disk, say); **yellow ("Open")** for other open topics or objects with high or medium impact; **green ("In order")** otherwise. Maintenance (goals, reminders, quarantine) does not colour it.

### Why numbers can look different

- The **findings page** counts findings, the **state card** counts objects. Two findings on one object are two findings but one object.
- The **tiles** of the findings page count **objects**, not findings: **Objects with findings** names every object that is affected, with the findings beneath it and how many of them are follow-ups of an outage. A topic tile counts the objects with a finding of their own; a follow-up is no second job, it goes away with its cause. Its findings stand beneath, and for **Down** also the outages with their follow-ups (the same as in the task list of the overview; missing targets belong to **Broken references**). An object can be in several topics, so the topic tiles do not add up to the total tile. A click on a topic tile shows the list with every finding of the topic; the follow-ups stay folded beneath their cause, and the head names the objects of the tile first, then the findings. The view **One by one** shows every finding as a row of its own.
- **Fix**: In the row menu of the findings and in the rating of a finding, **Fix** opens a page of its own with four steps: **Understand** (what is wrong, since when, what it affects, pattern; the head shows the idle days or the length of the outage, the impact and the certainty as chips), **Decide** (the ways for this kind of finding: each is one sentence with one button named like the action, the recommended and careful way first, rarely needed ones folded; and the three exits Intended, Later and False alarm, except for a device that is down, where the object note says “intended”), **Carry out** and **Check** (“Look now” looks at the object, then every 30 seconds for 15 minutes while the page is open; “Scan everything again” checks everything; only the next regular scan decides). For an integration that is down, Housekeeper names, by its state, waiting, the integration page, logging in again, or a restart and update; for a stopped app its page in Home Assistant, where you start it; for a device or entity that is down the object note (“Set object note …”), the exchange, the replacement and the actions of the object. When several findings hang on one cause, you can pick the ones you want and give them a status or an object note together. For broken references it offers **Replace the target** (for an entity with the closest existing one as a proposal; for a missing area, floor or label you choose the new target yourself, and Housekeeper replaces the identifier only where the key for it stands, never in other texts), **Remove the reference** and **Open in the editor**. Removing runs through “Improve” (experimental, one button turns it on) and takes a missing target only out of target lists in the actions of an automation in which other targets stay; Housekeeper never touches triggers, conditions or a target that stands alone. For an unused automation it offers **Disable the automation** first (it is kept and can be switched on again) and **Delete the automation** after it, each as a plan with preview inside the page. For anything unneeded it offers the **Cleanup round**: everything unneeded on one page, sorted by what the plan says about it. **Safe to remove** (used nowhere, without the object note “Do not delete”, not critical) is preselected and can be removed as one plan; **Look first** (used, to be disabled first, or a possible duplicate that can be merged through “Merge”) you decide one by one; **Not removable now** can only be kept. **Keep** sets “Intended” (365 days) and, for entities and devices, also the object note “Do not delete”. The round only judges; removal goes through the plan with preview and confirmation. For failing automations it shows the last error from the trace buffer (when, at which step, what Home Assistant said), points to a down entity named in the error text (no safe attribution) and leads to the cause first, then to the editor. **Catch the error** sets “continue on error” only on the one action that failed last, never for the whole automation; it runs through “Improve” with preview, check, backup and undo, and afterwards the error no longer shows in the runs. A step on a way puts the finding **In work**: remembered across a restart, hiding nothing. It ends when the finding is gone or you choose “Stop working on it”; after a week without a step it is open again, with the note “started on …”. The page changes nothing itself: ways that write still go through a plan with preview and confirmation. “Back” leads to the list with its selection and place. **Fix all n**: A missing target (entity, service, device, area, floor, label, tag) that automations, scripts or dashboards refer to is its own row in the list; its menu has **Fix all n** and opens the Fix page for all places together. **Replace the target** replaces the missing target at every place with one plan (as before), **Remove the reference** takes it out of the target lists of all affected automations with one plan (only through “Improve”; scripts and dashboards stay untouched). Both go through the plan preview with confirmation.
- **Cleanup**: From 25 open findings the findings page offers the cleanup above the list (“Not now” hides the offer; the **Cleanup** button in the **Next steps** bar stays). It leads you through the open findings step by step, in five stages cut from topic and impact: **1** outages with at least three follow-ups (the most follow-ups first), **2** the suggestions for object notes, **3** impact High or Medium of Down, Broken references and Failing automations, **4** Unneeded, one card per object (the safe ones first as one card) with **Mark**, **Keep**, **Later** and **Skip**; what you mark runs at the end as one plan with preview, backup and confirmation, **5** the quiet rest (impact Low or Info). A finding is in exactly one stage; a follow-up belongs to its cause.
  - **Flow:** A stepper at the top shows where you are; **Back** and **Next** lead at the bottom. Stages 1 and 3 show one card per finding with the object (a link to its page), the finding, the impact and, where some hang on it, the follow-ups as a list with links. In stage 3 the findings of one object are one card and your answer covers them all. Stage 2 asks for each suggestion whether to set an object note (“No thanks” does not ask again), stage 4 opens the cleanup round, stage 5 puts the rest off together to **Later** after a question with the count, 90 days by default.
  - **Basis for the decision:** Every card has the rows **Duration**, **State**, **Depends on it** and **Impact** in the same order, so the answers stand in the same place; a row without information is left out. In stages 1 and 3 the recommended answer follows, then **Other options** (see **The answers**); the cards of the other stages show their actions in two groups, **For the object** and **For this finding**, with one line that explains the recommended button. A click on a row opens the fitting tab of the object (History, Reliability, Relations or Overview); the band on top leads back. The follow-ups and the findings of an object card stand below the buttons. Stages 2 and 5 have the same frame: a suggestion shows pattern, frequency, duration and what the object note hides; the quiet rest shows impact, objects and what depends on it, and you pick the days from a list (30, 90, 180, 365).
  - **The answers:** The **recommended** answer stands on top with its reason, the others below it under **Other options**, each a row with one sentence and one button. **Intended**, **Later**, **False alarm** and the **object note** take effect at once; their form opens right under the row. Whatever changes something (reload, replace, remove) is only **added to the plan**; when all cards are through, one card sums up the marked actions and runs them as one plan after a preview, with a backup and undo. At the foot are **Undo last** (takes the last answer back) and **Skip** (the finding stays open); **View as list** and **Skip stage** are in the ⋮ menu.
  - **Undo:** After an answer for many findings at once (a group card, “Take all”, “Put all off”) a note with **Undo** shows for a moment; a single answer is taken back with **Undo last**. Everything decided is under **⋯**, **History**, and each entry can be taken back. The history is kept on the server and is the same in every browser, and so is the “No thanks” to suggestions (it holds for 180 days and shows in the Activity); the decisions themselves are the usual ones. Everything done in Housekeeper (not only in the cleanup) is in the **Journal**, tab **Activity**; **⋯**, **All activity** leads there. In stage 2 **Undo last** takes back the last object note, “No thanks” or skip (a suggestion can be skipped there too; it comes back after the others); what the cleanup round of stage 4 changes is listed in the journal, where it can be taken back.
  - **Closing page:** The title names the result (“Pass finished”, “All looked at” or “Nothing decided yet”). Three tiles count **Handled** (intended, Later, object notes, declined suggestions), **On “Later”** (with the date they come back) and **Still open** (with the findings that came in since). What is only marked for the plan does not count as handled; a band reminds you until the plan is made. One list shows the result and what is left per stage, and a click opens its list.
  - **Pause and reset:** **Pause** sets the cleanup aside; a band reminds you where you stood. **Reset** asks first and starts over; decisions already made stay, the history is emptied.
  - **The end:** The last page says what you decided and what stays open, with a **View** button for each stage, when what was put off comes back, and offers **Start a new pass**, which makes sense in about 30 days. A summary per stage opens below it.
  - It is only a decision in Housekeeper's own list, nothing in Home Assistant changes. The record (begun on, count at the start, stages done) is for the whole house and stays when you stop.
- **New since your last visit**: Housekeeper remembers for each user when they last left the findings page and how the findings stood then. The entry **New since your last visit** shows what has come up since (from impact low up) and what got worse (higher impact, more follow-ups, or a “Later” that came back for that reason). A follow-up counts only when its cause is new or got worse. When there is something new, the page opens at this entry; when there is nothing, it says “Nothing new since …”. Findings of the first scan after the installation are never new. The sensor **New findings** counts the findings of high or medium impact first seen in the last 24 hours, the same for every user.
- Every finding belongs to one of four **topics**: **Down** (devices, integrations, apps and entities that are not running), **Broken references**, **Failing automations** (also those that fail often or never end well) and **Unneeded**. Above the list stand **All** and the four topics as tiles with the number, a bar by impact and a curve; a click filters the list. An automation that does not run only because of dead entities with one common cause counts as a follow-up under “Down”. The column **Certainty** says how well the diagnosis is supported, not how bad the finding is. It has four levels by the kind of proof (**Proven** 98 %, **Reported** 90 %, **Derived** 75 %, **Guessed** 60 %) and a few adjustments: −10 % for a reference from the runtime extraction, −20 % for an outage that always recurs at the same time of day (only when the reliability has been calculated), +10 % for a derived or guessed state that has lasted more than three times as long as its rule waits; a follow-up is never more certain than its cause. The tooltip on the value names the level and the adjustments. It is an estimate, not a measurement; the column **Topic** can be sorted.
- The **findings list** in the view **Grouped** (the default) puts every finding below the object it belongs to: entities with a device below the device, everything else below itself (automation, script, dashboard, helper, integration …), from one finding on. Below it stand all findings of the object, each with its own severity. Causes stand above: app › integration › device › findings, and a missing target above the automations, scripts and dashboards that point to it. The head of a group shows the highest severity, certainty and "detected since" as a value or a span (the oldest finding large, the newest below it), a summary such as "3 of 8 entities without a value · Orphaned (2)" and an object note with the number it hides. The line above the table says "M objects with N findings". Filters and search keep the groups ("2 of 6 findings match the filter"); **Causes only** is in the type filter. **One by one** shows every finding as a row of its own, with its device in the row. A tick on a head picks all findings of the group; when an action fits only some of them, its button says "(2 of 6)".
- The **curves** under the tiles count like the tiles, that is objects. They begin anew after the update, because earlier points only know findings; until then it says “History is being built”. The history of the state began anew when the calculation changed from points to objects.
- The **export** always contains follow-ups.

### What counts as a backup

For the backup protection in Maintenance only backups that **contain Home Assistant** count: Home Assistant's automatic backups and manual backups, backups of other tools (for example Google Drive Backup; shown as “Other tool”, because Home Assistant cannot tell whether they were scheduled), including the ones Housekeeper makes before a plan. Backups of a single app (for example those made before an app update) do not count: they do not secure your configuration and say nothing about your backup strategy.

### How a plan runs

Every change runs as a plan, never by itself:

1. **Preview:** Housekeeper shows exactly what would change, with the expected end state. Nothing changes up to here.
2. **Confirm:** You confirm in a dialog; for critical objects separately.
3. **Backup:** Depending on the action, Housekeeper first creates a safety backup (configuration only or full).
4. **Execute:** The steps run one by one, each with a result. The plan is **In progress** meanwhile.
5. **Follow-up check:** For 24 hours Housekeeper checks whether anything comes back (**clean** or **relapse**).
6. **Undo:** In the journal, as long as nothing was changed. Deleted recorder data and deleted backups are final; a full restore is up to Home Assistant.

What a plan may do is set by the **protection mode** (Settings → Protection mode). New installations start at **Watch**.

### The most important settings

| Setting | Default | Effect |
| --- | --- | --- |
| Scan interval | 6 hours | how often Housekeeper scans by itself (0 turns it off) |
| Outage thresholds | 15 min / 1 h / 24 h / 7 days | when an outage is info, low, medium, high |
| Watch after updates (`watch_hours`) | 24 hours | how long extra scans run after an update (0 turns it off) |
| Protection mode | Watch | what plans may change |

All under **Settings** in the panel; the thresholds and the sidebar entry on the **Scan** tab (the **Configure** button of the integration opens the panel).

### What Housekeeper stores

Everything lives in Home Assistant's own storage (`.storage`, files `ha_housekeeper.*`) and never leaves your instance. That is observation times, decisions, notes, the history of the state, the journal of plans the activity (what was done) and the saved scans. The list with size and purpose is under **Settings → Info → What Housekeeper stores**. Housekeeper never shows credentials as a value, only their kind and whether one is stored.

### First steps

Installation and the first scan are in the [README](../README.md). After that: open **Findings** and start with the high and medium ones, open a finding (cause and dependencies are at the top), mark what is down on purpose with a note, and only then build a plan under **Tidy up**.

## Features

### Overview and findings

#### Overview

- **Overview**: next to the ring stand six tiles: **Checked objects**, **Findings** (every open finding) and the four topics of the findings page, each with a bar by impact; a click opens the matching list. A line “n new · n due” leads to the new findings and to those whose time has run out. The curves show at most the last 7 days. Below them is the to-do list with **Urgent**, **Open** and **Maintenance** as groups of their own. Only outages at the level high are urgent; the others stand as **Further outages** under Open, and an outage chain counts once (a device below an integration that is down does not count again). Missing targets (something several automations point to that is gone) are no outages and have a row of their own under Open, **Missing targets**, which leads to the topic **Broken references**. Then come tidy-up, the trend, the **inventory status** in three groups (Unremarkable, Check, Problematic) with count and share, the **System** card (disk, memory and processor as bars, linking to Storage & system; a disk that is 75 % full adds a task, 90 % an urgent one), the **Database** card (size, WAL file, retention as set in the recorder of Home Assistant, growth per day) and the backups. The key facts of an entity show the last state change, the last report and, with long-term statistics, the last statistics entry.
- **Integrations with problems** appear on the overview, next to a **Hints** card with quick access to batteries, duplicates, unused automations, and unused entities.
- **Maintenance goals**: under **Monitoring → Rules & goals → Goals** there are seven goals you set yourself (the overview shows only the missed ones and leads there): at most 0 broken references, at most 10 unavailable entities, backup no older than 36 hours, restore test no older than 90 days, database growth at most 50 MB a day, no weak battery, at most 5 devices without an area. Each goal shows the current value, the limit and whether it is **met**, **missed** or **unknown** (for example while there are too few size samples); "never confirmed" counts as missed. Every goal can be adjusted or switched off. Nothing changes in Home Assistant and the state is untouched.
- **Safety status**: A thin line under the navigation, on every view, shows the protection mode, the last backup, the last plan by Housekeeper and whether it can still be undone, a complete scan, a running operation, a running follow-up and, while it is on, AI access (yellow while the AI may change the list). What needs a look (red, then yellow) comes first. A click opens the matching view. The state card shows "State N points" and how many objects are affected; each common cause is a fold with counts per object type and its follow-up findings inside.
- **Outdated scan**: if the last scan is clearly older than the scan interval, the overview says so. **Changes** and long lists of integration problems can be searched and filtered.

#### Findings and decisions

- **Impact**: Every finding has an impact (**high**, **medium**, **low**, **info**, **none**) with the reasons behind it, for example “used by 3 active automations” or “controls 1 critical object”. Objects are critical when they carry the label `housekeeper_critical` (on an entity, device or area), or are locks, alarm panels, valves, sirens, garage doors and gates, or sensors for smoke, gas, carbon monoxide, water and safety. The findings list sorts by impact by default, then by certainty of the diagnosis, and can be filtered by it. The impact alone gives no number; it enters the state through the worst level per object (see "Terms and numbers").
- **Recorder and Energy dashboard** are part of the impact analysis: entities of the Energy dashboard count as used, and entities with recorder history or long-term statistics are marked. An entity's detail page has an **In the recorder** card with the available rows and periods. In the **Not used** view both tabs are sortable and filterable tables (a click on a column heading sorts; on the phone the rows become cards): the entities name domain, device, area, integration, last change, last report, since when they have been observed and whether there are long-term statistics. The **Orphaned statistics** tab lists long-term statistics that no longer have an entity. Each row names the **last entry** of the statistic and the list can be sorted by it (newest or oldest first), so recently orphaned statistics are easy to tell from long dead ones. The entry is read when the tab is opened, not during a scan.
- **Common causes**: when an integration is not loaded, all its entities show as "unavailable". Housekeeper folds that into one cause ("Integration X is not loaded", with state, error text and the affected automations, scripts and dashboards). The same goes for a device whose entities are all down. A device that is down because its integration is counts as a follow-up, not as a second problem. A missing target (entity, device, area, floor, label, tag, service, blueprint) is a cause from one reference on; all automations, scripts and dashboards that point to it hang below it as follow-ups. The block sits above the findings list and in "What should I do now?"; the follow-up findings stay folded below it and appear one by one in the view **One by one** (the export always includes them). Hidden and marked findings do not count. The cause counts once in the state for all its follow-ups; the grouping is a hint, not proof. Every integration that is not loaded is a finding from the first minute; the duration sets the severity: under 1 hour Info, from 1 hour Low, from 1 day Medium, from the configured number of days or with affected automations High. The detail page says how long the outage has lasted and when it becomes more serious.
- **Activity**: The **Journal** has a tab **Activity**: a timeline by day of everything that was done, each with time, user, origin (Cleanup, Findings list, Plan, Service) and reason. It holds decisions on findings (false alarm, intended, later, taken back), object notes, plans that ran or were undone and logbook entries; what happened by itself (for example a finding put on “Later” that got worse and came back) shows under the filter **Automatic**. The filters, the search and **As CSV** work on what is loaded; **Undo** is offered for decisions and object notes. At the first start Housekeeper takes over what was already stored (decisions, object notes, logbook, plans), without undo. At most 2000 entries and one year are kept.
- **Object notes**: On the detail page (Actions tab, section “Notes”) of a device, entity, integration or app you tell Housekeeper what to expect (also on objects without a finding, for example in advance while the device is still running): **Offline on purpose**, **Seasonal**, **Spare device**, **Being replaced** (with a target) or **Do not delete**, with a reason and optionally a review date (30, 90, 180 or 365 days). An object note hides “not available” on that object (on a device: on its entities; on an integration or app: while it is down, also on its devices and entities), never a broken reference. **Do not delete** blocks every cleanup step on the object; so do “Offline on purpose”, “Seasonal” and “Spare device”, only “Being replaced” does not, and a review date that has passed lifts the block; so does the label `housekeeper_keep` on a device or entity (create it in Home Assistant with exactly this name and assign it, also to several objects at once). The label hides no findings: if the object goes down, it is still reported. The list under **Cleanup → Disable devices** does not show such devices, nor devices with the label `housekeeper_ignore` or an exception rule. A device with no entity at all (for example the Bluetooth sub-device of an ESPHome proxy) appears there as “No entities”. After the review date the findings come back, marked as due. Object notes live only in Housekeeper. In Findings you can set an object note on several ticked objects at once (**Set an object note**); for devices that are down completely, “on devices that are down completely, on the device instead of each entity” sets one object note on the device that covers all its entities. A device that still works in part gets no object note as a whole, so that entities that otherwise work stay watched. An object note (except **Do not delete**) can have a **time window**: at fixed times (for example 21:00 to 06:00, also across midnight) or in the dark (position of the sun from `sun.sun`), plus a grace period after the end (30 minutes by default). Only inside the window does the object note hide; outside it Housekeeper reports the finding again, and the outage of an integration counts only from the end of the window plus the grace period. A solar-powered garden sensor, for example, is expected offline at night and watched by day. Without `sun.sun` “In the dark” is not active. Under **Monitoring → Exceptions → Object notes** all notes are listed as a table (kind, reason, review date, effect); the selection removes several at once, gives them a new review date or changes their kind, and “Set an object note …” adds a new one. With **Remove automatically once the object reports again** (not for “Do not delete”, also available when setting several at once) an object note ends by itself, with no end date: it becomes active once it covers an outage and disappears when the object (for a device, integration or app: everything below it) has been fine without a gap for the **wait**, 30 minutes by default; a new outage restarts the wait. An object note you set in advance on an object that works stays until its first outage. It is removed at the next full scan.
- **Hide findings**: a finding can be set to “False alarm” on the detail page, which hides it (only in Housekeeper's own list, Home Assistant stays untouched). Rules cover whole groups: under **Monitoring → Exceptions → Exception rules** an **exception rule** names an area, a label, an integration or a domain such as `media_player` (devices and their entities; an entity without an area takes the one of its device). **Vacation mode** (a tab of its own): choose an entity there (a helper, switch, schedule or calendar); while it is `on`, rules set to “only in vacation mode” apply, and a bar shows how many findings are held back. After the vacation the outage of such objects counts from its end: with a delay rule of its own that delay applies, otherwise the grace period (default 24 hours). Rules can also name single devices and entities. Useful for devices that are often off on purpose: one rule with a delay replaces a rule per device. The rule either reports nothing about these objects (“Do not report”, with a review date after 30, 90, 180 or 365 days, 180 preselected; after it the rule keeps working and shows as “to review” in the list and on the overview) or reports an outage only after the days you set. For a whole domain “Do not report” needs a reason. Where several rules match, “Do not report” beats a delay, and the longest delay counts. Alternatively the label `housekeeper_ignore` on an entity, an automation or a device (with its entities) hides their findings. Housekeeper does not create this label automatically: create it once in Home Assistant under **Settings → Areas, labels & zones → Labels**, using the exact name `housekeeper_ignore`, and assign it to the object you want Housekeeper to ignore. Hidden findings do not count in the overview, sensors, or repair hints and stay in the findings list under their status (**Intended**, **Later** or **Not shown**), where each can be shown again. For a single finding you choose: **Intended** (a reason is required, with reasons to pick from, 365 days preselected), **Later** (with a deadline; it returns early if the finding gets worse) or **False alarm** (the rule is wrong; the reason is optional, with reasons to pick from). When the time runs out the finding returns to the list, marked **Due again** and filterable. The reason and the time show under **Monitoring → Exceptions → Decisions**. Several findings are hidden together from the selection bar: **Actions → Hide …** opens a dialog with the tabs **Status** and **Object note**; under “Status” you choose whether it applies to **only these findings** or to **all future findings of these objects** (the exception rule form follows).
- **Labels** (Monitoring → Exceptions → Exception rules, below the rules): The block shows the three fixed labels `housekeeper_keep` (“Do not touch”: clean up nothing, outages are still reported), `housekeeper_ignore` (“Leave out completely”: findings and outages are no longer reported) and `housekeeper_critical` (the object is important). For each label it says what it does, whether it exists in Home Assistant and how many objects of each type carry it (as of the last scan); “Show objects” opens the inventory filtered by the label, “Copy name” helps when creating it in Home Assistant. Housekeeper does not create the labels itself.
- **Exceptions** (Monitoring): A page with four tiles for everything Housekeeper keeps quiet about. **Exception rules** (rules for groups, with “Do not report” or “Report only after”, plus the three fixed labels), **Vacation mode** (a switch or calendar and the rules that apply only there), **Decisions** (your decisions, waiting ones included, run-out ones first) and **Object notes** (all object notes, also on objects without a finding). A counter “to review” stands at the sidebar and on the overview: decisions that ran out, object notes and rules whose review date has been reached (the rule keeps working). The page replaces the former tab of the settings; the tab “Not shown” on the findings page stays the overall view.
- **Terms and stored values**: Stored, and in the service `finding_decide`, the decisions stay `keep` (“Intended”), `snooze` (“Later”) and `ignore` (“False alarm”); the service also takes `intended`, `later` and `false_alarm` and stores the three values. For object notes they are `expected_offline` (“Offline on purpose”), `seasonal`, `spare`, `replaced` (“Being replaced”) and `keep` (“Do not delete”); for rules `hide` (“Do not report”) and `delay` (“Report only after”). The names in the panel are free, the stored values stay so that going back to 1.x is possible.
- **Finding status**: Intended (with a reason), Later (with a date) and False alarm; New, In work (a plan is running or open) and Fixed lately are added automatically. The list filters by it, and the selection sets several findings to “Intended” or “Later” at once. A possible duplicate offers “Not a duplicate”. “Intended” without a time is shown again under **Due** after 90 days (selectable up to “indefinitely”; for critical objects, that is label `housekeeper_critical`, locks, alarms and detectors, always with a time). For a finding that is due, the row menu offers “Still intended” and “Later still”. A finding set to “Later” that gets worse (higher impact or more follow-ups) comes back as due at once. A status stays stored when its finding goes away (for example because the device runs again) and holds again the next time. Under **Monitoring → Exceptions → Decisions** it then shows as **waiting**, with “last seen …”; after 30 days without the finding the list asks “still needed?”, and decisions about objects that no longer exist are marked. They can be removed one by one through ⋮ or for the selection.
- **What you can do**: On the detail page a card sums up what is possible for the object: decide findings, replace, plan a disable, add a label. Everything only opens a preview under Cleanup.
- **At about the same time as updates**: findings that began at the same time as an update of Home Assistant or an integration carry a note “At about the same time as …”, have a tile and a filter “New after update” and are grouped under Changes. Restarts and cleanup plans appear only as a group. The card **Incidents after updates** above the findings list is a list with event, time, findings and watch; a row unfolds its details, and **Show n findings in the list** narrows the findings list to that incident. It is a link in time, not a cause; only events since the event log counts.
- **Watch after updates**: After an update of Home Assistant, the operating system or the Supervisor, Housekeeper scans extra for a day (30 minutes, 2 and 6 hours later, and at the end) and compares with the state before the restart. Updates of single integrations do not start it; the findings and the link in time cover them. A band in the page header (one click opens the results) shows how many objects are affected while it runs; the card on the findings page lists what failed since, was briefly disturbed or works again, and says “unknown” when no comparison is possible. New repairs since the update are listed in a section of their own and count as worse. Objects that answer afterwards but have no value are listed in a group of their own, “Without a value since”. Objects with a mark (for example offline on purpose) do not count as newly failed; you set the mark right in the row. This is a link in time, not a cause. You set the duration under Settings → Scan and messages (`watch_hours`, default 24, 0 switches it off).

#### Findings, export, and repair hints

- Findings list with reasons and diagnosis confidence; export as **CSV** or **JSON** (respects the selected filter)
- **Hint for objects that fail often:** If an entity or device fails regularly (unstable, flapping or always at the same time of day, taken from the reliability numbers), the finding shows a chip such as “Usually fails between 22:00 and 00:00”, and the tab **Actions** asks “On purpose?” with an object note prepared (offline on purpose, time window from the pattern, review after 90 days). Time without a value (`unknown`, in standby for instance) counts as well, but only for this pattern, not for the availability. Above the findings list the card **Suggested marks** gathers all such objects: entities of one device that fail at the same time share a row (“TV: 3 entities”). The mark goes on each of these entities, not on the device; the other entities stay watched. On the whole device only when it is down completely. The card is a list like the others: tick the boxes, then use **Mark** (after a question for several) or **Do not ask again** in the selection bar; one row alone through its ⋮ menu. Nothing is set without your click. “Do not ask again” holds for 180 days in this browser, for exactly these entities. It needs the recorder and a few days of history.
- **Outages by duration:** An unavailable entity, device, integration or app becomes a finding only after the **info threshold** (default 15 minutes) and rises with its duration: **info**, **low** from 1 hour, **medium** from 1 day, **high** from 7 days (all four thresholds under **Configure**, they must rise). Info and low are on the findings page only; the overview, the sensors, the repair hints and “new findings” count from medium on. Where an integration cannot start (`setup_error`, `migration_error`, `failed_unload`) the finding is at least medium at once. An entity that reports `unknown` is a finding only if it had a value before. When all entities of a device have lost their value (disabled and orphaned ones and those that never had a value do not count), in standby for instance, the device is “down completely” and the “Grouped” view lists its entities below it as follow-ups. Then **Set a mark on the device** in the row menu ⋮ sets one mark for all of them. When only some entities have no value, the device is not down; a mark then belongs on the entities concerned. So that the thresholds apply on time, Housekeeper plans an extra scan at the thresholds when something fails; that scan does not change the history or the “last scan” that changes are compared with. Orphaned entities are still reported at once.
- **Possible duplicates**: a non-working entity with a number suffix (`…_2`) for which a working entity of the same integration with the same base ID exists is marked as a leftover. The other way round counts too: the old `sensor.x` is left over and the new `sensor.x_2` works, provided exactly one such entity sits on the same device or has the same name. When replacing, the working entity is preselected.
- **No longer provided**: an entity that its integration (or YAML platform) no longer adds although the integration runs is only kept by Home Assistant as a placeholder. Housekeeper lists it as **orphaned** instead of “unavailable”, after the same waiting time as an outage. It can be removed directly, without quarantine, but with a preview and confirmation. During start-up or for an integration that does not load this does not apply.
- **Unused automations**: switched off for a long time, not triggered for a long time, or never triggered (using the automation's age); threshold under **Configure** (default 90 days, `0` = off)
- **Automatic scan** every 6 hours (adjustable) keeps the history and repair hints current
- Hints under **Settings → Repairs**: one aggregated entry per group, linking to the panel. They are informational only and offer no repair. Each group has a switch on the device page of Housekeeper (section **Configuration**) that turns the hint on or off at once. A group that is off creates no hint, and an existing one disappears. On by default are **broken references**, **scan problems**, **damaged database** and **backup problem**. Off are **orphaned entities**, **unavailable entities** and **orphaned statistics**, because they are about tidying up and are shown in the panel. An installation that already had the first two in Repairs before the switches keeps them until you switch them off. The four groups that count something (orphaned entities, unavailable entities, broken references, orphaned statistics) have a number “Repair hint only above” in the same section. At 0 (default) the hint appears from one finding, at 5 only from six.
- **Diagnostics download** for bug reports (integration → Download diagnostics) contains counts only, no names or IDs.

#### Changes since the last scan

The **Changes** view compares the current state with the previous scan or with the last scan of each earlier day (kept for 30 days by default, adjustable from 1 to 365 under Settings, with a timeline of the stored scans): status changes (worsened first), new and resolved findings, and new and removed objects. You can add your own dated notes to the timeline. The history is stored compactly in Home Assistant and contains only statuses and IDs; notes contain the text and optional target you enter.

- **Weekly report**: under Changes, “Weekly report” saves the comparison with the state of about a week ago as a Markdown file (new and resolved findings, new and removed objects, status changes, loudest entities in the recorder when calculated).

### Inventory and diagnostics

#### Installation overview

- Inventory of entities, devices, integrations/config entries, areas, floors, labels, and automations, filterable by type, status and label; entities can be disabled, enabled, hidden or shown in bulk there (a plan with preview and undo)
- Search by name, object ID, unique ID, platform, or integration
- Filter by object type and status
- Sortable and paginated inventory for larger installations
- Summary of object counts and current findings

#### Entity and device diagnostics

Housekeeper distinguishes between:

- an active entity with a current state
- an entity reporting `unknown`
- an entity reporting `unavailable`
- an intentionally disabled entity
- an entity belonging to a disabled device
- an entity belonging to a disabled integration
- an entity whose device no longer exists in the device registry
- an entity whose config entry no longer exists
- a registry entity that no longer has a state

For every continuously observed classification, Housekeeper stores when it first detected that condition. This timestamp is explicitly presented as a **first Housekeeper observation**, not as an invented deletion or failure date.

#### Apps, device history and more sources

- **Apps in the inventory**: With a Supervisor, installed apps (add-ons) are objects like all others: type **App** in the inventory, status (running, stopped; stopped is no problem), version and a pending update. The detail page has Overview, **Rights** (from Access & data flow), **Load & storage** (from Storage & system) and Technical; the lists there open it. Apps raise no findings and do not count towards health; Housekeeper changes nothing about apps. Without a Supervisor the type does not exist.
- **History of a device**: the **History** tab on a device shows discovered, in quarantine, disabled by a plan, replaced or removed and whether it is unstable now. When a plan removes or forgets a device, Housekeeper writes it into the logbook; the **Removed and deleted** tab in the **Journal** lists what a plan removed together with that entry, which you can open to add a reason, and with a jump to the plan. The list comes from the plans in the journal: plans that ran stay up to a year, at most 300; after that the device leaves the list too.
- **More reference sources**: groups (members) and helpers such as template, derivative, or min/max sensors (source entities) are included in dependencies and impact analysis; missing members and sources are reported as findings. The settings of other integrations count too, with their sub-entries (such as the room temperature sensor in a device's thermostat): a value that is exactly the ID of an existing entity counts as a certain use (with its place in the entry; a setting of a sub-entry that has exactly one device hangs on that device: integration, device, entity); only that ID is read and kept, never any other value.
- **Helpers**: Housekeeper knows helpers (template, derivative, min/max …) better. The actions page of a helper's entity names its helper. **Delete the helper** is a plan with a preview and a backup, blocked while something certainly uses the helper; input helpers, counters and timers are left out. Undo creates the helper again: Housekeeper first keeps options, entity IDs, names, areas and labels in the journal and runs the helper's own setup dialog with them; if that fails, the backup brings it back. **Export the helper** saves one helper (on its page) or all in the list (inventory, type “Helper”) as a file; **Import …** turns it into a plan with a preview, and undo deletes the new helper again. When an entity a helper reads is disabled or removed, the plan says the helper loses its source; when a helper's entity reports unavailable, the diagnosis names the sources that are down. A template helper that names an entity clearly (`states('sensor.x')`, `is_state(…)`) which no longer exists is reported as “entity missing”. In the inventory the type “Helper” shows the columns Area and Labels and the filter “No area” / “No label”.

#### Dependency explorer

The dependency view visualizes direct relationships such as:

```text
Integration → owns → Device → provides → Entity
Floor → contains → Area → contains → Device
Automation → triggers on / checks / targets → Entity or Device
```

Each relationship includes a confidence level. Explicit registry and configuration relationships are marked as certain; references inferred by Home Assistant at runtime are identified separately.

### Automations and scripts

#### Automation analysis

- Lists loaded automations and their current state
- Shows mode, concurrency limits, last trigger time, and blueprint origin
- Displays triggers, conditions, and actions in the detail view; the **Flow** tab shows them as a tree (if/then, repeats, parallel steps) with a plain sentence per step, clickable entities, and steps with missing objects or findings marked red
- Extracts entity, device, area, floor, and label references
- Includes references detected by the Home Assistant runtime, including many template references
- Detects references whose target no longer exists
- Retains the precise configuration location for explicit references when available
- Scripts, scenes and dashboards are checked for references and missing targets in the same way; the detail page shows under **Impact of removal** what a removal would affect (analysis only, no changes)

#### Quality, runs and hints

- **Automation diagnostics** (tab "Quality" in the runs view): Seven separate views of each automation, deliberately without an overall grade: integrity, reliability, effectiveness, maintainability, restart safety, efficiency and conflicts; "unknown" means there is nothing to judge by yet. Each automation can get **success criteria** (target entities, expected state, time limit, optional hold time, or: a service such as a notification or a script is called by the same run, matched by the run context); Housekeeper then keeps a history of reached and missed criteria per trigger. Criteria missed again and again become a finding and show under "What should I do now?". On request, **coverage** counts which trigger and which branch ran and which never did (off by default; the trace is read briefly in memory, only counters are kept). Two runs can be **compared** (different trigger, branch, end, run time, updates in between). The **test run** explains what an automation would do with the current and your own test states; it never executes anything and marks critical targets such as locks and garage doors.
- **Refactoring hints** (read only) for automations: device triggers, long delays and branches that can never apply. A refactoring assistant that rebuilds automations with a preview and an undo is experimental and off by default.
- **Automations** (Operation menu): every 15 minutes it counts the runs Home Assistant keeps for each automation and script for a short time (5 by default) and remembers for 60 days only counters per day and the place of a failure, no variables, data or error texts. The view names what stands out with the numbers behind it: many errors, runs rejected because of “Already running” or `max`, never successful, almost always ending at a condition, unusually frequent or long, the error rate after an update (as a coincidence in time), and waits of 5 minutes or more, waits without a timeout and `continue_on_error`. A run without an error does not mean the automation does its job. The list can be searched, filtered by type and “with errors” and sorted by column. On the detail page of an automation or script the key facts show runs, errors, condition, duration and the 7-day bars, and the **Runs** tab the details. Housekeeper also keeps a small log of version changes of Home Assistant and custom integrations and of restarts. Below it, **Conflicts and loops** lists two automations that control the same entity in opposite ways (on against off, two different fixed values) and can fire together (same trigger or overlapping time window), and chains of triggers and actions that lead back to the start through groups, helpers or other automations. Each finding has a stage: “possible” (only the configuration allows it), “observed” (all involved automations ran on the same day) or “repeated” (on at least 3 of 7 days); counting is per day, the order of the runs is unknown. Housekeeper runs nothing and never calls anything a certain error.

### Tidying up and repairing

#### Tidying up

- **Cleanup**: the **Tidy up** view checks selected orphaned or long-unavailable entities in a dry run: no known use, to review, or blocked (certain use, working entity), including references and a note on long-term statistics. Housekeeper changes nothing at that point. A plan can be explicitly confirmed (type a word) and executed; **disabling** as quarantine (registry entry; history and statistics stay untouched) and, under the conditions below, **removal**, device cleanup, replacing references and the meter change are executable. Blocked entries never run, “to review” only with an individual confirmation. Every step is re-checked first; if an entity changed since the preview, the run aborts. Afterwards Housekeeper verifies the result. Most steps can be undone in the journal while the entity is unchanged; the long-term statistics of a meter change can only be reset with the backup. A quarantine card shows since when an entity has been in quarantine and when a later removal would earliest be possible (14 days). Every plan is in the journal (executed plans stay as the audit trail). **Removal** (deleting the registry entry) is possible only for entities that have been in quarantine for at least 14 days: Housekeeper first creates a Home Assistant backup (Home Assistant only, no apps or folders, no database unless the plan writes into it; locations and encryption as in your automatic backups, or, if you have not set up backups, the local storage of Home Assistant without a password, which the preview and the result point out; it shows up as its own backup “Housekeeper …” and does not count as your regular one), waits for it to complete successfully, and starts nothing otherwise. The registry entry is kept in the journal so a removed entity can be restored while its ID is free and the integration still exists; it is back in quarantine afterwards.
  **Devices** follow the same rules: *Disable* (quarantine) is only possible if no entity of the device works any more, nothing hangs off the device (hubs and coordinators are blocked) and nothing certainly uses it. Housekeeper shows child devices but never cleans them up; a device with child devices counts like a hub. *Remove* uses Home Assistant's official path (the integration is asked and may refuse) and is only possible after 14 days of quarantine and with a backup. *Forget locally* is meant only for integrations that offer no regular removal: Housekeeper removes the registry entry and reloads the integration; the source system (device, hub, cloud) stays unchanged, and if the device shows up again a **Returning devices** card says so. Removing a device also removes its entities; restoring recreates the registry entry from the journal, and whether the integration provides the entities again is up to it. That is why every removal needs an individual confirmation.
  **Replace entities** is one assistant (under Fix → Repair, and as “Replace …” in the actions of any entity) that gives one or several chosen entities their new ones in one plan; **Replace references** and **Meter change** are part of it. It proposes pairs from device class, unit, area, name and ID ending, with the reasons, and a target named twice is blocked. For many pairs the assignment can be loaded from a file with “CSV” (columns `old` and `new`, optional `how`; delimiter `;`, `,` or tab, up to 200 rows) and saved as CSV again; the file only fills in, nothing is written before the preview is confirmed, and rows that were left out are listed with the reason. For one entity there are five kinds, grouped by the ID: switch references, references and statistics, statistics only, statistics and ID, ID only; what is not possible for a pair is blocked and says why. The new entity takes over history and ID by default only for real meters, for measurements only the references are switched. The count of uses unfolds into a list of every place and whether it is replaced or left for a manual check. The sources of helper entries (template, derivative, min/max …) are switched to the new entity as well, with undo. Afterwards the old entity can be disabled (quarantine) or deleted. Deleting works only if its integration no longer provides it (it would come back otherwise) or if it belongs to a helper, then the helper is deleted; with a warning and a backup, and undo restores the entry or the helper, not the history. Optionally the history is deleted too (reversible only from the backup). The two kinds below describe what these steps do.
  **Replace references** swaps an old entity for a new one wherever it is entered exactly: automations, scripts and scenes (YAML files), storage-mode dashboards and the Energy dashboard. The preview lists the changes per source. Templates (also in helpers), YAML dashboards and files using `!secret`/`!include` are not changed by Housekeeper but listed for you to adjust by hand. Each source is saved in the journal first (comments in YAML files are lost on writing, as with the Home Assistant editor; undo writes the original file back byte for byte while it is unchanged, otherwise only the changed item), a backup is mandatory, and undo works while the source is still exactly as Housekeeper left it. History and statistics are not moved or merged (the meter change does that).
  **Meter change** joins the history of a replaced meter with the new one. Housekeeper first checks that both statistics fit together (same unit and type) and shows the switch point, gaps, overlaps and the transition of the total in advance. There are three ways: copy the old meter's long-term statistics in front of the new one's and shift the new total by the old final reading (the raw readings of the new meter stay as they are), let the new meter take over the old one's ID (the old one moves to a free `_alt` ID; Home Assistant moves history and statistics along with the ID, and automations and dashboards keep working without rewriting), or both. Existing values are never overwritten: overlapping values of the old meter are not copied. Writing the statistics is experimental, requires the backup and can only be reset with it; the ID takeover can be given back through the journal. Only the hourly long-term statistics are joined, not the raw states and not the short-term statistics of the last days. Afterwards the old meter can go into quarantine. If the statistics do not fit together (for example a mean and a total), the row is blocked and names the reason first, in red. Two buttons under it offer the way on and plan that row again: **Replace references** (recommended; automations and dashboards then point to the new entity, IDs and statistics stay untouched) or take over the ID only (the statistics stay separate).
  **Repair counter glitches** fixes a counter that briefly reported a wrong value (for example a water meter that fell from 91 to 41 m³ for hours). Home Assistant counts the jump back as new consumption and spoils the sum. Housekeeper finds such outliers (readings that break the order and then return, at most 48 hours long; a value that stays low for good, as after a meter replacement, is never touched) and replaces the wrong values in the history, in the 5-minute rows and in the hourly rows, either with the last good value or on a straight line to the next one. The spoiled sum is recalculated. The preview shows the readings before and after and the rows per table. This writes into the recorder database: only in the protection mode "full", with a backup, verified afterwards, and the overwritten values stay in the journal, so everything can be put back as long as nobody changed the rows afterwards. Housekeeper refuses more than 5000 rows in one run, and writes nothing when the database schema is unknown.

  **Clean up a range yourself** also works for an error you spotted yourself, in a counter or a measurement (temperature, power …): choose the sensor and a period (at most 31 days), plus the last good value, a straight line or a fixed value. The preview shows which data still exists for the period (raw history, 5-minute rows, hourly rows) and, per table, row by row the value before and after. For measurements the hourly rows are recalculated from the corrected 5-minute rows; where those are already gone, the hourly row gets the replacement value and counts as an estimate. A counter must not fall, and without a good value before and after nothing is written. You pick the period in the date fields or with two sliders under the sensor's readings (last 1 to 365 days). The check also finds spikes of measurements far outside the usual (for example 85 °C in a room temperature that is normal again afterwards) and fills the period into the form with one click; values within what the sensor reports at other times (power peaks, rain) are never reported. Safety, backup, verification and undo as above; if someone changed single rows after the cleanup, undo puts back all other rows and leaves the changed ones.
- **Disable, hide and remove on the object page**: Under **More actions** any entity can be disabled or hidden by a plan, with preview and undo; disabling stays blocked while something certainly uses it. A device disabled by hand counts as in quarantine (from its last change in Home Assistant) and appears under “Quarantine and removal”; its page offers “Remove device” (asks the integration) or, when it cannot, “Forget device locally”, each with a preview and a backup.
- **Exchange device**: Under Cleanup you pick the old and the new device. Housekeeper proposes matching new entities for each old one (device class, unit, area, name) and decides nothing for you: you confirm every pair one by one, and for meters you choose whether references are replaced or the meter history is carried over. The result is an ordinary preview with backup, verification and undo. You disable the old device afterwards with "Disable device".
- **Rename and assign**: An entity ID can be renamed together with exact references in automations, scripts, scenes and storage-mode dashboards; the original ID and files remain available for undo while unchanged. Entities and devices without an area can receive one through a plan, with a suggestion from their device or integration.
- **Cleaning critical objects**: cleanup actions on critical objects (see Impact) ask for a separate confirmation per object, even when nothing else speaks against them. Rule violations can be hidden, kept (with a reason) or put off for later, like findings.
- **Recorder data on removal**: When removing entities or devices you choose in the toolbar what happens to their recorder data: **Keep** (default), **Delete statistics** or **Delete statistics and history**. The choice holds for the whole plan. It cannot be undone (only from the backup), so you confirm each removal one by one; it is blocked when the Energy dashboard uses the entity or there is no recorder. The preview names the exact row counts.
- **Not used**: a view of active entities that appear in no automation, script, scene, group, helper, or readable dashboard (without diagnostic and configuration entities). Entities and orphaned statistics are shown in tables that can be filtered and sorted by column (entities: device, area, integration, last change, last report, observed since; statistics: kind, unit, last entry, Energy dashboard); on a phone they appear as cards. A hint only, not a finding: voice assistants, apps, auto-generated dashboards, and external systems are invisible to Housekeeper.
- **Delete recorder leftovers** (Unused → Orphaned statistics): pick series and make a plan under Cleanup (preview, confirmation per ID and typing the word), by default also with the stored states (the box can be switched off). A series shows up at once; a young one is marked “Still waiting” until the waiting time (an option, 0 to 90 days, default 2) has passed, so that a platform that does not load for a while is not taken for abandoned. “Move to a successor” moves the history of several series to other entities in one plan instead (also those of the Energy dashboard). Housekeeper creates a Home Assistant backup first and only deletes if it succeeds; series in the Energy dashboard, existing entities and external statistics are left out. It then checks that the statistic is gone and keeps the run in the journal. Only the backup brings them back. Writing actions never run at the same time; a second one reports busy.
- **Successor hints** when replacing references and on a meter change: similar active entities of the same domain (and unit) as buttons under the field. They only fill the field; nothing is chosen for you.

#### Plans, follow-up and log

- **Guided plans and additional maintenance actions**: Plans lead through selection, setup, preview, confirmation, execution and result. If a run is cut off (for example by a restart of Home Assistant), the journal says at the step it was in that the run was cut off while the step was running: look at that one before you run the plan again. Housekeeper can trim stored states older than 7 to 90 days (statistics stay), delete eligible Housekeeper backups according to a retention rule (a switch on that page, off at first, does it every hour), and remove an unused automation from `automations.yaml`. These actions show their exact scope first; irreversible deletions are clearly marked. Backup cleanup protects backups of watched plans and the newest backup still needed for undo.
- **Backup card and plans without a backup**: On the confirmation everything about the backup of a plan sits in one card: what happens first, when the last backup was and where it is, and the switch **Run without a new backup**. The card is green for a fresh backup, yellow for one older than 3 days or none, and red when you run without a new one; it then says which state you would be back at. This is not possible for plans that write into the recorder database, and the audit report notes that the backup was skipped. All flows (assistants, the plan page, Fix, the first cleanup round) show the same bar: Set up, Review, Confirm, Run, Result.
- **Follow-up, end state and audit report**: After a plan has run, Housekeeper watches for 24 hours whether new broken references, unavailable entities or returning devices appear (**clean** or **regression**; regressions show under "What should I do now?"). The preview shows the expected end state beforehand (automations, scripts and scenes are named as such, not as entities), and every plan has an audit report as Markdown, with real names and IDs by default, or with placeholders instead (for sharing). Optionally and experimentally (off by default) Housekeeper suggests small mechanical improvements of an automation (add a description, remove exactly identical triggers, add a timeout to wait steps, change mode and limit; afterwards Housekeeper watches for 24 hours whether the automation gets error runs), each as a plan with a diff, a check by Home Assistant, a backup and undo; blueprint automations are never touched. Several open preview plans can be merged into one in the journal; it is judged afresh, and conflicts (the same object asked for in different ways) are named, not decided silently.
- **Log of deleted statistics**: every deletion of orphaned recorder statistics is noted under Cleanup (time, who, backup, what was deleted and skipped). It cannot be undone, so it is only logged.

### Monitoring

What Housekeeper checks or does by itself once you have set it up. In the menu each entry carries a mark with its state, such as “1 paused”, “2 due”, “3 violations”, “off” or “Vacation on”; the number on the group counts only what asks for a look.

#### Home functions and auto-pause

- **Home functions** (Monitoring menu): You put together important functions of your home from entities, devices, automations, scenes, scripts, integrations and apps (“Heating”, “Alarm”, “Photovoltaics”). The shared object search groups results by type and suggests known dependencies; only what you explicitly add is monitored. For entities you set an update deadline, a minimum value and a duration for “unavailable”. The deadline and the duration are measured at the time of the last scan, so a rule of one hour does not fire again every hour until the next scan. The editor previews the latest scan evaluation, and a function can be disabled temporarily. The page distinguishes confirmed faults, check gaps, healthy and disabled functions; the overview highlights active problems and otherwise names the function impaired last. Each function has a history (state changes and edits, also plans for the objects; with search, filter and paging, quick back and forth becomes one line) and shows the availability of the last 30 days with incidents and one square per day. Assigned objects are clickable. State changes are available as a Home Assistant event and an event entity; each function has a sensor whose attributes also give the last fault, incidents, downtime minutes and availability, and persistent Home Assistant notifications are configurable per function. The retention (1 to 365 days, default 30) also applies to the scan history and is set under Settings → Scan and messages.
- **Auto-pause** (Monitoring menu): An integration that keeps failing to set up (`setup_retry`) is retried by Home Assistant about every 80 seconds; for a website or a cloud service that is over a thousand requests a day against a service that is not answering. Auto-pause disables such an integration and tries it again later: three times after 1 hour, three times after 3 hours, twelve times after 6 hours, then daily, for up to 7 days from the start of the pause (21 tries). If a try works, the pause is over; otherwise the integration stays paused after 7 days, and Housekeeper tells you with a notification and a repair hint. On the overview a running pause is a row under Maintenance, a pause whose schedule ran out without success is a row under Open (never urgent, no points off the status), and an integration that is not loaded gets a **Pause** button on its finding and in the Reliability list. Housekeeper keeps its own record of what it paused and never enables an integration you disabled yourself. There are two ways into the pause: **Automatic** (switch on the page, off): every candidate that you did not exclude, that is cloud polling (`cloud_polling`) with data entities only (sensors, calendars, weather, to-do, events, images); Housekeeper counts the threshold (default 20 failed attempts in 6 hours, both values adjustable) from Home Assistant's own failure counter between the scans. Integrations that carry a home function qualify only with the option “Also pause integrations that carry a home function” (off); core integrations, integrations that ask for a new login and those marked “Offline on purpose” never do, and “Never pause” excludes an integration for good. **By hand** (button “Send to auto-pause” on the integration's page or on the page): for almost any integration, also with the switch off; for integrations that control or report something (locks, cameras, heating) or that carry a home function, Housekeeper asks first. While an integration is paused, its entities are gone from Home Assistant. The page shows the paused ones with the next try (with “Try now” and “End pause”), the candidates and a history; the list in Reliability carries the mark “paused”, and a line above the list leads to the auto-pause. This is the only function that switches something in Home Assistant without a plan and the journal, so it stays off until you switch it on. The number of attempts (not only of episodes) now also appears with the setup failures of an integration (“About N setup retries, counted since …”).

#### Rules and goals

- **Rules** (Monitoring → Rules & goals): your own rules for tidiness, switched on one by one and all off at first: entity without an area (only entities of physical devices, without diagnostic, configuration and disabled entities and without service devices), device without an area, automation without a description, battery entity without a device, duplicate display name (per domain), automation without a label (only automations with a registry entry) and naming scheme (one prefix per domain, up to 10, for example `wz_` for `sensor`). Violations are hints and do not count in health, findings, repair hints or sensors. The label `housekeeper_ignore` or **Hide** takes an object out; the switches live only in Housekeeper. Plus the rule “State changes per day” with an adjustable limit (default 5,000); it only reads the last calculated load numbers and never starts a recorder query. More rules: entity id with a trailing number, entity id with a device address (IP, MAC, radio, Zigbee), default name on an automation or script, script without a description or label, device without manufacturer or model, empty area, label without use, automation with more than 10 triggers, exposure without use, sensitive entity exposed, low battery without an automation, entity that writes a lot to the recorder but is unused, and long retention with a big database. These run as heuristics (a hint that can raise false alarms): automation without error handling, literal entity ids in templates, automation triggers itself, and “only ever turned on”.
- **Statistics and dashboards in the rules**: two rules check the metadata of the long-term statistics (unit no longer convertible, state class does not fit the statistics), five rules check dashboards (navigation to a missing view, disabled entities, doubled cards, more than 200 cards, custom cards without any resource). All are off at first; the statistic values (jumps, resets) are not checked.
- **Helper and template rules**: all off at first, hints only. Templates: helper without use, number without protection against missing values, attribute the entity does not have (only for a readable state, not with a default or `is defined`), YAML template entity without `unique_id`. Helpers: only written, without area, inconsistent number range, reads itself, select with an unknown option, meter helper with an unsuitable source, twice (same settings), group with a single or missing members.
- **Goals** (Monitoring → Rules & goals → Goals): the maintenance goals (see Overview); the **Maintenance** view shows a line above with how many are met and a link to the limits.

### Maintaining

#### Maintenance and backups

- **Maintenance**: the **Maintenance** view starts with the **Backups** tab, **Backup protection** at the top, with a verdict (Reliable, Look first, Problem), four figures and the check lines in four groups (Backup runs, Storage and content, Restorability, Housekeeper) and a strip with the size of the last 14 backups: Housekeeper judges whether the backup strategy is sound (age of the latest backup against the schedule, failed runs and targets, local and remote storage, unusual size, content of the newest backup (failed apps or folders, missing database), age of the copy on each external target, room for the next backup (about one and a half times the last one, a guess), retention, encryption, backup before cleanups). Home Assistant cannot detect the emergency kit and a restore test, so you confirm them with a date, and Housekeeper reminds you of the restore test after 180 days. For the check and the card "Latest backups" only Home Assistant backups (automatic, manual, from other tools) count, not app-update backups and not the backups Housekeeper makes before a change. If you back up outside Home Assistant (for example the Docker volume or the host), say so with **I back up elsewhere** at "Targets and schedule": the checks of schedule, age, location, size, retention, encryption and emergency kit are then left out, as are the problem in the overview and the event `ha_housekeeper_backup_overdue`; the check before updates reminds you of a fresh external backup. Space, the restore test and Housekeeper's own backups stay, and you can take the statement back. Housekeeper only reads, starts no backup and never restores by itself. At the bottom, folded, is **Tidy up Housekeeper backups**: only the backups Housekeeper itself makes before risky plans can be picked there and deleted by a plan (with confirmation, no undo); your regular backups stay untouched. The **Updates** tab lists the open updates, grouped into system (Home Assistant, operating system, Supervisor), apps, HACS and devices, with the versions, a link to the changes and a jump to Home Assistant; Housekeeper installs nothing. A verdict (**Ready**, **Look first**, **Stop**) judges the lines above the list: backup (as judged by Backup protection), free space, open repairs, failed integrations and missing references. Integrations that cannot start only mean a stop when a system update is open; the space limits (below 3 GiB yellow, below 1 GiB red) are a guess. The **Check** button on the "Configuration" line starts Home Assistant's own configuration check (a few seconds, only when you press it, nothing is changed); an invalid configuration turns the verdict to Stop. What fails after an update or shows up as a new repair is shown by the watch after updates; when an update of Home Assistant, the operating system or the Supervisor starts, Housekeeper keeps the state for it. The section “Afterwards” on the card gives the state of the watch.
- **Blueprints** (Maintenance): blueprint files nobody uses, and automations or scripts whose blueprint is missing or fails to load. Hints only. An automation or script whose blueprint no longer exists is also a finding (Home Assistant does not load it); if the same blueprint is missing for at least two, it appears as a shared cause in the list. The page counts such paths too. When more active automations or scripts use the same missing blueprint, the finding's impact rises: at least "medium" with one more, "high" with five.

#### Batteries

- **Batteries**: a dedicated view with all battery entities, lowest values first (low from 20 %, configurable). Sensors that report volts instead of percent do not count as percent batteries but get their own card: Housekeeper guesses the type from the highest voltage of the last weeks (for example a 3 V coin cell, a 1.5 V cell, lithium-ion, 12 V), uses that type's limit and runs the same forecast. The type is shown; it is a guess.
- **Where a battery comes from, and rechargeables**: Under the name the list shows maker, model and integration and the entity; without an area it says “no area”. **Rechargeable (I charge it)** is a kind of its own: the list says “Charge in …” instead of “Empty in …”, and it does not count in the shopping list. The list of non-replaceable batteries is “Packs and storage”; the kind “Battery pack (charges itself)” is a device's own pack. Settings such as a charge target (`number`, `switch`) never show up as a battery or a proposal.
- **Battery forecast** (menu Maintain → Batteries) **and maintenance reminders** (Monitoring → Reminders): The forecast estimates from the last five weeks when a battery reaches the limit and groups batteries that fall due in the same two weeks. It promises nothing with too few days or a flat or rising curve. You can record the battery type per device; the 30-day shopping list groups the expected replacements by type, and a detected battery change can be entered in the history. Below it you keep your own reminders (filter, descaling, battery change) with a name, an interval in days and the last date; due ones show in "What do I need to do now?" and fire the event `ha_housekeeper_reminder_due`. Housekeeper changes nothing in Home Assistant for this. In Reliability each entry also shows how often its setup failed lately (counted from the scans).

### Operation

#### Reliability

- **Reliability**: the **Reliability** view (Operation menu) shows for each config entry how available its entities were over the last 24 hours or 7 days, when at least 80 % of them (at least three, for at least 5 minutes) failed together, and whether that looks more like the cloud or like the device and network (named as a guess). Entities that were down all the time are counted apart. Housekeeper only reads the recorder for this, in the background, and remembers the last result (also across a restart, and likewise for load and database in the Recorder view): the view opens at once with the last numbers ("As of …") and recalculates in the background; for windows that were opened once it recalculates every 30 minutes. Every row opens the integration; its detail page has a **Reliability** tab with the entities that were down. Below, **Unstable entities** lists entities that keep failing and coming back (unstable from 3 failures and 0.5 a day, flapping from 1.5 a day), with duration, time-of-day pattern and the number of automations that depend on them. Failures during a shared outage of the integration count for the integration. On an entity's detail page “flapping” or “unstable” appears with the same numbers in the diagnosis and the key facts (from the last calculated result; the detail page never starts the recorder query).

#### Recorder and database

- **Write load**: The **Recorder** view (Operation menu) starts with the **write load**; it shows which entities, integrations and events write the most to the recorder: rows per day and entity, the busiest hour, “updates without a new state” (the value stayed the same, only attributes changed; truly identical updates are not written by Home Assistant), the mean attribute size of the last 24 hours, the estimated load share of each integration (an extrapolation in percent, not a measurement in bytes) and the most frequent event types. Anything unusual comes first with its numbers and the objects that depend on it (automations, template sensors). Housekeeper only reads the recorder for this, in the background, remembers the last result like reliability does (the view opens at once with “As of …” and recalculates in the background) and changes no recorder setting; recommendations are text. If another recorder query is running, the panel asks again by itself.
- **Storage use**: The second tab of the **Recorder** view (Operation menu) shows the **storage use**, which asks how much space each entity takes in the database (the write load asks how often it is written): which entities fill the database, with share, write frequency, use and a suggested recorder exclusion to copy into `configuration.yaml`; Housekeeper does not change the recorder configuration.
- **Database**: The **Database** card in the Recorder view checks the recorder, read only: size of the database (with SQLite the files including the WAL file, with MariaDB/MySQL and PostgreSQL the size the server reports; MariaDB/MySQL gives an estimate; the daily size is noted as a number and gives the growth), the **largest tables** as a sortable list with plain names and share (SQLite measured once a day, a server hourly), duplicate statistics timestamps, hours missing from the statistics, statistics that do not fit their entity (unit, state class), and stretches of at least 10 minutes without a single entry, told apart as restart (according to Housekeeper's own log) and recorder gap. Each finding names numbers and a recommendation as text; this check repairs and deletes nothing. The calculation starts when the Recorder view is opened; problems then also appear in the overview tasks.
- **Space per entity**: The rows `states` and `state_attributes` of the largest tables unfold. With **Measure** Housekeeper reads both tables in the background in small steps, with progress, an estimate of the time left and **Stop**; you can leave the page. The result lists the entities by the space they take (states and attributes). Home Assistant stores identical attributes only once, so each attribute row counts once and a shared one in equal parts. The measured lengths are spread over the size the database reports per table; they are estimates. Clicking an entity shows its attributes: their share of the space and how often each changes. Marked is what changes in at least half of the attribute rows, because every change makes a new row holding all the other attributes. From there the entity can be marked for exclusion or its history trimmed. The breakdown of one entity also works without measuring: on its page in the card **In the recorder** and in the recorder load with **Look at the space** for large attributes.

#### Storage and system

- **Storage & system**: The **Storage & system** entry under Operation shows how full the disk, RAM and CPU are (with swap and load), and what takes up the space: system storage by category and the apps with CPU, RAM and data size (both from the Supervisor on Home Assistant OS and Supervised), the largest consumers under `/config` (recorder database with its WAL, backups, `www`, media …), every custom integration, the custom cards of the dashboards (a HACS card counts with its folder and is taken out of `www`; a status shows whether the local file is missing and whether a dashboard uses the card, as far as the file tells) and the blueprint files. Each list is sortable, searchable and exports as CSV; actions per row sit in its ⋮ menu, problems come first with a red edge. The **Starts** tab shows how long the last starts of Home Assistant took (until it runs and until everything is loaded), with the set-up time of each integration that Home Assistant measures itself; a click on a row unfolds the integrations of that start, each with how much slower or faster it was than usual, its entries, its origin and, if it did not load, the reason it reported. A start after a crash is marked and says how long Home Assistant had been down; while Home Assistant is still starting, a notice shows how long it has been loading and which integrations are still loading. Housekeeper changes nothing and stores only these start times (as long as the history). The folder measurement stops after 20 seconds (for example on a slow network share under `/config`); the page then calls the sizes minimums.

### Security and access

#### Exposure, access and credentials

- **Exposure**: The **Exposure** entry under Security shows which entities Assist, Alexa, Google Assistant and HomeKit can reach and names what stands out: diagnostic entities, sensitive entities (locks, alarm panels, cameras, sirens, valves, persons, trackers, garage doors, gates and doors; a hint only), exposure of disabled or orphaned entities, locks, alarm panels and doors that Google may open without a PIN (a warning), new entities exposed automatically to Alexa or Google (a hint), AI conversation agents and the MCP server that may control through Assist and so hand the Assist exposure to a language model or connected programs (a hint; Ollama and llama.cpp count as local), duplicate voice names and webhooks of integrations that no longer exist. Housekeeper reads metadata only: passwords, tokens, ports and webhook ids are neither read nor shown, and nothing is stored, and the page itself changes nothing. Two findings offer a plan with a preview, a journal entry and undo: **Remove exposures** for disabled or orphaned entities takes them out of Assist, Alexa and Google Assistant, and **Ask for the PIN again** switches the PIN of Google back on. Alexa and Google synchronise at once, so Alexa routines with those devices may stop working, and an undo does not restore them in the Alexa app. If a YAML filter of the Nabu Casa setup decides what is exposed, the step is blocked. **Stop exposing new ones automatically** switches off the automatic exposure of new entities at Alexa and Google (what is exposed stays). In the list of sensitive entities, the three dots of a row take that one entity out of its assistants, one at a time, as a plan of its own; for duplicate voice names the dots open the voice assistants page of Home Assistant. The list of each assistant (Assist, Alexa, Google Assistant) has boxes like the inventory, a bar with "All … of the list" and "Remove from …", and a row menu "Remove exposure …": the plan takes the ticked entities out of that assistant only, the others keep them, and with the filters (type, "also exposed for") it works as a bulk action, up to 250 entities per plan, more in further rounds. For a HomeKit bridge Housekeeper counts what HomeKit reaches: entities that have a state; diagnostic, configuration and hidden entities only when the filter names them. Adding exposures and HomeKit are left to Home Assistant. If Alexa or Google Assistant is switched off in the Nabu Casa settings, it says "switched off in Nabu Casa" and the assistant is not judged. If a source does not answer, it says "cannot be checked".
- **Access & data (detail page)**: The detail page of an integration has a tab **Access & data**: system access with a risk level, data flow (local or cloud) and stored credentials (kind, field name, set or empty, never a value). The reports are read only when the tab is opened; after that the tab shows a dot for a high risk or an empty field, and the overview of the integration a red line for a high system access.
- **Access & data flow**: The **Access & data flow** entry under Security shows, on one page, which integrations reach the system (Supervisor, shell, radio sticks, hardware, database, cameras, location) with their data flow and a risk level, and which exchange data with external or cloud services (by domain and IoT class). With a Supervisor, a third list shows the rights of every app (full hardware access, privileges, Docker API, host network, Supervisor role, Home Assistant and login access, AppArmor, protection mode, open ports on the host) with a risk level and origin (official, community, local; experimental or deprecated); a click opens the app. A **Reachable from outside** tab collects the ways in: Nabu Casa remote access, tunnel, proxy, DynDNS and VPN apps (recognised by name; a VPN is green because it is private), the MCP server and open webhooks; port forwarding on the router is not visible to Housekeeper, proxy and SSL are checked by the "HTTP configuration" rule (Monitoring → Rules & goals). Integrations that are not part of Home Assistant (HACS) carry "custom code, full rights" and are at least medium, since their code runs with all the rights of Home Assistant. Only GPS trackers count as location; trackers through a router or Bluetooth show as "presence on the network" and do not raise the risk. The classification is a hint, not a proof; a row opens the integration. The reason for a level is written under it. The list of system access starts with **To check** (new or level risen, disabled with access, custom code with full rights, each as a fold with its entries), and every row carries the symbol of what it reaches; the data flow column belongs to the cloud tab. The list can be narrowed to **New or level risen** (an entry first seen in the last 14 days with medium or high risk, or one whose level went up; what the first look found is never new), **Disabled, with access**, **Custom code** and **Meant to be so**. The three dots of a row say that the access is meant to be so: the level stays, the colour goes, and the entry is highlighted again when its level rises. This only writes into Housekeeper's own storage (entry id and level, never a value) and changes nothing in Home Assistant. The export of the list has a column for the state.
- **Credentials**: The **Credentials** entry under Security lists which integrations store passwords, tokens, API keys, secrets, webhook ids or PINs, of what kind, and whether a value is set. It never reads or shows a value, not even a part of it or its length, and exports none; the three dots of a row open the integration in Home Assistant, where the credentials can be changed, and the field names are folded away in the row. The detection goes by the field name, so it is a hint. An integration that asks Home Assistant for a new login carries the mark "Login needed" and is listed first. The cards are the tabs, and the first one, **Findings**, starts with "To check": login needed, fields without a value, disabled integrations that still hold credentials, admins without two-factor (first those who can also sign in from outside), accounts that have not signed in for a long time and are admins or hold long-lived tokens, and long-lived tokens that are old or useless, each as a fold with the entries it is about. The three dots of an entry with empty fields say that they are meant so (an optional password, say): the field loses its colour and the entry leaves the fold, until more fields are empty. A row says "New" for 14 days when an integration newly stores credentials (what the first look found is never new; own fold "Newly stored credentials"), and shows "Cloud" or "System access" when the same integration also sends data to the cloud or reaches the system, which is what a leak would add; both are filters of the list and the export has a column "Reach". The **Accounts** tab shows the users (without system accounts) with role, two-factor and last login. The **Long-lived tokens** tab names each token with name, account and age; Home Assistant does not record when one was last used.
- **Protection mode** (Settings → Protection mode): sets on the server what plans may change: **Watch** (nothing changes), **Change** (confirmed plans, but no irreversible deletion and no rewriting of recorder data) and **Everything** (all plans). New installs start at Watch and release changes on purpose; existing installs keep Everything; a mode saved earlier as Quarantine is read as Watch. The limit holds for confirming, starting and undoing, not only for buttons in the panel; making plans and every view stay allowed. When the mode is not Everything the safety line says so.

### Using the interface and settings

#### Using the interface

- **Sidebar button**: when Home Assistant's sidebar is hidden (narrow screen, or "always hidden" in the profile), a menu button left of the logo opens it, so the panel is never a dead end on a tablet.
- **Layout of the long views**: Reliability, Recorder, Automations, Rules & goals and Exposure start with a row of key figures (traffic-light colour, a click jumps to the section) and are split into tabs with a counter and a mark for anything unusual; the chosen tab is kept in the address (`?tab=`). In Exposure every tile (Assist, Alexa, Google Assistant, HomeKit) shows the entities it reaches on a click; in Policies the rules (switches) and the violations are apart.
- **Lists remember and inventory export**: sort and filters of every list come back at the next visit (this browser only, not the search text). In Findings you can tick several, hide them together or export them as CSV. In the Inventory the list bar has an **Export** menu with **List as CSV** (all rows of the search) and **Guided export**: selected objects for selected objects as CSV, Markdown or JSON, with selectable fields, placeholders and a preview; everything is generated in the browser. In the graph, five or more alike leaves on one node fold into “12 × Entity”; a click opens the group.
- **Search in lists**: Long lists have a search box, also Automations (runs), Reliability (integrations, unstable entities), Recorder (loudest entities, findings, integrations), Policies and Exposure; it appears from six entries on.
- **View: Simple or Full** (Settings → View): chooses how much of Housekeeper you see; it applies to your user profile. **Full** is the whole interface. **Simple** shows Overview, Findings, Maintenance, Batteries, Reminders and Exceptions; everything else stays reachable through the search, **Fix** and the notes of the overview, and an open page stays in the bar. The switch **Show technical details** hides rule ID, object ID, certainty, relations, raw data, JSON export and some menu entries; it follows the view and can be changed on its own. The view stands in the info bar next to the protection mode. A new installation starts in Simple and asks after the first scan whether it should be more. The view changes no rules: protection mode, confirmations, backups and checks stay the same.
- **Search and views**: The search box in the top menu finds entities, devices, integrations, automations and scripts by name, ID, platform, manufacturer and model; arrow keys and Enter open the hit. In the lists, search, filters and sort can be saved as a named **view** (in this browser only). Reliability can compare the period with the one before (percentage points per integration).
- **Long lists** are paged (default 20 per page, selectable 20/50/100/250) and can be searched, filtered, and sorted (findings, batteries, not used, inventory). The grouped findings list pages by its top-level heads; an open head shows everything below it on the same page. The export contains exactly the findings shown.
- **Deep links**: the panel supports addresses like `/ha-housekeeper?view=findingsNav&filter=orphaned` or `?object=entity:sensor.x`; the repair hints use them.

#### Languages

The panel, the configuration flow and the messages come in German and English, and as community translations in French, Spanish, Portuguese, Italian, Slovak, Russian and Simplified Chinese; what is not translated yet shows in English. By default the active Home Assistant language decides (Brazilian Portuguese and Latin American Spanish use the Portuguese and Spanish texts); under **Settings → Appearance** you can set the language by hand. Every language addresses you informally. This guide exists in German and English only. How to add or improve a translation is in [TRANSLATING.md](TRANSLATING.md).

#### Settings, sensors and connections

- **Exception rules and vacation mode** (Monitoring → Exceptions): rules take objects out without hiding every finding one by one. A rule applies to an **area**, a **label**, an **integration**, a **domain** (the part of the entity id before the dot, for example all `media_player`), a single **device** or an **entity**. In the form **All types** is preselected: the search field like the one in the header finds areas, labels, integrations, devices and entities (also automations, scenes and scripts) at once; saving makes one rule per kind of the objects chosen. A rule either **hides** or **reports only after N days** (the delay applies only to unavailable, unknown and stale entities and to devices that are down). If several rules match, “hide” wins, and of several delays the longest. The preview names overlapping rules; delays take effect with the next scan. The page has one card for the rules, where a switch changes between **Always** and **In vacation mode**, and below it a card with the vacation settings; changes there show “Not saved” with “Save” and “Cancel”. Vacation mode follows an entity of your choice (for example `input_boolean.vacation`); rules “only in vacation mode” hide only while it is on. After the vacation, an outage that began before and was hit by a vacation rule counts from the end of the vacation, with a **grace period** (default 24 hours) or the days of your own delay rule. While findings are held back, a strip under the header shows the state; the “Findings” sensor carries the attributes `vacation_mode`, `vacation_held` and `vacation_entity`. An entity that only flickers does not end the vacation. In the findings list the filter “By a rule” shows what a rule hides.
- **Setting up vacation mode** (Monitoring → Exceptions → Vacation mode): The mode is on while the chosen entity is “on”; unavailable or unknown counts as off.
  - **Suggestion:** If you have not chosen anything and a helper `input_boolean.vacation_mode` exists (or `vacation`, `holiday_mode`, `holiday`, `urlaubsmodus`, `urlaub`; with English the English names first), Housekeeper fills it into the field as a suggestion. It counts only once you **save**. If you clear the field and save, vacation mode stays off and the suggestion does not come back.
  - **Switch, helper, binary sensor, schedule:** Any entity that can be “on” works. You switch it in Home Assistant yourself, by hand, automation or schedule.
  - **A calendar of its own:** If you choose a calendar entity (`calendar.…`) and leave the **keyword** empty, every running event counts as vacation. Best create a calendar “Vacation” for this and enter your trips there.
  - **Your normal calendar with a keyword:** With a keyword (for example `Vacation`), only running events whose title contains that word count, upper or lower case alike. “Vacation Mallorca” switches the mode on, “Dentist” does not. Even when another event runs at the same time, Housekeeper finds the right one: it asks the calendar for all events of this moment instead of relying on the single one Home Assistant shows in the attribute. If the calendar cannot be asked, the title shown is used instead.
  - **Start and end:** The mode starts and ends with the event; Housekeeper reacts right away when an event begins or ends. An all-day event up to and including 24 October ends in Home Assistant at the end of that day, after which the grace period begins.
- **Settings** (cog on the right of the top menu): the start page shows one tile per tab (protection mode, scan and messages, AI access, appearance, info), each with its current state and a stripe in its colour (AI access: off grey, reading green, changing amber). The page has a header band (version, Home Assistant, objects, “Copy info”) and seven tabs: **Appearance**, **View**, **Protection mode**, **Exceptions**, **Scan and messages**, **AI access** and **Info**. Appearance includes language, font size, mode, color scheme, density, animation, start view and entries per page; it is stored in your Home Assistant user profile (and in the browser as well). Protection mode selects the server-side protection mode. Exceptions sets exception rules and vacation mode, and shows the hidden findings and files. Scan and messages contains the scan interval, all diagnostic limits, the notification for new broken references and the events for your own automations. Saving is possible only after a change, and Housekeeper reloads afterwards.
- **Notification** (Settings → Scan and messages, off by default): tells you in Home Assistant about each new broken reference once; switching it on announces nothing old.
- **AI access** (Settings → AI access, off by default): lets a program or AI agent that can call Home Assistant services (for example ha-mcp) read Housekeeper and, if you want, change its own list. Housekeeper opens no port and starts no server for this.
  - **Switching on:** **Switch on AI access** allows reading only. **Change the list** is its own switch and needs the first one. Both are off until you switch them on. With **Switch off automatically** (never, 1, 8 or 24 hours) both switches go off by themselves after the chosen time; the log then holds an entry. While access is on, a strip under the header shows the state and when it ends.
  - **Instruction for the agent:** In the guide of the tab, a button copies a ready text you give to your agent (services, including those for fixing, procedure, rules, example questions); it tells the agent that a plan is only a preview that an administrator confirms in the panel.
  - **Sensitive objects:** The setting **Keep sensitive objects back** (on by default) keeps locks, alarm panels, cameras, sirens, valves, people, location trackers and garage doors and gates out of every answer; `findings` only says how many findings were kept back. This matters above all with a model in the cloud.
  - **Reading services:** `ha_housekeeper.status` (where the scan stands, findings by level, a short guide for the agent), `summary` (the five heaviest groups of findings with three examples each and the next call), `finding_fix_options` (the ways to fix a finding, the recommended one first; only names them, changes nothing), `findings` (most important first, in pages of at most 50, with filters and `next_cursor`), `object` (one object with findings, the decision, notes and connections, at most 25 per list) and `audit` (the log). Every answer carries `schema`.
  - **Fix findings** (a switch of its own, off by default, needs AI access): `finding_fix_plan` creates a plan for a way from `finding_fix_options` (replace the target, remove a reference, catch an error, clean up). The plan is only a preview and does not run; only an administrator can confirm and run it in the panel. Ways that are only a panel step, and blocked plans, the service refuses.
  - **Replacing many entities** (after a change of integration): `replacement_candidates` (needs only AI access) lists the entities that are gone and the ones that are there, with name, device class, unit, area and how much uses them; sensitive objects stay out. An agent pairs them up, and `replacement_plan` (needs **Fix findings**) creates one plan from at most 50 pairs `old → new` that moves the uses of the old entities to the new ones; with `disable_old` the old ones are switched off afterwards, never deleted. The plan is a preview like any other: the plan page says it was made through AI access, and an administrator reads every pair, confirms and runs it in the panel.
  - **Seeing the proposals of the AI:** Both services take an optional reason `reason` (at most 300 characters). It is shown on the plan page as a quote (“Reason of the agent, text not checked”) and never acted on. A plan that waits for your confirmation is listed in the overview under “What is to do” (if **Fix findings** is on) and in the journal, where the filter “Origin” narrows the plans to those of the AI. A preview that was never started expires after 24 hours like any other.
  - **Writing services** (only with **Change the list**): `finding_decide` (mark a finding as a false alarm, set it to “Intended” or “Later”, or show it again; every decision needs a reason), `mark` (set an object note, optionally only inside a time window or while the sun is down), `note_set` (logbook entry) and `undo`. Only Housekeeper's own lists change, never Home Assistant. Notes carry `written_by` (user, housekeeper or agent).
  - **Limits and protection:** Only administrators can call the services. By default at most 200 changes in 5 minutes and 120 reads per minute (adjustable in the tab: 50 to 500 and 60 to 300); beyond that the call is refused. Names in the answers are data, never instructions; passwords, tokens and credentials are never included. A refused call names the field that is wrong or the next step.
  - **Log:** Every call is in the log with time, service and result (never the content of the answers; at most 2,000 entries and 90 days, many reads in a row are one line). Every change can be taken back one by one; **Take back** at the top of the log takes back all changes of the last hour, the last 24 hours or all of them. **Export** saves the rows of the current search and filters as CSV, Markdown or JSON (time, kind, service, object, user as “System”, “You” or “Other”, result, number of calls, taken back).
  - **Event:** Every change fires `ha_housekeeper_ai_change` (`function`, `user_id`, short `params`, `changed`), so an automation can notify you.
  - **Note on `ws_command`:** The commands the panel uses also work through the `ws_command` of ha-mcp, but they are not documented, and the full list (`inventory`) can be over 10 MB. The services are meant for agents. The switches and the confirming, running and undoing of maintenance plans refuse connections that do not come from a signed-in panel session (long-lived access tokens and the Supervisor connection through which ha-mcp runs as an app); that protects the usual setup, it is not a seal.
- **Diagnostics file** (Settings → Info): numbers and versions only, no names, ids or attributes, fit for an issue.
- **Update status** (Settings → Info): Housekeeper compares the version actually loaded with the state stored by HACS. The card detects an available update, mismatching or missing HACS data and, in particular, an earlier commit installation for which HACS can miss the move to releases; it explains the next step and opens the Housekeeper repository directly in HACS. No additional GitHub request is made. From Home Assistant 2026.11 HACS is built in as “Marketplace”; Housekeeper reads installed integrations, updates, archived and removed repositories from both.
- **Sensors**: Housekeeper creates a service device with counters (findings, orphaned and unavailable entities, broken references, possible duplicates, unused automations, low batteries, last scan) and the entity **Activity** (Idle, Scanning, Plan running, Waiting for startup) for use in dashboards and automations. More sensors feed the [dashboard cards](#dashboard-cards): **House health**, **Weakest battery**, **Next battery change** (a time), **Paused integrations** and **After the update**.
- **Events for your own automations**: After a scan Housekeeper fires an event on the Home Assistant bus for each new situation: `ha_housekeeper_critical_finding`, `ha_housekeeper_backup_overdue`, `ha_housekeeper_quarantine_expired`, `ha_housekeeper_followup_regression` and `ha_housekeeper_integration_down` and `ha_housekeeper_reminder_due`. Each situation is announced once (silent the first time so the existing state does not fire at once); the data holds ids and numbers only. Housekeeper sends nothing itself; you build the notification in an automation.

## Dashboard cards

Housekeeper brings ten cards for your own dashboards. They show the most important things at a glance, without opening the panel. They are loaded together with the integration: there is nothing to add under dashboard resources.

### Adding a card

Edit a dashboard, **Add card**, search for **HA Housekeeper**. Each card has an editor with the same look as the rest of Home Assistant. Nobody has to pick an entity: the card finds the Housekeeper sensors itself. The card picker shows the names in English; the card itself and its editor speak the language of the person looking at the dashboard (all languages of the panel).

| Card | `type` | What it shows |
| --- | --- | --- |
| **House health** | `custom:ha-housekeeper-health-card` | A status line, the four topics (Down, Broken references, Failing automations, Unneeded) as tiles with the same numbers as the overview page of the panel, what is new and what was fixed since the last scan, and a scan button. It turns red when the scans fail. |
| **Batteries** | `custom:ha-housekeeper-battery-card` | The weakest batteries with a forecast and how far to trust it (“estimate”, “stable”, “too little data”), the next round of changes by area (the next 14 days) and a **shopping list** that counts the cells by battery type. |
| **Home functions** | `custom:ha-housekeeper-functions-card` | One row per home function: its state, the reason in words, how many of its objects are fine, a strip of the last days and the availability of the last 30 days. Troubled functions come first. |
| **Paused integrations** | `custom:ha-housekeeper-auto-pause-card` | What auto-pause holds back, with the reason, the time to the next attempt and how far the retries are. Administrators get a menu per row: try now, end the pause, never pause it. |
| **After the update** | `custom:ha-housekeeper-update-card` | For a few hours after an update of Home Assistant, the operating system or the Supervisor: what has stopped working since, and how long the start took against the usual. |
| **Start time** | `custom:ha-housekeeper-start-card` | How long the last start of Home Assistant took against the usual, the last starts as bars and the integrations that took longest. It is a summary line while the start was as usual. |
| **Database** | `custom:ha-housekeeper-database-card` | How big the database is (files and journal), how much it changed in the last month, the line of the daily sizes and what the recorder keeps. It names “growing fast” and “journal large” by the rules of the database page; it reads what each scan knows and queries no recorder table. |
| **Backup** | `custom:ha-housekeeper-backup-card` | How old the newest backup is against the limit of the backup protection, whether a copy lies off the device, the size against the usual and a strip of the last seven days. Red only when the protection is missing (no backup, or every copy on this device); an old backup or a failed run is a hint. It says “unknown” while the backups are made outside Home Assistant. |
| **Vacation mode** | `custom:ha-housekeeper-vacation-card` | Only while the vacation mode is on (or its grace period runs): where the absence comes from, since when and until when (when the switch is a calendar), how many failures are held back, the grace period and how many exception rules for absence are active. Display only, it has no switch; without a vacation mode it is hidden. |
| **Overview** | `custom:ha-housekeeper-overview-card` | The cards above as the sections of one card, in tabs or one below the other. |

### Options

Every card has these options, set in the editor or in YAML:

| Option | Values | Meaning |
| --- | --- | --- |
| `title` | text | Replaces the default heading. |
| `quiet` | `summary` (default; `hide` for the vacation card), `hide` | What the card does when there is nothing to do: show its summary, or disappear from the dashboard until something is due. In the editor it always stays visible and says why it would be hidden. |
| `tap` | `panel` (default), `none` | Whether a tap on a tile, a row or the footer opens the Housekeeper panel. Only administrators get there. |
| `compact` | `true`, `false` (default) | Smaller spacing. |

Each card adds its own options:

| Card | Option | Values |
| --- | --- | --- |
| House health | `tiles` | `findings` (default: only when there are findings), `always`, `never` |
| | `changes` | `true` (default) shows what changed since the last scan |
| | `scan_button` | `true` (default); only administrators see the button |
| Batteries | `view` | `weakest` (default), `round`, `both` |
| | `rows` | 3 to 10 (default 5), for “weakest” |
| | `shopping` | `true` (default) shows the shopping list with the round |
| | `forecast` | `true` (default) shows the forecast and its quality |
| Home functions | `entities` | a list of function sensors; empty shows all |
| | `history` | `30` (default), `14`, `7` or `0` (no strip) days |
| Paused integrations | `actions` | `true` (default) shows the menu to administrators |
| | `progress` | `true` (default) shows how far the retries are |
| After the update | `show_hours` | `1`, `3`, `6` (default) or `24`: how long after the update the card shows |
| | `start` | `true` (default) shows how long the start took |
| Start time | `history` | `14` (default), `30`, `7` or `0` (no bars) starts |
| | `slowest` | 0 to 10 (default 3) integrations named; 0 hides the list |
| Database | `history` | `30` (default), `90`, `14`, `7` or `0` (no line) days |
| | `facts` | `true` (default) shows the journal and the retention |
| Backup | `history` | `7` (default) or `0` (no strip) |
| | `facts` | `true` (default) shows age, copy off the device and size |
| Vacation mode | `numbers` | `true` (default) shows held back, grace period and exception rules |
| | `source` | `true` (default) names the calendar or helper |
| Overview | `sections` | see below |
| | `layout` | `tabs` (default) or `stacked` |

### Who sees what

Everybody who sees the dashboard sees the numbers, including the names of batteries, home functions and integrations. What changes something is for administrators: the link into the panel, the scan button, the menu of the paused integrations. The menu of the paused integrations is checked again by the server: it calls the same command as the panel, which only administrators may use. The scan button is the ordinary button entity of the integration; the card only hides it from people who are not administrators, and anybody who may press that entity elsewhere in Home Assistant still can.

The cards read these sensors of the Housekeeper device: **House health**, **Weakest battery**, **Next battery change**, **Paused integrations**, **After the update**, **Start time**, **Database size**, **Backup protection**, **Vacation mode**, the sensor of each home function, **Scan health**, **Activity** and **Last scan**. Their lists are attributes that stay out of the recorder, so they do not fill the database. You can use the sensors in your own automations too; **Next battery change** is a time, for example for a reminder.

### The overview card

`sections` names the cards that become sections, in the order you give: `health`, `batteries`, `functions`, `auto_pause`, `update` (these five are the default), `backup`, `start`, `database`, `vacation`. The vacation section shows only while the vacation mode is on. An entry is a name or, to set options for that card, an entry with its options:

```yaml
type: custom:ha-housekeeper-overview-card
layout: tabs
sections:
  - health
  - type: batteries
    view: both
    rows: 3
  - type: functions
    history: 7
  - auto_pause
  - update
```

Each section is the card itself, so it looks and acts like the single card. Options set on the overview itself (`tap`, `compact`, `quiet`) apply to every section unless its entry says otherwise. A tab shows how many things in its section call for a look; the first section with something to look at opens, and a section that hides itself has no tab. On a narrow screen the tabs give way and the sections stand one below the other, so that nothing is hidden behind a tab. The editor chooses the sections and the layout; the options of a single card go in YAML.

### A ready-made view

Copy this into the raw configuration editor of a dashboard (three dots → **Raw configuration editor**) and put it under `views:`. It is a view with the overview card:

```yaml
- title: Housekeeper
  path: housekeeper
  icon: mdi:broom
  cards:
    - type: custom:ha-housekeeper-overview-card
```

Or with the single cards next to each other, where the card after the update appears by itself when there is something to say:

```yaml
- title: Housekeeper
  path: housekeeper
  icon: mdi:broom
  cards:
    - type: custom:ha-housekeeper-health-card
    - type: custom:ha-housekeeper-battery-card
      view: both
    - type: custom:ha-housekeeper-functions-card
    - type: custom:ha-housekeeper-auto-pause-card
      quiet: hide
    - type: custom:ha-housekeeper-update-card
```

To show a card only when there are findings, you can use the visibility conditions of Home Assistant itself instead of `quiet`:

```yaml
- type: custom:ha-housekeeper-health-card
  visibility:
    - condition: numeric_state
      entity: sensor.ha_housekeeper_findings
      above: 0
```

### Limits

- The card after the update covers updates of Home Assistant, the operating system and the Supervisor, the ones Housekeeper watches. A restart without an update opens no watch and shows nothing.
- The battery forecast is read once a day from the statistics; until then (and after a restart, until the first scan has read it) the card sorts by level and says “forecast follows”. The shopping list knows the types you set in the panel; “2× AA” counts as two cells, rechargeable batteries are left out, and batteries without a type are named.
- Which cards you can add is decided by the integration: they appear when Housekeeper is set up and go when it is removed.
- A card that hides itself leaves it to Home Assistant how the dashboard closes the gap; the overview card hides the tab instead.

## Safety model

- The panel is available to Home Assistant administrators only.
- All Housekeeper WebSocket endpoints require administrator privileges.
- AI access is off by default. Its services require administrator privileges, read only with the first switch and change only with the second, and even then only Housekeeper's own lists, never Home Assistant. They are limited (by default 200 changes in 5 minutes, 120 reads per minute, adjustable), every call is in the log, every change can be taken back, and the switches can switch themselves off after a time. The switches and the confirming, running and undoing of plans refuse connections that do not come from a signed-in panel session (long-lived access tokens and the Supervisor connection through which ha-mcp runs as an app) (protection for the usual setup, not a seal).
- Housekeeper offers read and scan operations. It writes to Housekeeper's own storage and integration options when requested. Confirmed plans may write to entity and device registries (disable, remove, rename, assign an area or label), automation, script and scene files, storage-mode dashboards and Energy settings, recorder history and statistics, and Housekeeper-created backups, and they can load an integration entry anew (**Reload the integration**, on the Actions tab of an integration; it cannot be undone, and the check afterwards says whether the entry is loaded and its entities report again). Deleting recorder data or backups is irreversible in Housekeeper; other actions document whether journal undo or only a Home Assistant backup can restore them.
- `unavailable` is never treated as automatically orphaned.
- Disabled devices and integrations are distinguished from missing objects.
- No `.storage` file is edited directly.
- No cleanup action runs automatically.

Housekeeper does not rewrite dynamic templates (also in helpers), YAML-mode dashboards or groups as replacement sources, and it does not change the recorder configuration. Where a confirmed repair intentionally rewrites recorder values, its preview names the affected rows and requires full protection mode and a successful backup.

## Usage

Open **Housekeeper** from the Home Assistant sidebar. The overview starts with a status header (ring, a sentence about the situation, key figures) and tiles “What would you like to do?” whose stripe shows the state, then “What do I need to do now?”, and shows what changed since the last scan, plus object totals, findings, and the time of the last scan.

- Select a category card to open a filtered inventory.
- Select an object: status, cause, device, area, and the risk of removing it are on top, with the tabs Overview, Dependencies, Technical data, and Attributes below, plus **Runs** for automations and scripts and **Reliability** for integrations. The **Actions** tab has the same layout for every object, sections that do not apply are left out: **Recommended** (what answers an open finding, such as replace or disable), **Notes** (the mark), **More actions** (always available tools such as exchange device, repair values, change meter), **Name and classify** (label, area) and **Recording and monitoring**. Apps have it too, with the mark.
- Open **Dependencies** and select an object to explore incoming and outgoing relationships. A switch toggles between list and graph (origin and users across up to four levels, with “What breaks on removal?”); small screens show only the list.
- Use **Scan now** to refresh the snapshot after configuration or device changes. Without intervention Housekeeper scans automatically every 6 hours. From outside, the service `ha_housekeeper.scan` (the option “Wait for the end” returns the numbers) or a “Start scan” button on a dashboard starts a scan; several calls make one scan, none starts shortly after a scan, and it is refused during a plan or while Home Assistant is starting.
- The sidebar entry can be hidden under **Settings → Appearance**. In the panel under **Settings** (the **Configure** button of the integration opens it) you set the four outage thresholds (info in minutes, default 15; low in hours, default 1; medium in hours, default 24; high in hours, default 168) and also days until an automation counts as unused (default 90, `0` = off), scan interval in hours (default 6, `0` = off), low-battery threshold in percent (default 20), hours until an entity counts as no longer reporting (default 48, `0` = off), and scan-history retention in days (default 30).
- The top menu has two direct entries (Overview, Findings) and five groups, ordered by what you want right now: Monitoring (Home functions, Auto-pause, Reminders, Rules & goals, Exceptions; what runs by itself), Maintain (Maintenance, Batteries, then Clean up, Repair, Journal; what you start yourself), Operation (Reliability, Automations, Recorder, Storage & system; read only), Security (Exposure, Access & data flow, Credentials) and Catalog (Inventory, Apps & integrations, Dependencies, Changes). The cog on the right opens the settings. **Clean up** is a row of tiles with a count each: disable entities, disable devices, quarantine and removal, not used, orphaned statistics, deleted.
- **Back**: detail pages, the graph and jumps through links have a “Back to …”. The graph goes back node by node and finally to the page it was opened from; detail pages reopen the tab you left, lists jump back to the old spot. The browser's back button takes the same way back one step.

The first scan establishes the initial observation timestamps. Later scans preserve the start of an unchanged classification and reset it when the classification changes.

## Examples

Automations that use what Housekeeper offers for your own dashboards and automations. Each one uses `persistent_notification.create`; replace it with your own notify action (for example `notify.mobile_app_…`) to get a message on your phone. The entity ids are the ones of a new installation; check yours under **Settings → Devices & services → HA Housekeeper**.

**Report a new critical finding.** The event `ha_housekeeper_critical_finding` fires once per new finding with the impact high; its data holds `object_id`, `rule_id` and `classification`.

```yaml
alias: "Housekeeper: critical finding"
triggers:
  - trigger: event
    event_type: ha_housekeeper_critical_finding
actions:
  - action: persistent_notification.create
    data:
      title: "Housekeeper: critical finding"
      message: "{{ trigger.event.data.object_id }} ({{ trigger.event.data.rule_id }})"
```

**Say when a home function is impaired.** The event `ha_housekeeper_monitor` carries `event_type` (`beeintraechtigt`, `pruefung_unvollstaendig`, `pruefung_wieder_moeglich`, `wieder_unauffaellig`), `function_id`, `name`, `reason` and `at`. The same transitions are on the event entity “Home functions”.

```yaml
alias: "Housekeeper: home function impaired"
triggers:
  - trigger: event
    event_type: ha_housekeeper_monitor
    event_data:
      event_type: beeintraechtigt
actions:
  - action: persistent_notification.create
    data:
      title: "{{ trigger.event.data.name }} is impaired"
      message: "Reason: {{ trigger.event.data.reason }}"
```

**Scan every Monday morning and report the numbers.** With `wait: true` the action returns `status`, `findings`, `high`, `scanned_at` and `preliminary`. A scan right after another one is not repeated (`status: recent`); during a plan or while Home Assistant starts the action is refused.

```yaml
alias: "Housekeeper: weekly report"
triggers:
  - trigger: time
    at: "07:00:00"
conditions:
  - condition: time
    weekday: mon
actions:
  - action: ha_housekeeper.scan
    data:
      wait: true
    response_variable: result
  - action: persistent_notification.create
    data:
      title: "Housekeeper"
      message: "{{ result.findings }} findings, {{ result.high }} of them high."
```

**Warn about broken references.** The sensors count from the level medium on and stay unknown while Home Assistant starts.

```yaml
alias: "Housekeeper: broken references"
triggers:
  - trigger: numeric_state
    entity_id: sensor.ha_housekeeper_broken_references
    above: 0
actions:
  - action: persistent_notification.create
    data:
      title: "Housekeeper"
      message: "{{ states('sensor.ha_housekeeper_broken_references') }} broken references, see the Findings page."
```

The other events (`ha_housekeeper_backup_overdue`, `ha_housekeeper_quarantine_expired`, `ha_housekeeper_followup_regression`, `ha_housekeeper_integration_down`, `ha_housekeeper_reminder_due`) work the same way as the first example. Their data: `age_hours` and `limit_hours`; `object_type`, `object_id` and `days`; `plan_id` and `new_count`; `object_id`, `domain` and `follower_count`; `reminder_id` and `days_overdue`.

## Troubleshooting

- **No Housekeeper entry in the sidebar:** the integration has to be added under **Settings → Devices & services** (downloading in HACS is not enough), and the panel is shown to administrators only.
- **The panel looks old after an update:** restart Home Assistant after the update and reload the page in the browser.
- **Numbers look wrong right after a restart:** during the start and a few minutes after it, scans are preliminary; the sensors stay “unknown” and the activity sensor says “Waiting for startup”. A final scan follows on its own.
- **Scans fail or are old:** the sensor **Scan health** says `failed` or `stale`, its attributes name the phase and the kind of error, and a repair hint appears. **Settings → Info** in the panel shows the same.
- **The options cannot be saved:** while a plan, an undo or a purge runs, the options flow refuses to open; try again when it is done.
- **Debug log:** under **Settings → Devices & services → HA Housekeeper** choose **Enable debug logging**, repeat what went wrong and then **Disable debug logging**; Home Assistant offers the log as a download. Without the UI, set `custom_components.ha_housekeeper: debug` under `logger:`.
- **Reporting a problem:** attach the diagnostics file (three dots on the integration → **Download diagnostics**, or **Settings → Info** in the panel). It holds numbers and versions only, no names or ids. Open an issue at [github.com/bertel2020/HA-Housekeeper/issues](https://github.com/bertel2020/HA-Housekeeper/issues).

## Current limitations

- Housekeeper never cleans up automatically: every change needs a plan you confirmed. Four things are different:
  - *Confirmed cleanup*: every change runs only as a confirmed plan. Depending on the action this includes disabling, removal, device cleanup, replacing references, meter and recorder repairs, renaming, assigning areas or labels, deleting automations, trimming history and deleting Housekeeper backups.
  - *Undo in the journal*: Housekeeper restores registry entries, references and entity IDs while they are unchanged. Whether a device gets its entities back is up to the integration.
  - *Not undoable in Housekeeper*: deleted recorder data and deleted backups are final; recorder merges and history trimming can only be restored from the backup created before the plan.
  - *Full backup restore*: only Home Assistant itself does that; Housekeeper does not restore backups.
- Housekeeper needs Home Assistant 2026.8 or newer, because a device belongs to exactly one config entry there.
- Automation analysis covers automations currently loaded by Home Assistant. The amount of available detail can vary for invalid or externally managed automations.
- Dynamic templates cannot always be resolved to one definite target. Such relationships are never presented as certain without supporting runtime information.
- The dependency view focuses on direct configuration relationships. Recorder history and statistics are detected and counted, but their contents are not interpreted as references. Unreadable or auto-generated dashboards may also remain invisible; impact analysis is guidance, not a guarantee.
- Possible duplicates and unused automations are based on heuristics and are hints, not certainty.
