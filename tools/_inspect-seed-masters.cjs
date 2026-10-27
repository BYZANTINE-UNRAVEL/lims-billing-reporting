const Database = require('better-sqlite3');
const dbPath = process.argv[2] || 'D:/lims_db/lims.sqlite3';
const db = new Database(dbPath, { readonly: true, fileMustExist: true });
console.log('DB', dbPath);
console.log('patients', db.prepare('SELECT COUNT(*) c FROM patients').get().c);
console.log('active tests', db.prepare('SELECT COUNT(*) c FROM tests WHERE COALESCE(is_active,1)=1').get().c);
const top = db.prepare(`
  SELECT p.id, COALESCE(NULLIF(TRIM(p.display_name),''), p.name) name, COUNT(pi.id) items
  FROM profiles p
  LEFT JOIN profile_items pi ON pi.profile_id=p.id AND UPPER(COALESCE(pi.item_type,'TEST'))='TEST' AND pi.test_id IS NOT NULL
  WHERE COALESCE(p.active_for_reporting,1)=1 AND COALESCE(p.is_active,1)=1
  GROUP BY p.id
  HAVING items >= 3
  ORDER BY items DESC, p.id
  LIMIT 15`).all();
console.log('profiles with >=3 tests', top);
const depts = db.prepare('SELECT id,name FROM departments ORDER BY priority,name LIMIT 20').all();
console.log('depts', depts);
db.close();
