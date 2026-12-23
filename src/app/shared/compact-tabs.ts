/**
 * Shared compact segmented tab strip (Masters style).
 *
 * Usage: add `lims-tabs` to the container of `<button>` tabs, mark the selected
 * button with `.active`, and optionally wrap a count in `<b class="tab-count">`.
 * Buttons share the width equally, so any number of visible tabs fills the strip
 * without empty slots. Include this string in a component's `styles` array.
 */
export const COMPACT_TABS_STYLES = `
.lims-tabs{
  display:flex;overflow:hidden;margin:0 0 10px;
  border:1px solid color-mix(in srgb,var(--border) 82%,var(--accent) 10%);border-radius:12px;
  background:color-mix(in srgb,var(--panel) 82%,transparent);
  box-shadow:0 6px 18px rgba(15,23,42,.08);
}
.lims-tabs > button{
  flex:1 1 0;min-width:0;height:36px;padding:0 10px;
  border:0;border-right:1px solid var(--border);border-radius:0;
  background:transparent;color:var(--muted);font:inherit;font-size:12px;font-weight:800;
  display:flex;align-items:center;justify-content:center;gap:6px;
  white-space:nowrap;cursor:pointer;transition:background .16s,color .16s,box-shadow .16s;
}
.lims-tabs > button > span{overflow:hidden;text-overflow:ellipsis}
.lims-tabs > button:last-child{border-right:0}
.lims-tabs > button:hover{background:var(--accent-soft,color-mix(in srgb,var(--accent) 10%,transparent));color:var(--text)}
.lims-tabs > button:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
.lims-tabs > button.active{
  background:linear-gradient(180deg,color-mix(in srgb,var(--accent) 13%,transparent),color-mix(in srgb,var(--accent) 5%,transparent));
  color:var(--accent);box-shadow:inset 0 -2px 0 var(--accent);
}
.lims-tabs .tab-count{
  min-width:18px;height:18px;padding:0 5px;border-radius:999px;
  display:inline-grid;place-items:center;flex:none;
  background:var(--row);color:var(--text);font-size:10.5px;font-weight:800;line-height:1;
}
.lims-tabs > button.active .tab-count{background:color-mix(in srgb,var(--accent) 18%,transparent);color:var(--accent)}
@media (max-width:720px){
  .lims-tabs{flex-wrap:wrap}
  .lims-tabs > button{flex:1 1 50%;border-bottom:1px solid var(--border)}
}
`;
