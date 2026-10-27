import sqlite3, os, glob
from pathlib import Path

candidates = []
for p in [
    r'D:\lims_db\lims.sqlite3',
    r'D:\lims_db\data\lims.sqlite3',
    r'C:\Users\HEMS\AppData\Roaming\lims-billing-reporting\data\lims.sqlite3',
]:
    if os.path.exists(p):
        candidates.append(p)
# any sqlite under D:\lims_db
for p in glob.glob(r'D:\lims_db\**\*.sqlite3', recursive=True):
    if p not in candidates:
        candidates.append(p)
for p in glob.glob(r'D:\lims_db\**\*.sqlite3*', recursive=True):
    if p not in candidates:
        candidates.append(p)

tables = ['consultants','patients','bills','bill_items','tests','profiles','reports','report_items','quick_reports','quick_report_items','specimen_collections','settings']
for p in candidates:
    st = os.stat(p)
    print('\n==', p)
    print('size', st.st_size, 'mtime', st.st_mtime)
    try:
        c = sqlite3.connect(f'file:{p}?mode=ro', uri=True)
        for t in tables:
            try:
                n = c.execute(f'select count(*) from {t}').fetchone()[0]
                print(f'  {t}: {n}')
            except Exception as e:
                print(f'  {t}: missing')
        # nonzero tables
        print('  nonzero:')
        for (name,) in c.execute("select name from sqlite_master where type='table' order by 1"):
            try:
                n = c.execute(f'select count(*) from [{name}]').fetchone()[0]
                if n:
                    print(f'    {name}: {n}')
            except Exception:
                pass
        c.close()
    except Exception as e:
        print('  open err', e)
