from pathlib import Path

root = Path(".")
chart = (root / "electron-main/services/report-history-chart.service.ts").read_text(encoding="utf-8")
doc = (root / "electron-main/services/report-document.service.ts").read_text(encoding="utf-8")
wf = (root / "electron-main/services/database-workflow.service.ts").read_text(encoding="utf-8")
core = (root / "electron-main/services/database-core.service.ts").read_text(encoding="utf-8")
ts = (root / "src/app/features/reports/report-typing-page.component.ts").read_text(encoding="utf-8")
main = (root / "electron-main/main.ts").read_text(encoding="utf-8")
preload = (root / "electron-main/preload.ts").read_text(encoding="utf-8")

checks = {
    "chart helper": "renderHistoryTrendChartSvg" in chart,
    "pdf uses svg chart": "renderHistoryTrendChartSvg" in doc and "svg: chartSvg.svg" in doc,
    "master toggle db": "history_pages_on_report" in wf and "setReportHistoryPagesOnReport" in wf,
    "master toggle ui": "history-pages-master" in ts and "setHistoryPagesOnReport" in ts,
    "pdf pages": "buildHistoryOnReportPages" in doc,
    "persist API": "setReportItemHistoryOnReport" in wf,
    "column": "history_on_report_json" in core,
    "ipc": "reports:set-item-history-on-report" in main,
    "preload": "setReportItemHistoryOnReport" in preload,
    "rich UX card": "hor-card" in ts and "Include on PDF" in ts,
    "methods": "async saveHistoryOnReportAndClose()" in ts and "buildHistoryOnReportDraft(item: any)" in ts,
    "efficiency idle": "requestIdleCallback" in ts,
    "efficiency signal": "previousByTestId = signal" in ts,
    "efficiency no spread": "this.selectedReport.set({ ...report })" not in ts,
    "efficiency lazy history": "private async loadHistoryRows" in ts,
    "svg ico": 'viewBox="0 0 24 24"' in ts and "hor-preview-ico" in ts,
}

for k, v in checks.items():
    print(("OK" if v else "FAIL"), k)
print("PASS" if all(checks.values()) else "FAIL")
raise SystemExit(0 if all(checks.values()) else 1)
