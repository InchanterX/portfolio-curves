"use strict";
async function openReport() {
let data = JSON.parse(document.getElementById("data").textContent);
if (typeof data === "string") {
  const bytes = Uint8Array.from(atob(data), c=>c.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  data = await new Response(stream).json();
}
// Графики используют те же значения, что и таблицы и экспорт.
const colors = ["#168bd4", "#ea8544", "#13a89c"];
const numberLabel = new Intl.NumberFormat("ru-RU", {maximumFractionDigits: 4});
const shortDate = day => day.slice(8) + "." + day.slice(5,7);
const compact = n => Math.abs(n)>=1e6 ? fmt.format(n/1e6)+" млн" :
  Math.abs(n)>=1000 ? fmt.format(n/1000)+" тыс." : fmt.format(n);

function plot(series, xLabel, unit, marks=[], ticks=null, yLabel=compact) {
  const values = series.flatMap(s=>s.points);
  if (!values.length) return "";
  const bounds = i => [Math.min(...values.map(p=>p[i])), Math.max(...values.map(p=>p[i]))];
  const [lo, hi] = bounds(0), [min, max] = bounds(1);
  const pad = (max-min || Math.abs(max) || 1)*.09;
  const x = t=>95 + 465*(t-lo)/(hi-lo||1);
  const y = v=>201 - 180*(v-min+pad)/(max-min+2*pad);
  const scale = Array.from({length:5}, (_,i)=>i/4);
  const axes = scale.map(k=>{
    const v = min-pad + k*(max-min+2*pad);
    return `<path d="M95 ${y(v)} H560" stroke="#dce6eb"/>
      <text x="86" y="${y(v)+4}" text-anchor="end">${esc(yLabel(v))}</text>`;
  }).join("") + (ticks || scale.map(k=>lo+k*(hi-lo))).map(t=>
    `<text x="${x(t)}" y="227" text-anchor="middle">${esc(xLabel(t))}</text>`).join("");
  const curves = series.map(({points,name,dashed},i)=>{
    const color = colors[i];
    return `<polyline points="${points.map(([t,v])=>x(t)+","+y(v)).join(" ")}" fill="none"
      stroke="${color}" stroke-width="2.8" stroke-linejoin="round" ${dashed?'stroke-dasharray="6 5"':""}/>`+
      points.map(([t,v,label])=>`<circle cx="${x(t)}" cy="${y(v)}" r="3.6" fill="${color}" stroke="white">
        <title>${esc(name)} · ${esc(label ?? xLabel(t))} · ${numberLabel.format(v)} ${esc(unit)}</title></circle>`).join("");
  }).join("");
  const guides = marks.map(([t,name],i)=>`<line x1="${x(t)}" x2="${x(t)}" y1="18" y2="201" stroke="${colors[i]}" stroke-dasharray="3 4"/>
    <text x="${x(t)}" y="${i===1 && Math.abs(x(t)-x(marks[0][0]))<16 ? 31 : 14}" text-anchor="middle" fill="${colors[i]}" font-weight="700">${esc(name)}</text>`).join("");
  return `<div class="legend">${series.map((s,i)=>`<span style="color:${colors[i]}">● ${esc(s.name)}</span>`).join("")}</div>
    <svg viewBox="0 0 599 242" class="plot" role="img" aria-label="${esc(series.map(s=>s.name).join(", ")+", "+unit)}">${axes}${guides}${curves}</svg>`;
}

function pathCharts(c) {
  if(!data.manifest.curve_history) return "";
  const at = day=>Date.parse(day)/86400000;
  const timeline = data.dates.map(day=>[at(day), data.scenarios[day].portfolio?.values[0][0] ?? 0,day]);
  const nodes = [c.date_a,c.date_b].map((day,i)=>{
    const curve = data.snapshots[day].curve;
    return {name:(i?"B · ":"A · ")+shortDate(day)+" · ID "+curve.curve_id,
      points:curve.tenors.map((term,j)=>[Math.log10(term),curve.rates[j]*100,numberLabel.format(term)+" г."])};
  });
  const a = data.snapshots[c.date_a].curve, b=data.snapshots[c.date_b].curve;
  const moves = a.rates.map((r,i)=>(b.rates[i]-r)*10000);
  const largest = moves.reduce((best,v,i)=>Math.abs(v)>Math.abs(moves[best])?i:best,0);
  return `<div class="grid split"><div class="panel"><h2>Стоимость портфеля, ₽</h2>
    ${plot([{name:"PV на каждую дату",points:timeline}],v=>shortDate(new Date(Math.round(v)*86400000).toISOString().slice(0,10)),"₽",
      [[at(c.date_a),"A"],[at(c.date_b),"B"]], [0,.25,.5,.75,1].map(f=>timeline[Math.round(f*(timeline.length-1))][0]).filter((v,i,a)=>a.indexOf(v)===i))}
    <small>Учитываются выдачи и погашения. Выберите точку, чтобы изменить дату B.</small>
    </div><div class="panel"><h2>Кривые доходности, % годовых</h2>
    ${plot(nodes,v=>numberLabel.format(10**v)+" г.","%",[],[.003,.04,.5,5,25].filter(t=>t>=a.tenors[0]&&t<=a.tenors.at(-1)).map(t=>Math.log10(t)))}
    <small>Срок в годах по логарифмической шкале. ${Math.abs(moves[largest])<1e-8?"Ставки совпадают.":"Максимальный сдвиг по модулю на сроке "+numberLabel.format(a.tenors[largest])+" г. составляет "+fmt.format(moves[largest])+" б.п."}</small>
    </div></div><details class="panel"><summary>Узлы кривых и сдвиги · ${a.tenors.length} сроков</summary>
    ${table(["Срок, годы","A, %","B, %","Сдвиг, б.п."],moves.map((v,i)=>row([cell(numberLabel.format(a.tenors[i]),"num"),
      cell(numberLabel.format(a.rates[i]*100),"num"),cell(numberLabel.format(b.rates[i]*100),"num"),cell(numberLabel.format(v),"num")])),true)}</details>`;
}

function describeChange(c) {
  if(c.delta==null) return c.explanation;
  const main=c.ranking.filter(r=>Math.abs(r.amount)>=.005);
  if(!main.length) return "Вклады меньше копейки. Остаток "+signed(c.components.residual)+".";
  const first=main[0];
  const rest=main.filter(v=>v.amount*first.amount<0);
  const counter=rest.length ? " В обратную сторону повлияли "+rest.map(r=>data.components[r.factor].toLowerCase()+" ("+signed(r.amount)+")").join(", ")+".":"";
  return "За выбранный период PV "+(Math.abs(c.delta)<.005?"не изменился в пределах копейки":
    (c.delta<0?"снизился":"вырос")+" на "+money(Math.abs(c.delta)))+". Самый большой по модулю вклад — «"+
    data.components[first.factor]+"» ("+signed(first.amount)+")."+counter+" Остаток "+signed(c.components.residual)+".";
}

function matrix(grid, levels, market, contract, base) {
  if(levels.length<2) return "";
  const diff=(m,k)=>grid[m][k]-base;
  const span=Math.max(.01,...data.levels.flatMap(m=>levels.map(k=>Math.abs(diff(m,k)))));
  return `<div class="panel"><h2>Карта сценариев · изменение PV, ₽</h2>
    <p class="muted">По строкам меняется кривая, по столбцам — ставка договора. Нажмите на ячейку, чтобы применить оба сдвига.</p>
    ${table(["Кривая ↓ / Договор →", ...levels.map(k=>shiftLabel(k)+" б.п.")], data.levels.map(m=>row([
      cell(shiftLabel(m)+" б.п."), ...levels.map(k=>{
        const v=diff(m,k);
        return {css:"heat",html:`<button data-m="${m}" data-k="${k}" aria-pressed="${m===market&&k===contract}"
          aria-label="Кривая ${m}, договор ${k}, изменение ${signed(v)}"
          style="background:rgba(${v<0?"206,86,62":"12,157,129"},${.035+.31*Math.abs(v)/span})">${signed(v)}</button>`};
      })])))}</div>`;
}

function responseCharts(points, active) {
  const [x0,y0]=points[0], [xn,yn]=points.at(-1);
  const straight=points.map(([x])=>[x,y0+(yn-y0)*(x-x0)/(xn-x0||1)]);
  const error=points.map(([x,v],i)=>[x,v-straight[i][1]]);
  const ticks=points.map(p=>p[0]);
  // Одна шкала на ось. Для малых отклонений оставляем значащие цифры.
  function axis(rows) {
    const peak=Math.max(...rows.map(p=>Math.abs(p[1])));
    const format=new Intl.NumberFormat("ru-RU",{maximumSignificantDigits:4});
    return v=>peak<1e-10 ? fmt.format(v) : format.format(v);
  }
  return {
    response: plot([{name:"Отклик",points},{name:"Прямая",points:straight,dashed:true}],shiftLabel,unitLabel(),[[active,""]],ticks,axis(points)),
    error: plot([{name:"Отклонение",points:error}],shiftLabel,unitLabel(),[[active,""]],ticks,axis(error)),
    peak: Math.max(...error.map(p=>Math.abs(p[1])))
  };
}

function bucketBars(c) {
  if(!c.node_effects) return "";
  const terms=data.snapshots[c.date_a].curve.tenors;
  const items=c.node_effects.map((v,i)=>[terms[i],v]).sort((a,b)=>Math.abs(b[1])-Math.abs(a[1]));
  const max=Math.max(.01,Math.abs(items[0][1]));
  const bars=items.map(([t,v])=>`<div class="bar-row"><span>${numberLabel.format(t)} г.</span>
    <div class="track"><b class="${signClass(v)}" style="${v<0?"right":"left"}:50%;width:${50*Math.abs(v)/max}%"></b></div>
    <strong class="${signClass(v)}">${signed(v)}</strong></div>`);
  return `<div class="panel"><h2>Какие сроки изменили PV</h2>
    <p>Общий вклад кривой <strong>${signed(c.components.curve)}</strong>. Каждый платёж распределён между соседними узлами с весами интерполяции DF.</p>
    ${bars.slice(0,4).join("")}${bars.length>4?`<details><summary>Остальные сроки</summary>${bars.slice(4).join("")}</details>`:""}
    <small>Эти суммы уже учтены в строке «Обновление кривой».</small></div>`;
}

function answerPanel(c) {
  const assistant=document.querySelector('meta[name="local-assistant"]');
  const local=!!assistant;
  const facts=[];
  const add=(id,text,source)=>facts.push({id,text,source});
  add("summary",describeChange(c),"comparison · "+c.date_a+" → "+c.date_b);
  const descriptions={
    payments:"Выплаты, срок которых прошёл, выбывают из будущего графика",
    time:"У оставшихся платежей стал короче срок дисконтирования при прежней кривой",
    curve:"Здесь меняются только коэффициенты дисконтирования оставшихся платежей",
    new:"Вклад сделок, появившихся в составе выбранного портфеля",
    exited:"Вклад выбывших сделок в выбранном направлении сравнения",
    flows:"Здесь сравниваются будущие суммы и даты платежей при одной кривой"
  };
  if(c.delta!=null) for(const [key,desc] of Object.entries(descriptions)){
    add(key,desc+". Вклад в изменение PV составляет "+signed(c.components[key])+".","comparison.components."+key);
  }
  const main=c.deals.find(r=>r.contribution!=null);
  if(main) add("deal","Наибольшее изменение по модулю у сделки "+main.deal_id+" ("+signed(main.contribution)+").","comparison.deals · "+main.deal_id);
  const h=data.history, top=h.importance?.find(r=>r.mean>0);
  add("history",top?"На проверочных датах сильнее всего выросла средняя абсолютная ошибка после перестановки признака «"+
    data.features[top.feature]+"» (+"+money(top.mean)+"). Это связь в модели, причинность не установлена.":
    h.reason || "Положительный рост ошибки не выявлен.","history.importance");
  add("balance",`PV: ${money(c.pv_a)} → ${money(c.pv_b)}. Изменение ${signed(c.delta)}. Остаток ${signed(c.components.residual)}. ${c.complete?"Полное покрытие":"Только оценённая часть"}.`,"comparison · "+c.date_a+" → "+c.date_b);
  if(assistant?.dataset.explain){
    compareAssistant(c,facts);
    return;
  }
  const {day,scope,id}=selectedScenario();
  if(scope){
    const m=+byId("market").value,k=+byId("contract").value,g=scope.values;
    const a=g[m][0]-g[0][0],b=g[0][k]-g[0][0],d=g[m][k]-g[0][0];
    add("scenario",day+" · "+(id||"весь портфель")+". При сдвигах кривой и договора на "+m+" и "+k+
        " б.п. изменение составляет "+signed(d)+". По отдельности эффекты равны "+signed(a)+" и "+signed(b)+
        ". Взаимодействие "+signed(d-a-b)+" уже входит в итог.","scenarios · "+day+" · "+(id||"portfolio"));
    const left=g[-100][k]-g[0][k],right=g[100][k]-g[0][k];
    add("shape",(id||"Весь портфель")+". При фиксированном сдвиге договора "+k+" б.п. изменения PV для −100 и +100 б.п. по кривой составили "+
      signed(left)+" и "+signed(right)+". "+(Math.abs(left+right)>.01?"Отклик нелинейный. Отклонение от симметрии "+signed(left+right)+".":
      "На этих двух шагах асимметрия в пределах копейки."),"scenarios · "+day+" · "+(id||"portfolio"));
  }

  const panel=byId("answers");
  const prompts=[["summary","Почему изменился PV?"],["curve","Как повлияла кривая?"],["deal","Какая сделка главная?"],["shape","Есть ли нелинейность?"],["scenario","Как связаны сдвиги?"],["history","Что важно на истории?"]];
  panel.innerHTML=`<summary>Разобрать результат · ${local?esc(assistant.dataset.label||"локальная модель"):"готовые объяснения"}</summary>
    <div class="actions">${prompts.filter(([key])=>facts.some(f=>f.id===key)).map(([key,title])=>
      `<button data-question="${key}">${title}</button>`).join("")}</div>
    ${local?'<form class="actions"><input aria-label="Вопрос" placeholder="Задайте вопрос о расчёте" maxlength="500" required><button>Спросить</button></form>':""}
    <div aria-live="polite" class="answer"></div>`;
  const result=panel.querySelector(".answer");
  function show(keys){
    const chosen=keys.map(key=>facts.find(f=>f.id===key)).filter(Boolean);
    result.innerHTML=chosen.map(f=>`<p>${esc(f.text)} <small>[${esc(f.source)}]</small></p>`).join("")||
      "В расчёте недостаточно данных для такого ответа.";
    if(!c.complete) result.innerHTML+=warn("Сравнение охватывает только оценённую часть.");
  }
  panel.querySelectorAll("[data-question]").forEach(el=>el.onclick=()=>show([el.dataset.question]));
  let pending=false;
  if(local) panel.querySelector("form").onsubmit=async event=>{
    event.preventDefault();
    if(pending) return;
    pending=true;
    const form=event.currentTarget,button=form.querySelector("button");
    button.disabled=true;
    result.textContent="Выбираю подтверждённые факты…";
    try{
      const response=await fetch("/ask",{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({question:panel.querySelector("input").value,facts}),signal:AbortSignal.timeout(55000)});
      if(!response.ok) throw Error();
      const ids=await response.json();
      if(!Array.isArray(ids)||ids.some(id=>!facts.some(f=>f.id===id))) throw Error();
      show(ids);
    }catch{show(["summary"]);result.prepend("Модель недоступна или её ответ отклонён. Показан расчёт. ");}
    finally{pending=false;button.disabled=false;}
  };
}

// Вопросы и ответы остаются в памяти вкладки до смены контекста.
const conversations=new Map();
const canExplain=()=>!!document.querySelector('meta[data-explain="true"]');
const fact=(id,text,source)=>({id,text,source});
function metadata(){
  const m=data.manifest;
  return [
    fact("sample",`Тип данных: ${m.dataset_kind||m.source}. Валюта ${m.currency}.`,"manifest"),
    fact("pv","PV — текущая стоимость будущих платежей. Это не оценка экономического капитала. Прошедшие платежи в будущий график не входят.","Методика · manifest.convention"),
    fact("discount","При неизменных положительных будущих поступлениях рост рыночной ставки снижает коэффициент дисконтирования и PV. Чем длиннее срок, тем больше относительная чувствительность отдельного платежа к параллельному сдвигу. 100 б.п. = 1 процентный пункт.","Методика · дисконтирование, "+(m.convention?.compounding||"по условиям расчёта"))
  ];
}
function terms(day,id){
  const d=data.snapshots[day].deals[id];
  if(!d) return [];
  const ref=`snapshots.${day}.deals.${id}`;
  const rows=[fact("terms_"+day,`${day} · ${id}. Долг ${money(d.outstanding)}, ставка ${fmt.format(d.annual_rate*100)}%, погашение ${d.maturity}, ${paymentTypes[d.payment_type]||d.payment_type}.`,ref)];
  const totals=new Map();
  for(const f of d.flows) totals.set(f.flow_type,(totals.get(f.flow_type)||0)+f.amount);
  if(totals.size) rows.push(fact("flows_"+day,`${id} · будущие суммы без дисконтирования на ${day}. `+[...totals].map(([k,v])=>(flows[k]||k)+" "+money(v)).join(", "),ref+".flows"));
  return rows;
}
function scenarioAssistant(r){
  if(!canExplain()) return;
  const {day,id,market,contract,v00,v10,v01,v11,marketEffect,contractEffect,interaction,points}=r;
  const ref=`scenarios.${day}.${id||"portfolio"}`;
  const label=`${id||"Весь портфель"} · ${day} · кривая ${market} б.п. · договор ${contract} б.п.`;
  const facts=[
    fact("scenario",`${label}. Базовый PV ${money(v00)}, итог ${money(v11)}, изменение ${signed(v11-v00)}. ${r.scenarioNote}`,ref),
    fact("curve",`Только сдвиг кривой: PV ${money(v10)}, вклад ${signed(marketEffect)}. Платежи фиксированы.`,ref+".market_effect"),
    fact("scope",r.coverage+" "+(r.dataset.coverage_complete?"":"Покрытие неполное."),ref+".coverage"),
    fact("shape",`${responseMode==="contract"?"Ставка договора":"Рыночная кривая"} при фиксации другого фактора на выбранном уровне. ${r.shape} Сдвиг (б.п.) и изменение PV относительно нулевого сдвига этого фактора: `+points.map(([x,y])=>x+" → "+signed(y)).join(", "),ref+".response_points")
  ];
  if(r.levels.length>1) facts.push(
    fact("contract",`Только изменение ставки договора: PV ${money(v01)}, вклад ${signed(contractEffect)}. ${r.replayNote}`,ref+".contract_effect"),
    fact("interaction",`Совместный эффект сверх суммы отдельных: ${signed(interaction)}. Это разница между эффектом изменения ставки договора при сдвинутой и исходной кривой. Уже включён в итог. Остаток ${signed(v11-v00-marketEffect-contractEffect-interaction)}.`,ref+".interaction"));
  if(id) facts.push(...terms(day,id));
  askBox("scenario-ask",label,facts,["Почему так изменился PV?","Как читать график?",...(r.levels.length>1?["Как связаны сдвиги?"]:[])]);
}
function compareAssistant(c,base){
  const rows=c.deals;
  const d=rows.find(x=>x.deal_id===selectedDeal);
  const title=`${c.date_a} → ${c.date_b} · ${d?d.deal_id:"Весь портфель"}`;
  const facts=base.filter(f=>f.id!=="history").map(f=>({...f,text:"Портфель. "+f.text}));
  facts.push(fact("order","Порядок замены: состав, прошедшие платежи, ход времени, кривая, изменение будущего графика. Вклады зависят от порядка.","comparison.attribution_order"));
  const choices=`<select aria-label="Детализация ответа"><option value="">Весь портфель</option>${rows.map(x=>`<option value="${esc(x.deal_id)}" ${x===d?"selected":""}>Сделка ${esc(x.deal_id)}</option>`).join("")}</select>`;
  if(d){
    const ref="comparison.deals."+d.deal_id;
    facts.push(fact("selected",`Сделка ${d.deal_id} · ${statuses[d.status]}. PV ${money(d.pv_a)} → ${money(d.pv_b)}. Вклад ${signed(d.contribution)}. ${d.reason||""}`,ref));
    for(const [k,v] of Object.entries(d.factors)) facts.push(fact("detail_"+k,`${d.deal_id} · ${data.components[k]} ${signed(v)}`,ref+".factors."+k));
    for(const day of new Set([c.date_a,c.date_b])) facts.push(...terms(day,d.deal_id));
    const s=d.schedule_comparison;
    if(s) facts.push(fact("schedule",`${d.deal_id} · по графику с ${s.from} до ${s.to} прошли платежи. Тело ${money(s.passed.principal)}, проценты ${money(s.passed.interest)}, досрочно ${money(s.passed.prepayment)}. Изменённых пар дата/тип в оставшемся графике: ${s.changed_keys}, максимальная разница ${money(s.max_amount_difference)}. Прошедший срок не подтверждает фактическую оплату.`,ref+".schedule_comparison"));
  }
  askBox("answers",title,facts,[d?"Объясни вклад выбранной сделки":"Почему изменился PV?",d?"Изменился ли график?":"Какая сделка главная?","Как повлияла кривая?"],choices);
  byId("answers").querySelector("select").onchange=e=>{
    selectedDeal=e.target.value||null;
    renderDeal(c,false);
    answerPanel(c);
  };
}
function historyAssistant(c,period){
  if(!canExplain()) return;
  const h=data.history;
  const title=period?c.date_a+" → "+c.date_b:"История · "+data.dates[0]+" → "+data.dates.at(-1);
  const facts=period?[fact("summary",describeChange(c)+" Остаток "+signed(c.components.residual)+(c.complete?".":". Покрытие неполное."),"comparison"),
    ...c.ranking.map((r,i)=>fact("rank"+i,data.components[r.factor]+" "+signed(r.amount),"comparison.components."+r.factor))]:
    [fact("method",h.reason||"Важность — средний рост абсолютной ошибки при перестановке признака на проверочных переходах. Не вклад в PV и не доказательство причинности.","history.importance"),
    ...(h.importance||[]).slice(0,15).map((r,i)=>fact("rank"+i,(data.features[r.feature]||r.feature)+" "+signed(r.mean),"history.importance."+r.feature)),
    ...["nonlinear","interactions"].flatMap(k=>(h[k]||[]).slice(0,6).map((r,i)=>fact(k+i,[r.feature,r.feature_a,r.feature_b].filter(Boolean).map(n=>data.features[n]||n).join(" × ")+" · "+r.status,"history."+k+"."+i)))];
  askBox("history-ask",title,facts,[period?"Что сильнее всего повлияло на PV?":"Как понимать важность факторов?"]);
}

function askBox(key,label,items,prompts,choices=""){
  const panel=byId(key);
  const facts=[fact("context",label,"Выбор в дашборде"),...items,...metadata()];
  const signature=JSON.stringify([label,facts,choices]);
  const prev=conversations.get(key);
  if(prev?.signature===signature && prev.panel===panel) return;
  prev?.controller?.abort();
  const chat={signature,panel,turns:prev?.signature===signature?prev.turns:[]};
  conversations.set(key,chat);
  panel.classList.add("ask-box");
  panel.hidden=false;
  panel.open=prev?.panel.open||panel.open;
  panel.innerHTML=`<summary>Разобрать результат · LLM МАИ</summary>
    <div class="between"><b>${esc(label)}</b>${choices}</div>
    <div class="actions">${prompts.map(q=>`<button type="button" data-prompt>${esc(q)}</button>`).join("")}</div>
    <div class="discussion" aria-live="polite"></div>
    <form><input aria-label="Вопрос" placeholder="Задайте вопрос или уточните ответ" maxlength="500" required>
    <button>Спросить</button><button type="button" data-clear>Очистить</button></form>
    <small>«Спросить» передаёт в API МАИ вопрос, до трёх прошлых вопросов и факты расчёта, включая ID и суммы. При смене расчёта диалог сбрасывается.</small>
    <details><summary>Данные для ответа</summary>${facts.map(f=>`<p>${esc(f.text)}<small>${esc(f.source)}</small></p>`).join("")}</details>`;
  const form=panel.querySelector("form"),input=form.querySelector("input"),send=form.querySelector("button");
  const discussion=panel.querySelector(".discussion");
  const lookup=new Map(facts.map(f=>[f.id,f]));
  const draw=()=>discussion.innerHTML=chat.turns.map(t=>
    `<article><b>${esc(t.question)}</b>${t.note?`<p>${esc(t.note)}</p>`:""}${t.blocks.map(b=>
      `<p>${esc(b.text)}</p>${[...new Set(b.refs)].map(k=>{
        const f=lookup.get(k);
        return `<small>${esc(f.text)} · [${esc(f.source)}]</small>`;
      }).join("")}`).join("")}</article>`).join("");
  draw();
  panel.querySelectorAll("[data-prompt]").forEach(b=>b.onclick=()=>{
    input.value=b.textContent;
    input.focus();
  });
  form.querySelector("[data-clear]").onclick=()=>{
    chat.controller?.abort();
    chat.controller=null;
    chat.turns=[];
    send.disabled=false;
    input.value="";
    draw();
  };
  form.onsubmit=async event=>{
    event.preventDefault();
    const question=input.value.trim();
    if(chat.controller||!question) return;
    const controller=chat.controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),100000);
    const history=chat.turns.filter(t=>t.blocks.length&&!t.failed).slice(-3).map(t=>t.question);
    const turn={question,blocks:[],note:"Готовлю объяснение и проверяю источники…"};
    chat.turns=[...chat.turns.slice(-4),turn];
    input.value="";
    send.disabled=true;
    draw();
    try{
      const response=await fetch("/ask",{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({mode:"explain",question,facts,history}),signal:controller.signal});
      if(!response.ok) throw Error();
      const {blocks}=await response.json();
      if(!Array.isArray(blocks)||blocks.some(b=>!b.refs?.length||b.refs.some(k=>!lookup.has(k)))) throw Error();
      turn.blocks=blocks;
      turn.note=blocks.length?"":"В переданных фактах нет подтверждённого ответа. "+(choices?"Выберите нужную сделку в списке или уточните период.":"Уточните вопрос по выбранным факторам.");
    }catch{
      turn.note="Модель недоступна или проверка ответа не пройдена. Ниже данные дашборда.";
      turn.blocks=[{text:"",refs:[lookup.has("selected")?"selected":items[0].id]}];
      turn.failed=true;
    }finally{
      clearTimeout(timer);
      if(chat.controller===controller){
        chat.controller=null;
        send.disabled=false;
        draw();
      }
    }
  };
}

const byId = id => document.getElementById(id);
const esc = value => String(value ?? "—").replace(/[&<>"']/g, char =>
  ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[char]);
const fmt = new Intl.NumberFormat("ru-RU", {minimumFractionDigits:2, maximumFractionDigits:2});
const money = v => v == null ? "—" : fmt.format(v) + " ₽";
const signed = v => (v >= .005 ? "+" : "") + money(v != null && Math.abs(v) < .005 ? 0 : v);
const signClass = v => v > .005 ? "pos" : v < -.005 ? "neg" : "";
// Один тип выравнивания для заголовка и всех значений столбца.
const cell = (value, css="") => ({html:esc(value), css});
const row = cells => cells;
function table(heads, rows, scroll=false) {
  const align=heads.map((_,i)=>rows.some(cells=>cells[i]?.css?.includes("num")) ? "num" :
    rows.some(cells=>cells[i]?.css==="heat") ? "center" : "");
  const header=heads.map((h,i)=>`<th scope="col" class="${align[i]}">${esc(h)}</th>`).join("");
  const body=rows.map(cells=>`<tr>${cells.map(({html,css},i)=>
    `<td class="${align[i]} ${css}">${html}</td>`).join("")}</tr>`).join("");
  return `<div class="table-wrap ${scroll?"table-scroll":""}"><table><thead><tr>${header}</tr></thead><tbody>${body}</tbody></table></div>`;
}
const warn = message => `<p class="warning">${esc(message)}</p>`;
const metric = (label, value, note = "", css = "") =>
  `<div class="metric"><span>${esc(label)}</span><strong class="${css}">${esc(value)}</strong><small>${esc(note)}</small></div>`;
const option = (value, label = value) => `<option value="${esc(value)}">${esc(label)}</option>`;
const shiftLabel = value => value > 0 ? "+" + value : String(value);
const statuses = {common:"Общая", new:"Новая", exited:"Выбывшая", excluded:"Исключена"};
const flows = {principal:"Основной долг", interest:"Проценты", prepayment:"Досрочное погашение", subsidy:"Субсидия"};
const paymentTypes = {ANN:"Аннуитетный",RGM:"Дифференцированный",SIMPLE:"Тело в конце срока",external:"Готовый график"};
const localDay = day => day ? day.split("-").reverse().join(".") : "—";
const dateOptions = data.dates.map(day => option(day, localDay(day))).join("");
let selectedDeal = null;
let responseMode = "market";

const historySource = data.manifest.curve_history;
if(historySource){
  byId("overview").hidden=false;
  byId("overview").textContent = data.dates.length+" дат · "+historySource.points+" узлов на дату · "+
    historySource.count+" синтетических договоров. Состояния восстановлены по единому графику каждой сделки."+
    (historySource.matched_dates?.length ? " Кривые сверены с Compose на "+historySource.matched_dates.join(" и ")+".":"");
}
byId("source").textContent = historySource ? "Модельные сделки · кривые команды 2" : data.manifest.source === "synthetic" ? "Встроенное синтетическое демо" :
  data.manifest.dataset_kind === "synthetic-control" ? "Синтетика · контроль команд 1 и 2" :
  "Импортированный набор";
byId("provenance").textContent = `${data.manifest.dataset_id} · RUB · схема v${data.manifest.schema_version}` +
  (data.manifest.source === "synthetic" ? ` · генератор ${data.manifest.generator_version} · seed ${data.manifest.seed}` : "") +
  (data.manifest.input_file ? ` · ${data.manifest.input_file}` : "");
for (const id of ["date-a", "date-b", "scenario-date"]) byId(id).innerHTML = dateOptions;
byId("date-a").value = data.default_a;
byId("date-b").value = byId("scenario-date").value = data.default_b;
byId("market").innerHTML = data.levels.map(value => option(value, shiftLabel(value))).join("");
byId("market").value = "100";

const tabs = [...document.querySelectorAll("nav button")];
function activate(index, focus) {
  tabs.forEach((tab, i) => {
    tab.setAttribute("aria-selected", String(i === index));
    tab.tabIndex = i === index ? 0 : -1;
    byId(tab.getAttribute("aria-controls")).hidden = i !== index;
  });
  if (focus) tabs[index].focus();
  const section = tabs[index].getAttribute("aria-controls");
  if (section === "compare") answerPanel(currentComparison());
  if (section === "scenario") renderScenario();
  if (section === "history") renderHistory();
}
tabs.forEach((tab, i) => {
  tab.addEventListener("click", () => activate(i, false));
  tab.addEventListener("keydown", event => {
    const next = {ArrowLeft:(i + tabs.length - 1) % tabs.length, ArrowRight:(i + 1) % tabs.length,
      Home:0, End:tabs.length - 1}[event.key];
    if (next != null) {event.preventDefault(); activate(next, true);}
  });
});

function currentComparison() {return data.comparisons[byId("date-a").value + "/" + byId("date-b").value];}
function curveLabel(day) {
  const curve = data.snapshots[day].curve;
  return historySource || data.manifest.team_import ? "ID " + curve.curve_id + " / v" + curve.curve_version : curve.curve_version;
}
const precise = v => v == null ? "—" : new Intl.NumberFormat("ru-RU",
  {minimumFractionDigits:6, maximumFractionDigits:6}).format(v) + " ₽";
function teamAudit(c) {
  const audits = data.manifest.team_import;
  if (!audits) return "";
  const a = audits.find(item => item.as_of === c.date_a), b = audits.find(item => item.as_of === c.date_b);
  const report = [
    ["Кривая ID / версия", curveLabel(c.date_a), curveLabel(c.date_b)],
    ["Сделки загружены / ожидаются", a.loaded_deals + " / " + a.expected_deals, b.loaded_deals + " / " + b.expected_deals],
    ["Файлы CF / PV", a.cf_files + " / " + a.pv_files, b.cf_files + " / " + b.pv_files],
    ["CF / базовые PV события", a.cf_events + " / " + a.base_pv_events, b.cf_events + " / " + b.base_pv_events],
    ["CF / PV на дату оценки или ранее (исключены)", a.past_cf_events + " / " + a.past_pv_events, b.past_cf_events + " / " + b.past_pv_events],
    ["Привязка версии к run_id", a.run_index_verified ? "Сверена" : "Нет индекса", b.run_index_verified ? "Сверена" : "Нет индекса"],
    ["Несверенные сделки / без оценки", a.mismatched_deals.length + " / " + a.unvalued_deals.length,
      b.mismatched_deals.length + " / " + b.unvalued_deals.length],
    ["PV по импортированным потокам", money(a.computed_pv), money(b.computed_pv)],
    ["PV в результате команды 1", money(a.reference_pv), money(b.reference_pv)],
    ["Разница с командой 1", precise(a.difference), precise(b.difference)],
    ["PV при прежней интерполяции ставок", money(a.legacy_rate_pv), money(b.legacy_rate_pv)],
    ["Интерполяция ставок минус DF", signed(a.legacy_rate_pv - a.computed_pv), signed(b.legacy_rate_pv - b.computed_pv)]
  ];
  return `<details class="panel"><summary>Сверка выгрузок команд</summary>
    <p>${a.pass && b.pass ? "Обе базовые PV сверены с допуском 0,01 ₽ на событие, сделку и портфель." :
      "Есть несверенные или отсутствующие данные."} DF×100 нормализованы, внутри узлов интерполируются DF.</p>
    ${table(["Показатель", c.date_a, c.date_b],report.map(x=>row(x.map((v,i)=>cell(v,i?"num":"")))))}
    ${[...a.problems,...b.problems].map(warn).join("")}
    <details><summary>Идентификаторы прогонов и проверка узлов</summary>
    ${[a,b].map(q=>`<p>${esc(q.as_of)} · run_id ${esc(q.run_id)} · snapshot_id ${esc(q.snapshot_id)} ·
      портфель ${esc(q.portfolio_id)} · ${q.base_nodes} узлов base · относительная погрешность узлов ${q.max_node_relative_error.toExponential(2)}. ${esc(q.version_source)}</p>`).join("")}
    </details></details>`;
}
function compositionPanel(c) {
  const x = c.composition;
  const percent = value => value == null ? "—" : fmt.format(value * 100) + "%";
  const years = value => value == null ? "—" : fmt.format(value) + " г.";
  const r = x.repayment;
  const profileRows = [
    row([cell("Средневзвешенная ставка"), cell(percent(x.a.weighted_rate)), cell(percent(x.b.weighted_rate)),
         cell(x.delta.weighted_rate == null ? "—" : fmt.format(x.delta.weighted_rate * 100) + " п.п.")]),
    row([cell("Средневзвешенный оставшийся срок"), cell(years(x.a.weighted_years)), cell(years(x.b.weighted_years)),
         cell(years(x.delta.weighted_years))]),
    row([cell("Непогашенный долг"), cell(money(x.a.outstanding)), cell(money(x.b.outstanding)),
         cell(signed(x.delta.outstanding))]),
  ];
  return `<div class="grid split">
    <div class="panel"><h2>Профиль портфеля</h2>
      ${table(["Показатель", "A", "B", "Изменение"], profileRows)}
      <small>Веса по непогашенному долгу активных сделок.</small>
      ${x.complete ? "" : warn("Показатели рассчитаны по доступным сделкам.")}</div>
    <div class="panel"><h2>Погашения и закрытия</h2>
      ${table(["Часть разложения", "Вклад в PV"], [
        row([cell("Плановое погашение тела по графику A или раннего среза"), cell(signed(r.scheduled_principal_pv))]),
        row([cell("Досрочное погашение по данным графика"), cell(r.prepayment_observed ? signed(r.prepayment_pv) : "Нет подтверждённых данных")]),
        row([cell("Прочие прошедшие потоки"), cell(signed(r.other_expired_pv))]),
        row([cell("Полное закрытие сделок"), cell(signed(r.closure_pv))]),
      ])}
      <small>Первые три строки раскрывают вклад прошедших платежей по общим сделкам. Закрытия входят в изменение состава. Даты и суммы по графику не подтверждают фактическую оплату.</small></div>
    </div>
    <div class="panel"><h2>Новые сделки на ${esc(x.new_deals_date)}</h2>
      ${x.new_groups.length ? table(["График", "Ставка", "Сделок", "Остаток", "Средняя ставка", "Оставшийся срок", "Вклад в PV"],
        x.new_groups.map(g => row([cell(paymentTypes[g.payment_type] ?? g.payment_type), cell(g.rate_type), cell(g.count),
          cell(money(g.outstanding)), cell(percent(g.weighted_rate)), cell(years(g.weighted_years)), cell(signed(g.contribution))]))) :
        "<p>Нет оценённых новых сделок.</p>"}
      ${x.new_deals.length ? `<details><summary>По сделкам · ${x.new_deals.length}</summary>${
        table(["Сделка", "Остаток", "Ставка", "Дата окончания", "Вклад в PV"], x.new_deals.map(deal =>
          row([cell(deal.deal_id), cell(money(deal.outstanding)), cell(percent(deal.annual_rate)),
               cell(deal.maturity), cell(signed(deal.contribution))])))}</details>` : ""}</div>`;
}

function bindParallelShift(c) {
  const form = byId("parallel-shift");
  const snap = data.snapshots[c.date_b];
  const curve = snap.curve;
  const deals = Object.values(snap.deals).filter(deal => deal.status === "active" && deal.pv != null);
  const base = deals.reduce((sum, deal) => sum + deal.pv, 0);
  const day = Date.parse(snap.date);
  const flows = deals.flatMap(deal => deal.flows.map(flow =>
    [(Date.parse(flow.payment_date) - day) / 86400000 / 365, flow.amount]));
  function calculate() {
    const bps = form.elements.bps.valueAsNumber;
    if (!form.checkValidity()) return;
    if (!deals.length) {
      form.querySelector("output").textContent = "Нет сделок для оценки.";
      return;
    }
    const ids = curve.tenors;
    const shifted = curve.discount_factors?.map((df, i) => df * Math.exp(-bps * ids[i] / 10000));
    const nodes = shifted ?? curve.rates;
    const stressed = bps === 0 ? base : flows.reduce((sum, [term, amount]) => {
      const right = ids.findIndex(value => value >= term);
      let value;
      if (right < 0) value = nodes.at(-1);
      else if (right === 0) value = nodes[0];
      else value = nodes[right - 1] + (nodes[right] - nodes[right - 1]) *
        (term - ids[right - 1]) / (ids[right] - ids[right - 1]);
      return sum + amount * (shifted ? value : Math.exp(-(value + bps / 10000) * term));
    }, 0);
    form.querySelector("output").textContent =
      `Базовый PV ${money(base)} · PV со сдвигом ${money(stressed)} · ΔPV ${signed(stressed - base)}`;
  }
  form.onsubmit = event => { event.preventDefault(); calculate(); };
  calculate();
}

function renderComparison() {
  const c = currentComparison();
  const max = Math.max(1, ...Object.values(c.components).map(value => Math.abs(value ?? 0)));
  const contributionBars = Object.entries(c.components).map(([key, amount]) => {
    const width = 50 * Math.abs(amount ?? 0) / max;
    const style = amount < 0 ? `right:50%;width:${width}%` : `left:50%;width:${width}%`;
    const available = c.delta == null ? null : amount;
    return `<div class="bar-row"><span>${esc(data.components[key])}</span>
      <div class="track" aria-hidden="true"><b class="${signClass(available)}" style="${available == null ? "width:0" : style}"></b></div>
      <strong class="${signClass(available)}">${esc(signed(available))}</strong></div>`;
  }).join("");
  const deals = c.deals.map((deal, index) => {
    const a = data.snapshots[c.date_a].deals[deal.deal_id];
    const b = data.snapshots[c.date_b].deals[deal.deal_id];
    const ref = b?.status === "active" ? b : a ?? b;
    return row([{css:"", html:`<button class="table-link" data-deal="${index}">${esc(deal.deal_id)}</button>`},
      cell(statuses[deal.status]), cell(paymentTypes[ref.payment_type]), cell(money(deal.pv_a), "num"),
      cell(money(deal.pv_b), "num"), cell(signed(deal.contribution), "num " + signClass(deal.contribution)),
      cell(deal.reason ?? a?.warning ?? b?.warning ?? "")]);
  });
  const relative = c.relative_delta == null ? "Относительное изменение: нет базы" :
    `Относительное изменение: ${fmt.format(c.relative_delta * 100)}%`;
  byId("comparison").innerHTML = `
    <div class="grid cards">${metric("PV будущих потоков · A", money(c.pv_a), curveLabel(c.date_a))}
      ${metric("PV будущих потоков · B", money(c.pv_b), curveLabel(c.date_b))}
      ${metric(c.complete ? "Изменение между датами" : "Разница на оценённой части", signed(c.delta), relative, signClass(c.delta))}</div>
    ${c.warnings.map(warn).join("")}
    ${teamAudit(c)}
    <p class="info">${esc(describeChange(c))}</p>
    <details class="panel" id="answers"></details>
    ${pathCharts(c)}
    ${compositionPanel(c)}
    <div class="panel"><h2>Параллельный сдвиг кривой на дату B</h2>
      <form id="parallel-shift" class="actions">
        <label>Сдвиг, б.п. <input name="bps" type="number" min="0" max="10000" step="any" value="100" required></label>
        <button>Рассчитать</button><output aria-live="polite"></output>
      </form>${!c.complete || Object.values(data.snapshots[c.date_b].deals).some(deal => deal.error || deal.warning) ?
        warn("Оценка охватывает доступные активные сделки на дату B.") : ""}</div>
    <div class="grid split">
      <div class="panel"><h2>Вклады в изменение</h2>${contributionBars}
        <small>Порядок расчёта: состав → прошедшие платежи (PV на раннюю дату) → ход времени → кривая → прогноз потоков. Порядок влияет на распределение совместных эффектов.</small>
        ${Math.abs(c.components.residual) > c.tolerance_rub ? warn("Остаток превышает допуск 0,01 ₽.") : ""}</div>
      <div class="panel"><h2>Состав портфеля</h2>
        ${table(["Группа", "Сделок"], Object.entries(c.counts).map(([key, count]) => row([cell(statuses[key]), cell(count, "num")])))}
        <details><summary>Как получен итог</summary><p>${esc(c.explanation)}</p></details></div>
    </div>
    ${bucketBars(c)}
    <div class="panel"><h2>Изменения по сделкам</h2><p class="muted">Выберите ID, чтобы посмотреть характеристики и будущие потоки.</p>
      ${deals.length ? table(["Сделка", "Группа", "График", "PV на A", "PV на B", "Вклад", "Причина или ограничение"], deals, true)
        : '<p class="muted">В сравнении нет активных сделок.</p>'}
      <div class="actions"><button id="export-compare">Разложение · CSV</button><button id="export-deals">Сделки · CSV</button><button id="export-comparison-json">Сравнение · JSON</button></div>
    </div>`;
  if(historySource) byId("comparison").querySelectorAll(".plot:first-of-type").item(0).querySelectorAll("circle").forEach((dot,i)=>{
    dot.style.cursor="pointer";
    dot.onclick=()=>{byId("date-b").value=data.dates[i];renderComparison();};
  });
  byId("export-compare").onclick = () => exportComparison(c, false);
  byId("export-deals").onclick = () => exportComparison(c, true);
  bindParallelShift(c);
  byId("export-comparison-json").onclick = () => download("comparison.json",
    JSON.stringify({manifest:data.manifest, comparison:c},null,2),"application/json");
  byId("comparison").querySelectorAll("[data-deal]").forEach(button => button.onclick = () => {
    selectedDeal = c.deals[Number(button.dataset.deal)].deal_id;
    answerPanel(c);
    renderDeal(c, true);
  });
  renderDeal(c, false);
  answerPanel(c);
}

function flowChart(rows) {
  const grouped = new Map();
  for (const flow of rows) {
    if (!grouped.has(flow.payment_date)) grouped.set(flow.payment_date, {});
    const values = grouped.get(flow.payment_date);
    values[flow.flow_type] = (values[flow.flow_type] || 0) + flow.amount;
  }
  if (!grouped.size) return '<p class="muted">Будущих потоков для отображения нет.</p>';
  const items = [...grouped].slice(0, 12);
  const max = Math.max(1, ...items.map(([, values]) => Object.values(values).reduce((sum, v) => sum + Math.abs(v), 0)));
  return `<div class="table-wrap"><div class="flowchart" aria-hidden="true">
    <div class="flow-legend">${Object.entries(flows).map(([kind, label]) => `<span><b class="flow-${kind}"></b>${label}</span>`).join("")}
      <span><b class="flow-negative"></b>Отрицательный поток</span></div>
    ${items.map(([day, values]) => `<div class="flow-row"><span>${day}</span><div>${Object.entries(values)
    .map(([kind, amount]) => `<i class="flow-${amount < 0 ? "negative" : kind}" style="width:${100 * Math.abs(amount) / max}%"
      title="${esc(flows[kind] + ": " + money(amount))}"></i>`).join("")}</div>
    <span class="num">${money(Object.values(values).reduce((sum, amount) => sum + amount, 0))}</span></div>`).join("")}</div></div>
    ${grouped.size > 12 ? '<small>На диаграмме первые 12 дат выплат. Все потоки доступны в таблице.</small>' : ""}
    <details><summary>Таблица будущих потоков</summary>
      ${table(["Дата выплаты", "Тип", "Сумма"], rows.map(flow =>
          row([cell(flow.payment_date), cell(flow.source_type === "close" ? "Основной долг · закрывающий платёж" : flows[flow.flow_type]), cell(money(flow.amount), "num")])), true)}</details>`;
}

function scheduleDetail(detail) {
  const schedule = detail.schedule_comparison;
  if (!schedule) return "";
  const audit = data.manifest.team_import;
  const dealRefs = audit?.filter(item=>[schedule.from,schedule.to].includes(item.as_of))
    .map(item => {
      const ref = item.per_deal[detail.deal_id];
      return ref ? row([cell(item.as_of),cell(money(ref.computed_pv),"num"),
        cell(money(ref.reference_pv),"num"),cell(precise(ref.difference),"num")]) : "";
    }).filter(Boolean) ?? [];
  return `<h3>Проверка графика: ${esc(schedule.from)} → ${esc(schedule.to)}</h3>
    <p>По исходному прогнозу прошло событий: ${schedule.passed_events}. Основной долг: <strong>${money(schedule.passed.principal)}</strong>,
    проценты: ${money(schedule.passed.interest)}, досрочное погашение: ${money(schedule.passed.prepayment)}.</p>
    <p>Оставшиеся события: ${schedule.old_remaining_events} → ${schedule.new_remaining_events}.
    Изменённых ключей дата/тип: <strong>${schedule.changed_keys}</strong>.
    Максимальная разница сумм по ключу: ${money(schedule.max_amount_difference)}.</p>
    ${dealRefs.length ? table(["Дата","PV расчёта","PV команды 1","Расхождение"],dealRefs) : ""}`;
}
function renderDeal(c, focus) {
  const panel = byId("deal-detail");
  const detail = c.deals.find(item => item.deal_id === selectedDeal);
  panel.hidden = !detail;
  if (!detail) return;
  const left = data.snapshots[c.date_a].deals[selectedDeal];
  const right = data.snapshots[c.date_b].deals[selectedDeal];
  const defaultSide = right?.flows.length || !left?.flows.length ? "b" : "a";
  panel.innerHTML = `<h2 tabindex="-1" id="deal-heading">${esc(selectedDeal)} · ${statuses[detail.status]}</h2>
    ${detail.reason ? warn(detail.reason) : ""}
    ${table(["Характеристика", c.date_a, c.date_b], [
      row([cell("Остаток долга"), cell(money(left?.outstanding), "num"), cell(money(right?.outstanding), "num")]),
      row([cell("Договорная ставка"), ...[left,right].map(deal =>
        cell(deal ? fmt.format(deal.annual_rate * 100) + "%" : "—", "num"))]),
      row([cell("Тип ставки"), ...[left,right].map(deal => cell(deal ? (deal.rate_type === "fixed" ? "Фиксированная" : "Плавающая") : "—"))]),
      row([cell("Погашение"), cell(left?.maturity), cell(right?.maturity)])
    ])}
    ${Object.keys(detail.factors).length ?
      table(["Вклад", "Изменение PV"], Object.entries(detail.factors).map(([key, amount]) =>
        row([cell(data.components[key]), cell(signed(amount), "num " + signClass(amount))]))) : ""}
    ${scheduleDetail(detail)}
    <h3 class="inline">Будущие денежные потоки</h3>
    <div class="controls"><label>Срез потоков<select id="flow-side">
      ${option("a", c.date_a + " · A")}${option("b", c.date_b + " · B")}</select></label></div>
    <div id="deal-flows"></div>`;
  const select = byId("flow-side");
  select.value = defaultSide;
  const draw = () => {
    const deal = select.value === "a" ? left : right;
    byId("deal-flows").innerHTML = !deal ? warn("Сделка отсутствует в срезе.") :
      [deal.error, deal.warning].filter(Boolean).map(warn).join("") + flowChart(deal.flows);
  };
  select.onchange = draw;
  draw();
  if (focus) byId("deal-heading").focus();
}

// Один список и один расчёт для настольной и мобильной версий.
function resetScope(initial = false) {
  const selector = byId("scope");
  const prior = selector.value;
  const {dataset,day} = selectedScenario();
  const ids = Object.keys(dataset.scopes).sort((a,b)=>a.localeCompare(b,"ru",{numeric:true}));
  selector.innerHTML = option("", "Весь портфель") + ids.map(id=>option(id)).join("");
  const first = ids.find(id=>dataset.scopes[id].eligible) || ids[0] || "";
  selector.value = initial ? first : !prior || ids.includes(prior) ? prior : first;
  byId("find-deal").value = "";
  byId("deal-list").innerHTML = ["",...ids].map(id=>{
    const deal = data.snapshots[day].deals[id];
    return `<button data-id="${esc(id)}"><span>${esc(id || "Весь портфель")}<small>${id?esc(deal.payment_type):"Σ"}</small></span></button>`;
  }).join("") + '<p hidden id="no-match">Сделка не найдена</p>';
  byId("deal-list").onclick = e=>{
    const button = e.target.closest("[data-id]");
    if (!button) return;
    selector.value = button.dataset.id;
    renderScenario();
  };
  filterDeals();
  renderScenario();
}
function filterDeals() {
  const needle=byId("find-deal").value.trim().toLowerCase();
  let n=0;
  for (const button of byId("deal-list").querySelectorAll("[data-id]")) {
    button.hidden = !button.dataset.id.toLowerCase().includes(needle);
    if (!button.hidden && button.dataset.id) n++;
  }
  byId("no-match").hidden = n>0 || !needle;
  byId("deal-count").textContent=n;
}
function updatePicker(day, dataset, id, scope) {
  const deal = data.snapshots[day].deals[id];
  byId("selection").textContent = id ? "Сделка "+id : "Весь портфель";
  byId("terms").textContent = id ? [
    paymentTypes[deal.payment_type] || deal.payment_type,
    deal.annual_rate!=null ? fmt.format(deal.annual_rate*100)+"% годовых" : "",
    deal.maturity ? "до "+localDay(deal.maturity) : ""
  ].filter(Boolean).join("  ·  ") : "В оценке "+Object.keys(dataset.scopes).length+" сделок";
  for (const b of byId("deal-list").querySelectorAll("[data-id]")) {
    b.setAttribute("aria-pressed", String(b.dataset.id===id));
  }
  for (const key of ["market","contract"]) {
    const select=byId(key), steps=byId(key+"-steps");
    steps.innerHTML = [...select.options].map(opt=>`<button data-level="${opt.value}"
      aria-pressed="${opt.selected}" ${select.disabled?"disabled":""}>${opt.text}</button>`).join("");
    if(select.disabled && scope) steps.innerHTML='<span class="muted">Фиксированные потоки</span>';
    steps.onclick=e=>{
      const level=e.target.dataset.level;
      if(level == null) return;
      select.value=level;
      renderScenario();
      steps.querySelector('[aria-pressed="true"]')?.focus({preventScroll:true});
    };
  }
}

function factorBars(items, delta) {
  const max=Math.max(.005,...items.map(([,v])=>Math.abs(v)));
  const residual=items.reduce((rest,[,v])=>rest-v,delta);
  const bars=items.sort((a,b)=>Math.abs(b[1])-Math.abs(a[1])).map(([label,v])=>
    `<div class="factor"><div class="between"><span>${label}</span><b class="${signClass(v)}">${displaySum(v,true)}</b></div>
      <div class="track"><b class="${signClass(v)}" style="${v<0?"right":"left"}:50%;width:${50*Math.abs(v)/max}%"></b></div></div>`
  ).join("");
  return `<div class="panel contribution"><h3>Вклад факторов</h3>${bars}
    <div class="between balance"><span>Остаток</span><span>${displaySum(residual,true)}</span></div>
    ${Math.abs(residual)>.01?warn("Расхождение превышает 0,01 ₽"):""}</div>`;
}

function showAnalysis(r) {
  const {day, dataset, id, scope, market, contract, levels, grid, points, shape, coverage,
    scenarioNote, replayNote, v00, v01, v10, v11, marketEffect, contractEffect, interaction}=r;
  const deal=data.snapshots[day].deals[id];
  const locked=byId("contract").disabled;
  const delta=v11-v00;
  const factors=[["Рыночная кривая",marketEffect]];
  if(!locked) factors.push(["Ставка договора",contractEffect],["Взаимодействие",interaction]);
  const root=byId("scenario-results");
  const rankPosition=byId("ranking")?.scrollTop || 0;
  const opened=[...root.querySelectorAll("details[open][id]")].map(el=>el.id);
  const scale=+byId("display-unit").value;
  const charts=responseCharts(points.map(([x,y])=>[x,y/scale]),responseMode==="market"?market:contract);
  const slice=fn=>data.levels.map(m=>fn(grid[m]));
  const baseline=slice(g=>g[0]), stressed=slice(g=>g[contract]);
  const shock=slice(g=>g[contract]-v00);
  const joint=slice(g=>g[contract]-g[0]-contractEffect);
  const details=`<details class="panel" id="method"><summary>Расчёт и допущения</summary>
    <p>${esc(scenarioNote)} ${esc(replayNote)}</p><p>${esc(coverage)} ${!id?esc(scope.reason||""):""}</p>
    <p>Мини-графики показывают эффект сдвига кривой от −200 до +200 б.п. при фиксированном сдвиге ставки договора. Для базового PV сдвиг договора нулевой.</p>
    <p>Кривая ${esc(curveLabel(day))} · 100 б.п. = 1 п.п.</p>
    ${locked?"":table(["Рыночная кривая","Договор без сдвига","Договор "+shiftLabel(contract)+" б.п."],[
      row([cell("Без сдвига"), cell(money(v00),"num"),cell(money(v01),"num")]),
      row([cell(shiftLabel(market)+" б.п."), cell(money(v10),"num"),cell(money(v11),"num")])])+
      '<p>Взаимодействие равно совместному изменению PV за вычетом двух отдельных вкладов. Оно уже учтено в итоге.</p>'}
    </details>`;
  root.innerHTML=`
    ${!dataset.coverage_complete?warn("Неполный охват. Без оценки — "+Object.keys(dataset.excluded).length):""}
    ${dataset.warnings.map(warn).join("")}
    ${Object.keys(dataset.excluded).length?`<details><summary>Исключённые сделки</summary>${Object.entries(dataset.excluded).map(([name,error])=>warn(name+" · "+error)).join("")}</details>`:""}
    ${locked && scope.reason?warn(scope.reason):""}
    <small class="spark-note">Мини-графики показывают сдвиг рыночной кривой от −200 до +200 б.п. на одну дату</small>\n    <div class="grid cards" aria-live="polite">
      ${kpi("Базовый PV",v00,deal?"Долг "+displaySum(deal.outstanding):"Кривая "+curveLabel(day),baseline,0)}
      ${kpi("PV по сценарию",v11,!contract?"Потоки без изменений":"Пересчёт платежей"+(!id?" · "+scope.eligible_count+" из "+scope.valued_count:""),stressed,1)}
      ${kpi("Изменение PV",delta,v00?(delta/v00>0?"+":"")+fmt.format(delta/v00*100)+"% к базе":"Нет базы для %",shock,2)}
      ${kpi("Взаимодействие",locked?null:interaction,locked?"Ставка фиксирована":"Сверх суммы вкладов",joint,3)}
    </div>
    <div class="grid analysis-grid">
      <div class="panel sensitivity">
        <div class="between"><h3>Отклик PV</h3><select aria-label="Фактор отклика" id="response-mode">
          ${option("market","Кривая")}${locked?"":option("contract","Ставка договора")}</select></div>
        <div class="shape-note"><b>${r.shapeTitle}</b> · ${unitLabel()} · сдвиг в б.п.</div>
        ${charts.response}
      </div>
      ${factorBars(factors,delta)}
      ${rankingPanel(r)}
      <div class="panel deviations"><h3>Отклонение от прямой</h3>
        <div class="shape-note">Максимум ${displaySum(charts.peak*scale)} · сдвиг в б.п.</div>
        ${charts.error}
      </div>
      ${paymentPanel(r)}
    </div>
    <details class="panel" id="response-data"><summary>Значения и проверка линейности</summary><p>${esc(shape)}</p>
      ${table(["Сдвиг, б.п.", "Изменение PV"],points.map(([s,v])=>row([cell(shiftLabel(s)),cell(signed(v),"num "+signClass(v))])))}</details>
    ${locked?"":`<details id="matrix" class="panel"><summary>Карта сценариев · ${levels.length*data.levels.length} комбинаций</summary>${matrix(grid,levels,market,contract,v00)}</details>`}
    ${deal?`<details class="panel" id="schedule"><summary>Базовый график платежей · ${esc(id)}</summary>${flowChart(deal.flows)}</details>`:""}
    ${details}
    <div class="actions"><button id="export-scenario">Сценарий · JSON</button></div>`;
  for (const key of opened) if(byId(key)) byId(key).open=true;
  byId("ranking").scrollTop=rankPosition;
  byId("ranking").onclick=e=>{
    const button=e.target.closest("[data-rank]");
    if(!button) return;
    byId("scope").value=button.dataset.rank;
    byId("find-deal").value="";
    filterDeals();
    renderScenario();
    byId("deal-list").querySelector('[aria-pressed=true]')?.scrollIntoView({block:"nearest"});
    byId("selection").scrollIntoView({block:"nearest"});
    byId("ranking").querySelector('[aria-pressed=true]')?.focus({preventScroll:true});
  };
  byId("response-mode").value=responseMode;
  byId("response-mode").onchange=e=>{
    responseMode=e.target.value;
    renderScenario();
    byId("response-mode").focus({preventScroll:true});
  };
}

function unitLabel() {
  return byId("display-unit").value==="1"?"₽":"тыс. ₽";
}
function displaySum(v,withSign=false) {
  if(v==null) return "—";
  if(byId("display-unit").value==="1") return withSign?signed(v):money(v);
  if(Math.abs(v)<5 && Math.abs(v)>=.005) return (v<0?"−":withSign?"+":"")+"<0,01 тыс. ₽";
  return (v>=5 && withSign?"+":"")+fmt.format(Math.abs(v)<.005?0:v/1000)+" тыс. ₽";
}

// Мини-графики показывают чувствительность к кривой при фиксированном договоре.
function kpi(label,amount,note,values,i) {
  const low=Math.min(...values), span=Math.max(...values)-low;
  const xy=values.map((v,j)=>[3+60*j/(values.length-1),span<.005?14:24-20*(v-low)/span]);
  const [cx,cy]=xy[data.levels.indexOf(i===0?0:+byId("market").value)];
  const hint=data.levels.map((m,j)=>shiftLabel(m)+" б.п. · "+money(values[j])).join("\n");
  return `<div class="metric kpi k${i}"><div class="between"><span>${label}</span>
    ${amount==null?"":`<svg viewBox="0 0 66 28" aria-hidden="true"><title>Сдвиг кривой\n${hint}</title>
    ${i<2?`<polygon fill="currentColor" opacity=".10" points="3,27 ${xy.map(p=>p.join(",")).join(" ")} 63,27"/>`:""}
    <polyline stroke="currentColor" fill="none" stroke-width="1.8" points="${xy.map(p=>p.join(",")).join(" ")}"/>
    <circle cx="${cx}" cy="${cy}" r="2.8" fill="currentColor"/></svg>`}</div>
    <strong title="${money(amount)}">${esc(displaySum(amount,i>=2))}</strong><small>${esc(note)}</small></div>`;
}

// Одна комбинация ставок для всех ID. Недоступные комбинации не заменяем нулём.
function rankingPanel({dataset,market,contract,id}) {
  const all=Object.entries(dataset.scopes);
  const rows=all.filter(([,s])=>s.values[market][contract]!=null)
    .map(([key,s])=>[key,s.values[market][contract]-s.values[0][0]])
    .sort((a,b)=>Math.abs(b[1])-Math.abs(a[1]));
  const top=Math.max(.005,Math.abs(rows[0]?.[1]||0));
  return `<div class="panel rank"><h3>Влияние по сделкам</h3>
    <div class="shape-note">По модулю ΔPV · ${rows.length} из ${all.length}</div>
    <div id="ranking">${rows.map(([key,v])=>`<button data-rank="${esc(key)}" aria-pressed="${id===key}" title="${esc(key)} · ${signed(v)}">
      <span>${esc(key)}</span><b>${displaySum(v,true)}</b>
      <i><em style="width:${100*Math.abs(v)/top}%"></em></i></button>`).join("")}</div></div>`;
}

function paymentPanel({day,dataset,id}) {
  const groups=new Map();
  for(const key of id?[id]:Object.keys(dataset.scopes)) {
    for(const f of data.snapshots[day].deals[key].flows) {
      if(f.payment_date<=day) continue;
      const month=f.payment_date.slice(0,7);
      groups.set(month,(groups.get(month)||0)+f.amount);
    }
  }
  const months=[...groups].sort(([a],[b])=>a.localeCompare(b)).slice(0,12);
  const max=Math.max(0,...months.map(m=>m[1])), min=Math.min(0,...months.map(m=>m[1]));
  const y=v=>145-118*(v-min)/(max-min||1);
  const step=384/(months.length||1);
  return `<div class="panel payments"><h3>Базовые платежи</h3>
    <div class="shape-note">По месяцам · ${unitLabel()}${groups.size>12?" · первые 12":""}</div>
    <svg class="plot" viewBox="0 0 400 180" role="img" aria-label="Базовые платежи по месяцам">
      <path d="M8 ${y(0)} H392" stroke="#bbc4d0"/>
      ${months.map(([month,v],i)=>{
        const x=8+step*(i+.5),width=Math.min(34,.64*step);
        return `<rect x="${x-width/2}" y="${Math.min(y(v),y(0))}" width="${width}" height="${Math.abs(y(v)-y(0))}" rx="2" fill="${v<0?"#f5996a":"#55c3bb"}">
          <title>${esc(month)} · ${money(v)}</title></rect>
          ${i%Math.ceil(months.length/5)===0?`<text x="${x}" y="168" text-anchor="middle" font-size="12">${month.slice(5)}.${month.slice(2,4)}</text>`:""}`;
      }).join("")}
    </svg>
    <small>Итого за показанные месяцы · ${displaySum(months.reduce((sum,m)=>sum+m[1],0))}</small></div>`;
}


function selectedScenario() {
  const day = byId("scenario-date").value;
  const dataset = data.scenarios[day];
  const id = byId("scope").value;
  return {day, dataset, id, scope:id ? dataset.scopes[id] : dataset.portfolio};
}

function renderScenario() {
  const {day, dataset, id, scope} = selectedScenario();
  const market = Number(byId("market").value);
  const select = byId("contract");
  const previous = select.value || "200";
  const levels = scope ? Object.keys(scope.values[0]).map(Number).sort((a,b) => a-b) : [0];
  select.innerHTML = levels.map(value => option(value, shiftLabel(value))).join("");
  select.value = levels.includes(Number(previous)) ? previous : "0";
  select.disabled = levels.length === 1;
  byId("market").disabled = !scope;
  updatePicker(day, dataset, id, scope);
  if (!scope) {
    byId("scenario-ask").hidden=true;
    byId("scenario-results").innerHTML = warn(`Нет сделок для сценарного расчёта. Исключено: ${Object.keys(dataset.excluded).length}.`) +
      dataset.warnings.map(warn).join("") +
      Object.entries(dataset.excluded).map(([name, error]) => warn(name + ": " + error)).join("");
    return;
  }
  const contract = Number(select.value);
  const grid = scope.values;
  const scenarioNote = !contract && !market ? "Базовый сценарий. Ставки и потоки без изменений." : contract === 0 ? "Потоки без изменений. Меняется только кривая." :
    market === 0 ? "Меняется ставка договора при фиксированной кривой." : "Меняются кривая и ставка договора.";
  const replayNote = historySource ? "Договорный сдвиг применяется с начала текущего процентного периода. Прошлые платежи и остаток на дату оценки фиксированы." : data.manifest.team_import ? "При ненулевом сдвиге договора для подтверждённых RGM пересчитываются проценты по исходной длине каждого периода (включая часть до даты оценки); тело и даты сохранены. Это условный пересчёт единой ставки, не прогноз изменения договора с сегодняшнего дня." : "";

  const v00 = grid[0][0], v10 = grid[market][0], v01 = grid[0][contract], v11 = grid[market][contract];
  const marketEffect = v10 - v00, contractEffect = v01 - v00, interaction = (v11 - v10) - contractEffect;
  if (select.disabled) responseMode = "market";
  const points = responseMode === "contract" ? levels.map(level => [level, grid[market][level] - grid[market][0]]) :
    data.levels.map(level => [level, grid[level][contract] - grid[0][contract]]);
  const slopes = points.slice(1).map(([shift,y],index) => (y - points[index][1]) / (shift - points[index][0]));
  const slopeSpread = (Math.max(...slopes) - Math.min(...slopes)) * 100;
  const book=data.snapshots[day];
  const eligibleDeals=Object.entries(dataset.scopes).filter(([key,s])=>s.eligible&&(!id||id===key))
    .map(([key])=>book.deals[key]);
  const fixedPrincipal=historySource && responseMode==="contract" &&
    eligibleDeals.every(d=>["SIMPLE","RGM"].includes(d.payment_type));
  // Четыре погрешности округления при сравнении двух соседних приращений.
  const roundingLimit=fixedPrincipal ? Math.max(.01, .02*eligibleDeals.reduce((n,d)=>
    n+d.flows.filter(f=>f.flow_type==="interest").length,0)*
    Math.max(...book.curve.discount_factors.map((df,i)=>df*Math.exp(-market*book.curve.tenors[i]/10000)))) : .01;
  const tiny = Math.max(...points.map(([,y]) => Math.abs(y))) <= .01;
  const shapeTitle = tiny ? "До 1 копейки" : points.length < 3 ? "Мало точек" :
    slopeSpread<=roundingLimit ? "Линейный" : "Нелинейный";
  const shape = tiny ? "Эффект не различим в выбранном диапазоне." :
    points.length < 3 ? "Для проверки формы отклика нужно хотя бы три доступных уровня." :
    fixedPrincipal && slopeSpread<=roundingLimit ?
      `Линейный отклик до округления процентов. Разброс шагов ${money(slopeSpread)} укладывается в границу ${money(roundingLimit)}.` :
    slopeSpread <= .01 ? "Отклик линейный в пределах 0,01 ₽ на шаг 100 б.п." :
      `Нелинейный отклик. Наклоны различаются на ${money(slopeSpread)} в пересчёте на 100 б.п.`;
  const coverage = id ? (scope.reason ?? "Сдвиг договорной ставки доступен для выбранной сделки.") :
    `Сценарий кривой: ${scope.valued_count} сделок. Изменение договора доступно для ${scope.eligible_count} из них.`;
  const result = {day, dataset, id, scope, market, contract, levels, grid, points, shape, shapeTitle, coverage,
    scenarioNote, replayNote, v00, v01, v10, v11, marketEffect, contractEffect, interaction};
  showAnalysis(result);
  scenarioAssistant(result);
  byId("scenario-results").querySelectorAll("[data-m]").forEach(button=>button.onclick=()=>{
    byId("market").value=button.dataset.m;
    select.value=button.dataset.k;
    renderScenario();
    byId("scenario-results").querySelector('[aria-pressed="true"]')?.focus({preventScroll:true});
  });
  byId("export-scenario").onclick = () => download("scenario.json", JSON.stringify({
    manifest:data.manifest, date:day, curve_id:dataset.curve_id, curve_version:dataset.curve_version, deal_id:id || null,
    cashflows_unchanged:contract===0, scenario_note:scenarioNote, contract_method:replayNote,
    market_bps:market, contract_bps:select.disabled ? null : contract, coverage_complete:dataset.coverage_complete,
    v00, v10, v01:select.disabled ? null : v01, v11, delta:v11-v00, market_effect:marketEffect,
    contract_effect:select.disabled ? null : contractEffect, interaction:select.disabled ? null : interaction,
    residual:v11-v00-marketEffect-contractEffect-interaction, response_factor:responseMode, response_points:points, shape, slope_tolerance_rub:roundingLimit, slope_spread_per_100_bps:slopeSpread, eligible_count:id ? Number(scope.eligible) : scope.eligible_count,
    excluded:dataset.excluded, warnings:dataset.warnings
  }, null, 2), "application/json");
}

function periodTable(rows) {
  return table(["Начальная дата","Конечная дата","Наблюдений"],
    rows.map(item => row([cell(localDay(item.date_a)),cell(localDay(item.date_b)),cell(item.count,"num")])));
}
let historyMode="period", chosenFactor=null, chosenFeature=null;
const factorNames={new:"Новые сделки",exited:"Выбытие сделок",payments:"Прошедшие платежи",
  time:"Ход времени",curve:"Изменение кривой",flows:"Пересмотр платежей"};
const featureNames={scheduled_rub:"Плановые платежи",outstanding:"Остаток долга",term_years:"Срок до погашения",
  annual_rate_pct:"Ставка договора",contract_move_pp:"Изменение ставки",curve_move_pp:"Сдвиг кривой",
  payment_type:"Тип графика",rate_type:"Тип ставки",elapsed_days:"Длина периода"};

function rankingList(items, selected, historical=false) {
  const max=Math.max(.005,...items.map(x=>Math.abs(x.value)));
  return items.map(({key,label,value})=>{
    const width=Math.abs(value)/max*(historical?100:50);
    const side=historical?"left:0":value<0?"right:50%":"left:50%";
    return `<button type="button" class="impact-row" data-factor="${esc(key)}" aria-pressed="${selected===key}">
      <span>${esc(label)}</span><span class="track"><b class="${signClass(value)}" style="${side};width:${width}%"></b></span>
      <strong class="${historical?"":signClass(value)}">${signed(value)}</strong></button>`;
  }).join("");
}

function periodImpact(c) {
  const ranked=c.ranking.map(x=>({key:x.factor,label:factorNames[x.factor],value:x.amount}));
  if(!ranked.length) return warn("Для выбранных дат нет сопоставимых оценок.");
  if(!ranked.some(x=>x.key===chosenFactor)) chosenFactor=ranked[0].key;
  const sum=sign=>ranked.reduce((n,x)=>sign*x.value>0?n+x.value:n,0);
  const residual=c.components.residual;
  return `<div class="grid cards impact-kpis">
    ${metric(c.complete?"Изменение PV":"Изменение оценённой части",signed(c.delta),"",signClass(c.delta))}
    ${metric("Рост за счёт факторов",signed(sum(1)),"","pos")}
    ${metric("Снижение за счёт факторов",signed(sum(-1)),"","neg")}
    ${metric("Остаток",signed(residual),"",Math.abs(residual)>c.tolerance_rub?"neg":"")}</div>
    ${Math.abs(residual)>c.tolerance_rub?warn("Остаток превышает допуск 0,01 ₽."):""}
    <div class="grid impact-grid"><div class="panel">
      <div class="between"><h2>Вклады в изменение PV</h2><small>По модулю · ₽</small></div>
      <div class="impact-list">${rankingList(ranked,chosenFactor)}</div></div>
      <div class="panel" id="impact-breakdown" aria-live="polite"></div></div>`;
}

function dealBreakdown(c) {
  const rows=c.deals.flatMap(d=>{
    const value=d.status===chosenFactor?d.contribution:d.factors[chosenFactor];
    return value==null||value===0?[]:[{id:d.deal_id,value}];
  }).sort((a,b)=>Math.abs(b.value)-Math.abs(a.value));
  const max=Math.max(.005,Math.abs(rows[0]?.value||0));
  const head=`<div class="between"><h2>${esc(factorNames[chosenFactor])}</h2><strong class="${signClass(c.components[chosenFactor])}">${signed(c.components[chosenFactor])}</strong></div>`;
  return head+(rows.length?`<small>Сделок с вкладом · ${rows.length}</small>`+
    table(["Сделка","Размер вклада","Вклад в PV"],rows.map(({id,value},i)=>row([
      {css:"",html:`<button class="table-link" data-contributor="${esc(id)}">${esc(id)}</button>`},
      {css:"impact-size",html:`<div class="track" aria-hidden="true"><b class="${signClass(value)}" style="left:0;width:${100*Math.abs(value)/max}%"></b></div>`},
      cell(signed(value),"num "+signClass(value))])),true):
    '<p class="empty-impact">За этот период вклад равен нулю</p>');
}

function modelImpact(h) {
  if(h.status!=="ok") return `<div class="panel short-history"><h2>Истории недостаточно</h2>
    <p>Дат · ${h.snapshot_count} &nbsp; Переходов с наблюдениями · ${h.observed_transitions}</p>
    <details><summary>Когда появится оценка</summary>${esc(h.reason)}</details></div>`;
  const rated=h.importance.filter(x=>x.mean!=null).map(x=>({
    key:x.feature,label:featureNames[x.feature]||data.features[x.feature],value:x.mean}));
  if(!rated.some(x=>x.key===chosenFeature)) chosenFeature=rated[0]?.key;
  return `<div class="grid cards impact-kpis">
    ${metric("Дат в истории",h.snapshot_count)}
    ${metric("Периодов проверки",h.test.length)}
    ${metric("Наблюдений на проверке",h.test_n)}
    ${metric("Оценено признаков",rated.length+" из "+h.importance.length)}</div>
    <div class="grid impact-grid"><div class="panel"><h2>Что важно для модели</h2>
    <small>Рост средней ошибки при перемешивании признака, ₽</small>
    <div class="impact-list model-list">${rankingList(rated,chosenFeature,true)||"Нет изменяющихся признаков"}</div></div>
    <div class="panel" id="impact-breakdown" aria-live="polite"></div></div>
    <div class="muted history-note">${historySource?"Учебный портфель. ":""}Важность показывает чувствительность модели. Знак изменения PV смотрите в разделе «За период».</div>
    ${diagnostics(h)}`;
}

function featureBreakdown(h) {
  if(!chosenFeature) return "Недостаточно данных";
  const values=Object.entries(h.importance_per_period).map(([period,items])=>({
    period:period.split(" / ").map(localDay).join(" → "),
    value:items.find(x=>x.feature===chosenFeature)?.mean??null
  }));
  const max=Math.max(.005,...values.map(x=>Math.abs(x.value||0)));
  return `<h2>${esc(featureNames[chosenFeature]||data.features[chosenFeature])}</h2><small>Как менялась важность по периодам проверки</small>`+
    table(["Период","Важность","Рост ошибки"],values.map(x=>row([cell(x.period),
      {css:"impact-size",html:x.value==null?"—":`<div class="track"><b class="${signClass(x.value)}" style="left:0;width:${100*Math.abs(x.value)/max}%"></b></div>`},
      cell(signed(x.value),"num")])),true);
}

function renderHistory() {
  const c=currentComparison(), h=data.history, target=byId("history");
  const period=historyMode==="period";
  target.innerHTML=`<div class="between impact-top">
    <div class="mode-switch" role="group" aria-label="Режим важности">
      <button data-period="period" aria-pressed="${period}">За период</button>
      <button data-period="model" aria-pressed="${!period}">На истории</button>
    </div>
    ${period?`<div class="impact-dates"><label>С <select id="impact-from">${dateOptions}</select></label>
      <label>По <select id="impact-to">${dateOptions}</select></label></div>`:
      `<span class="muted">${localDay(data.dates[0])} → ${localDay(data.dates.at(-1))}</span>`}</div>
    ${period?c.warnings.map(warn).join("")+periodImpact(c):modelImpact(h)}
    <details class="panel ask-box" id="history-ask" hidden></details>
    <div class="actions"><button id="${period?"export-local-ranking":"export-history"}">Скачать ${period?"вклады":"историю"} · JSON</button></div>`;
  historyAssistant(c,period);
  for(const button of target.querySelectorAll("[data-period]")) button.onclick=()=>{
    historyMode=button.dataset.period;
    renderHistory();
    target.querySelector('[data-period][aria-pressed=true]').focus({preventScroll:true});
  };
  if(period){
    for(const [input,source] of [["impact-from","date-a"],["impact-to","date-b"]]){
      byId(input).value=byId(source).value;
      byId(input).onchange=e=>{
        byId(source).value=e.target.value;
        chosenFactor=null;
        renderComparison();
        renderHistory();
        byId(input).focus({preventScroll:true});
      };
    }
    byId("export-local-ranking").onclick=()=>download("local-ranking.json",JSON.stringify({
      manifest:data.manifest,date_a:c.date_a,date_b:c.date_b,complete:c.complete,delta:c.delta,
      residual:c.components.residual,ranking:c.ranking,history:h
    },null,2),"application/json");
  } else {
    byId("export-history").onclick=()=>download("history.json",JSON.stringify({manifest:data.manifest,analysis:h},null,2),"application/json");
  }
  const drill=byId("impact-breakdown");
  if(!drill) return;
  const draw=()=>{drill.innerHTML=period?dealBreakdown(c):featureBreakdown(h);};
  draw();
  const buttons=target.querySelectorAll("[data-factor]");
  for(const button of buttons) button.onclick=()=>{
    if(period) chosenFactor=button.dataset.factor;
    else chosenFeature=button.dataset.factor;
    for(const item of buttons) item.setAttribute("aria-pressed",String(item===button));
    draw();
  };
  drill.onclick=e=>{
    const button=e.target.closest("[data-contributor]");
    if(!button) return;
    selectedDeal=button.dataset.contributor;
    activate(tabs.indexOf(byId("tab-compare")),false);
    renderDeal(c,true);
  };
}

function diagnostics(h) {
  const name = key => data.features[key] ?? key;
  const levelLabel = (key, value) => {
    const interval = h.feature_intervals[key]?.[value];
    if (interval) return `${fmt.format(interval[0])}–${fmt.format(interval[1])}`;
    return h.payment_types[value] ?? (typeof value === "number" ? fmt.format(value) : value);
  };
  const measure = (label, values) => row([cell(label),cell(money(values.mae),"num"),cell(money(values.rmse),"num")]);
  const nonlinear = h.nonlinear.map(item => `<details><summary>${esc(name(item.feature))}
    <small>· ${esc(item.status)} · переходов: ${item.supported_periods}</small></summary>${item.responses.map(period =>
    `    <h3 class="inline">${esc(period.period)}</h3>
    ${plot([{name:"Средняя ΔPV",points:period.points.map(p=>[p.level,p.mean])},
      {name:"Прямая",points:period.points.map(p=>[p.level,p.linear]),dashed:true}],compact,"₽",[],period.points.map(p=>p.level))}
    <p>Отклонение от линии: <strong>${signed(period.deviation)}</strong></p>${
    table(["Средний уровень","Набл.","Средняя ΔPV","Линейный отклик"], period.points.map(point =>
      row([cell(fmt.format(point.level),"num"),cell(point.n,"num"),cell(signed(point.mean),"num"),cell(signed(point.linear),"num")])))}
    `).join("")}</details>`).join("");
  const interactions = h.interactions.map(item => `<details><summary>${esc(name(item.feature_a))} × ${esc(name(item.feature_b))}
    <small>· ${esc(item.status)} · переходов: ${item.supported_periods}</small></summary>${item.responses.map(period =>
    `<h3 class="inline">${esc(period.period)}</h3><p>Разность эффектов: <strong>${signed(period.interaction)}</strong></p>${
    table([name(item.feature_a), name(item.feature_b), "Набл.", "Средняя ΔPV"], period.cells.map(point =>
      row([cell(levelLabel(item.feature_a, point.a),h.feature_intervals[item.feature_a]?"num":""),cell(levelLabel(item.feature_b, point.b),h.feature_intervals[item.feature_b]?"num":""),cell(point.n,"num"),cell(signed(point.mean),"num")])))}
    `).join("")}</details>`).join("");
  const importance = h.importance.map(item => row([cell(name(item.feature)),cell(signed(item.mean),"num"),
    cell(money(item.std),"num"),cell(item.reason ?? "")]));
  return `<details class="panel" id="model-check"><summary>Проверка моделей · MAE и RMSE</summary>
    <p>MAE показывает, на сколько рублей модель в среднем ошибается по одной сделке за период. RMSE сильнее учитывает крупные ошибки. Меньше — лучше.</p>
    ${table(["Метод","MAE, ₽","RMSE, ₽"],[...(h.fit.schedule?[measure("Только платежи",h.fit.schedule)]:[]),measure("Ridge · линейная модель",h.fit.linear),measure("Extra Trees · деревья решений",h.fit.nonlinear)])}
    <details><summary>Ошибки по периодам проверки</summary>
    ${table(["Период","Наблюдений","Метод","MAE, ₽","RMSE, ₽"],h.per_period.flatMap(item=>
      [["Ridge",item.linear],["Extra Trees",item.nonlinear]].map(([label,score])=>
        row([cell(item.period.split(" / ").map(localDay).join(" → ")),cell(item.n,"num"),cell(label),
          cell(money(score.mae),"num"),cell(money(score.rmse),"num")]))),true)}</details>
    <details><summary>Обучение · ${h.train_n} наблюдений</summary>${periodTable(h.train)}</details>
    <details><summary>Проверка · ${h.test_n} наблюдений</summary>${periodTable(h.test)}</details>
    <small>${esc(h.target)}. Модели используют известные изменения ставок. Одна сделка может встречаться в нескольких периодах.</small>
    </details>
    <details class="panel"><summary>Все признаки и разброс оценок</summary>
    <p>Для Extra Trees перемешиваем значения одного признака между сделками внутри периода. Сравниваем MAE с исходной, усредняем восемь повторов. Связанные признаки могут делить важность.</p>
    ${table(["Признак","Рост MAE","Станд. отклонение","Ограничение"],importance)}
    <details><summary>По периодам</summary>${table(["Период","Признак","Рост MAE","Разброс"],
      Object.entries(h.importance_per_period).flatMap(([period,items])=>items.map(item=>
      row([cell(period.split(" / ").map(localDay).join(" → ")),cell(name(item.feature)),
        cell(signed(item.mean),"num"),cell(money(item.std),"num")]))),true)}</details></details>
    <details class="panel"><summary>Возможные нелинейные связи · ${h.nonlinear.length}</summary>
    <p>Сравниваем среднее изменение PV с прямой между крайними уровнями. Порог ${money(h.candidates_threshold_rub)}, минимум наблюдений на уровень — ${h.min_cell}.</p>
    ${nonlinear || "Подходящих групп нет."}</details>
    <details class="panel"><summary>Возможные взаимодействия · ${h.interactions.length}</summary>
    <p>Проверено пар признаков — ${h.admissible_pairs}. Сопоставляем четыре группы. Минимум наблюдений в каждой — ${h.min_cell}. Порог ${money(h.candidates_threshold_rub)}.</p>
    ${interactions || "Подходящих групп нет."}</details>`;
}

function download(filename, contents, type) {
  const url = URL.createObjectURL(new Blob([contents], {type}));
  const link = document.createElement("a");
  link.href = url; link.download = filename; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function csvCell(value) {
  const string = typeof value === "string" && /^[=+@\-\t\r\n]/.test(value) ? "'" + value : String(value ?? "");
  return '"' + string.replaceAll('"','""') + '"';
}
function exportComparison(c, deals) {
  const prefix = {dataset_id:data.manifest.dataset_id, source:data.manifest.source, currency:data.manifest.currency,
    date_a:c.date_a, date_b:c.date_b, curve_a:c.curve_a, curve_b:c.curve_b,
    curve_id_a:data.snapshots[c.date_a].curve.curve_id, curve_id_b:data.snapshots[c.date_b].curve.curve_id, method:data.manifest.methods.comparison,
    complete:c.complete};
  const fields = deals ? ["deal_id","status","pv_a","pv_b","contribution","payments","time","curve","flows","reason"] : ["component","amount"];
  const values = deals ? c.deals.map(deal => ({...deal,...deal.factors})) :
    Object.entries({pv_a:c.pv_a,pv_b:c.pv_b,delta:c.delta,...c.components}).map(([component,amount]) => ({component,amount}));
  const keys = [...Object.keys(prefix),...fields];
  const rows = [keys, ...values.map(value => keys.map(key => ({...prefix,...value})[key]))];
  download(deals ? "deals.csv" : "comparison.csv",
    "\ufeff" + rows.map(values => values.map(csvCell).join(",")).join("\r\n"),"text/csv;charset=utf-8");
}

for (const id of ["date-a","date-b"]) byId(id).onchange = () => { chosenFactor=null; renderComparison(); };
for (const id of ["scope","market","contract"]) byId(id).onchange = renderScenario;
byId("scenario-date").onchange = () => resetScope();
byId("find-deal").oninput = filterDeals;
byId("display-unit").onchange = renderScenario;
byId("reset-shifts").onclick = () => {
  byId("market").value = byId("contract").value = "0";
  renderScenario();
};
// Для возврата сохраняем только позиции переключателей, без ID, сумм и путей.
const goControl=byId("open-control"), goMain=byId("return-main");
const fields=["scenario-date","scope","market","contract","display-unit","date-a","date-b"];
const state=/^#view=(\d{1,5}(?:,\d{1,5}){8})$/.exec(location.hash);
const view=state?.[1].split(",").map(Number);
function restore(key) {
  const pos=view?.[fields.indexOf(key)];
  if (byId(key).options[pos]) byId(key).selectedIndex=pos;
}
if(goControl && view) restore("scenario-date");
resetScope(true);
if(goControl){
  goControl.onclick=()=>{
    const active=tabs.findIndex(t=>t.getAttribute("aria-selected")==="true");
    const indexes=fields.map(key=>Math.max(0,byId(key).selectedIndex));
    goControl.hash="view="+[...indexes,active,Number(responseMode==="contract")].join(",");
  };
  if(view){
    restore("scope");
    renderScenario();
    for(const key of fields.slice(2)) restore(key);
    responseMode=view[8]===1?"contract":"market";
    renderScenario();
  }
}
renderComparison();
if(goMain){
  if(view) goMain.hash=state[0];
  const audits=data.manifest.team_import;
  const banner=byId("audit-banner");
  banner.hidden=false;
  const passed=audits.every(a=>a.pass);
  if(!passed) banner.className="warning";
  banner.textContent="Сверка с Compose · "+audits.length+" среза. "+
    (passed?"Наш расчёт PV по потокам совпал с выгрузкой команды 1 в пределах 0,01 ₽.":
            "Есть расхождения или пропуски. Откройте сверку выгрузок ниже.");
  activate(tabs.indexOf(byId("tab-compare")),false);
} else if(goControl && view && tabs[view[7]]) {
  activate(view[7],false);
} else {
  byId("scenario").hidden=false;
}
byId("loading").hidden=true;
}
openReport().catch(error=>{
  document.getElementById("loading").textContent="Не удалось открыть данные. Используйте современный браузер с поддержкой gzip. "+error.message;
});
