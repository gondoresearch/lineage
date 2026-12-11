# The timeline

The timeline is the main view: one horizontal **lane** per project, grouped by group (and domain), with time running left to right.

## Reading it

- **Symbols** are milestones; the shape and size come from the milestone's kind. **Planned** milestones are drawn faded; a planned milestone whose date has passed gets an *overdue* dot. A vertical line marks today.
- **Lane lines** between milestones show the state the project was in: their pattern, colour, thickness and opacity come from the state, and any single line can override them (see [Editing](editing.md#lane-lines)).
- **Forks** are drawn under their origin, starting from the milestone they forked from. **Merges** curve into the milestone that merges them. Their colour and thickness are set in **Settings → Fork and merge lines**.
- **References** are thin lines between milestones of different projects, styled by their reference type; directed types have an arrow.
- **Markers** are small badges on milestones (warning, question, chain, flag…).
- Lines and references can carry **text**, placed above, on or below the line.
- The **legend** lists the groups, kinds, states, reference types and markers; see [Hiding and highlighting](#hiding-and-highlighting).

<figure markdown="span">
  [![Groups of projects under a domain heading; symbols are milestones, lines are states, curves are forks, arrows are references; the red line is today.](../assets/screenshots/timeline.png)](../assets/screenshots/timeline.png)
  <figcaption>Groups of projects under a domain heading; symbols are milestones, lines are states, curves are forks, arrows are references; the red line is today.</figcaption>
</figure>

## Moving around

- **Scroll** (or pinch) to zoom, **drag** to pan; **Reset zoom** goes back.
- **Time / Linear / Event order** switches the horizontal axis:
    - *Time* places milestones at their dates, but moves crowded days apart so nothing overlaps; the stretches around them are squeezed to make room, so a month can look longer in one place than in another.
    - *Linear* is strict real time: equal durations are equal distances everywhere. Milestones of one day share that day's width, so they come apart only when zoomed in.
    - *Event order* ignores durations: every milestone gets the same room, in date order. Useful when many happen close together.
- The toolbar choices (axis, unit, Collapse / Stack days, No clumping, Highlight on click) are remembered per user in the browser, so a reload keeps them.
- **No clumping** stops zooming out before neighbouring milestones get closer than the largest symbol's width (so it follows the symbol size set in Settings); the timeline then runs wider than the window and you pan along it. **Reset zoom** goes to that limit, around today.
- **Days / Hours** switches the unit: *Days* places milestones by their day; *Hours* by their time of day too (see [below](#days-and-hours)).
- Milestones close together never overlap: same-day steps that follow each other (in a project, or through a fork or a merge) are drawn one after the other, and crowded stretches are spread out just enough — the date axis follows, so its labels stay where their dates are drawn. Zooming in brings every milestone back to its exact time.
- **Click** a milestone to highlight its ancestors and descendants across forks, merges and references; everything else is dimmed. Clicking a project highlights the projects related to it the same way, and a collapsed day the history of all its milestones. The highlight stays while the side panel is on what you clicked (also while editing it) and ends when you click something else or close the panel. **Highlight on click** in the toolbar turns this off in every view (it is on by default).

<figure markdown="span">
  [![Clicking a commit of *feature/accounts* keeps its ancestors and descendants bright and dims everything else.](../assets/screenshots/hover.png)](../assets/screenshots/hover.png)
  <figcaption>Clicking a commit of *feature/accounts* keeps its ancestors and descendants bright and dims everything else.</figcaption>
</figure>

## Days and hours

Every milestone has a date and a time. In **Days**, the timeline uses only the date: milestones of one day are ordered by their history, and "today" is the whole day. In **Hours**, it uses the time too, marks **now**, and zooming in labels the axis in hours and minutes.

<figure markdown="span">
  [![The afternoon of 9 November in Hours, in the lineage account: every commit, pull request and merge at its time.](../assets/screenshots/timeline-hours.png)](../assets/screenshots/timeline-hours.png)
  <figcaption>The afternoon of 9 November in Hours, in the lineage account: every commit, pull request and merge at its time.</figcaption>
</figure>

## Collapsing days

When a project has many milestones on one day, **Collapse days** (next to Days / Hours) draws each project's milestones of a day as **one mark**: the day's last milestone, drawn a little larger with **how many it stands for written inside**. (The size of that number is set under Settings → Symbol sizes → Day counts.) The line after it shows that last milestone's state; forks, merges and references attach to the mark; markers of any of the day's milestones are shown on it. Each project keeps its own row, and a branch forked that day comes out to the right of its origin's mark.

Click a collapsed mark to list the day's milestones in the side panel — symbol, kind, state and time — and open any of them. Collapsing applies in **Days** only; in **Hours** every milestone is at its own time.

<figure markdown="span">
  [![The lineage account with Collapse days: two working days, each branch's day as one mark.](../assets/screenshots/timeline-collapsed.png)](../assets/screenshots/timeline-collapsed.png)
  <figcaption>The lineage account with Collapse days: two working days, each branch's day as one mark.</figcaption>
</figure>

**Stack days** is the alternative that keeps every milestone visible: a project's milestones of one day share the day's place on the axis and are stacked one above the other — the first on the lane line, each later one above it, joined by a short line in the state of the one below. Lanes with stacks grow taller to make room. Every milestone stays its own mark, so clicking, forks, merges and references work as usual. Stack days and Collapse days are exclusive; both are for Days only.

<figure markdown="span">
  [![Clicking main's mark of 6 November lists its seven milestones.](../assets/screenshots/day-list.png)](../assets/screenshots/day-list.png)
  <figcaption>Clicking main's mark of 6 November lists its seven milestones.</figcaption>
</figure>

## Filters

The filter bar above the views selects **groups** and **states**, and can **hide inactive** projects (those waiting on nobody, or closed). The same filters apply to the timeline, the status board and the dependencies view; **Clear filters** resets them.

<figure markdown="span">
  [![The filter bar, here showing only *Graph learning*.](../assets/screenshots/filters.png)](../assets/screenshots/filters.png)
  <figcaption>The filter bar, here showing only *Graph learning*.</figcaption>
</figure>

## Hiding and highlighting

Click an entry in the **legend** to open a menu: **Hide** (or **Show**), **Show only this** and **Show all**. Hidden entries get a closed-eye icon. Only the marks of that type disappear: a hidden *kind* removes its milestones, a *state* its lane lines, a *reference type* its references, a *marker* its badges, and a *group* its lanes. The built-in *planned*, *overdue* and *today* entries hide planned milestones, the overdue dot and the today line. Hiding is not remembered after a reload.

**Hover** an entry to dim everything that is not of that type.

## Reordering lanes

Drag a **lane label** up or down to reorder projects. Dropping it into another group moves the project there, together with its forks.

!!! note
    A project cannot be dragged into a group that has no projects yet; use the project's **Edit** form to choose that group.

Group and domain **headings** drag the same way. A blue line shows where the group will land; dropping it under another domain's heading moves the group into that domain, and dropping it at the very top takes it out of its domain. Dragging a domain heading reorders the domains. Groups hidden from the timeline keep their place.

## Dark mode

The theme follows your system; the toolbar's **Theme** button switches between *auto*, *light* and *dark*, and the choice is remembered in the browser.

<figure markdown="span">
  [![The same timeline in the dark theme.](../assets/screenshots/timeline-dark.png)](../assets/screenshots/timeline-dark.png)
  <figcaption>The same timeline in the dark theme.</figcaption>
</figure>
