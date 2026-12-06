import {DatabaseSync} from 'node:sqlite';

export function sqliteDB(filename){
  const db=new DatabaseSync(filename);
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA synchronous=NORMAL;
    PRAGMA busy_timeout=1000;
    CREATE TABLE IF NOT EXISTS rooms (
      code TEXT PRIMARY KEY, state TEXT NOT NULL, rev INTEGER NOT NULL, updated INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS rooms_updated ON rooms(updated);
  `);
  const remove=db.prepare('DELETE FROM rooms WHERE updated < ?');
  const insert=db.prepare('INSERT OR IGNORE INTO rooms (code,state,rev,updated) SELECT ?,?,0,? WHERE (SELECT COUNT(*) FROM rooms)<1000');
  const select=db.prepare('SELECT state,rev,updated FROM rooms WHERE code=?');
  const update=db.prepare('UPDATE rooms SET state=?,rev=rev+1,updated=? WHERE code=? AND rev=?');
  return {
    create(code,room,now){
      remove.run(now-43200000);
      return insert.run(code,JSON.stringify(room),now).changes===1;
    },
    read:code=>select.get(code),
    write:(code,rev,state,now)=>update.run(state,now,code,rev).changes===1,
    close:()=>db.close()
  };
}
