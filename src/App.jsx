import { useState, useEffect, useCallback, useRef } from "react";

// ─────────────────────────────────────────────────────────────────────────────
// CONSTANTS
// ─────────────────────────────────────────────────────────────────────────────
const COLORS = ["red", "yellow", "green", "blue"];
const COLOR_HEX = { red: "#ef4444", yellow: "#eab308", green: "#22c55e", blue: "#3b82f6", wild: "#1c1c2e" };
const COLOR_LIGHT = { red: "#fca5a5", yellow: "#fde047", green: "#86efac", blue: "#93c5fd", wild: "#a78bfa" };
const SPECIALS = ["skip", "reverse", "draw2"];
const RANK_LABELS = ["1st 🥇", "2nd 🥈", "3rd 🥉", "💀 LOSER"];
const RANK_COLORS = ["#eab308", "#94a3b8", "#cd7c4b", "#ef4444"];

// In BOT mode: player 0 = human, 1-3 = bots, names/avatars:
const BOT_NAMES = ["Luna", "Axel", "Ivy"];
const BOT_AVATARS = ["🤖", "🦊", "🌙"];

// In FRIEND mode: seat 0 = host, seat 1 = friend, seats 2-3 = bots
const FRIEND_NAMES = ["Host", "Friend", "Bolt", "Chip"];
const FRIEND_AVATARS = ["👑", "🎮", "🤖", "🦾"];

// ─────────────────────────────────────────────────────────────────────────────
// SOUND ENGINE
// ─────────────────────────────────────────────────────────────────────────────
function createSoundEngine() {
  let ctx = null;
  const getCtx = () => { if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)(); return ctx; };
  const play = fn => { try { fn(getCtx()); } catch (e) {} };
  const beep = (freq, dur, type = "sine", vol = 0.3, delay = 0) => play(ac => {
    const o = ac.createOscillator(), g = ac.createGain();
    o.connect(g); g.connect(ac.destination);
    o.type = type;
    o.frequency.setValueAtTime(freq, ac.currentTime + delay);
    g.gain.setValueAtTime(vol, ac.currentTime + delay);
    g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + delay + dur);
    o.start(ac.currentTime + delay);
    o.stop(ac.currentTime + delay + dur + 0.05);
  });
  return {
    yourTurn: () => { beep(440,.08,"sine",.25); beep(660,.12,"sine",.25,.1); beep(880,.15,"sine",.3,.22); },
    aiTurn: () => beep(220,.06,"sine",.12),
    cardPlay: () => { beep(350,.05,"square",.15); beep(500,.08,"sine",.2,.05); },
    cardSelect: () => beep(600,.06,"sine",.15),
    drawCard: () => { beep(180,.1,"triangle",.2); beep(130,.12,"sine",.15,.08); },
    specialCard: () => { beep(300,.05,"sawtooth",.15); beep(200,.1,"sine",.2,.06); },
    wildCard: () => [300,400,500,650].forEach((f,i) => beep(f,.1,"sine",.2,i*.07)),
    playerWin: () => [523,659,784,1047].forEach((f,i) => beep(f,.18,"sine",.3,i*.12)),
    secondPlace: () => { beep(440,.15,"sine",.25); beep(550,.15,"sine",.25,.15); beep(440,.2,"sine",.2,.32); },
    thirdPlace: () => { beep(330,.12,"sine",.2); beep(300,.2,"sine",.15,.14); },
    loser: () => [400,350,300,220,180].forEach((f,i) => beep(f,.18,"sawtooth",.2,i*.14)),
    uno: () => { beep(800,.05,"square",.2); beep(1000,.08,"sine",.25,.07); },
    colorPick: () => { beep(520,.1,"sine",.2); beep(780,.12,"sine",.2,.1); },
    countdown: (n) => beep(n===0?880:440,.15,"sine",.35),
    join: () => { beep(440,.1,"sine",.25); beep(660,.15,"sine",.3,.12); beep(880,.2,"sine",.35,.26); },
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// DECK
// ─────────────────────────────────────────────────────────────────────────────
function createDeck() {
  const deck = []; let id = 0;
  for (const color of COLORS) {
    deck.push({ id: id++, color, type: "number", value: 0 });
    for (let n = 1; n <= 9; n++) { deck.push({ id: id++, color, type: "number", value: n }); deck.push({ id: id++, color, type: "number", value: n }); }
    for (const s of SPECIALS) { deck.push({ id: id++, color, type: s, value: s }); deck.push({ id: id++, color, type: s, value: s }); }
  }
  for (const w of ["wild","wild4"]) for (let i = 0; i < 4; i++) deck.push({ id: id++, color: "wild", type: w, value: w });
  return deck;
}
const shuffle = arr => { const a=[...arr]; for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]];} return a; };
const canPlay = (card, top, color) => card.type==="wild"||card.type==="wild4"||card.color===color||(card.type===top.type&&card.type!=="number")||(card.type==="number"&&top.type==="number"&&card.value===top.value);
const aiChooseCard = (hand, top, color) => { const p=hand.filter(c=>canPlay(c,top,color)); if(!p.length)return null; return p.find(c=>["skip","reverse","draw2"].includes(c.type))||p.find(c=>c.type==="number")||p[0]; };
const aiChooseColor = hand => { const cnt={red:0,yellow:0,green:0,blue:0}; hand.forEach(c=>{if(COLORS.includes(c.color))cnt[c.color]++;}); return Object.entries(cnt).sort((a,b)=>b[1]-a[1])[0][0]; };
const safeReshuffle = (deck, discard) => { if(deck.length>0)return{deck:[...deck],discard:[...discard]}; if(discard.length<=1)return{deck:[],discard:[...discard]}; return{deck:shuffle(discard.slice(0,-1)),discard:[discard[discard.length-1]]}; };
const nxt = (cur, dir, len) => ((cur+dir)%len+len)%len;

// ─────────────────────────────────────────────────────────────────────────────
// GAME LOGIC  (pure functions, work for both bot and friend modes)
// ─────────────────────────────────────────────────────────────────────────────
function buildInitialState(mode, hostName, friendName) {
  let deck = shuffle(createDeck());
  const hands = [[],[],[],[]];
  for(let i=0;i<7;i++) for(let p=0;p<4;p++) hands[p].push(deck.pop());
  let topCard; do { topCard = deck.pop(); } while(topCard.color==="wild");
  const names = mode==="friend" ? [hostName||"Host", friendName||"Friend", "Bolt", "Chip"] : ["You",...BOT_NAMES];
  const avatars = mode==="friend" ? FRIEND_AVATARS : ["🧑",...BOT_AVATARS];
  return {
    deck, discard:[topCard], hands,
    activePlayers:[0,1,2,3], finishOrder:[],
    currentPlayerIndex:0, direction:1, currentColor:topCard.color,
    phase:"countdown",  // countdown → play → pick-color → player-won-modal → watching → all-done
    pendingWild:null,
    logs:["🃏 Elimination Mode — last one LOSES!"],
    soundEvent:null, turnToken:0,
    names, avatars,
    mode, // "bot" | "friend"
    countdown:3,
  };
}

function processFinish(state, playerIdx) {
  const newFinishOrder=[...state.finishOrder,playerIdx];
  const newActive=state.activePlayers.filter(p=>p!==playerIdx);
  const rank=newFinishOrder.length;
  const rl=rank===1?"1st 🥇":rank===2?"2nd 🥈":"3rd 🥉";
  let logs=[...state.logs,`🎉 ${state.avatars[playerIdx]} ${state.names[playerIdx]} finished ${rl}!`];
  const rankSound={1:"playerWin",2:"secondPlace",3:"thirdPlace"};
  if(newActive.length===1){
    const loser=newActive[0];
    newFinishOrder.push(loser);
    logs=[...logs,`💀 ${state.avatars[loser]} ${state.names[loser]} is the LOSER!`];
    return{...state,hands:state.hands,finishOrder:newFinishOrder,activePlayers:[],phase:"all-done",logs,soundEvent:{type:loser===0?"loser":"playerWin",ts:Date.now()},turnToken:(state.turnToken||0)+1};
  }
  const oldLen=state.activePlayers.length;
  const nextInOld=((state.currentPlayerIndex+state.direction)%oldLen+oldLen)%oldLen;
  const nextPI=state.activePlayers[nextInOld];
  let newCurIdx=newActive.indexOf(nextPI); if(newCurIdx===-1)newCurIdx=0;
  const phase=playerIdx===0?"player-won-modal":"play";
  return{...state,finishOrder:newFinishOrder,activePlayers:newActive,currentPlayerIndex:newCurIdx,phase,logs,soundEvent:{type:rankSound[rank]||"playerWin",ts:Date.now()},turnToken:(state.turnToken||0)+1};
}

function applyCard(state, playerIdx, card, chosenColor) {
  const hands=state.hands.map(h=>[...h]);
  hands[playerIdx]=hands[playerIdx].filter(c=>c.id!==card.id);
  let discard=[...state.discard,card];
  let currentColor=chosenColor||card.color;
  let dir=state.direction;
  const active=[...state.activePlayers];
  const len=active.length;
  const curIdx=state.currentPlayerIndex;
  const lbl=`${card.color!=="wild"?card.color+" ":""}${card.value??card.type}`;
  let logs=[...state.logs,`${state.avatars[playerIdx]} ${state.names[playerIdx]} played ${lbl}`];
  let soundType="cardPlay";
  if(card.type==="wild"||card.type==="wild4")soundType="wildCard";
  else if(["skip","reverse","draw2"].includes(card.type))soundType="specialCard";
  if(hands[playerIdx].length===0) return processFinish({...state,hands,discard,currentColor,direction:dir,logs},playerIdx);
  if(hands[playerIdx].length===1){logs=[...logs,`⚠️ ${state.names[playerIdx]} has UNO!`];soundType="uno";}
  let nextIndex=nxt(curIdx,dir,len);
  if(card.type==="reverse"){
    if(len===2){dir=-dir;nextIndex=curIdx;logs=[...logs,`⇄ ${state.names[playerIdx]} plays again`];}
    else{dir=-dir;nextIndex=nxt(curIdx,dir,len);logs=[...logs,"⇄ Direction reversed!"];}
  } else if(card.type==="skip"){
    const skipped=active[nxt(curIdx,dir,len)];
    if(len===2){nextIndex=curIdx;logs=[...logs,`⊘ ${state.names[skipped]} skipped! Play again`];}
    else{nextIndex=nxt(nxt(curIdx,dir,len),dir,len);logs=[...logs,`⊘ ${state.names[skipped]} skipped!`];}
  } else if(card.type==="draw2"||card.type==="wild4"){
    const amt=card.type==="draw2"?2:4;
    const vIdx=nxt(curIdx,dir,len); const victim=active[vIdx];
    let{deck:dk,discard:dc}=safeReshuffle(state.deck,discard);
    for(let i=0;i<amt;i++){if(!dk.length){const r=safeReshuffle(dk,dc);dk=r.deck;dc=r.discard;}if(dk.length)hands[victim].push(dk.pop());}
    logs=[...logs,`💥 ${state.names[victim]} draws ${amt}!`];
    nextIndex=len===2?curIdx:nxt(vIdx,dir,len);
    return{...state,deck:dk,discard:dc,hands,currentColor,direction:dir,currentPlayerIndex:nextIndex,logs,phase:"play",soundEvent:{type:soundType,ts:Date.now()},turnToken:(state.turnToken||0)+1};
  }
  return{...state,discard,hands,currentColor,direction:dir,currentPlayerIndex:nextIndex,logs,phase:"play",soundEvent:{type:soundType,ts:Date.now()},turnToken:(state.turnToken||0)+1};
}

// ─────────────────────────────────────────────────────────────────────────────
// STORAGE HELPERS (multiplayer sync)
// ─────────────────────────────────────────────────────────────────────────────
const POLL_MS = 1200;

async function saveRoom(roomId, state) {
  try { await window.storage.set(`uno_room_${roomId}`, JSON.stringify(state), true); } catch(e){}
}
async function loadRoom(roomId) {
  try { const r = await window.storage.get(`uno_room_${roomId}`, true); return r ? JSON.parse(r.value) : null; } catch(e){ return null; }
}
async function deleteRoom(roomId) {
  try { await window.storage.delete(`uno_room_${roomId}`, true); } catch(e){}
}

// ─────────────────────────────────────────────────────────────────────────────
// UI COMPONENTS
// ─────────────────────────────────────────────────────────────────────────────

function UnoCard({ card, onClick, selected, small, faceDown, disabled, glow }) {
  const c = faceDown?"wild":card.color;
  const bg = faceDown?"#1c1c2e":COLOR_HEX[c]||"#333";
  const light = faceDown?"#2d2d4e":COLOR_LIGHT[c]||"#aaa";
  const w=small?38:70, h=small?55:104;
  const label=faceDown?"":card.type==="number"?card.value:card.type==="skip"?"⊘":card.type==="reverse"?"⇄":card.type==="draw2"?"+2":card.type==="wild4"?"+4":"W";
  const fs=small?(card.type==="number"?13:9):(card.type==="number"?28:18);
  return (
    <div onClick={!disabled&&!faceDown?onClick:undefined} style={{width:w,height:h,borderRadius:small?5:10,background:bg,border:selected?`3px solid #fff`:`2px solid rgba(255,255,255,0.2)`,cursor:disabled||faceDown?"default":"pointer",position:"relative",overflow:"hidden",transform:selected?"translateY(-14px) scale(1.06)":"none",transition:"transform 0.18s cubic-bezier(.34,1.56,.64,1),box-shadow 0.18s",boxShadow:glow?`0 0 20px ${bg},0 8px 24px rgba(0,0,0,0.5)`:selected?`0 12px 32px rgba(0,0,0,0.6),0 0 16px ${bg}`:`0 4px 12px rgba(0,0,0,0.4)`,flexShrink:0,userSelect:"none"}}>
      {!faceDown&&<div style={{position:"absolute",inset:small?3:8,borderRadius:"50%",background:light,opacity:.22,transform:"rotate(-30deg) scaleX(0.7)"}}/>}
      {faceDown&&<div style={{position:"absolute",inset:0,background:"repeating-linear-gradient(45deg,rgba(255,255,255,0.03) 0px,rgba(255,255,255,0.03) 2px,transparent 2px,transparent 8px)"}}/>}
      {!faceDown&&<><div style={{position:"absolute",top:small?2:5,left:small?3:7,fontSize:small?7:13,fontWeight:900,color:"rgba(255,255,255,0.9)",lineHeight:1,fontFamily:"'Fredoka One',cursive"}}>{label}</div><div style={{position:"absolute",bottom:small?2:5,right:small?3:7,fontSize:small?7:13,fontWeight:900,color:"rgba(255,255,255,0.9)",lineHeight:1,transform:"rotate(180deg)",fontFamily:"'Fredoka One',cursive"}}>{label}</div></>}
      <div style={{position:"absolute",inset:0,display:"flex",alignItems:"center",justifyContent:"center",fontSize:faceDown?(small?11:22):fs,fontWeight:900,color:faceDown?"#3d3d6e":"rgba(255,255,255,0.95)",fontFamily:"'Fredoka One',cursive",textShadow:faceDown?"none":"0 2px 8px rgba(0,0,0,0.4)"}}>{faceDown?"UNO":label}</div>
      {!faceDown&&(card.type==="wild"||card.type==="wild4")&&<div style={{position:"absolute",inset:0,background:"linear-gradient(135deg,#ef444440 0%,#eab30840 25%,#22c55e40 50%,#3b82f640 75%,#a855f740 100%)",pointerEvents:"none"}}/>}
    </div>
  );
}

function ColorPicker({ onPick }) {
  return (
    <div style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.85)",display:"flex",alignItems:"center",justifyContent:"center",zIndex:100,backdropFilter:"blur(8px)"}}>
      <div style={{background:"#1a1a2e",border:"2px solid #333",borderRadius:20,padding:32,textAlign:"center",boxShadow:"0 24px 80px rgba(0,0,0,0.8)",animation:"slide-up 0.3s ease-out"}}>
        <div style={{fontFamily:"'Fredoka One',cursive",fontSize:22,color:"#fff",marginBottom:6}}>Choose a Color</div>
        <div style={{display:"flex",gap:16,marginTop:16}}>
          {COLORS.map(c=><button key={c} onClick={()=>onPick(c)} style={{width:64,height:64,borderRadius:12,background:COLOR_HEX[c],border:"3px solid rgba(255,255,255,0.2)",cursor:"pointer",boxShadow:`0 0 24px ${COLOR_HEX[c]}80`,transition:"transform 0.15s"}} onMouseEnter={e=>e.currentTarget.style.transform="scale(1.15)"} onMouseLeave={e=>e.currentTarget.style.transform="scale(1)"}/>)}
        </div>
      </div>
    </div>
  );
}

function GameLog({ logs }) {
  const ref=useRef(null);
  useEffect(()=>{if(ref.current)ref.current.scrollTop=ref.current.scrollHeight;},[logs]);
  return <div ref={ref} style={{height:80,overflowY:"auto",padding:"8px 12px",background:"rgba(0,0,0,0.4)",borderRadius:10,border:"1px solid #2a2a3e",scrollbarWidth:"none"}}>{logs.map((l,i)=><div key={i} style={{fontSize:10,fontFamily:"monospace",color:i===logs.length-1?"#e2e8f0":"#374151",padding:"2px 0"}}>{l}</div>)}</div>;
}

function StandingsBar({ finishOrder, names, avatars }) {
  return (
    <div style={{background:"rgba(0,0,0,0.35)",borderRadius:12,padding:"8px 12px",border:"1px solid rgba(255,255,255,0.05)",marginBottom:10}}>
      <div style={{fontSize:8,color:"#4a5568",fontFamily:"monospace",letterSpacing:2,marginBottom:6}}>STANDINGS</div>
      <div style={{display:"flex",gap:6}}>
        {[0,1,2,3].map(rank=>{const pi=finishOrder[rank];const isLoser=rank===3&&pi!==undefined;return(<div key={rank} style={{flex:1,textAlign:"center",padding:"5px 3px",borderRadius:8,background:pi!==undefined?(isLoser?"rgba(239,68,68,0.15)":"rgba(255,255,255,0.06)"):"rgba(255,255,255,0.02)",border:isLoser?"1px solid #ef444455":"1px solid rgba(255,255,255,0.06)",transition:"all 0.4s"}}><div style={{fontSize:16}}>{pi!==undefined?avatars[pi]:<span style={{color:"#333"}}>?</span>}</div><div style={{fontSize:7,color:RANK_COLORS[rank],fontFamily:"'Fredoka One',cursive",marginTop:2}}>{RANK_LABELS[rank]}</div>{pi!==undefined&&<div style={{fontSize:7,color:"#4a5568",fontFamily:"monospace"}}>{names[pi]}</div>}</div>);}) }
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// COUNTDOWN OVERLAY
// ─────────────────────────────────────────────────────────────────────────────
function CountdownOverlay({ count }) {
  const isGo = count === 0;
  return (
    <div style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.88)",display:"flex",alignItems:"center",justifyContent:"center",zIndex:300,backdropFilter:"blur(12px)"}}>
      <div key={count} style={{textAlign:"center",animation:"countdown-pop 0.5s cubic-bezier(.34,1.56,.64,1)"}}>
        <div style={{fontSize:isGo?64:120,fontFamily:"'Fredoka One',cursive",color:isGo?"#22c55e":"#fff",textShadow:isGo?"0 0 60px rgba(34,197,94,0.8), 0 0 120px rgba(34,197,94,0.4)":"0 0 60px rgba(255,255,255,0.4)",lineHeight:1}}>
          {isGo?"Let's Go!":count}
        </div>
        {!isGo&&<div style={{fontSize:14,color:"#4a5568",fontFamily:"'Nunito',sans-serif",marginTop:12,letterSpacing:4}}>GET READY</div>}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// LOBBY SCREEN
// ─────────────────────────────────────────────────────────────────────────────
function LobbyScreen({ onStartBots, onCreateRoom }) {
  return (
    <div style={{position:"fixed",inset:0,background:"radial-gradient(ellipse at 20% 20%,#1a0a2e 0%,#0d0d1a 50%,#0a1628 100%)",display:"flex",alignItems:"center",justifyContent:"center",zIndex:400,fontFamily:"'Fredoka One',cursive"}}>
      <div style={{textAlign:"center",animation:"slide-up 0.5s cubic-bezier(.34,1.56,.64,1)"}}>
        <div style={{fontSize:52,marginBottom:8}}>🃏</div>
        <div style={{fontSize:38,color:"#fff",letterSpacing:3,textShadow:"0 0 40px rgba(255,255,255,0.25)",marginBottom:4}}>UNO</div>
        <div style={{fontSize:11,color:"#4a5568",fontFamily:"'Nunito',sans-serif",letterSpacing:3,marginBottom:40}}>ELIMINATION MODE</div>
        <div style={{display:"flex",flexDirection:"column",gap:16,alignItems:"center"}}>
          <button onClick={onStartBots} style={{width:260,padding:"16px 24px",borderRadius:16,background:"linear-gradient(135deg,#3b82f6,#1d4ed8)",border:"none",color:"#fff",cursor:"pointer",fontFamily:"'Fredoka One',cursive",fontSize:18,boxShadow:"0 8px 32px rgba(59,130,246,0.4)",transition:"transform 0.15s,box-shadow 0.15s"}} onMouseEnter={e=>{e.currentTarget.style.transform="scale(1.04)";e.currentTarget.style.boxShadow="0 12px 40px rgba(59,130,246,0.6)";}} onMouseLeave={e=>{e.currentTarget.style.transform="scale(1)";e.currentTarget.style.boxShadow="0 8px 32px rgba(59,130,246,0.4)";}}>
            🤖 Play vs Bots
          </button>
          <button onClick={onCreateRoom} style={{width:260,padding:"16px 24px",borderRadius:16,background:"linear-gradient(135deg,#22c55e,#15803d)",border:"none",color:"#fff",cursor:"pointer",fontFamily:"'Fredoka One',cursive",fontSize:18,boxShadow:"0 8px 32px rgba(34,197,94,0.4)",transition:"transform 0.15s,box-shadow 0.15s"}} onMouseEnter={e=>{e.currentTarget.style.transform="scale(1.04)";e.currentTarget.style.boxShadow="0 12px 40px rgba(34,197,94,0.6)";}} onMouseLeave={e=>{e.currentTarget.style.transform="scale(1)";e.currentTarget.style.boxShadow="0 8px 32px rgba(34,197,94,0.4)";}}>
            👥 Play with Friend
          </button>
        </div>
        <div style={{marginTop:32,fontSize:10,color:"#374151",fontFamily:"'Nunito',sans-serif"}}>4 players · Last one loses · Bots fill empty seats</div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// WAITING ROOM (host waits for friend)
// ─────────────────────────────────────────────────────────────────────────────
function WaitingRoom({ roomId, joined, onCancel, hostName, onNameChange }) {
  const link = `${window.location.href.split("#")[0]}#${roomId}`;
  const [copied, setCopied] = useState(false);

  const copy = () => {
    navigator.clipboard.writeText(link).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); });
  };

  return (
    <div style={{position:"fixed",inset:0,background:"radial-gradient(ellipse at 30% 30%,#0a1f0a 0%,#0d0d1a 60%,#0a1628 100%)",display:"flex",alignItems:"center",justifyContent:"center",zIndex:400,fontFamily:"'Fredoka One',cursive"}}>
      <div style={{textAlign:"center",maxWidth:440,padding:20,animation:"slide-up 0.5s cubic-bezier(.34,1.56,.64,1)"}}>
        <div style={{fontSize:40,marginBottom:8}}>👑</div>
        <div style={{fontSize:26,color:"#fff",marginBottom:4}}>You're the Host</div>
        <div style={{fontSize:12,color:"#4a5568",fontFamily:"'Nunito',sans-serif",marginBottom:24}}>Room code: <span style={{color:"#38bdf8",fontFamily:"monospace",fontWeight:700}}>{roomId}</span></div>

        <div style={{marginBottom:20}}>
          <input value={hostName} onChange={e=>onNameChange(e.target.value)} placeholder="Your name" maxLength={12} style={{background:"rgba(255,255,255,0.07)",border:"2px solid rgba(255,255,255,0.15)",borderRadius:10,color:"#fff",fontFamily:"'Fredoka One',cursive",fontSize:16,padding:"8px 14px",outline:"none",width:200,textAlign:"center"}} />
        </div>

        <div style={{background:"rgba(0,0,0,0.4)",borderRadius:14,padding:"16px 20px",border:"1px solid rgba(255,255,255,0.08)",marginBottom:20}}>
          <div style={{fontSize:12,color:"#555",fontFamily:"'Nunito',sans-serif",marginBottom:10}}>Share this link with your friend:</div>
          <div style={{fontSize:10,color:"#38bdf8",fontFamily:"monospace",wordBreak:"break-all",marginBottom:12,lineHeight:1.5}}>{link}</div>
          <button onClick={copy} style={{padding:"8px 20px",borderRadius:10,background:copied?"#22c55e":"rgba(255,255,255,0.1)",border:"2px solid rgba(255,255,255,0.15)",color:"#fff",cursor:"pointer",fontFamily:"'Fredoka One',cursive",fontSize:13,transition:"all 0.2s"}}>
            {copied ? "✓ Copied!" : "📋 Copy Link"}
          </button>
        </div>

        <div style={{display:"flex",alignItems:"center",gap:12,justifyContent:"center",marginBottom:24}}>
          <div style={{width:10,height:10,borderRadius:"50%",background:joined?"#22c55e":"#374151",boxShadow:joined?"0 0 12px #22c55e":"none",transition:"all 0.3s"}}/>
          <div style={{fontSize:13,color:joined?"#22c55e":"#555",fontFamily:"'Nunito',sans-serif",transition:"color 0.3s"}}>
            {joined ? "🎮 Friend joined! Starting soon..." : "Waiting for friend to join..."}
          </div>
          {!joined&&<div style={{width:16,height:16,border:"2px solid #38bdf8",borderTopColor:"transparent",borderRadius:"50%",animation:"spin 1s linear infinite"}}/>}
        </div>

        <button onClick={onCancel} style={{padding:"8px 20px",borderRadius:10,background:"rgba(239,68,68,0.15)",border:"1px solid #ef444440",color:"#ef4444",cursor:"pointer",fontFamily:"'Fredoka One',cursive",fontSize:12}}>Cancel</button>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// JOIN SCREEN (friend enters their name and joins)
// ─────────────────────────────────────────────────────────────────────────────
function JoinScreen({ roomId, onJoin, onCancel }) {
  const [name, setName] = useState("");
  const [loading, setLoading] = useState(false);
  return (
    <div style={{position:"fixed",inset:0,background:"radial-gradient(ellipse at 70% 70%,#0a1628 0%,#0d0d1a 60%,#1a0a2e 100%)",display:"flex",alignItems:"center",justifyContent:"center",zIndex:400,fontFamily:"'Fredoka One',cursive"}}>
      <div style={{textAlign:"center",maxWidth:380,padding:20,animation:"slide-up 0.5s cubic-bezier(.34,1.56,.64,1)"}}>
        <div style={{fontSize:40,marginBottom:8}}>🎮</div>
        <div style={{fontSize:26,color:"#fff",marginBottom:4}}>Join Game</div>
        <div style={{fontSize:12,color:"#4a5568",fontFamily:"'Nunito',sans-serif",marginBottom:24}}>Room: <span style={{color:"#38bdf8",fontFamily:"monospace"}}>{roomId}</span></div>
        <input value={name} onChange={e=>setName(e.target.value)} placeholder="Your name" maxLength={12} style={{background:"rgba(255,255,255,0.07)",border:"2px solid rgba(255,255,255,0.15)",borderRadius:10,color:"#fff",fontFamily:"'Fredoka One',cursive",fontSize:18,padding:"10px 16px",outline:"none",width:220,textAlign:"center",display:"block",margin:"0 auto 20px"}} onKeyDown={e=>{if(e.key==="Enter"&&name.trim())onJoin(name.trim());}} />
        <button onClick={()=>{if(name.trim()){setLoading(true);onJoin(name.trim());}}} disabled={!name.trim()||loading} style={{width:220,padding:"14px 24px",borderRadius:14,background:name.trim()?"linear-gradient(135deg,#22c55e,#15803d)":"rgba(255,255,255,0.05)",border:"none",color:name.trim()?"#fff":"#555",cursor:name.trim()?"pointer":"default",fontFamily:"'Fredoka One',cursive",fontSize:17,boxShadow:name.trim()?"0 8px 32px rgba(34,197,94,0.4)":"none",transition:"all 0.2s",marginBottom:12}}>
          {loading?"Joining...":"🚀 Join Game"}
        </button>
        <button onClick={onCancel} style={{padding:"6px 16px",borderRadius:8,background:"transparent",border:"1px solid #374151",color:"#555",cursor:"pointer",fontFamily:"'Fredoka One',cursive",fontSize:11}}>Back</button>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// MAIN GAME COMPONENT
// ─────────────────────────────────────────────────────────────────────────────
export default function UnoGame() {
  // ── App-level state ──
  const [screen, setScreen] = useState("lobby"); // lobby | waiting | joining | game
  const [roomId, setRoomId] = useState(null);
  const [mySeat, setMySeat] = useState(0); // 0=host/bot-player, 1=friend
  const [hostName, setHostName] = useState("Host");
  const [friendJoined, setFriendJoined] = useState(false);

  // ── Game state ──
  const [game, setGame] = useState(null);
  const [selected, setSelected] = useState(null);

  // ── Refs ──
  const soundRef = useRef(null);
  const aiTimerRef = useRef(null);
  const pollRef = useRef(null);
  const prevTokenRef = useRef(-1);
  const lastSyncRef = useRef(0); // timestamp of last state we pushed
  const isSyncingRef = useRef(false);

  useEffect(() => { soundRef.current = createSoundEngine(); }, []);
  const snd = useCallback(name => { try { soundRef.current?.[name]?.(); } catch(e){} }, []);

  // ── Detect room code in URL hash on mount ────────────────────────────
  useEffect(() => {
    const hash = window.location.hash.slice(1);
    if (hash && hash.length === 6) {
      setRoomId(hash);
      setScreen("joining");
    }
  }, []);

  // ─────────────────────────────────────────────────────────────────────
  // MULTIPLAYER SYNC
  // ─────────────────────────────────────────────────────────────────────

  // Host pushes state to shared storage
  const pushState = useCallback(async (g) => {
    if (!roomId || mySeat !== 0) return;
    await saveRoom(roomId, { gameState: g, updatedAt: Date.now() });
  }, [roomId, mySeat]);

  // Friend polls for state updates
  useEffect(() => {
    if (screen !== "game" || mySeat !== 1 || !roomId) return;
    const poll = async () => {
      const room = await loadRoom(roomId);
      if (!room) return;
      if (room.updatedAt > lastSyncRef.current) {
        lastSyncRef.current = room.updatedAt;
        setGame(g => {
          // Don't overwrite if we just made a move (avoid flicker)
          if (isSyncingRef.current) return g;
          return room.gameState;
        });
      }
    };
    pollRef.current = setInterval(poll, POLL_MS);
    poll();
    return () => clearInterval(pollRef.current);
  }, [screen, mySeat, roomId]);

  // Host polls to detect if friend joined waiting room
  useEffect(() => {
    if (screen !== "waiting" || !roomId) return;
    const poll = async () => {
      const room = await loadRoom(roomId);
      if (room?.friendName) {
        setFriendJoined(true);
        clearInterval(pollRef.current);
        // Start game with friend's name
        const g = buildInitialState("friend", hostName, room.friendName);
        setGame(g);
        await saveRoom(roomId, { gameState: g, updatedAt: Date.now(), friendName: room.friendName });
        setTimeout(() => setScreen("game"), 800);
      }
    };
    pollRef.current = setInterval(poll, 1200);
    return () => clearInterval(pollRef.current);
  }, [screen, roomId, hostName]);

  // ─────────────────────────────────────────────────────────────────────
  // COUNTDOWN
  // ─────────────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!game || game.phase !== "countdown") return;
    snd("countdown");
    const t = setTimeout(async () => {
      const nextCount = game.countdown - 1;
      if (nextCount < 0) {
        const ng = { ...game, phase: "play", countdown: undefined };
        setGame(ng);
        if (mySeat === 0 && roomId) await pushState(ng);
      } else {
        const ng = { ...game, countdown: nextCount };
        snd(nextCount === 0 ? "join" : "countdown");
        setGame(ng);
        if (mySeat === 0 && roomId) await pushState(ng);
      }
    }, nextCount => nextCount < 0 ? 600 : 1000, 0);
    // We actually need a different approach:
  }, [game?.countdown, game?.phase]); // eslint-disable-line

  // Simpler countdown via a single effect:
  const countdownRunning = useRef(false);
  useEffect(() => {
    if (!game || game.phase !== "countdown") { countdownRunning.current = false; return; }
    if (countdownRunning.current) return;
    countdownRunning.current = true;

    let count = game.countdown ?? 3;
    snd("countdown");

    const tick = () => {
      count--;
      if (count < 0) {
        countdownRunning.current = false;
        setGame(g => {
          if (!g || g.phase !== "countdown") return g;
          const ng = { ...g, phase: "play", countdown: undefined };
          if (mySeat === 0 && roomId) pushState(ng);
          return ng;
        });
      } else {
        snd(count === 0 ? "join" : "countdown");
        setGame(g => g ? { ...g, countdown: count } : g);
        setTimeout(tick, 1000);
      }
    };
    setTimeout(tick, 1000);
  }, [game?.phase]); // eslint-disable-line

  // ─────────────────────────────────────────────────────────────────────
  // AI TURNS (only host runs AI)
  // ─────────────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!game) return;
    if (game.phase !== "play" && game.phase !== "watching") return;
    const pi = game.activePlayers[game.currentPlayerIndex];
    if (pi === undefined) return;

    // In friend mode: seats 0 and 1 are humans, 2-3 are bots
    // Only host (mySeat===0) runs the AI logic
    if (mySeat !== 0) return;

    const isHumanSeat = game.mode === "friend" ? (pi === 0 || pi === 1) : pi === 0;
    if (isHumanSeat && game.phase !== "watching") return;

    const delay = 900 + Math.random() * 400;
    aiTimerRef.current = setTimeout(async () => {
      setGame(g => {
        if (!g || (g.phase !== "play" && g.phase !== "watching")) return g;
        const active = g.activePlayers;
        const pi2 = active[g.currentPlayerIndex];
        if (pi2 === undefined) return g;
        const isHuman2 = g.mode === "friend" ? (pi2 === 0 || pi2 === 1) : pi2 === 0;
        if (isHuman2 && g.phase !== "watching") return g;

        const hand = g.hands[pi2];
        const top = g.discard[g.discard.length - 1];
        const card = aiChooseCard(hand, top, g.currentColor);
        let ng;
        if (!card) {
          let { deck, discard } = safeReshuffle(g.deck, g.discard);
          if (!deck.length) return g;
          const drawn = deck.pop();
          const hands = g.hands.map((h,i) => i===pi2 ? [...h,drawn] : [...h]);
          const len = active.length;
          const ni = nxt(g.currentPlayerIndex, g.direction, len);
          ng = { ...g, deck, discard, hands, currentPlayerIndex: ni, logs:[...g.logs.slice(-40),`${g.avatars[pi2]} ${g.names[pi2]} draws`], soundEvent:{type:"drawCard",ts:Date.now()}, turnToken:(g.turnToken||0)+1 };
        } else {
          const color = (card.type==="wild"||card.type==="wild4") ? aiChooseColor(hand) : null;
          ng = applyCard(g, pi2, card, color);
        }
        if (roomId) pushState(ng);
        return ng;
      });
    }, delay);
    return () => clearTimeout(aiTimerRef.current);
  }, [game?.turnToken, game?.phase, mySeat, roomId, pushState]); // eslint-disable-line

  // ─────────────────────────────────────────────────────────────────────
  // TURN SOUND
  // ─────────────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!game || (game.phase !== "play" && game.phase !== "watching")) return;
    if (game.turnToken === prevTokenRef.current) return;
    prevTokenRef.current = game.turnToken;
    const pi = game.activePlayers[game.currentPlayerIndex];
    if (pi === undefined) return;
    const isMyTurn = pi === mySeat;
    setTimeout(() => snd(isMyTurn ? "yourTurn" : "aiTurn"), 100);
  }, [game?.turnToken, game?.currentPlayerIndex, game?.activePlayers, game?.phase, mySeat, snd]);

  // ─────────────────────────────────────────────────────────────────────
  // SOUND EVENTS
  // ─────────────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!game?.soundEvent) return;
    snd(game.soundEvent.type);
  }, [game?.soundEvent, snd]);

  // ─────────────────────────────────────────────────────────────────────
  // ACTIONS
  // ─────────────────────────────────────────────────────────────────────
  const currentPI = game?.activePlayers[game?.currentPlayerIndex] ?? -1;
  const isMyTurn = currentPI === mySeat && game?.phase === "play";
  const myHand = game?.hands[mySeat] ?? [];
  const topCard = game?.discard[game.discard.length - 1];
  const playableCount = isMyTurn ? myHand.filter(c => canPlay(c, topCard, game.currentColor)).length : 0;

  const doPlay = useCallback(async (card) => {
    if (!isMyTurn || !game) return;
    if (!canPlay(card, topCard, game.currentColor)) return;
    setSelected(null);
    if (card.type === "wild" || card.type === "wild4") {
      snd("wildCard");
      setGame(g => ({ ...g, phase: "pick-color", pendingWild: card }));
    } else {
      isSyncingRef.current = true;
      const ng = applyCard({ ...game, pendingWild: null }, mySeat, card, null);
      setGame(ng);
      if (roomId) await pushState(ng);
      setTimeout(() => { isSyncingRef.current = false; }, 2000);
    }
  }, [isMyTurn, game, topCard, mySeat, roomId, pushState, snd]);

  const doPickColor = useCallback(async (color) => {
    if (!game) return;
    snd("colorPick");
    isSyncingRef.current = true;
    const ng = applyCard({ ...game, pendingWild: null }, mySeat, game.pendingWild, color);
    setGame(ng);
    if (roomId) await pushState(ng);
    setSelected(null);
    setTimeout(() => { isSyncingRef.current = false; }, 2000);
  }, [game, mySeat, roomId, pushState, snd]);

  const doDraw = useCallback(async () => {
    if (!isMyTurn || !game) return;
    snd("drawCard");
    isSyncingRef.current = true;
    const { deck, discard } = safeReshuffle(game.deck, game.discard);
    if (!deck.length) return;
    const drawn = deck.pop();
    const hands = game.hands.map((h,i) => i===mySeat ? [...h,drawn] : [...h]);
    const len = game.activePlayers.length;
    const ni = nxt(game.currentPlayerIndex, game.direction, len);
    const ng = { ...game, deck, discard, hands, currentPlayerIndex: ni, logs:[...game.logs.slice(-40),"🧑 Drew a card"], turnToken:(game.turnToken||0)+1 };
    setGame(ng);
    if (roomId) await pushState(ng);
    setTimeout(() => { isSyncingRef.current = false; }, 2000);
  }, [isMyTurn, game, mySeat, roomId, pushState, snd]);

  const handleCardClick = (card) => {
    if (!isMyTurn) return;
    if (selected?.id === card.id) { doPlay(card); return; }
    if (canPlay(card, topCard, game.currentColor)) { snd("cardSelect"); setSelected(card); }
    else setSelected(null);
  };

  // ─────────────────────────────────────────────────────────────────────
  // FLOW HANDLERS
  // ─────────────────────────────────────────────────────────────────────
  const startBots = () => {
    const g = buildInitialState("bot", "You");
    setMySeat(0);
    setRoomId(null);
    setGame(g);
    setScreen("game");
  };

  const createRoom = () => {
    const id = Math.random().toString(36).slice(2, 8).toUpperCase();
    setRoomId(id);
    setMySeat(0);
    setFriendJoined(false);
    window.history.replaceState(null, "", `#${id}`);
    // Write waiting sentinel to storage
    saveRoom(id, { waiting: true, updatedAt: Date.now() });
    setScreen("waiting");
  };

  const joinRoom = async (name) => {
    // Signal to host that friend joined
    const existing = await loadRoom(roomId);
    if (existing) {
      await saveRoom(roomId, { ...existing, friendName: name, updatedAt: Date.now() });
    }
    setMySeat(1);
    lastSyncRef.current = 0;
    // Wait for host to push actual game state
    const waitForGame = async () => {
      const room = await loadRoom(roomId);
      if (room?.gameState && room.gameState.phase) {
        lastSyncRef.current = room.updatedAt;
        setGame(room.gameState);
        snd("join");
        setScreen("game");
      } else {
        setTimeout(waitForGame, 800);
      }
    };
    waitForGame();
  };

  const restart = async () => {
    setSelected(null);
    prevTokenRef.current = -1;
    countdownRunning.current = false;
    if (game?.mode === "friend" && roomId) {
      const g = buildInitialState("friend", game.names[0], game.names[1]);
      setGame(g);
      await saveRoom(roomId, { gameState: g, updatedAt: Date.now(), friendName: game.names[1] });
    } else if (game?.mode === "bot") {
      setGame(buildInitialState("bot", "You"));
    } else {
      setScreen("lobby");
      setGame(null);
      window.history.replaceState(null, "", window.location.pathname);
    }
  };

  const backToLobby = async () => {
    if (roomId) { await deleteRoom(roomId); window.history.replaceState(null, "", window.location.pathname); }
    setScreen("lobby"); setGame(null); setRoomId(null); setMySeat(0);
  };

  const keepWatching = () => setGame(g => g ? { ...g, phase: "watching" } : g);

  // ─────────────────────────────────────────────────────────────────────
  // RENDER FLOW
  // ─────────────────────────────────────────────────────────────────────
  if (screen === "lobby") return (
    <>
      <GlobalStyles />
      <LobbyScreen onStartBots={startBots} onCreateRoom={createRoom} />
    </>
  );

  if (screen === "waiting") return (
    <>
      <GlobalStyles />
      <WaitingRoom roomId={roomId} joined={friendJoined} onCancel={backToLobby} hostName={hostName} onNameChange={setHostName} />
    </>
  );

  if (screen === "joining") return (
    <>
      <GlobalStyles />
      <JoinScreen roomId={roomId} onJoin={joinRoom} onCancel={() => { window.history.replaceState(null,"",window.location.pathname); setScreen("lobby"); setRoomId(null); }} />
    </>
  );

  if (!game) return <GlobalStyles />;

  // ─── GAME SCREEN ────────────────────────────────────────────────────
  const { names, avatars, activePlayers, finishOrder, currentColor, direction } = game;
  const isPlayerActive = activePlayers.includes(mySeat);
  const isWatching = game.phase === "watching";
  const allDone = game.phase === "all-done";
  const loserPI = allDone ? finishOrder[3] : null;
  const playerRank = finishOrder.indexOf(mySeat);

  // Other seats (everyone except me)
  const otherSeats = [0,1,2,3].filter(s => s !== mySeat);

  return (
    <div style={{minHeight:"100vh",background:"radial-gradient(ellipse at 20% 20%,#1a0a2e 0%,#0d0d1a 50%,#0a1628 100%)",display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",padding:"16px 8px",fontFamily:"'Fredoka One',cursive",position:"relative",overflow:"hidden"}}>
      <GlobalStyles />

      {/* Ambient orbs */}
      {["#ef4444","#3b82f6","#22c55e","#eab308"].map((c,i)=>(
        <div key={i} style={{position:"fixed",top:`${[10,70,20,80][i]}%`,left:`${[5,85,75,15][i]}%`,width:260,height:260,borderRadius:"50%",background:`radial-gradient(circle,${c}12 0%,transparent 70%)`,pointerEvents:"none",zIndex:0,animation:`float ${4+i}s ease-in-out infinite`,animationDelay:`${i*0.8}s`}}/>
      ))}

      <div style={{position:"relative",zIndex:1,width:"100%",maxWidth:700}}>
        {/* Header */}
        <div style={{textAlign:"center",marginBottom:8}}>
          <div style={{fontSize:26,letterSpacing:3,color:"#fff",textShadow:"0 0 40px rgba(255,255,255,0.2)"}}>🃏 UNO</div>
          <div style={{fontSize:8,color:"#374151",fontFamily:"'Nunito',sans-serif",letterSpacing:2}}>
            {game.mode==="friend"?"👥 MULTIPLAYER":"🤖 VS BOTS"} · ELIMINATION · LAST ONE LOSES
          </div>
          {game.mode==="friend"&&mySeat===1&&<div style={{fontSize:8,color:"#38bdf8",fontFamily:"monospace",marginTop:2}}>You are: {names[1]} 🎮</div>}
        </div>

        {/* Standings */}
        <StandingsBar finishOrder={finishOrder} names={names} avatars={avatars} />

        {/* Other players */}
        <div style={{display:"flex",gap:8,marginBottom:10}}>
          {otherSeats.map(seat => {
            const isActive = activePlayers.includes(seat);
            const isCurrent = isActive && currentPI === seat && (game.phase==="play"||isWatching);
            const rank = finishOrder.indexOf(seat);
            const isLoser = allDone && rank === 3;
            const isDone = !isActive;
            return (
              <div key={seat} style={{flex:1,background:isLoser?"rgba(239,68,68,0.1)":isDone?"rgba(34,197,94,0.05)":"rgba(255,255,255,0.04)",border:isCurrent?`2px solid ${COLOR_HEX[currentColor]}`:isLoser?"2px solid #ef444455":isDone?"2px solid #22c55e25":"2px solid rgba(255,255,255,0.07)",borderRadius:14,padding:"8px 10px",boxShadow:isCurrent?`0 0 18px ${COLOR_HEX[currentColor]}50`:"none",transition:"all 0.3s",opacity:isDone&&!isLoser?0.5:1}}>
                <div style={{display:"flex",alignItems:"center",gap:5,marginBottom:4}}>
                  <div style={{position:"relative"}}>
                    <span style={{fontSize:18}}>{avatars[seat]}</span>
                    {isDone&&!isLoser&&<span style={{position:"absolute",top:-3,right:-3,fontSize:9}}>✓</span>}
                    {isLoser&&<span style={{position:"absolute",top:-3,right:-3,fontSize:9,animation:"fire 1s infinite"}}>💀</span>}
                  </div>
                  <div style={{flex:1}}>
                    <div style={{fontSize:10,color:isCurrent?"#fff":isDone?"#3a3a3a":"#777",lineHeight:1.2}}>
                      {names[seat]}{game.mode==="friend"&&(seat===0||seat===1)?seat===mySeat?" (you)":"":""} 
                    </div>
                    <div style={{fontSize:8,color:"#374151",fontFamily:"'Nunito',sans-serif"}}>{isDone?(isLoser?"💀 LOSER":RANK_LABELS[rank]):`${game.hands[seat].length} cards`}</div>
                  </div>
                  {isActive&&game.hands[seat].length===1&&<div style={{fontSize:7,color:"#ef4444",fontFamily:"monospace",fontWeight:900,animation:"float 0.8s ease-in-out infinite"}}>UNO!</div>}
                  {isCurrent&&<div style={{fontSize:7,color:COLOR_HEX[currentColor],animation:"pulse-glow 1s infinite"}}>▶</div>}
                </div>
                {isActive?(
                  <div style={{display:"flex",flexWrap:"wrap",gap:2}}>
                    {game.hands[seat].slice(0,9).map((c,idx)=><UnoCard key={idx} card={c} faceDown small/>)}
                    {game.hands[seat].length>9&&<span style={{fontSize:7,color:"#4a5568",alignSelf:"center"}}>+{game.hands[seat].length-9}</span>}
                  </div>
                ):<div style={{fontSize:8,textAlign:"center",color:isLoser?"#ef4444":"#22c55e",fontFamily:"monospace",marginTop:3}}>{isLoser?"☠️ LOSER":"🏅 DONE"}</div>}
              </div>
            );
          })}
        </div>

        {/* Table */}
        <div style={{display:"flex",alignItems:"center",justifyContent:"center",gap:24,background:"rgba(0,0,0,0.4)",borderRadius:20,padding:"12px 24px",border:"1px solid rgba(255,255,255,0.05)",marginBottom:10}}>
          <div style={{display:"flex",flexDirection:"column",alignItems:"center",gap:4}}>
            <div style={{position:"relative",cursor:isMyTurn?"pointer":"default"}} onClick={isMyTurn?doDraw:undefined}>
              <div style={{position:"absolute",top:3,left:3}}><UnoCard card={{}} faceDown/></div>
              <UnoCard card={{}} faceDown glow={isMyTurn&&playableCount===0}/>
            </div>
            <div style={{fontSize:8,color:"#374151",fontFamily:"'Nunito',sans-serif"}}>{game.deck.length} left</div>
            {isMyTurn&&playableCount===0&&<div style={{fontSize:7,color:"#ef4444",fontFamily:"monospace",animation:"float 1s infinite"}}>DRAW</div>}
          </div>
          <div style={{textAlign:"center"}}>
            <div style={{fontSize:18,marginBottom:2}}>⚔️</div>
            <div style={{fontSize:9,color:"#38bdf8",fontFamily:"'Nunito',sans-serif"}}>{activePlayers.length} left</div>
          </div>
          <div style={{display:"flex",flexDirection:"column",alignItems:"center",gap:5}}>
            <div style={{width:10,height:10,borderRadius:"50%",background:COLOR_HEX[currentColor],boxShadow:`0 0 12px ${COLOR_HEX[currentColor]}`,border:"2px solid rgba(255,255,255,0.3)"}}/>
            {topCard && <UnoCard card={topCard} glow/>}
            <div style={{fontSize:7,color:"#374151",fontFamily:"'Nunito',sans-serif"}}>{direction===1?"→ cw":"← ccw"}</div>
          </div>
        </div>

        {/* Log */}
        <div style={{marginBottom:10}}><GameLog logs={game.logs}/></div>

        {/* My hand */}
        {(isPlayerActive||isWatching)&&(
          <div style={{background:"rgba(0,0,0,0.4)",borderRadius:20,padding:"12px 12px",border:isMyTurn?`2px solid ${COLOR_HEX[currentColor]}`:"2px solid rgba(255,255,255,0.06)",boxShadow:isMyTurn?`0 0 24px ${COLOR_HEX[currentColor]}40`:"none",transition:"all 0.3s",opacity:isWatching?0.45:1}}>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:8}}>
              <div style={{display:"flex",alignItems:"center",gap:8}}>
                <span style={{fontSize:18}}>{avatars[mySeat]}</span>
                <div>
                  <div style={{fontSize:12,color:"#fff"}}>{isWatching?`${names[mySeat]} — ${RANK_LABELS[playerRank]}`:`${names[mySeat]} (You)`}</div>
                  <div style={{fontSize:8,color:"#374151",fontFamily:"'Nunito',sans-serif"}}>{isWatching?"👀 Watching...":`${myHand.length} cards · ${playableCount} playable`}</div>
                </div>
                {isPlayerActive&&myHand.length===1&&<div style={{fontSize:12,color:"#ef4444",fontWeight:900,animation:"float 0.8s ease-in-out infinite"}}>UNO!</div>}
              </div>
              <div style={{fontSize:9,color:isMyTurn?COLOR_HEX[currentColor]:"#2d3748",fontFamily:"'Nunito',sans-serif",transition:"color 0.3s"}}>
                {isWatching?"👀":isMyTurn?"YOUR TURN ✨":`${names[currentPI] ?? "..."}'s turn`}
              </div>
            </div>
            {isPlayerActive&&(
              <div style={{display:"flex",gap:5,overflowX:"auto",paddingBottom:8,paddingTop:14,scrollbarWidth:"none",minHeight:116,alignItems:"flex-end"}}>
                {myHand.map(card=>{
                  const playable=isMyTurn&&canPlay(card,topCard,currentColor);
                  return(
                    <div key={card.id} style={{position:"relative"}}>
                      {playable&&selected?.id!==card.id&&<div style={{position:"absolute",top:-6,left:"50%",transform:"translateX(-50%)",width:6,height:6,borderRadius:"50%",background:COLOR_HEX[card.color]||"#fff",boxShadow:`0 0 8px ${COLOR_HEX[card.color]||"#fff"}`,zIndex:2}}/>}
                      <UnoCard card={card} selected={selected?.id===card.id} disabled={!isMyTurn} onClick={()=>handleCardClick(card)}/>
                    </div>
                  );
                })}
              </div>
            )}
            {selected&&isPlayerActive&&(
              <div style={{marginTop:8,display:"flex",gap:8,justifyContent:"center"}}>
                <button onClick={()=>doPlay(selected)} style={{padding:"8px 20px",borderRadius:10,background:COLOR_HEX[selected.color]||"#a855f7",border:"none",color:"#fff",cursor:"pointer",fontFamily:"'Fredoka One',cursive",fontSize:14,boxShadow:`0 0 20px ${COLOR_HEX[selected.color]||"#a855f7"}80`}}>Play Card ▶</button>
                <button onClick={()=>setSelected(null)} style={{padding:"8px 14px",borderRadius:10,background:"rgba(255,255,255,0.08)",border:"1px solid rgba(255,255,255,0.15)",color:"#777",cursor:"pointer",fontFamily:"'Fredoka One',cursive",fontSize:12}}>Cancel</button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* COLOR PICKER */}
      {game.phase==="pick-color"&&<ColorPicker onPick={doPickColor}/>}

      {/* COUNTDOWN */}
      {game.phase==="countdown"&&<CountdownOverlay count={game.countdown??3}/>}

      {/* PLAYER WON MODAL */}
      {game.phase==="player-won-modal"&&(
        <div style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.9)",display:"flex",alignItems:"center",justifyContent:"center",zIndex:200,backdropFilter:"blur(12px)"}}>
          <div style={{background:"linear-gradient(135deg,#0a1f0a 0%,#0f2e0f 100%)",border:"2px solid #22c55e40",borderRadius:28,padding:"40px 48px",textAlign:"center",maxWidth:420,position:"relative",overflow:"hidden",boxShadow:"0 32px 100px rgba(0,0,0,0.95)",animation:"slide-up 0.45s cubic-bezier(.34,1.56,.64,1)"}}>
            {[...Array(6)].map((_,i)=><div key={i} style={{position:"absolute",top:`${5+Math.random()*20}%`,left:`${5+i*16}%`,width:8,height:8,borderRadius:"50%",background:["#ef4444","#22c55e","#3b82f6","#eab308"][i%4],animation:`confetti-fall ${1.2+Math.random()*0.5}s ease-in forwards`,animationDelay:`${i*0.1}s`,pointerEvents:"none"}}/>)}
            <div style={{fontSize:64,marginBottom:10,animation:"pop-in 0.5s cubic-bezier(.34,1.56,.64,1)"}}>🏆</div>
            <div style={{fontSize:24,color:"#22c55e",marginBottom:6,textShadow:"0 0 30px rgba(34,197,94,0.5)"}}>You're Out First!</div>
            <div style={{fontSize:12,color:"#4a5568",fontFamily:"'Nunito',sans-serif",marginBottom:6}}>🥇 Finished first — you're safe!</div>
            <div style={{background:"rgba(0,0,0,0.35)",border:"1px solid #1a2e1a",borderRadius:12,padding:"12px 16px",marginBottom:26,fontSize:12,color:"#555",fontFamily:"'Nunito',sans-serif",lineHeight:1.6}}>
              <strong style={{color:"#e2e8f0"}}>{game.activePlayers.length} players</strong> still fighting.<br/>One will be the <span style={{color:"#ef4444",fontWeight:900}}>💀 LOSER.</span>
            </div>
            <div style={{display:"flex",gap:12,justifyContent:"center"}}>
              <button onClick={restart} style={{padding:"11px 22px",borderRadius:14,background:"linear-gradient(135deg,#22c55e,#16a34a)",border:"none",color:"#fff",cursor:"pointer",fontFamily:"'Fredoka One',cursive",fontSize:14,boxShadow:"0 8px 32px rgba(34,197,94,0.4)"}}>🔄 Play Again</button>
              <button onClick={keepWatching} style={{padding:"11px 22px",borderRadius:14,background:"rgba(255,255,255,0.07)",border:"2px solid rgba(255,255,255,0.15)",color:"#ccc",cursor:"pointer",fontFamily:"'Fredoka One',cursive",fontSize:14}}>👀 Keep Watching</button>
            </div>
          </div>
        </div>
      )}

      {/* ALL DONE */}
      {allDone&&(
        <div style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.93)",display:"flex",alignItems:"center",justifyContent:"center",zIndex:200,backdropFilter:"blur(14px)"}}>
          <div style={{background:loserPI===mySeat?"linear-gradient(135deg,#1f0505 0%,#2e0a0a 100%)":"linear-gradient(135deg,#05101f 0%,#0a1e2e 100%)",border:`2px solid ${loserPI===mySeat?"#ef444445":"#22c55e35"}`,borderRadius:28,padding:"40px 48px",textAlign:"center",maxWidth:440,boxShadow:"0 32px 100px rgba(0,0,0,0.97)",animation:"slide-up 0.5s cubic-bezier(.34,1.56,.64,1)"}}>
            <div style={{fontSize:64,marginBottom:10,animation:loserPI===mySeat?"shake 0.6s ease-in-out":"pop-in 0.6s cubic-bezier(.34,1.56,.64,1)"}}>{loserPI===mySeat?"😭":"🏅"}</div>
            <div style={{fontSize:9,color:"#374151",fontFamily:"monospace",letterSpacing:3,marginBottom:6}}>FINAL STANDINGS</div>
            <div style={{fontSize:loserPI===mySeat?24:26,color:loserPI===mySeat?"#ef4444":"#22c55e",marginBottom:8,animation:loserPI===mySeat?"fire 1.2s infinite":"none",textShadow:loserPI===mySeat?"0 0 30px rgba(239,68,68,0.6)":"0 0 30px rgba(34,197,94,0.5)"}}>
              {loserPI===mySeat?"You're the Loser! 💀":"You Survived! 🎉"}
            </div>
            <div style={{display:"flex",gap:6,margin:"16px 0",justifyContent:"center"}}>
              {finishOrder.map((pi,rank)=>(
                <div key={pi} style={{flex:1,padding:"10px 4px",borderRadius:12,textAlign:"center",background:rank===3?"rgba(239,68,68,0.18)":rank===0?"rgba(234,179,8,0.12)":"rgba(255,255,255,0.05)",border:rank===3?"1px solid #ef444455":rank===0?"1px solid #eab30840":"1px solid rgba(255,255,255,0.07)",transform:rank===0?"scale(1.05)":"scale(1)"}}>
                  <div style={{fontSize:22}}>{avatars[pi]}</div>
                  <div style={{fontSize:8,color:RANK_COLORS[rank],fontFamily:"'Fredoka One',cursive",marginTop:3}}>{RANK_LABELS[rank]}</div>
                  <div style={{fontSize:7,color:"#374151",fontFamily:"monospace",marginTop:2}}>{names[pi]}</div>
                </div>
              ))}
            </div>
            <div style={{fontSize:11,color:"#374151",fontFamily:"'Nunito',sans-serif",marginBottom:24,lineHeight:1.6}}>
              {loserPI===mySeat?`${names[finishOrder[0]]} escaped first. You held the bag.`:`${names[loserPI]} couldn't get rid of their cards. You finished ${RANK_LABELS[playerRank]}.`}
            </div>
            <div style={{display:"flex",gap:10,justifyContent:"center"}}>
              <button onClick={restart} style={{padding:"12px 32px",borderRadius:14,background:"linear-gradient(135deg,#ef4444,#3b82f6)",border:"none",color:"#fff",cursor:"pointer",fontFamily:"'Fredoka One',cursive",fontSize:16,boxShadow:"0 8px 32px rgba(0,0,0,0.5)"}}>🔄 Play Again</button>
              <button onClick={backToLobby} style={{padding:"12px 20px",borderRadius:14,background:"rgba(255,255,255,0.06)",border:"1px solid rgba(255,255,255,0.12)",color:"#888",cursor:"pointer",fontFamily:"'Fredoka One',cursive",fontSize:13}}>🏠 Lobby</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// GLOBAL STYLES
// ─────────────────────────────────────────────────────────────────────────────
function GlobalStyles() {
  return (
    <style>{`
      @import url('https://fonts.googleapis.com/css2?family=Fredoka+One&family=Nunito:wght@400;600;700&display=swap');
      ::-webkit-scrollbar { display:none; }
      * { box-sizing:border-box; }
      @keyframes float { 0%,100%{transform:translateY(0)} 50%{transform:translateY(-6px)} }
      @keyframes pulse-glow { 0%,100%{opacity:1} 50%{opacity:0.35} }
      @keyframes slide-up { from{opacity:0;transform:translateY(28px) scale(0.95)} to{opacity:1;transform:translateY(0) scale(1)} }
      @keyframes pop-in { 0%{transform:scale(0.4);opacity:0} 70%{transform:scale(1.12)} 100%{transform:scale(1);opacity:1} }
      @keyframes fire { 0%,100%{text-shadow:0 0 12px #ef4444,0 0 30px #ef4444} 50%{text-shadow:0 0 24px #f97316,0 0 60px #f97316} }
      @keyframes shake { 0%,100%{transform:translateX(0)} 20%,60%{transform:translateX(-8px)} 40%,80%{transform:translateX(8px)} }
      @keyframes confetti-fall { from{transform:translateY(-10px) rotate(0deg);opacity:1} to{transform:translateY(80px) rotate(720deg);opacity:0} }
      @keyframes countdown-pop { 0%{transform:scale(0.3) rotate(-10deg);opacity:0} 60%{transform:scale(1.15) rotate(3deg);opacity:1} 100%{transform:scale(1) rotate(0deg);opacity:1} }
      @keyframes spin { to{transform:rotate(360deg)} }
    `}</style>
  );
}