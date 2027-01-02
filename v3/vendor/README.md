# Vendored third-party engines

Bundled so PDF and OCR import run on the device with no CDN. Files are copied unmodified from the
npm packages below. They load only when a PDF or image is imported and are not in the offline
precache. To update: `npm pack <package>@<version>`, copy the same files, update this table, and
run `node scripts/v3-release.mjs`.

| File                                                        | From                                             | License                                                     |
| ----------------------------------------------------------- | ------------------------------------------------ | ----------------------------------------------------------- |
| `pdfjs/pdf.min.js`, `pdfjs/pdf.worker.min.js`               | `pdfjs-dist@6.5.438` `build/`                    | Apache-2.0 (`pdfjs/LICENSE`)                                |
| `tesseract/tesseract.esm.min.js`, `tesseract/worker.min.js` | `tesseract.js@7.0.0` `dist/`                     | Apache-2.0 (`tesseract/LICENSE-tesseract.js.md`)            |
| `tesseract/tesseract-core-simd-lstm.wasm.js`                | `tesseract.js-core@7.0.0`                        | Apache-2.0 (`tesseract/LICENSE-tesseract.js-core`)          |
| `tesseract/eng.traineddata.gz`                              | `@tesseract.js-data/eng@1.0.0` `4.0.0_best_int/` | MIT package; model from tesseract-ocr/tessdata (Apache-2.0) |

The two pdf.js files are `.mjs` in the package and are renamed to `.js` here, unchanged inside: common servers, stock nginx
included, send `.mjs` with a type that browsers refuse for scripts.

## Data

`dist/starter.js`, the list Quick add guesses a category from, holds about 1,900 shop and service
names and 1,000 everyday things. Most shops were picked with `name-suggestion-index@9.1.20261231`
(BSD-3-Clause, `name-suggestion-index/LICENSE.md`), OpenStreetMap's list of brands by type and
country. The rest was written by hand. Nothing is looked up while the app runs.

## Security

The OCR worker needs `'wasm-unsafe-eval'`; `v3/_headers` grants it to `/vendor/tesseract/*` only.

## SHA-256

```
dbe5a83dc796d22a025b0a8c230046092e5bf75ed5093076ec566b51882ac51b  ./name-suggestion-index/LICENSE.md
0d542e0c8804e39aa7f37eb00da5a762149dc682d7829451287e11b938e94594  ./pdfjs/LICENSE
3a88402882cfa3e7e72c2c9b5149f52f0f88baf1c5b62aa11a41abdbc2072440  ./pdfjs/pdf.min.js
1e64c8240e54735ec5913b37acd5134747799cb8c6bb3777c70adbc01232d2aa  ./pdfjs/pdf.worker.min.js
c6596eb7be8581c18be736c846fb9173b69eccf6ef94c5135893ec56bd92ba08  ./tesseract/LICENSE-tesseract.js-core
b40930bbcf80744c86c46a12bc9da056641d722716c378f5659b9e555ef833e1  ./tesseract/LICENSE-tesseract.js.md
45b4cb346724ac1774f1c36f42f182b887bcdb28ebe63e6fff90ac41f3fcff91  ./tesseract/eng.traineddata.gz
c58b46a4c796c0b8afccf77591d5b875b6896b45d402bbce8caa6f5362447b38  ./tesseract/tesseract-core-simd-lstm.wasm.js
64871d76c75609fd5413b88a8171e2ef40deedd77d5875ba23df104b2d05eb29  ./tesseract/tesseract.esm.min.js
576b7df7e3393e137e51849357c9adb53fe7ac1bb69bfa06cf3d61520f182c6d  ./tesseract/worker.min.js
```
