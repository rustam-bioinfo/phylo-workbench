# Run Phylo Workbench locally

From the repository root, run `py -m http.server 8000 -b 127.0.0.1` on Windows with Python installed. Open `http://127.0.0.1:8000` in Edge or Chrome. The server serves application files only. Selected data are read in the browser, with no external requests or uploads. Stop the server with Ctrl+C.

Choose a single semicolon-terminated Newick tree, then a plain TSV with a header. Enter the exact column names for tip ID and variant. Empty variant cells are reported separately from unmatched IDs. Select a variant and use Previous or Next to move through its exact occurrences without pruning.

## Smoke test

Save `((a:1,b:2):1,(c:2,d:3):1);` as a Newick file. Make a TSV with headers `id` and `variant` and rows a/V1, b/V2, c/V1, d/empty, using tabs between fields. The report should show four tips, two variants, one empty variant and no unmatched tips. Choosing V1 and pressing Next twice should visit a and c while retaining all four tips.
