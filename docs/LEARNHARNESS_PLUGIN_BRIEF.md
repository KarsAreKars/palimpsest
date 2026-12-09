# Palimpsest × LearnHarness — plugin requirements (owner probe, 2026-12-09)

## Product decision

Build the learning experience as a **trusted local LearnHarness plugin**, not a
fork of its core. Upstream LearnHarness updates must continue to apply without
product conflicts, and other LearnHarness users must be able to install the
plugin.

LearnHarness exposes question / practice-problem / submission contracts,
view-context and UI contracts, plugin backend calls, assets, Markdown/document
access, catalog entries, and plugin views. The design stays inside those seams.

## Owner's answers (binding)

1. **Primary job:** turn an hpub book into a **guided course**.
2. **Teaching style:** follow **LearnHarness's global learning settings**; the
   plugin does not create a competing tutor-style or stance-settings system.
3. **Audience / dependency:** **both standalone hpub import and automatic
   Palimpsest-library discovery**. Palimpsest is an optional accelerator, not a
   prerequisite for using the plugin.
4. **Course order:** follow the **book's own order with smart skips**, not a
   shortest-path goal route imposed over it.
5. **Progression / mastery:** let **LearnHarness's progression and mastery
   behavior decide**. Palimpsest's evidence supports those decisions; the plugin
   does not impose a separate 80% exit rule over the host.
6. **Immediate anti-requirement:** **no upfront quiz or long setup**. Open a
   book and begin. Any measurement is latent or woven naturally into the lesson,
   never a diagnostic wall.

## What Palimpsest contributes

- The hpub book: content, page-aligned manifest, figures, and source anchors
- The graded-outcome concept ledger and FSRS card state (when available)
- Evidence of prior attempts and named misconceptions
- Deep links back to the exact page in Palimpsest Reader
- An optional local discovery path for books already converted by Palimpsest

## What stays with LearnHarness

- The global learning/teaching settings
- The conversational lesson experience and progression/mastery policy
- The host's practice/submission contracts
- The model/provider configuration and global application behavior

## Hard boundaries

- No core fork and no modifications that block upstream updates
- No second settings universe
- No mandatory Palimpsest installation
- No upfront diagnostic gate
- No static course syllabus mistaken for an adaptive plan
- No ungrounded claim presented as book content
- No runtime student simulator in the lesson path

## Next design artifact

A plugin specification: manifest + file layout, standalone hpub import flow,
Palimpsest discovery, host contract mapping, page-anchor/deep-link behavior,
data ownership, and the smallest first end-to-end lesson (open hpub → book-ordered
course → one check → host progression → return to source page).
