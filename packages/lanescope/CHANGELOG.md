# Changelog

## Unreleased

### Added

- **Toolkits:** the processes and services of the toolkits packed in a `.twx` export (`toolkits/*.zip`) can be opened, searched and browsed like the app's. They are read on demand, never when the file is opened. A call of a toolkit object opens with **Open diagram** (also from one toolkit into another); the breadcrumb shows the toolkit's acronym and Details a **Toolkit** line (name, acronym, snapshot). **Include toolkits** in the Search tab (off by default, remembered) indexes every toolkit process and service the first time it is turned on ("Indexing toolkits…"), listed after the app's with the toolkit's acronym, with their callers in the app and in the toolkits. **Lanescope Contents** ends with **Toolkits (N)** (each toolkit opened when expanded), and in **Lanescope Calls** a toolkit call expands to what it calls; **Called by** lists the toolkit objects the app calls. Objects a toolkit declares but the export does not pack are marked **declared only** and do not open. A toolkit that cannot be read, or that packs toolkits of its own, is one warning.

- **Raw XML search:** **Raw XML** in the Search tab's scope list searches the text of every file inside the open file, like "Find in Files": object XML, `package.xml`, `META-INF`, managed files (OpenAPI, JSON, YAML, WSDL, XSD, …) and the packed toolkits (nested zips up to 3 levels) of a `.twx`, the files of a Bob `.zip`, or a single `.bpmn`. Plain text with **Match case** and **Whole word** (no regular expressions); XML entities are decoded too (`a < b` finds `a &lt; b`). Results are grouped by file, named after the object (name and kind from `package.xml`), the open file first and then its toolkits; each row is a line with its number and every match marked, and opens the file read-only at that line (a `lanescope-xml:` document, never written to disk). File names and object names are matched too (**File names**). At most 2000 matches. It shows script text also with `lanescope.showScripts` off, and says so above the results.
- **Loop markers:** tasks, calls and sub-processes that repeat (TWX loop settings, Bob `standardLoopCharacteristics` / `multiInstanceLoopCharacteristics`) are drawn with the standard BPMN loop or multi-instance marker, also inside an opened sub-process. The details panel shows a **Loop** row and section: the type (standard loop, or multi-instance in sequence or in parallel), the flow condition (All or Complex), cancel remaining, and the maximum, loop condition, number of instances and completion condition. The expressions are treated as scripts: hidden with `lanescope.showScripts` off, searched only while it is on, and never put in a BPMN export (the marker is). The Changes tab reports a loop added, removed or of another type ("Loop: (none) → "Standard loop"") and "Loop settings changed" otherwise. Loop settings of an unknown form show only their type, without a marker or a warning.

- **Explorer tree:** two new sections in the Explorer side bar follow the Lanescope editor. **Lanescope Contents** lists the processes (their activities, events and gateways in diagram order, sub-processes with their inside), the services (with the steps of their diagram) and the business objects of the file. **Lanescope Calls** shows who calls whom, from the processes nothing calls down, or, with the **Called by** button, every process and service with what calls it; cycles, chains deeper than 20 levels, toolkit services and calls to something the file does not hold are leaves. Clicking an item opens its level in the editor, selects the node and shows its details (a business object opens the Data tab); a "via" item selects the calling activity. The editor's selection is selected in the Contents tree (new setting `lanescope.explorer.followSelection`, default `true`). While a comparison is highlighted, added and changed nodes carry an **A** / **M** badge. New commands **Lanescope: Reveal in Explorer Tree** and **Lanescope: Collapse All**.

### Changed

- **Export follows "Hide generated flow labels":** while the toggle is on (the default), a BPMN, SVG or PNG export leaves out the flow names that only repeat the target ("To &lt;target&gt;"), as the viewer does. Turn it off to export them. Every other flow name, and the names of condition and default flows, are always exported; every lane is still exported whatever **Show empty lanes** shows. Before, exports always held every generated name.
- **System Data:** a call of a System Data object, which every `.twx` export declares but never packs, says "System Data is built into every BAW server; exports list its objects but do not include their content, so it cannot be opened here." instead of "Declared in the toolkit but not packed in this export". In **Lanescope Calls** such a call is marked **(built into BAW, toolkit TWSYS)**.

### Fixed

- A call whose reference carries the prefix of a toolkit dependency no longer resolves to an object of the app with the same id.
- Services that BAW generates and names after their own id (the client-side human service of an inline user task, the service of an undercover agent, whose name is a shortened copy of its id) are no longer shown by that id. They are named after their owner, e.g. "Approve Order (inline user task)" or "Order Arrived (UCA service)" (", …" when several activities share one; "Unnamed client-side human service" without an owner), the same in Contents, Calls, Search, the breadcrumb and Details, and marked **generated** in lists. The id stays in the tooltip and in Details' **Id** row.
- Flow labels no longer cover the name of the next activity on short flows between two activities (seen in exports opened in Camunda Modeler, and in the viewer with **Hide generated flow labels** off). A label that would overlap a node, an event or gateway label or another flow label is placed elsewhere on its flow (its longest segment first, further from the line if needed).

### Internal

- Repository restructured as a monorepo (the extension is in `packages/lanescope/`); no user-facing change.
- TWX archive reading moved to the twx-kit package; no user-facing change.
- Services of a TWX are read by twx-kit into its raw model and converted into the diagram model; no user-facing change.
- BPDs and business objects of a TWX are read by twx-kit too; Lanescope only converts the raw model into the diagram model. No user-facing change.

## 0.5.0 — 2026-11-23

### Added

- **Description traceability:** the new **Trace** tab checks the shown process against the Markdown description it was built from, for example Bob's `<name>-description.md`. Each step, gateway path, business object field and human task field of the description is listed as found (✓), a near match (≈, e.g. "matched as 'Validate Order SF'"), missing (✗) or not checkable (?), and what the process has that the description does not name is listed as extra (+). Names are compared, not the logic of the process; no AI, no network.
  - The summary counts what the process can answer ("24 of 24 checkable items found (19 exact, 5 near) · 0 missing · 17 unchecked · 1 extra"); the tab title counts missing items only, e.g. **Trace (2)**.
  - Click a row to select its node or flow (the sub-process it is in opens when needed) and see its details; a field row opens the Data tab.
  - The description is watched: the check runs again when it or the process changes. It is only read. The diagram, the comparison, the warnings and the exports are not affected.
- **Lanescope description format:** the README describes the Markdown sections the check reads (`## Main process steps`, `## Gateway paths`, `## Business object`, `## Human tasks`; every other section is free text) and gives a paragraph to add to your prompt so that IBM Bob writes the description in this format.
- **Trace ▾ in the toolbar:** **Trace** opens the Trace tab, or asks for a description when none is attached; a badge counts the missing items. **▾** holds **Check Against Description…**, **Open Process Description** (**New Process Description** while the file is not there yet) and **Clear Description Check**. The menu works from the keyboard.
- **New commands** in the Command Palette (the first two in the editor's **…** menu too):
  - **Lanescope: Check Against Description…** picks a description and opens the Trace tab. The choice is remembered per file.
  - **Lanescope: New or Open Process Description** opens `<name>-description.md` next to the opened file and checks against it. When the file is not there, it is first written from a fixed template; an existing file is never written.
  - **Lanescope: Clear Description Check** stops the check (as does **Clear** in the Trace tab).
- **Description found automatically:** `<name>-description.md` or `<name>.md` next to the opened file is attached when the viewer opens. The new setting `lanescope.trace.autoDetectDescription` (default `true`) turns this off.
- **Keyword search:** a **Search…** box in the toolbar (**Cmd/Ctrl+F** focuses it, **Escape** clears it) finds a word anywhere in the open file and lists the matches in the new **Search** tab. Case-insensitive, at least 2 characters, local, no AI.
  - The whole file is searched: in a `.twx` every process with its sub-processes, every service (called or not) and every business object; in Bob output every process and the business objects of the XSD. Names, documentation, lanes, conditions, scripts, mappings, user task and timer settings, REST details, coach controls and bindings, variables, inputs and outputs are all searched.
  - Results are grouped by process, service or business object, then by element, with the field of each match and the match highlighted. **All file** / **Shown process** narrows the list to the shown diagram and what it calls directly.
  - A service or linked process says what calls it ("called by …", "not called") and has a **Callers** list of the calling activities and steps.
  - Clicking a result goes where the match is: it opens the service or linked process from the shown process when the shown process calls it, otherwise it switches to the right process (opening the sub-process when needed) or opens the service on its own, and selects the element. A business object match opens the Data tab on the field. The list keeps its scroll position and folds.
  - With `lanescope.showScripts` off, scripts are not searched, and the tab says so. Toolkits packed in a `.twx` are not searched.

### Changed

- **The diagram no longer jumps to the middle when an element is revealed.** A row of the Search, Changes or Trace tab, and the selection brought back when you return to a level, leave the view as it is when the element is already visible; otherwise the diagram moves just enough to show it, at the same zoom.
- **The selected element is clearly highlighted:** a thicker border in the theme's focus colour with a glow (a lane or pool gets a dashed border), the same for a click on the diagram and for a row of the Changes or Trace tab. Before, the selection was only a faint shadow. Exports never show it.

### Fixed

- **DOCTYPE rejections are explained.** A document with a DOCTYPE is still never read, for security reasons, but Lanescope now says so:
  - When nothing can be shown because of it (the only process of a `.twx`, a `.bpmn` file, or the `.bpmn` inside a zip), the error names the object or file and asks to export it again without a DOCTYPE. Before, a `.twx` showed a generic "does not contain a business process definition" error.
  - When the file still opens, the Warnings tab has one line listing the skipped `.twx` objects (by name and path) or `.xsd` files.
- **No frame around the whole diagram on a click.** Clicking the diagram no longer draws a focus frame around it; keyboard users still get a thin one.

### Internal

- More tests for the changes above; the test suite passes without the local BAW exports, and manual tests run on copies (`npm run f5:prepare`).

## 0.4.0 — 2026-11-20

### Added

- **Structural warnings:** four new validation rules in the Warnings tab. Like the existing rules, they only report; nothing is changed. They run on processes only, not on service diagrams.
  - `gateway-without-outgoing-flow`: a gateway has incoming flows but no outgoing flow.
  - `disconnected-node`: a node has no incoming and no outgoing sequence flow.
  - `no-path-to-end`: no chain of sequence flows leads to an end event; reported where the flow gets stuck (a dead end, or once per loop without a way out).
  - `activity-without-documentation`: activities with empty documentation, as one line per process.
- **Export:** the shown diagram (the chosen process, or an opened service flow or linked process) can be exported as BPMN with layout (`.bpmn` with diagram interchange), SVG or PNG.
  - An export always goes to a new file; the opened file is never written. The save dialog opens in the folder of the last export and refuses the opened file, `.twx`, `.zip` and `.xsd` files and other extensions.
  - Exports keep every flow name and lane whatever the toolbar shows, and never contain script code.
  - Images are drawn in light colours whatever the theme.
  - **Export** in the toolbar, or the new command **Lanescope: Export Diagram…**.
- **Comparing versions:** a new **Changes** tab lists what was added, removed or changed in the shown process (nodes, flows, lanes, the process itself) and in its business objects, field by field.
  - Compared with a file you pick (**Compare…** in the toolbar, or the new command **Lanescope: Compare With…**; the picked file is the older side, and the Changes tab opens once it is read), or, after a live refresh, with the version shown before it.
  - Elements pair by id, then by name, then by their neighbours.
  - New toolbar toggle **Highlight changes** marks added and changed elements in the diagram. A click (or Enter) on a row in the list selects the element, scrolls it into view and shows its details.
  - The new command **Lanescope: Clear Comparison** (or **Clear** in the tab) goes back to comparing with the previous version.
  - Script code and mapped values are never shown, the picked file is only read, and exports hold no change marks. Processes only, not service diagrams.
- **Sub-processes open as a diagram of their own**, like called services: **Open sub-process** in the details panel (with **Contains**: the number of nodes inside), a double-click on the sub-process, or selecting it and clicking its drill-down arrow opens its inside one level below, with the breadcrumb (**… › Sub1**).
  - Event sub-processes open the same way, and a nested sub-process opens as one more level. An empty sub-process says **Empty sub-process**.
  - The inside is drawn with the sub-process's own lanes: in a `.twx` export those of BAW's sub-process diagram (names, order, heights) with its positions; in Bob output a `bpmn:laneSet` inside the `bpmn:subProcess`, laid out automatically.
  - `empty-lane` also reports the empty lanes of a sub-process (`Lane "X" in sub-process "Sub1" has no activities.`). The "is drawn collapsed; its N inner node(s) are not shown" warning is gone.
  - At a sub-process level, the Changes tab lists the comparison of the process and marks the elements drawn there; sub-process lanes pair by id, else by name. In the process, a sub-process with changes inside it is marked changed and its row says **Inner changes: N**.
  - Export works at a sub-process level like at any other.

### Fixed

- The side panel keeps the selected tab when you switch between editor tabs.

## 0.3.2 — 2026-11-19

### Security

- Zip archives (`.zip` and `.twx`, and the toolkits packed in a `.twx`) are checked against the entry count and size limits before anything in them is uncompressed, and each entry's checksum is verified as it is read.
- Diagram layout runs in a separate worker thread with a time limit, so a very large or densely connected process no longer slows down the editor; flow routing has a work limit too. A diagram with more than 5,000 nodes or 20,000 sequence flows is not drawn, and the viewer says why.
- Rich-text documentation is converted to plain text in linear time.
- `.bpmn` and `.xsd` documents with a DOCTYPE are rejected, as `.twx` objects already were.
- The size of a `.bpmn` file and the `.xsd` files next to it is checked before they are read.
- Live refresh runs at most one re-read at a time, however often the file changes.
- The diagram view's Content Security Policy also sets `base-uri` and `form-action` to `'none'`.

## 0.3.1 — 2026-11-18

### Changed

- Published on [Open VSX](https://open-vsx.org/extension/selcukc/lanescope): in IBM Bob, search for **Lanescope** in the Extensions view to install it.
- The README shows screenshots and links to the Open VSX listing.

## 0.3.0 — 2026-11-18

### Changed

- The publisher is now `selcukc`, so the extension ID is `selcukc.lanescope`. Uninstall the previous build (`local.lanescope`) before installing this one; settings keep working, since their names did not change.

- Moved to a new repository ([github.com/selcukc34/lanescope](https://github.com/selcukc34/lanescope)) and renamed the extension to **Lanescope**. The command is now **Lanescope: Open** (`lanescope.open`), the custom editor `lanescope.processViewer` and the setting `lanescope.showScripts`; set `showScripts` again if you had changed it.
- Licensed under the Apache License 2.0. Third-party licenses are listed in `THIRD_PARTY_NOTICES.md`.

## 0.2.1 — 2026-11-18

### Added

- **Activity details** from `.twx` exports in the details panel:
  - the code of script tasks, with line count, folding and a **Copy** button;
  - the input and output mappings of calls, with unmapped parameters and literal values marked;
  - user task assignment, priority, due date and subject;
  - timer durations.
- **Gateway details:** selecting a gateway lists its outgoing flows with their conditions and the default flow (Bob output too).
- **Process details:** clicking the empty canvas shows the process variables (type, list, default, tracked) and the process inputs and outputs.
- **Inside &lt;service&gt;:** selecting a call of a service in a `.twx` export shows, folded, the steps of the service flow or client-side human service in flow order, one level deep:
  - scripts, calls and their mappings, REST operations and gateway conditions;
  - error boundaries, error end events, and Stay on page / Postpone events;
  - the service's inputs, outputs and variables;
  - for a human service, each coach's controls with their type and binding.

  Control types are named from the app's coach views and the `package.xml` of the packed toolkits, read only when needed.
- **Service and linked process diagrams:** a call in a `.twx` export opens as a diagram of its own.
  - **Open diagram** in the details panel, or a double-click on the call, opens the called service flow or client-side human service with BAW's positions (one pool, no lanes).
  - **Open process** opens a linked process with its lanes.
  - From there the services it calls open in turn, to any depth.
  - Service diagrams are read when first opened.
  - Calls that cannot be opened say why: **Not in this export** (toolkit services such as SQL Execute Statement) or **External service**.
- **Service diagram details:**
  - the empty canvas shows the service's kind, inputs, outputs and variables;
  - a coach shows its Control · Type · Binding table;
  - error boundaries show where they are attached and what they catch.
- **Breadcrumb:** a breadcrumb above the diagram shows the open path, e.g. Main Process › Weather Lookup › Get Weather.
  - Click a part to go back to it; **Back** and **Escape** go up one level.
  - Each level keeps its zoom and selection for the way back.
  - A call already open in the path goes back to that level with a note.
  - A path holds at most 20 levels.
  - Picking a process in the selector starts a new path.
- **`showScripts` setting:** new setting `lanescope.showScripts` (default on). When off, script text is hidden and never sent to the diagram view, including the scripts of called and opened services.
- **Show empty lanes:** new toolbar toggle **Show empty lanes**. It is on by default for a `.twx` export and off for Bob output, where an empty lane is drawn with a minimum height when the toggle is on. The default applies when a file is first opened; after that the toggle keeps its state across live refresh, the process selector and opened services.
- **`empty-lane` rule:** new validation rule. The Warnings tab lists every lane without nodes ("Lane &lt;name&gt; has no activities").

### Changed

- **Show empty lanes** replaces the **Hide empty lanes** toggle.
- The validation rules run on processes (Bob output and BPDs) only, not on service diagrams.
- Live refresh keeps the open path. If a level is no longer in the file, the viewer stays at the deepest one that is and says so in a note.
- Mapping, user task and timer settings of a form not seen in a real export are reported in the Warnings tab instead of being guessed at.
- Type names that have no row in the Data tab (System Data types such as String or Decimal) are plain text instead of links.
- Script tasks are drawn with the script task marker. Error end events and error boundaries are drawn with the error marker.

### Fixed

- Bob `bpmn:scriptTask` elements are read as script tasks instead of "unknown".
- **Flow labels:** the labels of a gateway's outgoing flows no longer crowd each other.
  - Each label sits beside the middle of its flow's first vertical segment, in the part it does not share with its siblings.
  - A label slides along that segment when a sibling's label is already there.
  - Labels keep a gap from other labels and flows.
- **Pool and lane names** no longer spill out of their header strip: a pool or lane is made tall enough for its name to fit in two lines.
- **Empty lanes of a `.twx` export**, such as the System lane of a BPD with no system tasks, were missing. They are now read from the BPMN2 model with their BAW height and order.
- **Rich text documentation:** BAW documentation written in its rich text editor showed raw HTML in the details panel, such as `<STYLE type=text/css> p{margin:0px;}</STYLE>`, `<p>`, `<br>` and `&nbsp;`. It is now read as plain text: style blocks are dropped, paragraphs, line breaks and list items start new lines, and entities are decoded. This covers processes, activities, service steps and service diagrams in `.twx` exports, and Bob output. Plain text documentation is unchanged, and HTML is never rendered.

## 0.1.0

First packaged release, for installing in IBM Bob from a `.vsix`.

- Read-only custom editor that shows a process as a BPMN diagram (bpmn-js viewer), with a details panel, a Data tab and a Warnings tab.
- Opens Bob output: a `.bpmn` file (with the `.xsd` files next to it) or a `.zip` with one `.bpmn` and its `.xsd` files. Processes without coordinates are laid out automatically in lane bands with orthogonal flows.
- Opens IBM BAW `.twx` exports: every BPD in the process app, with BAW's lanes, lane heights, positions and flow ports.
- Warns about exclusive and inclusive gateway flows that are neither the default flow nor conditioned.
- Refreshes the diagram when the opened file changes on disk, keeping zoom, scroll position and selection.
