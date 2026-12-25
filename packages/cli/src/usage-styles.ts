export const reportCss = `
* { box-sizing:border-box }
body { margin:0; background:#f5f7fa; color:#17283d; font:14px/1.5 Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",Arial,sans-serif; font-variant-numeric:tabular-nums }
header { background:#fff; border-bottom:1px solid #dfe5ec }
main,header div { width:min(1120px,92%); margin:auto }
main { padding:36px 0 }
header div,header b { display:flex; align-items:center; gap:12px }
header div { justify-content:space-between; padding:17px 0 }
header b { font-size:17px; letter-spacing:-.4px }
header img { flex:none }
.tag { background:#e4f7f2; color:#086b60; padding:5px 12px; font-size:12px; font-weight:600; border-radius:24px }
h1,h2,p { margin:0 }
h1 { font-size:32px; letter-spacing:-1px }
h2 { font-size:17px; letter-spacing:-.3px; margin-bottom:12px }
p,small,.labels,th,.metrics span { color:#5b6b82; font-size:13px }
small { display:block; font-size:12px }
h1+p { margin:3px 0 24px }
section { display:grid; gap:16px; margin-bottom:16px }
.metrics { grid-template-columns:repeat(4,minmax(0,1fr)) }
.dimensions { grid-template-columns:minmax(0,1fr) }
.dimensions th:nth-child(4) { width:auto }
.history + p { margin:16px 0 6px }
.split { grid-template-columns:1.65fr 1fr }
article { padding:22px; border-radius:14px; background:white; border:1px solid #dfe5ec; box-shadow:0 2px 4px #0c253007; min-width:0; overflow-wrap:anywhere }
strong { display:block; font-size:clamp(21px,2.2vw,28px); line-height:1.2; letter-spacing:-.8px; padding:10px 0 8px }
.metrics article:first-child strong { color:#08796e }
.line { display:grid; align-items:center; grid-template-columns:repeat(3,minmax(0,1fr)); gap:10px; text-align:right; padding:12px 0; border-bottom:1px solid #edf0f5 }
.split article:first-child .line { grid-template-columns:1.15fr 1fr 1fr 1fr }
.line:first-of-type { padding-top:6px; padding-bottom:8px }
.line>*:first-child { text-align:left }
.line span { position:relative }
em { position:absolute; bottom:-6px; right:0; height:3px; border-radius:4px; background:#099583 }
article p,article+p { margin-top:16px }
table { width:100%; border-collapse:collapse; text-align:right; table-layout:fixed }
th,td { border-bottom:1px solid #e6ebf1; padding:13px 0 13px 8px }
th { font-weight:500 }
th:first-child,td:first-child { text-align:left; padding-left:0; width:22% }
th:nth-child(4) { width:23% }
tr:last-child td { border-bottom:0 }
code { color:#08796e }
@media(max-width:920px) {
  .metrics { grid-template-columns:repeat(2,minmax(0,1fr)) }
  .split { grid-template-columns:1fr }
}
@media(max-width:720px) {
  main { padding:22px 0 }
  h1 { font-size:27px }
  section { gap:10px; margin-bottom:10px }
  article { padding:16px }
  .line { font-size:12px; gap:5px }
  .split article:first-child .line { grid-template-columns:1.5fr .9fr 1fr 1.2fr }
  table,tbody,tr,td { display:block; width:100% }
  thead { display:none }
  tr+tr { border-top:1px solid #dfe5ec; margin-top:10px; padding-top:10px }
  td { border:none; padding:4px 0; display:flex; justify-content:space-between; gap:8px; align-items:center }
  td:first-child { width:100% }
  td[data-name]::before { content:attr(data-name); font-size:12px; color:#5b6b82; text-align:left }
}
`;
