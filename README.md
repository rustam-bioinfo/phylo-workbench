# Phylo Workbench

Explore phylogenetic trees and annotate tips with sample metadata. The app runs in your browser and reads selected data files locally.

## Quick start

1. Download or clone this repository and open a terminal in its root directory.
2. On Windows, run `py -m http.server 8000 -b 127.0.0.1`. On macOS or Linux, use `python3 -m http.server 8000 -b 127.0.0.1`.
3. Open `http://127.0.0.1:8000` and load [`examples/demo.nwk`](examples/demo.nwk). You can explore the tree without metadata.
4. Attach [`examples/demo.tsv`](examples/demo.tsv). Select `sample_id` as the ID column and `lineage` as the variant column. Add `collection_year` as a metadata track to see the year associated with each tip.

Tip labels and metadata IDs must match exactly. Duplicate identifiers are rejected when attaching metadata.

See the [local viewer guide](docs/local-viewer.md) and [project roadmap](docs/roadmap.md).
