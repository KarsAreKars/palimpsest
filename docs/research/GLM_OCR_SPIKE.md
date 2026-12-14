# GLM-OCR hosted parsing spike

Date: 2026-12-12
Status: **initial spike passed; scratch adapter/full-book pilot authorized, wholesale migration not authorized**

## Scope

Tested the official global Z.ai `POST /api/paas/v4/layout_parsing` endpoint with `model=glm-ocr`, using Base64 PDF data URIs and Bearer authentication. The production hpub converter was not modified. Raw responses and the standalone harness are local under `/tmp/glm_ocr_eval`; no credentials are stored in this document or tracked files.

The test set combined the deterministic hpub hell corpus, valid human-readable fixtures, six math-rich pages each from Tadelis and the Goodfellow HTML edition, and a 100-page Tadelis chunk (source pages 120–219).

Several hand-rolled hell fixtures are intentionally not valid visual OCR references: CJK glyphs are not drawn, lying-cmap pages visibly contain scrambled letters, and the interleaved two-column fixture physically overlaps text. Those rows remain useful pipeline-invariant probes but were excluded from visual OCR-quality conclusions.

## Measured results

| Test | Result |
|---|---|
| Clean native 5 pages | 5/5 pages; exact text on every page; 4.49 s |
| Scanned 4 pages | 4/4 pages; mean token F1 0.971; 6.01 s |
| Hybrid 6 pages | 6/6 pages; mean token F1 0.988; 7.49 s |
| Ligature 3 pages | Exact text; 2.72 s |
| Valid CJK scan 3 pages | Mean token F1 0.989; two pages perfect; 6.72 s |
| Valid tables 3 pages | 100% expected cell recovery; 11 rows x 4 columns on every page |
| Valid two-column 4 pages | Token F1 0.964; model-native order is row-wise across columns |
| Two-column bbox reconstruction | Sequence score 0.553 -> 0.963 using page dimensions + boxes to read left column then right |
| Tadelis math 6 pages | 6/6 pages; 14 display-formula blocks; 11.61 s; sampled equations faithful; numeric spacing cleanup needed |
| Goodfellow HTML math 6 pages | 6/6 pages; 10 display-formula blocks; 38.26 s; visible source missing-glyph boxes remain boxes |
| Tadelis 100 pages | 100/100 page arrays; 25.26 s; 287,103 Markdown chars; 850 text, 101 formula, 36 table, 35 image blocks; 286,957 total tokens |
| 100-page LaTeX | 1,208 math spans; one KaTeX failure caused by unescaped `S&P`; balanced display delimiters |
| 100-page source prose | Mean source-word recall 0.918, median 0.948 without math stripping; low rows require sampled inspection rather than automatic acceptance |

The source page 147 empty result is correct: the source page is blank. Existing hpub alignment had interpolated text onto that blank page and was not a trustworthy reference for that row.

## Required adapter behavior

1. **Physically split large PDFs.** The API rejects a 417-page PDF even when `start_page_id`/`end_page_id` request only 100 pages. Chunks must themselves be <=100 pages and <=50 MB. Preserve source-page offsets when recombining.
2. **Use actual page dimensions for boxes.** Observed `bbox_2d` values were pixel coordinates, despite documentation describing normalized coordinates. Each block carried `width`/`height`; `data_info.pages` also carried dimensions. Normalize defensively.
3. **Repair column reading order.** Native output interleaves left/right rows. A dimension-aware column sort raised the valid-fixture sequence score to 0.963. Do not assume the model's block index is narration order.
4. **Normalize currency and delimiters.** Currency such as `$100 ... $110` can be parsed as math and swallow prose. One `S&P` span failed KaTeX. Escape literal dollar signs and ampersands before packaging; then validate all math spans.
5. **Retain quality gates and fallback.** Goodfellow's HTML-print PDF visibly contains missing-glyph boxes. GLM faithfully returned `\square`/`\Box`; it did not reconstruct the intended operators. Cloud OCR alone does not satisfy the existing math-repair/regression contract.
6. **Download returned images promptly.** Image blocks are URL-based provenance/assets; do not assume URLs are permanent.
7. **Reject or flag low-coverage pages.** HTTP 200 and a page array are not sufficient. Run existing page coverage, containment, math, citation, and provenance checks on the assembled book.

## Verdict and next gate

GLM-OCR is a credible hosted extraction backend: fast on the 100-page chunk, strong on valid CJK/tables/scans, and useful structured math/layout output. It is not a universal repair authority and its output requires deterministic post-processing.

Proceed only with a **scratch GLM adapter and one full-book pilot**. Build a complete Tadelis hpub in five <=100-page chunks, run the existing hpub gates, and compare against the current hpub for page coverage, math fidelity, reading order, citations, elapsed time, and token cost. Keep the existing converter unchanged and available as fallback. Do not make GLM the primary UX until that full-book gate and the Goodfellow regression are green.
