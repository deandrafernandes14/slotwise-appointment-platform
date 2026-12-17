const express=require('express'),{Pool}=require('pg'),bcrypt=require('bcryptjs'),jwt=require('jsonwebtoken'),fs=require('fs');
const pool=new Pool({connectionString:process.env.DATABASE_URL||'postgres://postgres:postgres@localhost:5432/slotwise'});
const SECRET=process.env.JWT_SECRET||'dev-secret-change-me';
const app=express();app.use(express.json());app.use(express.static(__dirname+'/public'));
const h=f=>(q,s)=>f(q,s).catch(e=>{console.error(e);s.status(500).json({error:'Server error'})});
// Auth middleware: verifies JWT and (optionally) the role
const auth=roles=>(req,res,next)=>{try{const u=jwt.verify((req.headers.authorization||'').replace('Bearer ',''),SECRET);if(roles&&!roles.includes(u.role))return res.status(403).json({error:'Forbidden'});req.user=u;next()}catch{res.status(401).json({error:'Login required'})}};
const myBiz=async u=>(await pool.query('SELECT * FROM businesses WHERE owner_id=$1',[u.id])).rows[0];
const token=u=>jwt.sign({id:u.id,role:u.role,name:u.name},SECRET,{expiresIn:'7d'});

app.post('/api/register',h(async(q,s)=>{
  const{name,email,password,role='customer',business_name,category}=q.body;
  if(!name||!/^\S+@\S+\.\S+$/.test(email||'')||(password||'').length<6)return s.status(400).json({error:'Valid name, email and 6+ char password required'});
  if(!['customer','owner'].includes(role))return s.status(400).json({error:'Invalid role'});
  if(role==='owner'&&!business_name)return s.status(400).json({error:'Business name required'});
  try{
    const u=(await pool.query('INSERT INTO users(name,email,password_hash,role) VALUES($1,$2,$3,$4) RETURNING *',[name,email.toLowerCase(),await bcrypt.hash(password,10),role])).rows[0];
    if(role==='owner')await pool.query('INSERT INTO businesses(owner_id,name,category) VALUES($1,$2,$3)',[u.id,business_name,category||'General']);
    s.status(201).json({token:token(u),user:{name:u.name,role:u.role}});
  }catch(e){if(e.code==='23505')return s.status(409).json({error:'Email already registered'});throw e}
}));
app.post('/api/login',h(async(q,s)=>{
  const u=(await pool.query('SELECT * FROM users WHERE email=$1',[(q.body.email||'').toLowerCase()])).rows[0];
  if(!u||!await bcrypt.compare(q.body.password||'',u.password_hash))return s.status(401).json({error:'Wrong email or password'});
  s.json({token:token(u),user:{name:u.name,role:u.role}});
}));
app.get('/api/businesses',h(async(q,s)=>{
  const t='%'+(q.query.q||'')+'%';
  s.json((await pool.query('SELECT id,name,category FROM businesses WHERE name ILIKE $1 OR category ILIKE $1 ORDER BY name',[t])).rows);
}));
app.get('/api/businesses/:id/services',h(async(q,s)=>s.json((await pool.query('SELECT * FROM services WHERE business_id=$1 ORDER BY id',[q.params.id])).rows)));
// Available slots = business hours minus existing non-cancelled appointments minus past times (UTC)
app.get('/api/businesses/:id/slots',h(async(q,s)=>{
  const{date,service_id}=q.query;
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date||''))return s.status(400).json({error:'date required'});
  const b=(await pool.query('SELECT * FROM businesses WHERE id=$1',[q.params.id])).rows[0];
  const sv=(await pool.query('SELECT * FROM services WHERE id=$1 AND business_id=$2',[service_id,q.params.id])).rows[0];
  if(!b||!sv)return s.status(404).json({error:'Not found'});
  const day=new Date(date+'T00:00:00Z'),end=new Date(day.getTime()+864e5);
  const booked=(await pool.query("SELECT starts_at,ends_at FROM appointments WHERE business_id=$1 AND status<>'cancelled' AND starts_at>=$2 AND starts_at<$3",[b.id,day,end])).rows;
  const slots=[],step=sv.duration_min*6e4;
  for(let t=day.getTime()+b.open_hour*36e5;t+step<=day.getTime()+b.close_hour*36e5;t+=step){
    const a=new Date(t),z=new Date(t+step);
    if(a<=new Date())continue;
    if(!booked.some(x=>a<x.ends_at&&z>x.starts_at))slots.push(a.toISOString());
  }
  s.json(slots);
}));
// Booking: the DB exclusion constraint guarantees no overlap even under simultaneous requests
async function book(client,{business_id,service_id,customer_id,start}){
  const sv=(await client.query('SELECT * FROM services WHERE id=$1 AND business_id=$2',[service_id,business_id])).rows[0];
  if(!sv)throw{status:404,msg:'Service not found'};
  const a=new Date(start);if(isNaN(a)||a<=new Date())throw{status:400,msg:'Choose a future time'};
  const z=new Date(a.getTime()+sv.duration_min*6e4);
  return client.query('INSERT INTO appointments(business_id,service_id,customer_id,starts_at,ends_at,price) VALUES($1,$2,$3,$4,$5,$6) RETURNING *',[business_id,service_id,customer_id,a,z,sv.price]);
}
const fail=(e,s)=>e.code==='23P01'?s.status(409).json({error:'That slot was just taken'}):e.status?s.status(e.status).json({error:e.msg}):(console.error(e),s.status(500).json({error:'Server error'}));
app.post('/api/appointments',auth(['customer']),async(q,s)=>{
  try{const r=await book(pool,{...q.body,customer_id:q.user.id});s.status(201).json(r.rows[0])}catch(e){fail(e,s)}
});
app.get('/api/my-appointments',auth(['customer']),h(async(q,s)=>s.json((await pool.query('SELECT a.*,s.name service,b.name business FROM appointments a JOIN services s ON s.id=a.service_id JOIN businesses b ON b.id=a.business_id WHERE customer_id=$1 ORDER BY starts_at DESC',[q.user.id])).rows)));
app.post('/api/appointments/:id/cancel',auth(['customer']),h(async(q,s)=>{
  const r=await pool.query("UPDATE appointments SET status='cancelled' WHERE id=$1 AND customer_id=$2 AND status IN('pending','confirmed') AND starts_at>now() RETURNING *",[q.params.id,q.user.id]);
  r.rowCount?s.json(r.rows[0]):s.status(400).json({error:'Cannot cancel this appointment'});
}));
app.post('/api/appointments/:id/reschedule',auth(['customer']),async(q,s)=>{
  const c=await pool.connect();
  try{
    await c.query('BEGIN');
    const o=(await c.query("SELECT * FROM appointments WHERE id=$1 AND customer_id=$2 AND status IN('pending','confirmed') AND starts_at>now() FOR UPDATE",[q.params.id,q.user.id])).rows[0];
    if(!o)throw{status:400,msg:'Cannot reschedule this appointment'};
    await c.query("UPDATE appointments SET status='cancelled' WHERE id=$1",[o.id]);
    const r=await book(c,{business_id:o.business_id,service_id:o.service_id,customer_id:o.customer_id,start:q.body.start});
    await c.query('COMMIT');s.json(r.rows[0]);
  }catch(e){await c.query('ROLLBACK');fail(e,s)}finally{c.release()}
});
// Owner side
app.get('/api/owner/appointments',auth(['owner']),h(async(q,s)=>{
  const b=await myBiz(q.user),{status,from,to}=q.query;
  const r=await pool.query("SELECT a.*,s.name service,u.name customer,u.email FROM appointments a JOIN services s ON s.id=a.service_id JOIN users u ON u.id=a.customer_id WHERE a.business_id=$1 AND($2::text IS NULL OR a.status=$2) AND($3::date IS NULL OR a.starts_at>=$3) AND($4::date IS NULL OR a.starts_at<$4::date+1) ORDER BY starts_at DESC",[b.id,status||null,from||null,to||null]);
  s.json(r.rows);
}));
app.post('/api/owner/appointments/:id/status',auth(['owner']),h(async(q,s)=>{
  if(!['confirmed','completed','cancelled'].includes(q.body.status))return s.status(400).json({error:'Invalid status'});
  const b=await myBiz(q.user);
  const r=await pool.query('UPDATE appointments SET status=$1 WHERE id=$2 AND business_id=$3 RETURNING *',[q.body.status,q.params.id,b.id]);
  r.rowCount?s.json(r.rows[0]):s.status(404).json({error:'Not found'});
}));
app.get('/api/owner/services',auth(['owner']),h(async(q,s)=>{const b=await myBiz(q.user);s.json((await pool.query('SELECT * FROM services WHERE business_id=$1 ORDER BY id',[b.id])).rows)}));
app.post('/api/owner/services',auth(['owner']),h(async(q,s)=>{
  const{name,price,duration_min}=q.body;
  if(!name||!(price>=0)||!(duration_min>0))return s.status(400).json({error:'Name, price and duration required'});
  const b=await myBiz(q.user);
  s.status(201).json((await pool.query('INSERT INTO services(business_id,name,price,duration_min) VALUES($1,$2,$3,$4) RETURNING *',[b.id,name,price,duration_min])).rows[0]);
}));
app.put('/api/owner/services/:id',auth(['owner']),h(async(q,s)=>{
  const b=await myBiz(q.user),{name,price,duration_min}=q.body;
  const r=await pool.query('UPDATE services SET name=$1,price=$2,duration_min=$3 WHERE id=$4 AND business_id=$5 RETURNING *',[name,price,duration_min,q.params.id,b.id]);
  r.rowCount?s.json(r.rows[0]):s.status(404).json({error:'Not found'});
}));
app.delete('/api/owner/services/:id',auth(['owner']),h(async(q,s)=>{
  const b=await myBiz(q.user);
  try{await pool.query('DELETE FROM services WHERE id=$1 AND business_id=$2',[q.params.id,b.id]);s.json({ok:true})}
  catch(e){if(e.code==='23503')return s.status(409).json({error:'Service has appointments and cannot be deleted'});throw e}
}));
app.put('/api/owner/hours',auth(['owner']),h(async(q,s)=>{
  const{open_hour,close_hour}=q.body;
  if(!(open_hour>=0&&close_hour<=24&&open_hour<close_hour))return s.status(400).json({error:'Invalid hours'});
  const b=await myBiz(q.user);await pool.query('UPDATE businesses SET open_hour=$1,close_hour=$2 WHERE id=$3',[open_hour,close_hour,b.id]);s.json({ok:true});
}));
// Analytics: every number is computed from the appointments table
app.get('/api/owner/analytics',auth(['owner']),h(async(q,s)=>{
  const b=await myBiz(q.user),p=[b.id,q.query.from||null,q.query.to||null];
  const w="a.business_id=$1 AND($2::date IS NULL OR a.starts_at>=$2) AND($3::date IS NULL OR a.starts_at<$3::date+1)";
  const Q=x=>pool.query(x,p).then(r=>r.rows);
  const [[t],monthly,services,days,hours,staff]=await Promise.all([
    Q(`SELECT count(*)::int total,count(*) FILTER(WHERE status='completed')::int completed,count(*) FILTER(WHERE status IN('pending','confirmed'))::int pending,count(*) FILTER(WHERE status='cancelled')::int cancelled,COALESCE(sum(price) FILTER(WHERE status='completed'),0)::float revenue FROM appointments a WHERE ${w}`),
    Q(`SELECT to_char(starts_at,'YYYY-MM') label,count(*)::int value FROM appointments a WHERE ${w} GROUP BY 1 ORDER BY 1`),
    Q(`SELECT s.name label,count(*)::int value FROM appointments a JOIN services s ON s.id=a.service_id WHERE ${w} GROUP BY 1 ORDER BY 2 DESC LIMIT 5`),
    Q(`SELECT trim(to_char(starts_at,'Day')) label,count(*)::int value FROM appointments a WHERE ${w} GROUP BY 1 ORDER BY 2 DESC`),
    Q(`SELECT to_char(starts_at,'HH24":00"') label,count(*)::int value FROM appointments a WHERE ${w} GROUP BY 1 ORDER BY 2 DESC LIMIT 5`),
    Q(`SELECT u.name label,count(*)::int value FROM appointments a JOIN users u ON u.id=a.customer_id WHERE ${w} GROUP BY 1 ORDER BY 2 DESC LIMIT 5`)]);
  t.cancel_pct=t.total?Math.round(t.cancelled*1000/t.total)/10:0;
  s.json({summary:t,monthly,services,days,hours,top_customers:staff});
}));
app.get('/api/owner/export.csv',auth(['owner']),h(async(q,s)=>{
  const b=await myBiz(q.user);
  const r=await pool.query('SELECT a.id,a.starts_at,a.status,a.price,s.name service,u.name customer FROM appointments a JOIN services s ON s.id=a.service_id JOIN users u ON u.id=a.customer_id WHERE a.business_id=$1 ORDER BY a.starts_at',[b.id]);
  const rows=[['id','starts_at','status','price','service','customer'],...r.rows.map(x=>[x.id,x.starts_at.toISOString(),x.status,x.price,x.service,x.customer])];
  s.type('text/csv').send(rows.map(r=>r.map(v=>`"${String(v).replace(/"/g,'""')}"`).join(',')).join('\n'));
}));
(async()=>{
  for(let i=0;i<20;i++){try{await pool.query(fs.readFileSync(__dirname+'/database/schema.sql','utf8'));break}catch(e){console.log('Waiting for DB...');await new Promise(r=>setTimeout(r,1500))}}
  app.listen(process.env.PORT||3000,()=>console.log('SlotWise running'));
})();
module.exports=app;
