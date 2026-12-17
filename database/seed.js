// Creates demo owner/customers/services and ~60 past+future appointments. Run: npm run seed
const{Pool}=require('pg'),bcrypt=require('bcryptjs');
const pool=new Pool({connectionString:process.env.DATABASE_URL||'postgres://postgres:postgres@localhost:5432/slotwise'});
(async()=>{
  const pw=await bcrypt.hash('password123',10);
  const u=async(n,e,r)=>(await pool.query('INSERT INTO users(name,email,password_hash,role) VALUES($1,$2,$3,$4) ON CONFLICT(email) DO UPDATE SET name=$1 RETURNING id',[n,e,pw,r])).rows[0].id;
  const owner=await u('Riya Shah','owner@slotwise.demo','owner'),c1=await u('Aman Verma','customer@slotwise.demo','customer'),c2=await u('Neha Rao','neha@slotwise.demo','customer');
  let b=(await pool.query('SELECT id FROM businesses WHERE owner_id=$1',[owner])).rows[0];
  if(b){console.log('Already seeded');return pool.end()}
  b=(await pool.query("INSERT INTO businesses(owner_id,name,category) VALUES($1,'Glow Salon','Salon') RETURNING id",[owner])).rows[0];
  const sv=[];for(const[n,p,d]of[['Haircut',500,30],['Hair Colour',2500,90],['Facial',1200,60],['Beard Trim',250,30]])sv.push((await pool.query('INSERT INTO services(business_id,name,price,duration_min) VALUES($1,$2,$3,$4) RETURNING *',[b.id,n,p,d])).rows[0]);
  const used=new Set();
  for(let i=0;i<60;i++){
    const day=new Date();day.setUTCHours(0,0,0,0);day.setUTCDate(day.getUTCDate()-60+Math.floor(Math.random()*75));
    const hr=9+Math.floor(Math.random()*7),s=sv[Math.floor(Math.random()*4)];
    const a=new Date(day.getTime()+hr*36e5),z=new Date(a.getTime()+s.duration_min*6e4),k=a.toISOString();
    if(used.has(k))continue;used.add(k);
    const st=a<new Date()?['completed','completed','completed','cancelled'][i%4]:'pending';
    try{await pool.query('INSERT INTO appointments(business_id,service_id,customer_id,starts_at,ends_at,status,price) VALUES($1,$2,$3,$4,$5,$6,$7)',[b.id,s.id,i%2?c1:c2,a,z,st,s.price])}catch(e){if(e.code!=='23P01')throw e}
  }
  console.log('Seeded. owner@slotwise.demo / customer@slotwise.demo, password: password123');pool.end();
})();
