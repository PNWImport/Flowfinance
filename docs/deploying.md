# Hosting FlowFinance

FlowFinance has no server part. Publish the contents of `v3/` to any static host that uses HTTPS (`localhost` also
works) and it runs.

## Cloudflare Pages

Create a project with [Direct Upload](https://developers.cloudflare.com/pages/get-started/direct-upload/) and drop in
the `v3/` folder. There is no build step.

## Security headers

`v3/_headers` carries the security headers for hosts that support that format (Cloudflare Pages, Netlify). On any other
host, set the same headers in its own configuration. Speak, the microphone button, does not work under a
`Permissions-Policy` that says `microphone=()`.

PDF and screenshot import use engines bundled in `v3/vendor/` (pdf.js and Tesseract OCR; see
[`v3/vendor/README.md`](../v3/vendor/README.md)), loaded only when such a file is imported. OCR needs
`/vendor/tesseract/*` served with the narrower policy in `_headers`, which uses Cloudflare Pages' `!` syntax to replace
the site-wide one. On hosts that merge duplicate policies instead, OCR stops with an explanation and text PDFs still
work.

## What your visitors get

- **Each person has their own workspace**, stored in their own browser on that device. Nothing is shared or synced, and
  the host never receives it.
- **Use one address.** A different domain, including a host's preview URLs, starts empty.
- **Clearing site data deletes the workspace**, and nobody can recover it. An encrypted backup is the only copy, and the
  way to move to another browser or device.
- **Safari deletes a site's stored data after 7 days of browser use without a visit**
  ([WebKit](https://webkit.org/tracking-prevention/)); the app warns people there. On iPhone and iPad, a Home Screen app
  is exempt. It [starts empty](https://bugs.webkit.org/show_bug.cgi?id=181849), so restore a backup if you already
  entered data in Safari.
