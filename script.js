const SHEET_ID="1SL3XZqx5KBbCqUyPcN62YuGSnctC7SHGdHI43aFFs24";
const SHEET_GID="1943463274";
const endpoint=`https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:json&gid=${SHEET_GID}&range=A2:H`;

let cards=[];
let currentPageIndex=0;
let pageCount=0;
let suitFilter=null;
let gradeFilter=null;
let seasonFilter="";
let touchStartX=0;
let touchStartY=0;
let visibleCards=[];
let currentModalIndex=-1;
let wishlistOnly=false;
let ownedFilter=null; // null, 'owned', or 'unowned'
let selectionMode=null; // null, 'wishlist', or 'owned'
const $=id=>document.getElementById(id);

// 사용자가 선택한 테마를 브라우저에 저장합니다. 기본 테마는 핑크입니다.
const THEME_KEY="aikatsuEncoreTheme";
const THEME_CHOICES=["pink","yellow","lime","blue","purple","dark"];
function applyTheme(theme,save=false){
  const selected=THEME_CHOICES.includes(theme)?theme:"pink";
  document.documentElement.dataset.theme=selected;
  document.querySelectorAll("[data-theme-choice]").forEach(button=>{
    const active=button.dataset.themeChoice===selected;
    button.classList.toggle("active",active);
    button.setAttribute("aria-pressed",String(active));
  });
  const themeColors={pink:"#f7bfd0",yellow:"#f0d17a",lime:"#b9d98a",blue:"#80cde2",purple:"#c8b6ed",dark:"#17191f"};
  const meta=document.querySelector('meta[name="theme-color"]');
  if(meta)meta.content=themeColors[selected];
  if(save){try{localStorage.setItem(THEME_KEY,selected);}catch(e){}}
}
document.querySelectorAll("[data-theme-choice]").forEach(button=>{
  button.addEventListener("click",()=>applyTheme(button.dataset.themeChoice,true));
});
let initialTheme="pink";
try{initialTheme=localStorage.getItem(THEME_KEY)||"pink";}catch(e){}
applyTheme(initialTheme);

const WISHLIST_KEY="aikatsuEncoreWishlist";
const OWNED_KEY="aikatsuEncoreOwned";
function readWishlist(){
  try{return new Set(JSON.parse(localStorage.getItem(WISHLIST_KEY)||"[]").map(String));}
  catch(e){return new Set();}
}
function readOwnedCounts(){
  try{
    const raw=JSON.parse(localStorage.getItem(OWNED_KEY)||"[]");
    if(Array.isArray(raw))return new Map(raw.map(id=>[String(id),1]));
    return new Map(Object.entries(raw||{}).map(([id,count])=>[String(id),Math.max(0,Number(count)||0)]).filter(([,count])=>count>0));
  }catch(e){return new Map();}
}
let wishlist=readWishlist();
let ownedCounts=readOwnedCounts();
function saveWishlist(){
  try{localStorage.setItem(WISHLIST_KEY,JSON.stringify([...wishlist]));}catch(e){}
}
function saveOwnedCounts(){
  try{localStorage.setItem(OWNED_KEY,JSON.stringify(Object.fromEntries(ownedCounts)));}catch(e){}
}
function cardKey(card){return String(card.id??"").trim();}
function ownedCount(card){return ownedCounts.get(cardKey(card))||0;}
function isOwned(card){return ownedCount(card)>0;}
function isWishlisted(card){return wishlist.has(cardKey(card));}
function seasonForId(id){
  const value=String(id??"").trim().toUpperCase();
  if(value.startsWith("EP"))return "프로모션";
  const match=value.match(/^E([0-9]+)/);
  return match?Number(match[1])+"탄":"기타";
}

function esc(v){
  return String(v??"").replace(/[&<>"']/g,m=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[m]));
}

function normalize(v){
  return String(v??"").normalize("NFKC").replace(/\s+/g,"").trim().toLowerCase();
}
function displayName(value){
  return String(value??"").replace(/["“”]/g,"").trim();
}
function quotedGroupKey(card){
  const values=[card.nameKo,card.nameJa].filter(Boolean).map(value=>String(value));
  for(const value of values){
    const match=value.match(/["“]([^"”]+)["”]/);
    if(match&&match[1].trim())return normalize(match[1]);
  }
  return "";
}

function isAccessory(card){
  const isAccessoryLabel=value=>["악세서리","액세서리"].includes(normalize(value));
  // 시트의 타입/분류 표기를 기준으로 액세서리를 판별합니다.
  return isAccessoryLabel(card.type) || isAccessoryLabel(card.category);
}

function hasImageUrl(value){
  return typeof value==="string" && value.trim()!=="";
}

async function loadData(){
  try{
    const res=await fetch(endpoint);
    if(!res.ok)throw new Error("Google Sheets 응답 오류 (HTTP "+res.status+")");
    const responseText=await res.text();
    const jsonStart=responseText.indexOf("{");
    const jsonEnd=responseText.lastIndexOf("}");
    if(jsonStart<0||jsonEnd<jsonStart)throw new Error("Google Sheets에서 JSON 데이터를 받지 못했습니다. 시트 공개 설정 또는 주소를 확인해주세요.");
    const json=JSON.parse(responseText.slice(jsonStart,jsonEnd+1));
    if(json.status==="error")throw new Error((json.errors||[]).map(e=>e.detailed_message||e.message).join(" / ")||"Google Sheets 조회 오류");
    if(!json.table||!Array.isArray(json.table.rows))throw new Error("Google Sheets 응답에 표 데이터가 없습니다. 시트 ID와 탭 GID를 확인해주세요.");
    const parseRow=r=>{
      const c=r?.c||[];
      const v=i=>c[i]?.v??"";
      return {id:v(0),category:v(1),type:v(2),grade:v(3),nameJa:v(4),nameKo:v(5),front:v(6),back:v(7)};
    };
    // B:D(카테고리, 타입, 등급)와 앞/뒷면 이미지가 모두 입력된 카드만 표시합니다.
    const rows=json.table.rows;
    cards=rows
      .map(parseRow)
      .filter(card=>
        [card.category,card.type,card.grade].every(value=>String(value??"").trim()!=="")&&
        hasImageUrl(card.front)&&hasImageUrl(card.back)
      );
    buildFilters();
    updateCollectionCount();
    render();
    $("loading").hidden=true;
  }catch(e){
    $("loading").hidden=true;
    $("error").hidden=false;
    $("error").textContent="데이터를 불러오지 못했습니다. ("+e.message+")";
  }
}
function fillSelect(id,values,order=[]){
  const el=$(id), first=el.options[0];
  el.innerHTML="";
  el.appendChild(first);
  const rank=value=>{
    const normalized=normalize(value);
    // '액세서리'와 기존 시트의 표기 '악세서리'를 같은 마지막 순서로 취급합니다.
    const key=normalized==="악세서리"?"액세서리":normalized;
    return order.findIndex(item=>normalize(item)===key);
  };
  [...new Set(values.filter(Boolean).map(String))].sort((a,b)=>{
    const ra=rank(a),rb=rank(b);
    if(ra!==-1||rb!==-1){
      if(ra===-1)return 1;
      if(rb===-1)return -1;
      if(ra!==rb)return ra-rb;
    }
    return a.localeCompare(b,"ko");
  }).forEach(v=>{
    const o=document.createElement("option");
    o.value=v;o.textContent=v;el.appendChild(o);
  });
}
function buildFilters(){
  buildCoordinateOptions();

  // 카드 번호의 E숫자 패턴을 찾아 존재하는 탄만 오름차순으로 표시합니다.
  const seasons=[...new Set(cards
    .map(card=>seasonForId(card.id))
    .filter(season=>/^\d+탄$/.test(season))
  )].sort((a,b)=>Number.parseInt(a,10)-Number.parseInt(b,10));

  const tabs=$("seasonTabs");
  tabs.replaceChildren();

  const addTab=(season,label)=>{
    const button=document.createElement("button");
    button.type="button";
    button.dataset.season=season;
    button.textContent=label;
    button.setAttribute("aria-pressed","false");
    tabs.appendChild(button);
  };

  addTab("","전체");
  seasons.forEach(season=>addTab(season,season));
  addTab("프로모션","프로모션");
  addTab("등록된 카드","등록된 카드");

  // 선택된 탄이 데이터에서 사라졌다면 전체 보기로 되돌립니다.
  if(seasonFilter && seasonFilter!=="프로모션" && !seasons.includes(seasonFilter)){
    seasonFilter="";
  }
}


const COORDINATE_KEY="aikatsuEncoreSavedCoordinates";
const coordinateSlots=[
  {select:"coordinateTop",picker:"coordinateTopPicker",options:"coordinateTopOptions",preview:"coordinateTopPreview",category:"상의",placeholder:"상의 카드를 선택해 주세요"},
  {select:"coordinateBottom",picker:"coordinateBottomPicker",options:"coordinateBottomOptions",preview:"coordinateBottomPreview",category:"하의",placeholder:"하의 카드를 선택해 주세요"},
  {select:"coordinateShoes",picker:"coordinateShoesPicker",options:"coordinateShoesOptions",preview:"coordinateShoesPreview",category:"슈즈",placeholder:"슈즈 카드를 선택해 주세요"},
  {select:"coordinateAccessory",picker:"coordinateAccessoryPicker",options:"coordinateAccessoryOptions",preview:"coordinateAccessoryPreview",category:"액세서리",placeholder:"액세서리 카드를 선택해 주세요"}
];
let savedCoordinates=readSavedCoordinates();
function readSavedCoordinates(){
  try{const data=JSON.parse(localStorage.getItem(COORDINATE_KEY)||"[]");return Array.isArray(data)?data:[];}
  catch(e){return [];}
}
function persistSavedCoordinates(){
  try{localStorage.setItem(COORDINATE_KEY,JSON.stringify(savedCoordinates));}catch(e){}
}
function coordinateCategoryMatches(card,category){
  const actual=normalize(card.category);
  if(category==="상의")return actual==="상의"||actual==="원피스";
  if(category==="액세서리")return actual==="액세서리"||actual==="악세서리";
  return actual===normalize(category);
}
function isOnePiece(card){
  return !!card&&normalize(card.category)==="원피스";
}
function buildCoordinateOptions(){
  coordinateSlots.forEach(slot=>{
    const list=$(slot.options);
    list.innerHTML="";
    const none=document.createElement("button");
    none.type="button";
    none.className="coordinate-option coordinate-option-none";
    none.innerHTML='<span class="coordinate-option-name">선택 없음</span>';
    none.addEventListener("click",()=>{
      const previousTop=getCoordinateCard(coordinateSlots[0]);
      slot.selected="";
      if(slot.category==="상의"&&isOnePiece(previousTop))coordinateSlots[1].selected="";
      if(slot.category==="하의"&&isOnePiece(previousTop))coordinateSlots[0].selected="";
      coordinateSlots.forEach(other=>{
        const card=getCoordinateCard(other);
        updateCoordinatePicker(other,card);
        renderCoordinatePreview(other);
        $(other.options).hidden=true;
        $(other.picker).setAttribute("aria-expanded","false");
      });
    });
    list.appendChild(none);
    cards.filter(card=>coordinateCategoryMatches(card,slot.category))
      .sort((a,b)=>String(a.id).localeCompare(String(b.id),"ko",{numeric:true}))
      .forEach(card=>{
        const option=document.createElement("button");
        option.type="button";
        option.className="coordinate-option";
        option.innerHTML=`<img class="${isAccessory(card)?"coordinate-accessory-thumb":""}" src="${esc(card.front)}" alt="" loading="lazy">
          <span class="coordinate-option-name">${esc(displayName(card.nameKo||card.nameJa||"이름 없음"))}</span>`;
        option.addEventListener("click",()=>{
          if(slot.category==="상의"&&isOnePiece(card))coordinateSlots[1].selected="";
          if(slot.category==="하의"&&isOnePiece(getCoordinateCard(coordinateSlots[0])))coordinateSlots[0].selected="";
          slot.selected=cardKey(card);
          coordinateSlots.forEach(other=>{
            updateCoordinatePicker(other,getCoordinateCard(other));
            renderCoordinatePreview(other);
            $(other.options).hidden=true;
            $(other.picker).setAttribute("aria-expanded","false");
          });
        });
        list.appendChild(option);
      });
    $(slot.picker).addEventListener("click",()=>{
      const open=$(slot.picker).getAttribute("aria-expanded")==="true";
      coordinateSlots.forEach(other=>{
        $(other.options).hidden=true;
        $(other.picker).setAttribute("aria-expanded","false");
      });
      list.hidden=open;
      $(slot.picker).setAttribute("aria-expanded",String(!open));
    });
  });
  coordinateSlots.forEach(slot=>{
    slot.selected="";
    updateCoordinatePicker(slot,null);
    renderCoordinatePreview(slot);
  });
  renderSavedCoordinates();
}
function getCoordinateCard(slot){
  return cards.find(item=>cardKey(item)===String(slot.selected||""))||null;
}
function updateCoordinatePicker(slot,card){
  const picker=$(slot.picker);
  const topCard=getCoordinateCard(coordinateSlots[0]);
  if(slot.category==="하의"&&isOnePiece(topCard)){
    picker.innerHTML='<span class="coordinate-picker-current coordinate-picker-unavailable">선택 불가</span><span>⌄</span>';
    picker.setAttribute("aria-label","원피스 선택 중: 하의를 선택하면 원피스가 해제됩니다");
    return;
  }
  picker.removeAttribute("aria-label");
  if(card){
    picker.innerHTML=`<span class="coordinate-picker-current"><img class="${isAccessory(card)?"coordinate-accessory-thumb":""}" src="${esc(card.front)}" alt="">${esc(displayName(card.nameKo||card.nameJa||"이름 없음"))}</span><span>⌄</span>`;
  }else picker.innerHTML=`<span class="coordinate-picker-current">선택 없음</span><span>⌄</span>`;
}
function renderCoordinatePreview(slot){
  const preview=$(slot.preview),card=getCoordinateCard(slot);
  if(!card){
    const unavailable=slot.category==="하의"&&isOnePiece(getCoordinateCard(coordinateSlots[0]));
    preview.className="coordinate-preview empty"+(unavailable?" unavailable":" no-selection");
    preview.innerHTML=unavailable
      ? `<div class="coordinate-placeholder-image" aria-hidden="true">X</div><div class="coordinate-card-name">선택 불가</div>`
      : `<div class="coordinate-placeholder-image" aria-hidden="true"></div><div class="coordinate-card-name">${esc(slot.category+" 선택 없음")}</div>`;
    return;
  }
  preview.className="coordinate-preview";
  const accessory=isAccessory(card);
  preview.innerHTML=`${accessory
    ? `<div class="coordinate-image-frame coordinate-accessory-frame"><img class="coordinate-card-image coordinate-accessory-image" src="${esc(card.front)}" alt="${esc(displayName(card.nameKo||card.nameJa||slot.category))}"></div>`
    : `<img class="coordinate-card-image" src="${esc(card.front)}" alt="${esc(displayName(card.nameKo||card.nameJa||slot.category))}">`}
    <div class="coordinate-card-name">${esc(displayName(card.nameKo||card.nameJa||"이름 없음"))}</div>`;
}
function currentCoordinateIds(){
  return coordinateSlots.map(slot=>String(slot.selected||""));
}
function applyCoordinateIds(ids){
  coordinateSlots.forEach((slot,index)=>{slot.selected=String(ids?.[index]||"");});
  if(isOnePiece(getCoordinateCard(coordinateSlots[0])))coordinateSlots[1].selected="";
  coordinateSlots.forEach(slot=>{
    updateCoordinatePicker(slot,getCoordinateCard(slot));
    renderCoordinatePreview(slot);
  });
}
function renderSavedCoordinates(){
  const list=$("savedCoordinateList");
  list.innerHTML="";
  if(!savedCoordinates.length){
    list.innerHTML='<p class="saved-coordinate-empty">아직 저장한 코디가 없어요.</p>';
    return;
  }
  savedCoordinates.forEach((outfit,index)=>{
    const article=document.createElement("article");
    article.className="saved-coordinate";
    const title=document.createElement("button");
    title.type="button";
    title.className="saved-coordinate-title";
    const ownedSlots=outfit.ids.filter(id=>{const card=cards.find(item=>cardKey(item)===String(id));return card&&isOwned(card);}).length;
    const chosenSlots=outfit.ids.filter(Boolean).length;
    title.innerHTML=`<span class="saved-coordinate-name">${esc(outfit.name||("코디 "+(index+1)))}</span><span class="saved-coordinate-meta"> (${ownedSlots}/${chosenSlots} 보유) <span class="saved-coordinate-edit-hint">눌러서 코디 이름 변경 가능</span></span>`;
    title.addEventListener("click",()=>{
      const next=prompt("코디 이름을 변경해 주세요.",outfit.name||("코디 "+(index+1)));
      if(next===null)return;
      const trimmed=next.trim();
      outfit.name=trimmed||("코디 "+(index+1));
      persistSavedCoordinates();
      renderSavedCoordinates();
    });
    const cardsRow=document.createElement("div");
    cardsRow.className="saved-coordinate-cards";
    outfit.ids.forEach((id,i)=>{
      const card=cards.find(item=>cardKey(item)===String(id));
      const item=document.createElement("div");
      item.className="saved-coordinate-card";
      if(card){
        item.innerHTML=`${isAccessory(card)
          ? `<div class="saved-coordinate-image-frame coordinate-accessory-frame"><img src="${esc(card.front)}" alt="${esc(displayName(card.nameKo||card.nameJa||"카드"))}" class="coordinate-accessory-image ${isOwned(card)?"":"unowned-image"}"></div>`
          : `<img src="${esc(card.front)}" alt="${esc(displayName(card.nameKo||card.nameJa||"카드"))}" class="${isOwned(card)?"":"unowned-image"}">`}<span>${esc(displayName(card.nameKo||card.nameJa||"이름 없음"))}</span>`;
      }else item.innerHTML='<div class="saved-coordinate-image-frame saved-coordinate-empty-image" aria-label="선택 없음"></div><span>선택 없음</span>';
      cardsRow.appendChild(item);
    });
    const actions=document.createElement("div");
    actions.className="saved-coordinate-actions";
    const load=document.createElement("button");
    load.type="button";load.textContent="불러오기";
    load.addEventListener("click",()=>applyCoordinateIds(outfit.ids));
    const del=document.createElement("button");
    del.type="button";del.className="delete-coordinate";del.textContent="삭제";
    del.addEventListener("click",()=>{
      savedCoordinates.splice(index,1);persistSavedCoordinates();renderSavedCoordinates();
    });
    actions.append(load,del);
    article.append(title,cardsRow,actions);
    list.appendChild(article);
  });
}
function setView(view){
  const isCoordinate=view==="coordinate";
  const isPrevious=view==="previous";
  try{localStorage.setItem("aikatsuEncoreCurrentView",view);}catch(e){}
  $("controls").hidden=isCoordinate||isPrevious;
  $("mainContent").hidden=isCoordinate||isPrevious;
  $("coordinateView").hidden=!isCoordinate;
  $("previousSeriesView").hidden=!isPrevious;
  $("pageActionBar").hidden=isCoordinate||isPrevious;
  $("cardListTab").classList.toggle("active",!isCoordinate&&!isPrevious);
  $("cardListTab").setAttribute("aria-selected",String(!isCoordinate&&!isPrevious));
  $("previousSeriesTab").classList.toggle("active",isPrevious);
  $("previousSeriesTab").setAttribute("aria-selected",String(isPrevious));
  $("coordinateTab").classList.toggle("active",isCoordinate);
  $("coordinateTab").setAttribute("aria-selected",String(isCoordinate));
  if(isCoordinate)renderSavedCoordinates();
  if(isPrevious)loadPreviousCards();
}

const PREVIOUS_DB_NAME="aikatsuEncorePreviousCards";
const PREVIOUS_DB_STORE="cards";
let previousCategory="상의";
let previousType="큐트";
let previousCards=[];
let editingPreviousCardId=null;
let previousImageUrls=[];
function openPreviousCardsDB(){
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open(PREVIOUS_DB_NAME,1);
    request.onupgradeneeded=()=>{if(!request.result.objectStoreNames.contains(PREVIOUS_DB_STORE))request.result.createObjectStore(PREVIOUS_DB_STORE,{keyPath:"id"});};
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error||new Error("저장소를 열 수 없어요."));
  });
}
async function loadPreviousCards(){
  try{
    const db=await openPreviousCardsDB();
    const cardsPromise=new Promise((resolve,reject)=>{
      const tx=db.transaction(PREVIOUS_DB_STORE,"readonly");
      const request=tx.objectStore(PREVIOUS_DB_STORE).getAll();
      request.onsuccess=()=>resolve(request.result||[]);
      request.onerror=()=>reject(request.error);
    });
    previousCards=await cardsPromise;
    db.close();
    previousCards.sort((a,b)=>(b.createdAt||0)-(a.createdAt||0));
    renderPreviousCards();
  }catch(error){
    $("previousSeriesGrid").innerHTML='<p class="previous-series-empty">이 브라우저에서는 카드 저장 기능을 사용할 수 없어요.</p>';
  }
}
async function savePreviousCard(card){
  const db=await openPreviousCardsDB();
  await new Promise((resolve,reject)=>{
    const tx=db.transaction(PREVIOUS_DB_STORE,"readwrite");
    tx.objectStore(PREVIOUS_DB_STORE).put(card);
    tx.oncomplete=resolve;
    tx.onerror=()=>reject(tx.error);
    tx.onabort=()=>reject(tx.error||new Error("저장에 실패했어요."));
  });
  db.close();
}
async function deletePreviousCard(id){
  const db=await openPreviousCardsDB();
  await new Promise((resolve,reject)=>{
    const tx=db.transaction(PREVIOUS_DB_STORE,"readwrite");
    tx.objectStore(PREVIOUS_DB_STORE).delete(id);
    tx.oncomplete=resolve;
    tx.onerror=()=>reject(tx.error);
    tx.onabort=()=>reject(tx.error||new Error("삭제에 실패했어요."));
  });
  db.close();
}
let previousPreviewObjectUrl=null;
function setPreviousImagePreview(source){
  const preview=$("previousImagePreview");
  if(previousPreviewObjectUrl){
    URL.revokeObjectURL(previousPreviewObjectUrl);
    previousPreviewObjectUrl=null;
  }
  if(source instanceof Blob){
    previousPreviewObjectUrl=URL.createObjectURL(source);
    preview.src=previousPreviewObjectUrl;
    preview.hidden=false;
  }else if(typeof source==="string"&&source.trim()){
    preview.src=source;
    preview.hidden=false;
  }else{
    preview.removeAttribute("src");
    preview.hidden=true;
  }
}
function renderPreviousCards(){
  previousImageUrls.forEach(url=>URL.revokeObjectURL(url));
  previousImageUrls=[];
  $("previousCardCount").textContent=previousCards.length+"장";
  const grid=$("previousSeriesGrid");
  if(!previousCards.length){
    grid.innerHTML='<p class="previous-series-empty">아직 등록한 카드가 없어요.</p>';
    return;
  }
  grid.innerHTML="";
  const categoryOrder=["상의","하의","원피스","슈즈","액세서리","악세서리"];
  const orderedCards=[...previousCards].sort((a,b)=>{
    const numberA=String(a.number||"").trim();
    const numberB=String(b.number||"").trim();
    if(numberA&&numberB){
      const byNumber=numberA.localeCompare(numberB,"ko",{numeric:true,sensitivity:"base"});
      if(byNumber!==0)return byNumber;
    }else if(numberA||numberB){
      return numberA?-1:1;
    }
    const categoryName=value=>value==="악세서리"?"액세서리":value;
    const ra=categoryOrder.indexOf(categoryName(a.category));
    const rb=categoryOrder.indexOf(categoryName(b.category));
    const rankA=ra<0?categoryOrder.length:ra;
    const rankB=rb<0?categoryOrder.length:rb;
    return rankA-rankB || (b.createdAt||0)-(a.createdAt||0);
  });
  orderedCards.forEach(card=>{
    const article=document.createElement("article");
    article.className="previous-series-card";
    const image=document.createElement("img");
    image.className="previous-series-card-image";
    if(["액세서리","악세서리"].includes(card.category))image.classList.add("previous-accessory-card-image");
    image.alt=displayName(card.name);
    // 외부 사이트의 핫링크 차단을 피하도록 Referer를 보내지 않습니다.
    image.referrerPolicy="no-referrer";
    if(card.image instanceof Blob){
      const url=URL.createObjectURL(card.image);
      previousImageUrls.push(url);
      image.src=url;
    }else{
      image.src=card.imageUrl||"";
    }
    image.onerror=()=>{image.alt="이미지를 불러올 수 없어요";image.removeAttribute("src");};
    const info=document.createElement("div");
    info.className="previous-series-card-info";
    const number=document.createElement("div");
    number.className="previous-series-card-number";
    number.textContent=card.number?("번호 "+card.number):"번호 미등록";
    const name=document.createElement("div");
    name.className="previous-series-card-name";
    const nameJa=document.createElement("div");
    nameJa.className="previous-series-card-name-ja";
    nameJa.textContent=displayName(card.nameJa||card.name||"");
    const nameKo=document.createElement("div");
    nameKo.className="previous-series-card-name-ko";
    nameKo.textContent=displayName(card.nameKo||card.name||"");
    name.append(nameJa,nameKo);
    const category=document.createElement("span");
    category.className="previous-series-card-category";
    category.textContent=card.category;
    const type=document.createElement("span");
    type.className="previous-series-card-type";
    type.textContent=card.type||"타입 미등록";
    const actions=document.createElement("div");
    actions.className="previous-series-actions";
    const edit=document.createElement("button");
    edit.type="button";
    edit.className="previous-series-edit";
    edit.textContent="수정";
    edit.setAttribute("aria-label",(card.nameKo||card.nameJa||card.name||"카드")+" 수정");
    edit.addEventListener("click",()=>startEditingPreviousCard(card.id));
    const remove=document.createElement("button");
    remove.type="button";
    remove.className="previous-series-delete";
    remove.textContent="×";
    remove.setAttribute("aria-label",(card.nameKo||card.nameJa||card.name||"카드")+" 삭제");
    remove.addEventListener("click",async()=>{
      if(!confirm("「"+(card.nameKo||card.nameJa||card.name||"카드")+"」 카드를 삭제할까요?"))return;
      try{
        await deletePreviousCard(card.id);
        previousCards=previousCards.filter(item=>item.id!==card.id);
        if(editingPreviousCardId===card.id)resetPreviousCardForm();
        renderPreviousCards();
      }catch(error){alert("카드를 삭제하지 못했어요.");}
    });
    info.append(number,name,category,type);
    actions.append(edit,remove);
    const imageFrame=document.createElement("div");
    imageFrame.className="previous-series-card-image-frame";
    imageFrame.appendChild(image);
    article.append(imageFrame,info,actions);
    grid.appendChild(article);
  });
}
function suitForType(value){
  const type=normalize(value);
  if(type==="큐트"||type==="큐티")return "heart";
  if(type==="쿨")return "diamond";
  if(type==="팝")return "club";
  if(type==="섹시")return "spade";
  return null;
}
const registeredBinderImageUrls=new Map();
function registeredCardImageUrl(card){
  if(card.image instanceof Blob){
    const cached=registeredBinderImageUrls.get(card.id);
    if(cached&&cached.blob===card.image)return cached.url;
    if(cached)URL.revokeObjectURL(cached.url);
    const url=URL.createObjectURL(card.image);
    registeredBinderImageUrls.set(card.id,{blob:card.image,url});
    return url;
  }
  const cached=registeredBinderImageUrls.get(card.id);
  if(cached){URL.revokeObjectURL(cached.url);registeredBinderImageUrls.delete(card.id);}
  return card.imageUrl||"";
}
function registeredCardsForBinder(){
  return previousCards.map(card=>{
    const image=registeredCardImageUrl(card);
    return {
      id:"REGISTERED-"+card.id,
      sourceId:card.id,
      nameKo:card.nameKo||card.name||"",
      nameJa:card.nameJa||card.name||"",
      type:card.type||"",
      category:card.category||"",
      grade:"",
      front:image,
      back:image,
      registered:true
    };
  });
}
// 이름의 공통 단어와 반복되는 2장 패턴을 기준으로 코디 세트를 묶습니다.
// 카드 번호 순서와 지정된 카테고리 코디 패턴을 기준으로 페이지 세트를 구성합니다.
function groupSimilarNamedCards(source){
  const isStarred=card=>String(card.id||"").trim().endsWith("★");
  const baseId=card=>String(card.id||"").trim().replace(/★$/,"");
  const idParts=card=>{
    const id=baseId(card).toUpperCase();
    const match=id.match(/^E([0-9]+)[-_]([0-9]+)/);
    if(match)return {season:Number(match[1]),number:Number(match[2]),kind:0};
    const promo=id.match(/^EP[-_ ]?([0-9]+)/);
    if(promo)return {season:Number.MAX_SAFE_INTEGER-1,number:Number(promo[1]),kind:1};
    return {season:Number.MAX_SAFE_INTEGER,number:0,kind:2};
  };
  const isPRCard=card=>normalize(card.grade)==="pr";
  const rangeOf=card=>{
    const parts=idParts(card);
    return parts.kind===0?Math.floor((parts.number-1)/4):0;
  };
  source=[...source].sort((a,b)=>{
    const pa=idParts(a),pb=idParts(b);
    if(pa.season!==pb.season)return pa.season-pb.season;
    if(pa.kind!==pb.kind)return pa.kind-pb.kind;
    // PR은 기존 4장 단위 묶음 순서를 유지합니다:
    // 각 묶음 안에서 일반 번호 4장 다음에 해당 ★ 카드 4장을 나열합니다.
    if(isPRCard(a)&&isPRCard(b)){
      const rangeOrder=rangeOf(a)-rangeOf(b);
      if(rangeOrder!==0)return rangeOrder;
      const starOrder=Number(isStarred(a))-Number(isStarred(b));
      if(starOrder!==0)return starOrder;
    }
    // ER 등 나머지 등급은 카드 번호순이며 같은 번호의 ★만 바로 뒤에 둡니다.
    const idOrder=baseId(a).localeCompare(baseId(b),"en",{numeric:true,sensitivity:"base"});
    if(idOrder!==0)return idOrder;
    return Number(isStarred(a))-Number(isStarred(b));
  });

  // PR은 비교 함수에서 다른 등급과 섞어 정렬하지 않고, 정렬 후 4장 단위로 묶어 재배치합니다.
  // 예: E1-33~36 일반 카드 4장 다음에 E1-33★~36★를 배치합니다.
  const prBuckets=new Map();
  source.forEach(card=>{
    if(normalize(card.grade)!=="pr")return;
    const parts=idParts(card);
    if(parts.kind!==0)return;
    const key=parts.season+"::"+Math.floor((parts.number-1)/4);
    if(!prBuckets.has(key))prBuckets.set(key,{season:parts.season,start:Math.floor((parts.number-1)/4)*4+1,cards:[]});
    prBuckets.get(key).cards.push(card);
  });
  [...prBuckets.values()].sort((a,b)=>b.start-a.start).forEach(bucket=>{
    const normals=[];
    const stars=[];
    for(let n=bucket.start;n<bucket.start+4;n++){
      const base="E"+bucket.season+"-"+String(n).padStart(String(bucket.start).length,"0");
      const normal=source.find(card=>baseId(card).toUpperCase()===base.toUpperCase()&&!isStarred(card)&&normalize(card.grade)==="pr");
      const star=source.find(card=>baseId(card).toUpperCase()===base.toUpperCase()&&isStarred(card)&&normalize(card.grade)==="pr");
      if(normal)normals.push(normal);
      if(star)stars.push(star);
    }
    const ordered=[...normals,...stars];
    if(ordered.length<2)return;
    // 해당 PR 묶음의 모든 카드를 기존 위치에서 제거한 뒤, 가장 앞선 위치에 원하는 순서로 삽입합니다.
    const members=new Set(ordered);
    const position=Math.min(...ordered.map(card=>source.indexOf(card)));
    source=source.filter(card=>!members.has(card));
    source.splice(Math.min(position,source.length),0,...ordered);
  });

  const seasonOf=card=>card.registered?"등록된 카드":seasonForId(card.id);
  const categoryOf=card=>{
    const category=normalize(card.category);
    return category==="악세서리"?"액세서리":category;
  };
  const familyByCard=new Map();
  const sameSeason=(start,length)=>source.slice(start,start+length).every(card=>seasonOf(card)===seasonOf(source[start]));
  const categories=source.map(categoryOf);
  const nameWords=card=>{
    const value=String(card.nameKo||card.nameJa||"").normalize("NFKC").toLowerCase();
    return new Set(value.split(/[\s·・,，\/()[\]{}「」『』]+/).map(word=>word.replace(/[“”"'’]/g,"").trim()).filter(word=>word.length>=2));
  };
  const sharedNameWordCount=(a,b)=>{
    const first=nameWords(a),second=nameWords(b);
    let count=0;
    first.forEach(word=>{if(second.has(word))count++;});
    return count;
  };
  const coordKind=card=>{
    const name=normalize(card.nameKo||card.nameJa||"");
    if(name.includes("프리미엄풀코디"))return "premium";
    if(name.includes("풀코디"))return "full";
    return "";
  };
  const matches=(start,pattern)=>{
    if(start+pattern.length>source.length||!sameSeason(start,pattern.length))return false;
    return pattern.every((category,offset)=>categories[start+offset]===categoryOf({category}));
  };
  const matchesFullCoordPattern=start=>{
    if(start+4>source.length||!sameSeason(start,4))return false;
    const sequence=source.slice(start,start+4).map(coordKind);
    return sequence.every(Boolean)&&sequence[0]==="full"&&sequence[1]==="premium"&&sequence[2]==="full"&&sequence[3]==="premium";
  };
  // ER은 같은 타입(큐트/쿨/팝/섹시)의 두 장을 한 묶음으로 처리합니다.
  const isERCard=card=>/^er[★☆]?$/.test(normalize(card.grade));
  const sameERType=(a,b)=>normalize(a.type)===normalize(b.type);
  const isERPair=(a,b)=>{
    if(!a||!b||seasonOf(a)!==seasonOf(b))return false;
    if(!isERCard(a)||!isERCard(b)||!sameERType(a,b))return false;
    return baseId(a).toUpperCase()===baseId(b).toUpperCase()
      &&!isStarred(a)&&isStarred(b);
  };
  const isERPairAt=start=>{
    if(start+2>source.length||!sameSeason(start,2))return false;
    return isERPair(source[start],source[start+1]);
  };
  const isOnepieceShoesERSetAt=start=>{
    if(start+4>source.length||!sameSeason(start,4))return false;
    return categoryOf(source[start])==="원피스"
      &&categoryOf(source[start+1])==="슈즈"
      &&isERPairAt(start+2);
  };
  const patterns=[
    ["상의","하의","슈즈","액세서리"],
    ["상의","하의","슈즈"],
    ["상의","하의","액세서리"],
    ["원피스","상의","하의","슈즈"],
    ["상의","하의","슈즈","원피스"],
    ["원피스","슈즈","액세서리"],
    ["원피스","슈즈","원피스","슈즈"]
  ];
  let index=0;
  let familyIndex=0;
  const assignFamily=(start,length)=>{
    const key=seasonOf(source[start])+"::coord-set::"+(familyIndex++);
    for(let offset=0;offset<length;offset++)familyByCard.set(source[start+offset],key);
  };

  // 프로모션의 지정 코디 세트는 카드 번호가 떨어져 있어도 같은 페이지에 연속 배치합니다.
  const compactId=card=>baseId(card).toUpperCase().replace(/[-_\s]/g,"");
  const fixedPromoSets=[
    ["EP003","EP004","EP005","EP006"],
    ["EP050","EP051","EP052","EP076"]
  ];
  fixedPromoSets.forEach((ids,setIndex)=>{
    const setCards=ids.map(id=>source.find(card=>compactId(card)===id));
    if(setCards.some(card=>!card))return;
    const firstPosition=Math.min(...setCards.map(card=>source.indexOf(card)));
    source=source.filter(card=>!setCards.includes(card));
    source.splice(firstPosition,0,...setCards);
    const key="프로모션::fixed-coord-set::"+ids.join("-");
    setCards.forEach(card=>familyByCard.set(card,key));
  });

  // E1-30 / E1-30★ / E1-31 / E1-31★은 등급 정렬과 무관하게 반드시 한 세트로 묶습니다.
  // ID의 공백, 하이픈/언더바, ★/☆ 표기 차이를 정규화해 카드를 찾습니다.
  const normalizedNumberedId=value=>{
    const raw=String(value??"").normalize("NFKC").trim().replace(/\s+/g,"");
    const match=raw.match(/^E(\d+)[-_](\d+)([★☆])?$/i);
    return match?{base:"E"+Number(match[1])+"-"+Number(match[2]),star:!!match[3]}:null;
  };
  const requiredStarSet=[
    {base:"E1-30",star:false},
    {base:"E1-30",star:true},
    {base:"E1-31",star:false},
    {base:"E1-31",star:true}
  ].map(target=>source.find(card=>{
    const parsed=normalizedNumberedId(card.id);
    return parsed&&parsed.base===target.base&&parsed.star===target.star;
  }));
  if(requiredStarSet.every(Boolean)){
    const firstPosition=Math.min(...requiredStarSet.map(card=>source.indexOf(card)));
    source=source.filter(card=>!requiredStarSet.includes(card));
    source.splice(firstPosition,0,...requiredStarSet);
    const key="1탄::E1-30-E1-31-star-set";
    requiredStarSet.forEach(card=>familyByCard.set(card,key));
  }

  // 연속된 두 카드 번호의 일반/★ 카드를 찾아 올바른 순서로 재배치합니다.
  // 등급별 기존 정렬 때문에 ★ 카드가 뒤로 밀려도 네 장을 연속 배치합니다.
  const starPairSetAt=start=>{
    if(start+4>source.length||!sameSeason(start,4))return false;
    const a=source.slice(start,start+4);
    // 일반 번호/★ 번호의 4장 묶음은 ER 카드에만 적용합니다.
    if(!a.every(isERCard)||!a.every(card=>sameERType(card,a[0])))return false;
    const ids=a.map(baseId);
    const flags=a.map(isStarred);
    if(flags[0]||!flags[1]||flags[2]||!flags[3])return false;
    if(ids[0]!==ids[1]||ids[2]!==ids[3])return false;
    const first=idParts(a[0]),second=idParts(a[2]);
    return first.kind===second.kind&&first.season===second.season&&second.number===first.number+1;
  };
  const cardByBaseId=new Map();
  source.forEach(card=>{
    const key=baseId(card).toUpperCase();
    if(!cardByBaseId.has(key))cardByBaseId.set(key,[]);
    cardByBaseId.get(key).push(card);
  });
  const reorderedStarSets=[];
  const consumedStarCards=new Set();
  source.forEach(card=>{
    if(consumedStarCards.has(card))return;
    // PR 등급은 일반 번호/★ 번호 재배열 대상이 아닙니다. ER만 처리합니다.
    if(!isERCard(card)||isStarred(card))return;
    const parts=idParts(card);
    if(parts.kind!==0) return;
    const nextId="E"+parts.season+"-"+String(parts.number+1).padStart(String(parts.number).length,"0");
    const current=cardByBaseId.get(baseId(card).toUpperCase())||[];
    const next=cardByBaseId.get(nextId)||cardByBaseId.get(("E"+parts.season+"-"+(parts.number+1)).toUpperCase())||[];
    const normalCurrent=current.find(item=>!isStarred(item));
    const starCurrent=current.find(isStarred);
    const normalNext=next.find(item=>!isStarred(item));
    const starNext=next.find(isStarred);
    if(normalCurrent&&starCurrent&&normalNext&&starNext){
      const set=[normalCurrent,starCurrent,normalNext,starNext];
      if(set.every(item=>seasonOf(item)===seasonOf(card))){
        reorderedStarSets.push({cards:set,position:Math.min(...set.map(item=>source.indexOf(item)))});
        set.forEach(item=>consumedStarCards.add(item));
      }
    }
  });
  reorderedStarSets.sort((a,b)=>a.position-b.position).forEach(({cards:set,position})=>{
    source=source.filter(item=>!set.includes(item));
    source.splice(Math.min(position,source.length),0,...set);
  });

  // ER은 같은 카드 번호의 일반 카드와 ★ 카드만 한 쌍으로 묶습니다.
  // 다른 카드 사이에 떨어져 있어도 번호가 같은 ER/ER★를 찾아 나란히 배치합니다.
  const erPairs=[];
  source.forEach(card=>{
    if(!isERCard(card)||isStarred(card))return;
    const star=source.find(candidate=>candidate!==card&&isERPair(card,candidate));
    if(!star)return;
    erPairs.push({cards:[card,star],position:Math.min(source.indexOf(card),source.indexOf(star))});
  });
  erPairs.sort((a,b)=>b.position-a.position).forEach(({cards:pair,position})=>{
    if(source.indexOf(pair[0])+1===source.indexOf(pair[1]))return;
    source=source.filter(item=>!pair.includes(item));
    source.splice(Math.min(position,source.length),0,...pair);
  });

  // 연속 번호의 ER/ER★ 두 쌍은 네 장 전체를 하나의 페이지 가족으로 고정합니다.
  // 예: E2-40, E2-40★, E2-41, E2-41★ / E2-64, E2-64★, E2-65, E2-65★
  const erFourCardSets=[];
  const usedERSetCards=new Set();
  source.forEach(card=>{
    if(!isERCard(card)||isStarred(card)||usedERSetCards.has(card))return;
    const parts=idParts(card);
    if(parts.kind!==0)return;
    const current=cardByBaseId.get(baseId(card).toUpperCase())||[];
    const nextId="E"+parts.season+"-"+String(parts.number+1).padStart(String(parts.number).length,"0");
    const next=cardByBaseId.get(nextId.toUpperCase())||cardByBaseId.get(("E"+parts.season+"-"+(parts.number+1)).toUpperCase())||[];
    const normalCurrent=current.find(item=>isERCard(item)&&!isStarred(item));
    const starCurrent=current.find(item=>isERCard(item)&&isStarred(item));
    const normalNext=next.find(item=>isERCard(item)&&!isStarred(item));
    const starNext=next.find(item=>isERCard(item)&&isStarred(item));
    const set=[normalCurrent,starCurrent,normalNext,starNext];
    if(set.some(item=>!item))return;
    if(!set.every(item=>seasonOf(item)===seasonOf(card)&&normalize(item.type)===normalize(card.type)))return;
    const position=Math.min(...set.map(item=>source.indexOf(item)));
    erFourCardSets.push({cards:set,position});
    set.forEach(item=>usedERSetCards.add(item));
  });
  erFourCardSets.sort((a,b)=>b.position-a.position).forEach(({cards:set,position})=>{
    source=source.filter(item=>!set.includes(item));
    source.splice(Math.min(position,source.length),0,...set);
    const key=seasonOf(set[0])+"::er-four-card-set::"+baseId(set[0])+"::"+baseId(set[2]);
    set.forEach(item=>familyByCard.set(item,key));
  });

  while(index<source.length){
    if(familyByCard.has(source[index])){
      index++;
      continue;
    }
    // 원피스+슈즈 다음에 같은 타입의 ER 두 장이 오면 네 장을 한 페이지에 배치합니다.
    if(isOnepieceShoesERSetAt(index)){
      assignFamily(index,4);
      index+=4;
      continue;
    }
    // 나머지 ER도 같은 타입의 두 장씩 한 페이지 묶음으로 유지합니다.
    if(isERPairAt(index)){
      assignFamily(index,2);
      index+=2;
      continue;
    }
    if(starPairSetAt(index)){
      assignFamily(index,4);
      index+=4;
      continue;
    }
    if(matchesFullCoordPattern(index)){
      assignFamily(index,4);
      index+=4;
      continue;
    }
    let matchedLength=0;
    for(const pattern of patterns){
      if(matches(index,pattern)){matchedLength=pattern.length;break;}
    }
    if(matchedLength){
      assignFamily(index,matchedLength);
      index+=matchedLength;
      continue;
    }
    // 한국어/일본어 카드명에 공통 단어가 2~3개 있는 연속 카드를 한 세트로 묶습니다.
    // 프로모션도 같은 시즌으로 판정되므로 일반 탄과 동일하게 이 규칙이 적용됩니다.
    if(index+1<source.length&&sameSeason(index,2)&&sharedNameWordCount(source[index],source[index+1])>=2&&sharedNameWordCount(source[index],source[index+1])<=3){
      let length=2;
      while(length<4&&index+length<source.length&&sameSeason(index,length+1)){
        const shared=sharedNameWordCount(source[index+length-1],source[index+length]);
        if(shared<2||shared>3)break;
        length++;
      }
      assignFamily(index,length);
      index+=length;
      continue;
    }
    index++;
  }
  return {cards:source,familyByCard};
}
function filtered(){
  const q=$( "search").value.trim().toLowerCase();
  const source=seasonFilter==="등록된 카드"?registeredCardsForBinder():cards;
  return source.filter(x=>
    (!q||[x.id,x.category,x.type,x.grade,x.nameJa,x.nameKo].some(v=>String(v).toLowerCase().includes(q)))&&
    (!seasonFilter||seasonFilter==="등록된 카드"||seasonForId(x.id)===seasonFilter)&&
    (!gradeFilter||normalize(x.grade)===normalize(gradeFilter))&&
    (!suitFilter||suitForType(x.type)===suitFilter)&&
    (!wishlistOnly||isWishlisted(x))&&
    (!ownedFilter||(ownedFilter==="owned"?isOwned(x):!isOwned(x)))
  );
}

function updateCollectionCount(){
  const totalCopies=cards.reduce((sum,card)=>sum+ownedCount(card),0);
  const kinds=cards.filter(isOwned).length;
  $("collectionCount").textContent=`보유 ${totalCopies}장 · ${kinds}종 / 전체 ${cards.length}종`;
}
function render(){
  const grid=$("grid");
  grid.innerHTML="";
  // 카드 상태 변경이나 필터 재렌더링 후에도 현재 페이지를 유지합니다.
  const grouped=groupSimilarNamedCards(filtered());
  const list=grouped.cards;
  const familyByCard=grouped.familyByCard;
  visibleCards=list;
  let previousSuit=null;
  let previousSeason=null;
  let previousFamily=null;
  let layoutSlotCount=0;
  list.forEach((card,index)=>{
    const cardSeason=card.registered?"등록된 카드":seasonForId(card.id);
    const numberedSeason=/^[0-9]+탄$/.test(cardSeason);
    const currentSuit=suitForType(card.type);
    const family=familyByCard.get(card)||null;
    const familyStarts=family&&family!==previousFamily;
    const familyEnds=previousFamily&&family!==previousFamily;

    // 서로 다른 코디 세트는 페이지 경계에서 시작합니다. 한 페이지에 맞춰 묶인 세트들은 같은 경계를 공유합니다.
    if(familyStarts&&layoutSlotCount%4!==0){
      while(layoutSlotCount%4!==0){
        const gap=document.createElement("div");
        gap.className="card-page-gap";
        grid.lastElementChild.appendChild(gap);
        layoutSlotCount++;
      }
    }else if(!family&&familyEnds&&layoutSlotCount%4!==0){
      while(layoutSlotCount%4!==0){
        const gap=document.createElement("div");
        gap.className="card-page-gap";
        grid.lastElementChild.appendChild(gap);
        layoutSlotCount++;
      }
    }

    // 기존 탄/프로모션/등록 카드의 페이지 시작 규칙은 유지합니다.
    if(!numberedSeason||cardSeason!==previousSeason)previousSuit=null;
    // n탄 안에서는 코디 세트 여부와 관계없이 타입이 바뀌면 새 페이지에서 시작합니다.
    const typeChanged=numberedSeason&&currentSuit&&previousSuit&&currentSuit!==previousSuit&&!(family&&family===previousFamily);
    const startsNewSection=(numberedSeason&&cardSeason!==previousSeason)
      ||(cardSeason==="프로모션"&&previousSeason!=="프로모션")
      ||(card.registered&&previousSeason!=="등록된 카드");
    const startsNewPage=layoutSlotCount>0&&(typeChanged||startsNewSection);
    if(startsNewPage){
      while(layoutSlotCount%4!==0){
        const gap=document.createElement("div");
        gap.className="card-page-gap";
        grid.lastElementChild.appendChild(gap);
        layoutSlotCount++;
      }
    }

    if(layoutSlotCount%4===0){
      const page=document.createElement("div");
      page.className="card-page";
      grid.appendChild(page);
    }
    const page=grid.lastElementChild;
    const el=document.createElement("article");
    el.className="card"+(isOwned(card)?" owned-card":" unowned-card");
    if(index===0||startsNewPage)el.classList.add("card-type-row-start");
    if(numberedSeason)previousSuit=currentSuit||previousSuit;
    previousSeason=cardSeason;
    previousFamily=family;
    const accessory=isAccessory(card);
    const heart=isWishlisted(card);
    el.innerHTML=`<div class="card-image${accessory?" accessory-card":""}">
      <img src="${esc(card.front)}" alt="${esc(card.nameKo)}" loading="lazy">
      <button class="card-heart${heart?" active":""}" type="button" aria-label="${heart?"위시리스트 해제":"위시리스트 체크"}" aria-pressed="${heart}" title="위시리스트 체크">${heart?"♥":"♡"}</button>
      <span class="card-season">${esc(card.registered?"등록된 카드":seasonForId(card.id))}</span>
      ${ownedCount(card)>0?`<span class="owned-quantity">X${ownedCount(card)}</span>`:""}
    </div><div class="card-name">${esc(displayName(card.nameKo||card.nameJa||"이름 없음"))}</div><div class="card-id">ID : ${esc(card.registered?(card.sourceId||"등록 카드"):card.id)}</div>
`;
    const quickWishlist=()=>toggleWishlist(card);
    el.querySelector(".card-heart").addEventListener("click",event=>{
      event.stopPropagation();
      quickWishlist();
    });
    el.addEventListener("click",event=>{
      if(event.target.closest(".card-heart"))return;
      if(selectionMode && event.target.closest(".card-image, .card-name")){
        event.stopPropagation();
        if(selectionMode==="wishlist"){
          toggleWishlist(card);
        }else if(selectionMode==="owned"){
          const imageArea=event.target.closest(".card-image");
          if(imageArea){
            const rect=imageArea.getBoundingClientRect();
            const isUpperHalf=event.clientY < rect.top + rect.height / 2;
            changeOwnedCount(card,isUpperHalf?1:-1);
          }else{
            addOwnedCopy(card);
          }
        }
        return;
      }
      openModal(card);
    });
    page.appendChild(el);
    layoutSlotCount++;
  });

  pageCount=Math.ceil(layoutSlotCount/4);
  const mobile=window.matchMedia("(max-width:600px)").matches;
  currentPageIndex=Math.min(currentPageIndex,Math.max(0,pageCount-(mobile?1:2)));
  if(!mobile)currentPageIndex=Math.floor(currentPageIndex/2)*2;
  updateBinderPager();
  document.querySelectorAll("#seasonTabs [data-season]").forEach(button=>{
    const active=button.dataset.season===seasonFilter;
    button.classList.toggle("active",active);button.setAttribute("aria-pressed",String(active));
  });
  document.querySelectorAll("#gradeTabs [data-grade]").forEach(button=>{
    const active=button.dataset.grade===gradeFilter;
    button.classList.toggle("active",active);button.setAttribute("aria-pressed",String(active));
  });
  document.querySelectorAll(".suit-tab").forEach(button=>{
    const active=button.dataset.suit===suitFilter;
    button.classList.toggle("active",active);
    button.setAttribute("aria-pressed",String(active));
  });
  $("wishlistOnly").classList.toggle("active",wishlistOnly);
  $("wishlistOnly").setAttribute("aria-pressed",String(wishlistOnly));
  $("wishlistOnly").textContent=wishlistOnly?"♥ 위시리스트 보기 중":"♡ 위시리스트만 보기";
  $("ownedOnly").classList.toggle("active",ownedFilter==="owned");
  $("ownedOnly").setAttribute("aria-pressed",String(ownedFilter==="owned"));
  $("unownedOnly").classList.toggle("active",ownedFilter==="unowned");
  $("unownedOnly").setAttribute("aria-pressed",String(ownedFilter==="unowned"));
  updateSelectionModeUI();
}
function setSelectionMode(mode){
  selectionMode=selectionMode===mode?null:mode;
  updateSelectionModeUI();
}
function updateSelectionModeUI(){
  const wishlistButton=$("pageWishlistMode");
  const ownedButton=$("pageOwnedMode");
  if(!wishlistButton||!ownedButton)return;
  wishlistButton.classList.toggle("active",selectionMode==="wishlist");
  ownedButton.classList.toggle("active",selectionMode==="owned");
  wishlistButton.setAttribute("aria-pressed",String(selectionMode==="wishlist"));
  ownedButton.setAttribute("aria-pressed",String(selectionMode==="owned"));
  wishlistButton.textContent=selectionMode==="wishlist"?"♥ 위시리스트 체크 중":"♡ 위시리스트 체크";
  ownedButton.textContent=selectionMode==="owned"?"＋ 보유 체크 중":"＋ 보유 체크";
  $("pageActionHint").textContent=selectionMode==="wishlist"
    ?"카드 이미지 또는 이름을 눌러 위시리스트를 등록/해제하세요."
    :selectionMode==="owned"
      ?"카드 이미지 위쪽을 누르면 +1장, 아래쪽을 누르면 −1장 (0장 아래로는 내려가지 않아요). 카드 이름은 +1장입니다."
      :"원하는 작업 버튼을 선택한 뒤 카드 이미지 또는 이름을 눌러주세요.";
}
function toggleWishlist(card){
  const key=cardKey(card);
  if(wishlist.has(key))wishlist.delete(key);else wishlist.add(key);
  saveWishlist();
  updateCollectionCount();
  const wasModalOpen=!$("modal").hidden;
  render();
  if(wasModalOpen){
    const index=visibleCards.findIndex(item=>cardKey(item)===key);
    if(index<0){closeModal();return;}
    currentModalIndex=index;
    populateModal(visibleCards[index]);
  }
}
function changeOwnedCount(card,delta){
  const key=cardKey(card);
  const next=Math.max(0,ownedCount(card)+delta);
  if(next===0)ownedCounts.delete(key);else ownedCounts.set(key,next);
  saveOwnedCounts();
  updateCollectionCount();
  const wasModalOpen=!$("modal").hidden;
  render();
  if(wasModalOpen){
    const index=visibleCards.findIndex(item=>cardKey(item)===key);
    if(index>=0){currentModalIndex=index;populateModal(visibleCards[index]);}
  }
}
function addOwnedCopy(card){changeOwnedCount(card,1);}
function setOwnedCount(card,count){
  const key=cardKey(card);
  const next=Math.max(0,Number(count)||0);
  if(next===0)ownedCounts.delete(key);else ownedCounts.set(key,next);
  saveOwnedCounts();
  updateCollectionCount();
  render();
  const index=visibleCards.findIndex(item=>cardKey(item)===key);
  if(index>=0){currentModalIndex=index;populateModal(visibleCards[index]);}
}

function updateBinderPager(){
  const mobile=window.matchMedia("(max-width:600px)").matches;
  const spreadStart=mobile?currentPageIndex:Math.floor(currentPageIndex/2)*2;
  $("grid").querySelectorAll(".card-page").forEach((page,index)=>{
    page.classList.toggle("page-visible",index>=spreadStart&&index<spreadStart+(mobile?1:2));
  });
  const shownPage=pageCount===0?0:spreadStart+1;
  const shownEnd=pageCount===0?0:Math.min(spreadStart+(mobile?1:2),pageCount);
  $("pageIndicator").textContent=pageCount===0?"0 페이지":(shownPage===shownEnd?shownPage+" / "+pageCount+" 페이지":shownPage+"–"+shownEnd+" / "+pageCount+" 페이지");
  $("pagePrev").disabled=spreadStart<=0;
  $("pageNext").disabled=pageCount===0||spreadStart+(mobile?1:2)>=pageCount;
}
function goPage(delta){
  const mobile=window.matchMedia("(max-width:600px)").matches;
  const step=mobile?1:2;
  const currentStart=mobile?currentPageIndex:Math.floor(currentPageIndex/2)*2;
  currentPageIndex=Math.max(0,Math.min(Math.max(0,pageCount-1),currentStart+delta*step));
  updateBinderPager();
}

function openModal(card){
  visibleCards=filtered();
  currentModalIndex=visibleCards.findIndex(item=>cardKey(item)===cardKey(card));
  if(currentModalIndex<0){visibleCards=[card];currentModalIndex=0;}
  populateModal(card);
  $("modal").hidden=false;
  document.body.style.overflow="hidden";
}
function populateModal(card){
  $("detailFront").src=card.front||"";
  $("detailBack").src=card.back||"";
  $("detailFront").classList.remove("accessory-detail");
  $("detailBack").classList.remove("accessory-detail");
  $("detailKo").textContent=displayName(card.nameKo||"");
  $("detailJa").textContent=displayName(card.nameJa||"");
  $("detailWishlistHeart").textContent=isWishlisted(card)?"♥":"♡";
  $("detailWishlistHeart").classList.toggle("active",isWishlisted(card));
  $("detailWishlistHeart").setAttribute("aria-pressed",String(isWishlisted(card)));
  $("ownedCountValue").textContent=String(ownedCount(card));
  $("ownedMinus").disabled=ownedCount(card)<=0;
  $("detailId").textContent=card.registered?(card.sourceId||"등록 카드"):(card.id||"");
  $("detailGrade").textContent=card.grade||"";
  $("detailType").textContent=card.type||"";
  $("detailCategory").textContent=card.category||"";
  $("detailSeason").textContent=card.registered?"등록된 카드":seasonForId(card.id);
  $("prevCard").disabled=currentModalIndex<=0;
  $("nextCard").disabled=currentModalIndex>=visibleCards.length-1;
}
function moveModalCard(delta){
  if($("modal").hidden)return;
  const next=currentModalIndex+delta;
  if(next<0||next>=visibleCards.length)return;
  currentModalIndex=next;
  populateModal(visibleCards[currentModalIndex]);
}

function closeModal(){
  $("modal").hidden=true;
  document.body.style.overflow="";
}

$("modalClose").addEventListener("click",closeModal);
document.querySelector(".modal-backdrop").addEventListener("click",closeModal);
document.addEventListener("keydown",e=>{
  if(e.key==="Escape"&&!$("modal").hidden)closeModal();
  if(!$("modal").hidden&&e.key==="ArrowLeft")moveModalCard(-1);
  if(!$("modal").hidden&&e.key==="ArrowRight")moveModalCard(1);
});
$("pagePrev").addEventListener("click",()=>goPage(-1));
$("pageNext").addEventListener("click",()=>goPage(1));
$("prevCard").addEventListener("click",()=>moveModalCard(-1));
$("nextCard").addEventListener("click",()=>moveModalCard(1));
$("detailWishlistHeart").addEventListener("click",()=>{
  if(currentModalIndex>=0&&visibleCards[currentModalIndex])toggleWishlist(visibleCards[currentModalIndex]);
});
$("ownedMinus").addEventListener("click",()=>{
  if(currentModalIndex>=0&&visibleCards[currentModalIndex])changeOwnedCount(visibleCards[currentModalIndex],-1);
});
$("ownedPlus").addEventListener("click",()=>{
  if(currentModalIndex>=0&&visibleCards[currentModalIndex])changeOwnedCount(visibleCards[currentModalIndex],1);
});
$("wishlistOnly").addEventListener("click",()=>{
  wishlistOnly=!wishlistOnly;
  render();
});
$("ownedOnly").addEventListener("click",()=>{
  ownedFilter=ownedFilter==="owned"?null:"owned";
  render();
});
$("unownedOnly").addEventListener("click",()=>{
  ownedFilter=ownedFilter==="unowned"?null:"unowned";
  render();
});
$("cardListTab").addEventListener("click",()=>setView("list"));
$("coordinateTab").addEventListener("click",()=>setView("coordinate"));
$("previousSeriesTab").addEventListener("click",()=>setView("previous"));
$("previousCategoryButtons").addEventListener("click",event=>{
  const button=event.target.closest("[data-category]");
  if(!button)return;
  previousCategory=button.dataset.category;
  $("previousCategoryButtons").querySelectorAll("[data-category]").forEach(item=>{
    const active=item===button;
    item.classList.toggle("active",active);
    item.setAttribute("aria-pressed",String(active));
  });
});
$("previousTypeButtons").addEventListener("click",event=>{
  const button=event.target.closest("[data-type]");
  if(!button)return;
  previousType=button.dataset.type;
  $("previousTypeButtons").querySelectorAll("[data-type]").forEach(item=>{
    const active=item===button;
    item.classList.toggle("active",active);
    item.setAttribute("aria-pressed",String(active));
  });
});
$("previousCardImage").addEventListener("change",()=>{
  const file=$("previousCardImage").files[0];
  $("previousImageLabel").textContent=file?file.name:"카드 이미지 추가";
  if(file){
    $("previousCardImageUrl").value="";
    setPreviousImagePreview(file);
  }else{
    setPreviousImagePreview("");
  }
});
$("previousCardImageUrl").addEventListener("input",()=>{
  if($("previousCardImageUrl").value.trim()){
    $("previousCardImage").value="";
    $("previousImageLabel").textContent="카드 이미지 추가";
    setPreviousImagePreview($("previousCardImageUrl").value.trim());
  }else if(!editingPreviousCardId){
    setPreviousImagePreview("");
  }
});
function resetPreviousCardForm(){
  editingPreviousCardId=null;
  $("previousCardForm").reset();
  $("previousImageLabel").textContent="카드 이미지 추가";
  setPreviousImagePreview("");
  $("previousCardSubmit").textContent="카드 추가";
  $("previousCardCancelEdit").hidden=true;
  previousCategory="상의";
  previousType="큐트";
  $("previousTypeButtons").querySelectorAll("[data-type]").forEach(button=>{
    const active=button.dataset.type===previousType;
    button.classList.toggle("active",active);
    button.setAttribute("aria-pressed",String(active));
  });
  $("previousCategoryButtons").querySelectorAll("[data-category]").forEach(button=>{
    const active=button.dataset.category===previousCategory;
    button.classList.toggle("active",active);
    button.setAttribute("aria-pressed",String(active));
  });
}
function startEditingPreviousCard(id){
  const card=previousCards.find(item=>item.id===id);
  if(!card)return;
  editingPreviousCardId=card.id;
  $("previousCardNumber").value=card.number||"";
  $("previousCardNameJa").value=card.nameJa||card.name||"";
  $("previousCardNameKo").value=card.nameKo||card.name||"";
  $("previousCardImageUrl").value=card.imageUrl||"";
  previousType=card.type||"큐트";
  $("previousTypeButtons").querySelectorAll("[data-type]").forEach(button=>{
    const active=button.dataset.type===previousType;
    button.classList.toggle("active",active);
    button.setAttribute("aria-pressed",String(active));
  });
  $("previousCardImage").value="";
  $("previousImageLabel").textContent=card.imageUrl?"기존 이미지 주소 사용 중":"이미지 변경 시 파일을 선택해 주세요";
  setPreviousImagePreview(card.image instanceof Blob?card.image:(card.imageUrl||""));
  previousCategory=card.category||"상의";
  $("previousCategoryButtons").querySelectorAll("[data-category]").forEach(button=>{
    const active=button.dataset.category===previousCategory;
    button.classList.toggle("active",active);
    button.setAttribute("aria-pressed",String(active));
  });
  $("previousCardSubmit").textContent="수정 저장";
  $("previousCardCancelEdit").hidden=false;
  $("previousCardForm").scrollIntoView({behavior:"smooth",block:"start"});
}
$("previousCardCancelEdit").addEventListener("click",resetPreviousCardForm);
$("previousCardForm").addEventListener("submit",async event=>{
  event.preventDefault();
  const file=$("previousCardImage").files[0];
  const imageUrl=$("previousCardImageUrl").value.trim();
  const number=$("previousCardNumber").value.trim();
  const nameJa=$("previousCardNameJa").value.trim();
  const nameKo=$("previousCardNameKo").value.trim();
  const legacyName=nameKo||nameJa;
  const existing=editingPreviousCardId?previousCards.find(item=>item.id===editingPreviousCardId):null;
  if((!file&&!imageUrl&&!existing)||(!nameJa&&!nameKo)){alert("이미지 파일 또는 이미지 주소와 일본어/한국어 카드 이름을 입력해 주세요.");return;}
  if(file&&!file.type.startsWith("image/")){alert("이미지 파일을 선택해 주세요.");return;}
  if(imageUrl){
    try{
      const parsed=new URL(imageUrl);
      if(!["http:","https:"].includes(parsed.protocol))throw new Error("invalid protocol");
    }catch(error){alert("http:// 또는 https://로 시작하는 올바른 이미지 주소를 입력해 주세요.");return;}
  }
  const submit=$("previousCardSubmit");
  submit.disabled=true;
  try{
    const card={
      ...(existing||{}),
      id:existing?existing.id:(crypto.randomUUID?crypto.randomUUID():String(Date.now())+"-"+Math.random().toString(36).slice(2)),
      number,name:legacyName,nameJa,nameKo,category:previousCategory,type:previousType,
      createdAt:existing?.createdAt||Date.now(),
      updatedAt:Date.now()
    };
    if(file){card.image=file;delete card.imageUrl;}
    else if(imageUrl){card.imageUrl=imageUrl;delete card.image;}
    await savePreviousCard(card);
    if(existing)previousCards=previousCards.map(item=>item.id===card.id?card:item);
    else previousCards.unshift(card);
    resetPreviousCardForm();
    renderPreviousCards();
  }catch(error){alert("카드를 저장하지 못했어요. 브라우저 저장 공간을 확인해 주세요.");}
  finally{submit.disabled=false;}
});
$("saveCoordinate").addEventListener("click",()=>{
  const ids=currentCoordinateIds();
  if(!ids.some(Boolean)){alert("저장할 카드를 먼저 선택해 주세요.");return;}
  const usedNumbers=savedCoordinates.map(item=>String(item.name||"").match(/^코디\s+(\d+)$/)).filter(Boolean).map(match=>Number(match[1]));
  const nextNumber=usedNumbers.length?Math.max(...usedNumbers)+1:1;
  savedCoordinates.unshift({name:"코디 "+nextNumber,ids,createdAt:Date.now()});
  persistSavedCoordinates();renderSavedCoordinates();
});

$("pageWishlistMode").addEventListener("click",()=>setSelectionMode("wishlist"));
$("pageOwnedMode").addEventListener("click",()=>setSelectionMode("owned"));

const grid=$("grid");
grid.addEventListener("touchstart",e=>{
  if(!window.matchMedia("(max-width:600px)").matches)return;
  touchStartX=e.changedTouches[0].clientX;
  touchStartY=e.changedTouches[0].clientY;
},{passive:true});
grid.addEventListener("touchend",e=>{
  if(!window.matchMedia("(max-width:600px)").matches)return;
  const dx=e.changedTouches[0].clientX-touchStartX;
  const dy=e.changedTouches[0].clientY-touchStartY;
  if(Math.abs(dx)>50&&Math.abs(dx)>Math.abs(dy))goPage(dx<0?1:-1);
},{passive:true});

$("search").addEventListener("input",render);
$("suitTabs").addEventListener("click",event=>{
  const button=event.target.closest("[data-suit]");
  if(!button)return;
  suitFilter=suitFilter===button.dataset.suit?null:button.dataset.suit;
  render();
});
$("seasonTabs").addEventListener("click",async event=>{
  const button=event.target.closest("[data-season]");
  if(!button)return;
  seasonFilter=button.dataset.season;
  // 탄 구분 탭을 바꾸면 항상 첫 페이지부터 표시합니다.
  currentPageIndex=0;
  if(seasonFilter==="등록된 카드"){
    await loadPreviousCards();
  }
  render();
});
$("gradeTabs").addEventListener("click",event=>{
  const button=event.target.closest("[data-grade]");
  if(!button)return;
  gradeFilter=gradeFilter===button.dataset.grade?null:button.dataset.grade;
  render();
});
window.addEventListener("resize",updateBinderPager);
try{const savedView=localStorage.getItem("aikatsuEncoreCurrentView");setView(savedView==="coordinate"||savedView==="previous"?savedView:"list");}catch(e){setView("list");}
loadData();