# FRONTIER — Learning Science × PDF Interaction: what Palimpsest should steal next (2026-12-08)

**Role:** FRONTIER RESEARCHER · research-only, no code changes
**Method:** direct scholarly search (CrossRef, arXiv, Semantic Scholar APIs), 30+ queries;
every cited identifier verified against a live API this session. Search log and rejected
sources: `outputs/.drafts/frontier-learning-pdf-research-direct.md`; provenance sidecar:
`docs/research/FRONTIER_LEARNING_AND_PDF.provenance.md`.
**Status labels:** **[established]** = replicated/meta-analytic · **[emerging]** = solid
primary studies, 2023–2026 · **[speculative]** = plausible mechanism, thin direct evidence.
**Prior art in-repo (not repeated here):** retrieval practice, spacing/FSRS, interleaving,
mastery, desirable difficulties (docs/research/LEARNING_SCIENCE.md); TutorRL policy
distillation (TUTORRL_DEEPDIVE.md); the 15 axioms (AXIOM_SYNTHESIS.md). This document
starts where those end.

---

## 1. EVIDENCE MAP — 30 load-bearing papers

### Lane A — Generative learning from text (the learner produces, not consumes)

1. **Chi, Bassok, Lewis, Reimann & Glaser (1989), "Self-explanations: How students study and use examples…"** Cognitive Science. doi:10.1016/0364-0213(89)90002-5
   Measured: think-alouds of learners studying worked examples. Good learners self-explain ~3× more; self-explanation, not time-on-task, predicted learning. Limitation: correlational first study (fixed by #2). → *Implication: the check should ask the learner to explain the page's move, not recall its content.* [established]
2. **Chi, de Leeuw, Chiu & LaVancher (1994), "Eliciting self-explanations improves understanding"** Cognitive Science. doi:10.1016/0364-0213(94)90016-7
   Measured: prompted self-explanation vs silent reading (8th graders, circulatory system). Prompted group learned more, especially deep conceptual questions. Limitation: small n, single domain. → *Prompted self-explanation is a teachable, elicitable behavior — a professor can elicit it on every beat.* [established]
3. **Fiorella & Mayer (2016), "Eight Ways to Promote Generative Learning"** Educational Psychology Review. doi:10.1007/s10648-015-9348-9
   Review of eight learner-production strategies (summarizing, mapping, drawing, imagining, self-testing, self-explaining, teaching, enacting), each with effect evidence and boundary conditions. → *This is the menu; Palimpsest should implement 3–4 of the eight deeply rather than all shallowly.* [established]
4. **Schmeck, Mayer, Opfermann, Pfeiffer & Leutner (2014), "Drawing pictures during learning from scientific text…"** Contemporary Educational Psychology. doi:10.1016/j.cedpsych.2014.07.003
   Measured: learner-generated drawings from text; drawing improved comprehension/transfer, especially for relational (system) content; drawing also worked as a *diagnostic* of mental-model quality. → *The desk is a drawing surface — learner sketches are both encoding and assessment.* [established]
5. **Scheiter, Schleinschok & Ainsworth (2017), "Why Sketching May Aid Learning From Science Texts…"** Topics in Cognitive Science. doi:10.1111/tops.12261
   Mechanism review: sketching beats written explanations when the text is spatial-relational; ~half of students spontaneously draw, and quality varies enormously. → *Gate drawing prompts by content type (relational/spatial), not by subject.* [established-review]
6. **Eidman & Fiorella (2024), "Why don't students draw when learning from science texts?"** Frontiers in Education. doi:10.3389/feduc.2024.1365202
   Measured: barriers to spontaneous drawing (effort beliefs, low drawing self-efficacy). → *A drawing prompt must come with scaffolding and permission to draw badly — exactly what a patient professor with a private desk supplies.* [emerging]
7. **Karpicke & Blunt (2011), "Retrieval Practice Produces More Learning than Elaborative Studying with Concept Mapping"** Science. doi:10.1126/science.1199327
   Measured: delayed retention + transfer after retrieval practice vs concept mapping vs rereading. Retrieval won even on inference questions; students *predicted the opposite*. → *Concept maps are a teaching artifact for the professor, not a study task for the learner; retrieval stays the engine.* [established]
8. **Nesbit & Adesope (2006), "Learning With Concept and Knowledge Maps: A Meta-Analysis"** Review of Educational Research. doi:10.3102/00346543076003413
   Concept mapping beats passive reading/lecture across ages/subjects, but construction-by-learner matters. → *If maps are used, the learner (or learner+professor jointly on the desk) builds them; the professor never just shows one.* [established]
9. **Kobayashi (2018), "Learning by Preparing-to-Teach and Teaching: A Meta-Analysis"** Japanese Psychological Research. doi:10.1111/jpr.12221 — and **Kobayashi (2024), "Interactive Learning Effects of Preparing to Teach and Teaching"** Educational Psychology Review. doi:10.1007/s10648-024-09871-4
   Measured: learning-by-teaching effects; teaching with retrieval is the active ingredient; interactivity amplifies. → *The learner teaching the professor (voice teach-back) is a first-class beat, not a gimmick.* [established]
10. **Pan, Schmitt & Bjork-line pretesting: Pan et al. (2020), "Pretesting reduces mind wandering and enhances learning during online lectures"** JARMAC. doi:10.1016/j.jarmac.2020.07.004 — plus **Metcalfe (2017), "Learning from Errors"** Annual Review of Psychology. doi:10.1146/annurev-psych-010416-044022
    Measured: pretests before lecture improved posttests (and cut mind-wandering); Metcalfe reviews why errors — especially high-confidence errors — supercharge subsequent learning (hypercorrection). → *Ask one question BEFORE teaching; a wrong answer with confidence is the most valuable event in the session.* [established]

### Lane B — Multimedia, attention, calibration (how the page is presented)

11. **Mayer, Heiser & Lonn (2001), "Cognitive constraints on multimedia learning…"** Journal of Educational Psychology. doi:10.1037/0022-0663.93.1.18
    Measured: adding interesting-but-irrelevant text/media *reduced* learning (coherence principle). → *The professor's annotations must be ruthlessly load-bearing; no decorative enrichment of the PDF.* [established]
12. **Rey (2012), "A review of research and a meta-analysis of the seductive detail effect"** Educational Research Review. doi:10.1016/j.edurev.2012.05.003
    Meta: seductive details reliably harm learning (small-to-medium negative effect), worse in longer texts and weaker learners. → *Never trade rigor for "engagement" garnish; interest must come from the material and the relationship.* [established]
13. **Schneider, Beege, Nebel & Rey (2018), "A meta-analysis of how signaling affects learning with media"** Educational Research Review. doi:10.1016/j.edurev.2017.11.001 — plus **de Koning, Tabbers, Rikers & Paas (2009), "Towards a Framework for Attention Cueing in Instructional Animations"** Educational Psychology Review. doi:10.1007/s10648-009-9098-7
    Meta + framework: cueing attention to the load-bearing elements (highlighting, arrows, gaze guidance) improves retention/transfer, especially for novices and dynamic visuals. → *Professor ink that spotlights the exact lines/figure regions he is talking about is evidence-backed attention guidance — the anti-seductive detail.* [established]
14. **Dunlosky & Lipko (2007), "Metacomprehension"** Current Directions in Psychological Science. doi:10.1111/j.1467-8721.2007.00509.x
    Review: readers' predictions of their own comprehension are barely better than chance by default; prediction accuracy improves when judging *after* retrieval attempts. → *Store a confidence rating with every check; the calibration gap is a first-class ledger signal and a teaching target.* [established]
15. **Dunlosky, Rawson, Marsh, Nathan & Willingham (2013), "Improving Students' Learning With Effective Learning Techniques"** Psychological Science in the Public Interest. doi:10.1177/1529100612453266
    The canonical utility ratings: practice testing + distributed practice HIGH; highlighting, rereading, keyword mnemonics LOW. → *Do not build highlight-centric or reread-centric study loops, however natural they feel in a PDF reader.* [established]
16. **Mueller & Oppenheimer (2014), "The Pen Is Mightier Than the Keyboard"** Psychological Science. doi:10.1177/0956797614524581 — **with Urry et al. (2021), direct replication + mini-metas** Psychological Science. doi:10.1177/0956797620965541 — and **Morehead, Dunlosky & Rawson (2019)** Educational Psychology Review. doi:10.1007/s10648-019-09468-2
    Original: longhand notes beat verbatim laptop notes. Replication: verbatim/word-count differences replicate; the *achievement advantage does not*. → *Note-taking mode is not a lever to build dogma on; what matters is generation vs transcription, and the evidence there is thinner than folklore.* [contested]

### Lane C — Reading behavior as evidence (eye, dwell, location memory)

17. **Cop, Dirix, Drieghe & Duyck (2016), "Presenting GECO: an eyetracking corpus…"** Behavior Research Methods. doi:10.3758/s13428-016-0734-0
    Corpus establishing that gaze measures (fixations, regressions, rereading) systematically track lexical/semantic processing difficulty during natural reading. → *Reading behavior carries comprehension signal; the question is how much survives without an eye tracker.* [established]
18. **Brasser et al. (2025), "Predicting Children's Reading Comprehension Through Eye Movements…"** ETRA 2025. doi:10.1145/3715669.3726844
    Measured: ML on gaze predicts comprehension scores. → *Proof-of-concept that behavior→comprehension inference works; Palimpsest's version must run on scroll/dwell/pointer telemetry instead of gaze.* [emerging]
19. **Liu, White & Dumais (2010), "Understanding web browsing behaviors through Weibull analysis of dwell time"** SIGIR. doi:10.1145/1835449.1835513
    Measured: dwell-time distributions decompose into "examined vs abandoned"; dwell is a usable proxy for attention/satisfaction. → *The Weibull framing transfers directly: per-page-region dwell in the PDF can distinguish read-and-absorbed from bounced.* [established]
20. **Rothkopf (1971), "Incidental memory for location of information in text"** J. Verbal Learning & Verbal Behavior. doi:10.1016/s0022-5371(71)80066-x
    Measured: readers incidentally remember *where on the page* information appeared, without trying. → *Page location is a free retrieval cue the PDF uniquely owns; anchor ledger entries and review cards to page geometry.* [established-classic]
21. **Krokos, Plaisant & Varshney (2019), "Virtual memory palaces: immersion aids recall"** Virtual Reality. doi:10.1007/s10055-018-0346-3
    Measured: within-subjects, spatial/immersive memory-palace encoding beat desktop recall. → *Method-of-loci works because spatial context reinstates encoding; a stable spatial desk + fixed page geometry gives Palimpsest a loci system without VR.* [emerging]

### Lane D — Document interaction & scholarly reading (HCI)

22. **Furnas (1986), "Generalized fisheye views"** SIGCHI. doi:10.1145/22627.22342 — and **Robertson & Mackinlay (1993), "The Document Lens"** UIST. doi:10.1145/168642.168652
    Focus+context: keep the whole structure visible while magnifying the region of interest. → *The professor's explanations should live in-place on the page (fisheye expansion), not in a detached chat column that destroys context.* [established-HCI]
23. **Igarashi & Hinckley (2000), "Speed-dependent automatic zooming for browsing large documents"** UIST. doi:10.1145/354401.354435
    Measured: zoom tied to scroll velocity preserved overview during navigation; outperformed plain scroll on document browsing tasks. → *Semantic zoom for the book: fast scroll = structure view (headings/figures), slow = reading view; the desk can drive this.* [established-HCI]
24. **Chang, Mackinlay, Zellweger & Boyle (1998), "A negotiation architecture for fluid documents"** UIST. doi:10.1145/288392.288585 (with "Fluid links," CHI'99 EA, doi:10.1145/632716.632722)
    Architecture for annotations and computed content that live *inside* the document's flow and negotiate space with it. → *The professor's marginalia should be fluid document content bound to page geometry, accumulating the teaching history in-place — not chat bubbles.* [established-HCI]
25. **Tashman & Edwards (2011), "LiquidText"** CHI. doi:10.1145/1978942.1979430
    Measured (formative/user studies): pulling excerpts out of the document into a shared working space, linked back to source, supported active reading and synthesis better than paper/digital baselines. → *This is nearly the desk's exact thesis: excerpt-blocks on a canvas, tethered to page anchors, is validated active-reading interaction.* [established-HCI]
26. **Lo, Chang, Head et al. (2023), "The Semantic Reader Project: Augmenting Scholarly Documents through AI-Powered Interactive Reading Interfaces"** arXiv:2303.14334
    Deployed system line: in-situ augmentation of PDFs (citation cards, term definitions, figure summaries) with grounding to the source text. → *The closest existing prior art to hpub-grounded reading; Palimpsest's differentiator is the longitudinal learner model + teaching loop, which Semantic Reader lacks entirely.* [emerging]
27. **Thaqi, Mantawy & Kasneci (2024), "SARA: Smart AI Reading Assistant for Reading Comprehension"** arXiv:2404.06906
    Integrates eye tracking + LLM assistance in an AR reading frame; early evidence that gaze-triggered, context-aware help is feasible. → *Without a tracker, dwell/scroll-back is the poor-man's gaze — good enough to trigger proactive help.* [speculative-emerging]

### Lane E — LLM tutors: what actually moves outcomes (2023–2026)

28. **Kestin, Miller, Klales, Milbourne & Ponton (2025), "AI tutoring outperforms in-class active learning…"** Scientific Reports. doi:10.1038/s41598-025-97652-6
    RCT (undergrad physics): a *pedagogically structured* AI tutor beat in-class active learning on learning gained, in less time, with higher engagement. → *The effect comes from the structure (scaffolded sequence, grounded content), not the chat interface — validates the guided-session centerpiece.* [emerging-strong]
29. **Bastani, Bastani, Sungu, Ge, Kabakcı & Mariman (2025), "Generative AI without guardrails can harm learning"** PNAS. doi:10.1073/pnas.2422633122
    Large field experiment (HS math): unguarded GPT-4 access improved practice performance but *reduced* unaided skill after removal; teacher-designed hint guardrails (no answer giveaway) mitigated the harm. → *Answer-first for understanding questions is fine; the practice loop must be guarded so the machine never does the rep for the learner.* [emerging-strong]
30. **Wang et al. (2024), "Tutor CoPilot: A Human-AI Approach for Scaling Real-Time Expertise"** arXiv:2410.03017
    RCT, 900 tutors / 1,800 students: AI guidance to human tutors raised topic mastery +4pp (+9pp for students of lower-rated tutors) at ~$20/tutor/yr. → *Encoding expert stance in a policy layer measurably lifts outcomes — direct support for the stance-table distillation approach.* [emerging-strong]
31. **Yang, Van Alstyne & Dellarocas (2026), "When AI Tutors Speak: Evidence from a Randomized Field Experiment"** arXiv:2609.23958
    Preregistered RCT (n=86, within-student voice/text crossover): a structured, course-grounded tutor beat a consumer-AI holdout by +6.63 points (p=.007); relational-quality answers rose 8%→49% vs 8%→27%; **voice vs text made no learning difference**. → *Structure and grounding carry the effect; voice is a UX choice, not a learning lever — spend voice budget on eliciting the learner's speech, not the professor's.* [emerging-strong]
32. **Scarlatos et al. (2024), "Exploring Knowledge Tracing in Tutor-Student Dialogues using LLMs"** arXiv:2409.16490 — and **Macina et al. (2023), "MathDial"** EMNLP Findings. doi:10.18653/v1/2023.findings-emnlp.372
    LLM labeling of knowledge components + correctness in open dialogue enables dialogue-level knowledge tracing (LLMKT beat prior KT baselines); MathDial supplies teacher-student dialogues grounded in reasoning errors. → *The professor's free-form checks can be compiled into the ledger automatically — no rigid quiz format needed.* [emerging]
33. **Markel, Opferman, Landay & Piech (2023), "GPTeach: Interactive TA Training with GPT-based Students"** L@S. doi:10.1145/3573051.3593393 — **Chen et al. (2024), "TeachTune"** arXiv:2410.04078 — **Scarlatos et al. (2026), "Simulated Students in Tutoring Dialogues: Substance or Illusion?"** arXiv:2601.04025 — **Do, Sonkar & Sachan (2026), "Simulating Students or Sycophantic Problem Solving?"** arXiv:2605.12748
    Learner-simulation line: LLM students are useful for rehearsing teaching (GPTeach, TeachTune), but two 2026 critiques show sims are sycophantic and systematically unfaithful to real misconceptions. → *Use sims as a cheap pre-flight smoke test for stance-table changes, never as validation; anchor to the real ledger.* [emerging, with negative results]

### Lane F — Perceptual learning, analogical transfer, varied practice

34. **Kellman, Massey & Son (2010), "Perceptual Learning Modules in Mathematics…"** Topics in Cognitive Science. doi:10.1111/j.1756-8765.2009.01053.x — reviewed in **Prettyman (2018), "Perceptual learning"** WIREs Cognitive Science. doi:10.1002/wcs.1489
    Measured: rapid classification practice on many exemplars improved fraction/algebra *structure recognition* and transferred; gains are about seeing, not recalling. → *A drill mode that flashes cropped figures/examples from the PDF for fast classification trains expert perception — something flashcards cannot do.* [established]
35. **Gentner, Loewenstein & Thompson (2003), "Learning and transfer: A general role for analogical encoding"** Journal of Educational Psychology. doi:10.1037/0022-0663.95.2.393 — and **Gick & Holyoak (1983), "Schema induction and analogical transfer"** Cognitive Psychology. doi:10.1016/0010-0285(83)90002-6
    Measured: comparing two cases side-by-side (analogical encoding) produced schema abstraction and far transfer where studying cases separately did not. → *The desk's superpower: put two passages/figures from different chapters side by side and ask "what's the same underneath?"* [established]
36. **Shea & Morgan (1979), "Contextual interference effects…"** JEP:HLM. doi:10.1037/0278-7393.5.2.179
    Classic: random/varied practice degraded acquisition but dramatically improved retention/transfer. → *The FSRS due-queue should mix concepts from different chapters/books by design (already interleaved) and vary the *surface form* of each return — same concept, different context.* [established]
37. **Pan & Rickard-line hypercorrection is covered in #10;** error climate / audience-removal evidence is in AXIOM_SYNTHESIS (axiom 5) — not duplicated.

### Lane G — Cognitive offloading & the LLM-harm literature (negatives)

38. **Risko & Gilbert (2016), "Cognitive Offloading"** Trends in Cognitive Sciences. doi:10.1016/j.tics.2016.07.002
    Framework + experiments: people offload metacognitively (based on confidence), and offloading changes internal strategy. → *Every friction-free professor answer trains the learner to ask instead of think; the product must price retrieval internally even while answers stay free.* [established]
39. **Gerlich (2025), "AI Tools in Society: Impacts on Cognitive Offloading and the Future of Critical Thinking"** Societies. doi:10.3390/soc15010006
    Survey evidence (n≈666): heavier AI use ↔ more offloading ↔ lower critical-thinking scores, mediated by offloading; strongest in younger users. Correlational. → *Directional warning, not causal proof — design as if it's true, measure as if it's false.* [emerging-weak]
40. **Lee, Sarkar, Tankelevitch et al. (2025), "The Impact of Generative AI on Critical Thinking…"** CHI 2025. doi:10.1145/3706598.3713778
    Survey of 319 knowledge workers: GenAI shifts effort from task execution to *verification/overseeing*, and higher confidence in the AI ↔ less self-reported critical engagement. → *The professor should sometimes make the learner verify HIM ("did I cite the right page?") — verification is itself a retrieval event.* [emerging]

**Count: 36 numbered entries covering ~40 works; all identifiers API-verified 2026-12-08.**

---

## 2. TEN NON-OBVIOUS MECHANISMS PALIMPSEST COULD IMPLEMENT

Each exploits something Palimpsest uniquely owns: the PDF + page geometry, the desk, the
longitudinal graded ledger, voice, local privacy. Ordered roughly by evidence × uniqueness.

**M1. Error-first beats: the pretest is the lesson's opening move.** *(established)*
Evidence: pretesting enhances learning and cuts mind-wandering (#10); high-confidence errors produce the largest corrections (hypercorrection, #10); Karpicke & Blunt (#7).
Experience: before the professor explains a route node, he asks one honest question about it — the learner answers with a confidence tag. Then he teaches. The teach lands on freshly plowed ground.
Smallest implementation: stance-table rule — guided-mode beats open with a probe when the ledger has no evidence for the node; confidence is a 1-tap scale stored with the verdict.
Falsifier: within-book randomized nodes, pretested vs direct-teach; if 7-day check accuracy doesn't differ (or mind-wandering proxy — time-to-answer, tab-aways — doesn't improve), kill it.

**M2. Spatial-anchor memory: the page is the memory palace.** *(established cues, emerging productization)*
Evidence: incidental page-location memory (#20); method-of-loci/spatial-context reinstatement (#21); encoding specificity generally.
Experience: every concept in the ledger has a *home*: the page region where it lives in the book and the desk block where it was worked. Review cards open with a faded crop of that exact page region — "you met this here" — before the question appears. The graph view can render as the book's own geometry.
Smallest implementation: store (page, rect) with every ledger event (hpub anchors already exist); review-card renderer shows the region crop at 40% opacity behind the prompt.
Falsifier: A/B FSRS reviews with vs without the location cue; measure 7/30-day retention. If location cues don't beat text-only prompts, the mechanism is dead (location memory may not transfer to cueing).

**M3. Learner-generated drawing on the desk, gated by content type.** *(established)*
Evidence: drawing effect (#4), mechanism review showing relational/spatial content benefits most (#5), and the finding that students don't draw for motivational reasons a private tutor can dissolve (#6).
Experience: on a relational concept (a system, a derivation, a mechanism), the professor says: "don't write — draw it. Boxes and arrows are fine, ugly is fine." He then reads the sketch as a diagnostic and names exactly the missing arrow.
Smallest implementation: a stance rule keyed to hpub content-type tags (concept flagged relational/spatial → drawing beat); the professor interprets the sketch via the existing vision path.
Falsifier: drawing-prompt beats vs matched verbal self-explanation beats on transfer checks. If no difference, restrict drawing to learners who choose it.

**M4. Teach-back by voice: the learner teaches the professor.** *(established)*
Evidence: learning-by-teaching meta-analyses (#9); self-explanation (#1, #2). Crucially, voice *modality* itself showed no learning effect in the 2026 RCT (#31) — so the lever is *generative explaining*, and voice is merely its lowest-friction channel.
Experience: after the professor teaches and exits, he says: "one last thing — explain it back to me like I've never seen it. Out loud is fine." He listens, then names the one gap in the explanation (never a general "good job").
Smallest implementation: reuse the existing voice pipeline in reverse: learner-monologue capture → transcript → one-gap diagnosis against the hpub-grounded model of the concept.
Falsifier: teach-back beats vs plain re-check on delayed transfer. Note the trap: if teach-back only improves *immediate* measures, it's fluency theater.

**M5. Confidence-tagged checks and the calibration ledger.** *(established)*
Evidence: metacomprehension accuracy is near-chance by default and improves with retrieval-based prediction (#14); calibration gaps predict exactly the errors worth hypercorrecting (#10).
Experience: every micro-check carries a one-tap confidence ("sure / think so / guessing") *before* answering. The Study tab shows the calibration curve: "you're right 85% when sure, 40% when guessing — and last month guessing was 25%." High-confidence errors get priority repair (hypercorrection) and priority FSRS scheduling.
Smallest implementation: one field on the check event; one plot; one stance rule (high-confidence error → immediate repair beat; low-confidence correct → schedule sooner, it was luck-adjacent).
Falsifier: does calibration feedback change behavior? Measure whether the learner's confidence-accuracy slope improves over 8 weeks; if flat, demote to a silent scheduling feature.

**M6. Analogical side-by-side: comparative cases on the desk.** *(established)*
Evidence: analogical encoding produces schema abstraction and far transfer (#35); varied practice improves retention/transfer (#36).
Experience: when a route node has a structural cousin elsewhere in the book (hpub's cross-reference and concept graph know where), the professor puts both passages/figures side by side on the desk and asks one question: "what's the same underneath?" The learner's answer is checked, not the professor's.
Smallest implementation: a beat template + a pairwise node selector over the existing concept graph (same concept family, different chapter); desk already supports side-by-side blocks.
Falsifier: paired-case beats vs single-case beats on far-transfer probes (novel-surface items). If learners just name surface differences, the prompt needs the "same underlying structure" constraint — retest once before killing.

**M7. Perceptual-learning sprints: figure/structure recognition drills.** *(established in math; emerging as product)*
Evidence: PLMs improve structure recognition and transfer in fractions/algebra (#34).
Experience: a 90-second sprint: the desk flashes cropped exemplars from the PDF (equations, diagrams, figure panels, theorem statements) and the learner classifies each fast ("which distribution?" "which proof technique?" "is this statement the hypothesis or the conclusion?"). Speed with accuracy is the metric — it trains *seeing*, the thing experts have and flashcards never build.
Smallest implementation: hpub already extracts figures/equations with page anchors; a crop + a 2–4-way classification label per concept family; one drill surface.
Falsifier: sprint-trained learners vs retrieval-only on classification of *novel* exemplars. If classification doesn't transfer to the book's end-of-chapter problems, it's perceptual trivia.

**M8. Signaling spotlight: the professor's ink as attention guidance.** *(established)*
Evidence: signaling/cueing meta-analyses (#13); coherence/seductive-detail harm as the boundary condition (#11, #12).
Experience: while the professor's voice explains a passage, his ink sweeps to exactly the lines and figure regions he's referencing — a moving spotlight on the real page, then gone. Nothing decorative, nothing persistent unless asked. The page never gets "enriched"; it gets *pointed at*.
Smallest implementation: professor utterances already carry hpub anchors; render an ephemeral highlight/tether from the desk block to the page region, timed to the voice.
Falsifier: voice+spotlight vs voice-only on immediate comprehension checks of dense passages. (This is the cheapest experiment in the set — see E5.)

**M9. Reading telemetry as latent evidence, not surveillance.** *(emerging)*
Evidence: dwell-time decomposition (#19), gaze↔comprehension corpora and prediction (#17, #18), gaze-triggered assistance feasibility (#27).
Experience: no quiz, no interruption — but when the ledger is silent about a concept and the telemetry says "you dwelled long on p.112, scrolled back twice, then jumped to the desk," the professor's next probe targets exactly that passage: "you spent a while on the reparametrization trick — what made it stick, or didn't it?" Reading behavior generates *hypotheses*, the check confirms them; the ledger still only records graded outcomes (audit-compliant).
Smallest implementation: per-region dwell + scroll-back events (Weibull-style threshold, #19) written as *ungraded* ledger hints; stance rule: hint → targeted probe at next natural beat. All local.
Falsifier: do telemetry-flagged passages predict check failures above a ledger-only baseline? Log AUC; if the flags don't beat "concepts near recently read pages," drop to simple recency.

**M10. Misconception-faithful simulation as a policy smoke test — never as validation.** *(emerging, with known failure modes)*
Evidence: GPTeach/TeachTune show sim-students are useful for rehearsing teaching (#33); the 2026 critiques show sims are sycophantic and misconception-unfaithful (#33); LLMKT shows dialogue→knowledge-state compilation works (#32).
Experience (developer-facing): before a stance-table or prompt change ships, it runs against simulated students seeded with *this user's actual recorded misconceptions* (from the ledger), and the diff report shows where the new policy would have behaved differently. It catches regressions like "new prompt leaks answers" (the Bastani failure mode, #29) before a real learner pays for them.
Smallest implementation: replay harness over ledger check-history + seeded misconception prompts; flag answer-leakage and stance violations. Judge prompts already exist as CI (LEARNING_AUDIT).
Falsifier: measure sim-vs-real agreement: do sim-predicted policy failures occur in real sessions? If agreement is near chance (as the sycophancy papers warn), keep sims only as a leakage lint, not a behavior predictor.

---

## 3. THREE MOONSHOT-BUT-BUILDABLE CONCEPTS

### MOONSHOT 1 — The book as a memory palace: document geometry as the memory architecture
**Combines:** spatial memory (#20, #21) + fluid documents (#24, #25) + FSRS + the desk.
**Mechanism:** every learned thing has a stable spatial address in two linked spaces — the book's page geometry and the desk's canvas. Encoding binds concept → (page region, desk block, voice episode). Retrieval practice *reinstates the spatial context* before the question (M2), and the Study graph is rendered in the book's own geometry: chapters as rooms, concepts as locations, mastery as the state of each location. Reviewing becomes walking the book. The longitudinal claim: a year in, the learner doesn't just know the material — they *know where it lives*, and location and content cue each other (dual-coding through space rather than pictures).
**Why buildable:** hpub already gives stable page anchors; the desk already gives stable block positions; FSRS already schedules returns. The new machinery is (a) location persistence in the ledger, (b) context-reinstating review rendering, (c) a geometry-first graph view.
**What makes it a moonshot:** nobody has run spaced repetition where the *retrieval context is the document's own geometry*. The failure mode is real (location cues may be weak once content is abstract) — which is exactly what E3 measures.

### MOONSHOT 2 — The comprehension compiler: from dialogue to a generative model of *this learner's* wrong model
**Combines:** dialogue knowledge tracing (#32) + misconception repair + hypercorrection (#10) + calibration (#14) + sim smoke-testing (#33).
**Mechanism:** today the ledger stores per-concept numbers (D, S, accuracy). The compiler upgrades it to store, per concept, a *hypothesized wrong model*: not "attention: shaky" but "believes softmax weights are learned parameters, not computed per-token — evidence: 3 graded events, confidence high." Each new check is chosen to *discriminate* between the two or three live hypotheses about what the learner thinks (maximum-information probe, like an experimenter designing an experiment). Repair then attacks the named wrong model with the one counterexample that breaks it, page-cited. High-confidence errors get hypercorrection priority. The wrong-model library is seeded from hpub's concept graph and refined by every graded event; everything stays local.
**Why buildable:** LLMKT-style labeling of dialogue turns works now (#32); the check loop, ledger schema, and stance table already exist; the change is representational (hypotheses with evidence counts) plus a probe-selection rule.
**What makes it a moonshot:** it converts "knowledge tracing" from bookkeeping into experiment design, and it makes the professor's famous trait — "he diagnoses your mental model, not your answer" — a compile target instead of a prompt hope.

### MOONSHOT 3 — The provenance-locked, epistemically-typed professor: grounded generation with visible epistemic classes
**Combines:** hpub grounding + Semantic Reader-style in-situ augmentation (#26) + fluid documents (#24) + offloading/harm evidence (#29, #39, #40).
**Mechanism:** every professor utterance and desk artifact is generated under a typing discipline with three visible classes: **book-anchored** (carries hpub anchors, ink style A), **derived** (model's inference from anchored content, labeled as such, style B), **beyond-the-book** (world knowledge, style C). Unanchored content *cannot render as anchored* — the type is attached at generation and checked against the anchor whitelist (contextPack already does citation whitelisting). The professor's explanations accumulate as fluid annotations bound to page geometry, so re-opening the book replays the teaching history in place. And because unguarded answer-machines measurably harm skill acquisition (#29), the practice loop enforces hint-guardrails while answer-first stays unconditional for understanding questions — the audit's division of labor, now with a PNAS citation.
**Why buildable:** anchors, whitelist, and grounding pipeline exist; the work is a rendering/type-system layer plus generation-time typing.
**What makes it a moonshot:** it makes trust *structural* rather than tonal — the learner (and any reviewer) can see exactly which words are the book's, which are the professor's, and which are the world's. No mainstream tutor does this; it is also the strongest answer to hallucination anxiety for a private, local product.

---

## 4. THE FIVE EXPERIMENTS — ranked by learning-impact per engineering hour

### E1 — Error-first probes vs direct teach (smallest change, biggest established effect)
- **Hypothesis:** route nodes opened with a learner-answered (likely-wrong) probe show ≥10% higher 7-day check accuracy than nodes taught directly.
- **Control:** within-book randomization of route nodes to pretest vs direct-teach; same professor, same content, same FSRS.
- **Metric:** 7-day and 30-day check accuracy per node; secondary: time-to-first-answer (mind-wandering proxy, per #10).
- **Instrumentation:** one randomization flag + probe event type in the ledger. Prompt-level change only.
- **Effort:** ~1–2 days. Evidence basis: #10, #7.

### E2 — Palimpsest guided mode vs ordinary ChatGPT-with-the-same-PDF (the strategic baseline)
- **Hypothesis:** on identical book sections, guided-mode learners beat ChatGPT-only learners on *delayed* (7-day) transfer checks and calibration, despite reporting *lower* immediate fluency/satisfaction (axiom 7 predicts exactly this inversion).
- **Control:** crossover with n≥8 volunteer learners (or the owner + recruited readers), matched sections, ChatGPT given the same PDF upload with a "tutor me" system prompt.
- **Metric:** delayed transfer probes (authored from hpub, blind-graded), confidence-accuracy calibration slope, time-on-task. Satisfaction measured but treated as a *covariate*, not a goal.
- **Instrumentation:** ledger events on our side; transcript export + manual probe administration on the ChatGPT side.
- **Effort:** ~3–5 days mostly on probe authoring and grading rubric. This is the experiment the whole product thesis stands on (LEARNING_AUDIT ruling 1) — and the Kestin (#28) and Yang (#31) designs are the templates.

### E3 — Spatial-anchor review cards vs text-only cards (tests Moonshot 1's core)
- **Hypothesis:** FSRS reviews rendered with the faded page-region ghost achieve higher 7/30-day retention than identical text-only cards.
- **Control:** within-learner, within-concept-family randomization of card rendering.
- **Metric:** retention at scheduled reviews; lapse rate.
- **Instrumentation:** (page, rect) on ledger events + a card-renderer variant flag.
- **Effort:** ~2–3 days. Evidence basis: #20, #21.

### E4 — Signaling spotlight vs voice-only explanation
- **Hypothesis:** professor explanations accompanied by ephemeral page-region spotlighting improve immediate comprehension checks of dense passages by ≥15% relative.
- **Control:** alternating beats within session, randomized; same voice, same content.
- **Metric:** inline check accuracy on the explained passage; secondary: scroll-back rate in the following 2 minutes.
- **Instrumentation:** utterance→anchor tether rendering + check events. Anchors already exist.
- **Effort:** ~2 days. Evidence basis: #13, with #11/#12 as the design constraint (spotlight only, never decoration).

### E5 — Voice teach-back vs silent re-check
- **Hypothesis:** concepts closed with a learner teach-back beat show higher 14-day retention than concepts closed with a standard re-check — *and* the effect survives controlling for extra time-on-task (otherwise it's just more practice).
- **Control:** randomized closure beat per concept; time-on-task matched via a filler check in the control arm.
- **Metric:** 14-day retention; explanation-gap count as secondary.
- **Instrumentation:** voice capture→transcript→one-gap diagnosis path (exists); closure-beat flag.
- **Effort:** ~4–5 days (the diagnosis prompt is the work). Evidence basis: #9, #2; counter-evidence to watch: #31 (modality alone is inert — if teach-back wins, it must win via generativity).

**Deliberately not in the top five:** perceptual-learning sprints (M7) and analogical side-by-side (M6) — stronger engineering lift, and their effects need the ledger to be denser before they'd show. They are wave-2 experiments once E1–E5 produce baselines.

---

## 5. THE SURPRISING NEGATIVES — what NOT to build, or build with suspicion

1. **Do not enrich the PDF with interesting visuals, fun facts, or decorative "engagement."** Seductive details reliably *hurt* learning (#12), and adding material can reduce understanding outright (#11). The desk's aesthetics should come from the learner's and professor's work, not pre-baked garnish.
2. **Do not build a highlight-centric study loop.** Highlighting and rereading carry the lowest utility ratings in the canonical technique review (#15). Highlights can *exist* (they're navigation), but the product must never treat highlighting as studying or let it stand in for a check.
3. **Do not ship an unguarded answer machine for practice.** The PNAS field experiment (#29) is the single most important warning in this document: AI help during practice improved practice scores and *reduced* real skill. Answer-first (the audit's ruling) applies to understanding questions; the attempt→feedback loop must keep the rep with the learner.
4. **Voice is not a learning lever — generativity is.** The 2026 RCT found no voice-vs-text learning difference (#31). Spend voice budget on getting the *learner* to speak (M4), not on making the professor more pleasant to listen to.
5. **Don't trust LLM-simulated students to validate anything.** Two 2026 papers show sims are sycophantic and unfaithful to real misconceptions (#33). Sims are a lint, not an oracle (M10).
6. **Beware the fluency illusion at the product level.** Metacomprehension is near-chance (#14); every feature that makes the learner *feel* fluent (smooth re-explanations, tidy summaries, instant answers to everything) is suspect. The ledger must grade retrieval, never exposure — the audit's "asked ≠ learned" finding, now with a calibration citation.
7. **Don't build note-taking dogma.** The longhand-beats-laptop result failed direct replication (#16). The defensible line is *generation vs transcription*, and even that is contested — so desk writing should be encouraged as thinking, not marketed as a proven memory technique.
8. **Over-personalization and friction-removal compound into offloading.** Offloading research (#38, #39, #40) says fluent, eager assistance trains reliance. The professor's stance table needs a "make them do it" branch that fires even when help would be smoother — and Lee et al. (#40) suggest an underused move: occasionally ask the learner to verify the professor.
9. **Learner-facing concept maps: handle with care.** Karpicke & Blunt (#7) beat maps with retrieval; maps survive as a *joint construction* surface on the desk (#8), not as a study deliverable the professor generates and hands over.

---

## 6. IF WE ONLY DID ONE THING

**Make every teaching beat open with a confidence-tagged, page-anchored prediction — and let the ledger learn from the error.**

One mechanism, three established effects stacked, near-zero engineering: the pretest (E1: probe before teach, #10), the calibration tag (M5: sure/think-so/guessing, #14), and the spatial anchor (M2: the probe and its repair cite the exact page region, #20). High-confidence errors — the most valuable events in all of learning science (hypercorrection, #10) — become the professor's primary raw material, exactly as axiom 5 demands ("error is the raw material"). It costs a prompt change, one ledger field, and a randomization flag. It is measurable in two weeks (E1/E2). And it is the one thing an ordinary ChatGPT-with-the-PDF structurally cannot do, because it requires the graded longitudinal ledger: ChatGPT can ask a question, but it cannot *remember your wrong answers for months and aim them back at you at the forgetting edge*. That asymmetry — error memory as the moat — is the frontier this document keeps pointing at from thirty different directions.

---

*Residual risks: effect sizes in education rarely survive context transfer; most Lane-E RCTs are 2024–2026 and single-domain; the spatial-cueing mechanism (M2/Moonshot 1) rests on old incidental-memory results and one VR study — E3 exists precisely to test it before investment. See provenance sidecar for verification status.*
