---
version: 1
slug: 'src-views-dashboard-analytics-index-vue'
primary_target: 'src/views/dashboard/analytics/index.vue'
related_targets: []
---

## Scope

Route `/analytics` in `vue-vben-admin/apps/web-antd`, including the monitoring snapshot, range control, refresh action, source status, and degraded fallback.

## Mode

Operate. The page supports an administrator doing a quick system-wide inspection.

## Audience and job

An administrator needs to identify where the system is abnormal, understand the size of the impact, and know what to inspect next without opening several cards first.

## Proof

The existing monitoring metrics, trend samples, time ranges, refresh state, source freshness, and fallback page remain visible and usable. The first viewport should make the inspection conclusion, impact counts, and source recency legible together.

## Constraints

Keep the `/analytics` route, existing metric keys, range values, refresh behavior, data-source states, loading state, and fallback to Startup Analysis. Respect the existing Vben shell and responsive behavior.

## Direction contract

**THESIS:** Make the page read like a system inspection ledger. It refuses the category default of a loose card wall where the administrator must scan several isolated numbers before understanding the situation.

**OWN-WORLD:** Use a pale work surface, a dark navy inspection strip, compact ruled rows, and blue, teal, amber, and red state accents. The same row keeps value, status, source, observation time, and trend together so the language stays recognizable when content is removed.

**STORY:** The administrator first sees the freshness conclusion, the scale of serious and open alerts, and the number of contributing sources. They then scan the ledger from high-impact health metrics to recent activity, verify source recency, and follow the next-check instruction.

**FIRST VIEWPORT:** Keep the page title and range/refresh controls in one header band. Place a full-width dark summary strip below it. Below the strip, show an eight-row ledger beside a source-status panel. At narrow widths, preserve the ledger's columns through horizontal scrolling and move the source panel above it.

**FORM:** Inspection Ledger, the first option in the surface decision round, chosen after the assigned and rerolled options were reviewed. `seed: f203438e876cd8ec`.

**FINISH:** "unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance"

## Open decisions

The page uses the existing Vben typography and shell tokens. No imagery is needed because the product evidence is live operational data.
