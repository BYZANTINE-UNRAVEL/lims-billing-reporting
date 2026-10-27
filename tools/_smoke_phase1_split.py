from pathlib import Path

util = Path(r'src/app/features/reports/report-history-on-pdf.util.ts').read_text(encoding='utf-8')
modal = Path(r'src/app/features/reports/quick-barcode-modal.component.ts').read_text(encoding='utf-8')
rt = Path(r'src/app/features/reports/report-typing-page.component.ts').read_text(encoding='utf-8')
scss = Path(r'src/app/features/reports/report-typing-page.component.scss')
coll = Path(r'electron-main/services/database-collection.service.ts').read_text(encoding='utf-8')
wf = Path(r'electron-main/services/database-workflow.service.ts').read_text(encoding='utf-8')

assert scss.exists() and scss.stat().st_size > 1000
assert 'parseHistoryChartLinkSelections' in util
assert "selector: 'app-quick-barcode-modal'" in modal
assert 'QuickBarcodeModalComponent' in rt
assert "styleUrls: ['./report-typing-page.component.scss']" in rt
assert 'app-quick-barcode-modal' in rt
assert 'quick-barcode-backdrop' not in rt
assert 'extends DatabaseBillingService' in coll
assert 'extends DatabaseCollectionService' in wf
assert 'ensureCollectionSchema' in coll
assert 'ensureCollectionSchema' not in wf or wf.count('ensureCollectionSchema') <= 2  # calls only

print('RT extract smoke OK')
print('RT lines', rt.count('\n') + 1)
print('Modal lines', modal.count('\n') + 1)
print('SCSS lines', scss.read_text(encoding='utf-8').count('\n') + 1)
print('Collection lines', coll.count('\n') + 1)
print('Workflow lines', wf.count('\n') + 1)
print('DB layer smoke OK')
