from pathlib import Path
p = Path(r'D:\lims-billing-reporting\src\app\features\reports\report-typing-page.component.ts')
t = p.read_text(encoding='utf-8')
needle = '.result-history-table td small{display:block;color:var(--muted);margin-top:2px}'
css = r"""
    .prev-result-chip{display:inline-flex;align-items:center;gap:5px;margin-top:2px;border:1px solid color-mix(in srgb,var(--accent) 28%,var(--border));border-radius:999px;background:color-mix(in srgb,var(--accent) 10%,var(--input));color:var(--accent);font-size:10px;font-weight:900;padding:2px 8px 2px 6px;cursor:pointer;max-width:100%;line-height:1.2}.prev-result-chip:hover:not(:disabled){background:color-mix(in srgb,var(--accent) 18%,var(--input));border-color:color-mix(in srgb,var(--accent) 45%,var(--border))}.prev-result-chip:disabled{opacity:.55;cursor:not-allowed}.prev-result-chip span:last-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.prev-result-ico{width:14px;height:14px;border-radius:999px;display:inline-grid;place-items:center;background:var(--accent);color:#fff;font-size:9px;font-weight:950;flex:0 0 auto}
    .compare-hero{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin-bottom:12px}.compare-tile{border:1px solid var(--border);border-radius:16px;background:var(--row);padding:14px 14px 12px;min-width:0;display:grid;gap:4px;position:relative}.compare-tile span{font-size:10px;font-weight:900;text-transform:uppercase;letter-spacing:.05em;color:var(--muted)}.compare-tile b{font-size:28px;font-weight:950;letter-spacing:-.02em;line-height:1.1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.compare-tile small{font-size:11px;font-weight:800;color:var(--muted)}.compare-tile em{font-style:normal;font-size:11px;font-weight:800;color:var(--muted)}.compare-tile i{position:absolute;top:12px;right:12px;font-style:normal}.compare-tile.delta b{font-size:26px}.compare-tile.delta[data-tone="up"]{border-color:rgba(239,68,68,.45);background:linear-gradient(180deg,rgba(239,68,68,.14),var(--row));color:#ef4444}.compare-tile.delta[data-tone="down"]{border-color:rgba(37,99,235,.45);background:linear-gradient(180deg,rgba(37,99,235,.14),var(--row));color:#2563eb}.compare-tile.delta[data-tone="same"]{border-color:rgba(34,197,94,.45);background:linear-gradient(180deg,rgba(34,197,94,.14),var(--row));color:#16a34a}.compare-tile.delta[data-tone="na"]{color:var(--text)}.compare-context{margin:0 0 14px;color:var(--muted);font-size:12px;font-weight:800}.compare-earlier-toggle{border:1px dashed var(--border);border-radius:12px;background:transparent;color:var(--muted);font-size:12px;font-weight:900;padding:8px 12px;cursor:pointer;margin-bottom:10px}.compare-earlier-toggle:hover{color:var(--accent);border-color:color-mix(in srgb,var(--accent) 40%,var(--border))}.result-history-modal.compare-mode{height:min(640px,86vh);max-height:86vh}@media(max-width:760px){.compare-hero{grid-template-columns:1fr}}
"""
if needle not in t:
    raise SystemExit('needle missing')
if '.prev-result-chip{' in t:
    print('already present')
else:
    t = t.replace(needle, needle + css, 1)
    p.write_text(t, encoding='utf-8')
    print('css inserted')
