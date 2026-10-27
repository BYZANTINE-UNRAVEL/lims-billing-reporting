from pathlib import Path
t = Path("src/app/features/reports/report-typing-page.component.ts").read_text(encoding="utf-8")
checks = {
    "chip": "style + ' · ' + range" in t,
    "title": "style + ' · ' + (h.item" in t,
    "detail": "'Current result + '" in t,
    "no_broken_months": "? last  months" not in t,
    "no_bare_dollar_brace": "${cfg." not in t and "${style}" not in t and "${or." not in t,
}
print(checks)
raise SystemExit(0 if all(checks.values()) else 1)
