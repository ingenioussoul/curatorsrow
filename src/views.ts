export const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

// One design system for every page. Light warm olive; Georgia for a gallery feel;
// header, content and footer all share the same .shell width.
const css = `
:root{--bg:#f4f1ea;--mat:#e9e4d8;--ink:#2b2a1e;--muted:#7b775f;--line:#bdb5a3;--olive:#5b6535;--olive-d:#454d28;--sans:"Helvetica Neue",Helvetica,Arial,system-ui,sans-serif}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}

body{margin:0;min-height:100vh;display:flex;flex-direction:column;background:var(--bg);color:var(--ink);font:17px/1.6 Georgia,'Iowan Old Style','Palatino Linotype',Palatino,serif;-webkit-font-smoothing:antialiased}
.shell{width:100%;max-width:1360px;margin:0 auto;padding:0 32px}.page{flex:1}
a{color:inherit;text-underline-offset:3px;text-decoration-color:#b3af95}a:hover{color:var(--olive-d)}
.top{position:sticky;top:0;z-index:30;background:var(--bg);padding:26px 0 12px;display:flex;justify-content:space-between;align-items:center}.menu{position:relative}button.dots{padding:0;width:32px;height:32px;display:grid;place-items:center;background:transparent;border:1px solid transparent;border-radius:0;color:var(--olive-d)}button.dots:hover,button.dots[aria-expanded=true]{background:var(--mat);border-color:var(--line)}button.dots{width:auto;padding:0 10px;font-size:15px;letter-spacing:.16em;text-transform:uppercase;font-family:inherit;font-weight:400}.menu-panel{position:absolute;right:0;top:44px;display:flex;flex-direction:column;width:max-content;padding:6px 0;background:var(--bg);border:1px solid var(--line);border-radius:0;z-index:20}.menu-panel[hidden]{display:none}.menu-panel a{display:flex;justify-content:space-between;align-items:center;gap:16px;padding:9px 18px;color:var(--ink);font-size:15px;text-decoration:none}.menu-panel a:hover,.menu-panel a:focus-visible{background:var(--mat);color:var(--ink)}.menu-panel svg{display:none}.menu-panel .count{min-width:16px;height:16px;padding:0 4px;border-radius:8px;background:var(--olive);color:#f7f5ea;font:15px/16px var(--sans);font-style:normal;text-align:center;transform:scale(.9)}.mark{font-size:17px;letter-spacing:.16em;text-transform:uppercase;text-decoration:none;color:var(--olive-d)}.mark:hover{color:var(--ink)}
header{display:flex;justify-content:space-between;align-items:flex-end;gap:14px 24px;flex-wrap:wrap;padding:30px 0 22px;border-bottom:1px solid var(--line)}
h1{font-size:22px;font-weight:400;line-height:1.25;margin:0;letter-spacing:-.005em}
header h1.line{font-size:22px}.soft{font-weight:400;font-style:italic;color:var(--muted);font-size:15px;letter-spacing:0}
nav a{margin-left:20px;font-size:15px;letter-spacing:.04em}
p{margin:4px 0;color:var(--muted);max-width:62ch}small{display:block;color:var(--muted);font-size:15px}small.tip{font-size:15px;font-style:italic;margin-top:-4px}
input{font:inherit;font-size:15px;padding:6px 11px;border:1px solid #bfbb9f;border-radius:0;background:#faf9f0;color:var(--ink);min-width:0}
select{font:inherit;font-size:15px;padding:7px 11px;border:1px solid #bfbb9f;border-radius:0;background:#faf9f0;color:var(--ink);min-width:0;width:100%}select:invalid{color:#8a8670}
textarea{font:inherit;font-size:15px;padding:7px 11px;border:1px solid #bfbb9f;border-radius:0;background:#faf9f0;color:var(--ink);min-height:90px;resize:vertical;min-width:0}
textarea:focus,input:focus{outline:2px solid var(--olive);outline-offset:1px;border-color:var(--olive)}input::placeholder{color:#a19d85}
button{font:inherit;font-size:15px;font-weight:500;letter-spacing:0;text-transform:none;padding:6px 16px;line-height:1.4;border:0;background:var(--ink);color:#f7f5ea;border-radius:0;cursor:pointer;transition:background .15s,transform .1s}
input,button{height:34px}button.dots{height:32px}button:hover{background:#3d3c2e}button:active{transform:scale(.97)}button:disabled{opacity:.45;cursor:default;transform:none}
button.ghost{background:rgba(91,101,53,.13);color:var(--olive-d)}button.ghost:hover{background:rgba(91,101,53,.22)}
form.follow{display:flex;gap:8px;align-items:center}.follow-wrap{display:flex;flex-direction:column;gap:6px}.follow-wrap small{color:var(--muted);font-size:15px;font-style:italic}form.follow input{flex:1;width:260px}
form.stack{display:flex;flex-direction:column;gap:10px;width:100%;max-width:360px}form.stack input{width:100%}form.stack .pair{display:grid;grid-template-columns:1fr 1fr;gap:10px}form.inline{display:flex;gap:10px;flex-wrap:wrap;max-width:720px}form.inline input{flex:1;min-width:180px}.acts.left{justify-content:flex-start;margin:4px 0 8px}
form.stack{display:flex;flex-direction:column;gap:10px;max-width:440px}
.curs{border-top:1px solid var(--line)}.cur{padding:24px 0;border-bottom:1px solid var(--line)}.cur-head{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;margin-bottom:16px}.cur h2{font-size:22px;font-weight:400;margin:0}
.minis{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,150px),1fr));gap:16px}.mini{text-decoration:none;display:block}.mini img,.mini i{display:block;width:100%;aspect-ratio:1;object-fit:contain;padding:7%;background:var(--mat)}.mini b{display:block;font-weight:400;font-size:15px;margin-top:8px;line-height:1.3}.mini span{font-size:15px;font-style:italic;color:var(--muted)}
.mini img,.mini i{margin:18px 0 6px}.held{font-style:italic}.thanks{background:var(--mat);padding:14px 18px;border-radius:0;margin-bottom:18px}.price+small{display:block;margin-top:-2px}
.mini img{box-sizing:border-box}
@supports(corner-shape:squircle){button,input,textarea,select,.menu-panel,.mini img,.mini i{border-radius:0}.mini img,.mini i,.menu-panel{--r:18px}input,textarea,select{--r:12px}}
header.intro{padding:0 0 20px;margin-top:-6px}header.intro p{font-size:15px;font-style:italic;max-width:none;margin:0}.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
details.tools{border-top:1px solid var(--line);padding:18px 0 30px}details.tools summary{cursor:pointer;color:var(--muted);font-size:15px}details.tools .acts{margin-top:14px}.msg{padding:30px 0}.sub{margin:-6px 0 12px;color:var(--muted);font-size:15px}.due{font-weight:500;color:#9c3f24}.sec-head{padding-bottom:0}.msg h1{font-size:17px;margin-bottom:10px}
.chan{border-top:1px solid var(--line);padding:6px 0 12px}
.chead{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;padding:20px 0 8px;flex-wrap:wrap}.chead form{width:100%}.chead h1{font-size:22px}
.acts{display:flex;gap:8px;flex-wrap:wrap;align-items:center;justify-content:flex-end}.acts a{margin-right:6px;font-size:15px}
.chan details{padding:8px 0 16px}summary{cursor:pointer;padding:6px 0;color:var(--olive-d)}
.prow{display:flex;gap:14px;align-items:center;padding:12px 0;border-top:1px solid var(--line);flex-wrap:wrap}
.prose{max-width:68ch;padding:8px 0 56px}.prose h2{font-size:22px;font-weight:400;margin:34px 0 8px}.prose p,.prose li{color:var(--ink);max-width:none;margin:0 0 12px;line-height:1.65}.prose ul{margin:0 0 12px;padding-left:22px}.prose li{margin-bottom:8px}.prose b{font-weight:bold}.fp{scroll-margin-top:20px;border-top:1px solid var(--line);margin-top:40px;padding-top:6px}.fp:first-child{border-top:0;margin-top:0}.fp>h2{margin-top:28px}.fp-intro{color:var(--muted)!important;font-style:italic}.prose h3{font-size:17px;font-weight:400;margin:26px 0 8px}.fp-nav{display:flex;gap:20px;padding:4px 0 8px;font-size:15px}.fp-nav a{margin:0}
.fine{font-size:15px;color:var(--muted)!important}.buy .fine{margin:8px 0 0}
.iq{display:grid;grid-template-columns:72px 1fr auto;gap:18px;align-items:center;padding:16px 0;border-top:1px solid var(--line)}.iq img{width:72px;height:72px;object-fit:contain;background:var(--mat);display:block}.iq p{margin:0 0 2px;font-size:15px;color:var(--muted)}.iq .t{font-size:17px;color:var(--ink)}.iq .t span{font-size:15px;color:var(--muted)}.iq .m{font-style:italic;color:var(--ink);white-space:pre-wrap}.iq .a{display:flex;gap:16px;align-items:center;justify-content:flex-end;flex-wrap:wrap}.iq .a a{font-size:15px}.iq .st{margin:0;color:var(--ink)}.iq .paid{color:var(--olive-d)}.iq .line{color:var(--olive-d)}.iq .wait{color:var(--muted)}.iq .wait .line{display:inline}.iq .iq-msg{grid-column:2/-1;font-size:15px;color:var(--muted)}.iq .iq-msg p{margin:6px 0 0}.iq-dec{display:flex;gap:16px;align-items:center;flex-wrap:wrap}.iq-dec label{display:flex;gap:8px;align-items:center;color:var(--ink)}.iq-dec input{accent-color:var(--ink)}.iq .iq-msg:empty{display:none}@media(max-width:700px){.iq{grid-template-columns:56px 1fr}.iq img{width:56px;height:56px}.iq .a{grid-column:2;justify-content:flex-start}}
.sale{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;padding:14px 0;border-top:1px solid var(--line)}.sale>div:first-child{flex:1;min-width:220px}.sale b{font-weight:400;font-size:17px}.sale>div:last-child{flex-basis:100%}.sale>div:last-child:empty{display:none}.refund{flex-basis:100%;display:flex;flex-direction:column;gap:10px;background:var(--mat);padding:16px;border-radius:0;margin-top:6px;max-width:560px}.refund label{display:flex;gap:8px;align-items:flex-start;line-height:1.4}.refund input[type=radio],.refund input[type=checkbox]{height:auto;width:auto;margin-top:5px}
.sec{font-size:15px;letter-spacing:.12em;text-transform:uppercase;color:var(--muted);margin:30px 0 8px}.order{display:flex;gap:16px;align-items:flex-start;padding:20px 0;border-top:1px solid var(--line);flex-wrap:wrap}.order img{width:84px;height:84px;object-fit:contain;padding:6px;background:var(--mat);border-radius:0;flex:none}.order .main{flex:1;min-width:240px}.order b{display:block;font-weight:400;font-size:17px}.order .addr{white-space:pre-line;margin:8px 0;font-size:15px;line-height:1.5}.order .act{display:flex;flex-direction:column;gap:8px;align-items:flex-start;min-width:200px}.order .act input{width:100%}
.edit-slot{flex-basis:100%;margin-left:78px}.edit-slot:empty{display:none}.inline-edit{display:flex;gap:8px;flex-wrap:wrap}.inline-edit input{width:150px;flex:none}
.prow img{width:64px;height:64px;object-fit:contain;padding:4px;background:var(--mat);flex:none}.prow>div:nth-child(2){flex:1;min-width:0}.prow b{font-weight:400;font-size:17px}
.empty{padding:8px 0 20px}.preview{max-width:160px;max-height:160px;object-fit:contain;background:var(--mat)}label.keep{display:flex;gap:8px;align-items:center;font-size:15px}label.keep[hidden]{display:none}label.keep input{width:auto;height:auto}

/* Public gallery: full-bleed hairline wall of tiles, and the piece page split in two. Bold sans for names, Georgia for prose. */
body{overflow-x:clip}
.wall{margin:0 0 64px;border-top:1px solid var(--line);border-left:1px solid var(--line)}
.wall-in{display:grid;grid-template-columns:repeat(4,minmax(0,1fr))}
.tile{display:flex;flex-direction:column;text-decoration:none;color:var(--ink);border-right:1px solid var(--line);border-bottom:1px solid var(--line);padding:24px 26px 26px;transition:background .2s}
.tile:hover{background:#ebe6db;color:var(--ink)}
.tile-img{aspect-ratio:3/4;min-height:0;padding:0;display:block;margin-bottom:18px}.tile img{width:100%;height:100%;object-fit:contain;display:block}
.tile b,.tile span{font-family:var(--sans)}.tile b{font-size:17px;font-weight:700;text-transform:uppercase;letter-spacing:.03em;line-height:1.25;margin-top:auto}
.tile span{font-size:15px;color:var(--muted);margin-top:2px}.tile.sold img{opacity:.45}.tile.none{min-height:200px;justify-content:flex-end}
header.bare{border-bottom:0}.wall-head{font:700 15px var(--sans);letter-spacing:.08em;text-transform:uppercase;margin:0;padding:40px 0;color:var(--ink)}
.split{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);margin:22px 0 0;border:1px solid var(--line)}
.split .figure{border-right:1px solid var(--line);display:flex;align-items:center;justify-content:center;padding:2vw;min-height:min(86vh,860px)}
.split .figure img{max-width:100%;max-height:82vh;display:block;object-fit:contain}
.split .figure.stack{display:block;padding:0;min-height:0}.stack .shots img{width:100%;height:min(86vh,860px);padding:2vw;box-sizing:border-box;max-height:none;object-fit:contain}.stack .shots img+img{border-top:1px solid var(--line)}.stack .thumbs{display:none}
.split:has(.stack) .info{position:sticky;top:64px;align-self:start}
.thumbs{gap:10px;justify-content:center;flex-wrap:wrap;padding:0 24px 28px}.thumbs button{all:unset;cursor:pointer;width:60px;height:60px;background:var(--mat);outline:1px solid transparent;outline-offset:3px}.thumbs button.on{outline-color:var(--ink)}.thumbs button:focus-visible{outline:2px solid var(--olive)}.thumbs img{width:100%;height:100%;object-fit:contain;padding:5px;box-sizing:border-box;display:block}
.split .info{padding:36px clamp(24px,4vw,64px) 48px;max-width:720px;width:100%}
.crumb{font:17px var(--sans);margin:0;color:var(--ink);max-width:none}.crumb a{text-decoration:none}.crumb a:hover{text-decoration:underline}
.display{font:700 22px/1.2 var(--sans);text-transform:uppercase;letter-spacing:.03em;margin:8px 0 0;overflow-wrap:anywhere}
.specs{margin:32px 0 0;font:17px var(--sans)}.specs div{display:flex;justify-content:space-between;gap:16px;padding:13px 0;border-bottom:1px solid var(--line)}.specs dt{font-weight:700}.specs dd{margin:0;text-align:right}.specs a{text-decoration:none}.specs a:hover{text-decoration:underline}
.split .desc{white-space:pre-line;color:var(--ink);margin:22px 0 0;max-width:none}
.buy{margin:28px 0 6px}.buy button{padding:9px 28px;height:42px;font-size:17px}.buy .fine{margin:8px 0 0}.split .held{margin-top:24px;font-style:italic}
.ask{margin-top:28px;padding-top:22px;border-top:1px solid var(--line)}.ask h2{font-size:17px;font-weight:400;margin:0 0 10px}
.sheet-link{margin-top:20px!important}
@media(max-width:1100px){.wall-in{grid-template-columns:repeat(3,minmax(0,1fr))}}
@media(max-width:800px){.stack .shots img{display:none;height:min(66vh,580px);max-height:none;padding:16px 8px 12px}.stack .shots img.on{display:block}.stack .shots img+img{border-top:0}.stack .thumbs{display:flex}.split:has(.stack) .info{position:static}.split{grid-template-columns:1fr}.split .figure{border-right:0;border-bottom:1px solid var(--line);min-height:0;padding:16px 8px}.split .figure img{max-height:66vh}.split .info{padding:28px 18px 40px}}
@media(max-width:700px){.wall-in{grid-template-columns:repeat(2,minmax(0,1fr))}.tile{padding:14px 14px 18px}.tile b{font-size:15px}.tile span{font-size:15px}}
.ch-intro{flex:1;min-width:min(100%,320px)}.ch-desc{margin:8px 0 0}.ch-desc .fw{margin-left:0}.ch-desc .soft+.fw{margin-left:6px}.fw{display:inline;font:15px/1 var(--sans);color:var(--olive-d);background:none;border:0;padding:4px 0;margin-left:6px;text-decoration:underline;text-decoration-color:var(--line);text-underline-offset:4px;cursor:pointer;vertical-align:baseline}.fw:hover{text-decoration-color:currentColor;background:none}.pop.sheet{font-family:var(--sans);position:fixed;inset:0;width:auto;max-width:none;z-index:100;border:0;box-shadow:none;padding:28px 24px max(36px,env(safe-area-inset-bottom));gap:0;background:var(--ink);color:var(--bg);overflow:auto}body:has(.pop.sheet:not([hidden])){overflow:hidden}.sheet .x{position:absolute;top:18px;right:20px;background:none;border:0;padding:6px 0;font:15px var(--sans);color:var(--line);cursor:pointer}.sheet .x:hover{color:var(--bg);background:none}.sheet .art{flex:1;display:flex;align-items:center;justify-content:center;min-height:140px;padding:24px 0}.sheet .art img{max-height:46vh;max-width:min(80%,420px);object-fit:contain;filter:drop-shadow(0 20px 40px rgba(0,0,0,.5))}.sheet .txt{width:100%;max-width:440px;margin:0 auto}.pop.sheet p,.pop.sheet label{color:inherit}.sheet .k{font:15px var(--sans);letter-spacing:.14em;text-transform:uppercase;color:var(--line)!important;margin:0 0 10px}.sheet h2{font:22px/1.25 Georgia,serif;margin:0 0 6px;color:var(--bg)}.pop.sheet .by{color:var(--line);margin:0 0 18px}.pop.sheet .b{font-size:17px;line-height:1.45;margin:0 0 22px}.sheet form.follow{display:flex;flex-direction:column;gap:10px}.pop.sheet form.follow input[type=email]{width:100%;box-sizing:border-box;font:17px var(--sans);padding:14px;border:1px solid var(--muted);background:transparent;color:var(--bg);border-radius:0}.sheet form.follow input::placeholder{color:#9a957f}.sheet form.follow button{font-family:var(--sans);width:100%;height:52px;font-size:17px;border:0;border-radius:0;background:var(--bg);color:var(--ink)}.sheet form.follow button:hover{background:#fff}.pop.sheet .fine{font-size:15px;color:var(--line);text-align:center;margin:14px 0 0}.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}a.by{color:inherit;text-decoration:underline;text-decoration-color:var(--line);text-underline-offset:3px}a.by:hover{text-decoration-color:currentColor}.about{display:flex;gap:14px;align-items:center;max-width:62ch;margin-top:18px}.about p{margin:0;font-size:17px;line-height:1.6;color:var(--ink)}
.avatar{flex:none;width:56px;height:56px;border-radius:50%;object-fit:cover;background:var(--mat);border:1px solid var(--line);display:grid;place-items:center;font-size:22px;color:var(--olive-d)}
.me-about{margin:14px 0 12px}.photo-edit{display:flex;gap:28px;align-items:center;flex-wrap:wrap;margin:4px 0 20px}.photo-edit[hidden]{display:none}.crop.tile-crop{width:240px;height:320px;border-radius:0;background:var(--bg)}form.stack .photo-pick{align-self:flex-start}.photos-panel{display:grid;gap:16px;padding:8px 0 4px}.photos-panel .tip{margin:0;font-size:15px;color:var(--muted)}.ph-list{display:flex;gap:16px;flex-wrap:wrap}.ph-list:empty{display:none}.ph{display:grid;gap:6px;justify-items:center}.ph img{width:96px;height:96px;object-fit:contain;padding:6px;box-sizing:border-box;background:var(--mat)}.ph-acts{display:flex;gap:12px;font-size:15px}.photos-panel .preview{width:auto;height:auto;padding:0}.photo-edit .crop img{padding:0;background:none;object-fit:fill;border-radius:0;flex:none}.crop{position:relative;flex:none;width:220px;height:220px;border-radius:50%;overflow:hidden;background:var(--mat);border:1px solid var(--line);touch-action:none;cursor:grab}.crop.on{cursor:grabbing}.crop img{position:absolute;max-width:none;user-select:none;-webkit-user-drag:none;pointer-events:none}.pe-side{display:grid;gap:14px;font-size:15px;color:var(--muted)}.pe-side p{margin:0}.pe-zoom{display:flex;gap:12px;align-items:center}.pe-zoom input{width:200px;accent-color:var(--ink)}.pe-act{display:flex;gap:16px;align-items:center}.photo-pick{cursor:pointer;font-size:15px;color:var(--olive-d);text-decoration:underline;text-underline-offset:3px;text-decoration-color:#b3af95}.photo-pick:focus-within{outline:2px solid var(--olive);outline-offset:2px}
.hp{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden}
.foot{display:flex;justify-content:space-between;gap:10px 24px;flex-wrap:wrap;padding:26px 0 40px;border-top:1px solid var(--line);color:var(--muted);font-size:15px}
.foot nav a{margin:0 0 0 20px;letter-spacing:0}
@media(pointer:coarse){input,button,select{min-height:40px}input,textarea,select{font-size:17px}button{font-size:15px}button.dots{width:40px;height:40px;min-height:0}button.dots{width:auto;padding:0 4px 0 10px}.menu-panel a{padding:11px 18px}summary{min-height:44px;display:flex;align-items:center}}
#menuMore{display:contents}
@media(max-width:600px){.shell{padding:0 18px}.top{padding-top:16px;top:-8px}header{padding:20px 0 16px}header h1.line{font-size:22px}h1{font-size:22px}
.follow-wrap,form.follow{width:100%}form.follow input{width:auto}.prow .acts{flex-basis:100%;justify-content:flex-start;margin-left:78px}
header nav{flex-basis:100%}header nav a:first-child{margin-left:0}}
/* Icons: thin olive line, no background. Hearts save on this device, share opens the phone's share sheet, the bell opens the follow panel. */
.ib{width:40px;height:40px;padding:0;display:inline-grid;place-items:center;background:transparent;border-radius:0;color:var(--olive-d);flex:none}
.ib:hover{background:var(--mat)}.ib svg{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}
.ib.on svg,.ib[aria-pressed=true] svg{fill:var(--olive);stroke:var(--olive)}
.ib.soft{width:42px;height:42px;background:rgba(91,101,53,.13)}.ib.soft:hover{background:rgba(91,101,53,.22)}
.bw{position:relative;display:inline-flex}.bw .lbl{position:absolute;bottom:46px;left:50%;transform:translateX(-50%);white-space:nowrap;background:var(--olive-d);color:#f7f5ea;font-size:15px;line-height:1;padding:7px 10px;border-radius:0;opacity:0;pointer-events:none;transition:opacity .15s}
.bw:hover .lbl,.bw:has(:focus-visible) .lbl{opacity:1}.bw:has([aria-expanded=true]) .lbl{opacity:0}
.ch-acts{position:relative;display:flex;flex-direction:column;align-items:flex-end;gap:4px}.ch-acts .row{display:flex;gap:4px}
.ch-acts .note{position:absolute;top:50%;right:calc(100% + 8px);transform:translateY(-50%);white-space:nowrap}.note{font-size:15px;font-style:italic;color:var(--muted);min-height:1em}
.pop{position:absolute;right:0;top:48px;width:320px;max-width:calc(100vw - 36px);background:#faf9f0;border:1px solid var(--line);border-radius:0;box-shadow:0 10px 30px rgba(43,42,30,.12);padding:18px;display:flex;flex-direction:column;gap:10px;z-index:20}
.pop[hidden]{display:none}.pop label,.pop p{font-size:15px;line-height:1.4;color:var(--ink);margin:0}.pop form.follow input{width:auto;background:#fff}
.pop .when-on,.pop.on .when-off,.pop.on form{display:none}.pop.on .when-on{display:block}
.saved-link{display:none;align-items:center;gap:6px;height:32px;padding:0 10px;border-radius:0;text-decoration:none;font-size:15px;color:var(--olive-d)}.saved-link.has{display:inline-flex}.saved-link:hover{background:var(--mat)}
.saved-link svg{width:20px;height:20px;fill:var(--olive);stroke:var(--olive);stroke-width:1.5;stroke-linejoin:round}.top-r{display:flex;align-items:center;gap:4px}
.tile{position:relative}.tile-a{text-decoration:none;color:inherit}.tile-a::after{content:"";position:absolute;inset:0}.tile .heart{position:absolute;right:16px;bottom:20px;z-index:1}.tile.saveable b,.tile.saveable span{padding-right:36px}
.buy-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.icons-only{margin:28px 0 6px}.icons-only .ib:first-child{margin-left:-10px}.buy-row .sheet{margin-left:auto;font-size:15px;color:var(--muted)}.ask form.stack{max-width:none}
@media(pointer:coarse){.bw .lbl{display:none}.ib{width:44px;height:44px}}
@media(max-width:600px){.ch-acts{align-items:flex-start}.ch-acts .note{right:auto;left:calc(100% + 8px)}.pop{left:0;right:auto}}`;

// Line icons (24px grid, drawn by CSS stroke so they follow currentColor).
export const ICON = {
  heart: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/></svg>`,
  share: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7"/><path d="M16 6l-4-4-4 4"/><path d="M12 2v13"/></svg>`,
  grid: `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/></svg>`,
  layers: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 3 7.5 12 12l9-4.5L12 3Z"/><path d="m3 12 9 4.5 9-4.5"/><path d="m3 16.5 9 4.5 9-4.5"/></svg>`,
  box: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 8 12 3 3 8v8l9 5 9-5V8Z"/><path d="m3 8 9 5 9-5"/><path d="M12 13v8"/></svg>`,
  sliders: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/></svg>`,
  people: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.6-3.6 3.2-5.5 6.5-5.5s5.9 1.9 6.5 5.5"/><path d="M15.5 4.8a3.5 3.5 0 0 1 0 6.4"/><path d="M18 14.8c2 .7 3.2 2.4 3.5 5.2"/></svg>`,
  user: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4.5 21c.8-4 3.8-6.5 7.5-6.5s6.7 2.5 7.5 6.5"/></svg>`,
  bell: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>`,
};
// Heart button for one piece. Saves live in this browser only (shoppers have no accounts).
export const heartBtn = (id: string, name: string, cls = "") =>
  `<button type="button" class="ib heart ${cls}" data-save="${esc(id)}" aria-pressed="false" aria-label="Save ${esc(name)}">${ICON.heart}</button>`;
// Share button: the phone's share sheet where there is one, else copies the link. Uses the page's own URL unless data-url is given.
export const shareBtn = (label: string, cls = "", url = "") =>
  `<button type="button" class="ib ${cls}" data-share${url ? ` data-url="${esc(url)}"` : ""} aria-label="${esc(label)}">${ICON.share}</button>`;

// Runs on every page: hearts, the saved count, share, the follow panel and its "following" state.
const ICON_JS = `(function(){var SK="cr-saved",FK="cr-following";function get(k){try{return JSON.parse(localStorage.getItem(k)||"[]")}catch(e){return[]}}function put(k,v){try{localStorage.setItem(k,JSON.stringify(v))}catch(e){}}
function paint(){var s=get(SK);document.querySelectorAll("[data-save]").forEach(function(b){var on=s.indexOf(b.dataset.save)>=0;b.setAttribute("aria-pressed",on?"true":"false");b.setAttribute("aria-label",(on?"Remove ":"Save ")+b.getAttribute("aria-label").replace(/^(Save|Remove) /,""))});var l=document.getElementById("savedLink");if(l){l.classList.toggle("has",s.length>0);document.getElementById("savedN").textContent=s.length}
var f=get(FK);document.querySelectorAll("[data-follow-ch]").forEach(function(b){var on=f.indexOf(b.dataset.followCh)>=0;b.classList.toggle("on",on);b.setAttribute("aria-label",on?"Following":"Follow");var w=b.closest(".bw");if(w)w.querySelector(".lbl").textContent=on?"Following":"Follow";if(b.classList.contains("fw"))b.textContent=on?"Following":"Follow";var p=document.getElementById(b.getAttribute("aria-controls"));if(p)p.classList.toggle("on",on)})}
document.addEventListener("click",function(e){var t=e.target.closest&&e.target.closest("[data-save],[data-share],[data-pop]");
document.querySelectorAll(".pop").forEach(function(p){if(!p.hidden&&!p.contains(e.target)&&!(t&&t.getAttribute("aria-controls")===p.id)){p.hidden=true;var o=document.querySelector('[aria-controls="'+p.id+'"]');if(o)o.setAttribute("aria-expanded","false")}});if(!t)return;
if(t.dataset.save!=null){e.preventDefault();var s=get(SK),i=s.indexOf(t.dataset.save);if(i>=0)s.splice(i,1);else s.unshift(t.dataset.save);put(SK,s.slice(0,200));paint();if(t.dataset.drop!=null&&i>=0)t.closest(".tile").remove()}
else if(t.dataset.share!=null){var u=t.dataset.url?new URL(t.dataset.url,location.href).href:location.href.split("#")[0],n=document.getElementById("shareNote");if(navigator.share)navigator.share({title:document.title,url:u}).catch(function(){});else if(navigator.clipboard)navigator.clipboard.writeText(u).then(function(){if(n){n.textContent="Link copied.";setTimeout(function(){n.textContent=""},2000)}})}
else{var p=document.getElementById(t.getAttribute("aria-controls"));p.hidden=!p.hidden;t.setAttribute("aria-expanded",p.hidden?"false":"true");if(!p.hidden){var i2=p.querySelector("input[type=email]");if(i2&&!p.classList.contains("on")&&!p.classList.contains("sheet"))i2.focus()}}});
document.addEventListener("keydown",function(e){if(e.key==="Escape")document.querySelectorAll(".pop").forEach(function(p){p.hidden=true})});window.addEventListener("storage",paint);window.addEventListener("pageshow",paint);document.addEventListener("prerenderingchange",paint);paint()})();`;
// Mark a channel as followed in this browser (after the follow is confirmed).
export const markFollowing = (channelId: string) =>
  `<script>try{var a=JSON.parse(localStorage.getItem("cr-following")||"[]");if(a.indexOf(${JSON.stringify(channelId)})<0)a.push(${JSON.stringify(channelId)});localStorage.setItem("cr-following",JSON.stringify(a))}catch(e){}</script>`;

// App-like navigation. Browsers that support it start loading a browsing page as soon as a finger or
// pointer rests on its link, so the tap feels instant. Only read-only public pages are listed here;
// /saved is fetched but not pre-run, because it reads this device's saved list when it opens.
const SPECULATION = `<script type="speculationrules">${JSON.stringify({
  prerender: [{ where: { or: [{ href_matches: "/" }, { href_matches: "/c/*" }, { href_matches: "/p/*" }, { href_matches: "/standard" }, { href_matches: "/fine-print" }] }, eagerness: "moderate" }],
  prefetch: [{ where: { href_matches: "/saved" }, eagerness: "moderate" }],
})}</script>`;
export const page = (title: string, body: string, cls = "", head = "") =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#f4f1ea"><link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png?v=3"><link rel="apple-touch-icon" href="/apple-touch-icon.png?v=3"><title>${esc(title)}</title>${head}<style>${css}</style>${SPECULATION}</head><body${cls ? ` class="${cls}"` : ""}>
<div class="shell page"><div class="top"><a class="mark" href="/">Curators Row</a><div class="top-r"><a class="saved-link" id="savedLink" href="/saved" aria-label="Saved pieces">${ICON.heart}<span id="savedN"></span></a><div class="menu"><button type="button" class="dots" id="menuBtn" aria-label="Menu" aria-haspopup="true" aria-expanded="false">Menu</button><div class="menu-panel" id="menuPanel" hidden><div id="menuMore"></div><a id="menuSign" href="/signin">${ICON.user}<span>Curator sign-in</span></a></div></div></div></div>${body}</div>
<footer class="shell"><div class="foot"><span>Curators Row</span><nav><a href="/standard">The standard</a><a href="/fine-print">The fine print</a></nav></div></footer><script>(function(){var b=document.getElementById("menuBtn"),p=document.getElementById("menuPanel");function shut(){p.hidden=true;b.setAttribute("aria-expanded","false")}b.addEventListener("click",function(e){e.stopPropagation();var o=p.hidden;p.hidden=!o;b.setAttribute("aria-expanded",o?"true":"false")});document.addEventListener("click",function(e){if(!p.contains(e.target)||(e.target.closest&&e.target.closest("a")))shut()});document.addEventListener("keydown",function(e){if(e.key==="Escape")shut()});fetch("/api/session").then(function(r){return r.json()}).then(function(s){if(!s.in)return;document.getElementById("menuSign").remove();var m=document.getElementById("menuMore");var I=${JSON.stringify({layers:ICON.layers,box:ICON.box,sliders:ICON.sliders})};function L(h,i,t,x){return '<a href="'+h+'">'+I[i]+'<span>'+t+'</span>'+(x||'')+'</a>'}m.innerHTML=L('/me','layers','My channels')+L('/orders','box','Orders',s.toShip?'<i class="count" aria-label="'+s.toShip+' to ship">'+s.toShip+'</i>':'')+(s.admin?L('/admin','sliders','Admin'):'')}).catch(function(){})})();${ICON_JS}</script></body></html>`;

// One tile in the public wall: image, bold name, one quiet line under it.
export const tile = (href: string, img: string, name: string, sub: string, cls = "", alt = name, saveId = "") => saveId
  ? `<div class="tile saveable ${cls}"><div class="tile-img"><img src="${esc(img)}" alt="${esc(alt)}" loading="lazy"></div><b><a class="tile-a" href="${esc(href)}">${esc(name)}</a></b><span>${esc(sub)}</span>${heartBtn(saveId, name)}</div>`
  : `<a class="tile ${cls}" href="${esc(href)}"><div class="tile-img"><img src="${esc(img)}" alt="${esc(alt)}" loading="lazy"></div><b>${esc(name)}</b><span>${esc(sub)}</span></a>`;
export const wall = (tiles: string, empty = "Nothing here yet.") =>
  `<div class="wall"><div class="wall-in">${tiles || `<div class="tile none"><span>${esc(empty)}</span></div>`}</div></div>`;

export const money = (c: number | null) => (c == null ? "" : `$${(c / 100).toLocaleString("en-US", { minimumFractionDigits: 0 })}`);

// Small helpers shared by the client-side pages (My channels, Orders, Admin). Paste with ${CLIENT_JS} at the top of a <script>.
export const CLIENT_JS = `const h = (tag, attrs = {}, ...kids) => { const e = document.createElement(tag);
      for (const [k, v] of Object.entries(attrs)) { if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v); }
      for (const c of kids.flat()) if (c != null) e.append(c); return e; };
    const money = (c) => c == null ? '' : '$' + (c / 100).toLocaleString('en-US', { minimumFractionDigits: c % 100 ? 2 : 0 });
    const day = (d) => new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    const thumb = (u) => /^\\/img\\/[0-9a-f-]{36}\\.(jpg|webp)$/.test(u) ? u.replace(/\\.(jpg|webp)$/, '-t.$1') : u;`;
