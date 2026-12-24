import { renderActivity, activityStyles } from './activity.js';
import { srijikaMarkUri } from '@srijika/developer-engine';
import { mountExplorer } from './client.js';
import { styles } from './styles.js';

export const explorerStyles = styles + activityStyles;
export const explorerScript =
  '(' + mountExplorer.toString() + ')(' + renderActivity.toString() + ');';
export const explorerPage = `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Architecture · Srijika Studio</title><link rel="icon" href="${srijikaMarkUri}">
<link rel="stylesheet" href="./app.css"><script defer src="./app.js"></script>
</head>
<body>
<svg aria-hidden="true" class="symbols" xmlns="http://www.w3.org/2000/svg">
<symbol id="map" viewBox="0 0 24 24"><rect x="8" y="2" width="8" height="6" rx="1.6"/><path d="M12 8v5M5 16v-3h14v3"/><rect x="2" y="16" width="6" height="6" rx="1.5"/><rect x="16" y="16" width="6" height="6" rx="1.5"/></symbol>
<symbol id="refresh" viewBox="0 0 24 24"><path d="M21 11a9 9 0 1 0-3 8M21 4v7h-7"/></symbol>
<symbol id="search" viewBox="0 0 24 24"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></symbol>
<symbol id="source" viewBox="0 0 24 24"><path d="m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16"/></symbol>
<symbol id="copy" viewBox="0 0 24 24"><rect x="8" y="8" width="13" height="13" rx="2"/><path d="M15 5V3H4a1 1 0 0 0-1 1v11h2"/></symbol>
<symbol id="lock" viewBox="0 0 24 24"><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 1 1 8 0v3M12 14v3"/></symbol>
<symbol id="field" viewBox="0 0 24 24"><path d="M5 4h14v4M5 8V4m7 0v16m-4 0h8"/></symbol>
<symbol id="database" viewBox="0 0 24 24"><ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 4 16 4 16 0V5M4 12c0 4 16 4 16 0"/></symbol>
<symbol id="api" viewBox="0 0 24 24"><path d="M8 3H7a2 2 0 0 0-2 2v5l-2 2 2 2v5a2 2 0 0 0 2 2h1M16 3h1a2 2 0 0 1 2 2v5l2 2-2 2v5a2 2 0 0 1-2 2h-1M10 12h4"/></symbol>
<symbol id="test" viewBox="0 0 24 24"><path d="m4 12 5 5L20 6"/></symbol>
<symbol id="activity" viewBox="0 0 24 24"><path d="M3 18V8m6 10V3m6 15V9m6 9v-5"/></symbol>
<symbol id="next" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></symbol>
<symbol id="alert" viewBox="0 0 24 24"><path d="M12 3 2 21h20ZM12 10v4m0 3v.5"/></symbol>
<symbol id="cube" viewBox="0 0 24 24"><path d="m12 2 9 5v10l-9 5-9-5V7ZM3 7l9 5 9-5m-9 5v10"/></symbol>
</svg>
<header>
<div class="brand"><img width="32" height="32" alt="" src="${srijikaMarkUri}">Srijika Studio</div>
<nav aria-label="Workspace">
<button type="button" id="architecture" aria-current="page"><svg><use href="#map"/></svg>Architecture</button>
<button type="button" id="tasks" hidden><svg><use href="#activity"/></svg>Activity</button>
</nav>
<div class="actions"><span class="read"><svg><use href="#lock"/></svg>Read only</span><button id="reload" title="Refresh workspace" aria-label="Refresh workspace"><svg><use href="#refresh"/></svg><span>Refresh</span></button></div>
</header>
<div id="notice" role="status" hidden></div>
<div id="explore">
<aside>
<div class="pad"><div class="spread"><h2>Explorer</h2><span id="total" class="count"></span></div>
<label class="search"><svg><use href="#search"/></svg><input id="find" type="search" placeholder="Search workspace" aria-label="Search workspace"><kbd>/</kbd></label>
<div class="pair"><select id="app" aria-label="Filter by app"></select><select id="kind" aria-label="Filter by type"></select></div>
</div>
<div id="results" aria-label="Workspace results"></div>
<div class="foot" id="version"></div>
</aside>
<main>
<div id="heading" tabindex="-1"></div>
<section class="box graph"><div class="bar"><h2>Connections</h2><div class="tabs" id="modes" aria-label="Connection filters"><button value="both" aria-pressed="true">Both</button><button value="out">Uses</button><button value="in">Used by</button></div></div>
<div id="canvas"><div class="empty">Reading the local graph…</div></div>
</section>
<section class="box"><div class="bar"><div id="traces" class="tabs" aria-label="Trace filters"><button value="impact" aria-pressed="true">Impact</button><button value="tests">Tests</button><button value="unknown">Unresolved</button></div><span id="summary"></span></div>
<div id="paths"></div></section>
</main>
</div>
<main id="dashboard" hidden tabindex="-1"></main>
</body></html>`;
