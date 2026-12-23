#!/usr/bin/env python3
"""Import a `mongodump` folder of the old gateway LIMS into a new LIMS SQLite database.

  python -I tools/migrate-mongo-dump.py --dump <folder with *.bson> --template <empty app db> --out <new folder>

--template is a database the app itself created (so the schema is always the app's own).
Its test masters and transactions are cleared in the copy; its settings are kept.
The dump and the template are only read. <out>/lims.sqlite3 must not exist yet.

Also written to <out>: migration-report.json and migration-exceptions.csv (everything that
was not a plain 1:1 copy and deserves a look).

Rules worth knowing
  * Dates are UTC in Mongo and become IST, as the app stores them.
  * A report is linked to a bill only when the patient matches. The old billNo alone is not
    reliable: some reports carry the number of another patient's bill.
  * Money received is what the old system recorded (cashReceived). Anything short of the bill
    total becomes due, even when the old bill was labelled "Paid"; those are listed.
  * Results, ranges and flags are stored as the old report had them. Note the app shows today's
    master range when a finished report is opened.
"""
import argparse, collections, csv, datetime, json, os, re, sqlite3, struct, sys

# ---------------------------------------------------------------- BSON

EPOCH = datetime.datetime(1970, 1, 1)
IST = datetime.timedelta(minutes=330)


def _cstr(b, p):
    e = b.index(0, p)
    return b[p:e].decode('utf8', 'replace'), e + 1


def _doc(b, p, as_list=False):
    end = p + struct.unpack_from('<i', b, p)[0] - 1
    p += 4
    out = {}
    while p < end:
        t = b[p]
        k, p = _cstr(b, p + 1)
        if t == 1:
            v = struct.unpack_from('<d', b, p)[0]; p += 8
        elif t in (2, 13, 14):
            n = struct.unpack_from('<i', b, p)[0]
            v = b[p + 4:p + 3 + n].decode('utf8', 'replace'); p += 4 + n
        elif t in (3, 4):
            n = struct.unpack_from('<i', b, p)[0]
            v = _doc(b, p, t == 4); p += n
        elif t == 5:
            n = struct.unpack_from('<i', b, p)[0]
            v = b[p + 5:p + 5 + n]; p += 5 + n
        elif t == 7:
            v = b[p:p + 12].hex(); p += 12
        elif t == 8:
            v = bool(b[p]); p += 1
        elif t == 9:
            v = EPOCH + datetime.timedelta(milliseconds=struct.unpack_from('<q', b, p)[0]); p += 8
        elif t in (6, 10):
            v = None
        elif t == 16:
            v = struct.unpack_from('<i', b, p)[0]; p += 4
        elif t in (17, 18):
            v = struct.unpack_from('<q', b, p)[0]; p += 8
        else:
            raise ValueError('Unsupported BSON type %d for "%s"' % (t, k))
        out[k] = v
    return list(out.values()) if as_list else out


def load(folder, name):
    path = os.path.join(folder, name + '.bson')
    if not os.path.exists(path):
        return []
    with open(path, 'rb') as f:
        b = f.read()
    p, rows = 0, []
    while p < len(b):
        rows.append(_doc(b, p))
        p += struct.unpack_from('<i', b, p)[0]
    return rows


# ---------------------------------------------------------------- helpers

def txt(v):
    return re.sub(r'\s+', ' ', str(v if v is not None else '')).strip()


def key(v):
    return txt(v).casefold()


def num(v, default=0.0):
    try:
        return float(str(v).replace(',', '').strip())
    except (TypeError, ValueError):
        return default


def limit(v):
    return num(v, None) if txt(v) else None


def is_true(v):
    return v is True or str(v).strip().lower() == 'true'


def ist(v):
    if isinstance(v, dict):
        v = v.get('$date')
    if isinstance(v, str):
        try:
            v = datetime.datetime.fromisoformat(v.replace('Z', '+00:00')).replace(tzinfo=None)
        except ValueError:
            return ''
    return (v + IST).strftime('%Y-%m-%d %H:%M:%S') if isinstance(v, datetime.datetime) else ''


DEPARTMENTS = {'bio chemistry': 'BIOCHEMISTRY'}           # otherwise simply upper-cased
NO_DEPARTMENT = {'', '-', 'none'}
SPECIMENS = {'whole blood': 'EDTA Whole Blood', 'citrate plasma': 'Citrate 3.2% Plasma',
             'sodium citrate': 'Citrate 3.2% Plasma'}
# Billing items whose code differs from the test/group they stand for.
ITEM_TO_TEST = {'urine c/s': 'URINE_CS', 'sputum c/s': 'SPUTUM_CULTURE', 'antibodies iga': 'IGA'}
ITEM_TO_GROUP = {'widal': 'Widal'}
# Result names used by older reports, before the test master was renamed.
OLD_TEST_NAMES = {
    'reaction(ph)': 'Urine Reaction', 'bacteria': 'Urine Bacteria', 'colour': 'Urine Colour',
    'red blood cells': 'Urine Red Blood Cells', 'pus cells': 'Urine Pus Cells',
    'epithelial cells': 'Urine Epithelial Cells', 'free_t4': 'FT4', 'iron': 'Iron',
    'calcium': 'Serum Calcium', 'psa_total': 'PSA TOTAL', 'blood grouping': 'Blood grouping',
    'hemoglobin': 'HEMOGLOBIN', 'hepatitis b surface antigen (hbsag)': 'Hepatitis B Elisa',
    'albumin globulin ratio': 'ALBUMIN GLOBULIN RATIO',
}
CLEAR = ['quick_reporting_barcode_items', 'quick_report_items', 'quick_reports', 'report_items', 'reports',
         'specimen_collection_tests', 'specimen_collections', 'refunds', 'receipts', 'bill_items', 'bills',
         'consultant_commission_rules', 'consultant_commission_profiles', 'consultant_commissions',
         'consultant_item_rates', 'consultants', 'patients', 'equipment_test_mappings', 'equipment_master',
         'test_history_chart_group_items', 'test_history_chart_groups', 'test_formula_variables', 'test_formulas',
         'test_reference_ranges', 'test_result_options', 'test_specimen_mappings', 'test_methods',
         'profile_items', 'profile_tests', 'profiles', 'tests', 'units', 'departments', 'audit_logs']


class Migration:
    def __init__(self, dump, db):
        self.db = db
        self.src = {n: load(dump, n) for n in (
            'testcategories', 'units', 'testmodels', 'testgroups', 'items', 'refdrs', 'patients', 'salebills',
            'reports', 'testworklists', 'equipment', 'sequence_counters', 'users', 'signs')}
        self.exceptions = []
        self.stats = collections.OrderedDict()
        self.cols = {}

    # -- plumbing

    def put(self, table, **row):
        if table not in self.cols:
            self.cols[table] = {r[1] for r in self.db.execute('PRAGMA table_info("%s")' % table)}
        unknown = set(row) - self.cols[table]
        if unknown:
            raise RuntimeError('The app schema has no %s.%s' % (table, sorted(unknown)))
        return self.db.execute('INSERT INTO "%s"(%s) VALUES(%s)' % (
            table, ','.join(row), ','.join('?' * len(row))), list(row.values())).lastrowid

    def setting(self, k, v):
        self.db.execute('INSERT INTO settings(key,value,updated_at) VALUES(?,?,?) '
                        'ON CONFLICT(key) DO UPDATE SET value=excluded.value', (k, v, self.now))

    def note(self, kind, ref, detail):
        self.exceptions.append((kind, ref, detail))

    def run(self):
        self.now = ist(datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None))
        for table in CLEAR:
            if self.db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (table,)).fetchone():
                self.db.execute('DELETE FROM "%s"' % table)
                self.db.execute('DELETE FROM sqlite_sequence WHERE name=?', (table,))
        for step in (self.departments, self.tests, self.formulas, self.profiles, self.billing_only_items,
                     self.equipment, self.consultants, self.patients, self.bills, self.reports, self.numbering):
            step()
        self.put('audit_logs', action='migration.mongo', details=json.dumps(self.stats), created_at=self.now)

    # -- masters

    def departments(self):
        self.dept, self.dept_order = {}, {}
        for i, c in enumerate(sorted(self.src['testcategories'], key=lambda c: c['priority'])):
            name = DEPARTMENTS.get(key(c['testCategoryName']), txt(c['testCategoryName']).upper())
            order = (i + 1) * 1000
            d = self.put('departments', name=name, priority=order, active=1)
            self.dept[key(c['testCategoryName'])] = (d, name, order)
        self.unit = {}
        for u in self.src['units']:
            self.unit_id(u['unitName'])
        self.specimen = {key(r[1]): (r[0], r[1]) for r in self.db.execute('SELECT id,name FROM specimen_types')}
        self.method = {}
        self.stats['departments'] = len(self.dept)

    def dept_of(self, category):
        if key(category) in NO_DEPARTMENT:
            return (None, '', 9999)
        return self.dept[key(category)]

    def unit_id(self, name):
        name = txt(name)
        if not name:
            return None
        if name not in self.unit:       # case matters in units (mIU / MIU), the column is UNIQUE by exact text
            self.unit[name] = self.put('units', name=name, active=1)
        return self.unit[name]

    def method_id(self, name):
        name = txt(name)
        if not name:
            return None
        if key(name) not in self.method:
            self.method[key(name)] = self.put('test_methods', name=name, is_active=1, created_at=self.now, updated_at=self.now)
        return self.method[key(name)]

    def specimen_of(self, name):
        name = SPECIMENS.get(key(name), txt(name))
        if key(name) in ('', 'none', '-'):
            return (0, '')
        if key(name) not in self.specimen:
            sid = self.put('specimen_types', name=name, code='', is_active=1, created_at=self.now, updated_at=self.now)
            self.specimen[key(name)] = (sid, name)
        return self.specimen[key(name)]

    def add_test(self, code, name, display, category, price, billable, reporting, order, **extra):
        d = self.dept_of(category)
        code = txt(code).upper()
        tid = self.put('tests', **{**dict(
            code=code, name=txt(name), display_name=txt(display) or txt(name), department_id=d[0], price=price,
            priority=max(1, round(order / 1000)), side_header='', active=1, billable=int(billable),
            active_for_reporting=int(reporting), billing_order=order, report_order=order, normal_range='', method='',
            result_data_type='TEXT', input_control_type='TEXTBOX', result_mode='DIRECT', decimal_places=2,
            rounding_mode='NO_TRANSFORM', number_format='NONE', search_keywords=txt('%s %s %s' % (code, name, display)).lower(),
            created_at=self.now), **extra})
        self.test[tid] = dict(id=tid, code=code, name=txt(name), dept=d, order=order, refs=[], specimen=(0, ''))
        return tid

    def tests(self):
        self.test, self.by_mongo, self.by_code, self.by_name = {}, {}, {}, collections.defaultdict(list)
        self.item = {i['_id']: i for i in self.src['items']}
        item_by_code = {key(i['id']): i for i in self.src['items']}
        self.item_test = {}
        for t in self.src['testmodels']:
            item = item_by_code.get(key(t['testId']))
            calc = bool((t.get('calculatedParam') or {}).get('engine'))
            options = [o for o in dict.fromkeys(txt(o) for o in t['optionsValue']) if o]
            numeric = t['valueDataType'] == 'number' and t['controlType'] != 'Option'
            ref = str(t['reference'].get('ref') or '').strip()
            order = int(round(num(t['priority'], 999) * 1000))
            places = max(0, min(6, int(num(t['decimalPlaces'], 2))))
            tid = self.add_test(
                t['testId'], t['name'], t['displayName'], t['testCategory'],
                num(item['rate'] if item else t['testCost']), bool(item) and bool(item.get('billable', True)), True, order,
                unit_id=self.unit_id(t['unit']), normal_range=ref, method=txt(t['method']), method_id=self.method_id(t['method']),
                result_data_type='NUMBER' if numeric else 'TEXT',
                input_control_type='CALCULATED_EDITABLE' if calc else 'OPTION' if options and t['controlType'] == 'Option' else 'TEXTBOX',
                result_mode='CALCULATED' if calc else 'DIRECT', decimal_places=places,
                rounding_mode='NEAREST' if calc else 'NO_TRANSFORM')
            me = self.test[tid]
            me.update(unit=txt(t['unit']), places=places)
            self.by_mongo[t['_id']] = tid
            self.by_code[key(t['testId'])] = tid
            for n in {key(t['name']), key(t['displayName'])}:
                self.by_name[n].append(tid)
            if item:
                self.item_test[item['_id']] = tid
            if (t.get('operator'), num(t.get('constant'))) not in (('*', 1), ('/', 1)) and num(t.get('constant')):
                self.note('Test output factor not applied', t['testId'],
                          'Old test had "%s %s". Set it on the analyser mapping if the machine needs it.' % (t['operator'], t['constant']))
            self.reference_ranges(tid, t, ref)
            for i, s in enumerate(t['sampleType']):
                sid, sname = self.specimen_of(s)
                if sid:
                    if not me['specimen'][0]:
                        me['specimen'] = (sid, sname)
                    self.db.execute('INSERT OR IGNORE INTO test_specimen_mappings(test_id,specimen_type_id,is_default,display_order) '
                                    'VALUES(?,?,?,?)', (tid, sid, int(i == 0), (i + 1) * 1000))
            for i, o in enumerate(options):
                self.put('test_result_options', test_id=tid, option_value=o, option_label=o, display_order=(i + 1) * 1000,
                         is_default=0, is_active=1)
        self.stats['tests'] = len(self.test)

    def reference_ranges(self, tid, t, ref):
        sexed = t['reference'].get('sexBasedReference') or {}
        flagged = is_true(t['flags'])
        rows = []
        if is_true(sexed.get('value')):
            for gender, side, pre in (('MALE', sexed['refMale'], 'male'), ('FEMALE', sexed['refFemale'], 'female')):
                text = str(side.get('ref' + pre.capitalize()) or '').strip() or ref
                rows.append((gender, limit(side.get(pre + 'FlagsLow')), limit(side.get(pre + 'FlagsHigh')), text))
        elif ref or limit(t['flagsLow']) is not None or limit(t['flagsHigh']) is not None:
            rows.append(('ALL', limit(t['flagsLow']), limit(t['flagsHigh']), ref))
        for i, (gender, low, high, text) in enumerate(rows):
            on = int(flagged and (low is not None or high is not None))
            self.put('test_reference_ranges', test_id=tid, gender=gender, age_unit='YEARS', lower_limit=low, upper_limit=high,
                     reference_text=text, flag_enabled=on, display_order=(i + 1) * 1000, is_active=1)
            self.test[tid]['refs'].append((gender, low, high, text, on))

    def formulas(self):
        n = 0
        codes = sorted(self.by_code, key=len, reverse=True)
        for t in self.src['testmodels']:
            engine = (t.get('calculatedParam') or {}).get('engine')
            if not engine:
                continue
            tid, source = self.by_mongo[t['_id']], txt(engine.get('formula'))
            variables, predefined = {}, ''
            if engine.get('kind') == 'egfr':
                predefined = 'EGFR_CKD_EPI_2021'
                expr = 'EGFR_CKD_EPI_2021 ( SCR , PATIENT_AGE , PATIENT_GENDER_MALE_DEFAULT )'
                variables['SCR'] = self.by_code['creat']
            else:
                # Test codes may hold spaces, dots or brackets; swap each for a plain variable name.
                out, rest = [], source
                while rest:
                    rest = rest.lstrip()
                    hit = next((c for c in codes if rest.casefold().startswith(c)
                                and (len(rest) == len(c) or rest[len(c)] in ' )')), None)
                    plain = re.match(r'\d+(\.\d+)?(?=\s|\)|$)|[-+*/()]', rest)
                    if hit:
                        name = re.sub(r'[^A-Z0-9]+', '_', hit.upper()).strip('_')
                        variables[name] = self.by_code[hit]
                        out.append(name); rest = rest[len(hit):]
                    elif plain:
                        out.append(plain.group()); rest = rest[plain.end():]
                    elif rest:
                        raise RuntimeError('Cannot read the formula of %s: %s' % (t['testId'], source))
                expr = ' '.join(out)
            places = self.test[tid]['places']
            fid = self.put('test_formulas', test_id=tid, formula_expression=expr, rounding_decimals=places, allow_manual_override=1,
                           is_active=1, created_at=self.now, updated_at=self.now, predefined_formula_key=predefined, rounding_mode='NEAREST')
            if predefined:
                self.db.execute('UPDATE tests SET predefined_formula_key=? WHERE id=?', (predefined, tid))
            for name, source_id in variables.items():
                self.put('test_formula_variables', formula_id=fid, variable_key=name, source_test_id=source_id)
            n += 1
        self.stats['formulas'] = n

    def profiles(self):
        self.profile, self.group_by_key = {}, {}
        item_by_code = {key(i['id']): i for i in self.src['items']}
        self.item_profile = {}
        for i, g in enumerate(self.src['testgroups']):
            item = item_by_code.get(key(g['testGroupId']))
            d = self.dept_of(g['testCategory'])
            order = (i + 1) * 1000
            name = txt(g['testGroupName'])
            pid = self.put('profiles', code=txt(g['testGroupId']), name=name, display_name=name, department_id=d[0] or 0,
                           price=num(item['rate'] if item else g['cost']), priority=i + 1, side_header='', active=1,
                           billable=int(bool(item) and bool(item.get('billable', True))), active_for_reporting=1, report_order=order,
                           billing_order=order, show_profile_name=1, ordering_mode='MANUAL',
                           search_keywords=txt('%s %s' % (g['testGroupId'], name)).lower())
            self.profile[pid] = dict(id=pid, name=name, dept=d, order=order, tests=[], children=[])
            self.group_by_key[key(g['testGroupId'])] = pid
            self.group_by_key.setdefault(key(name), pid)
            if item:
                self.item_profile[item['_id']] = pid
        for g in self.src['testgroups']:
            p = self.profile[self.group_by_key[key(g['testGroupId'])]]
            members = [self.by_mongo.get(t['_id']) or self.by_code.get(key(t['testId'])) for t in g['tests']]
            members = [t for t in members if t]
            if len(members) != len(g['tests']):
                self.note('Profile member missing', p['name'], 'A test of this profile no longer exists in the test master.')
            p['tests'] = sorted(dict.fromkeys(members), key=lambda t: self.test[t]['order'])
            p['children'] = [self.group_by_key[key(s['testGroupId'] if isinstance(s, dict) else s)] for s in g['testGroups']]
            pri = 0
            for tid in p['tests']:
                pri += 1000
                self.put('profile_items', profile_id=p['id'], item_type='TEST', test_id=tid, priority=pri, side_header='', display_profile_name=1)
                self.put('profile_tests', profile_id=p['id'], test_id=tid, priority=pri, side_header='')
            for child in p['children']:
                pri += 1000
                self.put('profile_items', profile_id=p['id'], item_type='PROFILE', child_profile_id=child, priority=pri, side_header='',
                         display_profile_name=1)
            if not pri:
                self.note('Empty profile', p['name'], 'It has no tests in the old system either.')
        self.stats['profiles'] = len(self.profile)

    def members(self, pid, seen=()):
        if pid in seen:
            return []
        p = self.profile[pid]
        return p['tests'] + [t for c in p['children'] for t in self.members(c, (*seen, pid))]

    def billing_only_items(self):
        """Price-list rows with no test or profile behind them still have to be billable."""
        n = 0
        for i in self.src['items']:
            k = key(i['id'])
            if i['_id'] in self.item_profile and i['_id'] in self.item_test:    # same code used for both
                if i['testType'] != 'Profile':
                    del self.item_profile[i['_id']]
            if i['_id'] in self.item_profile or i['_id'] in self.item_test:
                continue
            if k in self.by_code:       # same code in another letter case or spacing: one test, not two
                tid = self.item_test[i['_id']] = self.by_code[k]
                if i.get('billable', True):
                    self.db.execute('UPDATE tests SET billable=1, price=CASE WHEN price>0 THEN price ELSE ? END WHERE id=?',
                                    (num(i['rate']), tid))
            elif k in ITEM_TO_GROUP:
                self.item_profile[i['_id']] = self.group_by_key[key(ITEM_TO_GROUP[k])]
            elif k in ITEM_TO_TEST:
                tid = self.item_test[i['_id']] = self.by_code[key(ITEM_TO_TEST[k])]
                self.db.execute('UPDATE tests SET billable=1, price=? WHERE id=?', (num(i['rate']), tid))
            else:
                n += 1
                self.item_test[i['_id']] = self.add_test(i['id'], i['name'], i['displayName'], '', num(i['rate']),
                                                         bool(i.get('billable', True)), True, 900000 + n * 1000)
                self.by_code.setdefault(k, self.item_test[i['_id']])
        self.stats['billing-only items (added as plain tests)'] = n

    def equipment(self):
        n = 0
        for e in self.src['equipment']:
            eid = self.put('equipment_master', equipment_name=txt(e['equipmentName']), equipment_code=txt(e['equipmentId']),
                           is_active=int(e['active']), notes='', created_at=ist(e['date']), updated_at=ist(e['date']))
            for i, d in enumerate(e['testDetails']):
                tid = self.by_code.get(key(d['testId']))
                if not tid:
                    self.note('Analyser mapping skipped', e['equipmentName'], 'Unknown test ' + d['testId'])
                    continue
                self.put('equipment_test_mappings', equipment_id=eid, test_id=tid, test_name=self.test[tid]['name'],
                         analyzer_code=txt(d['analyzerCode']), lis_code=txt(d['analyzerCode']), rounding_mode='NONE',
                         transform_operator='NONE', is_active=int(d['active']), sort_order=(i + 1) * 1000)
                n += 1
        self.stats['analysers'] = len(self.src['equipment'])
        self.stats['analyser mappings'] = n

    # -- people

    def consultants(self):
        self.consultant_id, self.consultant_name = {}, {}
        for d in self.src['refdrs']:
            self.consultant(d)
        self.stats['consultants'] = len(self.consultant_name)

    def consultant(self, d):
        if not d or not txt(d.get('name')):
            return None
        if d.get('_id') in self.consultant_id:
            return self.consultant_id[d['_id']]
        k = key(d['name'])
        if k not in self.consultant_name:
            self.consultant_name[k] = self.put('consultants', name=txt(d['name']), active=1)
        if d.get('_id'):
            self.consultant_id[d['_id']] = self.consultant_name[k]
        return self.consultant_name[k]

    def person(self, p):
        y, m, d = (int(num(p.get(f))) for f in ('years', 'months', 'days'))
        value, unit = (y, 'YEARS') if y else (m, 'MONTHS') if m else (d, 'DAYS')
        word = {'YEARS': 'year', 'MONTHS': 'month', 'DAYS': 'day'}[unit]
        born, made = ist(p.get('dateOfBirth')), ist(p.get('createdAt'))
        # The old screen back-filled a birth date from the typed age (same day and month as registration).
        dob = born[:10] if born and born[5:10] != made[5:10] else ''
        a = p.get('address') or {}
        return dict(title=txt(p.get('honorific')), name=txt(p.get('name') or p.get('fullName') or p.get('firstName')), dob=dob,
                    age='%d %s%s' % (value, word, '' if value == 1 else 's'), age_value=value, age_unit=unit,
                    gender=txt(p.get('sex')).upper(), relation_type=txt(p.get('relationHonorific')), guardian_name=txt(p.get('relationName')),
                    guardian_mobile='', age_split=0, mobile=txt(p.get('mobileNo')), email=txt(p.get('email')),
                    address=', '.join(txt(a.get(f)) for f in ('doorNo', 'street', 'district', 'state', 'pinCode') if txt(a.get(f))),
                    history='')

    def patients(self):
        self.patient = {}
        for p in sorted(self.src['patients'], key=lambda p: p['createdAt']):
            self.add_patient(p)
        self.stats['patients'] = len(self.patient)

    def add_patient(self, p):
        row = self.person(p)
        self.patient[p['mrn']] = self.put('patients', patient_no=p['mrn'], created_at=ist(p['createdAt']),
                                          updated_at=ist(p['updatedAt']), **row)

    # -- bills

    def bills(self):
        self.bill, self.bills_of = {}, collections.defaultdict(list)
        receipts = lines = 0
        totals = collections.Counter()
        for b in sorted(self.src['salebills'], key=lambda b: int(b['invoiceNo'])):
            no, p, when = b['invoiceNo'], b['patientDetails'], ist(b['invoiceDate'])
            if p['mrn'] not in self.patient:
                self.add_patient(p)
                self.note('Patient restored from bill', 'Bill ' + no, '%s %s was missing from the patient list.' % (p['mrn'], txt(p['name'])))
            subtotal = sum(num(x['finalRate']) for x in b['itemDetails'])
            total, discount, got = num(b['finalRate']), num(b['totalDiscount']), num(b['cashReceived'])
            if discount and abs(subtotal - total) < 0.5:
                # Discount typed but not taken off the total. Believe it only if that is what was paid.
                if abs(subtotal - discount - got) < 0.5:
                    total = subtotal - discount
                    self.note('Discount applied', 'Bill ' + no, 'Total %g less discount %g equals the %g received.' % (subtotal, discount, got))
                else:
                    self.note('Discount ignored', 'Bill ' + no, 'Discount %g was entered, but %g was billed and %g received.' % (discount, total, got))
            paid = min(got, total)
            due = round(total - paid, 2)
            mode = txt(b['paymentType']) or 'Cash'
            if due > 0 and b['paidStatus'] == 'Paid':
                self.note('Marked Paid but short', 'Bill ' + no, 'Total %g, received %g, imported as due %g (%s).' % (total, got, due, txt(p['name'])))
            discount = round(subtotal - total, 2)
            pid = self.patient[p['mrn']]
            person = self.person(p)
            bid = self.put('bills', bill_no=no, patient_id=pid, consultant_id=self.consultant(b['refBy']), bill_date=when,
                           subtotal=subtotal, discount=discount, discount_type='VALUE', discount_value=discount, total=total, paid=paid,
                           due=due, payment_mode=mode, cash_received=got, cash_return=max(0, got - total), status='BILLED', notes='',
                           patient_snapshot_json=json.dumps(dict(
                               patient_no=p['mrn'], **person, age_years=person['age_value'] if person['age_unit'] == 'YEARS' else None,
                               age_months=None, age_days=None), ensure_ascii=False))
            rec = dict(id=bid, no=no, mrn=p['mrn'], pid=pid, gender=person['gender'], when=when, total=num(b['finalRate']),
                       mobile=txt(p['mobileNo']), items=[])
            for n, x in enumerate(b['itemDetails']):
                prof, test = self.item_profile.get(x['id']), self.item_test.get(x['id'])
                what = self.profile[prof] if prof else self.test[test]
                amount, qty = num(x['finalRate']), int(x.get('quantity') or 1)
                iid = self.put('bill_items', bill_id=bid, item_type='PROFILE' if prof else 'TEST', item_id=what['id'], name=txt(x['name']),
                               department_name=what['dept'][1], quantity=qty, price=num(x['rate']), total=amount, priority=(n + 1) * 1000,
                               side_header='', net_amount=amount, profit_amount=amount)
                rec['items'].append((iid, prof, test, set(self.members(prof)) if prof else {test}))
                lines += 1
            if paid > 0:
                receipts += 1
                self.put('receipts', receipt_no='R%06d' % receipts, bill_id=bid, amount=paid, payment_mode=mode, received_at=when)
            self.bill[no] = rec
            self.bills_of[p['mrn']].append(rec)
            totals.update(total=total, paid=paid, due=due)
        self.receipts = receipts
        self.stats['patients'] = len(self.patient)
        self.stats.update({'bills': len(self.bill), 'bill lines': lines, 'receipts': receipts,
                           'billed total': totals['total'], 'received total': totals['paid'], 'due total': totals['due']})

    # -- reports

    def bill_for(self, r):
        """The bill of this report's own patient, or None. See the module notes."""
        pd, named = r['patientDetails'], self.bill.get(r['billNo'])
        if named and named['mrn'] == pd['uhId']:
            return named
        day, value = ist(r['cDate'])[:10], num(r['billValue'])
        tests = {t for _, t, _ in self.results(r)}
        fits = [b for b in self.bills_of[pd['uhId']] if b['when'][:10] == day and b['total'] == value
                and tests & set().union(*(i[3] for i in b['items']))]
        if len(fits) == 1:
            self.note('Report moved to correct bill', 'Report of ' + txt(pd['name']),
                      'Old link said bill %s (another patient); linked to bill %s.' % (r['billNo'], fits[0]['no']))
            return fits[0]
        # Patient was re-registered under a new number: same mobile, day and amount on the named bill.
        if named and named['when'][:10] == day and named['total'] == value and named['mobile'] == txt(r['mobileNo']):
            self.note('Report matched by mobile', 'Bill ' + named['no'],
                      'Report has patient no. %s, the bill has %s; same mobile, day and amount.' % (pd['uhId'], named['mrn']))
            return named
        return None

    def test_for(self, x, group):
        if x.get('id') in self.by_mongo:
            return self.by_mongo[x['id']]
        k = key(x['name'])
        inside = set(self.members(self.group_by_key[key(group)])) if key(group) in self.group_by_key else set()
        hits = self.by_name.get(k, [])
        if not set(hits) & inside:          # "Albumin" inside a urine group is urine albumin, not serum
            hits = [t for t in self.by_name.get('urine ' + k, []) if t in inside] or hits
        for pool in ([t for t in hits if t in inside], hits):
            if len(set(pool)) == 1:
                return pool[0]
        if k in OLD_TEST_NAMES:
            target = key(OLD_TEST_NAMES[k])
            if target in self.by_code:
                return self.by_code[target]
        raise RuntimeError('Report test "%s" (%s) has no match in the test master' % (x['name'], group))

    def results(self, r):
        return [(g, self.test_for(x, g['testGroupName']), x)
                for m in r['testMaster'] for g in m['testGroup'] for x in g['tests']]

    def printed_range(self, x, gender):
        """(text, low, high) as the old report itself had them, not today's master values."""
        text, low, high = str(x['reference'] or '').strip(), x.get('flagsLow'), x.get('flagsHigh')
        sexed = x.get('sexBasedReference') or {}
        if is_true(sexed.get('value')) and gender in ('MALE', 'FEMALE'):
            side, pre = (sexed['refMale'], 'male') if gender == 'MALE' else (sexed['refFemale'], 'female')
            text = str(side.get('ref' + pre.capitalize()) or '').strip() or text
            low, high = side.get(pre + 'FlagsLow'), side.get(pre + 'FlagsHigh')
        return text, limit(low), limit(high)

    def flag(self, x, gender, value):
        if not is_true(x.get('flags')) or not re.fullmatch(r'[+-]?(\d+(\.\d*)?|\.\d+)', value.replace(',', '')):
            return ''
        _, low, high = self.printed_range(x, gender)
        v = num(value)
        return 'LOW' if low is not None and v < low else 'HIGH' if high is not None and v > high else ''

    def reports(self):
        samples, complete, states = {}, set(), collections.defaultdict(set)
        for w in self.src['testworklists']:
            states[w['uhId'], w['billNo']].add(w['status'])
            if w['status'] == 'Completed':
                complete.add(w['sID'])
            for m in w['testMaster']:
                for t in [m['testName']] if m.get('testName') else (m.get('testGroup') or {}).get('tests', []):
                    if t.get('sampleId') and t.get('_id') in self.by_mongo:
                        samples[w['sID'], self.by_mongo[t['_id']]] = txt(t['sampleId'])
        made = rows = blank = hidden = unbilled = closed = 0
        last, covered = {}, collections.defaultdict(set)
        answered = collections.defaultdict(set)
        for r in self.src['reports']:
            answered[r['patientDetails']['uhId'], r['billNo']].update(t for _, t, x in self.results(r) if txt(x['value']))
        for r in sorted(self.src['reports'], key=lambda r: r['date']):
            found = self.results(r)
            filled = [(g, t, x) for g, t, x in found if txt(x['value'])]
            who = '%s %s, old bill no. %s' % (r['patientDetails']['uhId'], txt(r['patientDetails']['name']), r['billNo'])
            if not filled:
                self.note('Report skipped: no results', who, 'Every value is blank.')
                continue
            b = self.bill_for(r)
            if not b:
                self.note('Report skipped: bill deleted', who, '; '.join('%s=%s' % (txt(x['name']), txt(x['value'])) for _, _, x in filled))
                continue
            # A blank on a finished worklist was left empty on purpose: keep it as a hidden line so it is not
            # offered as pending work. Any other blank is dropped and the test simply stays pending.
            if r['worklistNo'] in complete:
                known = answered[r['patientDetails']['uhId'], r['billNo']]
                lines = [(g, t, x) for g, t, x in found if txt(x['value']) or t not in known]
            else:
                lines = filled
            hidden += len(lines) - len(filled)
            blank += len(found) - len(lines)
            made += 1
            when = ist(r['rDate'])
            qid = self.put('quick_reports', report_no='R%06d' % made, bill_id=b['id'], patient_id=b['pid'], status='FINISHED', typed_by='',
                           approved_by='', remarks='', created_at=when, updated_at=ist(r['date']))
            headed, seen, slot = set(), set(), {}
            for n, (g, tid, x) in enumerate(lines):
                if tid in seen:
                    continue
                seen.add(tid)
                test = self.test[tid]
                pid = self.group_by_key.get(key(g['testGroupName']))
                if txt(g['testGroupName']) and not pid:
                    raise RuntimeError('Unknown report group ' + g['testGroupName'])
                having = [i for i in b['items'] if tid in i[3]]
                item = next((i for i in having if bool(i[1]) == bool(pid)), having[0] if having else None)
                if not item:
                    unbilled += 1
                    item = b['items'][0]
                prof = self.profile[pid] if pid else None
                dept = prof['dept'] if prof and prof['dept'][0] else test['dept']
                card = slot.setdefault(pid, len(slot) + 1) * 1000 if pid else 5000000
                order = card + (n + 1) / 1000 if pid else test['order'] + n / 1000
                common = dict(quick_report_id=qid, bill_id=b['id'], bill_item_id=item[0], department_name=dept[1], side_header='',
                              source_profile_id=pid, source_profile_name=prof['name'] if prof else '', group_order_override=card,
                              department_order_override=dept[2], created_at=when)
                if prof and pid not in headed:
                    headed.add(pid)
                    head = round(order - 0.0001, 4)
                    self.put('quick_report_items', item_key='H:%d:PROFILE:%d:%s:%d' % (item[0], pid, prof['name'], card), test_id=None,
                             test_name=prof['name'], result_value='', unit='', normal_range='', method='', priority=head,
                             report_order_override=head, heading_kind='PROFILE', **common)
                value = str(x['value']).strip()
                sample = samples.get((r['worklistNo'], tid)) or txt(r['worklistNo'])
                self.put('quick_report_items', item_key='%d:%d' % (item[0], tid), test_id=tid, test_name=txt(x['name']), result_value=value,
                         raw_result_value=value, unit=txt(x['unit']), normal_range=self.printed_range(x, b['gender'])[0], method=txt(x['method']),
                         priority=order, report_order_override=order, heading_kind='', flag_status=self.flag(x, b['gender'], value),
                         selected_for_reporting=int(bool(value)),
                         final_result_source='MANUAL', specimen_type_id=test['specimen'][0], specimen_name=test['specimen'][1],
                         sample_id=sample, barcode=sample, **common)
                rows += bool(value)
                covered[b['id']].add(tid)
            last[b['id']] = (b, qid, when, states.get((r['patientDetails']['uhId'], r['billNo'])))
        # The old system called these bills Completed, so tests never reported on them are closed too.
        for b, qid, when, state in last.values():
            if state != {'Completed'}:
                continue
            for iid, prof, _, tests in b['items']:
                for tid in sorted(tests - covered[b['id']]):
                    test = self.test[tid]
                    covered[b['id']].add(tid)
                    closed += 1
                    self.put('quick_report_items', quick_report_id=qid, bill_id=b['id'], bill_item_id=iid, item_key='%d:%d' % (iid, tid),
                             test_id=tid, test_name=test['name'], department_name=test['dept'][1], side_header='', result_value='',
                             unit=test.get('unit', ''), normal_range='', method='', priority=test['order'], report_order_override=test['order'],
                             group_order_override=9000000, department_order_override=test['dept'][2], heading_kind='',
                             source_profile_id=prof, source_profile_name=self.profile[prof]['name'] if prof else '',
                             final_result_source='MANUAL', selected_for_reporting=0, created_at=when)
        self.report_count = made
        self.stats.update({'reports': made, 'results': rows, 'blank results kept as hidden lines': hidden, 'blank results dropped (answered later or still pending)': blank,
                           'unreported tests closed (old status Completed)': closed, 'results for tests not on the bill': unbilled})

    def numbering(self):
        year = max(self.patient)[:4]
        counter = next((int(c['seq']) for c in self.src['sequence_counters'] if c['_id'] == 'patient_mrn:' + year), 0)
        last = max(int(m.split('-')[1]) for m in self.patient if m.startswith(year))
        # The app refills a blank invoice prefix with B on every start, so new bills carry on as B<next number>.
        for k, v in {'patient.prefix': year + '-', 'patient.suffix': '', 'patient.padding': '4',
                     'invoice.prefix': 'B', 'invoice.suffix': '', 'invoice.padding': '1',
                     'receipt.prefix': 'R', 'receipt.suffix': '', 'receipt.padding': '6',
                     'report.prefix': 'R', 'report.suffix': '', 'report.padding': '6',
                     'quickReporting.enabled': 'true'}.items():
            self.setting(k, v)
        for kind, following in (('patient', max(counter, last) + 1), ('invoice', max(int(n) for n in self.bill) + 1),
                                ('receipt', self.receipts + 1), ('report', self.report_count + 1)):
            self.db.execute('INSERT INTO number_sequences(kind,next_number,updated_at) VALUES(?,?,?) ON CONFLICT(kind) '
                            'DO UPDATE SET next_number=excluded.next_number', (kind, following, self.now))


def main():
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument('--dump', required=True)
    a.add_argument('--template', required=True)
    a.add_argument('--out', required=True)
    args = a.parse_args()
    target = os.path.join(args.out, 'lims.sqlite3')
    if os.path.exists(target):
        sys.exit('%s already exists. Choose another folder.' % target)
    os.makedirs(args.out, exist_ok=True)
    partial = target + '.partial'
    if os.path.exists(partial):
        os.remove(partial)
    source = sqlite3.connect('file:%s?mode=ro' % os.path.abspath(args.template).replace('\\', '/').replace('#', '%23'), uri=True)
    db = sqlite3.connect(partial)
    source.backup(db)
    source.close()
    db.execute('PRAGMA foreign_keys=OFF')
    m = Migration(args.dump, db)
    with db:
        m.run()
        broken = db.execute('PRAGMA foreign_key_check').fetchall()
        if broken:
            raise RuntimeError('Broken links: %s' % broken[:5])
    db.execute('VACUUM')
    if db.execute('PRAGMA integrity_check').fetchone()[0] != 'ok':
        sys.exit('Integrity check failed.')
    db.close()
    os.replace(partial, target)
    with open(os.path.join(args.out, 'migration-report.json'), 'w', encoding='utf8') as f:
        json.dump(m.stats, f, indent=2)
    with open(os.path.join(args.out, 'migration-exceptions.csv'), 'w', encoding='utf-8-sig', newline='') as f:
        w = csv.writer(f)
        w.writerow(['Type', 'Record', 'Detail'])
        w.writerows(sorted(m.exceptions, key=lambda e: e[0]))
    for k, v in m.stats.items():
        print('%-45s %s' % (k, v))
    print('\nTo review:')
    for k, v in collections.Counter(e[0] for e in m.exceptions).items():
        print('%-45s %s' % (k, v))
    print('\nWritten:', target)


if __name__ == '__main__':
    main()
