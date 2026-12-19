import {initializeApp} from "firebase/app";
import {getAuth,signInWithEmailAndPassword} from "firebase/auth";
import {initializeFirestore,collection,getDocs,getDoc,updateDoc,doc} from "firebase/firestore";
import TelegramBot from "node-telegram-bot-api";

const {ADMIN_EMAIL,ADMIN_PASS}=process.env;
if(!ADMIN_EMAIL||!ADMIN_PASS){console.error("❌ ADMIN_EMAIL va ADMIN_PASS muhit o'zgaruvchilari berilmagan");process.exit(1)}

// Bitta xato butun botni o'chirib qo'ymasligi uchun
process.on("unhandledRejection",e=>console.error("unhandledRejection:",e?.message||e));
process.on("uncaughtException",e=>console.error("uncaughtException:",e?.message||e));

const app=initializeApp({apiKey:"AIzaSyCaaFjlAhsDfyNY10DrpKZ_xT-QFaNkCdU",authDomain:"robotest-768dc.firebaseapp.com",projectId:"robotest-768dc",storageBucket:"robotest-768dc.firebasestorage.app",messagingSenderId:"315658960316",appId:"1:315658960316:web:2eebb8f0d2fa40bdb53fb9"});
// Node'da ba'zan "client is offline" xatosi chiqadi — long polling buni oldini oladi
const db=initializeFirestore(app,{experimentalAutoDetectLongPolling:true}),ref=doc(db,"settings","telegram");

try{await signInWithEmailAndPassword(getAuth(app),ADMIN_EMAIL,ADMIN_PASS);console.log("✅ Firebase: admin kirdi")}
catch(e){console.error("❌ Firebase login xatosi:",e.code||e.message);process.exit(1)}

const all=async n=>(await getDocs(collection(db,n))).docs.map(d=>({id:d.id,...d.data()}));
const api=(t,m,b={})=>fetch(`https://api.telegram.org/bot${t}/${m}`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(b)}).then(r=>r.json());

let bot=null,key="",busy=false;

async function sync(){
 if(busy)return;busy=true; // oldingi sync tugamasdan yangisi boshlanmasin (aks holda 409 Conflict)
 try{
  const s=await getDoc(ref);
  if(!s.exists()){console.log("settings/telegram hujjati yo'q — saytdagi 'Telegram bot' bo'limidan token saqlang");return}
  const d=s.data();
  if(!d.token||!d.webUrl||!d.banner){console.log("token / webUrl / banner to'liq emas");return}
  const k=d.token+"|"+d.webUrl;
  if(k===key)return;

  const me=await api(d.token,"getMe");
  if(!me.ok){console.error("❌ Token noto'g'ri:",me.description);key=k;return}

  if(bot){await bot.stopPolling().catch(()=>{});bot=null}
  await api(d.token,"deleteWebhook"); // webhook o'rnatilgan bo'lsa polling ishlamaydi

  const b=new TelegramBot(d.token,{polling:true});
  b.on("polling_error",e=>console.error("polling_error:",e.code,e.message));
  b.on("error",e=>console.error("bot error:",e.message));
  run(b,d);bot=b;key=k;

  if(!d.setupDone){ // birinchi faollashtirish
   const L=async(m,body)=>{const r=await api(d.token,m,body);console.log(m,r.ok,r.ok?"":r.description);return r.ok};
   const ok=[
    await L("setChatMenuButton",{menu_button:{type:"web_app",text:"Testlar",web_app:{url:d.webUrl}}}),
    await L("setMyDescription",{description:"Toshloq tumani 40-maktab onlayn test tizimi. O'z bilimingizni onlayn sinab ko'ring!"}),
    await L("setMyShortDescription",{short_description:"Toshloq tumani 40-maktab — onlayn test tizimi"})
   ].every(Boolean);
   if(ok)await updateDoc(ref,{setupDone:true});
  }
  console.log(`✅ Bot faollashdi: @${me.result.username}`);
 }catch(e){console.error("sync xatosi:",e.message)}
 finally{busy=false}
}
setInterval(sync,15000);sync();

function run(bot,d){
 const banner=Buffer.from(d.banner,"base64");let fileId=null;
 const kb={inline_keyboard:[[{text:"📝 Testlarni ishlash",web_app:{url:d.webUrl}}],[{text:"📊 Umumiy natijalar",callback_data:"board"}]]};
 const cap="🏫 Toshloq tumani 40-maktab\nONLAYN TEST TIZIMI\n\nO'z bilimingizni onlayn sinab ko'ring!";

 bot.onText(/^\/start/,async m=>{
  try{
   const r=await bot.sendPhoto(m.chat.id,fileId||banner,{caption:cap,reply_markup:kb},{filename:"banner.jpg",contentType:"image/jpeg"});
   fileId=fileId||r.photo.at(-1).file_id;
  }catch(e){
   console.error("/start sendPhoto xatosi:",e.message);
   fileId=null;
   // rasm yuborilmasa ham foydalanuvchi tugmalarni olsin
   bot.sendMessage(m.chat.id,cap,{reply_markup:kb}).catch(e2=>console.error("sendMessage xatosi:",e2.message));
  }
 });

 bot.on("callback_query",async q=>{
  bot.answerCallbackQuery(q.id).catch(()=>{});
  if(q.data!=="board")return;
  try{
   const r=(await all("results")).sort((a,b)=>(b.percent||0)-(a.percent||0)).slice(0,20);
   await bot.sendMessage(q.message.chat.id,r.length?"🏆 Umumiy natijalar (TOP 20):\n"+r.map((x,i)=>`${i+1}. ${x.studentName} (${x.className}) — ${x.subjectName}: ${x.percent}%`).join("\n"):"Hali natijalar yo'q.");
  }catch(e){
   console.error("natijalar xatosi:",e.message);
   bot.sendMessage(q.message.chat.id,"Natijalarni olishda xatolik. Keyinroq urinib ko'ring.").catch(()=>{});
  }
 });
}
