const http=require("http"),fs=require("fs"),path=require("path"),crypto=require("crypto"),WebSocket=require("ws");
const PORT=Number(process.env.PORT||3000),DATA=path.join(__dirname,"../data/accounts.json"),TILE=32,MAPW=70,MAPH=52;
const accounts=loadData(),clients=new Map(),monsters=[],respawns=[];let nextMonster=1,lastTick=Date.now();
function loadData(){try{return JSON.parse(fs.readFileSync(DATA,"utf8"))}catch{return {}}}
function saveData(){fs.mkdirSync(path.dirname(DATA),{recursive:true});fs.writeFileSync(DATA+".tmp",JSON.stringify(accounts,null,2));fs.renameSync(DATA+".tmp",DATA)}
function hash(p,s){return crypto.scryptSync(p,s,64).toString("hex")}
function safeEqual(a,b){try{return crypto.timingSafeEqual(Buffer.from(a,"hex"),Buffer.from(b,"hex"))}catch{return false}}
function send(ws,obj){if(ws.readyState===WebSocket.OPEN)ws.send(JSON.stringify(obj))}
function cell(x){return Math.round(x/TILE)}
function dist(a,b){return Math.abs(cell(a.x)-cell(b.x))+Math.abs(cell(a.y)-cell(b.y))}
function randomSpawn(){const areas=[{x:8,y:7,w:17,h:15},{x:39,y:8,w:20,h:16},{x:10,y:30,w:19,h:15},{x:42,y:31,w:17,h:14}];for(let i=0;i<100;i++){let a=areas[Math.floor(Math.random()*areas.length)],x=a.x+Math.floor(Math.random()*a.w),y=a.y+Math.floor(Math.random()*a.h);if(!monsters.some(m=>cell(m.x)===x&&cell(m.y)===y))return{x:x*TILE+16,y:y*TILE+16}}return{x:20*TILE,y:15*TILE}}
function spawn(){let p=randomSpawn();monsters.push({id:"m"+nextMonster++,name:"Slime",x:p.x,y:p.y,spawnX:p.x,spawnY:p.y,hp:45,maxHp:45,damage:7,xp:10,lootMin:12,lootMax:30,perception:6,range:1,speed:70,state:"idle",target:null,attackCd:0,returnPoint:null})}
for(let i=0;i<12;i++)spawn();
const server=http.createServer((req,res)=>{if(req.url==="/"||req.url==="/health"){res.writeHead(200,{"content-type":"application/json"});res.end(JSON.stringify({name:"MMORPG server",version:"0.0.4",online:clients.size,monsters:monsters.length}));return}res.writeHead(404);res.end("Not found")});
const wss=new WebSocket.Server({server});
function createPlayer(id,charName){return{id,charName,x:35*TILE+16,y:26*TILE+16,hp:100,maxHp:100,xp:0,level:1,coins:{C:0,S:0,G:0},zone:"forest",dir:"down",move:null,selected:null,attackCd:0}}
wss.on("connection",ws=>{let player=null;ws.on("message",raw=>{let msg;try{msg=JSON.parse(raw)}catch{return}if(!player){if(msg.type!=="auth")return;let u=String(msg.username||"").trim().toLowerCase(),pw=String(msg.password||""),char=String(msg.charName||u).trim();if(!/^[a-z0-9_]{3,18}$/.test(u)||pw.length<6||char.length<2||char.length>18){send(ws,{type:"error",message:"Usuario (3–18 letras/números/_) y contraseña (mínimo 6)."});return}let a=accounts[u];if(a){if(!safeEqual(hash(pw,a.salt),a.hash)){send(ws,{type:"error",message:"Contraseña incorrecta."});return}}else{let salt=crypto.randomBytes(16).toString("hex");accounts[u]={salt,hash:hash(pw,salt),player:createPlayer(crypto.randomUUID(),char)};saveData();a=accounts[u]}player=a.player;player.id=crypto.randomUUID();player.move=null;player.selected=null;clients.set(ws,player);send(ws,{type:"auth_ok",player});send(ws,{type:"notice",message:"Conectado al mundo compartido."});return}
 if(msg.type==="move"&&["up","down","left","right"].includes(msg.dir))player.move=msg.dir;
 if(msg.type==="stop")player.move=null;
 if(msg.type==="select")player.selected=msg.monsterId||null;
 if(msg.type==="attack"){let m=monsters.find(x=>x.id===msg.monsterId);if(m&&player.zone==="forest"&&dist(player,m)<=1&&player.attackCd<=0){m.hp-=12;player.attackCd=.8;if(m.hp<=0){player.xp+=m.xp;player.coins.C+=Math.floor(Math.random()*(m.lootMax-m.lootMin+1))+m.lootMin;respawns.push({at:Date.now()+60000+Math.random()*120000});monsters.splice(monsters.indexOf(m),1);send(ws,{type:"notice",message:`Monstruo derrotado: +${m.xp} XP y monedas de cobre.`})}}else send(ws,{type:"notice",message:"Fuera de alcance o espera el siguiente ataque."})}
 if(msg.type==="travel"){player.zone=player.zone==="forest"?"village":"forest";player.x=35*TILE+16;player.y=26*TILE+16;player.move=null;send(ws,{type:"notice",message:player.zone==="forest"?"Darion te llevó al Bosque Antiguo.":"Has vuelto a la aldea."})}
 if(msg.type==="chat"){let text=String(msg.text||"").trim().slice(0,180);if(text)for(const [sock,p]of clients)send(sock,{type:"chat",name:player.charName,text})}
 });ws.on("close",()=>{if(player){clients.delete(ws);player.move=null;savePlayer(player)}})});
function savePlayer(p){for(const a of Object.values(accounts))if(a.player.id===p.id||a.player.charName===p.charName){a.player={...p,move:null,selected:null};saveData();break}}
function stepToward(m,tx,ty,dt){let dx=tx-m.x,dy=ty-m.y,d=Math.hypot(dx,dy);if(d<2)return true;let n=Math.min(d,m.speed*dt);m.x+=dx/d*n;m.y+=dy/d*n;return n>=d-.01}
function beginReturn(m){m.state="return";let a=Math.random()*Math.PI*2,r=Math.random()*5*TILE,cx=Math.round((m.spawnX+Math.cos(a)*r)/TILE),cy=Math.round((m.spawnY+Math.sin(a)*r)/TILE);m.returnPoint={x:cx*TILE+16,y:cy*TILE+16};m.target=null}
function tick(){let now=Date.now(),dt=Math.min((now-lastTick)/1000,.05);lastTick=now;
 for(const p of clients.values()){if(p.move){let v={up:[0,-1],down:[0,1],left:[-1,0],right:[1,0]}[p.move];p.x=Math.max(TILE,Math.min((MAPW-1)*TILE,p.x+v[0]*110*dt));p.y=Math.max(TILE,Math.min((MAPH-1)*TILE,p.y+v[1]*110*dt))}p.attackCd=Math.max(0,p.attackCd-dt)}
 for(const m of monsters){m.attackCd=Math.max(0,m.attackCd-dt);let target=null;for(const p of clients.values())if(p.zone==="forest"&&dist(p,m)<=m.perception){target=p;break}
 if(m.state==="idle"&&target){m.state="chase";m.target=target.id}
 if(m.state==="chase"){let p=[...clients.values()].find(x=>x.id===m.target);if(!p||p.zone!=="forest"||dist(p,m)>m.perception*2){beginReturn(m);continue}if(dist(p,m)<=m.range){if(m.attackCd<=0){p.hp-=m.damage;m.attackCd=1.2;if(p.hp<=0){p.hp=p.maxHp;p.x=35*TILE+16;p.y=26*TILE+16;for(const other of monsters)if(other.target===p.id)beginReturn(other);for(const [sock,pp]of clients)if(pp===p)send(sock,{type:"notice",message:"Has sido derrotado y has regresado a la aldea."})}}}else{let dx=p.x-m.x,dy=p.y-m.y,d=Math.hypot(dx,dy)||1,n=Math.min(d,m.speed*dt);m.x+=dx/d*n;m.y+=dy/d*n}}
 else if(m.state==="return"&&stepToward(m,m.returnPoint.x,m.returnPoint.y,dt)){m.state="idle";m.returnPoint=null;m.target=null}}
 for(let i=respawns.length-1;i>=0;i--)if(respawns[i].at<=now){spawn();respawns.splice(i,1)}
 const ps=[...clients.values()].map(p=>({id:p.id,charName:p.charName,x:p.x,y:p.y,hp:p.hp,maxHp:p.maxHp,xp:p.xp,level:p.level,coins:p.coins,zone:p.zone})),ms=monsters.map(({id,name,x,y,hp,maxHp,perception,range,state})=>({id,name,x,y,hp,maxHp,perception,range,state}));
 for(const [sock,p]of clients)send(sock,{type:"state",players:ps.filter(x=>x.zone===p.zone),monsters:p.zone==="forest"?ms:[],zone:p.zone});
}
setInterval(tick,50);setInterval(()=>{for(const p of clients.values())savePlayer(p)},15000);
server.listen(PORT,"0.0.0.0",()=>console.log(`MMORPG v0.0.4 server escuchando en puerto ${PORT}`));