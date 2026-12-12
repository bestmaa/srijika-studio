export const adminStyles = {
  'app/admin.css': String.raw`* {
  box-sizing: border-box;
}
body {
  margin: 0;
  font:
    14px/1.5 Inter,
    -apple-system,
    BlinkMacSystemFont,
    'Segoe UI',
    Arial,
    sans-serif;
  background: #f5f7fa;
  color: #17283d;
}
:root {
  --bg: #f5f7fa;
  --paper: white;
  --ink: #17283d;
  --soft: #5b6b82;
  --line: #dfe5ec;
  --mint: #08796e;
  --pale: #e4f7f2;
  --red: #b3323a;
  --shade: 0 2px 4px #0c253007;
}
.dark {
  color-scheme: dark;
  --bg: #0b1520;
  --paper: #132333;
  --ink: #f1f6fc;
  --soft: #a3b6cb;
  --line: #2a3e50;
  --mint: #62dac8;
  --pale: #173e40;
  --red: #ff9898;
}
a {
  color: var(--mint);
  text-decoration: none;
}
svg {
  flex: none;
  vertical-align: middle;
}
button,
input,
textarea,
select {
  color: inherit;
  font: inherit;
}
button,
.primary,
summary,
select {
  cursor: pointer;
}
button,
.primary,
summary,
.badge,
.back,
.pager a,
.mark,
.stamp {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
}
button,
.primary,
.pager a {
  border: 0;
  border-radius: 9px;
  padding: 0 17px;
  background: #08796e;
  color: white;
  font-weight: 600;
  min-height: 41px;
}
button:hover,
.primary:hover {
  background: #08655d;
}
button:disabled {
  opacity: 0.65;
  cursor: wait;
}
input:not([type='checkbox']),
textarea,
select,
.search,
.switch {
  background: var(--paper);
  color: var(--ink);
  border: 1px solid var(--line);
  border-radius: 9px;
  padding: 0 12px;
  min-width: 0;
  max-width: 100%;
  height: 42px;
}
textarea {
  height: 120px;
  padding: 12px;
}
input::placeholder {
  color: var(--soft);
}
label {
  display: grid;
  gap: 6px;
  font-size: 13px;
  font-weight: 600;
  overflow-wrap: anywhere;
}
:focus-visible,
.search:focus-within {
  outline: 3px solid #19ab9c;
  outline-offset: 3px;
}
h1,
h2,
p,
dl,
dd {
  margin: 0;
}
h1,
h2,
strong {
  font-weight: 650;
}
h1 {
  font-size: clamp(27px, 2.2vw, 36px);
  letter-spacing: -0.04em;
  line-height: 1.2;
  overflow-wrap: anywhere;
}
h2 {
  font-size: 18px;
  letter-spacing: -0.025em;
  overflow-wrap: anywhere;
}
.sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}
.workspace {
  display: flex;
  min-height: 100vh;
  min-height: 100dvh;
  background: var(--bg);
  color: var(--ink);
}
aside {
  position: sticky;
  top: 0;
  width: 236px;
  flex: none;
  height: 100dvh;
}
.rail {
  height: 100%;
  display: flex;
  flex-direction: column;
  background: #101e30;
  color: #bfcbdb;
  padding: 0 15px;
}
.narrow-label {display:none}
.brand {
  display: flex;
  align-items: center;
  gap: 11px;
  font-size: 20px;
  letter-spacing: -0.7px;
  font-weight: 700;
  color: white;
  padding: 23px 10px 26px;
}
.mark {
  width: 35px;
  height: 35px;
  border-radius: 10px;
  background: linear-gradient(140deg, #64eed2, #29bfae);
  color: #0e2f3e;
}
.rail nav {
  overflow: auto;
  scrollbar-width: thin;
  scrollbar-color: #39495c transparent;
  flex: 1;
}
.rail a,
.rail form button {
  display: flex;
  align-items: center;
  gap: 13px;
  font-weight: 500;
  padding: 10px 13px;
  color: inherit;
  border-radius: 8px;
  margin-bottom: 3px;
  overflow-wrap: anywhere;
  justify-content: start;
  background: none;
}
.rail a:hover,
.rail button:hover {
  background: #213449;
  color: white;
}
.rail a[aria-current] {
  color: #80ead7;
  background: #173e45;
  font-weight: 600;
}
.rail-label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  text-transform: uppercase;
  font-size: 10.5px;
  font-weight: 650;
  color: #94a8c1;
  letter-spacing: 0.12em;
  margin: 19px 10px 10px;
  padding-top: 19px;
  border-top: 1px solid #2b384a;
}
.rail-label span {
  font-weight: 500;
  letter-spacing: 0;
  border-radius: 5px;
  padding: 1px 6px;
  background: #25354b;
  color: #c0ccda;
}
.rail form {
  border-top: 1px solid #2b384a;
  padding: 12px 0;
}
.rail form button {
  width: 100%;
  margin: 0;
}
.canvas {
  flex: 1;
  min-width: 0;
}
.topbar {
  display: flex;
  gap: 13px;
  align-items: center;
  padding: 0 clamp(18px, 3.3vw, 65px);
  height: 68px;
  background: var(--paper);
  border-bottom: 1px solid var(--line);
  color: var(--soft);
  font-size: 13px;
}
.topbar a {
  color: inherit;
}
.topbar a:hover,
.back:hover,
.table-wrap a:hover {
  text-decoration: underline;
}
.topbar strong {
  color: var(--ink);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.topbar button,
.switch button,
.close {
  padding: 0;
  background: none;
  color: inherit;
  min-height: 34px;
  min-width: 34px;
  border-radius: 6px;
}
.topbar button:hover,
.switch button:hover {
  background: var(--bg);
}
.desktop,
.mobile {
  margin-left: -8px;
}
.theme {
  margin-left: auto;
  border: 1px solid var(--line);
}
.mobile,
.folded aside,
.close {
  display: none;
}
dialog {
  margin: 0;
  border: 0;
  padding: 0;
  width: min(84vw, 290px);
  max-height: none;
  height: 100dvh;
  background: transparent;
}
dialog::backdrop {
  background: #06122190;
}
dialog .close {
  display: flex;
  margin-left: auto;
}
.canvas main {
  max-width: 1480px;
  margin: auto;
  padding: 32px clamp(18px, 3.3vw, 65px) 60px;
}
.hero {
  position: relative;
  overflow: hidden;
  border-radius: 17px;
  background:
    radial-gradient(ellipse at 80% 80%, #12645f, transparent 55%),
    linear-gradient(110deg, #10273c, #12394b);
  color: white;
}
.stack {
  position: absolute;
  right: 0;
  top: 0;
  height: 100%;
  mask-image: linear-gradient(90deg, transparent, black 40%);
}
.intro {
  position: relative;
  padding: 30px 34px;
}
.intro p {
  color: #c1d7df;
  margin: 7px 0 23px;
  font-size: 15px;
}
.stats,
.stats span,
.tools,
.switch,
.heading,
.results,
.pager,
.filters,
.confirm {
  display: flex;
  align-items: center;
}
.stats {
  gap: 0;
  flex-wrap: wrap;
  row-gap: 10px;
  font-size: 13px;
  font-weight: 500;
}
.stats span {
  gap: 7px;
}
.stats span + span {
  border-left: 1px solid #ffffff35;
  padding-left: 18px;
  margin-left: 18px;
}
.stats svg {
  color: #73dfcd;
}
.tools {
  gap: 12px;
  margin: 26px 0 21px;
}
.tools select {
  font-weight: 500;
  min-width: 125px;
}
.search {
  flex: 1;
  max-width: 420px;
  margin-right: auto;
  display: flex;
  align-items: center;
  gap: 9px;
  color: var(--soft);
  box-shadow: var(--shade);
  font-size: 14px;
  font-weight: 400;
}
.search input[type='search'] {
  width: 100%;
  padding: 0;
  outline: none;
  border: 0;
  height: 38px;
}
kbd {
  border: 1px solid var(--line);
  border-radius: 5px;
  line-height: 20px;
  padding: 0 6px;
  background: var(--bg);
}
.switch {
  gap: 2px;
  padding: 3px;
}
.switch button[aria-pressed='true'] {
  background: var(--pale);
  color: var(--mint);
}
.directory {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(243px, 100%), 1fr));
  gap: 17px;
}
.tile {
  position: relative;
  min-width: 0;
  display: grid;
  grid-template-columns: 1fr auto;
  align-items: center;
  gap: 5px 10px;
  padding: 20px;
  background: var(--paper);
  border: 1px solid var(--line);
  border-radius: 14px;
  color: var(--ink);
  box-shadow: var(--shade);
  transition:
    border-color 0.16s,
    box-shadow 0.16s;
}
.tile:hover {
  border-color: var(--mint);
  box-shadow: 0 6px 20px #10273810;
}
.stamp {
  border-radius: 11px;
  width: 41px;
  height: 41px;
  margin-bottom: 9px;
}
.tint0 {
  color: #3865ca;
  background: #e9f0ff;
}
.tint1 {
  color: #8852cd;
  background: #f2eaff;
}
.tint2 {
  color: #078476;
  background: #ddf6f0;
}
.tint3 {
  color: #b76a07;
  background: #fff2dc;
}
.tint4 {
  color: #b7426a;
  background: #fce8f0;
}
.tint5 {
  color: #1a809e;
  background: #e0f4fb;
}
.tile strong {
  font-size: 17px;
  letter-spacing: -0.02em;
  grid-column: 1/-1;
  overflow-wrap: anywhere;
}
.tile small {
  font-size: 13px;
  color: var(--soft);
}
.tile > svg {
  position: absolute;
  top: 20px;
  right: 19px;
  color: var(--soft);
}
.tile:hover > svg {
  color: var(--mint);
}
.badge {
  gap: 5px;
  font-size: 12px;
  font-weight: 500;
  padding: 3px 9px;
  background: var(--bg);
  color: var(--soft);
  border-radius: 20px;
  white-space: nowrap;
}
.badge.edit {
  color: var(--mint);
  background: var(--pale);
}
.directory.rows {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.rows .tile {
  grid-template-columns: auto 1fr 18% auto auto;
  padding: 12px 18px;
  gap: 18px;
}
.rows strong {
  grid-column: auto;
  font-size: 15px;
}
.rows .stamp {
  margin: 0;
  width: 34px;
  height: 34px;
}
.rows .tile > svg {
  position: static;
}

.back {
  font-size: 13px;
  margin-bottom: 12px;
}
.heading,
.results {
  justify-content: space-between;
  gap: 14px;
  flex-wrap: wrap;
}
.canvas section:not(.hero),
.auth {
  padding: 24px;
  margin-top: 21px;
  border-radius: 14px;
  border: 1px solid var(--line);
  background: var(--paper);
  box-shadow: var(--shade);
  overflow-wrap: anywhere;
}
.canvas section.records {
  padding: 0;
  overflow: hidden;
}
.records details {
  padding: 16px 22px;
  background: var(--paper);
  border-bottom: 1px solid var(--line);
}
summary {
  font-weight: 600;
  color: var(--mint);
}
summary:after {
  content: '+';
  margin-left: 4px;
}
details[open] > summary:after {
  content: '−';
}
.filters {
  align-items: flex-end;
  gap: 14px;
  flex-wrap: wrap;
}
details .filters {
  margin-top: 16px;
}
.filters label {
  flex: 1 1 165px;
  min-width: 0;
}
.filters a {
  line-height: 42px;
}
.results,
.pager {
  padding: 17px 22px;
}
.results .search {
  flex: 0 1 300px;
  margin: 0;
}
.table-wrap {
  overflow: auto;
}
.table-wrap:focus-visible {
  outline-offset: -3px;
}
table {
  border-collapse: collapse;
  text-align: left;
  font-size: 14px;
  width: 100%;
}
td,
th {
  padding: 14px 22px;
  max-width: 460px;
  min-width: 125px;
  overflow-wrap: anywhere;
  border-block: 1px solid var(--line);
}
th {
  background: var(--bg);
  font-size: 12px;
  color: var(--soft);
  font-weight: 600;
}
td:first-child {
  width: 25%;
}
td a {
  font-family: ui-monospace, monospace;
  font-size: 13px;
}
tbody tr:hover {
  background: var(--bg);
}
.pager {
  gap: 10px;
  color: var(--soft);
  font-size: 13px;
  flex-wrap: wrap;
}
.pager span {
  margin-right: auto;
}
.pager a {
  border: 1px solid var(--line);
  color: var(--mint);
  background: transparent;
  min-height: 35px;
}
.feedback {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(320px, 100%), 1fr));
  gap: 18px;
  margin-top: 18px;
  align-items: end;
}
.feedback button,
.feedback p,
.confirm,
.feedback label:not(.field) {
  grid-column: 1/-1;
}
.feedback button {
  justify-self: start;
  text-transform: capitalize;
}
.feedback p:empty {
  display: none;
}
.feedback label {
  min-width: 0;
  text-transform: capitalize;
}
.feedback p,
.danger h2 {
  color: var(--red);
}
.feedback p.success {
  color: var(--mint);
}
.confirm {
  font-weight: 500;
  overflow-wrap: anywhere;
  min-width: 0;
}
.danger button {
  background: #b3323a;
}
.operation h2,
.danger h2 {
  text-transform: capitalize;
}
dl {
  margin-top: 15px;
}
dl div {
  border-top: 1px solid var(--line);
  display: grid;
  grid-template-columns: 25% 1fr;
  padding: 13px 0;
  gap: 15px;
}
dt {
  font-weight: 600;
  color: var(--soft);
}
.empty {
  display: grid;
  justify-items: center;
  gap: 14px;
  padding: 48px 12px;
  text-align: center;
  color: var(--soft);
}
.nodes {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 22px;
}
.nodes a {
  font-size: 13px;
  background: var(--pale);
  padding: 6px 10px;
  border-radius: 7px;
  max-width: 100%;
}
.connections li {
  margin: 14px 0;
}
.connections p {
  font-size: 13px;
  color: var(--soft);
}
.connections figure {
  margin: 18px 0;
}
.auth {
  margin: 12vh auto;
  width: min(92%, 420px);
  padding: 32px;
}
.auth .mark {margin-right:10px}
.auth h1 {
  margin-top: 20px;
  font-size: 25px;
}
.auth button {
  width: 100%;
}
@media (min-width: 850px) {
  .directory:not(.rows) {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}
@media (min-width: 1330px) {
  .directory:not(.rows) {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}
@media (max-width: 1100px) {
  .stack {
    right: -60px;
  }
  .intro {
    padding: 26px;
  }
  .tile {
    padding: 16px;
  }
  .directory {
    gap: 12px;
  }
}
@media (max-width: 980px) {
  .wide-label {display:none}
  .narrow-label {display:inline}
  aside,
  .desktop {
    display: none;
  }
  .mobile {
    display: inline-flex;
  }
}
@media (max-width: 740px) {
  .stack {
    opacity: 0.38;
    right: -155px;
  }
  .directory {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .stats span + span {
    padding-left: 10px;
    margin-left: 10px;
  }
  .intro {
    padding: 23px 18px;
  }
  .intro p {
    font-size: 13px;
  }
  .stats {
    font-size: 12px;
  }
  .rows .tile {
    gap: 9px;
    padding: 12px;
    grid-template-columns: auto 1fr auto;
  }
  .rows small,
  .rows .tile > svg {
    display: none;
  }
  .topbar {
    height: 58px;
    gap: 8px;
  }
  .canvas main {
    padding-top: 19px;
  }
  .tools {
    flex-wrap: wrap;
    margin: 18px 0;
    gap: 10px;
  }
  .search {
    flex: 1 1 100%;
    max-width: none;
  }
  .switch {
    margin-left: auto;
  }
  .tile strong {
    font-size: 15px;
  }
  .tile:not(.rows .tile) .badge {
    grid-column: 1/-1;
    justify-self: start;
  }
  .tile {
    padding: 14px;
  }
  .tile > svg {
    right: 12px;
    top: 13px;
  }
  .stamp {
    margin-bottom: 3px;
  }
  .canvas section:not(.hero, .records) {
    padding: 17px;
  }
  .records details,
  .results,
  .pager {
    padding: 15px;
  }
  .results .search {
    flex: 1 1 100%;
  }
  .filters label {
    flex-basis: 100%;
  }
  .table-wrap table,
  .table-wrap tbody,
  .table-wrap tr,
  .table-wrap td {
    display: block;
  }
  .table-wrap thead {
    display: block;
    width: 1px;
    position: absolute;
    clip-path: inset(50%);
    height: 1px;
    overflow: hidden;
  }
  .table-wrap td {
    width: 100%;
    max-width: none;
    border: 0;
    padding: 5px 16px;
  }
  .table-wrap td:before {
    content: attr(data-label);
    display: block;
    font-weight: 600;
    color: var(--soft);
    font-size: 12px;
  }
  .table-wrap tr {
    padding: 10px 0;
    border-block: 1px solid var(--line);
  }
  dl div {
    grid-template-columns: 1fr;
    gap: 4px;
  }
}
@media (max-width: 359px) {
  .directory {
    grid-template-columns: 1fr;
  }
  .intro {
    padding: 17px 12px;
  }
  .stats {
    font-size: 11px;
  }
  .stats span {
    gap: 3px;
  }
}

.rail form button {
  justify-content: center;
}
td a {
  font: inherit;
  font-weight: 600;
}
td a svg {
  margin-left: 4px;
}
.identifier {
  font:
    12px ui-monospace,
    monospace;
  min-height: 30px;
  background: var(--bg);
  color: var(--soft);
  padding: 6px 8px;
  text-align: left;
  overflow-wrap: anywhere;
  display: block;
  max-width: 100%;
  border-radius: 5px;
}
.identifier:hover {
  color: var(--mint);
  background: var(--pale);
}
@media (max-width: 740px) {
  .intro p {
    max-width: 70%;
  }
  .stack {
    opacity: 0.26;
  }
  .tile:not(.rows .tile) .badge {
    margin-top: 3px;
  }
}
`,
};
