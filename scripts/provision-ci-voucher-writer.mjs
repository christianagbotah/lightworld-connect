import pg from 'pg';
const url=new URL(process.env.TEST_DATABASE_URL||'invalid:');
const password=process.env.LWC_CI_VOUCHER_WRITER_PASSWORD;
if(process.env.CI!=='true'||!['localhost','127.0.0.1'].includes(url.hostname)||url.pathname!=='/lightworld_connect_ci'||!/^[A-Za-z0-9_-]{32,120}$/.test(password||''))throw new Error('Disposable CI fixture only');
const pool=new pg.Pool({connectionString:process.env.TEST_DATABASE_URL,max:1});
const db=await pool.connect();
try{
 await db.query('BEGIN');
 await db.query("CREATE ROLE lwc_ci_voucher_writer LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+password+"'");
 await db.query('GRANT USAGE ON SCHEMA public TO lwc_ci_voucher_writer');
 await db.query('GRANT EXECUTE ON FUNCTION public.lwc_create_voucher_draft(text,uuid,uuid,integer,integer,integer,integer,integer) TO lwc_ci_voucher_writer');
 await db.query('GRANT EXECUTE ON FUNCTION public.lwc_list_voucher_drafts(text,uuid) TO lwc_ci_voucher_writer');
 await db.query('GRANT EXECUTE ON FUNCTION public.lwc_record_voucher_agent(text,uuid,uuid,text,text,text,integer),public.lwc_list_voucher_agents(text,uuid) TO lwc_ci_voucher_writer');
 await db.query('GRANT EXECUTE ON FUNCTION public.lwc_record_voucher_review(text,uuid,uuid,uuid,text,integer),public.lwc_get_voucher_review(text,uuid,uuid) TO lwc_ci_voucher_writer');
 await db.query('GRANT EXECUTE ON FUNCTION public.lwc_record_voucher_stock(text,uuid,uuid,uuid,uuid,text,integer,uuid,integer),public.lwc_get_voucher_stock(text,uuid,uuid) TO lwc_ci_voucher_writer');
 await db.query('COMMIT');
}catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();await pool.end();}
