/** From web 2.0: one look for the Masters lists: filters and column titles stay in view, one line per row, cards of two lines on a phone. */
export const MASTER_LIST_STYLES = `
.ml-panel{overflow:visible!important}.ml-panel:has(>.ml-stick){padding-top:0!important}
/* Right under the page header, which stays in view (80px, less the 24px padding of the scrolling box). */
.ml-stick{position:sticky;top:55px;z-index:8;margin:0 -12px;padding:10px 12px 0;border-radius:20px 20px 0 0;background:linear-gradient(var(--panel),var(--panel)),var(--bg,#fff)}
.ml-bar{display:flex;align-items:center;flex-wrap:wrap;gap:8px;padding-bottom:8px}
.ml-bar h2{margin:0;font-size:17px;font-weight:900}.ml-bar h2 small{margin-left:6px;color:var(--muted);font-size:12.5px;font-weight:700}
.ml-bar input[type=search],.ml-bar select{height:34px;padding:0 10px;border:1px solid var(--border);border-radius:10px;background:var(--input);color:var(--text);font:inherit;font-size:12.5px;font-weight:650;outline:0}
.ml-bar input[type=search]{flex:1 1 200px;min-width:0;max-width:420px}
.ml-bar select{max-width:165px}
.ml-bar input:focus,.ml-bar select:focus{border-color:var(--accent);box-shadow:0 0 0 3px color-mix(in srgb,var(--accent) 14%,transparent)}
.ml-pills{display:inline-flex;flex:none;gap:3px;padding:3px;border:1px solid var(--border);border-radius:999px;background:var(--input)}
.ml-pills button{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 12px;border:0;border-radius:999px;background:transparent;color:var(--muted);font:inherit;font-size:12.5px;font-weight:750;white-space:nowrap;cursor:pointer}
.ml-pills button b{font-size:11.5px;font-weight:800;opacity:.85}.ml-pills button:hover{color:var(--text)}.ml-pills button.on{background:var(--accent);color:#fff}
.ml-pills button:focus-visible{outline:2px solid var(--accent);outline-offset:1px}
.test-cols{grid-template-columns:22px minmax(180px,2.4fr) minmax(70px,.8fr) minmax(90px,1.2fr) auto 104px 32px}
.profile-cols{grid-template-columns:22px minmax(180px,2.4fr) minmax(90px,1fr) minmax(130px,1.1fr) auto 104px 32px}
.test-cols>.move-btns,.profile-cols>.move-btns,.ml-cols>span:nth-child(5){min-width:188px}
.state-bar{display:flex;margin:12px 0 8px}
.ml-toast{display:flex;align-items:center;gap:14px;background:linear-gradient(color-mix(in srgb,#22c55e 14%,transparent),color-mix(in srgb,#22c55e 14%,transparent)),var(--panel)!important}
.ml-toast.error{background:linear-gradient(color-mix(in srgb,#ef4444 14%,transparent),color-mix(in srgb,#ef4444 14%,transparent)),var(--panel)!important}.ml-toast button{border:0;background:transparent;color:inherit;font:inherit;font-weight:900;text-decoration:underline;cursor:pointer}
.ml-bar .push{margin-left:auto}
.ml-cols,.ml-row{display:grid;align-items:center;column-gap:12px}
.ml-cols{height:28px;border-top:1px solid var(--border);border-bottom:1px solid var(--border);color:var(--muted);font-size:11.5px;font-weight:800}
.ml-cols .num{text-align:right;padding-right:9px}
.ml-list{position:relative}.ml-list>*{transition:opacity .15s}.ml-list.is-loading{min-height:110px}.ml-list.is-loading>*{opacity:.45}
.ml-list.is-loading::after{content:'';position:absolute;top:40px;left:50%;width:28px;height:28px;margin-left:-14px;border:3px solid color-mix(in srgb,var(--accent) 22%,var(--border));border-top-color:var(--accent);border-radius:50%;opacity:0;animation:mastersSpin .7s linear infinite,mlSpinIn .15s .15s forwards}
@keyframes mlSpinIn{to{opacity:1}}
.ml-group{display:flex;align-items:baseline;gap:8px;margin:0;padding:12px 4px 5px;font-size:13px;font-weight:900;color:var(--text)}.ml-group small{color:var(--muted);font-weight:700}
.ml-row{position:relative;min-height:40px;padding:3px 0;border-bottom:1px solid var(--border);color:var(--text);font-size:12.5px;cursor:pointer}
.ml-row:hover,.ml-row:focus-within{background:color-mix(in srgb,var(--accent) 7%,transparent)}
.ml-row.static{cursor:default}
.ml-row .cut{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ml-row .soft{color:var(--muted)}
.ml-name{min-width:0;display:flex;align-items:center;flex-wrap:wrap;gap:2px 8px}
.move-name{max-width:100%;padding:0;border:0;background:transparent;color:var(--text);font:inherit;font-size:13px;font-weight:750;text-align:left;cursor:pointer;overflow-wrap:anywhere;user-select:none}
.move-name:focus-visible{outline:2px solid var(--accent);outline-offset:3px;border-radius:4px}
.ml-name small{color:var(--muted);font-size:11.5px;font-weight:650}
.ml-tag{padding:1px 7px;border-radius:999px;background:color-mix(in srgb,#f59e0b 16%,transparent);color:color-mix(in srgb,#f59e0b 70%,var(--text));font-size:11px;font-weight:750;white-space:nowrap}
.ml-tag.off{background:color-mix(in srgb,#ef4444 14%,transparent);color:color-mix(in srgb,#ef4444 75%,var(--text));white-space:normal}
.ml-back{margin-left:auto;height:28px;padding:0 12px;border:1px solid color-mix(in srgb,#10b981 55%,var(--border));border-radius:9px;background:var(--input);color:#059669;font:inherit;font-size:12px;font-weight:800;cursor:pointer}
:host-context(body.dark-theme) .ml-back{color:#34d399}
.ml-back:hover,.ml-back:focus-visible{background:color-mix(in srgb,#10b981 14%,transparent);outline:0}
.move-grip{display:grid;place-items:center;width:22px;height:30px;color:var(--muted);font-size:15px;line-height:1;cursor:grab;touch-action:none;user-select:none}
.move-grip.off{visibility:hidden}
.move-btns{display:inline-flex;justify-content:flex-end;gap:3px;visibility:hidden}
.move-btns button{display:inline-flex;align-items:center;gap:4px;height:26px;padding:0 8px;border:0;border-radius:7px;background:color-mix(in srgb,var(--accent) 14%,transparent);color:var(--text);font:inherit;font-size:11.5px;font-weight:800;white-space:nowrap;cursor:pointer}
.move-btns button:hover:not(:disabled){background:var(--accent);color:#fff}
.move-btns button:disabled{opacity:.4;cursor:not-allowed}
:not(.just-moved):not(.rows-dragging)>.move-line:hover>.move-btns,:not(.just-moved):not(.rows-dragging):not(:has(>.move-line:hover))>.move-line:focus-within>.move-btns,.move-line.pinned>.move-btns{visibility:visible}
.just-moved>.move-line:not(.pinned):hover{background:transparent}
.rows-dragging,.rows-dragging *{cursor:grabbing!important;user-select:none}
.move-line.row-dragging{z-index:5;border-radius:10px;background:linear-gradient(color-mix(in srgb,var(--accent) 14%,transparent),color-mix(in srgb,var(--accent) 14%,transparent)),linear-gradient(var(--panel),var(--panel)),var(--bg,#fff);box-shadow:0 0 0 1px var(--accent),0 8px 20px rgba(0,0,0,.24)}
.move-end{height:0}
.ml-empty{padding:26px 10px;color:var(--muted);text-align:center;font-size:13px;font-weight:700}
@media (max-width:1200px){.ml-bar input[type=search]{flex-basis:110px}.ml-bar select{max-width:122px}}
@media (max-width:1360px){.test-cols>.move-btns,.profile-cols>.move-btns,.ml-cols>span:nth-child(5){min-width:59px}.move-btns button span{display:none}.move-btns button{width:28px;padding:0;justify-content:center}}
@media (max-width:720px){
  .touch-move{display:block!important}
  .ml-cols{display:none}
  .ml-bar{border-bottom:1px solid var(--border)}
  .ml-bar h2{flex:1}.ml-bar input[type=search]{flex-basis:100%;max-width:none;height:40px;font-size:16px;order:5}.ml-bar select{flex:1;max-width:none;min-width:0;height:40px;order:6}
  .ml-back{height:38px}
  .ml-bar .ml-pills{flex:1 1 100%;order:4}
  .ml-row{min-height:56px;padding:6px 0;column-gap:8px}
  .test-cols,.profile-cols{grid-template-columns:30px minmax(0,1fr) 96px 40px}.wide-only{display:none!important}
  .move-btns{display:none}.move-grip{width:30px;height:44px;font-size:18px}
}
`;
