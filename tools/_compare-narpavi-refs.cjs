const Database = require('better-sqlite3');

const db = new Database('C:/Users/HEMS/Downloads/lims (2).sqlite3', { readonly: true });

const patterns = [
  'ESR', 'Bleeding', 'Clotting', 'Blood Group', 'Rh', 'T3', 'T4', 'TSH', 'FT3', 'FT4',
  'Sodium', 'Potassium', 'Chloride', 'Bicarbonate', 'HCO3', 'Glucose', 'Urea', 'Creatinine', 'CRP',
  'HIV', 'HCV', 'HBsAg', 'VDRL', 'Bilirubin', 'Protein', 'Albumin', 'Globulin', 'A/G', 'SGOT', 'SGPT',
  'AST', 'ALT', 'Alkaline', 'ALP', 'cholesterol', 'Triglyceride', 'HDL', 'LDL', 'VLDL', 'NON HDL', 'NON-HDL'
];

const where = patterns.map(() => '(t.name LIKE ? OR IFNULL(t.display_name,"") LIKE ? OR IFNULL(t.code,"") LIKE ?)').join(' OR ');
const args = patterns.flatMap((n) => [`%${n}%`, `%${n}%`, `%${n}%`]);

const tests = db.prepare(`
  SELECT t.id, t.code, t.name, t.display_name, t.normal_range, u.name AS unit
  FROM tests t
  LEFT JOIN units u ON u.id = t.unit_id
  WHERE COALESCE(t.active,1)=1 AND (${where})
  ORDER BY t.name
`).all(...args);

const refStmt = db.prepare(`
  SELECT gender, age_min, age_max, age_unit, lower_limit, upper_limit, reference_text, display_order
  FROM test_reference_ranges
  WHERE test_id=? AND COALESCE(is_active,1)=1
  ORDER BY display_order, id
`);

const out = tests.map((t) => ({
  ...t,
  refs: refStmt.all(t.id)
}));

console.log(JSON.stringify(out, null, 2));
db.close();
