export const styles = `
:root{--ink:#18203a;--muted:#596681;--soft:#f6f7fb;--rule:#e1e5ef;--accent:#5048d6;--pale:#efefff;--focus:#6054ed;--gap:clamp(20px,3vw,50px);font:14px/1.5 Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",Arial,sans-serif;color:var(--ink);background:var(--soft);font-synthesis:none}
*{box-sizing:border-box}
body,h1,h2,h3,p{margin:0}
body{display:flex;flex-direction:column;height:100dvh}
button,input,select{font:inherit;color:inherit}
button,select{cursor:pointer}
button{border:0;background:none;padding:0;display:inline-flex;align-items:center;justify-content:center;gap:8px;font-weight:550}
button:disabled{cursor:default}
button:disabled:not(.primary){opacity:.52}
button:focus-visible,select:focus-visible,.search:focus-within{outline:3px solid #8d86ff;outline-offset:2px}
[hidden]{display:none!important}
h1{font-size:clamp(23px,2.1vw,32px);line-height:1.2;letter-spacing:-.038em;overflow-wrap:anywhere}
h2{font-size:16px;letter-spacing:-.02em}h3,.captions{text-transform:uppercase;color:var(--muted);letter-spacing:.095em;font-size:10.5px;font-weight:650}
svg{width:17px;height:17px;flex:none;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
.symbols{position:absolute;width:0;height:0}
header,nav,.brand,.read,.actions,.search,.pair,.entry,.foot,.title,.path,.source-controls,.tabs,.line-name,.crumb{display:flex;align-items:center}
header{height:68px;flex:none;background:white;border-bottom:1px solid var(--rule);padding:0 28px;gap:clamp(24px,5vw,100px)}
.brand{gap:10px;font-weight:700;letter-spacing:-.035em;font-size:19px;white-space:nowrap}
nav{gap:24px;height:100%}
nav button{height:100%;color:var(--muted);border-bottom:3px solid transparent;padding:3px 6px 0}
nav [aria-current=page]{color:var(--accent);border-color:var(--accent)}
.actions{margin-left:auto;gap:20px}
.read{gap:6px;color:var(--muted);font-size:13px}.read svg{width:15px}
#reload,.tool,.back{height:35px;border:1px solid #d9deeb;border-radius:8px;padding:0 13px;background:white;box-shadow:0 1px 2px #18203a08;font-size:13px}
#reload:hover,.tool:hover,.back:hover{color:var(--accent);border-color:#ada8f1}
#notice{padding:9px 24px;font-size:13px;background:#fff6e3;border-bottom:1px solid #f6deb4;color:#805008}
#explore{flex:1;min-height:0;display:grid;grid-template-columns:clamp(258px,22vw,326px) minmax(0,1fr)}
aside{background:white;border-right:1px solid var(--rule);display:flex;flex-direction:column;min-height:0;min-width:0}
.pad{padding:24px 20px 17px;border-bottom:1px solid var(--rule)}
.spread,.bar,.headline{display:flex;align-items:center;justify-content:space-between;gap:12px}
.pad h2{font-size:18px}
.count,.steps,.tag{border-radius:6px;background:#f1f3f8;color:var(--muted);font-size:12px;font-weight:550;padding:3px 8px}
.search{height:39px;border:1px solid #d8deea;border-radius:8px;gap:9px;padding:0 10px;color:var(--muted);margin:18px 0 10px;box-shadow:0 1px 3px #18203a05}
.search input{min-width:0;flex:1;border:0;padding:0;outline:0;color:var(--ink);font-size:13px}
kbd{border:1px solid var(--rule);border-radius:5px;line-height:18px;width:19px;text-align:center;background:var(--soft)}
.pair{gap:8px}
select{min-width:0;flex:1;height:34px;background:white;border:1px solid #dbe0eb;border-radius:7px;padding:0 6px;font-size:13px}
#results,main{overflow:auto;min-height:0;scrollbar-width:thin;scrollbar-color:#d3d8e4 transparent}
#results{flex:1;padding:0 12px 14px}
#results h3{margin:20px 10px 6px}
.entry{width:100%;padding:8px 10px;border-radius:8px;font-weight:500;text-align:left;margin:1px 0;gap:10px}
.clip{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.entry .clip{flex:1}.entry small{color:var(--muted);font-size:11px}
.entry:hover,.line:hover{background:#f7f8fc}
.entry[aria-current=true]{background:var(--pale);color:#3932b8;font-weight:650}
.mark{display:grid;place-items:center;background:#edf1fb;color:#476299;border-radius:8px;height:32px;width:32px;flex:none}
.mark.field{background:#f1ebff;color:#794aca}.mark.api{background:#e5f0ff;color:#2d64b6}.mark.test{background:#e2f6ee;color:#12775c}.mark.database{background:#e1f4fa;color:#11728c}.mark.cube{background:#fef0dc;color:#ac5d08}.mark.alert{background:#ffeded;color:#ac4046}
.entry .mark,.line .mark{height:24px;width:24px;border-radius:6px}
.entry svg,.line svg{width:15px;height:15px}
.foot{border-top:1px solid var(--rule);padding:17px 21px;font-size:12px;color:var(--muted);gap:9px}
.foot code{margin-left:auto}.dot{width:7px;height:7px;background:#18a47d;box-shadow:0 0 0 3px #e0f8ed;border-radius:50%}
main{padding:26px var(--gap) 40px;min-width:0}
main>*{max-width:1350px;margin-inline:auto}
#heading{outline:none;scroll-margin:16px}
.crumb{color:var(--muted);font-weight:500;font-size:13px;gap:8px;min-height:28px}
.crumb>svg{width:13px}.back{padding:0;width:27px;height:27px;border-radius:7px;margin-right:4px}.back svg{transform:rotate(180deg);width:14px}
.headline{margin:12px 0 7px}.title{gap:12px;min-width:0}.tag{color:#4d40bd;background:#e9e8ff;font-weight:600}.source-controls{gap:8px;flex:none}
.lineage{background:#f6f6ff;color:#453f9b;padding:14px 20px;overflow-wrap:anywhere;font-size:13px}.lineage p{margin-top:6px}.lineage h3{color:#433ca2}
.owner{font-size:12px;color:var(--muted);display:block;overflow-wrap:anywhere;margin-top:5px}
.crumb>span:first-of-type{overflow-wrap:anywhere;max-width:50%}
#results h3{overflow-wrap:anywhere}
.path{gap:7px;color:var(--muted);font:12.5px/1.6 ui-monospace,Consolas,monospace;overflow-wrap:anywhere}
.box{border-radius:14px;border:1px solid #dfe3ee;background:white;box-shadow:0 2px 5px #10235404,0 5px 18px #10235403;overflow:hidden;margin-top:20px}
.graph{margin-top:24px}
.bar{height:58px;padding:0 20px;border-bottom:1px solid var(--rule)}
.tabs{gap:3px;padding:3px;border:1px solid #e6e8f1;border-radius:9px;background:#f4f5fa}
.tabs button{font-size:12.5px;padding:5px 13px;color:var(--muted);line-height:18px;border-radius:6px}
.tabs [aria-pressed=true]{background:white;color:#373099;box-shadow:0 1px 3px #24316623}
#canvas{background:radial-gradient(#dce0f1 .9px,transparent 1px) 0 0/18px 18px,#fcfcff;display:grid;align-items:center;gap:7%;padding:30px 4%;min-height:278px;position:relative;grid-template-columns:repeat(2,minmax(0,1fr))}
#canvas.both{grid-template-columns:repeat(3,minmax(0,1fr))}
.wires{position:absolute;inset:0;height:100%;width:100%;stroke:#9997dc;stroke-width:1.7;pointer-events:none}
.wires circle{fill:white;stroke:var(--accent)}
.stack{display:grid;gap:11px;min-width:0;width:100%;position:relative;grid-template-columns:minmax(0,1fr)}
.stack h3{text-align:center;line-height:15px;margin-bottom:2px}
.tile{background:white;box-shadow:0 3px 8px #202d5f09,0 1px 2px #202d5f0a;border-radius:11px;border:1px solid #d9dfef;min-height:68px;width:100%;padding:11px 14px;gap:11px;text-align:left;justify-content:flex-start}
.tile:not(:disabled):hover{border-color:var(--accent);transform:translateY(-1px)}.tile.tentative{border-style:dashed}
.primary{background:linear-gradient(130deg,#5952e5,#4238bc);border-color:#4f47d2;color:white;box-shadow:0 6px 14px #4b43c427}
.primary .mark{background:#ffffff29;color:white}
.tile-title{min-width:0;display:grid;gap:2px}
.tile-title small{color:var(--muted);font-size:12px;font-weight:400}
.primary small{color:#efeeff}
.none,.empty{color:var(--muted);font-size:13px;padding:20px 10px;text-align:center}
.none{border:1px dashed #d3d9eb;background:#fafbff;border-radius:10px}
.more{color:var(--accent);font-size:13px;display:flex;margin:10px auto;padding:6px}
#summary{font-size:12px;color:var(--muted)}
.line{display:grid;grid-template-columns:minmax(140px,1.1fr) minmax(98px,.65fr) minmax(150px,1.45fr) 95px 16px;width:100%;text-align:left;padding:12px 20px;gap:14px;align-items:center;font-size:13px;font-weight:400;color:var(--muted)}
.line+.line{border-top:1px solid #ecedf4}
.captions{font-size:10.5px;background:#fafbfe;font-weight:650}
.line-name{min-width:0;color:var(--ink);gap:11px}.line-name strong{font-weight:550}
.steps{justify-self:start;font-weight:500;background:#f1f4f8;padding:2px 8px}
@media(max-width:1040px){.line{grid-template-columns:1fr .66fr 1fr 67px 15px;gap:8px}.tile{padding:9px;gap:7px}.tile .mark{width:26px;height:26px}#canvas{padding:24px 3%;gap:5%}header{gap:20px;padding:0 20px}nav{gap:10px}}
@media(max-width:760px){
 body{height:auto}header{flex-wrap:wrap;height:auto;padding:13px 16px 0;gap:10px}nav{order:3;width:100%;height:40px;gap:15px}.brand{font-size:17px}#reload span,.read svg{display:none}.actions{gap:9px}.read{font-size:12px}#reload{width:32px;height:32px;padding:0}
 #explore{display:block}aside{border:0;border-bottom:1px solid var(--rule)}.pad{padding:14px 16px}.pad h2{font-size:16px}.search{margin:10px 0 8px}#results{flex:auto;height:152px}#results h3{margin:8px 10px 4px}.foot{padding:7px 18px;font-size:11px}
 main{overflow:visible;padding:18px 14px}.source-controls{margin-left:auto}.tool{padding:0 8px;font-size:12px}.headline{flex-wrap:wrap;gap:7px}.path{font-size:11px}.bar{padding:0 12px;gap:6px;height:53px}.bar h2{font-size:14px}.tabs button{font-size:12px;padding:4px 8px}
 #canvas,#canvas.both{grid-template-columns:minmax(0,1fr);gap:18px;padding:17px 22px}.center{order:-1}.wires{display:none}.stack{gap:6px}.stack h3{text-align:left}.tile{min-height:55px;padding:8px 12px}.none{padding:6px}.line{grid-template-columns:minmax(0,1fr) 65px 12px;padding:12px}.line>:nth-child(2),.line>:nth-child(3){display:none}.captions{font-size:10px}.bar:has(#traces){height:auto;flex-wrap:wrap;padding-block:9px}#summary{font-size:11px}.line-name{gap:6px}
}
`;
