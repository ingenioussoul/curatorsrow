export const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

// One design system for every page. Light warm olive; Georgia for a gallery feel;
// header, content and footer all share the same .shell width.
const css = `
:root{--bg:#f3f1e4;--mat:#e7e4d0;--ink:#2b2a1e;--muted:#7b775f;--line:#d6d3bb;--olive:#5b6535;--olive-d:#454d28}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;min-height:100vh;display:flex;flex-direction:column;background:var(--bg);color:var(--ink);font:16px/1.6 Georgia,'Iowan Old Style','Palatino Linotype',Palatino,serif;-webkit-font-smoothing:antialiased}
.shell{width:100%;max-width:1360px;margin:0 auto;padding:0 32px}.page{flex:1}
body.narrow .shell{max-width:960px}
a{color:inherit;text-underline-offset:3px;text-decoration-color:#b3af95}a:hover{color:var(--olive-d)}
.top{padding:26px 0 0;display:flex;justify-content:space-between;align-items:center}.menu{position:relative}button.dots{padding:0;width:32px;height:32px;display:grid;place-items:center;background:transparent;border:1px solid transparent;border-radius:14px;color:var(--olive-d)}button.dots:hover,button.dots[aria-expanded=true]{background:var(--mat);border-color:var(--line)}button.dots svg{width:20px;height:20px;fill:currentColor}.menu-panel{position:absolute;right:0;top:38px;min-width:210px;background:#faf9f0;border:1px solid var(--line);border-radius:18px;box-shadow:0 10px 30px rgba(43,42,30,.12);padding:8px;z-index:20}.menu-panel[hidden]{display:none}.menu-panel a{display:block;padding:11px 14px;text-decoration:none;font-size:15px;border-radius:12px}.menu-panel a:hover{background:var(--mat);color:var(--ink)}.menu-panel .sep{height:1px;background:var(--line);margin:6px 8px}.mark{font-size:15px;letter-spacing:.16em;text-transform:uppercase;text-decoration:none;color:var(--olive-d)}.mark:hover{color:var(--ink)}
header{display:flex;justify-content:space-between;align-items:flex-end;gap:14px 24px;flex-wrap:wrap;padding:30px 0 22px;border-bottom:1px solid var(--line)}
h1{font-size:26px;font-weight:400;line-height:1.25;margin:0;letter-spacing:-.005em}
header h1.line{font-size:28px}.soft{font-weight:400;font-style:italic;color:var(--muted);font-size:.64em;letter-spacing:0}
nav a{margin-left:20px;font-size:14px;letter-spacing:.04em}
p{margin:4px 0;color:var(--muted);max-width:62ch}small{display:block;color:var(--muted)}
input{font:inherit;font-size:14px;padding:6px 11px;border:1px solid #bfbb9f;border-radius:12px;background:#faf9f0;color:var(--ink);min-width:0}
textarea{font:inherit;font-size:14px;padding:7px 11px;border:1px solid #bfbb9f;border-radius:12px;background:#faf9f0;color:var(--ink);min-height:90px;resize:vertical;min-width:0}
textarea:focus,input:focus{outline:2px solid var(--olive);outline-offset:1px;border-color:var(--olive)}input::placeholder{color:#a19d85}
button{font:inherit;font-size:14px;font-weight:500;letter-spacing:0;text-transform:none;padding:6px 16px;line-height:1.4;border:0;background:var(--olive-d);color:#f7f5ea;border-radius:14px;cursor:pointer;transition:background .15s,transform .1s}
input,button{height:34px}button.dots{height:32px}button:hover{background:var(--olive)}button:active{transform:scale(.97)}button:disabled{opacity:.45;cursor:default;transform:none}
button.ghost{background:rgba(91,101,53,.13);color:var(--olive-d)}button.ghost:hover{background:rgba(91,101,53,.22)}
form.follow{display:flex;gap:8px;align-items:center}form.follow input{flex:1;width:260px}
form.inline{display:flex;gap:10px;flex-wrap:wrap;max-width:720px}form.inline input{flex:1;min-width:180px}.acts.left{justify-content:flex-start;margin:4px 0 8px}
form.stack{display:flex;flex-direction:column;gap:10px;max-width:440px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,230px),1fr));gap:40px 24px;padding:32px 0 72px}
.card{display:block;text-decoration:none;color:inherit}
.card img{width:100%;aspect-ratio:1;object-fit:contain;padding:7%;background:var(--mat);display:block}
.card b{display:block;margin-top:12px;font-weight:400;font-size:17px;line-height:1.3}
.card span{display:block;color:var(--muted);font-style:italic;font-size:15px}
.sold img{opacity:.5}
.stats{display:flex;justify-content:space-between;gap:16px;padding:28px 0;border-bottom:1px solid var(--line)}.stats>*:last-child{text-align:right}.stats>a{text-decoration:none;color:inherit}.stats>a:hover b{color:var(--ink)}.stats b{display:block;font-size:34px;font-weight:400;line-height:1.1;color:var(--olive-d)}.stats span{font-size:13px;letter-spacing:.12em;text-transform:uppercase;color:var(--muted)}
.curs{border-top:1px solid var(--line)}.cur{padding:24px 0;border-bottom:1px solid var(--line)}.cur-head{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;margin-bottom:16px}.cur h2{font-size:22px;font-weight:400;margin:0}
.minis{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,150px),1fr));gap:16px}.mini{text-decoration:none;display:block}.mini img,.mini i{display:block;width:100%;aspect-ratio:1;object-fit:contain;padding:7%;background:var(--mat)}.mini b{display:block;font-weight:400;font-size:15px;margin-top:8px;line-height:1.3}.mini span{font-size:13px;font-style:italic;color:var(--muted)}
.card img,.mini img,.mini i,.buy{margin:18px 0 6px}.buy button{padding:9px 28px;height:42px;font-size:16px}.held{font-style:italic}.thanks{background:var(--mat);padding:14px 18px;border-radius:12px;margin-bottom:18px}.price+small{display:block;margin-top:-2px}
.detail .figure{border-radius:18px}.card img,.mini img{box-sizing:border-box}
@supports(corner-shape:squircle){button,input,textarea,.menu-panel,.menu-panel a,.card img,.mini img,.mini i,.detail .figure{corner-shape:squircle;border-radius:calc(var(--r,14px)*1.6)}.card img,.mini img,.mini i,.detail .figure,.menu-panel{--r:18px}input,textarea,.menu-panel a{--r:12px}}
header.intro{padding:10px 0 20px}header.intro p{font-size:15px;font-style:italic;max-width:none;margin:0}.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.msg{padding:30px 0}.msg h1{font-size:19px;margin-bottom:10px}
.rows{border-top:1px solid var(--line)}.row{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:16px 0;border-bottom:1px solid var(--line);flex-wrap:wrap}
.chan{border-top:1px solid var(--line);padding:6px 0 12px}
.chead{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;padding:20px 0 8px;flex-wrap:wrap}.chead form{width:100%}.chead h1{font-size:21px}
.acts{display:flex;gap:8px;flex-wrap:wrap;align-items:center;justify-content:flex-end}.acts a{margin-right:6px;font-size:14px}
.chan details{padding:8px 0 16px}summary{cursor:pointer;padding:6px 0;color:var(--olive-d)}
.prow{display:flex;gap:14px;align-items:center;padding:12px 0;border-top:1px solid var(--line);flex-wrap:wrap}
.prose{max-width:68ch;padding:8px 0 56px}.prose h2{font-size:20px;font-weight:400;margin:34px 0 8px}.prose p,.prose li{color:var(--ink);max-width:none;margin:0 0 12px;line-height:1.65}.prose ul{margin:0 0 12px;padding-left:22px}.prose li{margin-bottom:8px}.prose b{font-weight:bold}.fine{font-size:14px;color:var(--muted)!important}.buy .fine{margin:8px 0 0}
.sale{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;padding:14px 0;border-top:1px solid var(--line)}.sale>div:first-child{flex:1;min-width:220px}.sale b{font-weight:400;font-size:18px}.sale>div:last-child{flex-basis:100%}.sale>div:last-child:empty{display:none}.refund{flex-basis:100%;display:flex;flex-direction:column;gap:10px;background:var(--mat);padding:16px;border-radius:14px;margin-top:6px;max-width:560px}.refund label{display:flex;gap:8px;align-items:flex-start;line-height:1.4}.refund input[type=radio],.refund input[type=checkbox]{height:auto;width:auto;margin-top:5px}
.sec{font-size:13px;letter-spacing:.12em;text-transform:uppercase;color:var(--muted);margin:30px 0 8px}.order{display:flex;gap:16px;align-items:flex-start;padding:20px 0;border-top:1px solid var(--line);flex-wrap:wrap}.order img{width:84px;height:84px;object-fit:contain;padding:6px;background:var(--mat);border-radius:14px;flex:none}.order .main{flex:1;min-width:240px}.order b{display:block;font-weight:400;font-size:19px}.order .addr{white-space:pre-line;margin:8px 0;font-size:15px;line-height:1.5}.order .act{display:flex;flex-direction:column;gap:8px;align-items:flex-start;min-width:200px}.order .act input{width:100%}
.edit-slot{flex-basis:100%;margin-left:78px}.edit-slot:empty{display:none}.inline-edit{display:flex;gap:8px;flex-wrap:wrap}.inline-edit input{width:150px;flex:none}
.prow img{width:64px;height:64px;object-fit:contain;padding:4px;background:var(--mat);flex:none}.prow>div:nth-child(2){flex:1;min-width:0}.prow b{font-weight:400;font-size:17px}
.empty{padding:8px 0 20px}.preview{max-width:160px;max-height:160px;object-fit:cover}

.detail{display:grid;grid-template-columns:minmax(0,1.25fr) minmax(0,1fr);gap:48px;padding:32px 0 56px;align-items:start}
.detail .figure{background:var(--mat);padding:6%;display:flex;align-items:center;justify-content:center;min-height:420px}
.detail .figure img{max-width:100%;max-height:78vh;display:block;object-fit:contain}
.detail h1{font-size:30px}.price{font-size:22px;color:var(--ink);margin:10px 0 18px}.price.sold{color:var(--muted);font-style:italic}
.desc{white-space:pre-line;max-width:52ch}.from{margin-top:18px}
.ask{margin-top:28px;padding-top:22px;border-top:1px solid var(--line)}.ask h2,.more h2{font-size:18px;font-weight:400;margin:0 0 10px}
.more{border-top:1px solid var(--line);padding-top:28px}.more .grid{padding-top:14px}
.hp{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden}
.foot{display:flex;justify-content:space-between;gap:10px 24px;flex-wrap:wrap;padding:26px 0 40px;border-top:1px solid var(--line);color:var(--muted);font-size:14px}
.foot nav a{margin:0 0 0 20px}
@media(pointer:coarse){input,button{min-height:40px}input,textarea{font-size:16px}button{font-size:15px}button.dots{width:40px;height:40px;min-height:0}summary{min-height:44px;display:flex;align-items:center}}
@media(max-width:800px){.detail{grid-template-columns:1fr;gap:22px;padding-top:18px}.detail .figure{min-height:0}.detail h1{font-size:26px}}
@media(max-width:600px){.shell{padding:0 18px}.top{padding-top:20px}header{padding:20px 0 16px}header h1.line{font-size:23px}h1{font-size:23px}
.grid{grid-template-columns:repeat(2,1fr);gap:28px 12px;padding:22px 0 48px}.card b{font-size:16px}
form.follow{width:100%}form.follow input{width:auto}.prow .acts{flex-basis:100%;justify-content:flex-start;margin-left:78px}
header nav{flex-basis:100%}.stats{gap:18px 12px;flex-wrap:wrap}.stats>*{flex:1 1 28%}.stats>*:nth-child(3n){text-align:right}.stats>*:nth-child(3n+2){text-align:center}.stats b{font-size:28px}.stats span{font-size:11px;letter-spacing:.08em}header nav a:first-child{margin-left:0}
.foot nav a{margin:0 16px 0 0}}
.tabs{display:none}
@media(max-width:800px){.menu{display:none}body{padding-bottom:calc(74px + env(safe-area-inset-bottom))}
.tabs{display:flex;justify-content:space-around;position:fixed;left:0;right:0;bottom:0;z-index:30;padding:10px 8px calc(12px + env(safe-area-inset-bottom));background:var(--bg);border-top:1px solid var(--line)}
.tabs a{position:relative;display:flex;flex-direction:column;align-items:center;gap:3px;min-width:64px;padding:4px 10px;color:var(--muted);text-decoration:none;font-size:11px;letter-spacing:.04em;line-height:1.3}
.tabs a.on{color:var(--olive-d)}.tabs a.on::before{content:"";position:absolute;top:-11px;left:22%;right:22%;height:2px;background:var(--olive-d)}
.tabs svg{width:24px;height:24px;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}.tabs a.on svg{stroke-width:1.75}
.tabs i{position:absolute;top:0;left:calc(50% + 6px);min-width:16px;height:16px;padding:0 4px;border-radius:8px;background:var(--olive-d);color:#f7f5ea;font:normal 10px/16px Georgia,serif;text-align:center}}`;

export const page = (title: string, body: string, cls = "", head = "") =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#f3f1e4"><title>${esc(title)}</title>${head}<style>${css}</style></head><body${cls ? ` class="${cls}"` : ""}>
<div class="shell page"><div class="top"><a class="mark" href="/">Curators Row</a><div class="menu"><button type="button" class="dots" id="menuBtn" aria-label="Menu" aria-haspopup="true" aria-expanded="false"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="5" r="2"/><circle cx="12" cy="5" r="2"/><circle cx="19" cy="5" r="2"/><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/><circle cx="5" cy="19" r="2"/><circle cx="12" cy="19" r="2"/><circle cx="19" cy="19" r="2"/></svg></button><div class="menu-panel" id="menuPanel" hidden><a href="/">Browse channels</a><div id="menuMore"></div><a id="menuSign" href="/signin">Curator sign-in</a></div></div></div>${body}</div>
<nav class="tabs" id="tabs" aria-label="Main"><a href="/" data-t="browse"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="6.5" height="6.5"/><rect x="13.5" y="4" width="6.5" height="6.5"/><rect x="4" y="13.5" width="6.5" height="6.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5"/></svg>Browse</a><a href="/signin" data-t="signin"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8.5" r="3.5"/><path d="M5 20c.8-3.600 3.600-5.500 7-5.500s6.200 1.900 7 5.500"/></svg>Sign in</a></nav><footer class="shell"><div class="foot"><span>Curators Row · Considered furnishings and objects</span><nav><a href="/terms">Terms</a><a href="/privacy">Privacy</a><a href="/refunds">Refunds</a></nav></div></footer><script>(function(){var b=document.getElementById("menuBtn"),p=document.getElementById("menuPanel");function shut(){p.hidden=true;b.setAttribute("aria-expanded","false")}b.addEventListener("click",function(e){e.stopPropagation();var o=p.hidden;p.hidden=!o;b.setAttribute("aria-expanded",o?"true":"false")});document.addEventListener("click",function(e){if(!p.contains(e.target)||(e.target.closest&&e.target.closest("a")))shut()});document.addEventListener("keydown",function(e){if(e.key==="Escape")shut()});(function(){var q=location.pathname,k=q==="/signin"?"signin":q==="/me"||q==="/orders"||q==="/admin"?"":"browse";var a=document.querySelector('#tabs a[data-t="'+k+'"]');if(a){a.className="on";a.setAttribute("aria-current","page")}})();fetch("/api/session").then(function(r){return r.json()}).then(function(s){if(!s.in)return;document.getElementById("menuSign").remove();var I={browse:'<rect x="4" y="4" width="6.5" height="6.5"/><rect x="13.5" y="4" width="6.5" height="6.5"/><rect x="4" y="13.5" width="6.5" height="6.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5"/>',me:'<path d="M4 9.5 5.5 4h13L20 9.5"/><path d="M4 9.5c0 1.4 1.1 2.5 2.5 2.5S9 10.9 9 9.5c0 1.4 1.1 2.5 3 2.5s3-1.1 3-2.5c0 1.4 1.1 2.5 2.5 2.5S20 10.9 20 9.5"/><path d="M5.5 12v8h13v-8"/><path d="M10 20v-4.5h4V20"/>',orders:'<path d="M12 3 20 7.5v9L12 21l-8-4.5v-9Z"/><path d="M4 7.5 12 12l8-4.5M12 12v9"/>',admin:'<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>'};var L=[["browse","/","Browse"],["me","/me","My channels"],["orders","/orders","Orders"]];if(s.admin)L.push(["admin","/admin","Admin"]);var P=location.pathname,cur=P==="/me"?"me":P==="/orders"?"orders":P==="/admin"?"admin":"browse";document.getElementById("tabs").innerHTML=L.map(function(t){return'<a href="'+t[1]+'"'+(t[0]===cur?' class="on" aria-current="page"':'')+'><svg viewBox="0 0 24 24" aria-hidden="true">'+I[t[0]]+'</svg>'+t[2]+(t[0]==="orders"&&s.toShip?'<i>'+s.toShip+'</i>':'')+'</a>'}).join("");var m=document.getElementById("menuMore");m.innerHTML='<a href="/me">My channels</a><a href="/orders">Orders'+(s.toShip?' ('+s.toShip+' to ship)':'')+'</a>'+(s.admin?'<a href="/admin">Admin</a>':'')}).catch(function(){})})();</script></body></html>`;

export const money = (c: number | null) => (c == null ? "" : `$${(c / 100).toLocaleString("en-US", { minimumFractionDigits: 0 })}`);
