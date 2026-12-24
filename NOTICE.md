# Third-party components and licenses

Prism's own source code is released under the MIT license (see `LICENSE`). It
downloads and runs several third-party models and engines locally in your
browser; those remain under their own licenses.

| Component | License | How it is used |
| --- | --- | --- |
| Stockfish 17.1 / 19 (WASM builds, via the `stockfish` npm package on unpkg) | GPL-3.0 | Downloaded on first use, run in a Web Worker on your machine. |
| Maia-3 weights (`maia3_simplified.onnx`, CSSLab) | AGPL-3.0 | Downloaded on first use from a pinned commit of `CSSLab/maia-platform-frontend`, integrity-checked (SHA-256), run locally via ONNX Runtime Web. |
| Maia-3 5M ONNX conversion (Chess League Masters) | AGPL-3.0 | Same, from a pinned commit of `ryan-senn/clm-maia3-onnx`. |
| Maia-3 research (CSSLab) | AGPL-3.0 / CC-BY-4.0 data | The underlying project: https://maiachess.com |
| Chess piece artwork (cburnett set, Colin M. L. Burnett) | GPL-2.0-or-later / BSD / CC-BY-SA | Embedded in `src/lib/pieces.ts` as data URIs; attribution retained in that file's header. |
| ONNX Runtime Web | MIT | Bundled module, loaded from jsDelivr at a pinned version. |
| chess.js | BSD-2-Clause | npm dependency — move parsing and legality. |
| React, Zustand, Tailwind CSS, Vite, clsx, tailwind-merge | MIT | npm dependencies. |

## Notes on downloads

- Engine and model files are fetched from their official CDNs, cached by the
  browser (Cache Storage / HTTP cache), and never uploaded anywhere.
- Maia model URLs are pinned to specific upstream commits and verified against
  embedded SHA-256 digests in `src/lib/maia.ts`, so the weights cannot change
  silently. To update a model, bump the pinned commit and its digest together.
- Prism is not affiliated with chess.com; game data is read from the public
  chess.com published-data API at the user's request.
