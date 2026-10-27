from pathlib import Path

p = Path("src/app/features/reports/report-typing-page.component.ts")
t = p.read_text(encoding="utf-8")
old = "                  <span class=\"hor-preview-ico\" aria-hidden=\"true\">{{or.displayMode==='CHART' ? '📈' : '▦'}}</span>"
new = """                  <span class="hor-preview-ico" [class.chart]="or.displayMode==='CHART'" [class.table]="or.displayMode==='TABLE'" aria-hidden="true">
                    <svg *ngIf="or.displayMode==='CHART'" viewBox="0 0 24 24"><path d="M4 19V5M4 19h16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M7 14l3.2-3.5 2.6 2.2L17 8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
                    <svg *ngIf="or.displayMode==='TABLE'" viewBox="0 0 24 24"><rect x="4" y="5" width="16" height="14" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M4 10h16M4 14h16M10 5v14" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>
                  </span>"""
if old not in t:
    raise SystemExit("preview ico not found")
t = t.replace(old, new, 1)
css_old = ".hor-preview-ico{width:34px;height:34px;border-radius:12px;display:grid;place-items:center;background:color-mix(in srgb,var(--accent) 14%,var(--input));font-size:15px}"
css_new = ".hor-preview-ico{width:34px;height:34px;border-radius:12px;display:grid;place-items:center;background:color-mix(in srgb,var(--accent) 14%,var(--input));color:var(--accent)}.hor-preview-ico svg{width:18px;height:18px;display:block}"
if css_old in t:
    t = t.replace(css_old, css_new, 1)
    print("css ok")
p.write_text(t, encoding="utf-8")
print("ico ok")
